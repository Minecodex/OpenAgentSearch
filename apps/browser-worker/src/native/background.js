const nativePort=browser.runtime.connectNative('oas.native');
function remaining(command) {if(command.cancelled?.())throw Error('BROWSER_FAILED');if(Date.now()>=command.expires)throw Error('UPSTREAM_TIMEOUT');return command.expires-Date.now();}
function safeURL(value) {try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password;}catch{return false;}}
function check(value) {if(value?.webdriver!==false || value?.page_webdriver!==false)throw Error('BROWSER_FAILED');return value;}
async function message(tab,op,args={}) {return browser.tabs.sendMessage(tab,{op,args});}
async function poll(command,read) {
  while(remaining(command)>0) {
    try {const value=await read();if(value)return value;}
    catch(error){
      if(/^(ENDPOINT_|ACCESS_|UPSTREAM_|SEARCH_|CONTENT_|URL_|BROWSER_|SITE_)/.test(error.message))throw error;
      if(OAS_NATIVE_DEBUG && command.lastError!==error.message){console.error('Native page receiver:',error.message);command.lastError=error.message;}
    }
    await pause(Math.min(50,remaining(command)));
  }
}
function assertStatus(tab,search=false) {
  const state=pageCaptures.get(tab);
  const fail=code=>{const error=Error(code);if(!search && state?.status){error.source_status=state.status;error.source_url=state.url;error.retry_after_ms=state.retry_after_ms;}throw error;};
  if(state?.policy)throw Error('URL_NOT_ALLOWED');
  if(state?.error)throw Error(search?'SEARCH_ENGINE_UNAVAILABLE':'CONTENT_UNAVAILABLE');
  if(state?.status===429 || (search&&[401,403].includes(state?.status)))fail('ENDPOINT_RISK_CONTROL');
  if([401,403].includes(state?.status))fail('ACCESS_DENIED');
  if(state?.status>=400)fail(search?'SEARCH_ENGINE_UNAVAILABLE':'CONTENT_UNAVAILABLE');
  return state;
}
async function closeStoreTabs(store) {
  const tabs=await browser.tabs.query({cookieStoreId:store});
  if(!tabs.length)return;
  for(const tab of tabs)pageCaptures.delete(tab.id);
  try{await browser.tabs.remove(tabs.map(tab=>tab.id));}
  catch(error){if((await browser.tabs.query({cookieStoreId:store})).length)throw error;}
}
function oasController(store=null,route=null) {
const readers=new Map(),retiringReaders=new Map();let searchTab=null,searchEngine=null;let closed=false;let closing=null;const pending=new Set();
async function home(command,args) {
  if(!safeURL(args.home)||!['google','baidu'].includes(args.engine))throw Error('URL_NOT_ALLOWED');
  searchEngine=args.engine;
  if(searchTab===null)searchTab=(await browser.tabs.create({url:'about:blank',active:true,...(store?{cookieStoreId:store}:{})})).id;
  let previous=null;
  try{previous=(await message(searchTab,'state')).document_id;}catch{}
  startCapture(searchTab);
  await browser.tabs.update(searchTab,{url:args.home});
  const target=new URL(args.home).href;
  let settled=null,reloaded=false,lastReadiness;
  function debugReadiness(state,extra={}){
    if(!OAS_NATIVE_DEBUG)return;
    const summary=JSON.stringify({same_document:state.document_id===previous,form_ready:state.ready===true,
      denied:state.denied===true,reloaded,...extra});
    if(summary!==lastReadiness){lastReadiness=summary;console.log('Native home readiness:',summary);}
  }
  return poll(command,async()=>{
    // A receiver can disappear between polls. Only a fully confirmed sample
    // may carry the preceding stability interval on to the next poll.
    const previousSample=settled;
    settled=null;
    assertStatus(searchTab,true);
    const state=check(await message(searchTab,'form',{engine:args.engine,home:args.home,count:args.count}));
    if(state.document_id===previous){
      const [tab,raw]=await Promise.all([browser.tabs.get(searchTab),message(searchTab,'state')]);
      const doc=check(raw),confirmed=!!previous&&doc.document_id===previous;
      // Read the network state after the tab and DOM replies; a late main
      // request or redirect must keep its capture until its final response.
      const capture=assertStatus(searchTab,true);
      const request=capture?.mainRequest??null,status=capture?.status??null;
      const pending=request!==null&&(status===null||status<200||(status>=300&&status<400));
      // Browser-provided location.href and Tab.url are already serialized URLs.
      const tabHome=tab.url===target,docHome=doc.url===target,atHome=confirmed&&tabHome&&docHome;
      const tabComplete=tab.status==='complete',docComplete=doc.ready==='complete';
      debugReadiness(state,{confirmed,tab_home:tabHome,document_home:docHome,tab_complete:tabComplete,
        document_complete:docComplete,request_seen:request!==null,response_seen:status!==null,request_pending:pending});
      if(atHome&&state.denied)throw Error('ENDPOINT_RISK_CONTROL');
      if(!atHome||!state.ready||!tabComplete||!docComplete||pending)return null;
      // A tab may still report the outgoing document on the first poll.
      // Reload only a persistently settled homepage and require its replacement.
      const now=Date.now();
      settled=previousSample&&previousSample.request===request&&previousSample.status===status?
        previousSample:{request,status,since:now};
      if(!reloaded&&now-settled.since>=150&&command.expires-now>200){
        reloaded=true;
        startCapture(searchTab);
        await browser.tabs.reload(searchTab,{bypassCache:true});
      }
      return null;
    }
    debugReadiness(state);
    if(state.denied)throw Error('ENDPOINT_RISK_CONTROL');
    return state.ready?state:null;
  });
}
async function removeReader(tab) {
  if(retiringReaders.has(tab))return retiringReaders.get(tab);
  if(!readers.has(tab))return;
  const container=readers.get(tab);oasSlotRoutes.delete(container);
  const closing=(async()=>{
    await closeStoreTabs(container);
    await browser.contextualIdentities.remove(container);
    readers.delete(tab);pageCaptures.delete(tab);
  })();
  retiringReaders.set(tab,closing);
  try{await closing;}finally{retiringReaders.delete(tab);}
}
async function initialHealth(command) {
  let settled=null;
  return poll(command,async()=>{
    const previous=settled;settled=null;
    const tabs=await browser.tabs.query({windowType:'normal',active:true});
    const usable=tabs.filter(tab=>Number.isInteger(tab.id)&&tab.id>=0&&Number.isInteger(tab.windowId)&&tab.windowId>=0&&
      tab.active&&tab.status==='complete'&&!tab.discarded);
    const prior=previous&&usable.find(tab=>tab.id===previous.id&&tab.windowId===previous.windowId);
    const tab=prior||usable[0];
    if(!tab)return null;
    const now=Date.now();
    settled={id:tab.id,windowId:tab.windowId,since:prior?previous.since:now};
    if(now-settled.since<150)return null;
    remaining(command);
    return {driver:'native_messaging',webdriver:navigator.webdriver};
  });
}
async function run(command) {
  if(closed)throw Error('BROWSER_FAILED');
  const args=command.args||{};
  if(command.op.startsWith('site_'))return oasSiteBackground(command,args);
  if(command.op==='health')return initialHealth(command);
  if(command.op==='home')return home(command,args);
  if(command.op==='prepare_search') {
    if(!safeURL(args.target)||new URL(args.target).origin!==new URL(args.home).origin)throw Error('URL_NOT_ALLOWED');
    let state;
    if(searchTab!==null && searchEngine===args.engine){try{state=check(await message(searchTab,'form',{engine:args.engine,home:args.home,count:args.count}));}catch{}}
    if(state?.denied)throw Error('ENDPOINT_RISK_CONTROL');
    if(!state?.ready || oasQueryKey(state.previous)===oasQueryKey(args.query) || (args.engine==='baidu'&&state.previous))state=await home(command,args);
    const before=state.document_id;
    startCapture(searchTab);
    const prepared=check(await message(searchTab,'form',args));
    if(prepared.denied)throw Error('ENDPOINT_RISK_CONTROL');
    if(!prepared.prepared)throw Error('SEARCH_RESULTS_UNAVAILABLE');
    const submittedAt=Date.now();
    try{await message(searchTab,'commit',{document:prepared.document});}
    catch(error){if(!/Receiving end|message port|message manager|went out of scope|Could not establish/.test(error.message))throw error;}
    return {document:prepared.document,before,before_query:state.previous,before_signature:state.list_signature,
      before_cards:state.card_signature,before_answer:state.answer_signature,submitted_at:submittedAt};
  }
  if(command.op==='search_results') {
    const startedAt=Date.now(),submittedAt=args.submitted_at||startedAt;
    const expires=command.expires;
    const readiness=oasSearchReadiness(submittedAt,expires,startedAt);
    const finish=value=>({...value,cards:value.cards.map(card=>({...card,engine:args.engine,url:value.location})),driver:'native_messaging'});
    while(Date.now()<expires-100) {
      if(closed)throw Error('BROWSER_FAILED');
      assertStatus(searchTab,true);
      try {
        const raw=check(await message(searchTab,'results',args));
        if(raw.denied)throw Error('ENDPOINT_RISK_CONTROL');
        if(raw.unavailable)throw Error('SEARCH_ENGINE_UNAVAILABLE');
        const value=oasFreshSearch(raw,args);
        if(!value)readiness.reset();
        else {
          if(value.document_complete&&!value.root_found)throw Error('SEARCH_RESULTS_UNAVAILABLE');
          if(value.answerNeedsSources && args.engine==='baidu' && Date.now()<expires-150){
            const reference=check(await message(searchTab,'sources',{...args,document_id:value.document_id,answer_signature:value.answerSignature}));
            if(reference.current===false){readiness.reset();await pause(75);continue;}
          }
          const result=readiness.sample(value,Date.now());
          if(result)return finish(result);
        }
      }catch(error){
        if(/^(ENDPOINT_|SEARCH_|BROWSER_)/.test(error.message))throw error;
        readiness.reset();
      }
      await pause(Math.min(75,Math.max(1,expires-100-Date.now())));
    }
    const fallback=readiness.fallback(Date.now());
    if(fallback)return finish(fallback);
    throw Error('UPSTREAM_TIMEOUT');
  }
  if(command.op==='open_reader') {
    if(!safeURL(args.url))throw Error('URL_NOT_ALLOWED');
    const container=await browser.contextualIdentities.create({name:'OpenAgentSearch reader',color:'blue',icon:'fingerprint'});
    let tab;
    if(route)oasSlotRoutes.set(container.cookieStoreId,Object.assign(Object.create(route),{key:route.key+':'+container.cookieStoreId}));
    try {
      tab=(await browser.tabs.create({url:'about:blank',cookieStoreId:container.cookieStoreId,active:false})).id;
      readers.set(tab,container.cookieStoreId);startCapture(tab,true);
      await browser.tabs.update(tab,{url:args.url});
      const state=await poll(command,async()=>{
        const response=assertStatus(tab);
        const page=await browser.tabs.get(tab);
        if(page.url==='about:blank')return null;
        if(!safeURL(page.url))throw Error('SEARCH_ENGINE_UNAVAILABLE');
        const state=check(await message(tab,'state'));
        if(!safeURL(state.document_uri))throw Error('SEARCH_ENGINE_UNAVAILABLE');
        if(OAS_NATIVE_DEBUG){
          const observation=JSON.stringify({tab,page:page.url,document:state.document_uri,url:state.url,ready:state.ready,response:response?.url,status:response?.status,error:response?.error});
          if(command.readerObservation!==observation){console.log('Native reader readiness:',observation);command.readerObservation=observation;}
        }
        return state.ready==='complete' && normalizedURL(response?.url)===normalizedURL(state.url) && response?.status ? state : null;
      });
      await pause(Math.min(100,remaining(command)));
      return {tab,...state};
    }catch(error){if(tab!==undefined)await removeReader(tab).catch(()=>{});else await browser.contextualIdentities.remove(container.cookieStoreId).catch(()=>{});throw error;}
  }
  if(command.op==='reader_article') {
    if(!readers.has(args.tab))throw Error('BROWSER_FAILED');assertStatus(args.tab);
    return check(await message(args.tab,'article'));
  }
  if(command.op==='reader_layout') {
    if(!readers.has(args.tab))throw Error('BROWSER_FAILED');
    const resources=await waitResources(args.tab,command.expires);
    return message(args.tab,'layout',resources);
  }
  if(command.op==='close_readers') {for(const tab of [...readers.keys()])await removeReader(tab);return {closed:true};}
  throw Error('INVALID_ACTION');
}
return {get storeId(){return store;},get readerCount(){return readers.size;},run(command){command.cancelled=()=>closed;const operation=run(command);pending.add(operation);return operation.finally(()=>pending.delete(operation));},setActive(active){if(active&&closed)throw Error('BROWSER_FAILED');if(route)route.active=active;},close(){if(closing)return closing;closing=(async()=>{
 closed=true;if(route)route.active=false;
 if(store)await closeStoreTabs(store);
 await Promise.allSettled([...pending]);
 for(const tab of [...readers.keys()])await removeReader(tab);
 if(store){await closeStoreTabs(store);await browser.contextualIdentities.remove(store);oasSlotRoutes.delete(store);}
})();return closing;}};
}
const oasDefaultController=oasController();
function oasMetrics(){return {context_count:oasControllers.size,reader_count:[...oasControllers.values()].reduce((n,c)=>n+c.readerCount,0)};}
nativePort.onMessage.addListener(command=>{
 command.expires=Date.now()+Math.max(1,command.timeout_ms);
 oasDispatch(command).then(result=>nativePort.postMessage({id:command.id,result,...oasMetrics()}),error=>nativePort.postMessage({id:command.id,error:error.message,...oasMetrics(),details:{source_status:error.source_status,source_url:error.source_url,retry_after_ms:error.retry_after_ms}}));
});
