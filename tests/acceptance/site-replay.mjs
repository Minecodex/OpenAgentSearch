// Query replay acceptance uses uploaded JS and explicit trial/activation gates.
// Historical auto-learning/cache-hit expectations belong to the retired admin flow.
import {test,before,after} from 'node:test';
import {writeFile} from 'node:fs/promises';
import {assert} from './proof.mjs';
import {secureSiteFixture,siteReplayAssetRequests} from '../site-fixture.mjs';
import {setup,close,admin,project,business,recorded,upstream,sleep,server} from './context.mjs';
import {acceptanceScope,acceptanceCases,acceptance} from './site-node-support.mjs';
let made,category,page,tls;
const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
const path=suffix=>'projects/'+made.project.id+'/site-'+suffix;
const pageInput=(name,url,extra={})=>({name,url,category_id:category.id,country:'CN',fields,protected:false,enabled:false,account_id:null,allowed_origins:[],...extra});
const source=String.raw`module.exports=async function query(ctx,input){
 const page=ctx.page;await page.wait(600);
 await page.fill('input[name=city]',input.city);await page.fill('input[name=date]',input.date);
 await page.select('select[name=metric]',input.metric||'Temperature');await page.submit('button[name=forecast-submit]');
 await page.waitFor('#results',{text:input.city==='Empty'?'No results':'12 degrees',timeout_ms:20000});
 return {status:input.city==='Empty'?'empty':'ready'};
};`;
const samples=[{city:'Beijing',date:'2026-11-29',metric:'Temperature'},{city:'Beijing',date:'2026-11-30',metric:'Temperature'}];
const questions=['Beijing weather on 2026-11-29','Beijing weather on 2026-11-30'];
async function install(resource,prefix=path('pages/')){
 const current=await admin(prefix+resource.id);return admin(prefix+resource.id+'/node',{source,description:'Fixture city query; the host owns full-page archival',requested_outputs:['Forecast value'],samples,sample_queries:questions,scope:acceptanceScope,acceptance_cases:acceptanceCases(current.fields),authoring_status:'complete',expected_version:current.version},'PUT');
}
async function create(name,url,extra={}){const value=await admin(path('pages'),pageInput(name,url,extra),'POST',201);await install(value);return value;}
async function terminal(id,state='complete',allowWaiting=false){
 const until=Date.now()+125000;let value;
 while(Date.now()<until){value=await admin(path('tasks/'+id));if(value.state===state||allowWaiting&&value.state==='waiting_user')return value;if(['complete','error','expired','cancelled'].includes(value.state)){await writeFile('artifacts/failed-node-replay-'+id+'.json',JSON.stringify(value,null,2));assert.fail(JSON.stringify({id,expected:state,state:value.state,error:value.error}));}await sleep(120);}
 await writeFile('artifacts/failed-node-replay-timeout-'+id+'.json',JSON.stringify(value,null,2));await admin(path('tasks/'+id),undefined,'DELETE').catch(()=>{});assert.fail('Owned replay trial exceeded its deadline: '+id+' '+value?.state);
}
async function trial(resource,query=questions[0],expected='complete'){
 const current=await admin(path('pages/')+resource.id),started=await admin(path('pages/')+resource.id+'/node-test',{query,expected_version:current.version},'POST',202);return terminal(started.id,expected);
}
async function replay(id){await recorded(id);const value=await admin('requests/'+id+'/export');return {value,entries:value.payloads.flatMap(payload=>(payload.replay||[]).filter(m=>m.kind==='webpage').map(material=>({payload,material})))};}
async function layout(id,material){return admin('requests/'+id+'/replay/'+material.material_id+'/layout');}
async function activate(prefix,id){const owner=prefix.match(/^projects\/([^/]+)\//)?.[1]||null,value=await acceptance(owner,{id});assert.equal(value.node.can_enable,true);return admin(prefix+id,{...Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins'].map(k=>[k,value[k]])),enabled:true,expected_version:value.version},'PUT');}
before(async()=>{await setup();tls=await secureSiteFixture();made=await project({name:'Uploaded node replay acceptance',list_timeout_ms:120000,summary_timeout_ms:120000,content_timeout_ms:120000});for(let n=0;n<200;n++){if((await admin('diagnostics')).scheduler.ready_interactive_workers>=1)break;assert.ok(n<199);await sleep(100);}category=await admin(path('categories'),{name:'Weather',description:'Weather for a city and date'},'POST',201);page=await create('Replay weather',upstream+'/site/weather?replay=trial&flow=query-node');});
after(async()=>{tls?.closeAllConnections();tls?.close();close();});

test('analysis excludes unsupported custom controls without archiving an analysis screen',async()=>{
 const started=await admin(path('analysis'),{url:upstream+'/site/flight-controls'},'POST',202),value=await terminal(started.id);assert.deepEqual(value.result.page.fields.map(f=>f.key).sort(),['city','date']);const {value:record,entries}=await replay(value.id);assert.equal(entries.length,0);const attempts=record.payloads.filter(p=>p.span.stage==='site_analyze');assert.equal(attempts.length,1);assert.ok(!attempts[0].input.page.controls.some(c=>c.tag==='div'&&c.role==='button'));
});
test('one frozen uploaded JS records distinct full snapshots for A B and A without archival refetches',async()=>{
 siteReplayAssetRequests.length=0;const calls=new Set(),dates=[];
 for(const query of [...questions,questions[0]]){
  const done=await trial(page,query),run=done.result.queries[0];assert.equal(run.verified,true);assert.equal(run.node.contract_valid,true);const {value,entries}=await replay(done.id);assert.equal(entries.length,1);const {payload,material}=entries[0];assert.equal(payload.span.stage,'site_query');assert.equal(material.call_id,run.call_id);assert.equal(material.media_type,'text/html');assert.equal(material.state,'complete');assert.match(material.body,/Forecast value: 12 degrees/);assert.ok(!material.body.includes('previous result')&&!material.body.includes('<script'));
  const count=siteReplayAssetRequests.length,view=await layout(done.id,material);assert.ok(['complete','partial'].includes(view.state));assert.match(view.srcdoc,/data:image\/png/);assert.match(view.srcdoc,/32,\s*64,\s*96/);const document=await admin('requests/'+done.id+'/replay/'+material.material_id+'/document');assert.match(document.markdown,/Archive marker trial/);assert.match(material.markdown,/Archive marker trial/,'direct answering retains the entire readable page');assert.equal(run.result.collection.selection_mode,'full_page');assert.equal(value.calls.filter(c=>c.stage==='site_collect').length,0);assert.ok(material.text.includes(run.parameters.date));await layout(done.id,material);assert.equal(siteReplayAssetRequests.length,count,'history reads never refetch resources');assert.ok(!value.calls.some(c=>c.stage==='site_step'));assert.ok(!JSON.stringify(done.result).includes('archive_body')&&!JSON.stringify(done.result).includes('srcdoc'));calls.add(material.call_id);dates.push(run.parameters.date);
 }
 assert.equal(calls.size,3);assert.deepEqual(dates,['2026-11-29','2026-11-30','2026-11-29']);for(const kind of ['style','image'])assert.equal(siteReplayAssetRequests.filter(r=>r.kind===kind&&r.case==='trial').length,3,'one source visit per input, no automatic learning replay');assert.equal((await admin(path('pages/')+page.id)).enabled,false);
});
test('classified results reuse the canonical query archive without a second reader call',async()=>{
 await activate(path('pages/'),page.id);const result=await business(made,'summary',{query:questions[0]});const {value,entries}=await replay(result.request_id),originals=entries.filter(e=>e.material.material_role==='site_result');assert.equal(result.data.sources.length,1);assert.equal(originals.length,1);assert.equal(originals[0].material.source_id,result.data.sources[0].id);assert.ok(!value.calls.some(c=>c.stage==='extract'));assert.match(originals[0].material.markdown,/Forecast value: 12 degrees/);
});
test('a bounded final source projection remains distinct from the complete saved page',async()=>{
 const brief=await project({name:'Node source projection',summary_snippets_only:true,body_limit:37,list_timeout_ms:120000,summary_timeout_ms:120000}),prefix='projects/'+brief.project.id+'/site-';const group=await admin(prefix+'categories',{name:'Weather',description:'Weather forecast'},'POST',201),resource=await admin(prefix+'pages',{...pageInput('Projected weather',upstream+'/site/weather?replay=projection'),category_id:group.id},'POST',201);await install(resource,prefix+'pages/');const current=await admin(prefix+'pages/'+resource.id),started=await admin(prefix+'pages/'+resource.id+'/node-test',{query:questions[0],expected_version:current.version},'POST',202);let done;for(let n=0;n<1000;n++){done=await admin(prefix+'tasks/'+started.id);if(['complete','error'].includes(done.state))break;await sleep(120);}assert.equal(done.state,'complete',JSON.stringify(done.error));await activate(prefix+'pages/',resource.id);
 const result=await business(brief,'summary',{query:questions[0]}),{value,entries}=await replay(result.request_id);assert.equal(result.data.sources.length,1);const id=result.data.sources[0].id,original=entries.find(e=>e.material.material_role==='site_result')?.material,projection=entries.find(e=>e.material.material_role==='source_projection'&&e.material.source_id===id)?.material;assert.ok(original&&projection);assert.ok(original.text.startsWith(projection.text));assert.ok(Array.from(projection.text).length>0&&Array.from(projection.text).length<=37);assert.equal(projection.lengths.text.retained,Array.from(projection.text).length);assert.ok(projection.lengths.markdown.retained<=37,'the limit applies to both Markdown and plain text');assert.ok(!value.calls.some(c=>c.stage==='extract'));const passages=value.evidence.segments.filter(s=>s.source_id===id);assert.ok(passages.length);for(const passage of passages)assert.equal(Array.from(projection.text).slice(passage.start_char,passage.end_char).join(''),passage.text_preview);
});
test('snapshot size failure retains verified Markdown while a proven zero retains its true empty state',async()=>{
 const large=await create('Oversized replay',upstream+'/site/weather?replay=oversized'),done=await trial(large),{entries}=await replay(done.id);assert.equal(done.result.verified,true);assert.equal(entries.length,1);const material=entries[0].material;assert.equal(material.media_type,'text/markdown');assert.equal(material.state,'incomplete');assert.ok(['site_archive_budget','site_archive_unavailable','site_archive_byte_limit'].includes(material.reason));assert.match(material.markdown,/12 degrees/);
 const empty=await trial(page,'Empty weather on 2026-11-29'),archived=await replay(empty.id);assert.equal(empty.result.queries[0].result.empty,true);assert.equal(archived.entries.length,1);assert.match(archived.entries[0].material.text,/No results/);
});
test('visible omitted graphics report a partial snapshot instead of a complete layout',async()=>{
 const visual=await create('Visual replay',upstream+'/site/weather?replay=visual'),done=await trial(visual),{entries}=await replay(done.id);assert.equal(entries.length,1);assert.equal(entries[0].material.layout_state,'partial');const view=await layout(done.id,entries[0].material);assert.equal(view.state,'partial');assert.ok(view.missing_resource_count>=1);
});
test('slow result readiness does not exhaust the query operation budget',async()=>{
 const slow=await create('Slow replay',upstream+'/site/weather?mode=slow&replay=slow'),done=await trial(slow),{entries}=await replay(done.id);assert.equal(done.result.verified,true);assert.ok(done.result.actions.length<32);assert.match(entries[0].material.markdown,/Forecast value: 12 degrees/);
});
test('collection, answering and all saved formats exclude hidden and shadow fallback text',async()=>{
 const masked=await create('Masked result',upstream+'/site/weather?replay=masked'),done=await trial(masked),{value,entries}=await replay(done.id);assert.equal(entries.length,1);for(const canary of ['Hidden trial result canary','Hidden rendering result canary','Unprojected shadow result canary'])assert.ok(!JSON.stringify(value).includes(canary),canary);assert.match(entries[0].material.markdown,/Visible custom result marker/);
});
test('an unsupported answer cannot publish the frozen private archive',async()=>{
 const done=await trial(page,questions[0]+' with unsupported detail','error'),{entries}=await replay(done.id);assert.equal(entries.length,0);assert.equal((await admin(path('pages/')+page.id)).node.can_enable,false);
});
test('protected query archives reject login walls and revoke saved text and layout after credential rotation',async()=>{
 let account=await admin(path('accounts'),{name:'Replay member',username:'replay-member',expected_identity:'replay-member',enabled:true,secret_action:'keep'},'POST',201);const member=await create('Private replay','https://host.docker.internal:18884/site/member?fresh=1&long=1&replay=private',{protected:true,account_id:account.id});const denied=await trial(member,questions[0],'error');assert.equal((await replay(denied.id)).entries.length,0);
 account=await admin(path('accounts/'+account.id),{name:account.name,username:account.username,expected_identity:account.expected_identity,enabled:true,expected_version:account.version,secret_action:'replace',secret:{password:'site-test-password'}},'PUT');const login=await admin(path('login'),{page_id:member.id},'POST',202);const signIn=await terminal(login.id,'complete',true);
 if(signIn.state==='waiting_user'){
  const observed=await admin(path('tasks/'+login.id+'/observe'));
  for(const name of ['username','password']){const field=observed.controls.find(c=>c.name===name);assert.ok(field);await admin(path('tasks/'+login.id+'/control'),{document_id:observed.document_id,ref:field.ref,credential_ref:name});}
  await admin(path('tasks/'+login.id+'/control'),{document_id:observed.document_id,kind:'key',key:'Return'});
  let signed;for(let n=0;n<150;n++){signed=await admin(path('tasks/'+login.id+'/observe'));if(!signed.auth_wall&&signed.results.some(r=>r.text.includes('Member forecast')))break;await sleep(100);}assert.ok(signed&&!signed.auth_wall);
  await admin(path('tasks/'+login.id+'/finish'),{expected_identity:'replay-member'});await terminal(login.id);
 }
 const done=await trial(member),{entries}=await replay(done.id);assert.equal(entries.length,1);assert.ok(['full_page','ai_regions'].includes(done.result.queries[0].result.collection.selection_mode));const material=entries[0].material;assert.match(material.body,/Protected paragraph 120/);for(const canary of ['Hidden aria member canary','Transparent member canary','site-test-password'])assert.ok(!JSON.stringify(material).includes(canary));assert.match(material.body,/<details[^>]*\bopen\b/);assert.match((await admin('requests/'+done.id+'/replay/'+material.material_id+'/document')).text,/Expanded visible member marker/);await layout(done.id,material);
 account=await admin(path('accounts/'+account.id));await admin(path('accounts/'+account.id),{name:account.name,username:account.username,expected_identity:account.expected_identity,enabled:true,expected_version:account.version,secret_action:'replace',secret:{password:'rotated-replay-password'}},'PUT');for(const suffix of ['', '/replay/'+material.material_id+'/layout','/replay/'+material.material_id+'/document'])await admin('requests/'+done.id+suffix,undefined,'GET',403);
});
