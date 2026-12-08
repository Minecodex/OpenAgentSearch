import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {secureSiteFixture} from '../site-fixture.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {setup,close,admin,project,sql,sleep,server,cookie} from './context.mjs';
import {base} from './context.mjs';
import {install} from './site-node-support.mjs';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {chromium}=require('playwright-core');
let tls;
before(async()=>{
 await setup();tls=await secureSiteFixture();
 for(let n=0;n<200;n++){
  const state=(await admin('diagnostics')).scheduler;
  if(state.ready_interactive_workers>=1&&!state.stopping)break;
  assert.ok(n<199,'worker discovery must complete before sign-in tests');await sleep(100);
 }
});
after(()=>{tls?.closeAllConnections();tls?.close();close();});
const origin='https://host.docker.internal:18884';
async function wait(root,id,state='waiting_user'){
 for(let n=0;n<400;n++){
  const task=await admin(root+'tasks/'+id);
  if(task.state===state)return task;
  assert.ok(!['expired','error','cancelled'].includes(task.state),JSON.stringify(task.error));await sleep(100);
 }
 assert.fail('Sign-in task did not reach '+state);
}
async function advance(root,id){
 let result;
 for(let n=0;n<20;n++){
  result=await admin(root+'tasks/'+id+'/assist',{step_id:crypto.randomUUID(),resume:n===0});
  if(result.state!=='continue')return result;
 }
 assert.fail('Assisted sign-in did not stop at a challenge or completion');
}
async function resources(name,url,openLogin=true){
 const made=await project({name}),root='projects/'+made.project.id+'/site-';
 const category=await admin(root+'categories',{name:'Authorized sign-in'},'POST',201);
 const account=await admin(root+'accounts',{name,username:name,expected_identity:name,enabled:true,secret_action:'replace',secret:{password:'site-test-password'}},'POST',201);
 const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
 const page=await admin(root+'pages',{name,url,category_id:category.id,account_id:account.id,protected:true,enabled:true,country:'CN',fields,allowed_origins:[],login_origins:[]},'POST',201);
 const task=openLogin?await admin(root+'login',{page_id:page.id},'POST',202):null;if(task)await wait(root,task.id);
 return {root,task,page,account,project:made.project};
}

test('authorized password sign-in selects its login agreement automatically, keeps authentication private, and reuses its verified profile',async()=>{
 const {root,task,page,account,project}=await resources('assist-owner-canary',origin+'/site/assist?agreement=1');
 try{
  const begin=server.requests.length;
  const state=await advance(root,task.id);
  assert.equal(state.state,'complete',JSON.stringify(state));
  assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+account.id+"'"),'authenticated');
  assert.equal(state.password_submits,1);assert.ok(state.steps<=16);
  const model=server.requests.slice(begin).filter(r=>r.path==='/v1/chat/completions').map(r=>JSON.stringify(r.input));
  assert.ok(model.length>0);assert.ok(model.every(v=>!v.includes('site-test-password')&&!v.includes('assist-owner-canary')&&!v.includes('/site/terms')));
  assert.equal((await admin('endpoint-calls?request_id='+task.id+'&limit=100')).items.length,0,'authentication decisions do not create replayable business model calls');
  await install(project.id,page);const trial=await admin(root+'trials',{page_id:page.id,query:'Beijing weather'},'POST',202);
  const completed=await wait(root,trial.id,'complete');assert.equal(completed.result.verified,true);assert.equal(completed.result.browser_job.reused_context,true);
 }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
});

test('SMS is requested once before handoff, code input remains private, and step replay never sends another SMS',async()=>{
 const {root,task,account}=await resources('sms-owner-canary',origin+'/site/assist?sms=1');
 try{
  const state=await advance(root,task.id);assert.equal(state.reason,'sms');assert.equal(state.sms_sent,1);
  const stepId=crypto.randomUUID(),paused=await admin(root+'tasks/'+task.id+'/assist',{step_id:stepId});
  const replay=await admin(root+'tasks/'+task.id+'/assist',{step_id:stepId});assert.equal(replay.sms_sent,paused.sms_sent);
  const before=server.requests.length;
  await admin(root+'tasks/'+task.id+'/assist/code',{document_id:state.challenge.document_id,ref:state.challenge.ref,value:'246810'});
  const done=await advance(root,task.id);assert.equal(done.state,'complete',JSON.stringify(done));
  assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+account.id+"'"),'authenticated');
  const messages=server.requests.slice(before).filter(r=>r.path==='/v1/chat/completions').map(r=>JSON.stringify(r.input));assert.ok(messages.every(v=>!v.includes('246810')));
  assert.equal(done.sms_sent,1);
 }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
});

test('the human view pointer wire performs a trusted drag and automatic sign-in resumes only after owner continuation',async()=>{
 const {root,task}=await resources('pointer-owner-canary',origin+'/site/assist?slider=1');
 try{
  let state=await advance(root,task.id);assert.equal(state.reason,'captcha');
  const view=await admin(root+'tasks/'+task.id+'/observe');
  for(const [phase,x] of [['down',55],['move',110],['move',160],['up',220]]){
   await admin(root+'tasks/'+task.id+'/control',{document_id:view.document_id,kind:'pointer',phase,button:0,x,y:365});
  }
  state=await admin(root+'tasks/'+task.id+'/assist');assert.equal(state.mode,'manual');
  state=await advance(root,task.id);assert.equal(state.state,'complete',JSON.stringify(state));
 }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
});

test('a new management session for the same administrator cannot read or operate the original private login task',async()=>{
 const {root,task}=await resources('session-owner-canary',origin+'/site/assist');
 try{
  const login=await fetch(base+'/admin/v1/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:process.env.OAS_TEST_PASSWORD||'admin123'})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).data.csrf_token;
  for(const [suffix,method,body] of [['','GET'],['/frame','GET'],['/observe','GET'],['/assist','GET'],['/assist','POST',{step_id:crypto.randomUUID(),resume:true}],['/control','POST',{document_id:'old',kind:'key',key:'Return'}],['','DELETE']]){
   const response=await fetch(base+'/admin/v1/'+root+'tasks/'+task.id+suffix,{method,headers:{Cookie:cookie,Origin:base,'X-CSRF-Token':csrf,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
   assert.ok([403,404].includes(response.status),'another session must not access '+method+' '+suffix);
  }
  assert.equal((await admin(root+'tasks/'+task.id)).state,'waiting_user');
 }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
});

test('recognized terms attached to the sign-in submission do not require a separate human approval',async()=>{
 const {root,task}=await resources('implicit-owner-canary',origin+'/site/assist?implicit=1');
 try{
  const done=await advance(root,task.id);assert.equal(done.state,'complete',JSON.stringify(done));
  assert.equal(done.password_submits,1);assert.ok(done.steps<=16);
 }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
});

test('the formal management dialog completes ordinary login across Firefox navigation without a stale-frame disconnect',async()=>{
 const made=await resources('rendered-owner-canary',origin+'/site/assist?agreement=1&slowlogin=1',false);
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage(),errors=[],failed=[];page.setDefaultTimeout(30000);
  page.on('pageerror',e=>errors.push(e.message));page.on('requestfailed',r=>{if(r.url().includes('/site-tasks/'))failed.push(r.failure()?.errorText);});
  await page.goto(base+'/site-categories');
  await page.getByRole('heading',{name:'站点分类',exact:true}).waitFor();
  await page.getByRole('tab',{name:'项目专属',exact:true}).click();
  const select=page.getByRole('button',{name:'所属项目',exact:false}).filter({has:page.locator('.select__value')});
  await select.click();await page.getByRole('option',{name:made.project.name,exact:true}).click();
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  try{await dialog.waitFor({state:'hidden',timeout:60000});}
  catch(error){
   const text=await dialog.innerText().catch(()=>'');
   console.log(JSON.stringify({login_ui_diagnostic:text.slice(0,2200)}));
   throw error;
  }
  assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+made.account.id+"'"),'authenticated');
  assert.deepEqual(errors,[]);assert.ok(failed.every(reason=>reason?.includes('ERR_ABORTED')),'normal navigation must not lose the login transport');
  await page.getByText('已登录',{exact:true}).waitFor();
 }finally{await browser.close();}
});
