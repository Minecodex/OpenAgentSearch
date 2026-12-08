import {test,before,after} from 'node:test';
import {assert,check} from './proof.mjs';
import {setup,close,admin,project,upstream,recorded} from './context.mjs';
import {fields,install,trial,root} from './site-node-support.mjs';
let made,category;
before(async()=>{await setup();made=await project({name:'Node date isolation'});category=await admin(root(made.project.id)+'categories',{name:'Weather'},'POST',201);});after(close);
async function page(mode=''){const p=await admin(root(made.project.id)+'pages',{name:'Scoped date '+mode,url:upstream+'/site/weather?mode='+mode,category_id:category.id,fields,country:'CN',protected:false},'POST',201);await install(made.project.id,p);return p;}
test('one uploaded script submits the exact date for A B and A using a fresh isolated query document',async()=>{
 const p=await page(),generations=new Set();for(const date of ['2026-11-29','2026-11-30','2026-11-29']){const done=await trial(made.project.id,p,'Beijing weather on '+date);assert.equal(done.state,'complete',JSON.stringify(done.error));const run=done.result.queries[0];assert.equal(run.parameters.date,date);assert.equal(run.verified,true);assert.match(run.result.body,new RegExp(date));generations.add(run.result.documents[0].generation);await recorded(done.id);const trace=await admin('requests/'+done.id+'/export');assert.equal(trace.calls.filter(c=>c.stage==='site_step').length,0);assert.ok(trace.calls.some(c=>c.stage==='site_query'&&c.browser_job.role==='interactive'));}assert.equal(generations.size,3);
});
test('a different result date and an unchanged old result cannot approve a saved query script',async()=>{
 for(const mode of ['wrong','stale']){const p=await page(mode),done=await trial(made.project.id,p);assert.equal(done.state,'error');assert.equal(done.error.code,mode==='stale'?'SITE_NODE_EXECUTION_FAILED':'SITE_RESULT_UNVERIFIED');if(mode==='stale')assert.equal(done.error.details.cause.actions.at(-1).error,'SITE_NODE_WAIT_CONDITION');const current=await admin(root(made.project.id)+'pages/'+p.id);check('P33.stale',()=>{assert.equal(current.node.can_enable,false);assert.equal(current.enabled,false);});}
});
