import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {secureSiteFixture} from '../site-fixture.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {install,verifyAndEnable as verifyNode} from './site-node-support.mjs';
import {setup,close,admin,project,business,recorded,sql,sleep,server,base,upstream,cookie,csrf} from './context.mjs';

let tls,a,b,oldSettings,baselineCatalog,publicCategory,aCategory,bCategory,publicAccount,aAccount,sharedPage,aPage,bPage,protectedRequest;
const tracked=[],logins=[];
const require=createRequire(new URL('../../web/package.json',import.meta.url)),{chromium}=require('playwright-core');
const root=project=>'projects/'+project+'/site-';
const global='site-',origin='https://host.docker.internal:18884';
const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
async function create(prefix,kind,input){const result=await admin(prefix+kind,input,'POST',201);tracked.push({prefix,kind,id:result.id});return result;}
const pageInput=(name,category,url,account=null,enabled=true)=>({name,category_id:category.id,url,country:'CN',fields,account_id:account?.id||null,protected:!!account,enabled,allowed_origins:[],login_origins:[]});
async function denied(path,input,method=input?'POST':'GET'){
 const response=await fetch(base+'/admin/v1/'+path,{method,headers:{Cookie:cookie,Origin:base,'X-CSRF-Token':csrf,'Content-Type':'application/json'},...(input?{body:JSON.stringify(input)}:{})});
 assert.ok([400,403,404].includes(response.status),'scope request must be rejected: '+method+' '+path+' -> '+response.status);
}
async function task(prefix,id,state='complete'){
 for(let n=0;n<500;n++){
  const result=await admin(prefix+'tasks/'+id);
  if(result.state===state)return result;
  assert.ok(!['error','expired','cancelled'].includes(result.state),JSON.stringify(result.error));await sleep(100);
 }
 assert.fail('Scoped task did not reach '+state);
}
async function signIn(prefix,page){
 const started=await admin(prefix+'login',{page_id:page.id},'POST',202);logins.push({prefix,id:started.id});
 const waiting=await task(prefix,started.id,'waiting_user');
 assert.deepEqual(Object.keys(waiting.result.handle),['job_id'],'owner response must not expose internal reusable proof or lease');
 for(let n=0;n<20;n++){
  const progress=await admin(prefix+'tasks/'+started.id+'/assist',{step_id:crypto.randomUUID(),resume:n===0});
  if(progress.state==='complete')return started;
  assert.equal(progress.state,'continue',JSON.stringify(progress));
 }
 assert.fail('Fixture assisted login exceeded its bounded steps');
}
async function runs(answer){await recorded(answer.request_id);return (await admin('requests/'+answer.request_id+'/evidence')).sites.filter(s=>s.status==='complete');}

before(async()=>{
 await setup();baselineCatalog=await admin('site-catalog');tls=await secureSiteFixture();
 for(let n=0;n<200;n++){const status=(await admin('diagnostics')).scheduler;if(status.ready_interactive_workers>=1&&!status.stopping)break;assert.ok(n<199);await sleep(100);}
 a=await project({name:'Scope caller A'});b=await project({name:'Scope caller B'});oldSettings=await admin('site-settings');
});
after(async()=>{
 for(const value of logins)await admin(value.prefix+'tasks/'+value.id,undefined,'DELETE').catch(()=>{});
 for(const value of tracked.toReversed()){
  try{const current=await admin(value.prefix+value.kind+'/'+value.id);await admin(value.prefix+value.kind+'/'+value.id+'?expected_version='+current.version,undefined,'DELETE');}catch{}
 }
 if(oldSettings){const current=await admin('site-settings');await admin('site-settings',{expected_version:current.version,model_endpoint_id:oldSettings.model_endpoint_id},'PUT');}
 tls?.closeAllConnections();tls?.close();close();
});

test('owned catalogs separate public and project resources while references follow the account scope matrix',async()=>{
 publicCategory=await create(global,'categories',{name:'Weather',description:'Place weather'});
 aCategory=await create(root(a.project.id),'categories',{name:'Weather',description:'Place weather'});
 bCategory=await create(root(b.project.id),'categories',{name:'Weather',description:'Place weather'});
 await admin(global+'categories',{name:'Weather'},'POST',409);
 for(const [prefix,label,assign] of [[global,'shared-scope-member',v=>publicAccount=v],[root(a.project.id),'private-scope-member',v=>aAccount=v]]){
  assign(await create(prefix,'accounts',{name:label,username:label,expected_identity:label,enabled:true,secret_action:'replace',secret:{password:'site-test-password'}}));
 }
 const bAccount=await create(root(b.project.id),'accounts',{name:'B private account',enabled:true,secret_action:'keep'});
 sharedPage=await create(global,'pages',pageInput('Public weather',publicCategory,origin+'/site/assist?scope=shared',publicAccount));
 aPage=await create(root(a.project.id),'pages',pageInput('A private weather',aCategory,sharedPage.url,aAccount));
 bPage=await create(root(b.project.id),'pages',pageInput('B private weather',bCategory,upstream+'/site/scope-b'));
 const bound=await create(root(a.project.id),'pages',pageInput('A public account binding',aCategory,origin+'/site/member?scope=a',publicAccount,false));
 const canonical=await create(root(a.project.id),'pages',{...pageInput('Canonical references',aCategory,origin+'/site/member?canonical=1',publicAccount,false),category_id:aCategory.id.toUpperCase(),account_id:publicAccount.id.toUpperCase()});
 assert.equal(canonical.category_id,aCategory.id);assert.equal(canonical.account_id,publicAccount.id);
 await create(root(b.project.id),'pages',pageInput('B-private-binding-canary',bCategory,origin+'/site/member?scope=b',publicAccount,false));
 await denied(global+'pages',pageInput('Wrong account',publicCategory,origin+'/site/member?bad=public',aAccount));
 await denied(root(a.project.id)+'pages',pageInput('Wrong project account',aCategory,origin+'/site/member?bad=other',bAccount));
 await denied(global+'pages',pageInput('Wrong category',aCategory,upstream+'/site/wrong-category'));
 const owned=await admin(root(a.project.id)+'catalog'),common=await admin(global+'catalog');
 assert.deepEqual(owned.categories.map(c=>c.id),[aCategory.id]);assert.deepEqual(new Set(common.categories.map(c=>c.id)),new Set([...baselineCatalog.categories.map(c=>c.id),publicCategory.id]));
 assert.deepEqual(new Set(owned.available_accounts.map(v=>v.id)),new Set([...baselineCatalog.accounts.map(v=>v.id),publicAccount.id,aAccount.id]));
 assert.ok(!JSON.stringify(owned.available_accounts).includes('B-private-binding-canary'));
 assert.equal(bound.scope,'project');assert.equal(sharedPage.project_id,null);assert.equal(sharedPage.scope,'public');
 await admin(global+'accounts/'+publicAccount.id+'?expected_version='+publicAccount.version,undefined,'DELETE',409);
});

test('public analysis, confirmation and trial use the configured model without creating a project',async()=>{
 const before=sql("SELECT count(*) FROM resources WHERE kind='projects'");
 let settings=await admin('site-settings');
 settings=await admin('site-settings',{expected_version:settings.version,model_endpoint_id:null},'PUT');
 await admin(global+'analysis',{url:upstream+'/site/unseen-scoped-weather'},'POST',409);
 const previous=settings.version;
 settings=await admin('site-settings',{expected_version:settings.version,model_endpoint_id:a.model.id},'PUT');
 await admin('site-settings',{expected_version:previous,model_endpoint_id:b.model.id},'PUT',409);
 const analysis=await admin(global+'analysis',{url:upstream+'/site/unseen-scoped-weather'},'POST',202);
 const analyzed=await task(global,analysis.id);assert.equal(analyzed.scope,'public');assert.equal(analyzed.project_id,null);
 await denied(root(a.project.id)+'tasks/'+analysis.id);
 await denied(global+'tasks/'+analysis.id+'/confirm',{page:analyzed.result.page,category_id:aCategory.id,category_version:aCategory.version});
 const confirmed=await admin(global+'tasks/'+analysis.id+'/confirm',{page:analyzed.result.page,category_id:publicCategory.id,category_version:publicCategory.version});
 tracked.push({prefix:global,kind:'pages',id:confirmed.page.id});assert.equal(confirmed.page.project_id,null);
 await install(null,confirmed.page);const trial=await admin(global+'trials',{page_id:confirmed.page.id,query:'Beijing weather'},'POST',202);
 assert.equal((await task(global,trial.id)).result.verified,true);
 await recorded(analysis.id);
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(base+'/requests/'+analysis.id);
  await page.getByRole('heading',{name:'网页分析',exact:true,level:1}).waitFor();
  await page.getByText('POST /admin/v1/site-analysis',{exact:false}).waitFor();
  assert.deepEqual(errors,[],'public administrative history must render without a project');
 }finally{await browser.close();}
 assert.equal(sql("SELECT project_id IS NULL FROM requests WHERE id='"+analysis.id+"'"),'t');
 assert.equal(sql("SELECT count(*) FROM resources WHERE kind='projects'"),before);
 const current=await admin(global+'pages/'+confirmed.page.id);await admin(global+'pages/'+confirmed.page.id+'?expected_version='+current.version,undefined,'DELETE');
});

test('both same-name categories and same-URL accounts reach results and the public profile is reused by another caller',async()=>{
 const publicLogin=await signIn(global,sharedPage);await denied(root(a.project.id)+'tasks/'+publicLogin.id);
 await signIn(root(a.project.id),aPage);
 await verifyNode(null,sharedPage);await verifyNode(a.project.id,aPage);await verifyNode(b.project.id,bPage);
 assert.equal(sql("SELECT project_id IS NULL FROM site_sessions WHERE account_id='"+publicAccount.id+"'"),'t');
 assert.equal(sql("SELECT project_id::text FROM site_sessions WHERE account_id='"+aAccount.id+"'"),a.project.id);
 const start=server.requests.length,answerA=await business(a,'list',{query:'Beijing weather'});protectedRequest=answerA.request_id;
 assert.equal(answerA.data.items.length,2,'same URL with distinct accounts must keep both results');
 const completedA=await runs(answerA);assert.deepEqual(new Set(completedA.map(r=>r.page_id)),new Set([sharedPage.id,aPage.id]));
 const modelInputs=server.requests.slice(start).filter(r=>r.path==='/v1/chat/completions').map(r=>JSON.stringify(r.input));assert.ok(modelInputs.every(v=>!v.includes(bCategory.id)&&!v.includes(bPage.id)));
 const answerB=await business(b,'list',{query:'Beijing weather'}),completedB=await runs(answerB);
 assert.deepEqual(new Set(completedB.map(r=>r.page_id)),new Set([sharedPage.id,bPage.id]));
 assert.equal(completedB.find(r=>r.page_id===sharedPage.id).result.browser_job.reused_context,true);
 assert.equal(sql("SELECT count(*) FROM site_sessions WHERE account_id='"+publicAccount.id+"'"),'1');
 assert.equal(sql("SELECT NOT(identity ? 'url') AND NOT(identity ? 'document_id') FROM site_sessions WHERE account_id='"+publicAccount.id+"'"),'t');
 const calls=await admin('endpoint-calls?request_id='+answerB.request_id+'&limit=100');
 const modelCalls=calls.items.filter(c=>c.kind==='model');assert.ok(modelCalls.length>0);
 assert.ok(modelCalls.every(c=>c.endpoint_id===b.model.id),'public data must still use the caller model');
});

test('revoking a public account during browser capacity wait prevents navigation and denies its previous protected history',async()=>{
 assert.ok(protectedRequest,'a successful protected query is required before its history can be revoked');
 const holds=[],capacity=1,seen=[];
 const observe=request=>seen.push(request.url);tls.on('request',observe);
 try{
  for(let n=0;n<capacity;n++){
   const account=await create(root(a.project.id),'accounts',{name:'Capacity holder '+n,username:'holder-'+n,enabled:true,secret_action:'keep'});
   const page=await create(root(a.project.id),'pages',{...pageInput('Capacity holder '+n,aCategory,origin+'/site/assist?holder='+n,account),fields:[]});
   const login=await admin(root(a.project.id)+'login',{page_id:page.id},'POST',202);holds.push(login.id);logins.push({prefix:root(a.project.id),id:login.id});await task(root(a.project.id),login.id,'waiting_user');
  }
  seen.length=0;
  const pending=await admin(global+'trials',{page_id:sharedPage.id,query:'Beijing weather'},'POST',202);
  let leased=false;for(let n=0;n<150;n++){leased=sql("SELECT lease_id IS NOT NULL FROM site_sessions WHERE account_id='"+publicAccount.id+"'")==='t';if(leased)break;await sleep(50);}assert.equal(leased,true);
  publicAccount=await admin(global+'accounts/'+publicAccount.id,{name:publicAccount.name,username:publicAccount.username,expected_identity:publicAccount.expected_identity,enabled:false,expected_version:publicAccount.version,secret_action:'keep'},'PUT');
  for(const id of holds)await admin(root(a.project.id)+'tasks/'+id,undefined,'DELETE');
  let state;for(let n=0;n<250;n++){state=sql("SELECT state FROM site_tasks WHERE id='"+pending.id+"'");if(['complete','error','cancelled','expired'].includes(state))break;await sleep(100);}
  assert.ok(['error','cancelled','expired'].includes(state),'revoked work cannot complete');
  assert.ok(!seen.includes(new URL(sharedPage.url).pathname+new URL(sharedPage.url).search),'queued revoked profile must not be sent to Firefox');
  await admin('requests/'+protectedRequest,undefined,'GET',403);
  assert.equal(sql("SELECT profile IS NULL AND lease_id IS NULL FROM site_sessions WHERE account_id='"+publicAccount.id+"'"),'t');
 }finally{tls.off('request',observe);for(const id of holds)await admin(root(a.project.id)+'tasks/'+id,undefined,'DELETE').catch(()=>{});}
});
