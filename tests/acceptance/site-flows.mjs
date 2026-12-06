import {test,before,beforeEach,after} from 'node:test';
import {writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {recordBrowserRuntime} from '../resources.mjs';
import {assert} from './proof.mjs';
import {siteFlowVariants,siteFlowModes,siteFlowEmptyTexts,siteFlowOutputLabels,siteAuthEvents,secureSiteFixture} from '../site-fixture.mjs';
import {setup,close,admin,endpoint,project,business,recorded,upstream,server,sleep,sql} from './context.mjs';
let made,category,tls;
const path=suffix=>'projects/'+made.project.id+'/site-'+suffix;
const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true}];
const conditions={city:'Beijing',date:'2026-11-29'};
const edit=(p,extra)=>Object.assign(Object.fromEntries(['name','url','country','category_id','account_id','fields','protected','enabled','allowed_origins','login_origins'].filter(k=>p[k]!==undefined).map(k=>[k,p[k]])),{expected_version:p.version},extra);
async function webpage(name,key,extra={}){
 return admin(path('pages'),{name,url:upstream+'/site/weather?flow='+key,category_id:category.id,country:'CN',fields,protected:false,enabled:true,account_id:null,allowed_origins:[],...extra},'POST',201);
}
async function terminal(id,scope=path){
 const until=Date.now()+310000;
 while(Date.now()<until){const task=await admin(scope('tasks/'+id));if(['complete','error','cancelled','expired'].includes(task.state))return task;await sleep(130);}
 assert.fail('Workflow task did not finish within its total budget');
}
async function trial(page,query='Beijing weather',params=conditions,extra={}){
 const scope=suffix=>'projects/'+page.project_id+'/site-'+suffix;
 const task=await admin(scope('trials'),{page_id:page.id,query,parameters:params,...extra},'POST',202),done=await terminal(task.id,scope);
 if(done.state!=='complete'){
  try{await recorded(task.id);await writeFile('artifacts/failed-flow-'+task.id+'.json',JSON.stringify(await admin('requests/'+task.id+'/export'),null,2));}catch{}
 }
 assert.equal(done.state,'complete',JSON.stringify(done.error));return done;
}
async function trace(id){await recorded(id);return admin('requests/'+id+'/export');}
async function isolatedWebpage(name,key){
 const owner=await project({name}),scope=suffix=>'projects/'+owner.project.id+'/site-'+suffix;
 const category=await admin(scope('categories'),{name:'Weather',description:'Weather queries'},'POST',201);
 const page=await admin(scope('pages'),{name,url:upstream+'/site/weather?flow='+key,category_id:category.id,country:'CN',fields,protected:false,enabled:true,account_id:null,allowed_origins:[]},'POST',201);
 return {owner,scope,page};
}
before(async()=>{
 await setup();tls=await secureSiteFixture();
 for(let n=0;n<150;n++){if((await admin('diagnostics')).scheduler.ready_workers>=1)break;await sleep(100);}
});
beforeEach(async()=>{
 // A business query must not fan out to enabled pages left by earlier cases.
 made=await project({name:'Executable workflow acceptance'});
 category=await admin(path('categories'),{name:'Weather',description:'Weather for a place and date'},'POST',201);
});
after(()=>{tls?.closeAllConnections();tls?.close();close();});

test('planning retries a dropped model connection or a temporary HTTP failure before opening Firefox',async()=>{
 for(const mode of ['reset','http','reset-tool']){
  const {page,scope}=await isolatedWebpage('Planning recovery '+mode,'plan-'+mode);
  const started=await admin(scope('trials'),{page_id:page.id,query:'Beijing weather flow-plan-'+mode+(mode==='reset-tool'?' tool-schema-recover':'')},'POST',202);
  const done=await terminal(started.id,scope);
  if(done.state!=='complete')await writeFile('artifacts/failed-plan-recovery-'+done.id+'.json',JSON.stringify(await trace(done.id),null,2));
  assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.verified,true);
  assert.equal(done.result.queries[0].flow.attempts,1,'planning retries do not burn browser learning attempts');
  const history=await trace(done.id),plans=history.calls.filter(c=>c.stage==='site_plan');
  assert.equal(plans.length,mode==='reset-tool'?3:2);assert.equal(plans.filter(c=>c.status==='error').length,mode==='reset-tool'?2:1);
  assert.ok(plans.some(c=>c.error_code===(mode==='http'?'UPSTREAM_UNAVAILABLE':'MODEL_FAILED')));
  const payloads=history.payloads.filter(p=>p.span.stage==='site_plan');
  assert.equal(payloads.filter(p=>p.input._correction).length,mode==='reset-tool'?1:0,'a network error does not consume the schema correction');
  const sorted=payloads.sort((a,b)=>a.span.start_offset_ms-b.span.start_offset_ms);
  assert.ok(sorted[1].span.start_offset_ms-sorted[0].span.start_offset_ms-sorted[0].span.duration_ms>=900);
 }
});

test('planning connection failures stop after three calls while authentication failures are never retried',async()=>{
 for(const mode of ['down','denied']){
  const {page,scope}=await isolatedWebpage('Planning failure '+mode,'plan-'+mode);
  const started=await admin(scope('trials'),{page_id:page.id,query:'Beijing weather flow-plan-'+mode},'POST',202);
  const done=await terminal(started.id,scope);assert.equal(done.state,'error');
  const history=await trace(done.id),plans=history.calls.filter(c=>c.stage==='site_plan');
  assert.equal(plans.length,mode==='down'?3:1);
  assert.equal(done.error.code,mode==='down'?'MODEL_FAILED':'UPSTREAM_CREDENTIALS_INVALID');
  if(mode==='down'){
   assert.equal(done.error.details.phase,'model_request');
   assert.ok(['connect','request','transport'].includes(done.error.details.transport_kind));
   assert.ok(!JSON.stringify(done.error.details).includes('http'),'transport diagnostics do not expose an endpoint URL');
  }
  assert.ok(!history.calls.some(c=>c.stage==='site_query'||c.stage==='site_step'),'no browser opens without a plan');
  assert.equal((await admin(scope('pages/')+page.id)).enabled,false);
 }
});

test('temporary model backend failures retry with backoff inside the same learning deadline',async()=>{
 const {page}=await isolatedWebpage('Transient platform weather','platform-retry');
 const done=await trial(page,'Beijing weather flow-platform-retry');assert.equal(done.result.verified,true);
 assert.equal(done.result.queries[0].flow.attempts,2);
 const history=await trace(done.id),queries=history.payloads.filter(p=>p.span.stage==='site_query');
 assert.equal(queries[0].span.status,'error');
 assert.ok(queries[1].span.start_offset_ms-queries[0].span.start_offset_ms-queries[0].span.duration_ms>=900,'retry yields to platform recovery before opening a new job');
});

test('a learning task waits for its configured executor to return without exhausting retry attempts',async()=>{
 const name=process.env.OAS_TEST_BROWSER;assert.match(name,/^oas-local-[a-f0-9]+-browser$/);
 const info=JSON.parse(execFileSync('docker',['inspect',name],{encoding:'utf8'}))[0];
 assert.equal(info.HostConfig.CgroupParent,'/oas-dev-budget');assert.equal(info.Config.Labels['oas.resource-budget'],'bounded');
 const {owner,scope,page}=await isolatedWebpage('Executor recovery weather','executor-recovery');
 recordBrowserRuntime(name,'before-executor-restart',{file:process.env.OAS_RUNTIME_FILE,suite:'acceptance/site-flows.mjs'});
 execFileSync('docker',['stop','--timeout','2',name],{stdio:'pipe'});
 let restarted=false;
 try{
  for(let n=0;;n++){if((await admin('diagnostics')).scheduler.ready_workers===0)break;assert.ok(n<150);await sleep(100);}
  const started=await admin(scope('trials'),{page_id:page.id,query:'Beijing weather',parameters:conditions},'POST',202);
  for(let n=0;;n++){const state=(await admin(scope('tasks/'+started.id))).state;if(state==='running')break;assert.equal(state,'pending');assert.ok(n<100);await sleep(50);}
  await sleep(500);assert.equal((await admin(scope('tasks/'+started.id))).state,'running');
  execFileSync('docker',['start',name],{stdio:'pipe'});restarted=true;
  recordBrowserRuntime(name,'after-executor-restart',{file:process.env.OAS_RUNTIME_FILE,suite:'acceptance/site-flows.mjs'});
  const done=await terminal(started.id,scope);assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.verified,true);
  assert.equal((await admin(scope('pages/'+page.id))).enabled,true);
  recordBrowserRuntime(name,'before-business-executor-restart',{file:process.env.OAS_RUNTIME_FILE,suite:'acceptance/site-flows.mjs'});
  restarted=false;execFileSync('docker',['stop','--timeout','2',name],{stdio:'pipe'});
  for(let n=0;;n++){if((await admin('diagnostics')).scheduler.ready_workers===0)break;assert.ok(n<150);await sleep(100);}
  const pending=business(owner,'list',{query:'Beijing weather',current_time:'2026-11-29T10:00:00+08:00'});pending.catch(()=>{});
  await sleep(500);assert.equal((await admin(scope('pages/'+page.id))).enabled,true);
  execFileSync('docker',['start',name],{stdio:'pipe'});restarted=true;
  recordBrowserRuntime(name,'after-business-executor-restart',{file:process.env.OAS_RUNTIME_FILE,suite:'acceptance/site-flows.mjs'});
  const result=await pending;assert.ok(result.data.items.length);
  assert.equal((await trace(result.request_id)).calls.filter(c=>c.stage==='site_step').length,0);
  assert.equal((await admin(scope('pages/'+page.id))).flow.task_id,started.id,'temporary executor downtime does not schedule webpage repair');
 }finally{if(!restarted)execFileSync('docker',['start',name],{stdio:'pipe'});}
});

test('a webpage is unavailable until learned actions independently replay, and new values need no browser model',async()=>{
 const page=await webpage('Reusable weather','reuse');assert.equal(page.enabled,false);assert.equal(page.flow.state,'unverified');
 await admin(path('pages/'+page.id),edit(page,{enabled:true}),'PUT',409);
 const learned=await trial(page);assert.equal(learned.result.queries[0].flow.replay_verified,true);
 const enabled=await admin(path('pages/'+page.id));assert.equal(enabled.enabled,true);assert.equal(enabled.flow.state,'ready');
 await admin(path('tasks/'+learned.id),undefined,'DELETE');assert.equal((await admin(path('pages/'+page.id))).enabled,true,'a late cancellation cannot switch off a completed successful trial');
 const first=await trace(learned.id);assert.ok(first.calls.some(c=>c.stage==='site_step'));
 const next=await trial(enabled,'Shanghai weather',{city:'Shanghai',date:'2026-11-30'});
 assert.equal(next.result.verified,true);assert.match(next.result.result.body,/Shanghai/);assert.match(next.result.result.body,/2026-11-30/);
 const warm=await trace(next.id);assert.equal(warm.calls.filter(c=>c.kind==='model').length,0);
 assert.equal(next.result.queries[0].flow.cache_hit,true);
 const result=await business(made,'list',{query:'Beijing weather',current_time:'2026-11-29T10:00:00+08:00'});
 const businessTrace=await trace(result.request_id);assert.equal(businessTrace.calls.filter(c=>c.stage==='site_step').length,0);
 const summary=await business(made,'summary',{query:'Please summarize the weather in Beijing',current_time:'2026-11-29T10:00:00+08:00'});
 const summaryTrace=await trace(summary.request_id);
 assert.equal(summaryTrace.calls.filter(c=>c.stage==='site_step').length,0);
 assert.ok(summaryTrace.evidence.sites.some(row=>row.result?.flow?.cache_hit===true));
 const synthesis=summaryTrace.payloads.find(p=>p.span.stage==='synthesis');
 assert.ok(synthesis);assert.match(JSON.stringify(synthesis.input),/Please summarize the weather in Beijing/);
 assert.match(JSON.stringify(synthesis.input),/Forecast value/);
});

test('a cached table extraction follows changing row counts, filters conflicting rows and rejects a wholly wrong result',async()=>{
 const key='collection-counts',page=await admin(path('pages'),{name:'Table query',url:upstream+'/site/table-flow?flow='+key,category_id:category.id,country:'CN',fields,protected:false,enabled:true,account_id:null,allowed_origins:[]},'POST',201);
 try{
  const learned=await trial(page,'Beijing weather collection');assert.equal(learned.result.verified,true);
  assert.ok(learned.result.result.body.includes('Train-2'));assert.ok(!learned.result.result.body.includes('OLD_RESULT'));
  const learning=await trace(learned.id),finished=learning.payloads.find(p=>p.span.stage==='site_step'&&p.output?.action?.action==='finish');
  assert.equal(finished.output.content_refs.length,1,'the model chooses a result table rather than enumerating rows');
  assert.ok(finished.input.observation.results.some(r=>r.ref===finished.output.content_refs[0]&&r.collection_hint?.row_count===2));
  for(const [date,last] of [['2026-11-30',3],['2026-12-01',344],['2026-11-29',2]]){
   const warmed=await trial(page,'Beijing weather collection',{city:'Beijing',date});
   assert.equal(warmed.result.verified,true);assert.equal(warmed.result.queries[0].flow.cache_hit,true);
   assert.ok(warmed.result.result.body.includes('Train-'+last));assert.ok(warmed.result.result.body.includes('Fare'));
   assert.ok(!warmed.result.result.body.includes('Train-'+(last+1)+'\n'));assert.ok(!warmed.result.result.body.includes('OLD_RESULT'));
   assert.equal((await trace(warmed.id)).calls.filter(c=>c.stage==='site_step').length,0);
  }
  siteFlowModes.set(key,'mixed');
  const filtered=await trial(page,'Beijing weather collection',{city:'Beijing',date:'2026-11-30'});
  assert.equal(filtered.result.verified,true);assert.equal(filtered.result.result.filtered_row_count,1);
  assert.ok(!filtered.result.result.body.includes('2026-11-28'));
  assert.equal((await trace(filtered.id)).calls.filter(c=>c.stage==='site_step').length,0);
  siteFlowModes.set(key,'wrong_all');
  const started=await admin(path('trials'),{page_id:page.id,query:'Beijing weather collection',parameters:{city:'Beijing',date:'2026-11-30'}},'POST',202),rejected=await terminal(started.id);
  assert.equal(rejected.state,'error');assert.equal(rejected.error.code,'SITE_CONDITION_MISMATCH');
  assert.equal((await admin(path('pages/')+page.id)).enabled,false,'a mismatched row cannot be delivered through a collection reference');
 }finally{siteFlowModes.delete(key);}
});

test('observed result-link references deliver names and current URLs and replay a different search term',async()=>{
 const page=await admin(path('pages'),{name:'Series query',url:upstream+'/site/link-flow?flow=link-values',category_id:category.id,country:'CN',fields:[{key:'term',label:'Search',type:'text',required:true}],protected:false,enabled:true,account_id:null,allowed_origins:[]},'POST',201);
 const learned=await trial(page,'Search gdp',{term:'gdp'},{constraints:{search_term:'GDP'}});
 assert.equal(learned.result.verified,true);assert.ok(learned.result.result.body.includes('/site/series/gdp-1'));
 const warm=await trial(page,'Which series cover inflation? Use the CPI search.',{term:'cpi'},{constraints:{search_term:'cpi'},requested_outputs:['current series links and names']});
 assert.equal(warm.result.verified,true);assert.equal(warm.result.queries[0].flow.cache_hit,true);
 assert.ok(warm.result.result.body.includes('/site/series/cpi-1'));assert.ok(!warm.result.result.body.includes('/site/series/gdp-'));
 assert.equal((await trace(warm.id)).calls.filter(c=>c.stage==='site_step').length,0);
});

test('warm zero-result variants share the native verifier and a proven empty trial can activate a workflow',async()=>{
 const page=await webpage('Zero weather','zero');await trial(page);
 for(const text of ['Sold out','No records','无票']){
  siteFlowEmptyTexts.set('zero',text);
  const result=await trial(page,'Empty weather',{city:'Empty',date:'2026-11-30'});
  assert.equal(result.result.result.empty,true);assert.equal((await trace(result.id)).calls.filter(c=>c.kind==='model').length,0);
  assert.equal((await admin(path('pages/'+page.id))).enabled,true);
 }
 const cold=await webpage('Initially empty weather','empty-cold');const result=await trial(cold,'Empty weather',{city:'Empty',date:'2026-11-29'});
 assert.equal(result.result.result.empty,true);assert.equal((await admin(path('pages/'+cold.id))).enabled,true);
});

test('a planned date matching the initial default is actually written before learning can submit, then new dates replay',async()=>{
 const page=await webpage('Default date workflow','default-date',{url:upstream+'/site/weather?flow=default-date&initial_date=2026-11-29'});
 const learned=await trial(page,'Beijing weather flow-default-date');assert.equal(learned.result.verified,true);
 assert.ok(learned.result.queries[0].actions.some(a=>a.action==='fill'&&a.value==='2026-11-29'),'independent replay includes a real date write');
 const first=await trace(learned.id);assert.ok(first.payloads.some(p=>p.input?._correction?.required_parameter_writes?.some(w=>w.field==='date')),'premature submission is corrected before executing it');
 const warm=await trial(page,'Beijing weather',{city:'Beijing',date:'2026-11-30'});
 assert.equal(warm.result.verified,true);assert.match(warm.result.result.body,/2026-11-30/);
 assert.equal(warm.result.queries[0].flow.cache_hit,true);assert.equal((await trace(warm.id)).calls.filter(c=>c.stage==='site_step').length,0);
});

test('free-form output wording does not relearn an identical question or the same text-parameter question pattern',async()=>{
 const page=await webpage('Stable question workflow','output-wording');
 const natural=async query=>terminal((await admin(path('trials'),{page_id:page.id,query},'POST',202)).id);
 try{
  siteFlowOutputLabels.set(page.id,['Weather','Temperature']);
  const learned=await natural('Beijing weather');assert.equal(learned.state,'complete');assert.equal(learned.result.verified,true);
  for(const [query,labels,city] of [['Beijing weather',['Forecast conditions','Degrees'],'Beijing'],['Tokyo weather',['Forecast details','Weather info'],'Tokyo']]){
   siteFlowOutputLabels.set(page.id,labels);
   const warm=await natural(query);assert.equal(warm.state,'complete',JSON.stringify(warm.error));assert.equal(warm.result.verified,true);
   assert.match(warm.result.result.body,new RegExp(city));assert.equal(warm.result.queries[0].flow.cache_hit,true);
   const history=await trace(warm.id);assert.ok(history.calls.some(c=>c.stage==='site_plan'));assert.equal(history.calls.filter(c=>c.stage==='site_step').length,0);
  }
 }finally{siteFlowOutputLabels.delete(page.id);}
});

test('business question understanding can rewrite a learned question without invalidating its workflow',async()=>{
 const {owner,scope,page}=await isolatedWebpage('Original question workflow','original');
 const query='Beijing weather workflow-original';
 const learned=await trial(page,query);
 try{
  siteFlowOutputLabels.set(page.id,['New wording of current weather information']);
  const reply=await business(owner,'list',{query,current_time:'2026-11-29T10:00:00+08:00'});
  const history=await trace(reply.request_id);
  assert.ok(reply.data.items.length);assert.equal(history.calls.filter(c=>c.stage==='site_step').length,0);
  assert.ok(history.payloads.some(p=>p.span.stage==='site_plan'&&p.input.query==='Resolved target: '+query),'planning still uses the resolved target question');
  assert.equal((await admin(scope('pages/')+page.id)).flow.task_id,learned.id,'a rewritten target must not schedule repair for a matching original question');
 }finally{siteFlowOutputLabels.delete(page.id);}
});

test('a timed-out dispatched browser schedules repair after the request deadline without holding the caller open',async()=>{
 const page=await webpage('Timeout weather','timeout');const learned=await trial(page);siteFlowModes.set('timeout','slow');
 const reply=await business(made,'list',{query:'Beijing weather',current_time:'2026-11-29T10:00:00+08:00'},504);
 assert.equal(reply.error.code,'DEADLINE_EXCEEDED','the request exhausted its shared total deadline');
 const history=await trace(reply.request_id);assert.equal(history.calls.filter(c=>c.stage==='site_step').length,0);
 let source;for(let n=0;n<150;n++){source=await admin(path('pages/'+page.id));if(source.flow.task_id&&source.flow.task_id!==learned.id)break;await sleep(100);}
 assert.notEqual(source.flow.task_id,learned.id,'timeout registration outlives the original stage budget');
 siteFlowModes.delete('timeout');const repaired=await terminal(source.flow.task_id);assert.equal(repaired.kind,'repair');assert.equal(repaired.state,'complete',JSON.stringify(repaired.error));
 assert.equal((await admin(path('pages/'+page.id))).enabled,true);
});

test('a changed page queues one repair, re-learns and activates the new workflow',async()=>{
 const page=await webpage('Repairable weather','repair');await trial(page);const before=await admin(path('pages/'+page.id));
 siteFlowVariants.set('repair',2);
 const failed=await business(made,'list',{query:'Beijing weather',current_time:'2026-11-29T10:00:00+08:00'},502);
 assert.equal(failed.error.code,'SITE_FLOW_INVALID','a broken sole source fails this request while its repair runs independently');
 let ready;for(let n=0;n<500;n++){ready=await admin(path('pages/'+page.id));if(ready.flow.state==='ready'&&ready.flow.version>before.flow.version)break;await sleep(150);}
 assert.equal(ready.enabled,true);assert.ok(ready.flow.version>before.flow.version);assert.ok(ready.flow.task_id);
 const repaired=await terminal(ready.flow.task_id);assert.equal(repaired.kind,'repair');assert.equal(repaired.state,'complete',JSON.stringify(repaired.error));
 const exported=await trace(repaired.id);assert.ok(exported.calls.some(c=>c.stage==='site_step'));
 const warm=await trial(ready);assert.equal((await trace(warm.id)).calls.filter(c=>c.kind==='model').length,0);
 assert.equal(Number(sql(`SELECT count(*) FROM site_tasks WHERE kind='repair' AND body->>'page_id'='${page.id}'`)),1);
});

test('transient learning errors retry, and three unsuccessful repairs switch the webpage off',async()=>{
 const retry=await webpage('Retry weather','retry');const retried=await trial(retry,'Beijing weather flow-retry-once');
 assert.ok(retried.result.queries[0].flow.attempts>=2);
 const page=await webpage('Unrepairable weather','broken');await trial(page);siteFlowVariants.set('broken',3);
 await business(made,'list',{query:'Beijing weather flow-fail-always',current_time:'2026-11-29T10:00:00+08:00'},200);
 let state;for(let n=0;n<500;n++){state=await admin(path('pages/'+page.id));if(state.flow.state==='blocked')break;await sleep(100);}
 assert.equal(state.enabled,false);assert.equal(state.flow.state,'blocked');
 const task=await terminal(state.flow.task_id);assert.equal(task.state,'error');
 const exported=await trace(task.id),modelCalls=exported.calls.filter(c=>c.stage==='site_step').length;
 if(modelCalls!==2)await writeFile('artifacts/failed-repair-'+task.id+'.json',JSON.stringify(exported,null,2));
 assert.equal(modelCalls,2,'the first repair attempt replays its cached workflow without a model');
 assert.deepEqual(exported.evidence.sites.filter(n=>n.page_id===page.id&&n.workflow_attempt).map(n=>n.workflow_attempt),[1,2,3]);
});

test('an explicit administrator edit fences a late learner and never re-enables the webpage',async()=>{
 const page=await webpage('Race weather','race');await trial(page);const current=await admin(path('pages/'+page.id));
 const task=await admin(path('trials'),{page_id:page.id,query:'Beijing weather flow-edit-race',parameters:conditions,relearn:true},'POST',202);
 for(let n=0;n<100;n++){if(server.requests.some(r=>r.input?.messages?.some(m=>m.role==='user'&&m.content.includes('flow-edit-race'))))break;await sleep(30);}
 const disabled=await admin(path('pages/'+page.id),edit(current,{enabled:false}),'PUT');assert.equal(disabled.enabled,false);
 await terminal(task.id);const latest=await admin(path('pages/'+page.id));assert.equal(latest.enabled,false);assert.equal(latest.version,disabled.version);
});

test('password login is automatic and private; SMS and QR immediately disable the workflow without sending a code',async()=>{
 const account=await admin(path('accounts'),{name:'Workflow member',username:'workflow-member',expected_identity:'workflow-member',enabled:true,secret_action:'replace',secret:{password:'site-test-password'}},'POST',201);
 const page=await webpage('Member weather','member',{url:'https://host.docker.internal:18884/site/member?header=1',protected:true,account_id:account.id});
 const signed=await trial(page);assert.equal(signed.result.verified,true);const exported=await trace(signed.id);
 assert.ok(!JSON.stringify(exported).includes('site-test-password'));assert.equal((await admin(path('pages/'+page.id))).login_state,'authenticated');
 for(const [key,url] of [['sms','/site/assist?sms=1'],['qr','/site/qr-only']]){
  const other=await admin(path('accounts'),{name:'Human '+key,username:'human-'+key,expected_identity:'human-'+key,enabled:true,secret_action:'replace',secret:{password:'site-test-password'}},'POST',201);
  const source=await webpage('Human weather '+key,key,{url:'https://host.docker.internal:18884'+url,protected:true,account_id:other.id});
  const start=await admin(path('trials'),{page_id:source.id,...(key==='sms'?{query:'Beijing weather two dates'}:{query:'Beijing weather',parameters:conditions})},'POST',202);
  const done=await terminal(start.id);assert.equal(done.state,'error');assert.equal(done.error.code,'SITE_LOGIN_REQUIRES_USER');
  if(key==='sms'){assert.equal(done.error.details.queries.length,2);assert.ok(done.error.details.queries.some(q=>q.error?.code==='CANCELLED'));}
  const blocked=await admin(path('pages/'+source.id));assert.equal(blocked.enabled,false);assert.equal(blocked.flow.state,'needs_login');
 }
 assert.equal(siteAuthEvents.filter(e=>e.path==='/site/send-code').length,0);
 assert.equal(siteAuthEvents.filter(e=>e.path==='login-entry').length,0,'an already visible password form takes precedence over a persistent sign-in link');
});

test('a public website human challenge stops before the first model decision',async()=>{
 const page=await webpage('Public human verification','public',{url:upstream+'/site/public-challenge',fields:[]});
 const start=await admin(path('trials'),{page_id:page.id,query:'Read the public report',parameters:{}},'POST',202);
 const done=await terminal(start.id);assert.equal(done.error.code,'SITE_LOGIN_REQUIRES_USER');
 assert.equal((await trace(done.id)).calls.filter(c=>c.kind==='model').length,0);
 assert.equal((await admin(path('pages/'+page.id))).flow.state,'needs_login');
});

test('a rejected submit-button action is corrected in the same learning document without refilling or duplicate submissions',async()=>{
 const page=await webpage('Same document correction','correction',{url:upstream+'/site/weather?mode=correction'});
 const learned=await trial(page,'Shanghai weather flow-same-document',{city:'Shanghai',date:'2026-11-30'});
 assert.equal(learned.result.queries[0].flow.attempts,1);
 const exported=await trace(learned.id);
 assert.equal(exported.calls.filter(c=>c.stage==='site_query').length,2,'one learning job and one independent replay');
 const corrections=exported.evidence.sites.filter(s=>s.page_id===page.id&&s.action_correction);
 assert.equal(corrections.length,1);
 const corrected=exported.payloads.find(p=>p.span.stage==='site_step'&&p.input.verification_feedback?.retry_same_document);
 assert.ok(corrected);assert.ok(corrected.input.observation.controls.some(c=>c.name==='city'&&c.value==='Shanghai'));
 assert.ok(corrected.input.verification_feedback.allowed_actions.includes('click:submit'));
 assert.equal(server.requests.filter(r=>r.path==='/site/result'&&new URL(r.request_url,upstream).searchParams.get('mode')==='correction').length,2,'the rejected mark performs no query; each actual job submits once');
 const warm=await trial(page,'Tokyo weather',{city:'Tokyo',date:'2026-12-01'});
 assert.equal((await trace(warm.id)).calls.filter(c=>c.stage==='site_step').length,0);
 assert.match(warm.result.result.body,/Tokyo/);
});

test('a model field value cannot masquerade as a parameter reference and is corrected before any browser write',async()=>{
 const page=await webpage('Binding correction','binding-correction',{url:upstream+'/site/weather?mode=binding-correction'});
 const result=await trial(page,'Shanghai weather flow-binding-correction',{city:'Shanghai',date:'2026-11-30'});
 const exported=await trace(result.id);
 assert.equal(exported.calls.filter(c=>c.stage==='site_query').length,2,'invalid arguments retain the original learning job');
 assert.ok(exported.calls.some(c=>c.stage==='site_step'&&c.error_code==='MODEL_FORMAT_INVALID'));
 const corrected=exported.payloads.find(p=>p.span.stage==='site_step'&&p.input._correction);
 assert.ok(corrected);assert.ok(corrected.input._correction.parameter_controls.some(c=>c.ref&&c.name==='city'));
 assert.equal(corrected.input.observation.controls.find(c=>c.name==='city').value,'','the schema-invalid write was never dispatched');
 assert.equal(server.requests.filter(r=>r.path==='/site/result'&&new URL(r.request_url,upstream).searchParams.get('mode')==='binding-correction').length,2);
 assert.equal(result.result.queries[0].flow.replay_verified,true);
});
