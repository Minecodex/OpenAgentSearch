import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {setup,close,admin,endpoint,project,recorded,upstream,server,sleep,business} from './context.mjs';
let made,page;
const path=suffix=>'projects/'+made.project.id+'/site-'+suffix;
async function terminal(id){
 const until=Date.now()+310000;
 while(Date.now()<until){const t=await admin(path('tasks/'+id));if(['complete','error','cancelled','expired'].includes(t.state))return t;await sleep(150);}
 assert.fail('Five-minute task did not terminate');
}
before(async()=>{
 await setup();
 const model=await endpoint('model','',{timeout_ms:1000});made=await project({name:'Five-minute management tasks'},{model});
 for(let n=0;n<200;n++){if((await admin('diagnostics')).scheduler.ready_workers>=1)break;assert.ok(n<199);await sleep(100);}
 const category=await admin(path('categories'),{name:'Weather',description:'Forecast'},'POST',201);
 page=await admin(path('pages'),{name:'Weather form',url:upstream+'/site/weather',category_id:category.id,country:'CN',fields:[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true}],enabled:true,protected:false,account_id:null,allowed_origins:[]},'POST',201);
});
after(close);
test('management models use the remaining 300s task budget instead of the configured endpoint timeout',async()=>{
 const started=Date.now(),task=await admin(path('trials'),{page_id:page.id,query:'Beijing weather long-model-wait'},'POST',202);
 assert.ok(Date.parse(task.expires_at)-Date.parse(task.created_at)>=359000);
 const result=await terminal(task.id);assert.equal(result.state,'complete',JSON.stringify(result.error));assert.equal(result.result.verified,true);
 assert.ok(Date.now()-started>=129000);
 await recorded(task.id);const trace=await admin('requests/'+task.id+'/export');
 const delayed=trace.calls.find(c=>c.kind==='model'&&c.stage==='site_step'&&c.execution_ms>=129000);assert.ok(delayed);
 const payload=trace.payloads.find(p=>p.span.span_id===delayed.span_id);
 assert.ok(payload.diagnostics.effective_timeout_ms>120000&&payload.diagnostics.effective_timeout_ms<=300000);
 assert.equal(trace.request.snapshot.endpoints.find(e=>e.kind==='model').timeout_ms,1000,'saved endpoint configuration is unchanged');
});
test('a pending long model remains cancellable without waiting for its reply',async()=>{
 const task=await admin(path('trials'),{page_id:page.id,query:'Beijing weather cancel-long-model'},'POST',202);
 let sent=false;for(let n=0;n<100;n++){sent=server.requests.some(r=>r.input?.messages?.some(m=>m.role==='user'&&m.content.includes('cancel-long-model')));if(sent)break;await sleep(100);}assert.ok(sent);
 const started=Date.now();await admin(path('tasks/'+task.id),undefined,'DELETE');
 assert.equal((await terminal(task.id)).state,'cancelled');assert.ok(Date.now()-started<5000);
});
test('standalone capability tests observe the configured endpoint test timeout',async()=>{
 const model=await endpoint('model','slow-model',{timeout_ms:1000});
 const started=Date.now();await admin('endpoints/'+model.id+'/test',{},'POST');
 const saved=await admin('endpoints/'+model.id);
 assert.equal(saved.last_test.status,'error');
 assert.ok(['MODEL_FAILED','UPSTREAM_TIMEOUT','DEADLINE_EXCEEDED'].includes(saved.last_test.reason));
 assert.ok(saved.last_test.elapsed_ms>=900&&saved.last_test.elapsed_ms<2000);
 assert.ok(Date.now()-started<5000);
});
