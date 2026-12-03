import {test} from 'node:test';
import {assert} from './proof.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {fixture} from '../fixture.mjs';
const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {chromium}=require('playwright-core');
const base=process.env.OAS_TEST_API||'http://127.0.0.1:18080';
const press=toggle=>toggle.locator('xpath=ancestor-or-self::*[@data-slot="switch-content"]').click();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('the real management UI gates activation on replay, invalidates edited definitions and preserves optimistic versions',async()=>{
 const server=await fixture();let cookie='',csrf='',browser,category,page,prefix;
 async function api(path,body,method=body?'POST':'GET',expected=200){
  const response=await fetch(base+'/admin/v1/'+path,{method,headers:{Cookie:cookie,Origin:base,'X-CSRF-Token':csrf,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const value=await response.json();assert.equal(response.status,expected,JSON.stringify(value.error));return value.data;
 }
 async function learn(){
  const task=await api(prefix+'trials',{page_id:page.id,query:'Beijing weather',parameters:{city:'Beijing',date:'2026-11-29'}},'POST',202);
  for(let n=0;n<300;n++){const done=await api(prefix+'tasks/'+task.id);if(done.state==='complete')return;assert.ok(!['error','expired','cancelled'].includes(done.state),JSON.stringify(done.error));await pause(100);}
  assert.fail('Workflow was not independently verified');
 }
 const name='UI workflow '+crypto.randomUUID().slice(0,8);
 const fields=[{key:'city',label:'城市',type:'text',required:true,choices:[]},{key:'date',label:'日期',type:'date',required:true,choices:[]}];
 try{
  assert.match(process.env.OAS_TEST_DB||'',/^oas-local-[a-f0-9]{8}-db$/,'UI workflow acceptance requires its owned disposable database');
  const login=await fetch(base+'/admin/v1/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:process.env.OAS_TEST_PASSWORD||'admin123'})});
  assert.equal(login.status,200);cookie=login.headers.get('set-cookie').split(';')[0];csrf=(await login.json()).data.csrf_token;
  const endpoints=(await api('endpoints?limit=100')).items;
  const search=endpoints.find(e=>e.provider==='browser'&&e.kind==='search'),reader=endpoints.find(e=>e.provider==='browser'&&e.kind==='reader');assert.ok(search&&reader);
  const model=await api('endpoints',{name:name+' model',kind:'model',provider:'openai_compatible',adapter:'chat_model',base_url:'http://host.docker.internal:18780/v1',timeout_ms:8000,max_concurrency:16,rpm:10000,options:{model:'fixture',tokenizer:'cl100k_base',max_input_tokens:8192,max_output_tokens:2048}},'POST',201);
  const project=(await api('projects',{name,search_pools:[[search.id]],reader_pools:[[reader.id]],model_endpoint_id:model.id,rewrite_count:0},'POST',201)).project;
  prefix='projects/'+project.id+'/site-';category=await api(prefix+'categories',{name:'UI controls',description:'Temporary UI workflow acceptance'},'POST',201);
  const definition={name:'UI control page',url:'http://host.docker.internal:18780/site/weather?flow=ui',category_id:category.id,country:'CN',fields,protected:false,account_id:null,enabled:true,allowed_origins:[],login_origins:[]};
  page=await api(prefix+'pages',definition,'POST',201);assert.equal(page.enabled,false);
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
  await context.addInitScript(()=>{localStorage.setItem('oas-language','zh');localStorage.setItem('oas-theme','light');});
  const ui=await context.newPage();ui.setDefaultTimeout(10000);
  async function selectProject(){await ui.getByRole('tab',{name:'项目专属',exact:true}).click();await ui.getByRole('button',{name:/所属项目/}).click();await ui.getByRole('option',{name:project.name,exact:true}).click();}
  await ui.goto(base+'/site-categories');await ui.getByRole('tab',{name:'项目专属',exact:true}).click();
  await ui.getByRole('button',{name:/所属项目/}).click();await ui.getByRole('option',{name:project.name,exact:true}).click();
  const toggle=ui.getByRole('switch',{name:'启用网页 UI control page',exact:true});await toggle.waitFor();assert.equal(await toggle.isEnabled(),false);assert.equal(await toggle.isChecked(),false);
  await ui.getByText('待试查',{exact:true}).waitFor();assert.equal(await ui.getByRole('button',{name:'试查',exact:true}).isEnabled(),true);
  await ui.getByRole('button',{name:'试查',exact:true}).click();
  const trialDialog=ui.getByRole('dialog',{name:'网页试查 · UI control page',exact:true});
  await trialDialog.getByRole('textbox',{name:'样例问题',exact:true}).fill('Beijing weather');
  await trialDialog.getByRole('button',{name:'运行真实试查',exact:true}).click();
  await trialDialog.getByText('已学习并通过独立重放验证',{exact:false}).waitFor({timeout:30000});
  await trialDialog.getByRole('button',{name:'关闭',exact:true}).last().click();
  page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,true);
  assert.equal(await toggle.isChecked(),true);assert.equal(await toggle.isEnabled(),true);
  await press(toggle);await ui.getByText('已停用',{exact:true}).waitFor();page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,false);
  await ui.getByRole('button',{name:'编辑网页 UI control page',exact:true}).click();const dialog=ui.getByRole('dialog',{name:'编辑网页',exact:true});
  assert.equal(await dialog.getByRole('checkbox',{name:'启用',exact:true}).count(),0);
  const signIn=dialog.getByRole('switch',{name:'需要登录',exact:true});assert.equal(await dialog.locator('.site-form > *').last().getByRole('switch',{name:'需要登录',exact:true}).count(),1);
  await dialog.getByRole('textbox',{name:/^URL/}).fill('https://example.com/ui-switch-acceptance');
  await press(dialog.getByRole('switch',{name:'必填',exact:true}).first());await press(signIn);await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'});
  page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,false);assert.equal(page.flow.state,'unverified');assert.equal(page.protected,true);assert.equal(page.fields[0].required,false);assert.equal(await toggle.isEnabled(),false);
  page=await api(prefix+'pages/'+page.id,{...definition,enabled:false,expected_version:page.version},'PUT');await learn();page=await api(prefix+'pages/'+page.id);await ui.reload();await selectProject();await toggle.waitFor();assert.equal(await toggle.isChecked(),true);
  const concurrent=await api(prefix+'pages/'+page.id,{...definition,expected_version:page.version},'PUT');
  await press(toggle);await ui.getByRole('alert').filter({hasText:/版本/}).waitFor();assert.equal(await toggle.isChecked(),true,'a stale edit cannot overwrite a current verified workflow');
  for(let n=0;n<100&&!await toggle.isEnabled();n++)await pause(20);
  await press(toggle);await ui.getByText('已停用',{exact:true}).waitFor();page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,false);assert.ok(page.version>concurrent.version);
 }finally{
  await browser?.close();
  try{if(page){const latest=await api(prefix+'pages/'+page.id);await api(prefix+'pages/'+page.id+'?expected_version='+latest.version,undefined,'DELETE');}if(category){const latest=await api(prefix+'categories/'+category.id);await api(prefix+'categories/'+category.id+'?expected_version='+latest.version,undefined,'DELETE');}}
  finally{if(cookie)await api('session',undefined,'DELETE');server.closeAllConnections();server.close();}
 }
});
