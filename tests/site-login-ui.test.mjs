// Render the actual management app and its login dialog against controlled API
// replies. No external credentials, websites or authentication are used here.
import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer as createPortServer} from 'node:net';
import {crc32,deflateSync} from 'node:zlib';
const require=createRequire(new URL('../web/package.json',import.meta.url));
const {chromium}=require('playwright-core');
const {createServer}=await import(pathToFileURL(require.resolve('vite')));
let server,browser,base,temp;
function png(){
 const width=800,height=600,header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const data=Buffer.alloc((width*3+1)*height,240);for(let y=0;y<height;y++)data[y*(width*3+1)]=0;
 const chunk=(kind,body)=>{const tag=Buffer.from(kind),size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(body.length);sum.writeUInt32BE(crc32(Buffer.concat([tag,body])));return Buffer.concat([size,tag,body,sum]);};
 return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(data)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const frameImage=png();
before(async()=>{
 temp=await mkdtemp(join(tmpdir(),'oas-login-ui-'));
 if(process.env.OAS_UI_TEST_BASE)base=process.env.OAS_UI_TEST_BASE.replace(/\/$/,'')+'/';
 else{
  // Vite treats port=0 as its default port. Reserve a real ephemeral port so
  // consecutive browser suites never share the development server address.
  const reservation=createPortServer();
  await new Promise((resolve,reject)=>{reservation.once('error',reject);reservation.listen(0,'127.0.0.1',resolve);});
  const port=reservation.address().port;await new Promise(resolve=>reservation.close(resolve));
  server=await createServer({root:resolve('web'),configFile:resolve('web/vite.config.ts'),cacheDir:resolve('web/node_modules/.vite-login-ui'),server:{host:'127.0.0.1',port,strictPort:true}});await server.listen();base=server.resolvedUrls.local[0];
 }
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
});
after(async()=>{await browser?.close();await server?.close();if(temp&&(resolve(temp).startsWith(resolve(tmpdir())+'\\oas-login-ui-')||resolve(temp).startsWith(resolve(tmpdir())+'/oas-login-ui-')))await rm(temp,{recursive:true,force:true});});
async function open(t,language='zh',auto=false,options={}){
 const context=await browser.newContext({viewport:{width:options.width||1440,height:1000},reducedMotion:'reduce'});t.after(()=>context.close());
 await context.addInitScript(({language,theme})=>{localStorage.setItem('oas-language',language);localStorage.setItem('oas-theme',theme);},{language,theme:options.theme||'light'});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 page.on('pageerror',error=>process.stderr.write('Management fixture page error: '+error.message+'\n'));
 page.on('requestfailed',request=>{if(request.resourceType()==='script')process.stderr.write('Management fixture script failed: '+request.url()+' '+request.failure()?.errorText+'\n');});
 const state={task:'waiting_user',offline:false,controls:[],starts:0,frameVersion:1,auto,approvals:[],codes:[],decisions:[],requests:[],settings:{version:1,model_endpoint_id:null},assist:{state:auto?'continue':'waiting_user',mode:auto?'auto':'manual',reason:auto?undefined:'unknown',steps:0}};
 if(options.manual)state.assist={state:'waiting_user',mode:'manual',reason:'manual',steps:1};
 if(options.manualTerms)state.assist={state:'waiting_user',mode:'auto',reason:'agreement',steps:1,challenge:{kind:'agreement',document_id:'document-1',title:'Unrecognized fixture terms'}};
 const account={id:'account',version:1,project_id:null,scope:'public',name:'Test account',username:'fixture-user',expected_identity:'fixture-user',enabled:true,has_secret:true,credential_version:1,pages:[]};
 const site={id:'site',version:1,project_id:null,scope:'public',category_id:'category',name:'Test sign-in',url:'https://sign-in.example/member',country:'',fields:options.fields||[{key:"city",label:"City",type:"text",required:true,choices:[]},{key:"date",label:"Date",type:"date",required:false,choices:[]}],protected:true,account_id:account.id,enabled:true,allowed_origins:[],login_origins:[],login_state:'unauthenticated',node:{state:'trial_passed',can_enable:true,can_trial:true,version:1},flow:{state:'ready',version:1,task_id:null,error:null,verified_at:null,attempts:1}};
 const publicAccount={...account,id:'public-account',name:'Public account'},privateAccount={...account,id:'project-account',project_id:'project',scope:'project',name:'Project account'};
 const scopedCatalog=owner=>{const name=owner?'项目天气':'公共天气',prefix=owner?'project':'public',a=owner?privateAccount:publicAccount,owned={project_id:owner?'project':null,scope:owner?'project':'public'};return {categories:[{id:prefix+'-category',version:1,name,description:'Weather',...owned}],pages:[{...site,...owned,id:prefix+'-site',category_id:prefix+'-category',name:name+'站点',account_id:a.id}],accounts:[a],available_accounts:owner?[publicAccount,privateAccount]:[publicAccount]};};
 state.catalogs={public:scopedCatalog(false),project:scopedCatalog(true)};
 const task=()=>({id:'login-'+state.starts,project_id:null,scope:'public',kind:'login',state:state.task,input:{page_id:site.id},expires_at:new Date(Date.now()+60000).toISOString(),result:{account,handle:{},assist_available:state.auto},error:null});
 await page.route('**/admin/v1/**',async route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname,method=request.method();
  if(path.includes('/site-'))state.requests.push({path,method,body:request.postData()?request.postDataJSON():undefined});
  if(state.offline&&path.includes('site-tasks/'))return route.abort('failed');
  let value,status=200;
  if(state.frameClosed&&(path.endsWith('/frame')||path.endsWith('/observe'))){state.frameFailures=(state.frameFailures||0)+1;return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({status:'error',data:null,error:{code:'SITE_BROWSER_CLOSED',message:'The completed worker view is closed'},request_id:'fixture',warnings:[]})});}
  if(path==='/admin/v1/session')value={username:'admin',csrf_token:'fixture-only'};
  else if(path==='/admin/v1/projects')value={items:options.noProjects?[]:[{id:'project',name:'Login fixture',version:1}],next_cursor:null};
  else if(path==='/admin/v1/endpoints'&&options.scopes)value={items:[{id:'fixture-model',name:'Shared model',version:1,kind:'model',availability:'available',managed_by:'administrator',options:{},max_concurrency:1,rpm:60,timeout_ms:1000}],next_cursor:null};
  else if(['/admin/v1/endpoints','/admin/v1/proxies','/admin/v1/proxy-pools'].includes(path))value={items:[],next_cursor:null};
  else if(path.endsWith('/site-settings')){if(method==='PUT'){const input=request.postDataJSON();if(state.settingConflict){state.settingConflict=false;state.settings.version++;return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({status:'error',data:null,error:{code:'VERSION_CONFLICT',message:'配置已变化，请重试。'},request_id:'fixture',warnings:[]})});}assert.equal(input.expected_version,state.settings.version);state.settings={version:state.settings.version+1,model_endpoint_id:input.model_endpoint_id};}value=state.settings;}
  else if(path.endsWith('/site-catalog'))value=options.scopes?state.catalogs[path.includes('/projects/')?'project':'public']:{categories:[{id:'category',version:1,project_id:null,scope:'public',name:'Sign-in fixture',description:'Controlled login'}],pages:[site],accounts:[account],available_accounts:[account]};
  else if(path.endsWith('/site-categories')&&method==='POST'){const scope=path.includes('/projects/')?'project':'public';value={id:scope+'-added',version:1,project_id:scope==='project'?'project':null,scope,...request.postDataJSON()};state.catalogs[scope].categories.push(value);status=201;}
  else if(path.includes('/site-pages/')&&method==='PUT'){
   const scope=path.includes('/projects/')?'project':'public',input=request.postDataJSON();
   if(state.pageGate)await state.pageGate;
   if(state.pageConflict){
    state.pageConflict=false;state.catalogs[scope].pages[0]={...state.catalogs[scope].pages[0],country:'US',version:2};
    return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({status:'error',data:null,error:{code:'VERSION_CONFLICT',message:'配置已变化，请重试。'},request_id:'fixture',warnings:[]})});
   }
   assert.equal(input.expected_version,state.catalogs[scope].pages[0].version);
   value={...state.catalogs[scope].pages[0],...input,version:input.expected_version+1,login_state:input.protected?'unauthenticated':'public'};
   state.catalogs[scope].pages=[value];
  }
  else if(path.endsWith('/site-analysis')){value={id:'analysis-layout',kind:'analysis',state:'complete',input:request.postDataJSON(),result:{page:{...site,name:'Analyzed weather',protected:false,country:'CN',fields:[]},category:{name:'Weather',description:'Weather questions'},evidence:{title:'Public weather'}}};state.analysis=value;status=202;}
  else if(path.includes('/site-tasks/analysis-layout'))value=state.analysis;
  else if(path.endsWith('/node')&&method==='GET')value={page:options.scopes?state.catalogs[path.includes('/projects/')?'project':'public'].pages[0]:site,node:{samples:[]}};
  else if(path.includes('/site-pages/')&&method==='GET')value=options.scopes?state.catalogs[path.includes('/projects/')?'project':'public'].pages[0]:site;
  else if(path.endsWith('/node-test')){state.trialCount=(state.trialCount||0)+1;state.trial={id:'trial-layout-'+state.trialCount,kind:'trial',state:'running',input:request.postDataJSON(),result:null};value=state.trial;status=202;}
  else if(path.includes('/site-tasks/trial-layout')){if(method==='DELETE'){if(state.failTrialCancel){state.failTrialCancel=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({status:'error',data:null,error:{code:'UPSTREAM_UNAVAILABLE',message:'取消失败，请重试。'},request_id:'fixture',warnings:[]})});}state.trial.state='cancelled';}value=state.trial;}
  else if(path.endsWith('/site-login')){state.starts++;state.task='waiting_user';if(state.startGate)await state.startGate;value=task();status=202;}
  else if(path.endsWith('/frame'))value={document_id:'document-'+state.frameVersion,frame:frameImage,viewport:{width:800,height:600}};
  else if(path.endsWith('/observe'))value={document_id:'document-'+state.frameVersion,url:'https://sign-in.example/login?token=never-display-this-token',auth_wall:true,controls:[]};
  else if(path.endsWith('/control')){state.controls.push(request.postDataJSON());value={accepted:true};}
  else if(path.endsWith('/assist/approve')){state.approvals.push(request.postDataJSON());state.assist={state:'waiting_user',mode:'auto',reason:'sms',steps:2,challenge:{kind:'sms',document_id:'document-1',ref:'otp',destination_masked:'***1234'}};value=state.assist;}
  else if(path.endsWith('/assist/code')){state.codes.push(request.postDataJSON());state.assist={state:'complete',mode:'auto',steps:3};state.task='complete';value=state.assist;}
  else if(path.endsWith('/assist/pause')){state.pauseStarted=true;if(state.pauseGate)await state.pauseGate;state.assist={state:'waiting_user',mode:'manual',reason:'manual',steps:1};value=state.assist;}
  else if(path.endsWith('/finish')){
   state.finishStarted=true;if(state.finishClosesView)state.frameClosed=true;if(state.finishTaskBeforeAck)state.task='complete';
   if(state.finishGate)await state.finishGate;state.task='complete';
   if(state.failFinishAck)return route.abort('failed');value={};
  }
  else if(path.endsWith('/assist')){if(method==='POST'){
   state.decisions.push(request.postDataJSON());
   if(state.assistGate){
    if(state.completeBeforeReply)state.task='complete';
    if(state.closeBeforeReply)state.frameClosed=true;
    await state.assistGate;
    if(state.continueAfterReply){state.assistGate=null;state.assist={state:'continue',mode:'auto',steps:4};}
    else {state.task='complete';state.assist={state:'complete',mode:'auto',steps:4};}
   }else if(state.assist.state==='continue')state.assist={state:'waiting_user',mode:'auto',reason:'sms',steps:4,sms_sent:1,challenge:{kind:'sms',document_id:'document-1',ref:'otp',destination_masked:'***1234'}};
  }value=state.assist;}
  else if(path.includes('/site-tasks/')){if(state.metaGate&&method==='GET')await state.metaGate;value=task();}
  else {status=404;value=null;}
  await route.fulfill({status,contentType:'application/json',body:JSON.stringify({request_id:'fixture',status:status<400?'success':'error',data:value,warnings:[],error:status<400?null:{code:'NOT_FOUND',message:'Unknown fixture route'}})});
 });
 await page.goto(base+'site-categories');
 if(options.catalogOnly)return {page,state};
 await page.getByRole('button',{name:language==='en'?'Sign in':'登录',exact:true}).click();
 await page.getByRole('img',{name:/当前站点画面|Current webpage/}).waitFor();
 return {page,state};
}

async function separated(before,after,minimum=16){
 const bounds=locator=>locator.evaluate(element=>{const rect=(element.closest('.field')||element).getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,left:rect.left,right:rect.right};});
 const [a,b]=await Promise.all([bounds(before),bounds(after)]);assert.ok(b.top-a.bottom>=minimum-1,`expected at least ${minimum}px vertical space, got ${b.top-a.bottom}px`);
}

test('site analysis separates the URL, account selector and sign-in action',async t=>{
 const {page}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.getByRole('button',{name:'网页分析',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'网页分析',exact:true});
 await separated(dialog.getByRole('textbox',{name:'网页地址*',exact:true}),dialog.getByRole('button',{name:/使用已登录的网站账号/}));
 await separated(dialog.getByRole('button',{name:/使用已登录的网站账号/}),dialog.getByRole('button',{name:'先登录此网页',exact:true}));
});

test('site lists use visible text actions and the shared spacing between buttons',async t=>{
 const {page}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 const row=page.getByRole('row').filter({hasText:'公共天气站点'});await row.waitFor();
 for(const button of await row.getByRole('button').all()){if((await button.getAttribute('aria-label'))?.startsWith('执行脚本操作说明'))continue;assert.ok((await button.innerText()).trim(),'every row action has visible text');}
 const edit=row.getByRole('button',{name:'编辑网页 公共天气站点',exact:true});assert.equal((await edit.innerText()).trim(),'编辑');
 await page.getByRole('link',{name:'网站账号',exact:true}).click();
 const account=page.getByRole('row').filter({hasText:'Public account'});await account.waitFor();
 const remove=account.getByRole('button',{name:'删除账号 Public account',exact:true});assert.equal((await remove.innerText()).trim(),'删除');
 const [a,b]=await Promise.all([account.getByRole('button',{name:'编辑',exact:true}).boundingBox(),remove.boundingBox()]);
 assert.ok(b.x-a.x-a.width>=8||b.y-a.y-a.height>=8,'account actions have a gap even when they wrap');
});

for(const [language,theme,width] of [['zh','light',1440],['zh','dark',390],['en','light',390],['en','dark',1440]]){
 test(`site dialogs keep form spacing and readable trial states in ${language}/${theme}/${width}`,async t=>{
  const {page,state}=await open(t,language,false,{scopes:true,catalogOnly:true,theme,width});
  const zh=language==='zh',text=(cn,en)=>zh?cn:en;
  await page.getByRole('button',{name:text('编辑分类','Edit category'),exact:true}).click();
  let dialog=page.getByRole('dialog',{name:text('编辑分类','Edit category'),exact:true});
  await separated(dialog.getByRole('textbox',{name:text('分类名称*','Category name*'),exact:true}),dialog.getByRole('textbox',{name:text('适用问题','When to use'),exact:true}));
  await dialog.getByRole('button',{name:text('关闭','Close'),exact:true}).last().click();
  await page.getByRole('button',{name:new RegExp(text('编辑网页','Edit webpage')+' ')}).click();
  dialog=page.getByRole('dialog',{name:text('编辑网页','Edit webpage'),exact:true});
  await separated(dialog.getByRole('textbox',{name:text('网页标题*','Page title*'),exact:true}),dialog.getByRole('textbox',{name:'URL*',exact:true}));
  await dialog.getByRole('button',{name:text('关闭','Close'),exact:true}).last().click();
  await page.getByRole('button',{name:text('网页分析','Analyze webpage'),exact:true}).click();
  dialog=page.getByRole('dialog',{name:text('网页分析','Analyze webpage'),exact:true});
  await dialog.getByRole('textbox',{name:text('网页地址*','Webpage URL*'),exact:true}).fill('https://weather.example/');
  await dialog.getByRole('button',{name:text('分析','Analyze'),exact:true}).click();
  dialog=page.getByRole('dialog',{name:text('审阅分析结果','Review analysis'),exact:true});await dialog.waitFor();
  await separated(dialog.getByRole('textbox',{name:text('网页标题*','Page title*'),exact:true}),dialog.getByRole('textbox',{name:text('建议分类','Suggested category'),exact:true}));
  await dialog.getByRole('button',{name:text('选择归属分类','Choose category'),exact:true}).click();
  dialog=page.getByRole('dialog',{name:text('确认归入分类','Confirm category'),exact:true});
  await separated(dialog.getByRole('button',{name:new RegExp(text('归入分类','Destination category'))}),dialog.getByRole('textbox',{name:text('分类名称','Category name'),exact:true}));
  await dialog.getByRole('button',{name:text('关闭','Close'),exact:true}).last().click();await page.getByRole('button',{name:text('放弃修改','Discard'),exact:true}).click();
  await page.getByRole('button',{name:text('试用','Trial'),exact:true}).click();
  dialog=page.getByRole('dialog',{name:new RegExp(text('网页试用','Webpage trial'))});
  const question=dialog.getByRole('textbox',{name:/^(你的问题|Your question)/});
  assert.equal(await dialog.locator('textarea').count(),1);assert.equal(await dialog.getByLabel('Date',{exact:true}).count(),0);
  const run=dialog.locator('footer').getByRole('button',{name:text('开始试用','Run trial'),exact:true});
  assert.equal(await run.isEnabled(),false);await question.fill('Weather in Guangzhou on 2026-12-11');await run.click();
  await dialog.locator('footer').getByRole('button',{name:text('取消','Cancel'),exact:true}).waitFor();assert.equal(await question.isEnabled(),false);
  const receipt={body:'Verified forecast content',empty:false,submission:{kind:'form',submitted_fields:[{name:'city',label:'City',value:'Guangzhou'}]}};
  state.trial.state='complete';state.trial.result={verified:true,partial:false,queries:[{verified:true,parameters:{city:'Guangzhou'},constraints:{},actions:[],result:receipt}],parameters:{city:'Guangzhou'},constraints:{},actions:[],result:receipt};
  try{await dialog.getByRole('heading',{name:text('试查结果','Trial result'),exact:true}).waitFor();}catch(error){await (await import('node:fs/promises')).writeFile('artifacts/query-node-refactor/ui-debug.json',JSON.stringify({text:await dialog.innerText(),trial:state.trial,requests:state.requests},null,2));throw error;}
  assert.equal(await dialog.getByText('Verified forecast content',{exact:true}).count(),1,'the material is shown once');
  await dialog.getByRole('link',{name:text('查看请求记录','View request record'),exact:true}).waitFor();
  await dialog.getByRole('button',{name:text('关闭','Close'),exact:true}).last().click();
  await page.goto(base+'site-accounts');await page.getByRole('button',{name:text('新建账号','New account'),exact:true}).click();
  dialog=page.getByRole('dialog',{name:text('网站账号','Website account'),exact:true});
  await separated(dialog.getByRole('textbox',{name:text('账号别名*','Account name*'),exact:true}),dialog.getByRole('textbox',{name:text('用户名、邮箱或手机号','Username, email or phone'),exact:true}));
  await separated(dialog.getByLabel(text('密码','Password'),{exact:true}),dialog.getByRole('textbox',{name:text('站点显示的账号标识','Identity displayed by the site'),exact:true}));
  const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width,'no horizontal page overflow');
 });
}

test('manual sign-in fields and send action have the same form spacing',async t=>{
 const {page}=await open(t);
 const dialog=page.getByRole('dialog',{name:'网页登录',exact:true});
 await separated(dialog.getByLabel('输入到已点击的网页字段',{exact:true}),dialog.getByRole('button',{name:'发送输入',exact:true}));
 await separated(dialog.getByRole('button',{name:'发送输入',exact:true}),dialog.getByRole('textbox',{name:'站点显示的账号标识',exact:true}));
});

test('trial cancellation reports a failed cancellation and can retry without losing the inputs',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.getByRole('button',{name:'试用',exact:true}).click();const dialog=page.getByRole('dialog',{name:/网页试用/});
 await dialog.getByRole('textbox',{name:/^(你的问题|Your question)/}).fill('Guangzhou weather');
 await dialog.getByRole('button',{name:'开始试用',exact:true}).click();
 const cancel=dialog.locator('footer').getByRole('button',{name:'取消',exact:true});await cancel.waitFor();state.failTrialCancel=true;
 await cancel.click();await dialog.getByRole('alert').filter({hasText:'取消失败'}).waitFor();assert.equal(state.trial.state,'running');
 await cancel.click();await dialog.getByText('试用已取消，可以修改问题后重新运行。',{exact:true}).waitFor();
 const field=dialog.getByRole('textbox',{name:/^(你的问题|Your question)/});assert.equal(await field.isEnabled(),true);
 assert.equal(await field.inputValue(),'Guangzhou weather');
});

test('trial groups preserve separate verification outcomes and distinguish zero results',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.getByRole('button',{name:'试用',exact:true}).click();const dialog=page.getByRole('dialog',{name:/网页试用/});
 await dialog.getByRole('textbox',{name:/^(你的问题|Your question)/}).fill('Weather for two dates');
 await dialog.getByRole('button',{name:'开始试用',exact:true}).click();await dialog.getByRole('button',{name:'取消',exact:true}).waitFor();
 state.trial.state='complete';state.trial.result={verified:false,partial:true,queries:[
  {verified:true,parameters:{date:'2026-12-02'},result:{empty:false,body:'Verified date result'}},
  {verified:false,parameters:{date:'2026-12-03'},error:{message:'结果日期不匹配'},result:{empty:false,body:'Stale unverified date result'}},
 ]};
 await dialog.getByRole('heading',{name:'试查结果',exact:true}).waitFor();
 assert.equal(await dialog.getByText('Verified date result',{exact:true}).count(),1);
 assert.equal(await dialog.getByText('Stale unverified date result',{exact:true}).count(),0);
 await dialog.getByRole('alert').filter({hasText:'结果日期不匹配'}).waitFor();assert.equal(await dialog.getByRole('button',{name:'保存已验证方法',exact:true}).count(),0);
  await dialog.getByRole('textbox',{name:/^(你的问题|Your question)/}).fill('Changed question awaiting submission');
  assert.equal(state.trial.input.query,'Weather for two dates');
 await dialog.getByRole('button',{name:'开始试用',exact:true}).click();await dialog.getByRole('button',{name:'取消',exact:true}).waitFor();
 state.trial.state='complete';state.trial.result={verified:true,partial:false,queries:[{verified:true,parameters:{},result:{empty:true,body:''}}]};
 await dialog.getByText('本次查询没有匹配结果。',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'保存已验证方法',exact:true}).count(),0);
});

test('an expired login stops showing an interactive stale frame and sends no further input',async t=>{
 const {page,state}=await open(t);state.task='expired';
 await page.getByText('登录窗口已过期',{exact:false}).waitFor();
 assert.equal(await page.getByRole('img',{name:/当前站点画面|Current webpage/}).count(),0,'the expired screenshot must no longer act as a live website');
 for(const name of ['代填绑定凭据','向下滚动','回车']){
  const button=page.getByRole('button',{name,exact:true});if(await button.count())assert.equal(await button.isEnabled(),false,name);
 }
 assert.deepEqual(state.controls,[]);
});

test('a disconnected login can always be closed without waiting for server cancellation',async t=>{
 const {page,state}=await open(t);state.offline=true;
 await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:'关闭',exact:true}).last().click();
 assert.equal(await page.getByRole('heading',{name:'网页登录',exact:true}).count(),0,'local dismiss must not depend on a successful DELETE');
});

test('the live sign-in view identifies the actual receiver without exposing token query strings',async t=>{
 const {page}=await open(t);
 const dialog=page.getByRole('dialog');
 await dialog.getByText('https://sign-in.example',{exact:true}).waitFor();
 assert.ok(!(await dialog.innerText()).includes('never-display-this-token'));
});

test('normal sign-in advances agreements and SMS requests automatically and sends the human code only through its private endpoint',async t=>{
 const {page,state}=await open(t,'zh',true);
 await page.getByText('Agent 自动勾选登录协议、填写账号密码、点击登录或获取验证码',{exact:false}).waitFor();
 const code=page.getByRole('textbox',{name:'短信验证码',exact:true});await code.waitFor();
 assert.equal(await page.getByRole('button',{name:'同意所示协议并继续登录',exact:true}).count(),0);
 assert.equal(state.approvals.length,0);assert.equal(state.assist.sms_sent,1);
 await code.fill('123456');
 await page.getByRole('button',{name:'提交验证码并继续',exact:true}).click();
 await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor({state:'hidden'});
 assert.equal(state.approvals.length,0,'ordinary login does not require a separate terms approval request');
 assert.equal(state.codes.length,1);assert.equal(state.codes[0].value,'123456');
 assert.ok(state.decisions.length>=1);
 assert.ok(state.decisions.every(input=>!JSON.stringify(input).includes('123456')),'the code is never an input to the model decision endpoint');
});

test('reconnect fetches a fresh document and an expired task can be restarted in place',async t=>{
 const {page,state}=await open(t);state.offline=true;
 await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('img',{name:/当前站点画面|Current webpage/}).count(),0);
 state.offline=false;state.frameVersion=2;
 await page.getByRole('button',{name:'重新连接',exact:true}).click();await page.getByRole('img',{name:/当前站点画面|Current webpage/}).waitFor();
 const image=page.getByRole('img',{name:/当前站点画面|Current webpage/});const box=await image.boundingBox();
 await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
 for(let n=0;n<100&&!state.controls.some(c=>c.phase==='up');n++)await new Promise(r=>setTimeout(r,10));
 assert.ok(state.controls.length>0);assert.ok(state.controls.every(c=>c.document_id==='document-2'));
 state.task='expired';await page.getByText('登录窗口已过期',{exact:false}).waitFor();
 await page.getByRole('button',{name:'重新登录',exact:true}).click();await page.getByRole('img',{name:/当前站点画面|Current webpage/}).waitFor();
 assert.equal(state.starts,2);
});

test('unrecognized terms request direct webpage control without offering a blanket approval button',async t=>{
 const {page,state}=await open(t,'zh',true,{manualTerms:true});
 await page.getByText('Agent 无法可靠识别这份协议',{exact:false}).waitFor();
 assert.equal(await page.getByRole('button',{name:'同意所示协议并继续登录',exact:true}).count(),0);
 assert.equal(state.approvals.length,0);assert.equal(state.decisions.length,0);
});

test('scaled mouse press, drag and release are forwarded in order and dark English remains usable on a narrow viewport',async t=>{
 const {page,state}=await open(t,'en',false,{theme:'dark',width:560});
 const image=page.getByRole('img',{name:/当前站点画面|Current webpage/}),box=await image.boundingBox();
 await page.mouse.move(box.x+box.width/4,box.y+box.height/4);await page.mouse.down();
 await page.mouse.move(box.x+box.width*3/4,box.y+box.height*3/4,{steps:6});await page.mouse.up();
 for(let n=0;n<100&&!state.controls.some(c=>c.phase==='up');n++)await new Promise(r=>setTimeout(r,10));
 assert.equal(state.controls[0].phase,'down');assert.equal(state.controls.at(-1).phase,'up');
 assert.ok(Math.abs(state.controls[0].x-200)<=1);assert.ok(Math.abs(state.controls[0].y-150)<=1);
 assert.ok(Math.abs(state.controls.at(-1).x-600)<=1);assert.ok(Math.abs(state.controls.at(-1).y-450)<=1);
 assert.ok(state.controls.some(c=>c.phase==='move'));
 assert.ok(state.controls.every(c=>c.kind!=='pointer'||c.button===0));
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
});

test('opening an existing manually controlled task never silently resumes automation',async t=>{
 const {page,state}=await open(t,'zh',true,{manual:true});
 await page.getByText('手动操作',{exact:true}).waitFor();
 assert.equal(state.decisions.length,0);
 await page.getByRole('button',{name:'继续自动登录',exact:true}).click();
 for(let n=0;n<100&&!state.decisions.length;n++)await new Promise(r=>setTimeout(r,10));
 assert.equal(state.decisions[0].resume,true);
});

test('reconnect keeps the remote frame inert until the worker has acknowledged pause and pointer release',async t=>{
 const {page,state}=await open(t);state.offline=true;
 await page.getByRole('alert').waitFor();state.offline=false;
 let release;state.pauseGate=new Promise(resolve=>{release=resolve;});
 t.after(()=>release());
 await page.getByRole('button',{name:'重新连接',exact:true}).click();
 for(let n=0;n<100&&!state.pauseStarted;n++)await new Promise(r=>setTimeout(r,10));
 assert.equal(state.pauseStarted,true);
 assert.equal(await page.getByRole('button',{name:'重新连接',exact:true}).count(),1,'recovery remains visible until its handshake finishes');
 assert.equal(await page.getByRole('button',{name:'重新连接',exact:true}).isEnabled(),false,'the recovery handshake must remain busy');
 assert.equal(await page.getByRole('img',{name:/当前站点画面|Current webpage/}).count(),0,'fast frame responses cannot overtake pointer-release acknowledgment');
 release();await page.getByRole('img',{name:/当前站点画面|Current webpage/}).waitFor();
});

test('public resource management works without a project and creates categories in the public API',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true,noProjects:true});
 await page.getByRole('tab',{name:'公共资源',exact:true}).waitFor({timeout:3000});
 assert.equal(await page.getByRole('button',{name:/所属项目/}).count(),0);
 await page.getByRole('button',{name:'新建分类',exact:true}).click();
 await page.getByRole('textbox',{name:'分类名称*',exact:true}).fill('共享站点');
 await page.getByRole('button',{name:'保存',exact:true}).click();
 await page.getByRole('button',{name:/共享站点/}).waitFor();
 const create=state.requests.find(r=>r.method==='POST'&&r.path.endsWith('/site-categories'));assert.equal(create.path,'/admin/v1/site-categories');
 await page.getByRole('tab',{name:'项目专属',exact:true}).click();await page.getByText('请先创建项目。',{exact:true}).waitFor();
});

test('project management keeps its catalog separate and can bind a visible public account',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.getByRole('button',{name:/^公共天气\s*1$/}).waitFor();
 await page.getByRole('tab',{name:'项目专属',exact:true}).click();
 await page.getByRole('button',{name:/^项目天气\s*1$/}).waitFor();assert.equal(await page.getByRole('button',{name:/^公共天气\s*1$/}).count(),0);
 await page.getByRole('button',{name:'编辑网页 项目天气站点',exact:true}).click();
 await page.getByRole('button',{name:/绑定账号/}).click();
 await page.getByRole('option',{name:/Public account.*公共/}).click();
 await page.getByRole('button',{name:'保存',exact:true}).click();
 for(let n=0;n<100&&!state.requests.some(r=>r.method==='PUT'&&r.path.includes('/site-pages/'));n++)await new Promise(r=>setTimeout(r,10));
 const update=state.requests.find(r=>r.method==='PUT'&&r.path.includes('/site-pages/'));assert.equal(update.path,'/admin/v1/projects/project/site-pages/project-site');assert.equal(update.body.account_id,'public-account');
 await page.getByRole('link',{name:'网站账号',exact:true}).click();
 await page.getByRole('tab',{name:'项目专属',exact:true}).click();
 await page.getByText('Project account',{exact:true}).waitFor();assert.equal(await page.getByText('Public account',{exact:true}).count(),0);
});

test('the site analysis model is configured from the model list with optimistic version and can be cleared',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 assert.equal(await page.getByRole('button',{name:/公共 Agent 模型/}).count(),0);
 await page.getByRole('link',{name:'接入点',exact:true}).click();
 await page.getByRole('button',{name:'模型',exact:true}).click();
 await page.getByRole('button',{name:'设为站点分析模型',exact:true}).click();
 for(let n=0;n<100&&!state.settings.model_endpoint_id;n++)await new Promise(r=>setTimeout(r,10));
 assert.equal(state.settings.model_endpoint_id,'fixture-model');assert.equal(state.settings.version,2);
 const save=state.requests.find(r=>r.method==='PUT'&&r.path.endsWith('/site-settings'));assert.deepEqual(save.body,{expected_version:1,model_endpoint_id:'fixture-model'});
 await page.getByText('站点分析模型',{exact:true}).waitFor();
 await page.getByRole('button',{name:'取消站点分析模型',exact:true}).click();
 await page.getByRole('button',{name:'设为站点分析模型',exact:true}).waitFor();
 assert.equal(state.settings.model_endpoint_id,null);assert.equal(state.settings.version,3);
});

test('project selectors sit in the heading actions on both site pages and are hidden for public resources',async t=>{
 const {page}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 for(const route of ['site-categories','site-accounts']){
  await page.goto(base+route);
  assert.equal(await page.locator('.head-actions').getByRole('button',{name:/所属项目/}).count(),0);
  await page.getByRole('tab',{name:'项目专属',exact:true}).click();
  const selector=page.locator('.head-actions').getByRole('button',{name:/所属项目/});await selector.waitFor({timeout:3000});
  const box=await selector.boundingBox(),action=await page.getByRole('button',{name:route==='site-categories'?'网页分析':'新建账号',exact:true}).boundingBox();
  assert.ok(box.x<action.x&&Math.abs(box.y-action.y)<10,'desktop selector precedes the page actions on the same row');
  assert.equal(await page.locator('[role=tabpanel]').getByRole('button',{name:/所属项目/}).count(),0);
 }
});

test('a concurrent site model change is reported and the next explicit retry uses the refreshed version',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.goto(base+'endpoints');await page.getByRole('button',{name:'模型',exact:true}).click();
 const choose=page.getByRole('button',{name:'设为站点分析模型',exact:true});await choose.waitFor();state.settingConflict=true;
 await choose.click();await page.getByRole('alert').filter({hasText:'配置已变化'}).waitFor();
 assert.equal(state.settings.model_endpoint_id,null,'a conflicting update is not silently retried');
 await choose.click();await page.getByText('站点分析模型',{exact:true}).waitFor();
 assert.equal(state.settings.version,3);
 const saves=state.requests.filter(r=>r.method==='PUT'&&r.path.endsWith('/site-settings'));
 assert.deepEqual(saves.map(r=>r.body.expected_version),[1,2]);
});

test('the compact project selector remains usable in dark English on a narrow viewport',async t=>{
 const {page}=await open(t,'en',false,{scopes:true,catalogOnly:true,theme:'dark',width:390});
 for(const route of ['site-categories','site-accounts']){
  await page.goto(base+route);await page.getByRole('tab',{name:'Project resources',exact:true}).click();
  const selector=page.locator('.head-actions').getByRole('button',{name:/Project/});await selector.click();
  await page.getByRole('option',{name:'Login fixture',exact:true}).click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(size.scroll<=size.width,'the heading actions must fit the narrow viewport');
 }
});

test('a late public login creation is cancelled in its original scope after switching tabs',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 let release;state.startGate=new Promise(resolve=>{release=resolve;});t.after(()=>release());
 await page.getByRole('button',{name:'登录',exact:true}).click();
 for(let n=0;n<100&&!state.starts;n++)await new Promise(r=>setTimeout(r,10));assert.equal(state.starts,1);
 await page.getByRole('tab',{name:'项目专属',exact:true}).click();
 release();
 for(let n=0;n<100&&!state.requests.some(r=>r.method==='DELETE');n++)await new Promise(r=>setTimeout(r,10));
 const cancellation=state.requests.find(r=>r.method==='DELETE');assert.equal(cancellation.path,'/admin/v1/site-tasks/login-1');
 assert.equal(await page.getByRole('heading',{name:'网页登录',exact:true}).count(),0);
 await page.getByRole('button',{name:/^项目天气\s*1$/}).waitFor();
});

test('a completed task closes its dialog even when the automatic step reply is still pending',async t=>{
 const {page,state}=await open(t,'zh',true,{catalogOnly:true});
 let release;state.assistGate=new Promise(resolve=>{release=resolve;});state.completeBeforeReply=true;t.after(()=>release());
 await page.getByRole('button',{name:'登录',exact:true}).click();
 await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor();
 await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor({state:'hidden',timeout:3000});
 assert.equal(state.task,'complete');assert.equal(state.decisions.length,1);
});

test('the worker closing its view cannot abort a pending successful login completion',async t=>{
 const {page,state}=await open(t,'zh',true,{catalogOnly:true});
 let release;state.assistGate=new Promise(resolve=>{release=resolve;});state.closeBeforeReply=true;t.after(()=>release());
 const failed=[];page.on('requestfailed',request=>{if(request.method()==='POST'&&request.url().endsWith('/assist'))failed.push(request.failure()?.errorText);});
 await page.getByRole('button',{name:'登录',exact:true}).click();
 for(let n=0;n<100&&!state.frameClosed;n++)await new Promise(r=>setTimeout(r,10));assert.equal(state.frameClosed,true);
 await new Promise(resolve=>setTimeout(resolve,1300));
 assert.deepEqual(failed,[],'a display-channel close must not abort the successful control step');
 release();await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor({state:'hidden',timeout:3000});
});

test('a lost view is removed before a slow task-state recovery request can allow stale manual input',async t=>{
 const {page,state}=await open(t);let release;state.metaGate=new Promise(resolve=>{release=resolve;});state.frameClosed=true;
 try{
  for(let n=0;n<100&&!state.frameFailures;n++)await new Promise(r=>setTimeout(r,10));assert.ok(state.frameFailures>0);
  await page.getByRole('img',{name:/当前站点画面|Current webpage/}).waitFor({state:'hidden',timeout:1000});
  assert.deepEqual(state.controls,[]);
 }finally{release();}
});

test('a nonterminal control reply cannot start another automatic action while the view remains lost',async t=>{
 const {page,state}=await open(t,'zh',true,{catalogOnly:true});let release;
 state.assistGate=new Promise(resolve=>{release=resolve;});state.closeBeforeReply=true;state.continueAfterReply=true;
 try{
  await page.getByRole('button',{name:'登录',exact:true}).click();
  for(let n=0;n<100&&!state.frameFailures;n++)await new Promise(r=>setTimeout(r,10));assert.ok(state.frameFailures>0);
  release();await new Promise(resolve=>setTimeout(resolve,1100));
  assert.equal(state.decisions.length,1,'only the already outstanding action may complete');
  assert.equal(await page.getByRole('img',{name:/当前站点画面|Current webpage/}).count(),0);
 }finally{release();}
});

test('manual verification can finish from task state while its closed worker acknowledgment is pending',async t=>{
 const {page,state}=await open(t);let release;state.finishGate=new Promise(resolve=>{release=resolve;});state.finishClosesView=true;
 try{
  await page.getByRole('button',{name:'核验并返回分类',exact:true}).click();
  for(let n=0;n<100&&!state.frameFailures;n++)await new Promise(r=>setTimeout(r,10));assert.ok(state.frameFailures>0);
  await new Promise(resolve=>setTimeout(resolve,1000));state.task='complete';
  await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor({state:'hidden',timeout:3000});
  assert.equal(state.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/finish')).length,1);
 }finally{release();}
});

for(const language of ['zh','en'])test('a failed trial exposes its date mismatch and request record in '+language,async t=>{
 const {page,state}=await open(t,language,false,{catalogOnly:true,theme:language==='en'?'dark':'light'});
 await page.getByRole('button',{name:language==='zh'?'试用':'Trial',exact:true}).click();
 await page.getByRole('textbox',{name:/^(你的问题|Your question)/}).fill('今天天气怎么样');
 await page.getByRole('button',{name:language==='zh'?'开始试用':'Run trial',exact:true}).click();
 for(let n=0;n<100&&!state.trial;n++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.ok(state.trial);state.trial.state='error';state.trial.error={code:'SITE_CONDITION_MISMATCH',message:'站点查询未能取得可核验的结果。',details:{queries:[{parameters:{},constraints:{city:'广州',date:'2026-12-01'},error:{code:'SITE_CONDITION_MISMATCH',details:{mismatches:[{field:'date',expected:'2026-12-01',reason:'undelivered_record'}]}}}]}};
 const link=page.getByRole('link',{name:language==='zh'?'查看请求记录':'View request record',exact:true});await link.waitFor();
 assert.equal(await link.getAttribute('href'),'/requests/'+state.trial.id);
 await page.getByText(language==='zh'?'条件证据属于其他结果记录。':'The condition evidence belongs to another result record.',{exact:true}).waitFor();
 assert.ok((await page.getByRole('dialog').innerText()).includes('2026-12-01'));
});

const pressToggle=toggle=>toggle.locator('xpath=ancestor-or-self::*[@data-slot="switch-content"]').click({timeout:3000});
test('webpage activation lives in its list and preserves page configuration and optimistic versions',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 const toggle=page.getByRole('switch',{name:'启用网页 公共天气站点',exact:true});await toggle.waitFor();
 assert.equal(await toggle.isChecked(),true);
 let release;state.pageGate=new Promise(resolve=>{release=resolve;});t.after(()=>release());
 await pressToggle(toggle);
 assert.equal(await toggle.isEnabled(),false);
 assert.equal(await page.getByRole('button',{name:/网页国家 公共天气站点/}).isEnabled(),false);
 release();state.pageGate=null;
 await page.getByText('已停用',{exact:true}).waitFor();
 assert.equal(await toggle.isChecked(),false);
 const update=state.requests.find(r=>r.method==='PUT'&&r.path.includes('/site-pages/'));
 assert.equal(update.body.expected_version,1);assert.equal(update.body.enabled,false);
 assert.equal(update.body.account_id,'public-account');assert.equal(update.body.protected,true);
 assert.ok(!Object.hasOwn(update.body,'login_state')&&!Object.hasOwn(update.body,'scope'));
 await page.getByRole('button',{name:'编辑网页 公共天气站点',exact:true}).click();
 assert.equal(await page.getByRole('dialog').getByRole('checkbox',{name:'启用',exact:true}).count(),0);
 await page.getByRole('button',{name:'关闭',exact:true}).last().click();
 await toggle.focus();await toggle.press('Space');await page.getByText('已启用',{exact:true}).waitFor();
 assert.equal(state.requests.filter(r=>r.method==='PUT'&&r.path.includes('/site-pages/')).at(-1).body.expected_version,2);
});

test('a conflicting webpage toggle keeps server state and retries from its current configuration',async t=>{
 const {page,state}=await open(t,'zh',false,{scopes:true,catalogOnly:true});state.pageConflict=true;
 const toggle=page.getByRole('switch',{name:'启用网页 公共天气站点',exact:true});await pressToggle(toggle);
 await page.getByRole('alert').filter({hasText:'配置已变化'}).waitFor();
 assert.equal(await toggle.isChecked(),true);
 await pressToggle(toggle);await page.getByText('已停用',{exact:true}).waitFor();
 const update=state.requests.filter(r=>r.method==='PUT'&&r.path.includes('/site-pages/')).at(-1);
 assert.equal(update.body.expected_version,2);assert.equal(update.body.country,'US');assert.equal(update.body.enabled,false);
});

for(const [language,width,theme] of [['zh',1440,'light'],['en',1440,'dark'],['zh',390,'dark'],['en',390,'light']]){
 test('webpage boolean controls align and sign-in is the final switch in '+[language,width,theme].join(' '),async t=>{
  const fields=[{key:'city',label:'城市',type:'text',required:true,choices:[]},{key:'mode',label:'Mode',type:'enum',required:false,choices:['A','B']}];
  const {page,state}=await open(t,language,false,{scopes:true,catalogOnly:true,fields,width,theme});
  await page.getByRole('button',{name:(language==='zh'?'编辑网页 ':'Edit webpage ')+'公共天气站点',exact:true}).click();
  const dialog=page.getByRole('dialog'),login=dialog.getByRole('switch',{name:language==='zh'?'需要登录':'Requires sign-in',exact:true});await login.waitFor();
  const last=dialog.locator('.site-form > *').last();assert.ok(await last.getByRole('switch',{name:language==='zh'?'需要登录':'Requires sign-in',exact:true}).count());
  const row=dialog.locator('.site-field-row').first(),required=row.getByRole('switch',{name:language==='zh'?'必填':'Required',exact:true});
  const control=await row.locator('.switch__control').boundingBox(),remove=await row.getByRole('button',{name:(language==='zh'?'移除字段 ':'Remove field ')+'1',exact:true}).boundingBox();
  assert.ok(Math.abs(control.y+control.height/2-remove.y-remove.height/2)<=1,'required and remove controls share the same vertical center');
  if(width>900){
   const input=await row.getByRole('textbox',{name:language==='zh'?'字段名':'Field name',exact:true}).boundingBox();
   assert.ok(Math.abs(control.y+control.height/2-input.y-input.height/2)<=1,'required aligns with the text input');
  }
  const frame=await dialog.boundingBox();
  for(const box of [control,remove])assert.ok(box.x>=frame.x&&box.x+box.width<=frame.x+frame.width,'field actions fit inside the modal');
  const enumRow=dialog.locator('.site-field-row').nth(1),enumBounds=await enumRow.boundingBox();
  const choices=await enumRow.getByRole('textbox',{name:language==='zh'?'可选值，以逗号分隔':'Comma-separated choices',exact:true}).boundingBox();
  assert.ok(Math.abs(choices.width-enumBounds.width)<=1,'enum choices use the available row width');
  await pressToggle(required);await pressToggle(login);
  assert.equal(await dialog.getByRole('checkbox',{name:language==='zh'?'需要登录':'Requires sign-in',exact:true}).count(),0);
  await page.getByRole('button',{name:language==='zh'?'保存':'Save',exact:true}).click();
  for(let n=0;n<100&&!state.requests.some(r=>r.method==='PUT'&&r.path.includes('/site-pages/'));n++)await new Promise(resolve=>setTimeout(resolve,10));
  const saved=state.requests.find(r=>r.method==='PUT'&&r.path.includes('/site-pages/')).body;
  assert.equal(saved.fields[0].required,false);assert.equal(saved.protected,false);assert.equal(saved.account_id,null);
  const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(size.scroll<=size.width);
 });
}

test('analysis review uses the same bottom sign-in switch as webpage editing',async t=>{
 const {page}=await open(t,'zh',false,{scopes:true,catalogOnly:true});
 await page.getByRole('button',{name:'网页分析',exact:true}).click();
 let dialog=page.getByRole('dialog',{name:'网页分析',exact:true});
 await dialog.getByRole('textbox',{name:'网页地址*',exact:true}).fill('https://weather.example/forecast');
 await dialog.getByRole('button',{name:'分析',exact:true}).click();
 dialog=page.getByRole('dialog',{name:'审阅分析结果',exact:true});
 const toggle=dialog.getByRole('switch',{name:'需要登录',exact:true});await toggle.waitFor();
 assert.equal(await toggle.isChecked(),false);
 assert.equal(await dialog.locator('.site-form > *').last().getByRole('switch',{name:'需要登录',exact:true}).count(),1);
 await pressToggle(toggle);assert.equal(await toggle.isChecked(),true);
 await dialog.getByRole('button',{name:/绑定账号/}).waitFor();
});

test('a lost manual verification acknowledgment resolves the completed task without resubmitting it',async t=>{
 const {page,state}=await open(t);state.finishTaskBeforeAck=true;state.failFinishAck=true;
 await page.getByRole('button',{name:'核验并返回分类',exact:true}).click();
 await page.getByRole('heading',{name:'网页登录',exact:true}).waitFor({state:'hidden',timeout:3000});
 assert.equal(state.requests.filter(r=>r.method==='POST'&&r.path.endsWith('/finish')).length,1);
});
