import {test,before,after} from 'node:test';
import {writeFile} from 'node:fs/promises';
import {assert} from './proof.mjs';
import {secureSiteFixture,siteReplayAssetRequests} from '../site-fixture.mjs';
import {setup,close,admin,project,business,recorded,upstream,sleep,server,learnWorkflow} from './context.mjs';

let made,category,page,tls,account,member;
const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
const path=suffix=>'projects/'+made.project.id+'/site-'+suffix;
const input=(name,url,extra={})=>({name,url,category_id:category.id,country:'CN',fields,protected:false,enabled:true,account_id:null,allowed_origins:[],...extra});
async function failureEvidence(id){
 try{await recorded(id);const exported=await admin('requests/'+id+'/export');exported.fixture_requests=server.requests.map(({method,request_url,received_at})=>({method,request_url,received_at}));await writeFile('artifacts/failed-site-replay-'+id+'.json',JSON.stringify(exported,null,2));}catch{}
}
async function task(id,state='complete'){
 const until=Date.now()+310000;let last;
 while(Date.now()<until){
  const value=await admin(path('tasks/'+id));last=value;if(value.state===state)return value;
  if(['complete','error','expired','cancelled'].includes(value.state)){
   await failureEvidence(id);
   assert.fail(JSON.stringify({id,expected:state,state:value.state,error:value.error}));
  }
  await sleep(100);
 }
 try{await admin(path('tasks/'+id),undefined,'DELETE');}catch{}
 await failureEvidence(id);
 assert.fail(JSON.stringify({id,expected:state,state:last?.state,reason:'Task did not finish within its five-minute budget and cleanup grace'}));
}
async function trial(page,query='Beijing weather',extra={}){
 const started=await admin(path('trials'),{page_id:page.id,query,current_time:'2026-11-29T10:00:00+08:00',...extra},'POST',202);
 return task(started.id);
}
async function replay(id){
 await recorded(id);const value=await admin('requests/'+id+'/export');
 const entries=value.payloads.flatMap(payload=>(payload.replay||[]).filter(item=>item.kind==='webpage').map(item=>({payload,material:item})));
 return {value,entries};
}
async function layout(id,material){return admin('requests/'+id+'/replay/'+material.material_id+'/layout');}

before(async()=>{
 await setup();tls=await secureSiteFixture();made=await project({name:'Site replay acceptance'});
 for(let n=0;n<200;n++){if((await admin('diagnostics')).scheduler.ready_workers>=1)break;assert.ok(n<199);await sleep(100);}
 category=await admin(path('categories'),{name:'Weather',description:'Weather for a city and date'},'POST',201);
 page=await admin(path('pages'),input('Replay weather',upstream+'/site/weather?replay=trial'),'POST',201);
});
after(async()=>{tls?.closeAllConnections();tls?.close();close();});

test('analysis corrects custom passenger controls to supported native fields without archiving analysis screens',async()=>{
 const created=await admin(path('analysis'),{url:upstream+'/site/flight-controls'},'POST',202),value=await task(created.id);
 assert.deepEqual(value.result.page.fields.map(field=>field.key).sort(),['city','date']);
 const {value:exported,entries}=await replay(value.id);assert.equal(entries.length,0);
 const attempts=exported.payloads.filter(payload=>payload.span.stage==='site_analyze');assert.equal(attempts.length,2);
 assert.deepEqual(attempts[1].input._correction.allowed_field_tags,['input','select','textarea']);
 assert.ok(attempts[1].input._correction.invalid_field_refs.some(field=>field.observed_tag==='div'&&field.reason==='unsupported_control_tag'));
});

test('schema-invalid tool plans preserve valid query groups across one correction without executing the rejected call',async()=>{
 const result=await trial(page,'Beijing weather tool-schema-repair');
 const {value}=await replay(result.id),attempts=value.payloads.filter(p=>p.span.stage==='site_plan');
 assert.equal(attempts.length,2);assert.equal(attempts[0].span.status,'error');assert.equal(attempts[1].span.status,'success');
 assert.equal(attempts[1].input._correction.retain_groups.length,1);
 assert.deepEqual(attempts[1].input._correction.retain_groups[0].parameters,attempts[1].output.pages[0].queries[0].parameters);
 assert.deepEqual(attempts[1].output.pages[0].queries[0].requested_outputs,['Weather','Temperature']);
 assert.equal(value.calls.filter(c=>c.stage==='site_query').length,2,'a cold learned query is independently replayed before activation');
 const started=await admin(path('trials'),{page_id:page.id,query:'Beijing weather tool-schema-drop-valid'},'POST',202);
 const failed=await task(started.id,'error');assert.equal(failed.error.code,'SITE_MODEL_INVALID');
 assert.equal(failed.error.details.reason,'retained_query_changed');
 assert.equal((await admin(path('pages/'+page.id))).enabled,true,'a planning error did not execute or invalidate the verified webpage operation');
 const {value:rejected}=await replay(failed.id);assert.equal(rejected.calls.filter(c=>c.stage==='site_query').length,0);
 assert.ok(!JSON.stringify(failed.error).includes('_rejected_result'));
 const repeated=await admin(path('trials'),{page_id:page.id,query:'Beijing weather tool-schema-repeat-invalid'},'POST',202);
 const invalid=await task(repeated.id,'error');assert.equal(invalid.error.code,'MODEL_FORMAT_INVALID');
 assert.ok(!JSON.stringify(invalid.error).includes('_rejected_result'));
 const {value:attempted}=await replay(invalid.id);
 assert.equal(attempted.calls.filter(c=>c.stage==='site_plan').length,2);
 assert.equal(attempted.calls.filter(c=>c.stage==='site_query').length,0);
});

test('verified trial archives same-submission HTML and MD with passive resources once per parameter group',async()=>{
 siteReplayAssetRequests.length=0;
 const result=await trial(page,'Beijing weather two dates',{relearn:true});assert.equal(result.result.queries.length,2);
 assert.ok(result.result.queries.every(q=>q.flow.cache_hit===false&&q.flow.replay_verified));
 const {entries}=await replay(result.id);assert.equal(entries.length,2);
 const calls=new Set(),dates=new Set();
 for(const {payload,material} of entries){
  assert.equal(payload.span.stage,'site_query');assert.equal(material.media_type,'text/html');assert.equal(material.state,'complete');
  assert.match(material.body,/Forecast value: 12 degrees/);assert.ok(!material.body.includes('Forecast value: previous result'));
  assert.match(material.markdown,/Beijing/);assert.match(material.text,/12 degrees/);
  assert.ok(!material.body.includes('<script'),'archived business DOM excludes scripts');
  calls.add(material.call_id);dates.add(material.text.match(/2026-11-(?:29|30)/)?.[0]);
  const view=await layout(result.id,material);assert.ok(['complete','partial'].includes(view.state));
  assert.match(view.srcdoc,/data:image\/png/);assert.match(view.srcdoc,/32,\s*64,\s*96/);
  const document=await admin('requests/'+result.id+'/replay/'+material.material_id+'/document');
  assert.match(document.markdown,/Archive marker trial/);assert.match(document.text,/Forecast value: 12 degrees/);
  assert.doesNotMatch(material.markdown,/Archive marker trial/);
  await admin('requests/'+result.id+'/replay/00000000-0000-4000-8000-000000000099/document',undefined,'GET',404);
 }
 assert.equal(calls.size,2);assert.deepEqual([...dates].sort(),['2026-11-29','2026-11-30']);
 assert.equal(siteReplayAssetRequests.filter(r=>r.kind==='style'&&r.case==='trial').length,4,'two groups each navigate once for learning and once for independent replay; archiving never refetches');
 assert.equal(siteReplayAssetRequests.filter(r=>r.kind==='image'&&r.case==='trial').length,4);
 const wire=JSON.stringify(result.result);assert.ok(!wire.includes('srcdoc')&&!wire.includes('archive_body')&&!wire.includes('<!DOCTYPE'),'private archival transport is not returned in the task result');
 siteReplayAssetRequests.length=0;
 const warm=await trial(page,'Show me the Beijing weather for two dates');
 assert.equal(warm.result.queries.length,2);assert.ok(warm.result.queries.every(q=>q.flow.cache_hit===true&&q.verified));
 const repeated=await replay(warm.id);assert.equal(repeated.entries.length,2);
 assert.ok(!repeated.value.calls.some(call=>call.stage==='site_step'));
 for(const kind of ['style','image'])assert.equal(siteReplayAssetRequests.filter(r=>r.kind===kind&&r.case==='trial').length,2);
});

test('classified business results reuse the same site material without duplicate source replay',async()=>{
 const result=await business(made,'summary',{query:'Beijing weather two dates',current_time:'2026-11-29T10:00:00+08:00'});
 const {value,entries}=await replay(result.request_id);
 const originals=entries.filter(row=>row.material.material_role==='site_result');
 assert.equal(result.data.sources.length,2);assert.equal(originals.length,2);
 const siteCalls=value.calls.filter(call=>call.stage==='site_query').map(call=>call.call_id);
 assert.deepEqual([...new Set(originals.map(row=>row.material.call_id))].sort(),siteCalls.sort());
 assert.ok(entries.every(row=>row.material.source_id&&row.material.markdown.includes('Forecast value: 12 degrees')));
 assert.equal(new Set(originals.map(row=>row.material.material_id)).size,2);
});

test('verified site material reaches synthesis even in snippet mode and retains its bounded projection',async()=>{
 const brief=await project({name:'Site snippet projection',summary_snippets_only:true,body_limit:37});
 const prefix='projects/'+brief.project.id+'/site-';
 const group=await admin(prefix+'categories',{name:'Weather',description:'Weather forecast'},'POST',201);
 const projectedPage=await admin(prefix+'pages',{...input('Projected weather',upstream+'/site/weather?replay=projection'),category_id:group.id},'POST',201);
 await learnWorkflow(brief.project.id,projectedPage);
 const result=await business(brief,'summary',{query:'Beijing weather',current_time:'2026-11-29T10:00:00+08:00'});
 assert.equal(result.data.sources.length,1);const source=result.data.sources[0];assert.equal(source.kind,'body');
 const {value:exported,entries}=await replay(result.request_id),original=entries.find(row=>row.material.material_role==='site_result')?.material;
 const projection=entries.find(row=>row.material.material_role==='source_projection'&&row.material.source_id===source.id)?.material;
 assert.ok(original&&projection,'canonical page and distinct final projection are retained');
 assert.match(original.markdown,/Forecast value: 12 degrees/);
 assert.equal(projection.text,Array.from(original.text).slice(0,37).join(''));
 assert.ok(!exported.calls.some(c=>c.stage==='extract'),'verified material is not fetched a second time');
 const passages=exported.evidence.segments.filter(segment=>segment.source_id===source.id);
 assert.ok(passages.length>0);for(const passage of passages)assert.equal(Array.from(projection.text).slice(passage.start_char,passage.end_char).join(''),passage.text_preview);
 assert.ok(Array.from(projection.text).length<=37);assert.notEqual(projection.text,original.text);
});

test('snapshot size failure retains verified Markdown and explicit zero retains its actual empty text',async()=>{
 const large=await admin(path('pages'),input('Oversized replay',upstream+'/site/weather?replay=oversized'),'POST',201);
 const value=await trial(large);assert.equal(value.result.verified,true);
 const {entries}=await replay(value.id);assert.equal(entries.length,1);
 const material=entries[0].material;assert.equal(material.media_type,'text/markdown');assert.equal(material.state,'incomplete');
 assert.ok(['site_archive_budget','site_archive_unavailable','site_archive_byte_limit'].includes(material.reason));assert.match(material.markdown,/12 degrees/);
 assert.equal(material.layout_state,undefined);
 const zero=await admin(path('trials'),{page_id:page.id,query:'Empty weather',parameters:{city:'Empty',date:'2026-11-29',metric:'Temperature'}},'POST',202);
 const empty=await task(zero.id);assert.equal(empty.result.result.empty,true);
 const archived=await replay(zero.id);assert.equal(archived.entries.length,1);assert.match(archived.entries[0].material.text,/No results/);
});

test('omitted visible graphics mark layout partial instead of claiming a complete copy',async()=>{
 const visual=await admin(path('pages'),input('Visual replay',upstream+'/site/weather?replay=visual'),'POST',201);
 const value=await trial(visual),{entries}=await replay(value.id);assert.equal(entries.length,1);
 const material=entries[0].material;assert.equal(material.media_type,'text/html');assert.equal(material.layout_state,'partial');
 const view=await layout(value.id,material);assert.equal(view.state,'partial');assert.ok(view.missing_resource_count>=1);
});

test('an outstanding query response can finish within the trial deadline without exhausting model actions',async()=>{
 const slow=await admin(path('pages'),input('Slow replay',upstream+'/site/weather?mode=slow&replay=slow'),'POST',201);
 const value=await trial(slow);assert.equal(value.result.verified,true);
 assert.ok(value.result.actions.length<32,'waiting for a response must not exhaust the action budget');
 const {entries}=await replay(value.id);assert.equal(entries.length,1);assert.match(entries[0].material.markdown,/Forecast value: 12 degrees/);
});

test('ordinary trial text, model observation and webpage replay exclude hidden descendants of visible results',async()=>{
 const masked=await admin(path('pages'),input('Masked result',upstream+'/site/weather?replay=masked'),'POST',201);
 const value=await trial(masked);assert.equal(value.result.verified,true);
 const {value:exported,entries}=await replay(value.id);assert.equal(entries.length,1);
 assert.match(entries[0].material.markdown,/Forecast value: 12 degrees/);
 for(const canary of ['Hidden trial result canary','Hidden rendering result canary','Unprojected shadow result canary'])assert.ok(!JSON.stringify(exported).includes(canary),'hidden text is excluded from returned result, model material and every archived format');
 assert.match(entries[0].material.markdown,/Visible custom result marker/,'ordinary rendered custom elements remain supported');
});

test('protected direct reads archive only business content and revoke both text and layout access',async()=>{
 account=await admin(path('accounts'),{name:'Replay member',username:'replay-member',expected_identity:'replay-member',enabled:true,secret_action:'keep'},'POST',201);
 member=await admin(path('pages'),input('Private replay','https://host.docker.internal:18884/site/member',{protected:true,account_id:account.id}),'POST',201);
 const denied=await admin(path('trials'),{page_id:member.id,query:'Beijing weather'},'POST',202);
 let stopped;for(let n=0;n<150;n++){stopped=await admin(path('tasks/'+denied.id));if(stopped.state==='error')break;await sleep(100);}assert.equal(stopped.state,'error');
 assert.equal((await replay(denied.id)).entries.length,0,'an authentication wall is never archived as business content');
 account=await admin(path('accounts/'+account.id),{name:account.name,username:account.username,expected_identity:account.expected_identity,enabled:true,expected_version:account.version,secret_action:'replace',secret:{password:'site-test-password'}},'PUT');
 const started=await admin(path('login'),{page_id:member.id},'POST',202);await task(started.id,'waiting_user');
 const observed=await admin(path('tasks/'+started.id+'/observe'));
 for(const name of ['username','password']){const field=observed.controls.find(control=>control.name===name);assert.ok(field);await admin(path('tasks/'+started.id+'/control'),{document_id:observed.document_id,ref:field.ref,credential_ref:name});}
 await admin(path('tasks/'+started.id+'/control'),{document_id:observed.document_id,kind:'key',key:'Return'});
 let signed;for(let n=0;n<150;n++){signed=await admin(path('tasks/'+started.id+'/observe'));if(!signed.auth_wall&&signed.results.some(r=>r.text.includes('Member forecast')))break;await sleep(100);}
 await admin(path('tasks/'+started.id+'/finish'),{expected_identity:'replay-member'});
 await learnWorkflow(made.project.id,member,{query:'Read member forecast',mode:'read',parameters:{},constraints:{document:'Member forecast'}});
 const result=await business(made,'content',{url:member.url+'?long=1&replay=private'});
 const {entries}=await replay(result.request_id);assert.equal(entries.length,1);
 const material=entries[0].material;assert.match(material.text,/Protected paragraph 120/);assert.match(material.body,/Member forecast/);
 for(const canary of ['Hidden aria member canary','Transparent member canary'])assert.ok(!JSON.stringify(material).includes(canary),'hidden private content is excluded from every format');
 assert.match(material.body,/<details[^>]*\bopen\b/);assert.match(material.text,/Expanded visible member marker/);
 assert.ok(!JSON.stringify(material).includes('site-test-password'));await layout(result.request_id,material);
 await admin(path('accounts/'+account.id),{name:account.name,username:account.username,expected_identity:account.expected_identity,enabled:true,expected_version:account.version,secret_action:'replace',secret:{password:'rotated-replay-password'}},'PUT');
 await admin('requests/'+result.request_id,undefined,'GET',403);
 await admin('requests/'+result.request_id+'/replay/'+material.material_id+'/layout',undefined,'GET',403);
 await admin('requests/'+result.request_id+'/replay/'+material.material_id+'/document',undefined,'GET',403);
});
