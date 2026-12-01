import {test} from 'node:test';
import {assert} from './proof.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';

const require=createRequire(new URL('../../web/package.json',import.meta.url));
const {chromium}=require('playwright-core');
const base=process.env.OAS_TEST_API||'http://127.0.0.1:18080';
const press=toggle=>toggle.locator('xpath=ancestor-or-self::*[@data-slot="switch-content"]').click();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('the management UI persists webpage activation, bottom sign-in and required switches through the real versioned API',async()=>{
 let cookie='',csrf='',browser,project,category,page;
 async function api(path,body,method=body?'POST':'GET',expected=200){
  const response=await fetch(base+'/admin/v1/'+path,{
   method,headers:{Cookie:cookie,Origin:base,'X-CSRF-Token':csrf,'Content-Type':'application/json'},
   ...(body?{body:JSON.stringify(body)}:{}),
  });
  const value=await response.json();assert.equal(response.status,expected,JSON.stringify(value.error));return value.data;
 }
 const name='UI switch acceptance '+crypto.randomUUID().slice(0,8);
 const fields=[{key:'city',label:'城市',type:'text',required:true,choices:[]}];
 let prefix;
 try{
  const response=await fetch(base+'/admin/v1/session',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},
   body:JSON.stringify({username:'admin',password:process.env.OAS_TEST_PASSWORD||'admin123'})});
  assert.equal(response.status,200);cookie=response.headers.get('set-cookie').split(';')[0];csrf=(await response.json()).data.csrf_token;
  const endpoints=(await api('endpoints?limit=100')).items;
  const search=endpoints.find(item=>item.provider==='browser'&&item.kind==='search');
  const reader=endpoints.find(item=>item.provider==='browser'&&item.kind==='reader');
  assert.ok(search&&reader);
  if(process.env.OAS_TEST_PROJECT_ID){
   project=(await api('projects?limit=100')).items.find(value=>value.id===process.env.OAS_TEST_PROJECT_ID);
   assert.ok(project,'the supplied management test project must exist');
  }else{
   assert.match(process.env.OAS_TEST_DB||'',/^oas-local-[a-f0-9]{8}-db$/,'new test projects require an owned disposable database');
   project=(await api('projects',{name,search_pools:[[search.id]],reader_pools:[[reader.id]],rewrite_count:0},'POST',201)).project;
  }
  prefix='projects/'+project.id+'/site-';
  category=await api(prefix+'categories',{name:'UI controls',description:'Temporary management UI acceptance'},'POST',201);
  const definition={name:'UI control page',url:'https://example.com/ui-switch-acceptance',category_id:category.id,country:'CN',fields,protected:false,account_id:null,enabled:true,allowed_origins:[],login_origins:[]};
  page=await api(prefix+'pages',definition,'POST',201);
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||
   ['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
  await context.addInitScript(()=>{localStorage.setItem('oas-language','zh');localStorage.setItem('oas-theme','light');});
  const ui=await context.newPage();ui.setDefaultTimeout(10000);
  await ui.goto(base+'/site-categories');await ui.getByRole('tab',{name:'项目专属',exact:true}).click();
  await ui.getByRole('button',{name:/所属项目/}).click();await ui.getByRole('option',{name:project.name,exact:true}).click();
  const toggle=ui.getByRole('switch',{name:'启用网页 UI control page',exact:true});await toggle.waitFor();
  assert.equal(await toggle.isChecked(),true);
  await press(toggle);await ui.getByText('已停用',{exact:true}).waitFor();
  page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,false);assert.equal(page.version,2);
  assert.equal(page.fields[0].required,true);

  await ui.getByRole('button',{name:'编辑网页 UI control page',exact:true}).click();
  const dialog=ui.getByRole('dialog',{name:'编辑网页',exact:true});
  assert.equal(await dialog.getByRole('checkbox',{name:'启用',exact:true}).count(),0);
  const login=dialog.getByRole('switch',{name:'需要登录',exact:true});
  assert.equal(await dialog.locator('.site-form > *').last().getByRole('switch',{name:'需要登录',exact:true}).count(),1);
  await press(dialog.getByRole('switch',{name:'必填',exact:true}));await press(login);
  await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'});
  page=await api(prefix+'pages/'+page.id);
  assert.equal(page.enabled,false,'editing keeps the activation state maintained in the list');
  assert.equal(page.protected,true);assert.equal(page.fields[0].required,false);assert.equal(page.account_id,null);
  await press(toggle);await ui.getByText('已启用',{exact:true}).waitFor();
  for(let n=0;n<100&&!await toggle.isEnabled();n++)await pause(20);
  assert.equal(await toggle.isEnabled(),true);
  page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,true);

  page=await api(prefix+'pages/'+page.id,{...definition,fields:[{...fields[0],required:false}],protected:true,country:'US',expected_version:page.version},'PUT');
  await press(toggle);await ui.getByRole('alert').filter({hasText:/版本/}).waitFor();
  assert.equal(await toggle.isChecked(),true,'a stale edit cannot overwrite the current activation');
  for(let n=0;n<100&&!await toggle.isEnabled();n++)await pause(20);
  await press(toggle);await ui.getByText('已停用',{exact:true}).waitFor();
  page=await api(prefix+'pages/'+page.id);assert.equal(page.enabled,false);assert.equal(page.country,'US');
  assert.equal(page.protected,true);assert.equal(page.fields[0].required,false);
 }finally{
  await browser?.close();
  try{
   if(page){const latest=await api(prefix+'pages/'+page.id);await api(prefix+'pages/'+page.id+'?expected_version='+latest.version,undefined,'DELETE');}
   if(category){const latest=await api(prefix+'categories/'+category.id);await api(prefix+'categories/'+category.id+'?expected_version='+latest.version,undefined,'DELETE');}
  }finally{
   if(cookie)await api('session',undefined,'DELETE');
  }
 }
});
