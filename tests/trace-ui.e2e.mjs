import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile,stat,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve,sep,extname} from 'node:path';
import {createRequire} from 'node:module';
import {traceFixture} from './fixtures/trace.mjs';

const {chromium}=createRequire(new URL('../web/package.json',import.meta.url))('playwright-core');
const fixture=traceFixture(),dist=resolve('web/dist');
let server,browser,base;
const errors=[];
before(async()=>{
 if(process.env.OAS_TRACE_DEV_URL)base=process.env.OAS_TRACE_DEV_URL;
 else {
   server=http.createServer(async(req,res)=>{
     let file=resolve(dist,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
     const info=file.startsWith(dist+sep)?await stat(file).catch(()=>null):null;
     if(!info?.isFile())file=resolve(dist,'index.html');
     const types={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.json':'application/json'};
     res.writeHead(200,{'Content-Type':types[extname(file)]||'text/html'});
     res.end(await readFile(file));
   });
   await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
   base='http://127.0.0.1:'+server.address().port;
 }
 browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||
   ['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});
});
after(async()=>{await browser?.close();server?.closeAllConnections();server?.close();assert.deepEqual(errors,[]);});

async function pageFor(language='zh',theme='light',width=1440,overrides={}) {
 const context=await browser.newContext({viewport:{width,height:1000},reducedMotion:'reduce'});
 await context.addInitScript(({language,theme})=>{if(window.top===window){localStorage.setItem('oas-language',language);localStorage.setItem('oas-theme',theme);}},{language,theme});
 const page=await context.newPage();page.setDefaultTimeout(10000);
 page.on('pageerror',error=>errors.push(error.message));
 const layoutReads=[];
 const denied = (route,status,message) => route.fulfill({status,json:{
   request_id:'fixture',status:'error',data:null,warnings:[],
   error:{code:status===403?'SITE_ACCESS_REVOKED':status===404?'NOT_FOUND':'UPSTREAM_ERROR',message},
 }});
 await page.route('**/admin/v1/**',async route=>{
   const url=new URL(route.request().url());
   const path=url.pathname.replace('/admin/v1/','');
   let data;
   if(path==='session')data={username:'fixture',csrf_token:'fixture-token',expires_at:'2030-01-01T00:00:00Z'};
   else if(['projects','endpoints','proxies','proxy-pools'].includes(path)){
     data={items:path==='projects'?[fixture.project]:[],next_cursor:null};
   }else if(path==='endpoint-calls'){
     const calls=overrides.callList?.(url.searchParams.get('cursor'));
     if(calls?.fault)return denied(route,calls.fault,'Could not load more calls');
     data=calls||{items:overrides.calls||fixture.calls,next_cursor:null};
   }else if(path==='requests/'+fixture.id){
     const fault=overrides.detailFault?.();
     if(overrides.waitForDetail)await overrides.waitForDetail(fault);
     if(fault)return denied(route,fault,fault===404?'This request is no longer available':'Access to this site record was revoked');
     data=overrides.record||fixture.record;
   }
   else if(overrides.alternateRecord&&path==='requests/'+overrides.alternateRecord.metadata.request_id)data=overrides.alternateRecord;
   else if(path.endsWith('/evidence')){
     if(overrides.waitForEvidence)await overrides.waitForEvidence();
     data=overrides.evidence||fixture.evidence;
   }
   else if(path.includes('/spans/')){
     const span=decodeURIComponent(path.split('/spans/')[1]);
     if(span===overrides.deniedSpan)return denied(route,403,'Access to this site record was revoked');
     if(span===overrides.failedSpan)return denied(route,500,'Could not load the span');
     data=(overrides.payloads||fixture.payloads)[span];
   }
   else if(path.endsWith('/document')){
     if(overrides.denyDocument)return denied(route,403,'Access to this site record was revoked');
     data=overrides.document || (path.includes('page-one') ?
       {markdown:'# 雨量计说明\n\n记录降水。',text:'雨量计说明\n记录降水。'} :
       {markdown:'# Archived tomorrow',text:'Archived tomorrow'});
   }
   else if(path.endsWith('/layout')){
     layoutReads.push(path);
     if(overrides.waitForLayout)await overrides.waitForLayout();
     if(overrides.deniedLayout)return denied(route,403,'Access to this layout was revoked');
     if(overrides.missingLayout)return denied(route,404,'This archived layout is missing');
     data=overrides.layout||fixture.layout;
   }
   else throw Error('Unexpected trace API request '+path);
   await route.fulfill({json:{request_id:'fixture',status:'success',data,warnings:[],error:null}});
 });
 await page.goto(base+'/requests/'+fixture.id+(overrides.search || ''));
 await page.locator(overrides.search?.includes('tab=evidence')?'.trace-summary-grid':'.stage-list .step-pick')
   .or(page.getByRole('alert')).first().waitFor();
 return {page,context,layoutReads};
}
async function stage(page,key){
 await page.locator('.stage-list [data-stage='+key+']').click();
 await page.waitForFunction(key=>document.querySelector('.stage-list [data-stage="'+key+'"]')?.getAttribute('aria-pressed')==='true',key);
}

test('a citation clicked before lazy evidence arrives opens its original source in both locales',async()=>{
 for(const [language,theme,width]of [['zh','light',1440],['en','dark',390]]){
  const gate=Promise.withResolvers(),started=Promise.withResolvers(),record=structuredClone(fixture.record);
  record.response_payload.data={summary:'记录降水。',sources:[{id:'s1',title:'雨量计说明',url:'https://example.test/gauge',kind:'body',score:90,segments:[{id:'p1',summary:'记录降水。'}]}],citations:[{source_id:'s1',segment_id:'p1'}]};
  const {page:p,context}=await pageFor(language,theme,width,{record,search:'?tab=evidence',waitForEvidence:async()=>{started.resolve();await gate.promise;}});
  const delivered=p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/evidence'));
  try{
   await started.promise;await p.getByRole('button',{name:language==='en'?'Open citation 1':'查看引用 1',exact:true}).click();
   await p.waitForURL(url=>url.searchParams.get('source')==='s1');assert.equal(new URL(p.url()).searchParams.get('segment'),'p1');assert.equal(await p.locator('.inspect-sheet').count(),0);
   gate.resolve();await delivered;const sheet=p.locator('.inspect-sheet');await sheet.waitFor();await sheet.getByRole('heading',{name:'雨量计说明',exact:true}).waitFor();assert.equal(await sheet.locator('.source-address').innerText(),'https://example.test/gauge');
   assert.equal(new URL(p.url()).searchParams.get('segment'),'p1');
  }finally{gate.resolve();await delivered.catch(()=>{});await context.close();}
 }
});

test('leaving the result view clears a pending citation before its evidence arrives',async()=>{
 const gate=Promise.withResolvers(),started=Promise.withResolvers(),record=structuredClone(fixture.record);
 record.response_payload.data={summary:'记录降水。',sources:[{id:'s1',title:'雨量计说明',url:'https://example.test/gauge',kind:'body',score:90,segments:[{id:'p1',summary:'记录降水。'}]}],citations:[{source_id:'s1',segment_id:'p1'}]};
 const {page:p,context}=await pageFor('en','dark',390,{record,search:'?tab=evidence',waitForEvidence:async()=>{started.resolve();await gate.promise;}}),delivered=p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/evidence'));
 try{
  await started.promise;await p.getByRole('button',{name:'Open citation 1',exact:true}).click();await p.waitForURL(url=>url.searchParams.get('source')==='s1');
  await p.getByRole('tab',{name:'Execution',exact:true}).click();await p.waitForURL(url=>url.searchParams.get('tab')==='execution'&&!url.searchParams.has('source'));
  gate.resolve();await delivered;await p.getByRole('tab',{name:'Request and result',exact:true}).click();await p.getByRole('button',{name:'Open citation 1',exact:true}).waitFor();assert.equal(await p.locator('.inspect-sheet').count(),0);
 }finally{gate.resolve();await delivered.catch(()=>{});await context.close();}
});

test('execution tabs retain each outcome and duration, including URL-selected failed attempts',async()=>{
 const {page:p,context}=await pageFor();
 try{
   await stage(p,'search');
   const tabs=p.getByRole('tablist',{name:'本阶段的执行'}).getByRole('tab');
   assert.equal(await tabs.count(),3);
   assert.ok(await tabs.evaluateAll(es=>es.every(e=>Math.abs(e.getBoundingClientRect().top-es[0].getBoundingClientRect().top)<1)));
   assert.equal(await tabs.first().evaluate(e=>getComputedStyle(e.closest('.execution-tab-container')).borderTopLeftRadius),'0px');
   assert.ok((await p.locator('.stage-heading .state-chip').innerText()).includes('部分完成'));
   assert.equal(await p.getByRole('button',{name:'本阶段的执行',exact:true}).count(),0);
   assert.match(await tabs.nth(0).innerText(),/第1次.*搜索甲/s);
   assert.match(await tabs.nth(0).innerText(),/失败.*5 毫秒/s);
   assert.match(await tabs.nth(1).innerText(),/成功.*15 毫秒/s);
   assert.ok(await tabs.nth(1).evaluate(e=>{
     const tab=e.getBoundingClientRect(),meta=e.querySelector('.execution-tab-meta').getBoundingClientRect();
     return meta.top>=tab.top && meta.bottom<=tab.bottom && e.closest('[role="tablist"]').clientHeight>=tab.height;
   }));
   const rgb=await tabs.nth(1).locator('.state-chip').evaluate(e=>getComputedStyle(e).color.match(/\d+/g).map(Number));
   assert.ok(rgb[1]>rgb[0]&&rgb[1]>rgb[2]);
   const red=await tabs.nth(0).locator('.state-chip').evaluate(e=>getComputedStyle(e).color.match(/\d+/g).map(Number));
   assert.ok(red[0]>red[1]&&red[0]>red[2]);
   await tabs.nth(1).click();assert.ok(p.url().includes('stage=search-good'));
   await p.reload();await tabs.nth(1).waitFor();
   assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');
   await tabs.nth(0).click();
   await p.locator('.stage-inspect').getByText('搜索或访问受到风控限制',{exact:true}).waitFor();
 }finally{await context.close();}
});

test('candidate scoring lists every title and final selection with selected rows first',async()=>{
 const {page:p,context}=await pageFor();
 try{
   await stage(p,'score');
   const rows=p.locator('.candidate-scoring tbody tr');
   await rows.first().waitFor();assert.equal(await rows.count(),4);
   assert.ok((await rows.nth(0).innerText()).includes('雨量计说明'));
   assert.ok((await rows.nth(1).innerText()).includes('观测站记录'));
   assert.equal(await rows.nth(0).getAttribute('data-evidence-selected'),'true');
   assert.ok((await rows.nth(0).innerText()).includes('90 / 100'));
   assert.ok((await rows.nth(2).innerText()).includes('超出来源数量上限'));
   assert.ok(await rows.nth(2).locator('.source-address').evaluate(e=>
     e.getBoundingClientRect().right<=e.closest('td').getBoundingClientRect().right));
   await rows.nth(0).getByRole('button',{name:'雨量计说明',exact:true}).click();
   await p.locator('.inspect-sheet').waitFor();
 }finally{await context.close();}
});

test('webpage materials group readers by page and load the successful archive inline',async()=>{
 const {page:p,context,layoutReads}=await pageFor();
 try{
   await stage(p,'materials');
   assert.equal(await p.locator('.stage-list [data-stage=source],.stage-list [data-stage=extract]').count(),0);
   const pages=p.getByRole('tablist',{name:'网页材料',exact:true}).getByRole('tab');
   assert.equal(await pages.count(),2);
   assert.ok((await pages.first().innerText()).includes('雨量计说明'));
   const attempts=p.getByRole('tablist',{name:'取文尝试',exact:true}).getByRole('tab');
   assert.equal(await attempts.count(),2);
   assert.equal(await attempts.nth(1).getAttribute('aria-selected'),'true');
   assert.ok((await attempts.nth(1).innerText()).includes('正文乙'));
   const frame=p.frameLocator('.stage-inspect iframe');
   await frame.getByRole('heading',{name:'归档雨量计页面'}).waitFor();
   assert.equal(layoutReads.length,1);
   assert.equal(await p.locator('.stage-inspect iframe').getAttribute('sandbox'),'');
   assert.equal(await p.getByRole('dialog').count(),0);
   const formats=p.getByRole('tablist',{name:'归档格式'}).getByRole('tab');
   assert.equal(await formats.count(),6);
   assert.ok(await formats.nth(4).evaluate(e=>e.getBoundingClientRect().top===e.parentElement.firstElementChild.getBoundingClientRect().top));
   assert.equal(await frame.getByAltText('归档图片不可用').count(),1);
   await p.getByRole('tab',{name:'Markdown 预览',exact:true}).click();
   assert.ok((await p.locator('.material-preview .markdown').innerText()).includes('记录降水'));
   await attempts.nth(0).click();
   assert.equal(await p.locator('.stage-inspect iframe').count(),0);
   assert.ok((await p.locator('.stage-inspect').innerText()).includes('上游响应超时'));
   await p.reload();await attempts.first().waitFor();
   assert.equal(await attempts.first().getAttribute('aria-selected'),'true');
   await pages.nth(1).click();await p.waitForFunction(()=>location.search.includes('read-station'));
   assert.equal(await attempts.count(),1);
   assert.ok((await p.locator('.web-material-page').innerText()).includes('阶段处理时限已用尽'));
   assert.equal(await p.locator('.stage-inspect iframe').count(),0);
 }finally{await context.close();}
});

test('inline search articles render without inventing a reader attempt',async()=>{
 const record=structuredClone(fixture.record),evidence=structuredClone(fixture.evidence);
 const root={span_id:'inline-root',stage:'source',status:'success',duration_ms:2,start_offset_ms:34};
 record.spans=[record.spans[0],root];
 evidence.candidates=[{...evidence.candidates[1],material:'inline_body'}];
 const material=fixture.payloads['read-success'].replay[0];
 const payloads={'inline-root':{span:root,input:{candidate_id:'c2',source_id:'s1',url:material.url},output:{segments:1},replay:[material]}};
 const {page:p,context}=await pageFor('zh','light',1440,{record,evidence,calls:[],payloads});
 try{
   await stage(p,'materials');await p.locator('.stage-inspect iframe').waitFor();
   assert.equal(await p.getByRole('tablist',{name:'取文尝试',exact:true}).count(),0);
   assert.ok((await p.locator('.web-material-page').innerText()).includes('搜索随附正文'));
   assert.ok((await p.locator('.web-material-page').innerText()).includes('无需调用正文接入点'));
 }finally{await context.close();}
});

test('snippet fallback remains visible alongside failed reader attempts',async()=>{
 const evidence=structuredClone(fixture.evidence),payloads=structuredClone(fixture.payloads);
 evidence.candidates[2].material='snippet';
 evidence.candidates[2].snippet_preview='观测站搜索简介';
 payloads['source-two'].output={segments:1,reason:'CONTENT_UNAVAILABLE'};
 payloads['source-two'].replay=[{...fixture.payloads['read-success'].replay[0],material_id:'snippet-two',layout_state:undefined,
   source_id:'s2',url:evidence.candidates[2].url,markdown:'# 观测站搜索简介'}];
 const {page:p,context}=await pageFor('zh','light',1440,{evidence,payloads});
 try{
   await stage(p,'materials');
   await p.getByRole('tablist',{name:'网页材料',exact:true}).getByRole('tab').nth(1).click();
   await p.locator('.final-snippet .markdown').waitFor();
   assert.ok((await p.locator('.final-snippet').innerText()).includes('观测站搜索简介'));
   assert.equal(await p.locator('.final-snippet').getByRole('tab',{name:'网页源文',exact:true}).count(),0);
   assert.equal(await p.getByRole('tablist',{name:'取文尝试',exact:true}).getByRole('tab').count(),1);
 }finally{await context.close();}
});

test('standalone content reader attempts share one webpage material tab',async()=>{
 const record=structuredClone(fixture.record);
 record.metadata.operation='content';
 record.spans=record.spans.filter(s=>['admit','read-failed','read-success'].includes(s.span_id)).map(s=>({...s,parent_id:null}));
 const calls=fixture.calls.filter(c=>['read-fail','read-good'].includes(c.call_id)).map(c=>({...c,input_preview:'https://example.test/gauge'}));
 const {page:p,context}=await pageFor('zh','light',1440,{record,calls,evidence:{candidates:[],variants:[],sources:[],segments:[]}});
 try{
   await stage(p,'materials');await p.locator('.stage-inspect iframe').waitFor();
   assert.equal(await p.getByRole('tablist',{name:'网页材料',exact:true}).getByRole('tab').count(),1);
   assert.equal(await p.getByRole('tablist',{name:'取文尝试',exact:true}).getByRole('tab').count(),2);
 }finally{await context.close();}
});

function siteFixture() {
 const url='https://weather.example/forecast';
 const run=(id,day,body,empty=false)=>({
   call_id:id,page_id:'forecast',parameters:{day},constraints:{city:'Guangzhou'},verified:true,
   result:{title:'Guangzhou forecast',url,body,empty,verified:true,media_type:'text/plain'},
 });
 const today=run('today',1,'Saved today. ![saved radar](https://weather.example/radar.png) [unsafe](javascript:alert(42)) <script>alert(42)</script>');
 const tomorrow=run('tomorrow',2,'Old tomorrow text');
 const zero=run('zero',3,'No trips found',true);
 const failure={...run('failure',4,'Unverified response text'),verified:false};
 const runs=[today,tomorrow,zero,failure];
 const record=structuredClone(fixture.record);
 record.metadata={...record.metadata,origin:'administrator',operation:'site_trial',response_preview:''};
 record.response_payload={request_id:fixture.id,status:'partial',data:{...today,partial:true,verified:false,queries:runs},warnings:[],error:null};
 const payloads={};
 record.spans=runs.map((run,i)=>{
   const span={span_id:run.call_id,stage:'site_query',status:run.verified?'success':'error',parent_id:null,start_offset_ms:5+i,duration_ms:25};
   payloads[span.span_id]={span,input:{page_id:run.page_id,url,parameters:run.parameters},diagnostics:{},
     output:{error:run.verified?null:'SITE_RESULT_UNVERIFIED'},replay:[]};
   return span;
 });
 payloads.tomorrow.replay=[{
   material_id:'tomorrow-html',call_id:'tomorrow',kind:'webpage',state:'complete',url,layout_state:'partial',
   media_type:'text/html',body:'<article>Tomorrow HTML</article>',markdown:'# Archived tomorrow',text:'Archived tomorrow',
 }];
 const calls=record.spans.map(span=>({...fixture.calls[0],span_id:span.span_id,call_id:span.span_id,
   stage:span.stage,status:span.status,kind:'reader',input_preview:url,endpoint_name:'Browser reader'}));
 return {record,payloads,calls,evidence:{...fixture.evidence,candidates:[],sites:[{trial_queries:runs}]}};
}

test('historical site trial displays saved verified text without a layout request or unsafe content',async()=>{
 const {page:p,context,layoutReads}=await pageFor('en','dark',420,{...siteFixture(),search:'?stage=today'});
 const remoteRequests=[];
 p.on('request',request=>{if(request.url().includes('weather.example'))remoteRequests.push(request.url());});
 try {
   assert.ok((await p.locator('.trace-summary-grid').innerText()).includes('Saved today.'));
   assert.doesNotMatch(await p.locator('.execution-overview').innerText(),/Queries · deduplication|Score batches|Answer source|Search endpoints/);
   const pages=p.getByRole('tablist',{name:'Webpage materials',exact:true}).getByRole('tab');
   await pages.first().waitFor();
   assert.equal(await pages.count(),4);
   assert.equal(await pages.first().getAttribute('aria-selected'),'true');
   assert.match(await pages.first().innerText(),/Guangzhou forecast.*Day 1/s);
   const preview=p.getByRole('region',{name:'Historical replay'});
   await preview.getByText('saved radar').waitFor();
   assert.match(await preview.innerText(),/no historical layout was captured/i);
   assert.equal(await preview.locator('iframe, img, script, a[href^="javascript:"]').count(),0);
   assert.equal(await preview.getByRole('tab',{name:'Page layout',exact:true}).count(),0);
   assert.equal(await preview.getByRole('tab',{name:'Page source',exact:true}).count(),0);
   await preview.getByRole('tab',{name:'Plain text',exact:true}).click();
   assert.match(await preview.locator('pre').innerText(),/Saved today/);
   await pages.nth(2).click();
   await preview.getByText('No trips found').waitFor();
   assert.match(await pages.nth(2).innerText(),/Empty/);
   await pages.nth(3).click();
   await p.getByText('No archived webpage was saved for this attempt.').waitFor();
   assert.equal(await preview.count(),0);
   assert.doesNotMatch(await p.locator('.web-material-page').innerText(),/Unverified response text/);
   assert.deepEqual(layoutReads,[]);
   assert.deepEqual(remoteRequests,[]);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
 } finally {await context.close();}
});

test('classified business history selects the real archive for its call and keeps same-URL groups distinct',async()=>{
 const data=siteFixture();
 data.record.metadata={...data.record.metadata,origin:'business',operation:'summary'};
 const runs=data.record.response_payload.data.queries;
 data.record.response_payload={...data.record.response_payload,data:{summary:'Weather answer',sources:[],citations:[]}};
 data.evidence.sites=runs.map(result=>({page_id:result.page_id,title:'Registered forecast',
   parameters:result.parameters,status:result.verified?'complete':'error',result}));
 const source={span_id:'inline-source',stage:'source',status:'success',parent_id:null,start_offset_ms:35,duration_ms:10};
 data.record.spans.push(source);
 data.payloads[source.span_id]={span:source,input:{candidate_id:'c-inline',source_id:'s-inline',url:runs[1].result.url},output:{segments:1},replay:[]};
 data.evidence.candidates=[{candidate_id:'c-inline',source_id:'s-inline',title:'Forecast synthesis input',
   url:runs[1].result.url,material:'inline_body',hits:[{call_id:'tomorrow'}]}];
 const {page:p,context,layoutReads}=await pageFor('zh','light',1440,{...data,search:'?stage=inline-source'});
 try {
   const pages=p.getByRole('tablist',{name:'网页材料',exact:true}).getByRole('tab');
   assert.equal(await p.locator('.stage-list [data-stage=site_query]').count(),0);
   await p.frameLocator('.stage-inspect iframe').getByRole('heading',{name:'归档雨量计页面'}).waitFor();
   assert.equal(await pages.count(),4);
   assert.equal(await pages.nth(1).getAttribute('aria-selected'),'true');
   const frame=p.locator('.stage-inspect iframe');
   assert.equal(await frame.getAttribute('sandbox'),'');
   assert.equal(await frame.getAttribute('referrerpolicy'),'no-referrer');
   assert.match(layoutReads[0],/\/replay\/tomorrow-html\/layout$/);
   await p.getByRole('tab',{name:'Markdown 预览',exact:true}).click();
   await p.getByRole('heading',{name:'Archived tomorrow'}).waitFor();
   assert.doesNotMatch(await p.locator('.stage-inspect').innerText(),/Old tomorrow text|Saved today/);
   await pages.first().click();
   assert.equal(new URL(p.url()).searchParams.get('stage'),'today');
   await p.reload();
   await p.getByText('saved radar').waitFor();
   assert.equal(await pages.first().getAttribute('aria-selected'),'true');
 } finally {await context.close();}
});

test('full page Markdown comes from the selected HTML and the recorded query excerpt stays distinct',async()=>{
 const data=siteFixture(),doc={markdown:'## Observation\n\n29.7℃ · 52%',text:'Observation\n29.7℃ · 52%'};
 const {page:p,context}=await pageFor('en','dark',420,{...data,search:'?stage=tomorrow',document:doc});
 try{
   const preview=p.getByRole('region',{name:'Historical replay'});
   await preview.getByRole('tab',{name:'Markdown preview',exact:true}).click();
   await preview.getByRole('heading',{name:'Observation'}).waitFor();
   await preview.getByRole('tab',{name:'Markdown source',exact:true}).click();
   assert.equal(await preview.locator('pre').innerText(),doc.markdown);
   await preview.getByRole('tab',{name:'Plain text',exact:true}).click();
   assert.equal(await preview.locator('pre').innerText(),doc.text);
   await preview.getByRole('tab',{name:'Verified query excerpt',exact:true}).click();
   await preview.getByRole('heading',{name:'Archived tomorrow'}).waitFor();
   assert.doesNotMatch(await preview.innerText(),/29.7℃/);
 }finally{await context.close();}
});

test('revoked HTML conversion cannot show a cached query excerpt as a page document',async()=>{
 const {page:p,context}=await pageFor('en','light',1440,{...siteFixture(),search:'?stage=tomorrow',denyDocument:true});
 try{
   await p.getByRole('tab',{name:'Markdown preview',exact:true}).click();
   await p.getByRole('alert').filter({hasText:'Access to this site record was revoked'}).waitFor();
   assert.equal(await p.locator('.stage-inspect,iframe').count(),0);
 }finally{await context.close();}
});

test('site archive capture loss preserves verified Markdown and shows the snapshot reason',async()=>{
 const data=siteFixture();
 Object.assign(data.payloads.tomorrow.replay[0],{
   media_type:'text/markdown',layout_state:undefined,state:'incomplete',reason:'site_archive_budget',body:'# Archived tomorrow',
 });
 const {page:p,context,layoutReads}=await pageFor('zh','dark',420,{...data,search:'?stage=tomorrow'});
 try {
   const preview=p.getByRole('region',{name:'历史回放'});
   await preview.getByRole('heading',{name:'Archived tomorrow'}).waitFor();
   assert.match(await preview.innerText(),/网页快照超出归档限额，已保留核验正文/);
   assert.equal(await preview.getByRole('tab',{name:'网页原貌'}).count(),0);
   assert.doesNotMatch(await preview.innerText(),/Old tomorrow text/);
   assert.deepEqual(layoutReads,[]);
 } finally {await context.close();}
});

for (const layout of [false,true]) {
 test(`site ${layout?'layout':'span'} revocation removes all previously loaded request content`,async()=>{
   const {page:p,context,layoutReads}=await pageFor('en','light',1440,{
     ...siteFixture(),search:layout?'?stage=tomorrow':'?stage=today',
     deniedLayout:layout,deniedSpan:layout?undefined:'today',
   });
   try {
     const notice=p.getByRole('alert').filter({hasText:/Access to this .* was revoked/});
     await notice.waitFor();
     assert.equal(await p.locator('.trace-summary-grid,.stage-inspect').count(),0);
     assert.equal(await p.getByRole('tab',{name:'Request and result',exact:true}).count(),0);
     assert.doesNotMatch(await p.locator('body').innerText(),/Saved today|Old tomorrow text|Archived tomorrow/);
     assert.equal(layoutReads.length,layout?1:0);
   } finally {await context.close();}
 });
}

test('a late layout denial remains scoped to the request that initiated the read',async()=>{
 const started=Promise.withResolvers(), release=Promise.withResolvers();
 const other=structuredClone(fixture.record);
 other.metadata.request_id='00000000-0000-4000-8000-000000000100';
 other.response_payload.data.summary='An independent request answer';
 const {page:p,context}=await pageFor('en','light',1440,{
   ...siteFixture(),search:'?stage=tomorrow',deniedLayout:true,alternateRecord:other,
   waitForLayout:()=>{started.resolve();return release.promise;},
 });
 try {
   await started.promise;
   await p.evaluate(id=>{
     window.history.pushState(null,'','/requests/'+id);
     window.dispatchEvent(new PopStateEvent('popstate'));
   },other.metadata.request_id);
   const answer=p.locator('.trace-summary-grid').getByText('An independent request answer');
   await answer.waitFor();
   const refusal=p.waitForResponse(response=>response.url().endsWith('/layout')&&response.status()===403);
   release.resolve();
   await refusal;
   assert.equal(await answer.isVisible(),true);
   assert.equal(await p.getByText('Access to this layout was revoked').count(),0);
 } finally {release.resolve();await context.close();}
});

const refocus = page => page.evaluate(()=>window.dispatchEvent(new Event('visibilitychange')));
const requestPath = '/admin/v1/requests/'+fixture.id;

test('a masked call-list page revokes an already loaded result view and a deliberate check fetches it fresh',async()=>{
 const data=siteFixture();
 let revoke=false,denyDetail=false,laterPages=0;
 const {page:p,context}=await pageFor('en','light',1440,{
   ...data,search:'?tab=evidence',
   detailFault:()=>denyDetail?403:undefined,
   callList:cursor=>{
     if(cursor){laterPages++;return {fault:500};}
     return revoke?{items:data.calls.map(call=>({...call,site_access_denied:true,input_preview:''})),next_cursor:'more'}:
       {items:data.calls,next_cursor:null};
   },
 });
 try {
   await p.getByRole('heading',{name:'Classification and site execution'}).waitFor();
   assert.match(await p.locator('.trace-summary-grid').innerText(),/Saved today/);
   revoke=true;
   await refocus(p);
   await p.getByRole('alert').filter({hasText:/Access to this site record was revoked/}).waitFor();
   assert.equal(laterPages,0);
   assert.equal(await p.locator('.trace-summary-grid,.trace-response').count(),0);
   assert.doesNotMatch(await p.locator('body').innerText(),/Saved today/);
   denyDetail=true;
   const denied=p.waitForResponse(response=>new URL(response.url()).pathname===requestPath&&response.status()===403);
   await p.getByRole('button',{name:'Check access again'}).click();
   await denied;
   await p.getByRole('alert').filter({hasText:/Access to this site record was revoked/}).waitFor();
   assert.equal(await p.locator('.trace-summary-grid,.trace-response').count(),0);
   assert.equal(new URL(p.url()).searchParams.get('tab'),'evidence');
   denyDetail=false;
   revoke=false;
   const fresh=p.waitForResponse(response=>new URL(response.url()).pathname===requestPath&&response.ok());
   await p.getByRole('button',{name:'Check access again'}).click();
   await fresh;
   await p.locator('.trace-summary-grid').getByText(/Saved today/).waitFor();
 } finally {await context.close();}
});

for(const layout of [false,true]) {
 test(`an authoritative request 404 removes ${layout?'an already open layout':'cached verified plain text'}`,async()=>{
   let expired=false;
   const {page:p,context}=await pageFor('en','light',1440,{
     ...siteFixture(),search:layout?'?stage=tomorrow':'?stage=today',
     detailFault:()=>expired?404:undefined,
   });
   try {
     if(layout)await p.frameLocator('.stage-inspect iframe').getByRole('heading',{name:'归档雨量计页面'}).waitFor();
     else await p.getByRole('region',{name:'Historical replay'}).getByText('saved radar').waitFor();
     expired=true;
     const missing=p.waitForResponse(response=>new URL(response.url()).pathname===requestPath&&response.status()===404);
     await refocus(p);
     await missing;
     await p.getByRole('alert').filter({hasText:'This request is no longer available'}).waitFor();
     assert.equal(await p.locator('.trace-summary-grid,.stage-inspect,iframe').count(),0);
     assert.doesNotMatch(await p.locator('body').innerText(),/Saved today|Archived tomorrow/);
   } finally {await context.close();}
 });
}

for(const expired of [false,true]) {
 test(`a layout 404 rechecks whether the request is ${expired?'expired':'still retained'}`,async()=>{
   let detailReads=0;
   const {page:p,context}=await pageFor('en','light',1440,{
     ...siteFixture(),search:'?stage=tomorrow',missingLayout:true,
     detailFault:()=>++detailReads>1&&expired?404:undefined,
   });
   try {
     if(expired) {
       await p.getByRole('alert').filter({hasText:'This request is no longer available'}).waitFor();
       assert.equal(await p.locator('.trace-summary-grid,.stage-inspect').count(),0);
     } else {
       await p.getByRole('alert').filter({hasText:'This archived layout is missing'}).waitFor();
       await p.getByRole('tab',{name:'Markdown preview'}).click();
       await p.getByRole('heading',{name:'Archived tomorrow'}).waitFor();
     }
     assert.ok(detailReads>1);
   } finally {await context.close();}
 });
}

test('a layout 404 supersedes a successful detail response held from before expiry',async()=>{
 let expired=false,holdNextDetail=false;
 const oldStarted=Promise.withResolvers(), releaseOld=Promise.withResolvers(), releaseExpired=Promise.withResolvers();
 const isDetail=response=>new URL(response.url()).pathname===requestPath;
 const {page:p,context}=await pageFor('en','light',1440,{
   ...siteFixture(),search:'?stage=today',missingLayout:true,
   detailFault:()=>expired?404:undefined,
   waitForDetail:fault=>{
     if(fault===404)return releaseExpired.promise;
     if(holdNextDetail){holdNextDetail=false;oldStarted.resolve();return releaseOld.promise;}
   },
 });
 try {
   await p.getByRole('region',{name:'Historical replay'}).getByText('saved radar').waitFor();
   holdNextDetail=true;
   await refocus(p);
   await oldStarted.promise;
   expired=true;
   await p.getByRole('tab',{name:/Guangzhou forecast.*Day 2/}).click();
   await p.getByRole('alert').filter({hasText:'This archived layout is missing'}).waitFor();

   const oldSuccess=p.waitForResponse(response=>isDetail(response)&&response.ok());
   const freshMissing=p.waitForResponse(response=>isDetail(response)&&response.status()===404);
   releaseOld.resolve();
   await oldSuccess;
   releaseExpired.resolve();
   await freshMissing;
   await p.getByRole('alert').filter({hasText:'This request is no longer available'}).waitFor();
   assert.equal(await p.locator('.trace-summary-grid,.stage-inspect').count(),0);
   assert.equal(await p.getByRole('tab',{name:'Request and result',exact:true}).count(),0);
   assert.doesNotMatch(await p.locator('body').innerText(),/Saved today|Archived tomorrow/);
 } finally {
   releaseOld.resolve();releaseExpired.resolve();
   await context.close();
 }
});

test('a non-authorization error does not hide the verified site result already saved in the receipt',async()=>{
 const {page:p,context,layoutReads}=await pageFor('en','light',1440,{...siteFixture(),search:'?stage=today',failedSpan:'today'});
 try {
   await p.getByRole('region',{name:'Historical replay'}).getByText('saved radar').waitFor();
   assert.match(await p.locator('.trace-summary-grid').innerText(),/Saved today/);
   assert.deepEqual(layoutReads,[]);
 } finally {await context.close();}
});

test('an unavailable layout with complete archived HTML shows its reason and retains source and Markdown',async()=>{
 const data=siteFixture();
 Object.assign(data.payloads.tomorrow.replay[0],{layout_state:'unavailable',reason:'site_archive_unavailable'});
 const {page:p,context,layoutReads}=await pageFor('en','light',1440,{...data,search:'?stage=tomorrow'});
 try {
   const preview=p.getByRole('region',{name:'Historical replay'});
   await preview.getByRole('heading',{name:'Archived tomorrow'}).waitFor();
   assert.match(await preview.innerText(),/Page layout unavailable\. Archived HTML and Markdown are still available\./);
   assert.equal(await preview.getByRole('tab',{name:'Page layout'}).count(),0);
   await preview.getByRole('tab',{name:'Page source'}).click();
   assert.match(await preview.getByText('<article>Tomorrow HTML</article>').innerText(),/Tomorrow HTML/);
   assert.deepEqual(layoutReads,[]);
 } finally {await context.close();}
});

for (const variant of ['legacy','modern','segments']) test(`a classified ${variant} snippet shows its exact retained projection and a separate full result`,async()=>{
 const data=siteFixture();
 data.record.metadata={...data.record.metadata,origin:'business',operation:'summary'};
 const [today,tomorrow]=data.record.response_payload.data.queries;
 const source={span_id:'snippet-source',stage:'source',status:'success',parent_id:null,start_offset_ms:35,duration_ms:10};
 data.record.spans.push(source);
 data.record.response_payload={...data.record.response_payload,data:{summary:'Weather answer',sources:[],citations:[]}};
 data.payloads[source.span_id]={span:source,input:{candidate_id:'c-snippet',source_id:'s-snippet',url:today.result.url},output:{segments:1},replay:[]};
 const projection={material_id:'exact-snippet',call_id:'tomorrow',kind:'webpage',state:'complete',
   url:today.result.url,source_id:'s-snippet',media_type:'text/markdown',
   body:'# Retained title\n\nBody limit',markdown:'# Retained title\n\nBody limit',text:'Retained title\n\nBody limit'};
 const canonical={...projection,material_id:'canonical-forecast',material_role:'site_result',
   body:'# Complete archived forecast',markdown:'# Complete archived forecast',text:'Complete archived forecast'};
 const legacy={...projection};
 for(const key of ['body','markdown','text'])legacy[key]+='\n\nTail beyond saved body limit';
 data.payloads.tomorrow.replay=variant==='legacy'?[legacy]:variant==='modern'?
   [canonical,{...projection,material_role:'source_projection'}]:[canonical];
 data.evidence.sites=[{page_id:tomorrow.page_id,status:'complete',result:tomorrow}];
 data.evidence.candidates=[{candidate_id:'c-snippet',source_id:'s-snippet',title:'Forecast snippet',
   url:today.result.url,material:'search_snippet',snippet_preview:'Unretained candidate preview',hits:[{call_id:tomorrow.call_id}],
   lengths:{text:{retained:projection.text.length}}}];
 if(variant!=='legacy')data.evidence.segments=[{
   source_id:'s-snippet',segment_id:'p1',start_char:0,end_char:projection.text.length,text_preview:projection.text,
 }];
 const {page:p,context,layoutReads}=await pageFor('en','light',1440,{...data,search:'?stage=snippet-source'});
 try {
   const snippet=p.locator('.final-snippet');
   await snippet.getByText(/Retained title/).waitFor();
   assert.match(await snippet.innerText(),/Body limit/);
   assert.match(await snippet.innerText(),/Final search snippet/);
   assert.equal(await p.locator('.stage-inspect iframe').count(),0);
   assert.doesNotMatch(await p.locator('.stage-inspect').innerText(),/Complete archived forecast|Unretained candidate preview|Tail beyond saved body limit/);
   await p.getByRole('tab',{name:/Guangzhou forecast.*Day 2/}).click();
   const full=p.getByRole('region',{name:'Historical replay'});
   await full.getByText(variant==='legacy'?'Old tomorrow text':'Complete archived forecast').waitFor();
   assert.doesNotMatch(await full.innerText(),/Retained title|Body limit/);
   assert.deepEqual(layoutReads,[]);
   if(variant==='modern'){
     await p.evaluate(()=>{
       const url=new URL(location.href);
       url.searchParams.set('candidate','c-snippet');
       url.searchParams.set('segment','p1');
       window.history.pushState(null,'',url);
       window.dispatchEvent(new PopStateEvent('popstate'));
     });
     const sheet=p.locator('.inspect-sheet');
     const marked=sheet.locator('.original-range mark');
     await marked.waitFor();
     assert.match(await marked.innerText(),/Retained title[\s\S]*Body limit/);
     assert.doesNotMatch(await sheet.innerText(),/Complete archived forecast/);
   }
 } finally {await context.close();}
});

test('synthesis strategy and passage labels are localized while raw model exchange remains available',async()=>{
 const {page:p,context}=await pageFor();
 try{
   await stage(p,'synthesis');
   const text=await p.locator('.stage-inspect').innerText();
   assert.ok(text.includes('总结方式')&&text.includes('原文一次性总结')&&text.includes('段落分析结果'));
   assert.ok(!text.includes('whole_sources'));
   await p.getByRole('tab',{name:'模型输入',exact:true}).waitFor();
   const replay=p.getByRole('region',{name:'历史回放'});
   assert.equal(await replay.locator('pre').count(),0);
   await replay.getByText('rainfall',{exact:true}).waitFor();
   await replay.getByText('原始模型请求',{exact:true}).click();
   assert.match(await replay.locator('pre').innerText(),/messages/);
   await p.getByRole('tab',{name:'模型输出',exact:true}).click();
   assert.equal(await replay.locator('pre').count(),0);
   await replay.getByText('记录降水。',{exact:true}).waitFor();
   await replay.getByText('原始模型响应',{exact:true}).click();
   assert.match(await replay.locator('pre').innerText(),/choices/);
 }finally{await context.close();}
});

function modelTraceFixture() {
 const record=structuredClone(fixture.record),payloads={},calls=[];
 record.spans=[];
 function add(id,stage,input,output,status='success',wireResult=output){
   const span={span_id:id,stage,status,start_offset_ms:record.spans.length*10,duration_ms:8,parent_id:null};
   const name='oas_'+stage;
   record.spans.push(span);
   payloads[id]={span,input,output,diagnostics:{call_id:id},replay:[{
     kind:'model',state:'complete',material_id:'material-'+id,call_id:id,task:stage,
     model_input:{model:'Model',messages:[{role:'user',content:JSON.stringify(input)}],
       tools:[{type:'function',function:{name,parameters:{additionalProperties:false}}}]},
     model_output:{choices:[{finish_reason:status==='error'?'length':'tool_calls',message:{tool_calls:[{
       type:'function',function:{name,arguments:JSON.stringify({result:wireResult})}}]}}]},
   }]};
   calls.push({...fixture.calls[0],span_id:id,call_id:id,stage,status,kind:'model',endpoint_name:'Model'});
 }
 const search={id:'forecast',name:'城市预报',url:'https://forecast.example/',fields:[{key:'zip',label:'目的地邮编',required:true,type:'text'}]};
 const input={query:'查两地的气温',region:'广州',pages:[search,{id:'news',name:'天气新闻',url:'https://news.example/'}]};
 const group=zip=>({mode:'query',parameters:{zip},constraints:{date:'2026-12-04'},requested_outputs:['最高气温']});
 const output={pages:[{page_id:'news',applicable:false,reason:'只提供新闻',queries:[]},
   {page_id:'forecast',applicable:true,reason:'可按邮编查预报',queries:[group('10001'),group('94103')]}]};
 add('plan','site_plan',input,output);
 const browser={query:input.query,page_title:search.name,parameters:{zip:'10001'},observation:{
   controls:[{ref:'doc:4',label:'输入邮编',type:'text'}],results:[{ref:'doc:8',text:'最高气温为 21°C'}]}};
 add('fill','site_step',browser,{actions:[{action:'fill',ref:'doc:4',value:'10001'}],parameter_refs:{zip:'doc:4'}});
 add('finish','site_step',browser,{action:{action:'finish'},facts:[{field:'date',value:'2026-12-04',ref:'old:8'}],content_refs:['doc:8','old:8']});
 add('bad','site_plan',input,{code:'MODEL_FORMAT_INVALID'},'error');
 return {record,payloads,calls,evidence:{sites:[],candidates:[]}};
}

test('page planning shows per-site decisions and every parameter group before raw model data',async()=>{
 const {page:p,context}=await pageFor('zh','light',1440,{...modelTraceFixture(),search:'?stage=plan'});
 try{
   const panel=p.getByRole('region',{name:'阶段详情'}), selected=panel.locator('.trace-decision').filter({hasText:'可按邮编查预报'});
   await selected.getByText('已选用').waitFor();
   assert.match(await selected.innerText(),/城市预报/);
   assert.equal(await selected.getByText('目的地邮编',{exact:true}).count(),2);
   assert.deepEqual(await selected.locator('.trace-query-group').allInnerTexts().then(groups=>groups.map(v=>v.match(/10001|94103/)[0])),['10001','94103']);
   const excluded=panel.locator('.trace-decision').filter({hasText:'天气新闻'});
   assert.match(await excluded.innerText(),/不适用[\s\S]*只提供新闻/);
   assert.doesNotMatch(await panel.innerText(),/additionalProperties|page_id|\[object Object\]/);
   await panel.getByText('技术诊断',{exact:true}).click();
   const replay=panel.getByRole('region',{name:'历史回放'});
   await replay.getByText('目的地邮编',{exact:true}).waitFor();
   await replay.getByRole('tab',{name:'模型输出',exact:true}).click();
   await replay.getByText('判断适用',{exact:true}).waitFor();
   assert.equal(await replay.locator('pre').count(),0);
   await replay.getByText('原始模型响应',{exact:true}).click();
   assert.match(await replay.locator('pre').innerText(),/oas_site_plan/);
 }finally{await context.close();}
});

test('browser action references resolve to the chosen control and result only in their own observation',async()=>{
 const {page:p,context}=await pageFor('en','dark',390,{...modelTraceFixture(),search:'?stage=fill'});
 try{
   const panel=p.getByRole('region',{name:'Stage details'});
   const action=panel.locator('.trace-action-row');
   await action.getByText('Fill',{exact:true}).waitFor();
   assert.match(await action.innerText(),/输入邮编[\s\S]*10001/);
   assert.equal(await panel.locator('pre').count(),0);
   await panel.getByRole('tablist',{name:'Stage executions'}).getByRole('tab').nth(1).click();
   await panel.getByText('Extract results',{exact:true}).waitFor();
   assert.equal(await panel.getByText('最高气温为 21°C',{exact:true}).count(),1);
   await panel.getByText('No content recorded for this reference').waitFor();
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await stage(p,'site_plan');
   await panel.getByRole('tablist',{name:'Stage executions'}).getByRole('tab').last().click();
   await panel.getByText('MODEL_FORMAT_INVALID',{exact:true}).waitFor();
   assert.equal(await panel.getByText('Selected',{exact:true}).count(),0);
   await panel.getByText('Technical diagnostics',{exact:true}).click();
   await panel.getByRole('tab',{name:'Model output',exact:true}).click();
   await panel.getByText('The model output was truncated.').waitFor();
 }finally{await context.close();}
});

for(const language of ['zh','en'])for(const theme of ['light','dark']){
 test('execution and inline replay support '+language+' '+theme+' at narrow width',async()=>{
   const {page:p,context}=await pageFor(language,theme,390);
   try{
     await stage(p,'materials');
     await p.locator('.stage-inspect iframe').waitFor();
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
     assert.equal(await p.locator('html').getAttribute('data-theme'),theme);
     const tabs=p.getByRole('tablist',{name:language==='zh'?'网页材料':'Webpage materials',exact:true}).getByRole('tab');
     await tabs.nth(0).focus();await p.keyboard.press('ArrowRight');
     await p.waitForFunction(()=>location.search.includes('read-station') && document.querySelectorAll('.execution-tab-list')[0]?.querySelectorAll('[role="tab"]')[1]?.getAttribute('aria-selected')==='true');
     assert.equal(await tabs.nth(1).getAttribute('aria-selected'),'true');
     if(process.env.OAS_TRACE_SCREENSHOTS){
       await mkdir('artifacts/trace-review',{recursive:true});
       await p.screenshot({path:'artifacts/trace-review/narrow-'+language+'-'+theme+'.png',fullPage:true});
     }
   }finally{await context.close();}
 });
}


for(const [language,theme,width] of [['zh','light',1440],['en','dark',390]])test('script query stages show readable results and one diagnostics entry '+language,async()=>{
 const data=modelTraceFixture(),values={city:'广州',date:'2026-12-06',time_period:'夜间'};
 for(const [id,stage,output] of [['collect','site_collect',{region_refs:['internal:1','internal:2'],reason:'已选取广州夜间预报区',max_records:null}],['answer','site_answer',{supported:true,answer:'广州夜间气温23°C，风力小于3级。',scope:'仅本次夜间预报',missing:[],conditions:[{field:'city',value:'广州'}],outputs:[{name:'夜间气温'}],citations:['internal-document:0']}]]){
  const span={span_id:id,stage,status:'success',duration_ms:10,start_offset_ms:100,parent_id:null};data.record.spans.push(span);data.payloads[id]={span,input:{query:'查看广州今天夜间的天气',page_title:'城市预报',parameters:{city:'广州'},constraints:values},output,diagnostics:{},replay:[]};
 }
 const {page:p,context}=await pageFor(language,theme,width,{...data,search:'?stage=answer'});
 try{const panel=p.getByRole('region',{name:language==='zh'?'阶段详情':'Stage details'});await panel.getByRole('heading',{name:language==='zh'?'AI 回答':'AI answer',exact:true}).waitFor();assert.match(await panel.innerText(),/23°C/);assert.doesNotMatch(await panel.innerText(),/supported|missing \(0\)|outputs \(1\)|conditions \(1\)|scope|internal-document|region refs|max records/);assert.equal(await panel.locator('pre').count(),0);await panel.getByText(language==='zh'?'技术诊断':'Technical diagnostics',{exact:true}).click();await panel.getByText(language==='zh'?'原始执行载荷':'Raw execution payload',{exact:true}).click();assert.match(await panel.locator('pre').innerText(),/internal-document:0/);await p.locator('.stage-list [data-stage=site_collect]').click();await panel.getByText('已选取广州夜间预报区',{exact:true}).waitFor();assert.doesNotMatch(await panel.innerText(),/internal:1|region refs|max records|—/);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}finally{await context.close();}
});


for(const [reason,notice] of [['character_limit','正文超过10万字符'],['model_context','整页回答请求超出所配置模型的输入预算']])test('optional region selection explains its trigger '+reason,async()=>{
 const data=modelTraceFixture(),span={span_id:'conditional-collect',stage:'site_collect',status:'success',start_offset_ms:100,duration_ms:5,parent_id:null};data.record.spans.push(span);data.payloads[span.span_id]={span,input:{query:'查看广州夜间天气',parameters:{city:'广州'},selection_trigger:{reason,page_characters:100001,character_limit:100000}},output:{region_refs:['ref1'],reason:'选择目标预报区'},diagnostics:{},replay:[]};
 const {page:p,context}=await pageFor('zh','light',1440,{...data,search:'?stage='+span.span_id});try{await p.getByRole('region',{name:'阶段详情'}).getByText(new RegExp(notice)).waitFor();assert.doesNotMatch(await p.getByRole('region',{name:'阶段详情'}).innerText(),/selection_trigger|character_limit|model_context/);}finally{await context.close();}
});
test('direct whole-page answers do not create a region-selection stage',async()=>{
 const data=modelTraceFixture(),span={span_id:'direct-answer',stage:'site_answer',status:'success',start_offset_ms:100,duration_ms:5,parent_id:null};data.record.spans=[span];data.payloads={[span.span_id]:{span,input:{query:'广州夜间天气',parameters:{city:'广州'},collection:{selection_mode:'full_page'}},output:{supported:true,answer:'广州夜间23°C',scope:'当日预报',missing:[]},diagnostics:{},replay:[]}};
 const {page:p,context}=await pageFor('zh','light',1440,{...data,calls:[],search:'?stage='+span.span_id});try{await p.getByText('平台直接读取完整网页正文后核对回答。',{exact:true}).waitFor();assert.equal(await p.locator('.stage-list [data-stage=site_collect]').count(),0);}finally{await context.close();}
});
