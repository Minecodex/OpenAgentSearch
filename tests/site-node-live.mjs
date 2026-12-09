// Optional public-network check against the owned disposable production stack.
// Run through OAS_TEST_FILES=site-node-live.mjs node tests/local.mjs.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {localTimestamp} from '../web/src/date-time.ts';
import {setup,close,admin,sleep,recorded} from './acceptance/context.mjs';

test('bundled scripts replay public queries through the production SDK',async()=>{
 await setup();
 const directory=resolve('artifacts/query-node-live-'+process.env.OAS_RUN_ID);
 await mkdir(directory,{recursive:true});
 const catalog=JSON.parse(await readFile('assets/query-nodes/catalog.json','utf8'));
 const pages=(await admin('site-catalog')).pages;
 const configured=(await admin('site-settings')).model_endpoint_id;
 const keys=process.env.OAS_NODE_LIVE_KEYS?.split(',');
 const summary=[];
 try{
  assert.ok(process.env.OAS_NODE_LIVE_MODEL_ID&&configured===process.env.OAS_NODE_LIVE_MODEL_ID,'Configure and explicitly select the real generation model for this natural-language public check; deterministic fixture replies are not business acceptance.');
  for(const entry of catalog.pages.filter(p=>!keys||keys.includes(p.key))){
   const page=pages.find(p=>p.url===entry.url);
   assert.ok(page,'Missing bundled resource '+entry.key);
   const node=(await admin('site-pages/'+page.id+'/node')).node;
   const cases=node.acceptance_cases;assert.ok(cases?.length,'A complete acceptance plan is required');
   const sequence=[...cases,cases.find(c=>c.expected==='ready')],inputs=sequence.map(c=>c.query);
   for(const [index,input] of inputs.entries()){
    const started=Date.now();
    const queued=await admin('site-pages/'+page.id+'/node-test',{query:input,expected_version:page.version,current_time:localTimestamp()},'POST',202);
    let task;
    while(Date.now()-started<125000){
     task=await admin('site-tasks/'+queued.id);
     if(!['pending','running'].includes(task.state))break;
     await sleep(400);
    }
    if(['pending','running'].includes(task.state))await admin('site-tasks/'+queued.id,undefined,'DELETE');
    const prefix=entry.key+'-'+(index+1),run=task.result?.queries?.[0];
    const docs=run?.result?.documents||[];
    await writeFile(resolve(directory,prefix+'.json'),JSON.stringify({input,sha256:node.sha256,elapsed_ms:Date.now()-started,task},null,2));
    await writeFile(resolve(directory,prefix+'.md'),docs.map(d=>d.markdown).join('\n\n'));
    await writeFile(resolve(directory,prefix+'.txt'),docs.map(d=>d.text).join('\n\n'));
    try{await recorded(queued.id);await writeFile(resolve(directory,prefix+'.trace.json'),JSON.stringify(await admin('requests/'+queued.id+'/export'),null,2));}catch(error){await writeFile(resolve(directory,prefix+'.trace-error.txt'),String(error.message));}
    const expected=sequence[index].expected,semantic={unsupported:'SITE_QUERY_UNSUPPORTED',ambiguous:'SITE_INPUT_AMBIGUOUS'}[expected],passed=semantic?task.error?.code===semantic:task.state==='complete'&&run?.node?.status===expected;
    const row={site:entry.key,run:index+1,input,expected,passed,state:task.state,error:task.error,documents:docs.length,elapsed_ms:Date.now()-started,evidence:prefix+'.json'};
    summary.push(row);console.log(JSON.stringify({...row,error:row.error?.code}));
    await writeFile(resolve(directory,'summary.json'),JSON.stringify(summary,null,2));
    if(!passed)break;
    if(!semantic){assert.equal(task.result.planning_mode,'natural_language');assert.equal(run.result.collection.owner,'platform');assert.equal(run.result.answer.supported,true);}
    const current=await admin('site-pages/'+page.id);assert.equal(current.node.can_enable,index===inputs.length-1);assert.equal(current.enabled,false);
    if(index===inputs.length-1){const body=Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins'].map(k=>[k,current[k]]));const enabled=await admin('site-pages/'+page.id,{...body,enabled:true,expected_version:current.version},'PUT');assert.equal(enabled.enabled,true);assert.equal(enabled.node.can_enable,true);}
   }
  }
 }finally{close();}
 assert.ok(summary.length);
 assert.deepEqual(summary.filter(r=>!r.passed).map(r=>r.site),[],'Public availability or SDK failure; inspect saved evidence');
});
