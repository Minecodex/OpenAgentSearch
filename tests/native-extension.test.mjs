import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const nativeBackground=readFileSync(new URL('../apps/browser-worker/src/native/background.js',import.meta.url),'utf8');
const nativeResources=readFileSync(new URL('../apps/browser-worker/src/native/resources.js',import.meta.url),'utf8');
function searchHomeFixture(next,debug=false){
 const home='http://fixture.test',activity=[],logs=[],reloadTimes=[],hooks={};
 const event=key=>({addListener:f=>{hooks[key]=f;}});
 const request=requestId=>({tabId:7,type:'main_frame',url:home+'/',requestId});
 const identity={webdriver:false,page_webdriver:false};
 let now=0,updated=false,reloads=0;
 const state=()=>({document:'old-private-id',url:home+'/',tab:home+'/',complete:true,tabComplete:true,ready:true,...next(now,reloads)});
 const context=vm.createContext({URL,Map,Set,OAS_NATIVE_DEBUG:debug,OAS_ALLOWED_HOSTS:['fixture.test'],
  Date:class extends Date{static now(){return now;}},setTimeout:(resume,delay)=>{now+=delay;resume();},
  console:{log:(...args)=>logs.push(args.join(' ')),error:(...args)=>logs.push(args.join(' '))},
  recordCapture:()=>activity.push('capture'),
  browser:{runtime:{getURL:path=>'moz-extension://fixture/'+path,connectNative:()=>({onMessage:{addListener(){}}})},
    webRequest:{onBeforeRequest:event('before'),onHeadersReceived:event('headers'),onErrorOccurred:event('error')},tabs:{
    create:async()=>({id:7}),update:async()=>{updated=true;activity.push('update');},
    get:async()=>{if(state().fail==='tab')throw Error('temporary tab read failure');return {url:state().tab,status:state().tabComplete?'complete':'loading'};},
    reload:async()=>{reloads++;reloadTimes.push(now);activity.push('reload');},
    sendMessage:async(_tab,{op})=>{
      const row=state();
      if(updated&&row.fail===op)throw Error('Could not establish connection');
      if(op==='state'){
        if(updated&&row.startDuringStamp)hooks.before(request(row.startDuringStamp));
        if(updated&&row.httpDuringStamp){
          if(!row.responseId)hooks.before(request('http'));
          hooks.headers({...request(row.responseId||'http'),statusCode:row.httpDuringStamp,responseHeaders:[]});
        }
        return {...identity,document_id:updated?(row.stamp||row.document):'old-private-id',ready:row.complete?'complete':'interactive',url:row.url};
      }
      assert.equal(op,'form');return {...identity,document_id:row.document,ready:row.ready,denied:row.denied};
    }
  }}});
 vm.runInContext(nativeResources+'\nconst capture=startCapture; startCapture=(...args)=>{recordCapture();return capture(...args);};\n'+nativeBackground,context);
 return {activity,logs,reloadTimes,now:()=>now,open:budget=>vm.runInContext('(command,args)=>oasDefaultController.run({...command,op:"home",args})',context)({expires:now+budget},{engine:'baidu',home})};
}

test('search homepage reloads a retained ready document once, with fresh capture, and still requires a new document',async()=>{
 const recovered=searchHomeFixture((_now,reloads)=>reloads?{document:'replacement'}:{},true);
 assert.equal((await recovered.open(1000)).document_id,'replacement');
 assert.deepEqual(recovered.activity,['capture','update','capture','reload']);
 assert.ok(recovered.logs.length);assert.doesNotMatch(recovered.logs.join(' '),/fixture\.test|old-private-id|replacement/);
 const stuck=searchHomeFixture(()=>({}));await assert.rejects(stuck.open(1000),/UPSTREAM_TIMEOUT/);
 assert.deepEqual(stuck.activity,['capture','update','capture','reload']);assert.equal(stuck.now(),1000);
});

test('fresh or transitioning homepage documents do not cause a second request',async()=>{
 for(const firstFreshAt of [0,50]){
   const normal=searchHomeFixture(now=>({document:now>=firstFreshAt?'new':'old-private-id'}));
   assert.equal((await normal.open(1000)).document_id,'new');assert.deepEqual(normal.activity,['capture','update']);assert.deepEqual(normal.logs,[]);
 }
});

test('homepage recovery respects exact URLs, document identity, readiness, risk controls and the existing deadline',async()=>{
 const denied=searchHomeFixture(()=>({denied:true,ready:false}));
 await assert.rejects(denied.open(1000),/ENDPOINT_RISK_CONTROL/);assert.deepEqual(denied.activity,['capture','update']);
 const leaving=searchHomeFixture(now=>now<150?{url:'http://fixture.test/challenge',tab:'http://fixture.test/challenge',denied:true,ready:false}:{document:'new'});
 assert.equal((await leaving.open(1000)).document_id,'new');assert.deepEqual(leaving.activity,['capture','update']);
 for(const state of [{url:'http://fixture.test/search'}, {tab:'http://fixture.test/?q=other'},
   {stamp:'replacement'}, {complete:false}, {tabComplete:false}, {ready:false}]){
   const blocked=searchHomeFixture(()=>state);await assert.rejects(blocked.open(1000),/UPSTREAM_TIMEOUT/);
   assert.deepEqual(blocked.activity,['capture','update']);
 }
 const short=searchHomeFixture(()=>({}));await assert.rejects(short.open(25),/UPSTREAM_TIMEOUT/);
 assert.deepEqual(short.activity,['capture','update']);assert.equal(short.now(),25);
});

test('a search risk response arriving during the document check cannot be cleared by homepage recovery',async()=>{
 const denied=searchHomeFixture(now=>now>=150?{httpDuringStamp:403}:{});
 await assert.rejects(denied.open(1000),/ENDPOINT_RISK_CONTROL/);
 assert.deepEqual(denied.activity,['capture','update']);
});

test('an in-flight or redirecting homepage request keeps its response listener until its delayed denial',async()=>{
 for(const [intermediate,denial] of [[null,403],[302,429]]){
   const transition=searchHomeFixture(now=>{
     if(now===150)return {startDuringStamp:'primary',httpDuringStamp:intermediate,responseId:'primary'};
     if(now===300)return {httpDuringStamp:denial,responseId:'primary'};
     return {};
   });
   await assert.rejects(transition.open(1000),/ENDPOINT_RISK_CONTROL/);
   assert.deepEqual(transition.activity,['capture','update']);
 }
 const pending=searchHomeFixture(now=>now===150?{startDuringStamp:'loading'}:{});
 await assert.rejects(pending.open(500),/UPSTREAM_TIMEOUT/);assert.deepEqual(pending.activity,['capture','update']);
});

test('failed homepage observations and new main responses each restart the complete stability interval',async()=>{
 for(const operation of ['form','tab','state']){
   const interrupted=searchHomeFixture((now,reloads)=>reloads?{document:'new'}:
     now>=50&&now<=150?{fail:operation}:{});
   assert.equal((await interrupted.open(1000)).document_id,'new');
   assert.deepEqual(interrupted.reloadTimes,[350]);
 }
 const network=searchHomeFixture((now,reloads)=>{
   if(reloads)return {document:'new'};
   if(now===100||now===200)return {startDuringStamp:'doc'+now,httpDuringStamp:200,responseId:'doc'+now};
   if(now===300)return {httpDuringStamp:204,responseId:'doc200'};
   return {};
 });
 assert.equal((await network.open(1000)).document_id,'new');
 assert.deepEqual(network.reloadTimes,[450]);
});
const siteBackground = ['site-freshness.js','site-background.js'].map(name =>
  readFileSync(new URL('../apps/browser-worker/src/native/'+name,import.meta.url),'utf8')).join('\n');

test('query-node reads survive navigation receiver loss within the same deadline while actions and permanent failures stay single attempts',async()=>{
 let mode='navigate',calls=0,now=0;
 const event={addListener(){}};
 const context=vm.createContext({URL,Date,browser:{runtime:{onMessage:event},webRequest:{onBeforeRequest:event,onHeadersReceived:event,onCompleted:event}},
  poll:async(command,read)=>{while(now<command.expires){const value=await read();if(value)return value;now+=50;}throw Error('UPSTREAM_TIMEOUT');},
  message:async()=>{
   calls++;
   if(mode==='permanent')throw Error('Unexpected DOM failure');
   if(mode==='human'&&calls>1)throw Error('SITE_LOGIN_REQUIRES_USER');
   if(mode==='denied')vm.runInContext('oasSiteStatus.set(7,403)',context);
   if(mode!=='navigate'||calls<=2)throw Error('Could not establish connection. Receiving end does not exist.');
   return {value:{generation:'new',text:'current material'}};
  }});
 vm.runInContext(siteBackground+'\noasSiteTab=7;',context);
 const call=vm.runInContext('oasSiteBackground',context);
 for(const method of ['url','inspect','read','exists','value']){
  calls=0;now=0;mode='navigate';const command={op:'site_node_dom',expires:200};
  assert.equal((await call(command,{method})).value.generation,'new');assert.equal(calls,3);assert.equal(command.expires,200);assert.equal(now,100);
 }
 calls=0;now=0;mode='lost';await assert.rejects(call({op:'site_node_dom',expires:100},{method:'read'}),/UPSTREAM_TIMEOUT/);assert.equal(now,100);assert.equal(calls,2);
 for(const method of ['locate','setValue','select']){calls=0;now=0;await assert.rejects(call({op:'site_node_dom',expires:200},{method}),/Receiving end/);assert.equal(calls,1);assert.equal(now,0);}
 calls=0;now=0;mode='permanent';await assert.rejects(call({op:'site_node_dom',expires:200},{method:'inspect'}),/SITE_NODE_OBSERVATION_FAILED/);assert.equal(calls,1);
 calls=0;now=0;mode='human';await assert.rejects(call({op:'site_node_dom',expires:200},{method:'read'}),/SITE_LOGIN_REQUIRES_USER/);assert.equal(calls,2);
 calls=0;now=0;mode='denied';await assert.rejects(call({op:'site_node_dom',expires:200},{method:'read'}),/ACCESS_DENIED/);assert.equal(calls,1);
});

test('private auth observation survives receiver replacement while permanent failures and uncertain actions remain single attempts',async()=>{
  let mode='change',reads=0,acts=0;
  const event={addListener(){}};
  const context=vm.createContext({URL,Date,browser:{runtime:{onMessage:event},webRequest:{onBeforeRequest:event,onHeadersReceived:event,onCompleted:event},
      tabs:{query:async()=>[{id:7,status:'complete'}]}},
    poll:async(_command,inspect)=>{for(let i=0;i<4;i++){const result=await inspect();if(result)return result;}throw Error('UPSTREAM_TIMEOUT');},
    message:async(_tab,op)=>{
      if(op==='site_auth_act'){acts++;throw Error('Message manager disconnected');}
      if(op==='site_auth_document')return {document_id:'new',ready:'interactive'};
      assert.equal(op,'site_auth_observe');reads++;
      if(mode==='broken')throw Error('BROWSER_FAILED');
      if(mode==='lost'||reads===2)throw Error('Could not establish connection. Receiving end does not exist.');
      return {document_id:reads===1?'old':'new',origin:'https://fixture.invalid',model:{controls:[]}};
    }});
  vm.runInContext(siteBackground,context);
  vm.runInContext('oasSiteTab=7;oasSiteManual=true',context);
  const call=vm.runInContext('oasSiteBackground',context);
  assert.equal((await call({op:'site_auth_observe'},{})).document_id,'new');
  assert.equal(reads,3);
  mode='broken';reads=0;await assert.rejects(call({op:'site_auth_observe'},{}),/BROWSER_FAILED/);assert.equal(reads,1);
  mode='lost';reads=0;await assert.rejects(call({op:'site_auth_observe'},{}),/UPSTREAM_TIMEOUT/);assert.equal(reads,4);
  await assert.rejects(call({op:'site_auth_act'},{kind:'submit'}),/disconnected/);assert.equal(acts,1);
});
test('human frames retry only navigation receiver loss and discard pixels captured across document generations',async()=>{
  const event={addListener(){}},tab={id:9,status:'complete'};let attempt=0,captures=0,mode='navigate';
  const context=vm.createContext({URL,Date,browser:{runtime:{onMessage:event},webRequest:{onBeforeRequest:event,onHeadersReceived:event,onCompleted:event},tabs:{
    query:async()=>[tab],captureTab:async()=>{captures++;return mode==='navigate'&&attempt===2?'old-pixels':'fresh-pixels';}}},
    poll:async(_cmd,read)=>{for(let i=0;i<4;i++){attempt++;const v=await read();if(v)return v;}throw Error('UPSTREAM_TIMEOUT');},
    message:async(_tab,op)=>{
      if(mode==='broken')throw Error('BROWSER_FAILED');
      if(attempt<=1)throw Error('Message manager disconnected');
      if(op==='site_auth_document')return {document_id:'new',ready:'complete',viewport:{width:1440,height:1000}};
      return {document_id:attempt===2?'old':'new',ready:'complete',viewport:{width:1440,height:1000}};
    }});
  vm.runInContext(siteBackground,context);
  vm.runInContext('oasSiteTab=9;oasSiteManual=true',context);const call=vm.runInContext('oasSiteBackground',context);
  const frame=await call({op:'site_frame'},{});
  assert.equal(frame.frame,'fresh-pixels');assert.equal(frame.document_id,'new');assert.equal(captures,2);
  mode='broken';attempt=0;await assert.rejects(call({op:'site_frame'},{}),/BROWSER_FAILED/);assert.equal(attempt,1);
});

test('a failed opening document returns a load error while earlier aborts and subresources leave the new site usable',async()=>{
  const url='https://example.test/search',hooks={};let mode='failed',observations=0;
  const event=name=>({addListener:f=>{hooks[name]=f;}});
  const signal=(event,id,type,source,error)=>hooks[event]({tabId:7,requestId:id,type,url:source,error,timeStamp:Date.now()});
  const context=vm.createContext({URL,Date,safeURL:()=>true,Set,Map,
    browser:{runtime:{onMessage:event('message')},webRequest:{onBeforeRequest:event('start'),onHeadersReceived:event('headers'),onCompleted:event('end'),onErrorOccurred:event('error')},
      tabs:{get:async()=>({url}),update:async()=>{
        signal('start','intended','main_frame',url);
        if(mode==='failed')signal('error','intended','main_frame',url,'NS_ERROR_NET_RESET');
        else if(mode==='abort-before')signal('error','intended','main_frame',url,'NS_BINDING_ABORTED');
        else{
          signal('start','successor','main_frame',url);
          signal('error','intended','main_frame',url);
          signal('error','old','main_frame',url);
          signal('start','panel','sub_frame',url+'/panel');signal('error','panel','sub_frame',url+'/panel');
        }
      }}},
    poll:async(_command,inspect)=>{if(mode==='abort-before'){
      assert.equal(await inspect(),null);
      signal('start','new','main_frame',url);mode='success';
    }const result=await inspect();if(!result)throw Error('unclassified timeout');return result;},
    message:async(_tab,op)=>{if(op==='state')return {document_id:'old'};observations++;if(mode==='failed'||mode==='abort-before')throw Error('missing content script');
      return {document_id:'new',ready:'complete',controls:[],results:[{ref:'a',text:'result'}]};}});
  vm.runInContext(siteBackground,context);
  vm.runInContext('oasSiteTab=7',context);
  const call=vm.runInContext('oasSiteBackground',context);
  await assert.rejects(call({op:'site_open'},{url}),/SITE_QUERY_FAILED/);
  assert.equal(observations,0);
  mode='success';signal('start','old','main_frame',url);
  assert.equal((await call({op:'site_open'},{url})).document_id,'new');
  mode='abort-before';
  assert.equal((await call({op:'site_open'},{url})).document_id,'new');
});

test('site proofs compare exact place names, numeric values and normalized dates',()=>{
 const context=vm.createContext({document:{addEventListener(){}},MutationObserver:class{observe(){}},window:{}});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/site-dom.js',import.meta.url),'utf8'),context);
 const match=vm.runInContext('oasSiteFactMatches',context),node=text=>({innerText:text,getAttribute:()=>null});
 assert.equal(match(node('Query conditions: Beijing | 2026年11月29日 | Temperature'),'Beijing'),true);
 assert.equal(match(node('Query conditions: Beijing | 2026年11月29日 | Temperature'),'2026-11-29'),true);
 assert.equal(match(node('2026-11-28'),'2026-11-29'),false);
 assert.equal(match(node('Shanghai Hongqiao'),'Shanghai'),false);
 assert.equal(match(node('Weather in Beijing'),'Beijing'),true);
 assert.equal(match(node('Trains to Shanghai Hongqiao'),'Shanghai'),false);
 assert.equal(match(node('London Waterloo (WAT)'),'London Waterloo'),true);
 assert.equal(match(node('Updated November 29, 2026'),'2026-11-29'),true);
 assert.equal(match(node('Updated 29 Nov 2025'),'2026-11-29',['2026-11-29']),false);
 assert.equal(match(node('11月29日 周日'),'2026-11-29'),false);
 assert.equal(match(node('11月29日 周日'),'2026-11-29',['2026-11-29']),true);
 assert.equal(match(node('2025-11-29'),'2026-11-29',['2026-11-29']),false);
 assert.equal(match(node('12 passengers'),1),false);
 assert.equal(match(node('1 passenger'),1),true);
 const empty=vm.runInContext('oasSiteEmptyText',context);
 assert.equal(empty('很抱歉，当前未找到从上海虹桥到杭州东的列车。'),true);
 assert.equal(empty('未查询到符合条件的记录'),true);
 assert.equal(empty('正在查询列车，请稍候'),false);
});

test('site response attribution rejects stragglers and unchanged old results for identical parameters',async()=>{
 const hooks={},state={document_id:'doc',revision:1,submission:0,controls:[{ref:'input',name:'city',value:'Beijing'}],results:[{ref:'old',text:'Beijing forecast'}]};
 const evidence={document_id:'doc',body:'Beijing forecast',mismatches:[]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
  onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}
 },tabs:{get:async()=>({status:'complete'})}},message:async(tab,op)=>op==='site_evidence'?structuredClone(evidence):structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);
 const call=vm.runInContext('oasSiteBackground',context),verify=()=>call({op:'site_verify'},{submission_id:'now',content_refs:['old']});
 hooks.start({tabId:7,requestId:'straggler',type:'xmlhttprequest',url:'https://weather.example/query?city=Beijing',timeStamp:Date.now()-100});
 await call({op:'site_mark'},{id:'now'});
 hooks.end({tabId:7,requestId:'straggler',type:'xmlhttprequest',statusCode:200,timeStamp:Date.now()+1});
 await assert.rejects(verify,/SITE_STALE_RESULT/);
 hooks.start({tabId:7,requestId:'new',type:'xmlhttprequest',url:'https://weather.example/query?city=Beijing',timeStamp:Date.now()+1});
 hooks.end({tabId:7,requestId:'new',type:'xmlhttprequest',statusCode:200,timeStamp:Date.now()+2});
 await assert.rejects(verify,/SITE_STALE_RESULT/);
 state.results=[{ref:'current',text:'Beijing forecast'}];state.revision=2;
 const valid=await call({op:'site_verify'},{submission_id:'now',content_refs:['current']});
 assert.equal(valid.verified,true);assert.equal(valid.submission.response.request_id,'new');
});

test('SPA route receipts require a new route and its own post-submit response',async()=>{
 const hooks={},state={url:'https://rail.example/stations/',document_id:'doc',revision:1,controls:[{ref:'station',name:'sf',value:'WAT'}],results:[{ref:'old',text:'Station directory'}]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
  onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}
 }},message:async(tab,op)=>op==='site_evidence'?{document_id:'doc',body:'London Waterloo (WAT)',mismatches:[]}:structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);
 const call=vm.runInContext('oasSiteBackground',context),url='https://rail.example/stations/london-waterloo/?_rsc=opaque';
 const start=(id,url,at)=>hooks.start({tabId:7,requestId:id,type:'xmlhttprequest',url,timeStamp:at});
 const end=id=>hooks.end({tabId:7,requestId:id,type:'xmlhttprequest',statusCode:200,timeStamp:Date.now()+2});
 start('prefetch',url,Date.now()-100);await call({op:'site_mark'},{id:'now'});
 state.url='https://rail.example/stations/london-waterloo/';state.results=[{ref:'current',text:'London Waterloo (WAT)'}];
 end('prefetch');
 const verify=()=>call({op:'site_verify'},{submission_id:'now',content_refs:['current']});
 await assert.rejects(verify,/SITE_STALE_RESULT/);
 start('unrelated','https://rail.example/metrics',Date.now()+1);end('unrelated');
 await assert.rejects(verify,/SITE_STALE_RESULT/);
 start('route',url,Date.now()+1);end('route');
 const receipt=await verify();assert.equal(receipt.verified,true);
 assert.equal(receipt.submission.response.request_id,'route');assert.equal(receipt.submission.response.association,'route_transition');
 assert.equal(receipt.submission.response.route,undefined,'private request paths are omitted from the receipt');
 await call({op:'site_mark'},{id:'again'});state.results=[{ref:'changed',text:'Different background panel'}];
 start('same-route',url,Date.now()+1);end('same-route');
 await assert.rejects(call({op:'site_verify'},{submission_id:'again',content_refs:['changed']}),/SITE_STALE_RESULT/);
});

test('query filling starts legacy autocomplete for text and IME input',()=>{
 class Input {
  constructor(){this.type='text';this.tagName='INPUT';this.name='city';this.isConnected=true;this.events=[];}
  set value(value){this.current=value;}get value(){return this.current||'';}
  closest(){return null;}getClientRects(){return [{}];}focus(){}click(){}
  getAttribute(key){return key==='aria-label'?'Search city':null;}
  matches(selector){return selector.startsWith('input:not(')||selector.split(',').includes('input');}
  dispatchEvent(event){this.events.push(event);if(event.type==='keydown')this.pending=true;
   if(event.type==='keyup'&&this.pending&&event.keyCode!==35)this.candidate=this.value;return true;}
 }
 class UIEvent {constructor(type,options){this.type=type;Object.assign(this,options);}}
 const input=new Input(),context=vm.createContext({input,HTMLInputElement:Input,Event:UIEvent,InputEvent:UIEvent,KeyboardEvent:UIEvent,CompositionEvent:UIEvent,
  oasDocument:'doc',getComputedStyle:()=>({visibility:'visible',display:'block'}),document:{addEventListener(){}},MutationObserver:class{observe(){}},window:{}});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/site-dom.js',import.meta.url),'utf8'),context);
 vm.runInContext("oasSiteNodes.set('input',input)",context);const call=vm.runInContext('oasSiteMessage',context);
 for(const value of ['WAT','上海虹桥']){
  input.events=[];input.candidate=null;call('site_set_value',{document_id:'doc',ref:'input',value});
  assert.equal(input.candidate,value);assert.equal(input.events.find(e=>e.type==='input').data,value);
  assert.ok(input.events.find(e=>e.type==='keydown'));assert.ok(input.events.find(e=>e.type==='keyup'));
  if(value==='上海虹桥')assert.equal(input.events.find(e=>e.type==='compositionend').data,value);
 }
});

test('a prefetched SPA result receives one fresh route confirmation without retrying same-URL forms',async()=>{
 let now=10000,reloads=0;const hooks={};
 const state={url:'https://rail.example/stations/',document_id:'initial',ready:'complete',revision:1,controls:[],results:[{ref:'old',text:'Station directory'}]};
 const context=vm.createContext({Date:class extends Date{static now(){return now;}},Map,Set,URL,URLSearchParams,TextDecoder,
  poll:async(command,read)=>{for(let i=0;i<5;i++){const value=await read();if(value)return value;}throw Error('poll did not settle');},
  browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
   onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}},
   tabs:{reload:async(tab,options)=>{assert.equal(options.bypassCache,true);reloads++;
    hooks.start({tabId:7,requestId:'confirm',type:'main_frame',url:state.url,timeStamp:now+1});
    state.document_id='fresh';state.results=[{ref:'current',text:'London Waterloo (WAT)'}];
    hooks.end({tabId:7,requestId:'confirm',type:'main_frame',statusCode:200,timeStamp:now+2});}}},
  message:async(tab,op)=>op==='site_evidence'?{document_id:state.document_id,body:'London Waterloo (WAT)',mismatches:[]}:structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 await call({op:'site_mark'},{id:'query'});now+=2000;
 state.url='https://rail.example/stations/london-waterloo/';state.results=[{ref:'prefetch',text:'London Waterloo (WAT)'}];
 const observed=await call({op:'site_observe'},{});
 assert.equal(reloads,1);assert.equal(observed.document_id,'fresh');assert.equal(observed.query_pending,false);
 const verified=await call({op:'site_verify'},{submission_id:'query',content_refs:['current']});
 assert.equal(verified.verified,true);assert.equal(verified.submission.response.request_id,'confirm');
 assert.equal(verified.submission.revalidation.url,state.url);
 await call({op:'site_mark'},{id:'same-url'});now+=2000;state.results=[{ref:'sidebar',text:'Background update'}];
 assert.equal((await call({op:'site_observe'},{})).query_pending,true);assert.equal(reloads,1);
});

test('site observation distinguishes an unsubmitted form from a query still in flight',async()=>{
 let now=10000;const hooks={};
 const state={url:'https://weather.example/',document_id:'doc',ready:'complete',revision:1,controls:[{ref:'city',name:'city',value:'Beijing'}],results:[{ref:'old',text:'Old result'}]};
 const context=vm.createContext({Date:class extends Date{static now(){return now;}},Map,Set,URL,URLSearchParams,TextDecoder,
  poll:async(command,read)=>read(),browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
   onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}}},message:async()=>structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 hooks.start({tabId:7,requestId:'old-prefetch',type:'main_frame',url:state.url,timeStamp:now+100});
 await call({op:'site_mark'},{id:'query'});now+=2000;
 assert.equal((await call({op:'site_observe'},{})).query_request_started,false);
 hooks.start({tabId:7,requestId:'query-request',type:'xmlhttprequest',url:'https://weather.example/query?city=Beijing',timeStamp:now});
 const waiting=await call({op:'site_observe'},{});
 assert.equal(waiting.query_request_started,true);assert.equal(waiting.query_response_received,false);
 hooks.end({tabId:7,requestId:'query-request',type:'xmlhttprequest',statusCode:200,timeStamp:now+1});
 assert.equal((await call({op:'site_observe'},{})).query_request_started,true);
});

test('a pre-submit request keeps its original identity across same-ID redirect hops',async()=>{
 const hooks={},state={url:'https://weather.example/search',document_id:'old-doc',ready:'complete',controls:[{ref:'city',name:'city',value:'Beijing'}],results:[{ref:'old',text:'Old result'}]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
  onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}}},message:async(tab,op)=>op==='site_evidence'?{document_id:state.document_id,body:'New result',mismatches:[]}:structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 hooks.start({tabId:7,requestId:'prefetch',type:'xmlhttprequest',url:'https://weather.example/prefetch',timeStamp:Date.now()-100});
 await call({op:'site_mark'},{id:'query'});
 state.url='https://weather.example/result';state.document_id='new-doc';state.results=[{ref:'current',text:'New result'}];
 hooks.start({tabId:7,requestId:'prefetch',type:'xmlhttprequest',url:'https://weather.example/result?city=Beijing',timeStamp:Date.now()+1});
 hooks.end({tabId:7,requestId:'prefetch',type:'xmlhttprequest',statusCode:200,timeStamp:Date.now()+2});
 await assert.rejects(call({op:'site_verify'},{submission_id:'query',content_refs:['current']}),/SITE_STALE_RESULT/);
});

function waitingSiteQuery(){
 let now=10000,onRead=()=>{};
 const hooks={},event=key=>({addListener:f=>{hooks[key]=f;}});
 const url='https://weather.example/query?city=York';
 const state={url,document_id:'doc',ready:'complete',controls:[{ref:'city',name:'city',value:'York'}],results:[{ref:'old',text:'Old result'}]};
 const context=vm.createContext({Date:class extends Date{static now(){return now;}},URL,Map,Set,URLSearchParams,TextDecoder,
  browser:{runtime:{onMessage:event('runtime')},webRequest:{onBeforeRequest:event('start'),onCompleted:event('end'),onHeadersReceived:event('status')}},
  message:async()=>{onRead(now);return structuredClone(state);},
  poll:async(command,read)=>{while(now<command.expires){const value=await read();if(value)return value;now=Math.min(command.expires,now+50);}throw Error('UPSTREAM_TIMEOUT');}});
 vm.runInContext(siteBackground,context);vm.runInContext('oasSiteTab=7',context);
 const op=vm.runInContext('oasSiteBackground',context);
 return {state,mark:()=>op({op:'site_mark'},{id:'query'}),clock:()=>now,advance:ms=>now+=ms,
  tick:fn=>onRead=fn,start:()=>hooks.start({tabId:7,requestId:'request',type:'xmlhttprequest',url,timeStamp:now}),
  end:status=>hooks.end({tabId:7,requestId:'request',type:'xmlhttprequest',statusCode:status,timeStamp:now}),
  observe:(wait=true,budget=5000)=>op({op:'site_observe',expires:now+budget},{wait_for_response:wait})};
}

test('explicit read waits in bounded intervals only for an in-flight submission and releases on its receipt',async()=>{
 const q=waitingSiteQuery();await q.mark();q.advance(1500);q.start();
 let at=q.clock();assert.equal((await q.observe(false)).query_pending,true);assert.equal(q.clock(),at);
 const pending=await q.observe();
 assert.equal(pending.query_request_started,true);assert.equal(pending.query_response_received,false);
 assert.equal(q.clock()-at,1000);
 at=q.clock();q.tick(now=>{if(now-at===300){q.end(200);q.state.results=[{ref:'result',text:'Current forecast'}];}});
 const completed=await q.observe();assert.equal(q.clock()-at,300);
 assert.equal(completed.query_response_received,true);assert.equal(completed.query_pending,false);
});

test('in-flight observation preserves the command deadline and never adds a second wait to a stale receipt',async()=>{
 const q=waitingSiteQuery();await q.mark();q.advance(1500);q.start();let at=q.clock();
 const pending=await q.observe(true,225);assert.equal(pending.query_response_received,false);
 assert.ok(q.clock()>at&&q.clock()<at+225,'a short command must retain and return its pending state before expiry');
 q.end(200);at=q.clock();const stale=await q.observe();
 assert.equal(stale.query_pending,true);assert.equal(stale.query_response_received,true);assert.equal(q.clock(),at);
});

test('explicit read exposes unsubmitted validation, authentication walls and failed responses without extra waiting',async()=>{
 const q=waitingSiteQuery();await q.mark();q.advance(200);
 const at=q.clock(),validation=await q.observe();assert.equal(validation.query_request_started,false);assert.equal(q.clock(),at);
 q.start();q.state.auth_wall=true;q.state.controls=[];q.state.results=[];
 assert.equal((await q.observe()).auth_wall,true);assert.equal(q.clock(),at);
 q.state.auth_wall=false;q.end(403);
 await assert.rejects(q.observe(),/ACCESS_DENIED/);assert.equal(q.clock(),at);
});

test('unrelated background traffic cannot evict the current submission receipt',async()=>{
 const hooks={},state={url:'https://weather.example/',document_id:'old-doc',ready:'complete',controls:[{ref:'city',name:'city',value:'Beijing'}],results:[{ref:'old',text:'Old result'}]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},
  onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}}},message:async(tab,op)=>op==='site_evidence'?{document_id:state.document_id,body:'Weather report',mismatches:[]}:structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 await call({op:'site_mark'},{id:'query'});
 hooks.start({tabId:7,requestId:'current-navigation',type:'main_frame',url:'https://weather.example/beijing',timeStamp:Date.now()+1});
 hooks.end({tabId:7,requestId:'current-navigation',type:'main_frame',statusCode:200,timeStamp:Date.now()+2});
 state.url='https://weather.example/beijing';state.document_id='new-doc';state.results=[{ref:'current',text:'Weather report'}];
 for(let i=0;i<80;i++){
  hooks.start({tabId:7,requestId:'background-'+i,type:'xmlhttprequest',url:'https://weather.example/metrics?counter='+i,timeStamp:Date.now()+3});
  hooks.end({tabId:7,requestId:'background-'+i,type:'xmlhttprequest',statusCode:200,timeStamp:Date.now()+4});
 }
 const result=await call({op:'site_verify'},{submission_id:'query',content_refs:['current']});
 assert.equal(result.verified,true);assert.equal(result.submission.response.request_id,'current-navigation');
});

test('submission parameter mapping infers a unique filled control and leaves ambiguous values unresolved',async()=>{
 const state={url:'https://query.example/',document_id:'doc',controls:[
  {ref:'date',name:'query.travel_date',value:'2026-12-01'},
  {ref:'return',name:'query.return_date',value:'2026-12-01',disabled:true}
 ],results:[]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},onBeforeRequest:{addListener(){}},onCompleted:{addListener(){}}}},message:async()=>structuredClone(state)});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 let mark=await call({op:'site_mark'},{id:'query',parameters:{date:'2026-12-01'}});
 assert.equal(mark.parameter_evidence[0].ref,'date');assert.equal(mark.parameter_evidence[0].matched,true);
 state.controls[1].disabled=false;
 mark=await call({op:'site_mark'},{id:'ambiguous',parameters:{date:'2026-12-01'}});
 assert.equal(mark.parameter_evidence[0].ref,undefined);
});

test('an explicit parameter reference cannot certify an unchecked or disabled query option',async()=>{
 const state={url:'https://query.example/',document_id:'doc',controls:[{ref:'cn',name:'market',type:'radio',value:'CN',checked:false},{ref:'us',name:'market',type:'radio',value:'US',checked:true}],results:[]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},onBeforeRequest:{addListener(){}},onCompleted:{addListener(){}}}},message:async()=>structuredClone(state)});
 vm.runInContext(siteBackground,context);vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 const mark=()=>call({op:'site_mark'},{id:'selection',parameters:{market:'CN'},parameter_refs:{market:'cn'}});
 assert.equal((await mark()).parameter_evidence[0].matched,false);
 state.controls[0].checked=true;state.controls[1].checked=false;assert.equal((await mark()).parameter_evidence[0].matched,true);
 state.controls[0].type='checkbox';state.controls[0].checked=false;assert.equal((await mark()).parameter_evidence[0].matched,false);
 state.controls[0].checked=true;state.controls[0].disabled=true;assert.equal((await mark()).parameter_evidence[0].matched,false);
});

test('an input label cannot substitute for its actual submitted value while selected option labels remain valid',async()=>{
 const state={url:'https://query.example/',document_id:'doc',controls:[{ref:'city',name:'city',type:'text',value:'Beijing',label:'City'},{ref:'country',name:'country',tag:'select',value:'CN',label:'Country',options:[{value:'CN',label:'China'}]}],results:[]};
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},onBeforeRequest:{addListener(){}},onCompleted:{addListener(){}}}},message:async()=>structuredClone(state)});
 vm.runInContext(siteBackground,context);vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 const wrong=await call({op:'site_mark'},{id:'label',parameters:{city:'City'},parameter_refs:{city:'city'}});assert.equal(wrong.parameter_evidence[0].matched,false);assert.equal(wrong.parameter_evidence[0].display_value,'Beijing');
 const select=await call({op:'site_mark'},{id:'option',parameters:{country:'China'},parameter_refs:{country:'country'}});assert.equal(select.parameter_evidence[0].matched,true);assert.equal(select.parameter_evidence[0].display_value,'China');
});

test('failed proof suggests only visible result nodes that actually match the required condition',()=>{
 const {context}=observationFixture();
 const wrong=observationNode('P','2026-11-30'),right=observationNode('P','Date: 2026-12-01');
 context.wrong=wrong;context.right=right;
 vm.runInContext("oasSiteNodes.set('wrong',wrong);oasSiteNodes.set('right',right)",context);
 const evidence=vm.runInContext('oasSiteEvidence',context)({facts:[{field:'date',value:'2026-12-01',ref:'wrong'}],content_refs:['right'],candidate_refs:['wrong','right']});
 assert.equal(evidence.mismatches[0].candidates[0].ref,'right');
 assert.equal(evidence.mismatches[0].candidates.length,1);
});

function observationFixture(custom=[],rows=[],focused=null,owned={}){
 const context=vm.createContext({oasDocument:'doc',innerWidth:1440,innerHeight:1000,location:{href:'https://weather.example/'},window:{},
  document:{readyState:'complete',title:'Weather',activeElement:focused,addEventListener(){},getElementById:id=>owned[id]||null,querySelectorAll:selector=>selector==='div,span,li'?custom:selector.startsWith('h1,h2,h3,p,')?rows.filter(node=>node.matches(selector.split(',').map(s=>s.trim().split(/[ >]+/).at(-1)).join(','))):selector.startsWith('input:not')&&focused?[focused]:[]},
  MutationObserver:class{observe(){}},getComputedStyle:()=>({visibility:'visible',display:'block',cursor:'pointer'})});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/site-dom.js',import.meta.url),'utf8'),context);
 return {context,observe:()=>vm.runInContext('oasSiteObserve',context)({})};
}
function observationNode(tag,text,counts={},shown=true,top=20){
 return {tagName:tag,isConnected:true,name:'',type:null,textContent:text,
  get innerText(){counts.text=(counts.text||0)+1;return text;},
  getClientRects:()=>shown?[{}]:[],getBoundingClientRect:()=>{counts.bounds=(counts.bounds||0)+1;return {x:0,y:top,top,bottom:top+20,width:100,height:20};},
  closest:()=>null,querySelector:()=>null,getAttribute:()=>null,
  matches:selector=>selector.split(',').some(part=>part.trim().toLowerCase()===tag.toLowerCase())};
}
test('large page observations bound text and layout reads before sorting and keep visible answers',()=>{
 const customCounts={},rowCounts={};
 const custom=Array.from({length:6000},(_,i)=>observationNode('DIV','Choice '+i,customCounts,i>=1000));
 const rows=Array.from({length:6000},(_,i)=>observationNode('P','Record '+i,rowCounts));
 const observed=observationFixture(custom,rows).observe();
 assert.equal(observed.controls.length,160);assert.equal(observed.results.length,100);assert.equal(observed.truncated,true);
 assert.ok(customCounts.text<=160,'only selected custom controls need rendered text');
 assert.equal(rowCounts.text,4096,'each sampled result is rendered once');
 assert.equal(rowCounts.bounds,4096,'layout ranks are cached rather than recalculated by sorting');
 const mixed=[...Array.from({length:200},()=>observationNode('TABLE','Offscreen forecast',{},true,2000)),
  observationNode('H1','Weather in Beijing, China',{},true,1500),observationNode('P','Current conditions: Clear')];
 const visible=observationFixture([],mixed).observe();
 assert.equal(visible.results[0].text,'Weather in Beijing, China');
 assert.ok(visible.results.some(row=>row.text==='Current conditions: Clear'));
 const {context}=observationFixture();const valid=vm.runInContext('oasSiteResultNode',context);
 const nav=observationNode('LI','Beijing');nav.closest=selector=>selector.includes('nav')?{}:null;
 assert.equal(valid(nav),false,'a navigation label cannot prove a result condition');
});

test('semantic address text is observable and exact autocomplete candidates stay ahead of page chrome',()=>{
 const address=observationNode('ADDRESS','Station Approach, London, SE1 8SW');
 const {context,observe}=observationFixture([], [address]);
 assert.ok(observe().results.some(r=>r.text.includes('SE1 8SW')),'semantic address text must be available as result evidence');
 const field=observationNode('INPUT','');field.type='text';field.value='上海虹桥';
 const candidate=observationNode('DIV','上海虹桥\nshanghaihongqiao');
 const popup=observationNode('UL','');popup.contains=node=>node===candidate;popup.matches=selector=>selector==='[role=listbox]';
 field.getAttribute=name=>name==='aria-controls'?'choices':name==='placeholder'?'Search city':null;
 const observed=observationFixture([...Array.from({length:220},(_,i)=>observationNode('DIV','Menu '+i)),candidate],[],field,{choices:popup}).observe();
 const suggestion=observed.controls.find(c=>c.label.startsWith('上海虹桥'));
 assert.ok(suggestion,'an open matching candidate cannot disappear behind the control cap');
 assert.equal(suggestion.candidate_for,observed.controls.find(c=>c.tag==='input').ref);
 assert.equal(vm.runInContext('oasSiteResultNode',context)(address),true);
});

test('submission markers commit focused values and navigation never borrows form years',async()=>{
 const hooks={},state={url:'https://weather.example/',document_id:'doc',submission:0,revision:1,
  controls:[{ref:'date',name:'when',value:'2026-11-29'},{ref:'go',label:'Search',href:'javascript:void(0)'}],results:[{ref:'old',text:'Previous forecast'}]};
 let prepare=0,bindings;
 const context=vm.createContext({Date,Map,Set,URL,URLSearchParams,TextDecoder,safeURL:url=>/^https?:/.test(url),
  browser:{runtime:{onMessage:{addListener(){}}},webRequest:{onHeadersReceived:{addListener(){}},onBeforeRequest:{addListener:f=>{hooks.start=f;}},onCompleted:{addListener:f=>{hooks.end=f;}}}},
  message:async(tab,op,args)=>{
   if(op==='site_prepare'){prepare++;if(prepare===1)state.controls[0].value='2025-11-29';return {};}
   if(op==='site_evidence'){bindings=args.date_bindings;return {document_id:state.document_id,body:'29 November forecast',mismatches:[]};}
   return structuredClone(state);
  }});
 vm.runInContext(siteBackground,context);
 vm.runInContext('oasSiteTab=7',context);const call=vm.runInContext('oasSiteBackground',context);
 const marker={id:'now',trigger_ref:'go',parameters:{date:'2026-11-29'},parameter_refs:{date:'date'}};
 let value=await call({op:'site_mark'},marker);
 assert.equal(value.kind,'form','javascript query anchors are not result navigation');
 assert.equal(value.parameter_evidence[0].actual,'2025-11-29');assert.equal(value.parameter_evidence[0].matched,false);
 function response(id,date,type='xmlhttprequest'){
  hooks.start({tabId:7,requestId:id,type,url:'https://weather.example/query?date='+date,timeStamp:Date.now()+1});
  hooks.end({tabId:7,requestId:id,type,statusCode:200,timeStamp:Date.now()+2});
  state.results=[{ref:id,text:'29 November forecast'}];
 }
 response('changed','2025-11-29');await call({op:'site_verify'},{submission_id:'now',content_refs:['changed']});
 assert.deepEqual([...bindings],[]);
 state.controls[0].value='2026-11-29';await call({op:'site_mark'},marker);response('correct','2026-11-29');
 await call({op:'site_verify'},{submission_id:'now',content_refs:['correct']});assert.deepEqual([...bindings],['2026-11-29']);
 await call({op:'site_mark'},{...marker,target_url:'https://weather.example/other'});response('navigation','2026-11-29','main_frame');state.document_id='next';
 await call({op:'site_verify'},{submission_id:'now',content_refs:['navigation']});assert.deepEqual([...bindings],[]);
});

test('search freshness rejects stale rows and mismatched visible queries while accepting display normalization',()=>{
 const context=vm.createContext({});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/search-state.js',import.meta.url),'utf8'),context);
 const current=vm.runInContext('oasCurrentSearch',context),key=vm.runInContext('oasQueryKey',context);
 const before={before:'old-document',before_query:'old query',before_signature:'[]',before_cards:'[]',before_answer:null,query:'广州 ＡＢＣ cafe\u0301'};
 const value={document_id:'new-document',current:true,hits:[{title:'Current result'}],input_query:'  广州  ABC café '};
 assert.equal(current(value,before),true);
 assert.equal(current({...value,input_query:''},before),false);
 assert.equal(current({...value,input_query:'另一条问题'},before),false);
 assert.equal(current({...value,current:false},before),false);
 assert.equal(current({...value,document_id:'old-document'},before),true,'SPA replacement has both a new query and new rows');
 assert.equal(current({...value,document_id:'old-document',hits:[]},before),false,'unchanged rows from the old document');
 assert.equal(current({...value,document_id:'old-document'},{...before,before_query:before.query}),false,'repeated query needs a new document');
 assert.notEqual(key('Guangzhou'),key('Guangdong'));
 assert.equal(key(' ＡＢＣ\n\t café '),key('ABC cafe\u0301'));
});

test('a new card cannot authorize stale organic rows or an old AI answer in the same document',()=>{
 const context=vm.createContext({});vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/search-state.js',import.meta.url),'utf8'),context);
 const fresh=vm.runInContext('oasFreshSearch',context);
 const before={before:'doc',before_query:'first',query:'second',before_signature:'[["https://example.com/","Old"]]',before_cards:'[]',before_answer:'old-answer'};
 const value={current:true,document_id:'doc',input_query:'second',hits:[{url:'https://example.com/',title:'Old',snippet:'Changed noise'}],cards:[{title:'New card',content:'New value'}],answerState:'ready',answerSignature:'old-answer',engine_answer:{content:'Old answer'}};
 const result=fresh(value,before);assert.equal(result.hits.length,0);assert.equal(result.cards.length,1);assert.equal(result.answerState,'none');assert.equal(result.engine_answer,undefined);
 assert.equal(fresh({...value,cards:[]},before),null);
});

function readiness(){
 const context=vm.createContext({});vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/search-readiness.js',import.meta.url),'utf8'),context);
 return vm.runInContext('oasSearchReadiness',context);
}
const sample=(patch={})=>({current:true,document_id:'doc',location:'https://www.google.com/search?q=rain',hits:[{url:'https://example.com/',title:'Rain'}],cards:[],empty:false,answerState:'none',answerProgress:false,...patch});
test('readiness waits for minimum observation, accepts AI-only completion after four seconds and respects short budgets',()=>{
 const create=readiness(),lists=create(0,7000,0);
 assert.equal(lists.sample(sample(),100),null);assert.equal(lists.sample(sample(),3999),null);
 assert.equal(lists.sample(sample(),4000).search_readiness.return_reason,'material_ready');
 const ai=create(0,7000,0),pending=sample({hits:[],answerState:'pending',answerProgress:true});
 assert.equal(ai.sample(pending,100),null);assert.equal(ai.sample(pending,4000),null);
 const complete={...pending,answerState:'ready',answerSignature:'complete',engine_answer:{engine:'google',content:'Rain.',sources:[{url:'https://example.com/'}]}};
 assert.equal(ai.sample(complete,4500),null);assert.equal(ai.sample(complete,4699),null);
 assert.equal(ai.sample(complete,4700).engine_answer.content,'Rain.');
 const short=create(0,1000,0);short.sample(sample(),100);assert.ok(short.sample(sample(),850));
});
test('late materials receive bounded readiness grace, while navigation, removal and receiver loss retire cached material',()=>{
 const create=readiness(),late=create(0,7000,0);
 assert.equal(late.sample(sample({hits:[],materialDiscovering:true}),100),null);
 const card=sample({hits:[],cards:[{title:'Weather',content:'23℃'}]});
 assert.equal(late.sample(card,4300),null);assert.equal(late.sample(card,4500),null);
 assert.equal(late.sample(card,4900).cards.length,1);
 for(const replace of [sample({current:false}),sample({document_id:'next',hits:[]}),sample({hits:[]})]){
  const policy=create(0,7000,0);policy.sample(sample(),100);policy.sample(replace,500);assert.equal(policy.fallback(6900),null);
 }
 const lost=create(0,7000,0);lost.sample(sample(),100);lost.reset();assert.equal(lost.fallback(6900),null);
 const pending=create(0,7000,0);pending.sample(sample({answerState:'pending',answerProgress:true}),100);
 const fallback=pending.sample(sample({answerState:'pending',answerProgress:true}),4000);assert.equal(fallback.engine_answer,undefined);assert.equal(fallback.search_readiness.answer_state,'pending');
});

function controller(){
 const hooks={};
 const event=name=>({addListener:handler=>{hooks[name]=handler;}});
 const context=vm.createContext({URL,Uint8Array,TextDecoder,console,setTimeout,OAS_ALLOWED_HOSTS:[],OAS_NATIVE_DEBUG:false,
  browser:{webRequest:{onBeforeRequest:event('before'),onHeadersReceived:event('headers'),onErrorOccurred:event('error')}}});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/resources.js',import.meta.url),'utf8'),context);
 const start=()=>vm.runInContext('startCapture(7)',context);
 const state=()=>vm.runInContext('pageCaptures.get(7)',context);
 const request=(id,url='https://example.com/',type='main_frame')=>({tabId:7,requestId:id,url,type});
 return {hooks,start,state,request};
}

test('late headers and aborted navigation from the previous page cannot poison its replacement',()=>{
 const {hooks,start,state,request}=controller();
 start();hooks.before(request('old'));
 start();hooks.before(request('new'));
 hooks.error({...request('old'),error:'NS_BINDING_ABORTED'});
 hooks.headers({...request('old'),statusCode:429,responseHeaders:[]});
 assert.equal(state().error,false);assert.equal(state().status,null);
 hooks.headers({...request('new'),statusCode:200,responseHeaders:[{name:'Content-Type',value:'text/html'}]});
 assert.equal(state().status,200);assert.equal(state().headers.has('old'),false);
});

test('a blocked document is a policy failure while a blocked asset only makes its archive partial',()=>{
 const {hooks,start,state,request}=controller();
 start();hooks.before(request('page'));
 assert.equal(hooks.before(request('asset','http://169.254.169.254/private','image')).cancel,true);
 assert.equal(state().policy,undefined);assert.equal(state().missing,1);
 assert.equal(hooks.before(request('redirect','http://127.0.0.1/private')).cancel,true);
 assert.equal(state().policy,true);
});

function initialHealthHarness(tabsAt,expires=700){
 let now=0,queries=0;
 const events={addListener(){}},context=vm.createContext({URL,Date:{now:()=>now},OAS_NATIVE_DEBUG:false,navigator:{webdriver:false},
  pause:async ms=>{now+=ms;},browser:{runtime:{connectNative:()=>({onMessage:events})},tabs:{query:async options=>{
   assert.equal(options.windowType,'normal');assert.equal(options.active,true);queries++;return tabsAt(now,queries);
  }}}});
 vm.runInContext(readFileSync(new URL('../apps/browser-worker/src/native/background.js',import.meta.url),'utf8'),context);
 const run=vm.runInContext('oasDefaultController.run',context);
 return {run:()=>run({op:'health',expires,args:{}}),time:()=>now,queries:()=>queries};
}
const initialTab=(id=1,windowId=1,status='complete')=>({id,windowId,status,active:true,discarded:false});

test('native health waits for a stable usable initial tab instead of equating the bridge with window readiness',async()=>{
 const fixture=initialHealthHarness(now=>now<100?[]:[initialTab(1,1,now<200?'loading':'complete')]);
 const result=await fixture.run();assert.equal(result.driver,'native_messaging');assert.equal(result.webdriver,false);
 assert.ok(fixture.time()>=350);assert.ok(fixture.queries()>1);
});

test('initial tab replacement and temporary query errors restart readiness while candidate ordering does not',async()=>{
 const changed=initialHealthHarness(now=>{if(now===50)throw Error('Temporary tabs receiver loss');return [initialTab(now<100?1:2)];});
 await changed.run();assert.ok(changed.time()>=250);
 const reordered=initialHealthHarness((_,attempt)=>attempt%2?[initialTab(1),initialTab(2,2)]:[initialTab(2,2),initialTab(1)]);
 await reordered.run();assert.equal(reordered.time(),150);
});

test('initial readiness respects the unchanged command deadline and rejects invalid or discarded tab candidates',async()=>{
 const missing=initialHealthHarness(()=>[],200);await assert.rejects(missing.run(),/UPSTREAM_TIMEOUT/);assert.equal(missing.time(),200);
 const unusable=initialHealthHarness(()=>[{...initialTab(),discarded:true},initialTab(-1),initialTab(1,-1)],200);
 await assert.rejects(unusable.run(),/UPSTREAM_TIMEOUT/);
});
