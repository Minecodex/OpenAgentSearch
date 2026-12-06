import {test} from 'node:test';
import assert from 'node:assert/strict';
import {savedSiteSourceText,rankedCandidates,groupStatus,preferredStage,stageCandidate,executionGroups,materialPages,preferredMaterialSpan,retainedSnippetText} from '../src/trace-model.ts';
import {traceValue} from '../src/trace-labels.ts';

test('final selection sorts ahead of higher unselected scores without changing stored order',()=>{
 const rows=[{candidate_id:'c1',score:99,selected:false},{candidate_id:'c2',score:80,selected:true},{candidate_id:'c3',score:90,selected:true},{candidate_id:'c4',score:null}];
 assert.deepEqual(rankedCandidates(rows).map(c=>c.candidate_id),['c3','c2','c1','c4']);
 assert.equal(rows[0].candidate_id,'c1');
 assert.equal(rankedCandidates([{candidate_id:'a',score:50},{candidate_id:'b',score:50}])[0].candidate_id,'a');
});
test('mixed attempts retain partial status and extraction defaults to its first success',()=>{
 const attempts=[{span_id:'bad',stage:'extract',status:'error'},{span_id:'good',stage:'extract',status:'success'}];
 assert.equal(groupStatus(attempts),'partial');
 assert.equal(preferredStage(attempts).span_id,'good');
 assert.equal(preferredStage(attempts.map(s=>({...s,stage:'search'}))).span_id,'bad');
 assert.equal(groupStatus([{status:'error'},{status:'cancelled'}]),'error');
 assert.equal(groupStatus([{status:'empty'}]),'empty');
});
test('source and extraction titles resolve through request-scoped candidate IDs and parent spans',()=>{
 const candidates=[{candidate_id:'c1',source_id:'s1',title:'Gauge',reader_call_ids:['call']}];
 const calls=[{span_id:'reader',candidate_id:'c1',call_id:'call'}];
 assert.equal(stageCandidate({span_id:'source'},calls,candidates,[{span_id:'reader',parent_id:'source'}]).title,'Gauge');
 assert.equal(stageCandidate({span:{span_id:'source'},input:{source_id:'s1'}},[],candidates).title,'Gauge');
 assert.equal(stageCandidate({span_id:'other'},calls,candidates),undefined);
});
test('diagnostic enums are localized while original query and article contents are preserved',()=>{
 const zh=(zh,en)=>zh,en=(zh,en)=>en;
 assert.equal(traceValue('mode','whole_sources',zh),'原文一次性总结');
 assert.equal(traceValue('driver','native_messaging',zh),'Firefox 扩展与 Native Messaging');
 assert.equal(traceValue('time_range','month',zh),'最近一月');
 assert.equal(traceValue('variant_id','Q0',zh),'原问题');
 assert.equal(traceValue('mode','whole_sources',en),'Single synthesis from original sources');
 assert.equal(traceValue('query','whole_sources',zh),'whole_sources');
 assert.equal(traceValue('text','month',zh),'month');
});

test('webpage materials keep parent outcomes and group reader retries without counting the parent twice',()=>{
 const spans=[{span_id:'root',stage:'source',status:'success',duration_ms:20},
   {span_id:'bad',parent_id:'root',stage:'extract',status:'error',duration_ms:5},
   {span_id:'good',parent_id:'root',stage:'extract',status:'success',duration_ms:10},
   {span_id:'inline',stage:'source',status:'success',duration_ms:2}];
 const candidates=[{candidate_id:'c1',title:'Weather',url:'https://example.test/page'},
   {candidate_id:'c2',title:'Inline',url:'https://example.test/inline'}];
 const calls=[{span_id:'good',candidate_id:'c1'}];
 const pages=materialPages(spans,calls,candidates,[{span:{span_id:'inline'},input:{candidate_id:'c2'}}]);
 assert.deepEqual([...executionGroups(spans).keys()],['materials']);
 assert.equal(pages.length,2);
 assert.equal(pages[0].title,'Weather');
 assert.equal(pages[0].status,'success');
 assert.equal(pages[0].duration,20);
 assert.equal(preferredMaterialSpan(pages[0]).span_id,'good');
 assert.equal(preferredMaterialSpan(pages[1]).span_id,'inline');
});

test('standalone content requests group multiple reader attempts for the same webpage',()=>{
 const spans=[{span_id:'a',stage:'extract',status:'error',start_offset_ms:2,duration_ms:3},
   {span_id:'b',stage:'extract',status:'success',start_offset_ms:6,duration_ms:4}];
 const calls=spans.map(s=>({span_id:s.span_id,input_preview:'https://example.test/page'}));
 const pages=materialPages(spans,calls,[]);
 assert.equal(pages.length,1);
 assert.equal(pages[0].duration,8);
 assert.equal(preferredMaterialSpan(pages[0]).span_id,'b');
});

const siteUrl = 'https://weather.example/forecast';
const siteSpan = (span_id, status = 'success', parent_id = null, stage = 'site_query') =>
 ({span_id, stage, parent_id, status, start_offset_ms: 20, duration_ms: 30});
const siteResult = (call_id, page_id, parameters, body, result = {}) =>
 ({call_id, page_id, parameters, verified: true, result: {
   title: 'Forecast', url: siteUrl, media_type: 'text/plain', body, verified: true, empty: false, ...result,
 }});
const siteDetail = (span, page_id, parameters, replay = []) =>
 ({span, input: {page_id, parameters, url: siteUrl}, replay});
const trial = (queries, aggregate = queries[0]) =>
 ({operation: 'site_trial', response: {data: {...aggregate, queries}}});

test('each site query uses its own material tab and retains its span duration and deep link', () => {
 const today = siteSpan('today'), tomorrow = siteSpan('tomorrow', 'partial');
 const model = siteSpan('model', 'success', today.span_id, 'site_step');
 const spans = [today, tomorrow, model];
 const calls = [{span_id: 'today', call_id: 'c1'}, {span_id: 'tomorrow', call_id: 'c2'}];
 const saved = [siteResult('c2', 'weather', {day: 2}, 'Tomorrow'), siteResult('c1', 'weather', {day: 1}, 'Today')];
 const history = trial(saved);
 const pages = materialPages(spans, calls, [], [], history);
 assert.deepEqual([...executionGroups(spans).keys()], ['materials', 'site_step']);
 assert.deepEqual(pages.map(page => [page.title, page.url, preferredMaterialSpan(page).span_id, page.duration, page.status, page.site.parameters]), [
   ['Forecast', siteUrl, 'today', 30, 'success', {day: 1}],
   ['Forecast', siteUrl, 'tomorrow', 30, 'partial', {day: 2}],
 ]);
});

test('site material uses stored replay from the selected span before legacy text, including incomplete replay', () => {
 const span = siteSpan('weather');
 const wrong = {material_id: 'other', kind: 'webpage', call_id: 'other', url: siteUrl, body: 'Wrong parameters'};
 const replay = {material_id: 'archive', kind: 'webpage', call_id: 'current', state: 'incomplete',
   reason: 'source_byte_limit', url: siteUrl, final_url: siteUrl + '?result', media_type: 'text/html',
   layout_state: 'partial', markdown: '# Archived forecast'};
 const model = {material_id: 'model', kind: 'model', call_id: 'current'};
 const [page] = materialPages([span], [{span_id: 'weather', call_id: 'current'}], [],
   [siteDetail(span, 'page', {}, [wrong, replay, model, replay])], trial([siteResult('current', 'page', {}, 'Saved fallback')]));
 assert.equal(page.url, siteUrl + '?result');
 assert.deepEqual(page.site.replay, [replay]);
 assert.equal(page.site.historical, undefined);
});

test('a classified inline source points to its original site span without consuming same-URL snippets or other groups', () => {
 const today = siteSpan('today'), tomorrow = siteSpan('tomorrow');
 const source = siteSpan('inline', 'success', null, 'source');
 const snippet = siteSpan('snippet', 'success', null, 'source');
 const ordinary = siteSpan('ordinary', 'success', null, 'source');
 const calls = [{span_id: 'today', call_id: 'c1'}, {span_id: 'tomorrow', call_id: 'c2'}];
 const candidates = [
   {candidate_id: 'inline', material: 'inline_body', hits: [{call_id: 'c1'}]},
   {candidate_id: 'snippet', material: 'snippet', hits: [{call_id: 'c2'}]},
   {candidate_id: 'ordinary', material: 'inline_body', hits: [{call_id: 'other'}]},
 ].map(candidate => ({...candidate, title: siteUrl, url: siteUrl}));
 const html = {material_id: 'archive', kind: 'webpage', call_id: 'c1', layout_state: 'partial', url: siteUrl};
 const projection = {...html, material_id: 'projection', source_id: 'source-one', layout_state: undefined};
 const details = [siteDetail(today, 'page', {day: 1}, [projection, html]), ...[source, snippet, ordinary].map(span => ({
   span, input: {candidate_id: span.span_id, url: siteUrl},
 }))];
 const spans = [today, tomorrow, source, snippet, ordinary];
 const pages = materialPages(spans, calls, candidates, details);
 assert.deepEqual(pages.map(page => page.id), ['snippet', 'ordinary', 'today', 'tomorrow']);
 const archived = pages.find(page => page.id === 'today');
 assert.deepEqual(archived.aliases, ['inline']);
 assert.deepEqual(archived.site.replay, [html]);
});

test('verified protected reads use the archived URL and the saved site title even without trial evidence', () => {
 const span = siteSpan('protected');
 const detail = siteDetail(span, 'page', {}, [{material_id: 'protected-read', call_id: 'protected',
   kind: 'webpage', media_type: 'text/markdown', reason: 'site_archive_unavailable', url: siteUrl, markdown: 'Protected article'}]);
 detail.output = {title: 'Verified article', verified: true};
 const [page] = materialPages([span], [{span_id: span.span_id, call_id: 'protected'}], [], [detail], {operation: 'content'});
 assert.equal(page.title, 'Verified article');
 assert.equal(page.site.replay[0].reason, 'site_archive_unavailable');
});

test('legacy trial preview uses each verified saved query once and ignores its duplicate aggregate', () => {
 const span = siteSpan('weather');
 const [page] = materialPages([span], [{span_id: 'weather', call_id: 'current'}], [],
   [siteDetail(span, 'page', {day: 1})],
   trial([siteResult('current', 'page', {day: 1}, 'Today forecast')], siteResult('current', 'page', {day: 1}, 'Duplicate')));
 assert.equal(page.site.historical.text, 'Today forecast');
 assert.equal(page.site.historical.material_id, undefined);
 assert.equal(page.site.historical.layout_state, undefined);
 assert.deepEqual(page.site.replay, []);
});

test('a legacy source projection does not suppress verified site text and a tagged canonical archive keeps its source association', () => {
 const span = siteSpan('weather');
 const calls = [{span_id: 'weather', call_id: 'current'}];
 const history = trial([siteResult('current', 'page', {}, 'Verified full forecast')]);
 const projection = {material_id:'short',kind:'webpage',call_id:'current',source_id:'s1',body:'# Short forecast'};
 const [legacy] = materialPages([span], calls, [], [siteDetail(span,'page',{},[projection])], history);
 assert.deepEqual(legacy.site.replay, []);
 assert.equal(legacy.site.historical.text, 'Verified full forecast');
 const canonical = {...projection,material_role:'site_result',material_id:'full',body:'Full modern archive'};
 const [modern] = materialPages([span], calls, [], [
   siteDetail(span,'page',{},[{...projection,material_role:'source_projection'},canonical]),
 ], history);
 assert.deepEqual(modern.site.replay, [canonical]);
 assert.equal(modern.site.historical, undefined);
});

test('saved snippet segments reconstruct exact retained Unicode text only when the ranges cover it', () => {
 const candidate = {source_id:'selected',lengths:{text:{retained:3}}};
 const head = {source_id:'selected',start_char:0,end_char:2,text_preview:'A🌤'};
 const tail = {source_id:'selected',start_char:2,end_char:3,text_preview:'B'};
 const other = {source_id:'other',start_char:2,end_char:3,text_preview:'C'};
 assert.equal(retainedSnippetText(candidate,{segments:[tail,other,head]}),'A🌤B');
 assert.equal(retainedSnippetText(candidate,{segments:[head,other]}),undefined);
 assert.equal(retainedSnippetText(candidate,{segments:[head,{...tail,start_char:1}]}),undefined);
});

test('legacy archives retain a Unicode prefix and modern archives reuse only an explicitly associated exact source', () => {
 const candidate = {source_id:'selected',lengths:{text:{retained:3}}};
 const raw = {source_id:'selected',kind:'webpage',text:'A🌤BExtra',lengths:{text:{original:8,retained:3}}};
 assert.equal(savedSiteSourceText([raw],candidate),'A🌤B');
 assert.equal(savedSiteSourceText([{...raw,source_id:'another'}],candidate),undefined);
 assert.equal(savedSiteSourceText([{...raw,material_role:'site_result'}],candidate),undefined);
 const identicalLength = {...raw,material_role:'site_result',text:'A🌤B'};
 assert.equal(savedSiteSourceText([identicalLength],candidate),'A🌤B');
 const source = {...raw,material_role:'source_projection',text:'XYZ'};
 assert.equal(savedSiteSourceText([identicalLength,source],candidate),'XYZ');
 const evidence = {segments:[{source_id:'selected',start_char:0,end_char:3,text_preview:'XYZ'}]};
 assert.equal(savedSiteSourceText([identicalLength],candidate,evidence),'XYZ');
});

test('legacy classified queries match normalized page parameters only when ownership is unique', () => {
 const span = siteSpan('weather');
 const saved = siteResult(undefined, 'page', {station: 'A', period: {day: 2, month: 12}}, 'Saved classified query');
 const detail = siteDetail(span, 'page', {period: {month: 12, day: 2}, station: 'A'});
 const otherBody = siteResult(undefined, 'another-page', detail.input.parameters, 'Unrelated same-URL page');
 const evidence = {sites: [saved, otherBody].map(result => ({
   page_id: result.page_id, title: 'Registered forecast', parameters: result.parameters, status: 'complete', result,
 }))};
 const query = (spans, details, rows = evidence.sites, access = []) =>
   materialPages(spans, [], [], details, {operation: 'summary', evidence: {sites: rows, site_access: access}})[0].site.historical;
 assert.equal(query([span], [detail]).text, 'Saved classified query');
 assert.equal(query([span], [detail], evidence.sites.slice(1)), undefined);
 assert.equal(query([span], [detail], [...evidence.sites, {...evidence.sites[0], result: {...saved, call_id: 'different'}}]), undefined);
 assert.equal(query([span, siteSpan('other')], [detail]), undefined);
 assert.equal(query([span], [detail], evidence.sites, [
   {page_id: 'page', account_id: 'first'}, {page_id: 'page', account_id: 'second'},
 ]), undefined);
 const wrongCall = {sites: [{...evidence.sites[0], result: {...saved, call_id: 'different'}}]};
 const [bound] = materialPages([span], [{span_id: 'weather', call_id: 'expected'}], [], [detail],
   {operation: 'summary', evidence: wrongCall});
 assert.equal(bound.site.historical, undefined);
});

test('verified empty results keep their saved message and failures cannot borrow or replay it', () => {
 const empty = siteSpan('empty'), failed = siteSpan('failed', 'error'), blank = siteSpan('blank');
 const calls = [empty, failed, blank].map(span => ({span_id: span.span_id, call_id: span.span_id}));
 const history = trial([
   siteResult('empty', 'page', {group: 1}, 'No trips today', {empty: true}),
   {...siteResult('failed', 'page', {group: 2}, 'Untrusted result'), verified: false},
   siteResult('blank', 'page', {group: 3}, '   '),
 ]);
 const pages = materialPages([empty, failed, blank], calls, [], [
   siteDetail(empty, 'page', {group: 1}), siteDetail(failed, 'page', {group: 2}), siteDetail(blank, 'page', {group: 3}),
 ], history);
 assert.deepEqual(pages.map(page => [page.status, page.site.historical?.text]), [
   ['empty', 'No trips today'], ['error', undefined], ['success', undefined],
 ]);
 assert.equal(groupStatus(pages), 'partial');
});


test('query-node history previews use assessed answers and reject parameter diagnostics and unsupported answers',async()=>{
 const {savedTrialPreview}=await import('../src/trace-model.ts');
 const run={verified:true,node:{contract_valid:true,business_validation:'platform_model'},result:{body:'Selected weather material',validation:{business:'platform_model'},answer:{supported:true,answer:'广州夜间23°C'}}};
 const response=entry=>({data:{queries:[entry]}});
 assert.equal(savedTrialPreview(response(run)),'广州夜间23°C');
 assert.equal(savedTrialPreview(response({...run,verified:false})),undefined);
 assert.equal(savedTrialPreview(response({...run,node:{...run.node,business_validation:'not_assessed'}})),undefined);
 assert.equal(savedTrialPreview(response({...run,result:{...run.result,answer:{supported:false,answer:'Unsupported reply'}}})),undefined);
});
