import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {setup,close,admin,endpoint,server,sleep,editable,base,cookie} from './context.mjs';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
const require=createRequire(new URL('../../web/package.json',import.meta.url)),{chromium}=require('playwright-core');

let previous;
const models=[];
const settings=()=>admin('site-settings');
async function select(id){const current=await settings();return admin('site-settings',{expected_version:current.version,model_endpoint_id:id},'PUT');}
async function model(mode='',extra={}){const made=await endpoint('model',mode,extra);models.push(made);return made;}
const probe=model=>admin('endpoints/'+model.id+'/test',{});
before(async()=>{await setup();previous=await settings();await select(null);});
after(async()=>{
 if(previous)await select(previous.model_endpoint_id);
 for(const value of models){const current=await admin('endpoints/'+value.id);await admin('endpoints/'+value.id+'?expected_version='+current.version,undefined,'DELETE');}
 close();
});

test('a failed model test leaves the default unset; the first passing saved model selects itself',async()=>{
 const broken=await model('bad-model');
 assert.equal((await probe(broken)).status,'error');
 assert.equal((await settings()).model_endpoint_id,null);
 const initial=await settings(),first=await model();
 assert.equal((await probe(first)).status,'success');
 assert.deepEqual(await settings(),{version:initial.version+1,model_endpoint_id:first.id});
 const second=await model();assert.equal((await probe(second)).status,'success');
 assert.equal((await settings()).model_endpoint_id,first.id);
 await select(second.id);await probe(first);
 assert.equal((await settings()).model_endpoint_id,second.id,'retesting does not overwrite an explicit choice');
});

test('concurrent passing tests initialize only one default',async()=>{
 const initial=await select(null),a=await model(),b=await model();
 const results=await Promise.all([probe(a),probe(b)]);
 assert.ok(results.every(r=>r.status==='success'));
 const chosen=await settings();assert.ok([a.id,b.id].includes(chosen.model_endpoint_id));
 assert.equal(chosen.version,initial.version+1);
});

test('a successful in-flight test cannot select an edited or archived model',async()=>{
 for(const action of ['edit','archive']){
  await select(null);const value=await model('slow-model');server.requests.length=0;
  const pending=probe(value);
  for(let n=0;n<100&&!server.requests.some(r=>r.mode==='slow-model');n++)await sleep(20);
  assert.ok(server.requests.some(r=>r.mode==='slow-model'),'the provider must have received the frozen test');
  if(action==='edit')await admin('endpoints/'+value.id,{...editable(value),name:'Changed during test'},'PUT');
  else await admin('endpoints/'+value.id+'?expected_version='+value.version,undefined,'DELETE');
  assert.equal((await pending).status,'success');assert.equal((await settings()).model_endpoint_id,null);
  if(action==='archive')models.splice(models.indexOf(value),1);
 }
});

test('the production model list refreshes its badge after a passing test and supports explicit selection',async()=>{
 await select(null);const group='Site model UI '+crypto.randomUUID().slice(0,8),a=await model('',{name:group+' A'}),b=await model('',{name:group+' B'});
 const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
 try{
  const context=await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addCookies([{name:'oas_admin_session',value:cookie.split('=')[1],url:base,httpOnly:true,sameSite:'Strict'}]);
  const page=await context.newPage();await page.goto(base+'/endpoints');
  await page.getByRole('button',{name:'模型',exact:true}).click();
  await page.getByRole('searchbox',{name:'按名称查找'}).fill(group);
  const first=page.getByRole('row').filter({hasText:a.name}),second=page.getByRole('row').filter({hasText:b.name});
  await first.getByRole('button',{name:'测试',exact:true}).click();
  await first.getByText('站点分析模型',{exact:true}).waitFor();
  assert.equal((await settings()).model_endpoint_id,a.id);
  await second.getByRole('button',{name:'设为站点分析模型',exact:true}).click();
  await second.getByText('站点分析模型',{exact:true}).waitFor();
  assert.equal((await settings()).model_endpoint_id,b.id);
  assert.equal(await first.getByText('站点分析模型',{exact:true}).count(),0);
  await second.getByRole('button',{name:'取消站点分析模型',exact:true}).click();
  await second.getByRole('button',{name:'设为站点分析模型',exact:true}).waitFor();
  assert.equal((await settings()).model_endpoint_id,null);
 }finally{await browser.close();}
});
