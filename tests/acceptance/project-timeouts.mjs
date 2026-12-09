import {test,before,after} from 'node:test';
import {assert,check} from './proof.mjs';
import {setup,close,admin,endpoint,project,business,recorded,editable,upstream,sleep} from './context.mjs';
import {acceptanceScope,acceptanceCases,acceptance} from './site-node-support.mjs';

before(setup);
after(close);

test('project timeout defaults persist, updates preserve omitted limits and reject invalid values',async()=>{
  const made=await project({name:'Project request timeouts'});
  assert.equal(made.project.list_timeout_ms,15000);
  assert.equal(made.project.summary_timeout_ms,45000);
  assert.equal(made.project.content_timeout_ms,15000);
  const saved=await admin('projects/'+made.project.id,{
    ...editable(made.project),list_timeout_ms:120000,summary_timeout_ms:180000,content_timeout_ms:90000,
  },'PUT');
  const input=editable(saved);
  delete input.list_timeout_ms;delete input.summary_timeout_ms;delete input.content_timeout_ms;
  const updated=await admin('projects/'+saved.id,{...input,name:'Renamed timeout project'},'PUT');
  assert.equal(updated.list_timeout_ms,120000);
  assert.equal(updated.summary_timeout_ms,180000);
  assert.equal(updated.content_timeout_ms,90000);
  for(const field of ['list_timeout_ms','summary_timeout_ms','content_timeout_ms']){
    for(const value of [0,3600001,-1])await admin('projects/'+updated.id,{...editable(updated),[field]:value},'PUT',400);
  }
  assert.equal((await admin('projects/'+saved.id)).version,updated.version);
  check('A08.project_timeouts',()=>{
    assert.equal(updated.list_timeout_ms,120000);
    assert.equal(updated.summary_timeout_ms,180000);
    assert.equal(updated.content_timeout_ms,90000);
  });
});

test('list understanding can exceed five seconds and a node timeout within the shared project budget',async()=>{
  const model=await endpoint('model','',{timeout_ms:1000});
  const made=await project({name:'Slow question understanding',rewrite_count:0},{model});
  const root='projects/'+made.project.id+'/site-';
  const category=await admin(root+'categories',{name:'Weather',description:'Weather by city and date'},'POST',201);
  const page=await admin(root+'pages',{
    name:'Slow understanding weather',url:upstream+'/site/weather',category_id:category.id,country:'CN',
    fields:[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true}],
    protected:false,enabled:false,account_id:null,allowed_origins:[],
  },'POST',201);
  const source=String.raw`module.exports=async function query(ctx,input){const p=ctx.page;await p.wait(600);await p.fill('input[name=city]',input.city);await p.fill('input[name=date]',input.date);await p.submit('button[name=forecast-submit]');await p.waitFor('#results',{text:'12 degrees',timeout_ms:10000});return {status:'ready'};};`;
  const query='Beijing weather on 2026-11-29';
  const saved=await admin(root+'pages/'+page.id+'/node',{source,description:'Weather by city and date',requested_outputs:['Forecast value'],samples:[{city:'Beijing',date:'2026-11-29'},{city:'Tokyo',date:'2026-11-30'}],sample_queries:[query,'Tokyo weather on 2026-11-30'],scope:acceptanceScope,acceptance_cases:acceptanceCases(page.fields),expected_version:page.version},'PUT');
  const started=await admin(root+'pages/'+page.id+'/node-test',{query,expected_version:saved.version},'POST',202);
  let trial;const until=Date.now()+125000;
  while(Date.now()<until){trial=await admin(root+'tasks/'+started.id);if(['complete','error','cancelled','expired'].includes(trial.state))break;await sleep(120);}
  assert.equal(trial?.state,'complete',JSON.stringify(trial?.error));
  const ready=await acceptance(made.project.id,page);assert.equal(ready.node.can_enable,true);
  const body=Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins'].map(key=>[key,ready[key]]));
  await admin(root+'pages/'+page.id,{...body,enabled:true,expected_version:ready.version},'PUT');
  const result=await business(made,'list',{query:'Beijing weather project-timeout-understand'});
  assert.ok(result.data.items.length>0);
  await recorded(result.request_id);const trace=await admin('requests/'+result.request_id+'/export');
  const call=trace.calls.find(call=>call.stage==='site_understand');
  assert.ok(call.execution_ms>=6400);
  assert.equal(trace.calls.filter(call=>call.stage==='site_step').length,0);
  assert.equal(trace.request.snapshot.project.list_timeout_ms,15000);
  assert.equal(trace.request.snapshot.endpoints.find(e=>e.id===model.id).timeout_ms,1000);
});

test('summary scoring uses remaining project time instead of a one-third stage allocation',async()=>{
  const model=await endpoint('model','',{timeout_ms:1000});
  const made=await project({rewrite_count:0,summary_snippets_only:true,summary_timeout_ms:9000},{model});
  const result=await business(made,'summary',{query:'project-timeout-score rainfall'});
  assert.ok(result.data.sources.length>0);
  await recorded(result.request_id);const trace=await admin('requests/'+result.request_id+'/export');
  assert.ok(trace.calls.find(call=>call.stage==='score').execution_ms>=3900);
  assert.ok(trace.payloads.find(p=>p.span.stage==='score').diagnostics.effective_timeout_ms>7000);
});

test('content retrieval shares the project deadline and preserves the configured reader test timeout',async()=>{
  const reader=await endpoint('reader','project-content-delay',{timeout_ms:1000});
  const made=await project({content_timeout_ms:5000},{reader});
  const result=await business(made,'content',{url:upstream+'/article'});
  assert.ok(result.data.text.includes('rain'));
  await recorded(result.request_id);const trace=await admin('requests/'+result.request_id+'/export');
  assert.ok(trace.calls.find(call=>call.kind==='reader').execution_ms>=1500);
  assert.equal(trace.request.snapshot.project.content_timeout_ms,5000);
  assert.equal(trace.request.snapshot.endpoints.find(e=>e.id===reader.id).timeout_ms,1000);
});

test('expiry aborts the whole request while another project retains its own deadline',async()=>{
  const model=await endpoint('model','',{timeout_ms:24000});
  const made=await project({rewrite_count:0,summary_snippets_only:true,summary_timeout_ms:350},{model});
  const start=Date.now();
  const failed=await business(made,'summary',{query:'project-timeout-score rainfall'},504);
  assert.equal(failed.error.code,'DEADLINE_EXCEEDED');
  assert.ok(Date.now()-start<1800);
  await recorded(failed.request_id);const trace=await admin('requests/'+failed.request_id+'/export');
  assert.equal(trace.request.snapshot.project.summary_timeout_ms,350);
  assert.ok(!trace.calls.some(call=>call.error_code==='STAGE_BUDGET_EXCEEDED'));
  check('A08.shared_deadline',()=>{
    assert.equal(failed.error.code,'DEADLINE_EXCEEDED');
    assert.ok(!trace.calls.some(call=>call.error_code==='STAGE_BUDGET_EXCEEDED'));
  });
  const other=await project({summary_snippets_only:true,rewrite_count:0});
  const success=await business(other,'summary',{query:'rainfall'});
  assert.ok(success.data.sources.length>0);
});
