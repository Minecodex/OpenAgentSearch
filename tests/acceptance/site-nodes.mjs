import {test,before,after} from 'node:test';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync,execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir,writeFile,readFile,rm,readdir} from 'node:fs/promises';
import {promisify} from 'node:util';
import {resolve} from 'node:path';
import {assert,prove} from './proof.mjs';
import {base,upstream,cookie,csrf,setup,close,admin,endpoint,business,recorded,sleep,server} from './context.mjs';
import {acceptanceScope,acceptanceCases} from './site-node-support.mjs';
const {chromium}=createRequire(new URL('../../web/package.json',import.meta.url))('playwright-core');
const fields=[{key:'city',label:'City',type:'text',required:true,choices:[]},{key:'date',label:'Date',type:'date',required:true,choices:[]}];
const samples=[{city:'Beijing',date:'2026-11-29'},{city:'Tokyo',date:'2026-11-30'}];
const questions=['Beijing weather on 2026-11-29','Tokyo weather on 2026-11-30'];
const source=String.raw`module.exports = async function query(ctx,input) {
 const page=ctx.page;
 await page.wait(600);
 const numberWrite=await page.fill('input[name=city]',42);
 await page.fill('input[name=city]',input.city);
 await page.fill('input[name=date]',input.date);
 await page.select('select[name=metric]','Temperature');
 await page.submit('button[name=forecast-submit]');
 await page.waitFor('#results',{text:'degrees',timeout_ms:8000});
 const parsed=new URL(await page.url());parsed.searchParams.set('city',input.city);
 const year=new Intl.DateTimeFormat('en-US',{year:'numeric',timeZone:'UTC'}).format(new Date(input.date));
 return {status:'ready',diagnostics:{year,host:parsed.hostname,query:Array.from(parsed.searchParams),number_write_matches:numberWrite.value_matches,number_write_receipt:numberWrite,encoded:new TextDecoder().decode(new TextEncoder().encode('雨')),globals:[typeof process,typeof require,typeof fetch]}};
};`;
let made,category,page,browser;
const scope=suffix=>'projects/'+made.project.id+'/site-'+suffix;
const pageInput=(p,extra={})=>({...Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins'].map(k=>[k,p[k]])),enabled:p.enabled,expected_version:p.version,...extra});
async function terminal(id){const end=Date.now()+125000;while(Date.now()<end){const task=await admin(scope('tasks/')+id);if(['complete','error','cancelled','expired'].includes(task.state))return task;await sleep(120);}assert.fail('Trial exceeded its absolute deadline');}
async function trial(input,script){const task=await admin(scope('pages/')+page.id+'/node-test',{...(typeof input==='string'?{query:input}:{parameters:input}),expected_version:page.version,...(script===undefined?{}:{source:script})},'POST',202);return terminal(task.id);}
async function save(script=source){page=await admin(scope('pages/')+page.id+'/node',{source:script,description:'Fixture city query; the platform owns collection and answering',requested_outputs:['Forecast value'],samples,sample_queries:questions,scope:acceptanceScope,acceptance_cases:acceptanceCases(fields),authoring_status:'complete',expected_version:page.version},'PUT');return page;}
function skillEntries(text){
 const blocks=[],lines=text.split(/\r?\n/);for(let i=0;i<lines.length;i++){const m=lines[i].match(/^(~{3,})(json|javascript)$/);if(!m)continue;const data=[];while(++i<lines.length&&lines[i]!==m[1])data.push(lines[i]);blocks.push({type:m[2],text:data.join('\n')});}
 return {task:blocks.filter(b=>b.type==='json').map(b=>JSON.parse(b.text)).find(v=>v.resource_id),client:blocks.find(b=>b.type==='javascript'&&b.text.includes("import {readFile,writeFile,mkdir}")).text};
}
before(async()=>{
 await setup();const endpoints=(await admin('endpoints?limit=100')).items,search=endpoints.find(e=>e.adapter==='browser_search'),reader=endpoints.find(e=>e.adapter==='browser_reader'),model=await endpoint('model');
 made=await admin('projects',{name:'Natural query nodes '+crypto.randomUUID().slice(0,6),search_pools:[[search.id]],reader_pools:[[reader.id]],model_endpoint_id:model.id,rewrite_count:0,list_timeout_ms:120000,summary_timeout_ms:120000,content_timeout_ms:120000},'POST',201);
 category=await admin(scope('categories'),{name:'Natural weather nodes',description:'Fixture city and date query'},'POST',201);
 page=await admin(scope('pages'),{name:'Natural node weather',url:upstream+'/site/weather?flow=query-node',country:'CN',fields,category_id:category.id,account_id:null,protected:false,enabled:false,allowed_origins:[],login_origins:[]},'POST',201);
});
after(async()=>{await browser?.close();close();});

test('natural-language nodes retain the developer SDK and require the complete platform chain',async()=>{
  for(const page_id of [undefined,null,42,'']){
   await admin(scope('trials'),{page_id,query:questions[0],node_source:source},'POST',400);
  }
 await prove('P41.contract_export',async()=>{
  const response=await fetch(base+'/admin/v1/'+scope('pages/')+page.id+'/node-task',{headers:{Cookie:cookie}});assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/markdown/);assert.match(response.headers.get('content-disposition'),/skill\.md/);
  const markdown=await response.text(),{task,client}=skillEntries(markdown);assert.equal(task.resource_id,page.id);assert.equal(task.sdk_version,'oas-browser-v2');assert.deepEqual(task.input_schema.required,['city','date']);assert.equal(task.input_schema.additionalProperties,false);assert.ok(client.includes('sample_queries'));assert.ok(!markdown.includes(cookie.split('=')[1]));
  const oldVersion=page.version;await save(source+'\n/*'+'x'.repeat(70000)+'*/');await save();assert.equal(page.node.state,'pending_trial');assert.equal(page.node.business_validation,'platform_model');assert.equal(page.enabled,false);
  await admin(scope('pages/')+page.id+'/node-test',{query:questions[0],expected_version:oldVersion},'POST',409);
  await admin(scope('pages/')+page.id+'/node-test',{query:questions[0],parameters:samples[0],expected_version:page.version},'POST',400);
 });
 await prove('P41.sdk_replay',async()=>{
  const generations=new Set(),hash=createHash('sha256').update(source).digest('hex');
  for(const input of [...samples,samples[0]]){
   const done=await trial(input,source);assert.equal(done.state,'complete',JSON.stringify(done.error));const run=done.result.queries[0];await writeFile(resolve('artifacts/acceptance-'+process.env.OAS_RUN_ID,'numeric-input-'+input.city+'-'+input.date+'.json'),JSON.stringify({input,node:run.node},null,2));assert.equal(run.node.sha256,hash);assert.equal(run.node.contract_valid,true);assert.equal(run.node.status,'ready');assert.equal(run.verified,false);assert.equal(run.result.validation.business,'not_assessed');
   assert.match(run.result.body,new RegExp(input.city+' \\| '+input.date));assert.match(run.result.body,/12 degrees/);assert.equal(run.result.collection.owner,'platform');assert.equal(run.node.diagnostics.number_write_matches,true,JSON.stringify(run.node.diagnostics.number_write_receipt));assert.equal(run.node.diagnostics.encoded,'雨');assert.equal(run.node.diagnostics.year,'2026');assert.deepEqual(run.node.diagnostics.globals,['undefined','undefined','undefined']);generations.add(run.result.documents[0].generation);
  }
  assert.equal(generations.size,3);assert.equal((await admin(scope('pages/')+page.id)).node.can_enable,false,'parameter diagnostics never unlock activation');
  const folder=resolve('artifacts/query-node-cli-'+crypto.randomUUID());await mkdir(folder);
  try{
   const exported=await fetch(base+'/admin/v1/'+scope('pages/')+page.id+'/node-task',{headers:{Cookie:cookie}}),{task,client}=skillEntries(await exported.text());assert.deepEqual(task.sample_queries,questions);
   await writeFile(resolve(folder,'task.json'),JSON.stringify(task));await writeFile(resolve(folder,'node.js'),source);await writeFile(resolve(folder,'run-node.mjs'),client);
   const executed=await promisify(execFile)(process.execPath,['run-node.mjs'],{cwd:folder,env:{...process.env,OAS_BASE_URL:base,OAS_ADMIN_USERNAME:'admin',OAS_ADMIN_PASSWORD:process.env.OAS_TEST_PASSWORD||'admin123'},timeout:490000});const rows=executed.stdout.trim().split('\n').map(JSON.parse);assert.equal(rows.length,4);assert.ok(rows.every((r,i)=>i===2?r.state==='error':r.state==='complete'&&r.documents>0));
   const resultDir=(await readdir(folder)).find(n=>n.startsWith('node-results-')),evidence=JSON.parse(await readFile(resolve(folder,resultDir,'2.json'),'utf8'));assert.equal(evidence.input,questions[1]);assert.equal(evidence.script_sha256,hash);assert.equal(evidence.task.result.planning_mode,'natural_language');assert.deepEqual(evidence.task.result.queries[0].parameters,samples[1]);assert.equal(evidence.task.result.queries[0].result.answer.supported,true);
   task.resource_version--;await writeFile(resolve(folder,'task.json'),JSON.stringify(task));await promisify(execFile)(process.execPath,['run-node.mjs'],{cwd:folder,env:{...process.env,OAS_BASE_URL:base,OAS_ADMIN_USERNAME:'admin',OAS_ADMIN_PASSWORD:process.env.OAS_TEST_PASSWORD||'admin123'},timeout:15000}).then(()=>assert.fail('A stale exported task must fail'),error=>assert.equal(error.code,1));
  }finally{await rm(folder,{recursive:true,force:true});}
  assert.equal((await admin(scope('pages/')+page.id)).node.can_enable,false,'draft full-chain acceptance cannot approve a saved version');
  assert.equal((await trial('Show historical weather observations from 1900')).error.code,'SITE_QUERY_UNSUPPORTED');
  for(const [index,query] of [...questions,questions[0]].entries()){
   const done=await trial(query);assert.equal(done.state,'complete',JSON.stringify(done.error));const run=done.result.queries[0];assert.equal(done.result.planning_mode,'natural_language');assert.deepEqual(run.parameters,samples[index===1?1:0]);assert.equal(run.verified,true);assert.equal(run.result.collection.owner,'platform');assert.equal(run.result.answer.supported,true);assert.match(run.result.answer.answer,/12 degrees/);assert.ok(run.result.answer.citations.every(id=>run.result.documents.some(d=>d.id===id)));
   assert.ok(!JSON.stringify(done.result).includes('srcdoc')&&!JSON.stringify(done.result).includes('archive_body'),'archival transport stays private');
   await recorded(done.id);const archived=await admin('requests/'+done.id+'/export'),material=archived.payloads.flatMap(p=>p.replay||[]).find(m=>m.kind==='webpage'&&m.call_id===run.call_id&&m.material_role==='site_result');
   assert.ok(material,'the current query call owns its replay material');assert.equal(material.media_type,'text/html');assert.match(material.body,/Weather forecast/);assert.ok(material.body.includes(run.parameters.city+' | '+run.parameters.date));assert.ok(!material.body.includes('<input'));
   const sourceReads=()=>server.requests.filter(r=>r.path.startsWith('/site/')).length,before=sourceReads();
   const layout=await admin('requests/'+done.id+'/replay/'+material.material_id+'/layout');assert.match(layout.srcdoc,/Weather forecast/);const doc=await admin('requests/'+done.id+'/replay/'+material.material_id+'/document');assert.match(doc.text,/12 degrees/);await admin('requests/'+done.id+'/replay/'+material.material_id+'/layout');assert.equal(sourceReads(),before,'reopening historical page never queries the source site');
  }
  const linked=await trial(questions[0]+' and show the Forecast details link with scope check');assert.equal(linked.state,'complete',JSON.stringify(linked.error));assert.match(linked.result.queries[0].result.answer.answer,/\[Forecast details\]\(http[^)]+\/site\/details\?city=Beijing&date=2026-11-29/);assert.match(linked.result.queries[0].result.collection.capability_scope,/Fixture city query/);
  page=await admin(scope('pages/')+page.id);assert.equal(page.node.state,'trial_passed');assert.equal(page.node.can_enable,true);assert.equal(page.enabled,false);page=await admin(scope('pages/')+page.id,pageInput(page,{enabled:true}),'PUT');
  const result=await business(made,'list',{query:questions[0]});assert.ok(result.data.items.some(i=>i.content?.includes('12 degrees')||i.snippet?.includes('12 degrees')));await recorded(result.request_id);const history=await admin('requests/'+result.request_id+'/export');assert.ok(!history.calls.some(c=>c.stage==='site_step'));for(const stage of ['site_plan','site_answer'])assert.ok(history.calls.some(c=>c.stage===stage),stage);assert.equal(history.calls.filter(c=>c.stage==='site_collect').length,0,'short pages answer directly without AI selection');assert.equal(history.calls.filter(c=>c.kind==='model').length,3,'ordinary business includes classification as well as planning and answering');assert.ok(history.calls.some(c=>c.stage==='site_understand'));
 });
 await prove('P41.failure_repair',async()=>{
  await save('module.exports=async function query(){return {status:"error",error:{code:"SOURCE_FAILED",message:"Repair this source"}};}');await admin(scope('pages/')+page.id,pageInput(page,{enabled:true}),'PUT',409);assert.equal((await trial(questions[0])).state,'error');assert.equal((await admin(scope('pages/')+page.id)).node.state,'failed');
  await save(source.replace("await page.fill('input[name=city]',input.city)","await page.fill('input[name=city]','WrongCity')"));const wrong=await trial(questions[0]);assert.equal(wrong.state,'error','ready alone must not approve a wrong-query result');assert.equal((await admin(scope('pages/')+page.id)).node.can_enable,false);
  await save();const missing=await trial(questions[0]+' with unsupported detail');assert.equal(missing.state,'error');assert.ok(missing.error.details.queries[0].error.details.assessment.missing.length);assert.equal((await admin(scope('pages/')+page.id)).node.can_enable,false);
  for(const c of [...acceptanceCases(fields),acceptanceCases(fields)[0]])await trial(c.query);page=await admin(scope('pages/')+page.id);assert.equal(page.node.can_enable,true);const draft=await trial(questions[0],'module.exports=async()=>{throw Error("Unfinished draft")};');assert.equal(draft.state,'error');assert.equal((await admin(scope('pages/')+page.id)).node.state,'trial_passed');
  await save(source.replace('const page=ctx.page;','const page=ctx.page;await page.wait(3000);'));const pending=await admin(scope('pages/')+page.id+'/node-test',{query:questions[0],expected_version:page.version},'POST',202);await admin(scope('pages/')+page.id+'/node-test',{query:questions[1],expected_version:page.version},'POST',409);await admin(scope('tasks/')+pending.id,undefined,'DELETE');assert.equal((await terminal(pending.id)).state,'cancelled');page=await admin(scope('pages/')+page.id);assert.equal(page.node.state,'pending_trial');assert.equal(page.node.can_enable,false);await save();
 });
});

test('natural-language trials follow the bilingual light and dark upload console',async()=>{
 await prove('P41.console',async()=>{
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
  const uiSource='/* OAS_QUERY_METADATA '+JSON.stringify({description:'Fixture city query; platform-owned collection',requested_outputs:['Forecast value'],scope:acceptanceScope,acceptance_cases:acceptanceCases(fields),samples,sample_queries:questions})+' */\n'+source;
  for(const language of ['zh','en'])for(const theme of ['light','dark']){
   const uiPage=await admin(scope('pages'),{...pageInput(page),name:'Natural upload '+language+' '+theme,url:upstream+'/site/weather?case='+crypto.randomUUID(),expected_version:undefined,enabled:false},'POST',201),context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);await context.addInitScript(({language,theme})=>{localStorage.setItem('oas-language',language);localStorage.setItem('oas-theme',theme);},{language,theme});
   const ui=await context.newPage();await ui.goto(base+'/site-categories');await ui.getByRole('tab',{name:language==='zh'?'项目专属':'Project resources',exact:true}).click();await ui.getByRole('button',{name:language==='zh'?/所属项目/:/Project/}).click();await ui.getByRole('option',{name:made.project.name,exact:true}).click();const row=ui.getByRole('row').filter({hasText:uiPage.name});await row.getByText(language==='zh'?'缺失执行脚本':'Execution script missing',{exact:true}).waitFor();assert.equal(await row.getByRole('button',{name:language==='zh'?'试用':'Trial',exact:true}).count(),0);
   await row.getByRole('button',{name:(language==='zh'?'执行脚本操作说明':'Execution script instructions')+' · '+uiPage.name,exact:true}).click();let dialog=ui.getByRole('dialog');assert.equal(await dialog.locator('pre,textarea').count(),0);const downloading=ui.waitForEvent('download');await dialog.getByRole('button',{name:language==='zh'?'下载 skill.md':'Download skill.md',exact:true}).click();assert.equal((await downloading).suggestedFilename(),'skill.md');await dialog.getByRole('button',{name:language==='zh'?'关闭':'Close',exact:true}).last().click();
   await row.getByRole('button',{name:language==='zh'?'上传脚本':'Upload script',exact:true}).click();dialog=ui.getByRole('dialog');await dialog.locator('input[type=file]').setInputFiles({name:'query.js',mimeType:'text/javascript',buffer:Buffer.from(uiSource)});await dialog.getByRole('button',{name:language==='zh'?'上传脚本':'Upload script',exact:true}).click();await row.getByText(language==='zh'?'待试用':'Trial required',{exact:true}).waitFor();assert.equal(await row.getByRole('switch').isDisabled(),true);
   await row.getByRole('button',{name:language==='zh'?'试用':'Trial',exact:true}).click();dialog=ui.getByRole('dialog');assert.equal(await dialog.locator('textarea').count(),1);assert.equal(await dialog.getByRole('textbox',{name:/^City/}).count(),0);await dialog.getByRole('textbox',{name:language==='zh'?/^你的问题/:/^Your question/}).fill(questions[1]);const queued=ui.waitForResponse(r=>r.url().endsWith('/node-test')&&r.request().method()==='POST'),at=Date.now();await dialog.getByRole('button',{name:language==='zh'?'开始试用':'Run trial',exact:true}).click();const response=await queued;assert.equal(JSON.parse(response.request().postData()).query,questions[1]);assert.equal('parameters' in JSON.parse(response.request().postData()),false);
   await dialog.getByRole('heading',{name:language==='zh'?'AI 回答':'AI answer',exact:true}).waitFor({timeout:125000});assert.match(await dialog.locator('.site-trial-material').innerText(),/Tokyo.*2026-11-30/);assert.equal((await admin(scope('pages/')+uiPage.id)).node.can_enable,false);await dialog.getByRole('button',{name:language==='zh'?'运行全部验收':'Run acceptance suite',exact:true}).click();
   try{await dialog.getByText(language==='zh'?'试用成功，可返回列表开启。':'Trial successful. You can enable the entry in the list.',{exact:true}).waitFor({timeout:125000});}catch(error){const folder=resolve('artifacts','natural-console-'+process.env.OAS_RUN_ID);await mkdir(folder,{recursive:true});await ui.screenshot({path:resolve(folder,language+'-'+theme+'.png'),fullPage:true});await writeFile(resolve(folder,language+'-'+theme+'.txt'),await dialog.innerText());throw error;}
   await dialog.getByRole('heading',{name:language==='zh'?'AI 回答':'AI answer',exact:true}).waitFor();assert.match(await dialog.locator('.site-trial-material').innerText(),/Beijing.*2026-11-29/);console.log(JSON.stringify({ui_trial:language+'/'+theme,elapsed_ms:Date.now()-at}));await dialog.getByRole('button',{name:language==='zh'?'关闭':'Close',exact:true}).last().click();await row.getByRole('switch').locator('xpath=ancestor-or-self::*[@data-slot="switch-content"]').click();for(let i=0;i<30;i++){if((await admin(scope('pages/')+uiPage.id)).enabled)break;await sleep(100);}assert.equal((await admin(scope('pages/')+uiPage.id)).enabled,true);assert.equal(await ui.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await context.close();
  }
 });
});

test('deleted defaults stay deleted across the owned server restart',async()=>{
 await prove('P41.removable_defaults',async()=>{
  const defaults=(await admin('site-catalog')).pages.filter(p=>p.node?.builtin);assert.equal(defaults.length,9);const removed=defaults.find(p=>p.name.startsWith('FRED')),saved=(await admin('site-pages/'+removed.id+'/node')).node;await admin('site-pages/'+removed.id+'?expected_version='+removed.version,undefined,'DELETE');assert.match(process.env.OAS_TEST_SERVER||'',/^oas-local-[a-f0-9]{8}-api$/);execFileSync('docker',['restart',process.env.OAS_TEST_SERVER],{stdio:'ignore',timeout:30000});for(let n=0;n<150;n++){try{if((await fetch(base+'/health/ready')).ok)break;}catch{}await sleep(150);}const after=(await admin('site-catalog')).pages.filter(p=>p.node?.builtin);assert.equal(after.length,8);assert.ok(!after.some(p=>p.id===removed.id));assert.ok(after.every(p=>!p.enabled));
  const created=await admin('site-pages',Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins','enabled'].map(k=>[k,removed[k]])),'POST',201);await admin('site-pages/'+created.id+'/node',{...Object.fromEntries(['source','description','requested_outputs','samples','sample_queries','sdk_version','authoring_status','scope','acceptance_cases'].map(k=>[k,saved[k]])),expected_version:created.version},'PUT');assert.equal((await admin('site-catalog')).pages.filter(p=>p.node?.builtin).length,9);
 });
});
