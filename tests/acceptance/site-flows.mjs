import {test,before,after} from 'node:test';
import {execFileSync} from 'node:child_process';
import {assert} from './proof.mjs';
import {setup,close,admin,project,recorded,upstream,sleep} from './context.mjs';
import {fields,install,trial,root,source,terminal} from './site-node-support.mjs';
import {recordBrowserRuntime} from '../resources.mjs';
let made,category;
before(async()=>{await setup();made=await project({name:'Uploaded execution recovery'});category=await admin(root(made.project.id)+'categories',{name:'Weather'},'POST',201);});after(close);
async function webpage(name,options={}){const p=await admin(root(made.project.id)+'pages',{name,url:upstream+'/site/weather?flow='+encodeURIComponent(name),category_id:category.id,fields,country:'CN',protected:false},'POST',201);await install(made.project.id,p,options);return p;}
test('parameter planning retries transient transport failures before opening an interactive browser',async()=>{
 for(const mode of ['reset','http']){const p=await webpage('Planning recovery '+mode),done=await trial(made.project.id,p,'Beijing weather flow-plan-'+mode);assert.equal(done.state,'complete',JSON.stringify(done.error));await recorded(done.id);const trace=await admin('requests/'+done.id+'/export'),plans=trace.calls.filter(c=>c.stage==='site_plan');assert.ok(plans.length>=2);assert.ok(plans.some(c=>c.status==='error'));assert.equal(trace.calls.filter(c=>c.stage==='site_query').length,1);assert.equal(done.result.queries[0].node.contract_valid,true);}
});
test('exhausted planning retries and invalid credentials never open a browser query',async()=>{
 for(const mode of ['down','denied']){const p=await webpage('Planning failure '+mode),done=await trial(made.project.id,p,'Beijing weather flow-plan-'+mode);assert.equal(done.state,'error');await recorded(done.id);const trace=await admin('requests/'+done.id+'/export'),plans=trace.calls.filter(c=>c.stage==='site_plan');assert.equal(plans.length,mode==='down'?3:1);assert.equal(done.error.code,mode==='down'?'MODEL_FAILED':'UPSTREAM_CREDENTIALS_INVALID');assert.ok(!trace.calls.some(c=>c.stage==='site_query'));}
});
test('a queued node task waits for its interactive executor and continues after a new worker boot',async()=>{
 const worker=process.env.OAS_TEST_INTERACTIVE_BROWSER;assert.match(worker,/^oas-local-[a-f0-9]+-interactive$/);const p=await webpage('Executor recovery');const runtime=()=>recordBrowserRuntime(worker,'executor-recovery',{file:process.env.OAS_RUNTIME_FILE,suite:'acceptance/site-flows.mjs',role:'interactive'});runtime();execFileSync('docker',['stop','--timeout','2',worker],{stdio:'ignore'});
 let restarted=false;try{for(let n=0;n<200;n++){if((await admin('diagnostics')).scheduler.ready_interactive_workers===0)break;assert.ok(n<199);await sleep(50);}const current=await admin(root(made.project.id)+'pages/'+p.id),started=await admin(root(made.project.id)+'pages/'+p.id+'/node-test',{query:'Beijing weather',expected_version:current.version},'POST',202);await sleep(400);assert.ok(['pending','running'].includes((await admin(root(made.project.id)+'tasks/'+started.id)).state));execFileSync('docker',['start',worker],{stdio:'ignore'});restarted=true;const done=await terminal(made.project.id,started.id);assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.verified,true);runtime();}finally{if(!restarted)execFileSync('docker',['start',worker],{stdio:'ignore'});}
});
test('script failures do not grant activation and an explicit replacement must pass a fresh trial',async()=>{
 const p=await webpage('Script recovery',{source:'module.exports=async()=>({status:"error",error:{code:"SOURCE_FAILED",message:"Fixture source unavailable"}});'}),failed=await trial(made.project.id,p);assert.equal(failed.state,'error');assert.equal((await admin(root(made.project.id)+'pages/'+p.id)).node.can_enable,false);await install(made.project.id,p,{source});const done=await trial(made.project.id,p);assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal((await admin(root(made.project.id)+'pages/'+p.id)).node.can_enable,true);
});
