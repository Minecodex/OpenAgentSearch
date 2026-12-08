import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {setup,close,admin,endpoint,project,recorded,upstream,server,sleep} from './context.mjs';
import {fields,install,trial,root,terminal} from './site-node-support.mjs';
let made,page;
before(async()=>{
 await setup();const model=await endpoint('model','slow-model',{timeout_ms:1000});made=await project({name:'Node task deadlines'},{model});
 const category=await admin(root(made.project.id)+'categories',{name:'Weather'},'POST',201);
 page=await admin(root(made.project.id)+'pages',{name:'Weather',url:upstream+'/site/weather',category_id:category.id,fields,country:'CN',protected:false},'POST',201);await install(made.project.id,page);
});
after(close);
test('node planning and answering share the management deadline while standalone tests retain their saved timeout',async()=>{
 const started=Date.now(),done=await trial(made.project.id,page,'Beijing weather node-slow-model');assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.verified,true);assert.ok(Date.now()-started>=2900);
 await recorded(done.id);const trace=await admin('requests/'+done.id+'/export');assert.equal(trace.request.snapshot.endpoints.find(e=>e.kind==='model').timeout_ms,1000);
 for(const stage of ['site_plan','site_answer']){const call=trace.calls.find(c=>c.stage===stage);assert.ok(call&&call.execution_ms>=1400,stage);}
 const tested=await admin('endpoints/'+made.model.id+'/test',{});assert.equal(tested.status,'error');assert.ok(tested.elapsed_ms>=900&&tested.elapsed_ms<2500);
});
test('a node task awaiting a model reply cancels promptly and returns its browser capacity',async()=>{
 server.requests.length=0;const current=await admin(root(made.project.id)+'pages/'+page.id),task=await admin(root(made.project.id)+'pages/'+page.id+'/node-test',{query:'Beijing weather cancel-long-model',expected_version:current.version},'POST',202);
 for(let n=0;n<100&&!server.requests.some(r=>r.path==='/v1/chat/completions');n++)await sleep(30);assert.ok(server.requests.some(r=>r.path==='/v1/chat/completions'));
 const started=Date.now();await admin(root(made.project.id)+'tasks/'+task.id,undefined,'DELETE');assert.equal((await terminal(made.project.id,task.id)).state,'cancelled');assert.ok(Date.now()-started<5000);
 for(let n=0;n<100;n++){const d=(await admin('diagnostics')).scheduler;if(Object.entries(d.active_leases).filter(([k])=>k==='worker:local-interactive').every(([,v])=>v===0))return;await sleep(50);}assert.fail('Cancelled task retained worker capacity');
});
