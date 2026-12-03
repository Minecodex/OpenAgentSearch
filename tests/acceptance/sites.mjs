import {test,before,after} from 'node:test';
import {assert,check} from './proof.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {writeFile,mkdir} from 'node:fs/promises';
import {secureSiteFixture,expireSiteAccount} from '../site-fixture.mjs';
import {recordBrowserRuntime} from '../resources.mjs';
import {base,upstream,cookie,setup,close,admin,project,business,recorded,sleep,sql,learnWorkflow} from './context.mjs';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {chromium}=require('playwright-core');
let tls,made,category,savedPage,member,account,browser;
const siteOrigin='https://host.docker.internal:18884';
const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
const path=(suffix='')=>'projects/'+made.project.id+'/site-'+suffix;
const taskPath=id=>path('tasks/')+id;
async function waitTask(task,state='complete'){
 for(let n=0;n<500;n++){
  task=await admin(taskPath(task.id));
  if(task.state===state)return task;
  if(['error','expired','cancelled'].includes(task.state)){
   if(task.kind!=='login')try{await recorded(task.id);await writeFile('artifacts/failed-site-'+task.id+'.json',JSON.stringify(await admin('requests/'+task.id+'/export'),null,2));}catch{}
   assert.fail(JSON.stringify(task.error||task));
  }
  await sleep(150);
 }
 assert.fail('Site task did not reach '+state);
}
const start=(kind,input)=>admin(path(kind),input,'POST',202);
async function waitWorkers(expected){
 for(let n=0;n<160;n++){
  const state=(await admin('diagnostics')).scheduler;
  if(state.ready_workers===expected&&(expected===0||state.recovering_workers===0&&Object.values(state.active_leases).every(count=>count===0)))return;
  await sleep(150);
 }
 assert.fail('The controller did not observe the expected ready workers: '+expected);
}
const pageInput=(name,url,country='CN',extra={})=>({name,url,category_id:category.id,country,fields,protected:false,enabled:true,account_id:null,allowed_origins:[],...extra});
const edit=(value,extra={})=>{
 const {id,version,project_id,scope,created_at,updated_at,login_state,verified_at,has_secret,credential_version,page_count,pages,flow,...body}=value;
 return {...body,expected_version:version,...extra};
};
before(async()=>{
 await setup();
 tls=await secureSiteFixture();
 made=await project({name:'Plan 3 browser acceptance',cache_enabled:true});
 await waitWorkers(1);
});
after(async()=>{await browser?.close();tls?.closeAllConnections();tls?.close();close();});

test('Plan 3 page analysis uses real Firefox, atomic review confirmation and optimistic versions',async()=>{
 const task=await waitTask(await start('analysis',{url:upstream+'/site/unseen-weather'}));
 assert.equal(task.result.page.fields.length,3);assert.ok(task.result.evidence.every(e=>e.observed.ref));
 assert.equal(task.result.page.fields[0].key,'city');
 const input={page:task.result.page,category:task.result.category};
 const receipts=await Promise.all([admin(taskPath(task.id)+'/confirm',input),admin(taskPath(task.id)+'/confirm',input)]);
 category=receipts[0].category;savedPage=receipts[0].page;
 let ready;
 for(let n=0;n<50;n++){
  ready=JSON.parse(execFileSync('docker',['exec',process.env.OAS_TEST_BROWSER,'curl','-fsS','http://127.0.0.1:8090/health/ready'],{encoding:'utf8'}));
  if(ready.site_warm_slots>=1)break;await sleep(100);
 }
 check('P38.public_context',()=>assert.ok(ready.site_warm_slots>=1));
 check('P31.analysis_confirm',()=>{assert.equal(receipts[0].page.id,receipts[1].page.id);assert.equal(receipts[0].category.id,receipts[1].category.id);});
 const changed=await admin(path('categories/')+category.id,{name:'Weather',description:'Weather for a place and date',expected_version:category.version},'PUT');
 await admin(path('categories/')+category.id,{name:'Stale weather',expected_version:category.version},'PUT',409);
 category=changed;
 const foreign=await project({name:'Other project'});
 await admin('projects/'+foreign.project.id+'/site-pages',{...pageInput('Wrong project',upstream+'/site/other'),category_id:category.id},'POST',404);
 check('P31.scope_version',()=>{assert.equal(category.version,2);assert.ok(!('fields' in category));});
 const conflict=await waitTask(await start('analysis',{url:upstream+'/site/second-weather'}));
 await admin(taskPath(conflict.id)+'/confirm',{page:conflict.result.page,category_id:category.id,category_version:1},'POST',409);
 assert.equal((await admin(taskPath(conflict.id))).state,'complete');
 const receipt=await admin(taskPath(conflict.id)+'/confirm',{page:conflict.result.page,category_id:category.id,category_version:category.version});
 assert.equal(receipt.category.id,category.id);
});

test('Plan 3 routes all applicable country pages and executes multiple dates without ordinary search',async()=>{
 for(const page of (await admin(path('catalog'))).pages)await learnWorkflow(made.project.id,page,{query:'Beijing weather two dates'});
 const jp=await admin(path('pages'),pageInput('Tokyo weather',upstream+'/site/japan','JP'),'POST',201);
 const globalPage=await admin(path('pages'),pageInput('Global weather',upstream+'/site/default',''),'POST',201);
 const station=await admin(path('pages'),pageInput('Unsupported station form',upstream+'/site/station','CN',{fields:[{key:'station',label:'Station',type:'text',required:true}]}),'POST',201);
 const numeric=await admin(path('pages'),pageInput('Numeric place identifier',upstream+'/site/numeric','CN',{fields:[{key:'city',label:'Place identifier',type:'number',required:true}]}),'POST',201);
 await learnWorkflow(made.project.id,jp,{query:'Tokyo weather'});await learnWorkflow(made.project.id,globalPage,{query:'Tokyo weather'});
 for(const page of [station,numeric])await learnWorkflow(made.project.id,page,{query:'Read the displayed Beijing forecast',mode:'read',parameters:{},constraints:{city:'Beijing',date:'2026-11-29'}});
 const started=Date.now(),result=await business(made,'summary',{query:'Beijing weather for two dates',region:'US',current_time:'2026-11-29T10:00:00+08:00'});
 assert.ok(Date.now()-started<45500);
 await recorded(result.request_id);
 const evidence=await admin('requests/'+result.request_id+'/evidence');
 const runs=evidence.sites.filter(s=>s.status==='complete');
  assert.ok(evidence.sites.some(s=>s.title==='Numeric place identifier'&&s.decision?.applicable===false&&s.decision.reason.includes('not provided')));
 check('P32.multiple_pages',()=>{assert.equal(result.data.sources.length,4);assert.equal(runs.length,4);assert.ok(runs.every(r=>r.result.verified&&r.result.result.submission.response.request_id));});
 check('P32.page_parameters',()=>{assert.equal(new Set(runs.map(r=>r.parameters.date)).size,2);assert.ok(runs.every(r=>Object.keys(r.parameters).sort().join(',')==='city,date,metric'));});
 const calls=await admin('endpoint-calls?request_id='+result.request_id+'&limit=100');
 assert.ok(calls.items.every(c=>c.kind!=='search'));assert.equal(calls.items.filter(c=>c.stage==='site_query').length,4);
 const japan=await business(made,'list',{query:'Tokyo weather',region:'中国北京市'});
 check('P32.country',()=>{assert.deepEqual(japan.data.items.map(i=>i.url),[jp.url]);});
 await admin(path('pages/')+jp.id+'?expected_version='+jp.version,undefined,'DELETE');
 const fallback=await business(made,'list',{query:'Tokyo weather'});
 assert.deepEqual(fallback.data.items.map(i=>i.url),[upstream+'/site/default']);
 assert.equal(evidence.cache_lookups?.length||0,0);
 const summary=await business(made,'summary',{query:'Beijing weather'});
 assert.ok(summary.data.sources.length);assert.ok(summary.data.citations.length);
 const insufficient=await business(made,'summary',{query:'directed-irrelevant weather'},502);
 assert.equal(insufficient.error.code,'SITE_EVIDENCE_INSUFFICIENT');
 const ordinary=await business(made,'list',{query:'Explain a rain gauge'});
 assert.equal(ordinary.data.items[0].url,upstream+'/article');
});

test('Plan 3 a slow applicable source yields verified partial results within the common deadline',async()=>{
 const slow=await admin(path('pages'),pageInput('Slow weather',upstream+'/site/weather?mode=slow','CN'),'POST',201);
 await learnWorkflow(made.project.id,slow);
 const started=Date.now(),answer=await business(made,'list',{query:'Beijing weather'});
 assert.equal(answer.status,'partial');assert.ok(answer.data.items.length);
 check('P37.deadline',()=>assert.ok(Date.now()-started<15500));
 await admin(path('pages/')+slow.id+'?expected_version='+slow.version,undefined,'DELETE');
});

test('Plan 3 trial rejects mismatched and stale receipts, explicit zero results remain distinct from errors',async()=>{
 const trial=await waitTask(await start('trials',{page_id:savedPage.id,query:'Beijing weather two dates'}));
 check('P33.trial',()=>{assert.equal(trial.result.queries.length,2);assert.ok(trial.result.queries.every(q=>q.verified&&q.result.facts.length===3));});
 const unicode=await waitTask(await start('trials',{page_id:savedPage.id,query:'北京天气',parameters:{city:'北京',date:'2026-11-29',metric:'Temperature'}}));
 assert.equal(unicode.result.result.facts.find(f=>f.field==='city').value,'北京');
 savedPage=await admin(taskPath(trial.id)+'/method',{});
 const empty=await waitTask(await start('trials',{page_id:savedPage.id,query:'Empty weather',parameters:{city:'Empty',date:'2026-11-29',metric:'Temperature'}}));
 check('P33.empty',()=>{assert.equal(empty.result.result.empty,true);assert.equal(empty.result.verified,true);});
 const retryPage=await admin(path('pages'),pageInput('Proof correction',upstream+'/site/weather?mode=proof_retry','CN'),'POST',201);
 const corrected=await waitTask(await start('trials',{page_id:retryPage.id,query:'Beijing weather'}));
 assert.equal(corrected.result.verified,true);await recorded(corrected.id);
 assert.ok((await admin('requests/'+corrected.id+'/export')).payloads.some(p=>p.span.stage==='site_step'&&p.input.verification_feedback),'the learning phase corrects its original result evidence before independent replay');
 await admin(path('pages/')+retryPage.id+'?expected_version='+retryPage.version,undefined,'DELETE');
 const mixed=await admin(path('pages'),pageInput('Mixed date outcomes',upstream+'/site/weather?mode=partial_trial','CN'),'POST',201);
 const partial=await waitTask(await start('trials',{page_id:mixed.id,query:'Beijing weather two dates'}));
 assert.equal(partial.result.partial,true);assert.equal(partial.result.verified,false);
 assert.equal(partial.result.queries.length,2);assert.equal(partial.result.queries[0].verified,false);
 assert.ok(partial.result.queries[0].error.code);assert.equal(partial.result.queries[1].verified,true);
 assert.equal(partial.result.queries[1].parameters.date,'2026-11-30');
 await admin(path('pages/')+mixed.id+'?expected_version='+mixed.version,undefined,'DELETE');
 const zeroGroup=await admin(path('pages'),pageInput('One date empty',upstream+'/site/weather?mode=mixed_empty','CN'),'POST',201);
 const mixedZero=await waitTask(await start('trials',{page_id:zeroGroup.id,query:'Beijing weather two dates'}));
 assert.equal(mixedZero.result.verified,true);assert.equal(mixedZero.result.queries.filter(q=>q.result.empty).length,1);
 await admin(taskPath(mixedZero.id)+'/method',{},'POST',409);
 await admin(path('pages/')+zeroGroup.id+'?expected_version='+zeroGroup.version,undefined,'DELETE');
 const failedIds=[];
 for(const mode of ['wrong','stale']){
  const page=await admin(path('pages'),pageInput('Mismatch '+mode,upstream+'/site/weather?mode='+mode,'CN'),'POST',201);
  let task=await start('trials',{page_id:page.id,query:'Beijing weather'});
  for(let n=0;n<500&&!['error','complete'].includes(task.state);n++){await sleep(150);task=await admin(taskPath(task.id));}
  assert.equal(task.state,'error');assert.ok(['SITE_RESULT_UNVERIFIED','SITE_STALE_RESULT','SITE_CONDITION_MISMATCH'].includes(task.error.code),JSON.stringify(task.error));
  failedIds.push(task.id);
  await admin(path('pages/')+page.id+'?expected_version='+page.version,undefined,'DELETE');
 }
 check('P33.stale',()=>assert.equal(sql("SELECT count(*) FROM site_tasks WHERE state='error' AND id IN ("+failedIds.map(id=>"'"+id+"'").join(',')+")"),'2'));
});

test('Plan 3 human login, encrypted profile reuse, leases, revocation and history access gates',async()=>{
 account=await admin(path('accounts'),{name:'Weather account',username:'weather-member',expected_identity:'weather-member',enabled:true,secret_action:'replace',secret:{password:'site-test-password'}},'POST',201);
 member=await admin(path('pages'),pageInput('Member weather',siteOrigin+'/site/member','CN',{protected:true,account_id:account.id}),'POST',201);
 assert.equal(member.login_state,'unauthenticated');
 const login=await waitTask(await start('login',{page_id:member.id}),'waiting_user');
 const second=await start('login',{page_id:member.id});
 for(let n=0;n<120;n++){const t=await admin(taskPath(second.id));if(t.state==='error'){assert.equal(t.error.code,'SITE_SESSION_BUSY');break;}await sleep(100);}
 const frame=await admin(taskPath(login.id)+'/frame');assert.match(frame.frame,/^data:image\/png;base64,/);
 assert.deepEqual(Object.keys(frame.viewport).sort(),['height','width']);
 const observation=await admin(taskPath(login.id)+'/observe');assert.ok(!JSON.stringify(observation).includes('site-test-password'));
 for(const name of ['username','password']){
  const field=observation.controls.find(c=>c.name===name);
  await admin(taskPath(login.id)+'/control',{document_id:observation.document_id,ref:field.ref,credential_ref:name});
 }
 await admin(taskPath(login.id)+'/control',{document_id:observation.document_id,kind:'key',key:'Return'});
 let signed;for(let n=0;n<100;n++){signed=await admin(taskPath(login.id)+'/observe');if(!signed.auth_wall&&signed.results.some(r=>r.text.includes('Member forecast')))break;await sleep(100);}
 await admin(taskPath(login.id)+'/finish',{expected_identity:'weather-member'});
 check('P34.login',()=>{assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+account.id+"'"),'authenticated');assert.ok(Number(sql("SELECT octet_length(profile) FROM site_sessions WHERE account_id='"+account.id+"'"))>1000);});
 const catalog=await admin(path('catalog'));assert.equal(catalog.pages.find(p=>p.id===member.id).login_state,'authenticated');
 const trial=await waitTask(await start('trials',{page_id:member.id,query:'Beijing weather'}));
 check('P34.profile_reuse',()=>{assert.equal(trial.result.browser_job.reused_context,true);assert.ok(trial.result.verified);});
 const content=await business(made,'content',{url:member.url+'?long=1'});assert.ok(content.data.content?.includes('Member forecast')||JSON.stringify(content.data).includes('Member forecast'));
 assert.ok(content.data.text.includes('Protected paragraph 120'),'protected content reads the complete article beyond the model observation window');
 await recorded(content.request_id);
 const calls=await admin('endpoint-calls?request_id='+content.request_id+'&limit=100');
 assert.ok(calls.items.length);
 account=await admin(path('accounts/')+account.id,edit(account,{secret_action:'replace',secret:{password:'new-password'}}),'PUT');
 await admin('requests/'+content.request_id,undefined,'GET',403);
 await admin('endpoint-calls/'+calls.items[0].call_id,undefined,'GET',403);
 const task=await start('trials',{page_id:member.id,query:'Beijing weather'});
 let failed;for(let n=0;n<150;n++){failed=await admin(taskPath(task.id));if(failed.state==='error')break;await sleep(100);}
 check('P34.revoke',()=>{assert.equal(failed.state,'error');assert.equal(sql("SELECT profile IS NULL FROM site_sessions WHERE account_id='"+account.id+"'"),'t');});
});

test('Plan 3 formal management UI supports category editing, own-page fields and both themes and languages',async()=>{
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
 const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base+'/site-categories');
 await p.getByRole('heading',{name:'站点分类',exact:true}).waitFor();
 await p.getByRole('tab',{name:'项目专属',exact:true}).click();
 const select=p.getByRole('button',{name:'所属项目',exact:false}).filter({has:p.locator('.select__value')});
 await select.click();await p.getByRole('option',{name:made.project.name,exact:true}).click();
 await p.getByRole('button',{name:'新建分类',exact:true}).click();
 let dialog=p.getByRole('dialog');await dialog.getByLabel('分类名称',{exact:true}).fill('Stations');await dialog.getByLabel('适用问题',{exact:true}).fill('Station names and codes');
 await dialog.getByRole('button',{name:'保存',exact:true}).click();await p.getByRole('button',{name:/Stations/}).waitFor();
 assert.equal(await p.getByText('待归类网页',{exact:true}).count(),0);
 await p.getByRole('button',{name:/Weather\d*/}).first().click();
 await p.getByRole('button',{name:'添加网页',exact:true}).click();dialog=p.getByRole('dialog');
 assert.ok(await dialog.getByText('本网页查询字段',{exact:true}).isVisible());
 await dialog.getByLabel('网页标题',{exact:true}).fill('Discarded webpage');
 await dialog.getByRole('button',{name:'关闭',exact:true}).last().click();
 await p.getByRole('button',{name:'放弃修改',exact:true}).click();
 check('P35.ui',()=>{assert.deepEqual(errors,[]);});
 await mkdir('artifacts',{recursive:true});await p.screenshot({path:'artifacts/plan3-sites-light-zh.png',fullPage:true});
 await p.getByRole('button',{name:'切换配色',exact:true}).click();
 await p.locator('html[data-theme=dark]').waitFor();
 await p.getByRole('button',{name:'EN',exact:true}).click();
 await p.getByRole('heading',{name:'Site categories',exact:true}).waitFor();
 await p.screenshot({path:'artifacts/plan3-sites-dark-en.png',fullPage:true});
 assert.ok(await p.getByRole('button',{name:'Analyze webpage',exact:true}).isVisible());
 await context.close();
});

test('Plan 3 SMS, SSO popup, independent accounts, cancellation and process restart preserve isolation',async()=>{
 const guest=await admin(path('accounts'),{name:'SMS identity',username:'sms-member',expected_identity:'sms-member',enabled:true,secret_action:'keep'},'POST',201);
 const guestPage=await admin(path('pages'),pageInput('SMS member weather',siteOrigin+'/site/member?identity=sms&challenge=1','CN',{protected:true,account_id:guest.id}),'POST',201);
 const login=await waitTask(await start('login',{page_id:guestPage.id}),'waiting_user');
 let view=await admin(taskPath(login.id)+'/observe');
 const sso=view.controls.find(c=>c.label==='SSO');
 await admin(taskPath(login.id)+'/control',{document_id:view.document_id,kind:'pointer',x:Math.round(sso.bounds.x+sso.bounds.width/2),y:Math.round(sso.bounds.y+sso.bounds.height/2)});
 for(let n=0;n<100;n++){await sleep(100);view=await admin(taskPath(login.id)+'/observe');if(view.url.endsWith('/site/sso'))break;}
 assert.ok(view.url.endsWith('/site/sso'),view.url);
 const username=view.controls.find(c=>c.name==='username');
 await admin(taskPath(login.id)+'/control',{document_id:view.document_id,ref:username.ref,credential_ref:'username'});
 const otp=view.controls.find(c=>c.name==='otp');
 await admin(taskPath(login.id)+'/control',{document_id:view.document_id,kind:'pointer',x:Math.round(otp.bounds.x+otp.bounds.width/2),y:Math.round(otp.bounds.y+otp.bounds.height/2)});
 await admin(taskPath(login.id)+'/control',{document_id:view.document_id,kind:'text',text:'246810'});
 await admin(taskPath(login.id)+'/control',{document_id:view.document_id,kind:'key',key:'Return'});
 for(let n=0;n<100;n++){await sleep(100);view=await admin(taskPath(login.id)+'/observe');if(!view.auth_wall&&view.url.endsWith('/site/member'))break;}
 await admin(taskPath(login.id)+'/finish',{expected_identity:'sms-member'});
 const trial=await waitTask(await start('trials',{page_id:guestPage.id,query:'Beijing weather'}));
 check('P36.sms_sso',()=>{assert.equal(trial.result.verified,true);assert.equal(trial.result.browser_job.reused_context,true);});
 // The prior password account was revoked; a separate account on the same
 // origin remains authenticated and can restore its own cookie snapshot.
 assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+account.id+"'"),'expired');
 assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+guest.id+"'"),'authenticated');
 const held=await waitTask(await start('login',{page_id:guestPage.id}),'waiting_user');
 await admin(taskPath(held.id),undefined,'DELETE');
 for(let n=0;n<100&&sql("SELECT lease_id IS NULL FROM site_sessions WHERE account_id='"+guest.id+"'")!=='t';n++)await sleep(100);
 assert.equal(sql("SELECT lease_id IS NULL FROM site_sessions WHERE account_id='"+guest.id+"'"),'t');
 const worker=process.env.OAS_TEST_BROWSER,api=process.env.OAS_TEST_SERVER;
 assert.match(worker||'',/^oas-local-[a-f0-9]{8}-browser$/);assert.match(api||'',/^oas-local-[a-f0-9]{8}-api$/);
 const oldBoot=JSON.parse(execFileSync('docker',['exec',worker,'curl','-fsS','http://127.0.0.1:8090/health/ready'],{encoding:'utf8'})).boot_id;
 let runtimeError;try{recordBrowserRuntime(worker,'before-stop');}catch(error){runtimeError=error;}
 try{
  execFileSync('docker',['stop','--time','15',worker],{timeout:30000,stdio:'ignore'});
  await waitWorkers(0);
 }finally{execFileSync('docker',['start',worker],{timeout:30000,stdio:'ignore'});await waitWorkers(1);}
 if(runtimeError)throw runtimeError;
 const newBoot=JSON.parse(execFileSync('docker',['exec',worker,'curl','-fsS','http://127.0.0.1:8090/health/ready'],{encoding:'utf8'})).boot_id;
 assert.notEqual(newBoot,oldBoot);
 const afterWorker=await waitTask(await start('trials',{page_id:guestPage.id,query:'Beijing weather'}));
 assert.equal(afterWorker.result.browser_job.reused_context,true);
 const interrupted=await waitTask(await start('login',{page_id:guestPage.id}),'waiting_user');
 execFileSync('docker',['restart',api],{timeout:30000,stdio:'ignore'});
 for(let n=0;n<100;n++){try{if((await fetch(base+'/health/ready')).ok)break;}catch{}await sleep(200);}
 await waitWorkers(1);
 assert.equal((await admin(taskPath(interrupted.id))).state,'expired');
 const afterRestart=await waitTask(await start('trials',{page_id:guestPage.id,query:'Beijing weather'}));
 check('P36.restart_cancel',()=>{assert.equal(afterRestart.result.verified,true);assert.equal(afterRestart.result.browser_job.reused_context,true);});
 const revokedAccount=await admin(path('accounts'),{name:'Revoked manual login',username:'blocked-member',enabled:true,secret_action:'keep'},'POST',201);
 const revokedPage=await admin(path('pages'),pageInput('Revoked login',siteOrigin+'/site/member?revoked=1','CN',{protected:true,account_id:revokedAccount.id}),'POST',201);
 const revokedLogin=await waitTask(await start('login',{page_id:revokedPage.id}),'waiting_user');
 await admin(path('accounts/')+revokedAccount.id,edit(revokedAccount,{enabled:false}),'PUT');
 const revokedJob=revokedLogin.result.handle.job_id;
 for(let n=0;n<60&&sql("SELECT count(*) FROM browser_jobs WHERE id='"+revokedJob+"'")!=='0';n++)await sleep(150);
 check('P39.revocation_cleanup',()=>assert.equal(sql("SELECT count(*) FROM browser_jobs WHERE id='"+revokedJob+"'"),'0'));
 await admin(taskPath(revokedLogin.id),undefined,'DELETE');
 expireSiteAccount('sms-member');
 let expired=await start('trials',{page_id:guestPage.id,query:'Beijing weather'});
 for(let n=0;n<200;n++){expired=await admin(taskPath(expired.id));if(expired.state==='error')break;await sleep(100);}
 check('P36.expiry',()=>{assert.equal(expired.error.code,'SITE_LOGIN_REQUIRES_USER');assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+guest.id+"'"),'expired');});
});
