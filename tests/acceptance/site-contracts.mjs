import {test,before,after} from 'node:test';
import {writeFile} from 'node:fs/promises';
import {assert} from './proof.mjs';
import {setup,close,admin,project,upstream,recorded,business} from './context.mjs';
import {terminal,root,pageInput} from './site-node-support.mjs';
import {portalScope,portalCases,portalSource} from '../site-contract-support.mjs';
let made,prefix,page;
before(setup);after(close);
test('a noncatalog portal closes analysis, dependent selection, semantic aliases, empty results and activation evidence',async()=>{
 made=await project({name:'Unseen parameter portal',summary_timeout_ms:120000});prefix=root(made.project.id);
 const url=upstream+'/site/parameter-portal/'+crypto.randomUUID();
 const analysis=await admin(prefix+'analysis',{url},'POST',202),analyzed=await terminal(made.project.id,analysis.id);
 await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-analysis.json',JSON.stringify(analyzed,null,2));
 await recorded(analyzed.id);
 await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-analysis-trace.json',JSON.stringify(await admin('requests/'+analyzed.id+'/export'),null,2));
 assert.equal(analyzed.state,'complete',JSON.stringify(analyzed.error));
 const fields=analyzed.result.page.fields;
 assert.deepEqual(fields.find(f=>f.key==='country').contract.options.map(o=>[o.value,o.label]),[['r01','中国'],['r02','United States']]);
 assert.deepEqual(fields.find(f=>f.key==='city').contract.depends_on,['country','region']);
 assert.equal(fields.find(f=>f.key==='region').contract.source,'cascade');
 const category=await admin(prefix+'categories',{name:'New portal weather',description:'Regional forecasts'},'POST',201);
 page=await admin(prefix+'pages',{...analyzed.result.page,name:'New independent portal',category_id:category.id,enabled:false,allowed_origins:[],login_origins:[]},'POST',201);
 page=await admin(prefix+'pages/'+page.id+'/node',{source:portalSource,description:'Regional forecast query with native countries, dependent real choices, semantic city aliases and explicit empty state',requested_outputs:['Forecast value'],scope:portalScope,acceptance_cases:portalCases,expected_version:page.version},'PUT');
 assert.equal(page.node.builtin,false);
 const evidence=[];
 for(const [index,c] of [...portalCases,portalCases[0]].entries()){
  const created=await admin(prefix+'pages/'+page.id+'/node-test',{query:c.query,current_time:'2026-12-08T12:00:00+08:00',expected_version:page.version},'POST',202);
  const done=await terminal(made.project.id,created.id);evidence.push({case_id:c.id,task:done});
  await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-evidence.json',JSON.stringify({url,fields,evidence},null,2));
  await recorded(done.id);
  await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-'+index+'-trace.json',JSON.stringify(await admin('requests/'+done.id+'/export'),null,2));
  if(['unsupported','ambiguous'].includes(c.expected))assert.equal(done.error?.code,c.expected==='unsupported'?'SITE_QUERY_UNSUPPORTED':'SITE_INPUT_AMBIGUOUS',JSON.stringify(done));
  else{assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.queries[0].node.status,c.expected);assert.equal(done.result.queries[0].result.answer.empty,c.expected==='empty');}
  if(index===0){assert.equal(done.result.queries[0].parameters.country,'r01');assert.equal(done.result.queries[0].constraints.country,'CN');}
  const current=await admin(prefix+'pages/'+page.id);
  assert.equal(current.node.can_enable,index===portalCases.length,'every case and a fresh repeat are required');
 }
 await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-evidence.json',JSON.stringify({url,fields,evidence},null,2));
 page=await admin(prefix+'pages/'+page.id);page=await admin(prefix+'pages/'+page.id,pageInput(page,{enabled:true}),'PUT');assert.equal(page.enabled,true);
 const delivered=await business(made,'summary',{query:portalCases[1].query,current_time:'2026-12-08T12:00:00+08:00'});await recorded(delivered.request_id);
 const trace=await admin('requests/'+delivered.request_id+'/export');await writeFile('artifacts/acceptance-'+process.env.OAS_RUN_ID+'/new-portal-business-trace.json',JSON.stringify(trace,null,2));
 assert.ok(trace.calls.some(c=>c.stage==='site_query'&&c.status==='success'),'normal business routing must use the newly added portal rather than ordinary fallback');
 // Changing the test plan or capability cannot reuse old evidence.
 const changed=await admin(prefix+'pages/'+page.id+'/node',{source:portalSource,scope:{...portalScope,coverage:'Changed coverage'},acceptance_cases:portalCases,expected_version:page.version},'PUT');
 assert.equal(changed.node.can_enable,false);assert.equal(changed.enabled,false);
});
