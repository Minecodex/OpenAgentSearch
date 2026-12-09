import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {setup,close,admin,project,cookie,base,upstream,sleep} from './context.mjs';
import {fields,install,trial,root,pageInput,acceptance} from './site-node-support.mjs';
const {chromium}=createRequire(new URL('../../web/package.json',import.meta.url))('playwright-core');
const press=toggle=>toggle.locator('xpath=ancestor-or-self::*[@data-slot="switch-content"]').click();
before(setup);after(close);
test('the real management UI gates activation on a saved script trial, preserves conflicts and invalidates changed execution definitions',async()=>{
 const made=await project({name:'UI node activation '+crypto.randomUUID().slice(0,8)}),prefix=root(made.project.id),category=await admin(prefix+'categories',{name:'Weather UI'},'POST',201);
 let page=await admin(prefix+'pages',{name:'UI control page',url:upstream+'/site/weather',category_id:category.id,fields,country:'CN',protected:false,enabled:true},'POST',201);assert.equal(page.enabled,false);
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);const ui=await context.newPage();ui.setDefaultTimeout(15000);
  async function show(){await ui.goto(base+'/site-categories');await ui.getByRole('tab',{name:'项目专属',exact:true}).click();await ui.getByRole('button',{name:/所属项目/}).click();await ui.getByRole('option',{name:made.project.name,exact:true}).click();}
  await show();const toggle=ui.getByRole('switch',{name:'启用网页 UI control page',exact:true});await toggle.waitFor();assert.equal(await toggle.isEnabled(),false);assert.equal(await toggle.isChecked(),false);
  await install(made.project.id,page);const done=await trial(made.project.id,page);assert.equal(done.state,'complete',JSON.stringify(done.error));page=await acceptance(made.project.id,page);assert.equal(page.node.can_enable,true);assert.equal(page.enabled,false);
  await show();assert.equal(await toggle.isEnabled(),true);await press(toggle);for(let n=0;n<100&&!await toggle.isChecked();n++)await sleep(30);assert.equal(await toggle.isChecked(),true);
  page=await admin(prefix+'pages/'+page.id);const concurrent=await admin(prefix+'pages/'+page.id,pageInput(page,{enabled:true}),'PUT');await press(toggle);await ui.getByRole('alert').filter({hasText:/版本/}).waitFor();assert.equal((await admin(prefix+'pages/'+page.id)).enabled,true);
  for(let n=0;n<100&&!await toggle.isEnabled();n++)await sleep(30);await press(toggle);for(let n=0;n<100&&await toggle.isChecked();n++)await sleep(30);assert.equal(await toggle.isChecked(),false);page=await admin(prefix+'pages/'+page.id);assert.ok(page.version>concurrent.version);
  await ui.getByRole('button',{name:'编辑网页 UI control page',exact:true}).click();const dialog=ui.getByRole('dialog',{name:'编辑网页',exact:true});await dialog.getByRole('textbox',{name:/^URL/}).fill(upstream+'/site/weather?changed=1');await dialog.getByRole('button',{name:'保存',exact:true}).click();await dialog.waitFor({state:'hidden'});
  page=await admin(prefix+'pages/'+page.id);assert.equal(page.enabled,false);assert.equal(page.node.can_enable,false);for(let n=0;n<100&&await toggle.isEnabled();n++)await sleep(30);assert.equal(await toggle.isEnabled(),false);
 }finally{await browser.close();}
});
