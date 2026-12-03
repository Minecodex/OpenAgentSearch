import {test,before,after} from 'node:test';
import {assert,check} from './proof.mjs';
import {setup,close,admin,endpoint,project,business,recorded,editable,learnWorkflow,upstream} from './context.mjs';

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
  await learnWorkflow(made.project.id,page,{query:'Beijing weather',parameters:{city:'Beijing',date:'2026-11-29'}});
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
