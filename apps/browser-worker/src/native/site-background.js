let oasSiteTab=null,oasSiteMark=null,oasSiteNetworkSequence=0,oasSiteStartSequence=0,oasSiteManual=false;
let oasSiteContainer=null;
let oasSiteArchive=false;
let oasSiteOpening=null;
let oasSiteLastAuthClick=null;
let oasSiteCaptureOverflow=false;
const oasSiteNetwork=[];
const oasSiteStatus=new Map();
browser.webRequest.onHeadersReceived.addListener(details=>{
  if(details.type==='main_frame')oasSiteStatus.set(details.tabId,details.statusCode);
},{urls:['<all_urls>']});
const oasSiteReady=value=>['interactive','complete'].includes(value.ready)&&
  ((value.controls?.length||0)+(value.results?.length||0)>0);
function oasSiteCheckStatus(){
  const status=oasSiteStatus.get(oasSiteTab);
  if(oasSiteManual)return;
  if([401,403].includes(status))throw Error('ACCESS_DENIED');
  if(status===429)throw Error('ENDPOINT_RISK_CONTROL');
  if(status>=400)throw Error('CONTENT_UNAVAILABLE');
}
const oasSiteStarted=new Map();
const oasStorageScripts=new Map();
const oasSiteRoute=url=>{try{const value=new URL(url);return value.origin+value.pathname.replace(/\/$/,'');}catch{return null;}};
function oasSiteAssociated(event,url){
  if(event.associated)return true;
  // Client-side routers can translate an entered code into a different slug.
  // Require a new route and a post-submit response for that exact route; an
  // unrelated background request or an earlier prefetch cannot authorize it.
  const route=oasSiteRoute(url);
  return !!route&&route!==oasSiteRoute(oasSiteMark?.url)&&event.route===route&&event.type==='xmlhttprequest';
}
function oasSitePin(event,url){
  if(!oasSiteMark||event.started_sequence<=oasSiteMark.start_sequence||!(event.started_at>=oasSiteMark.at)||!oasSiteAssociated(event,url))return;
  const key=e=>(e.type==='main_frame'?'navigation':'query')+(e.status>=400?':failed':':received');
  const index=oasSiteMark.receipts.findIndex(e=>key(e)===key(event));
  if(index<0)oasSiteMark.receipts.push(event);else oasSiteMark.receipts[index]=event;
}
function oasSiteEvents(url){
  if(!oasSiteMark)return oasSiteNetwork;
  for(const event of oasSiteNetwork)oasSitePin(event,url);
  return [...oasSiteMark.receipts,...oasSiteNetwork].sort((a,b)=>a.sequence-b.sequence);
}
const oasSiteParameterEqual=(actual,planned)=>actual===planned||typeof planned==='number'&&typeof actual==='string'&&actual.trim()!==''&&Number(actual)===planned;
const oasSiteParameterDisplay=control=>control?.options?.find(o=>o.value===control.value)?.label||
  (['radio','checkbox'].includes(control?.type)&&control.checked===true?control.label:control?.value);
function oasSiteParameterControl(controls,field,value,reference){
  const available=controls.filter(c=>!c.disabled&&(!['radio','checkbox'].includes(c.type)||c.checked===true));
  if(typeof reference==='string')return available.find(c=>c.ref===reference);
  const named=available.filter(c=>c.name===field);
  if(named.length===1)return named[0];
  const candidates=available.filter(c=>{
    const display=oasSiteParameterDisplay(c);
    return oasSiteParameterEqual(c.value,value)||display===value;
  });
  return candidates.length===1?candidates[0]:undefined;
}
browser.runtime.onMessage.addListener((message,sender)=>{
  if(message?.op==='site_archive_document' && oasSiteArchive && sender.tab?.id===oasSiteTab && sender.frameId===0){
    const captured=pageCaptures.get(oasSiteTab);
    if(captured && captured.url?.split('#')[0]===sender.url?.split('#')[0] && !captured.document_id)
      captured.document_id=message.document_id;
    return;
  }
  if(message?.op==='site_storage_seeded'&&sender.tab?.id===oasSiteTab){
    const script=oasStorageScripts.get(message.origin);
    if(script){oasStorageScripts.delete(message.origin);return script.unregister();}
  }
});
function oasSiteQueryRequest(details){
  if(!oasSiteMark||oasSiteManual)return false;
  const values=[];
  try{const url=new URL(details.url);for(const value of url.searchParams.values())values.push(value);for(const part of url.pathname.split('/'))values.push(decodeURIComponent(part).replace(/\.(?:html?|json)$/i,''));}catch{}
  const body=details.requestBody;
  if(body?.formData)for(const items of Object.values(body.formData))values.push(...items);
  const raw=body?.raw?.[0]?.bytes;
  if(raw&&raw.byteLength<=65536){
    try{
      const data=new TextDecoder().decode(raw);
      const collect=(value,depth=0)=>{if(depth>4||values.length>256)return;if(value&&typeof value==='object'){for(const item of Object.values(value))collect(item,depth+1);}else if(value!=null)values.push(String(value));};
      try{collect(JSON.parse(data));}catch{for(const value of new URLSearchParams(data).values())values.push(value);}
    }catch{}
  }
  const normalize=value=>String(value??'').normalize('NFKC').trim().toLowerCase();
  return oasSiteMark.fields.some(field=>String(field.value??'').length>=2&&values.some(value=>normalize(value)===normalize(field.value)));
}
browser.webRequest.onBeforeRequest.addListener(details=>{
  if(details.tabId!==oasSiteTab||!['main_frame','xmlhttprequest','sub_frame'].includes(details.type))return;
  const first=oasSiteStarted.get(details.requestId);
  if(oasSiteOpening&&details.type==='main_frame'&&!first){
    const requested=details.url.split('#')[0]===oasSiteOpening.url;
    oasSiteOpening.request=requested?details.requestId:null;
    oasSiteOpening.failed=false;
  }
  if(!first&&oasSiteStarted.size>=256){oasSiteCaptureOverflow=true;return;}
  oasSiteStarted.set(details.requestId,{at:first?.at??details.timeStamp,type:details.type,sequence:first?.sequence??++oasSiteStartSequence,
    route:oasSiteRoute(details.url),associated:!!first?.associated||details.type==='main_frame'||oasSiteQueryRequest(details)});
},{urls:['<all_urls>']},['requestBody']);
browser.webRequest.onErrorOccurred?.addListener(details=>{
  if(details.tabId!==oasSiteTab)return;
  if(details.type==='main_frame'&&oasSiteOpening?.request===details.requestId&&
    !['NS_BINDING_ABORTED','net::ERR_ABORTED'].includes(details.error))
    oasSiteOpening.failed=true;
  oasSiteStarted.delete(details.requestId);
},{urls:['<all_urls>']});
browser.webRequest.onCompleted.addListener(details=>{
  if(details.tabId!==oasSiteTab || !['main_frame','xmlhttprequest','sub_frame'].includes(details.type))return;
  const started=oasSiteStarted.get(details.requestId);
  const event={sequence:++oasSiteNetworkSequence,request_id:details.requestId,type:details.type,status:details.statusCode,at:details.timeStamp,started_at:started?.at,started_sequence:started?.sequence,route:started?.route,associated:!!started?.associated};
  oasSiteNetwork.push(event);oasSitePin(event);
  oasSiteStarted.delete(details.requestId);
  if(oasSiteNetwork.length>64)oasSiteNetwork.shift();
},{urls:['<all_urls>']});
async function oasSiteBackground(command,args) {
  if(command.op==='site_node_receipt')return {network:oasSiteNetwork.map(({sequence,type,status,at,started_at,route})=>({sequence,type,status,at,started_at,route})),bounded:true};
  if(command.op==='site_node_pure')return {value:oasNodePure(args.method,args.args)};
  if(command.op==='site_node_handles')return {tabs:(await browser.tabs.query({cookieStoreId:oasSiteContainer||'firefox-default'})).map(tab=>tab.id)};
  if(command.op==='site_node_follow'){
    const tabs=await browser.tabs.query({cookieStoreId:oasSiteContainer||'firefox-default'});
    const fresh=tabs.filter(tab=>!(args.tabs||[]).includes(tab.id));
    if(fresh.length>1)throw Error('SITE_NODE_LOCATOR_COUNT');
    if(fresh.length===1){oasSiteTab=fresh[0].id;await browser.tabs.update(oasSiteTab,{active:true});}
    return poll(command,async()=>{
      oasSiteCheckStatus();
      try{const state=(await message(oasSiteTab,'site_node_dom',{method:'inspect'})).value;return ['interactive','complete'].includes(state.ready)?state:null;}catch(error){if(String(error.message).includes('SITE_LOGIN_REQUIRES_USER'))throw error;return null;}
    });
  }
  if(command.op==='site_node_dom'){
    oasSiteCheckStatus();
    if(['captureRead','capturePage'].includes(args.method)&&args.options?.freeze===true){
      if(oasSiteManual)throw Error('SITE_ACTION_FORBIDDEN');
      const captured=oasSiteArchive?pageCaptures.get(oasSiteTab):null;
      const sameDocument=captured?.document_id===args.options.generation;
      const expires=Math.min(command.expires-750,Date.now()+400);
      // Freeze only bytes captured in this document; no resource waits or fetches.
      args={...args,options:{...args.options,archive:{resources:sameDocument&&Date.now()<expires?captured.resources:{},
        missing:sameDocument?captured.missing+captured.pending.size:1,expires}}};
    }
    if(!['url','inspect','read','exists','value','capture','captureRead','capturePage'].includes(args.method))return message(oasSiteTab,'site_node_dom',args);
    return poll(command,async()=>{
      oasSiteCheckStatus();
      try{return await message(oasSiteTab,'site_node_dom',args);}
      catch(error){
        const reason=String(error?.message||'');
        if(/receiving end does not exist|could not establish connection|message (?:port|channel).*closed|message manager.*disconnect|went out of scope/i.test(reason))return null;
        if(/^(?:SITE_|BROWSER_|ACCESS_|ENDPOINT_|UPSTREAM_|URL_)[A-Z0-9_]+$/.test(reason))throw error;
        throw Error('SITE_NODE_OBSERVATION_FAILED');
      }
    });
  }
  const nodeNavigation=command.op==='site_node_goto';
  if(nodeNavigation)command={...command,op:'site_navigate'};
  if(command.op==='site_reset'){
    if(oasSiteArchive)pageCaptures.delete(oasSiteTab);
    oasSiteArchive=false;
    if(oasSiteContainer){
      const source=await browser.tabs.get(oasSiteTab);
      const keep=await browser.tabs.create({windowId:source.windowId,url:'about:blank',active:true,cookieStoreId:'firefox-default'});
      const tabs=await browser.tabs.query({cookieStoreId:oasSiteContainer});
      if(tabs.length)await browser.tabs.remove(tabs.map(tab=>tab.id));
      await browser.contextualIdentities.remove(oasSiteContainer);
      const neutral=(await browser.tabs.query({cookieStoreId:'firefox-default'})).filter(tab=>tab.id!==keep.id&&tab.url==='about:blank');
      if(neutral.length)await browser.tabs.remove(neutral.map(tab=>tab.id));
    }else if(oasSiteTab!==null)await browser.tabs.remove(oasSiteTab);
    oasSiteTab=null;oasSiteContainer=null;oasSiteMark=null;oasSiteManual=false;
    oasSiteNetwork.length=0;oasSiteStarted.clear();oasSiteStatus.clear();oasSiteCaptureOverflow=false;
    return {cleared:true};
  }
  if(command.op==='site_restore'){
    for(const cookie of args.cookies||[]){
      if(!cookie.session&&cookie.expirationDate<=Date.now()/1000)continue;
      const domain=cookie.domain.replace(/^\./,'');
      const item={url:(cookie.secure?'https://':'http://')+domain+(cookie.path||'/'),name:cookie.name,value:cookie.value,
        path:cookie.path,secure:cookie.secure,httpOnly:cookie.httpOnly,sameSite:cookie.sameSite};
      if(!cookie.hostOnly)item.domain=cookie.domain;
      if(!cookie.session)item.expirationDate=cookie.expirationDate;
      if(cookie.firstPartyDomain)item.firstPartyDomain=cookie.firstPartyDomain;
      if(cookie.partitionKey)item.partitionKey=cookie.partitionKey;
      await browser.cookies.set(item);
    }
    for(const [index,origin]of(args.storage_origins||[]).entries()){
      if(!safeURL(origin))throw Error('SITE_PROFILE_RESTORE_FAILED');
      const parsed=new URL(origin);
      const script=await browser.contentScripts.register({matches:[parsed.protocol+'//'+parsed.hostname+'/*'],allFrames:true,runAt:'document_start',js:[{file:'session-state-'+index+'.js'}]});
      oasStorageScripts.set(origin,script);
    }
    return {restored:true};
  }
  if(oasSiteManual&&!['site_open','site_auth_observe','site_frame'].includes(command.op)){
    const active=(await browser.tabs.query({active:true,lastFocusedWindow:true}))[0];
    if(active)oasSiteTab=active.id;
  }
  if(command.op==='site_open' || command.op==='site_navigate') {
    if(command.op==='site_open'){oasSiteManual=!!args.auth;oasSiteLastAuthClick=null;}
    if(!safeURL(args.url))throw Error('URL_NOT_ALLOWED');
    if(oasSiteTab===null){
      if(args.isolated)oasSiteContainer=(await browser.contextualIdentities.create({name:'OpenAgentSearch site query',color:'blue',icon:'fingerprint'})).cookieStoreId;
      oasSiteTab=(await browser.tabs.create({url:'about:blank',active:true,...(oasSiteContainer?{cookieStoreId:oasSiteContainer}:{})})).id;
    }
    let before=null;try{before=(await message(oasSiteTab,'state')).document_id;}catch{}
    if(command.op==='site_open'){
      oasSiteMark=null;
      if(oasSiteArchive)pageCaptures.delete(oasSiteTab);
      oasSiteArchive=!oasSiteManual&&args.archive===true;
      if(oasSiteArchive)startCapture(oasSiteTab,true,true);
    }
    oasSiteStatus.delete(oasSiteTab);
    const current=await browser.tabs.get(oasSiteTab);
    if(command.op==='site_navigate'&&!oasSiteManual&&!nodeNavigation)await message(oasSiteTab,'site_allow_navigation',{document_id:args.document_id,ref:args.ref,url:args.url});
    const opening={url:args.url.split('#')[0],request:null,failed:false};
    oasSiteOpening=opening;
    try{
    if(command.op==='site_navigate'&&current.url===args.url)await browser.tabs.reload(oasSiteTab,{bypassCache:true});
    else await browser.tabs.update(oasSiteTab,{url:args.url,active:true});
    let signature=null,stable=Date.now();
    return await poll(command,async()=>{
      if(opening.failed&&!oasSiteManual)throw Error('SITE_QUERY_FAILED');
      const tab=await browser.tabs.get(oasSiteTab);
      if(tab.url==='about:blank')return null;
      oasSiteCheckStatus();
      let value;try{value=await message(oasSiteTab,'site_observe',{auth:args.auth});}catch{return null;}
      if(value.document_id===before||!oasSiteReady(value))return null;
      const next=JSON.stringify([value.document_id,value.controls?.map(c=>[c.ref,c.label]),value.results?.slice(0,12)]);
      if(next!==signature){signature=next;stable=Date.now();}
      return value.ready==='complete'||Date.now()-stable>=300?value:null;
    });
    }finally{if(oasSiteOpening===opening)oasSiteOpening=null;}
  }
  if(oasSiteTab===null)throw Error('SITE_BROWSER_CLOSED');
  if(command.op==='site_auth_observe'||command.op==='site_frame'){
    if(!oasSiteManual)throw Error('SITE_ACTION_FORBIDDEN');
    return poll(command,async()=>{
      try{
        const active=(await browser.tabs.query({active:true,lastFocusedWindow:true}))[0];
        if(!active)return null;
        oasSiteTab=active.id;
        const frame=command.op==='site_frame';
        const view=await message(active.id,frame?'site_frame_state':'site_auth_observe',{});
        if(!view?.document_id||frame&&!['interactive','complete'].includes(view.ready))return null;
        const pixels=frame?await browser.tabs.captureTab(active.id,{format:'png'}):null;
        const stamp=await message(active.id,'site_auth_document',{});
        if(stamp?.document_id!==view.document_id||!['interactive','complete'].includes(stamp.ready))return null;
        const current=(await browser.tabs.query({active:true,lastFocusedWindow:true}))[0];
        if(current?.id!==active.id)return null;
        if(oasSiteLastAuthClick?.document_id===view.document_id&&
          (current.status==='loading'||Date.now()-oasSiteLastAuthClick.at<150))return null;
        if(frame&&(view.viewport.width!==stamp.viewport?.width||view.viewport.height!==stamp.viewport?.height))return null;
        return frame?{document_id:view.document_id,frame:pixels,viewport:view.viewport}:view;
      }catch(error){
        // Firefox unregisters the old content script before the replacement is ready.
        // Only read operations can be repeated. Do not record auth receiver messages.
        const reason=String(error?.message||'');
        if(/receiving end does not exist|could not establish connection|message (?:port|channel).*closed|message manager.*disconnect|went out of scope|no tab with id|invalid tab id/i.test(reason))return null;
        if(/^(?:SITE_|BROWSER_|ACCESS_|ENDPOINT_|UPSTREAM_|URL_)[A-Z0-9_]+$/.test(reason))throw error;
        throw Error('SITE_AUTH_OBSERVATION_FAILED');
      }
    });
  }
  if(['site_auth_act','site_cancel_pointer'].includes(command.op)){
    if(!oasSiteManual)throw Error('SITE_ACTION_FORBIDDEN');
    const result=await message(oasSiteTab,command.op,args);
    if(command.op==='site_auth_act'&&['open_sign_in','choose_mode','submit'].includes(args.kind))
      oasSiteLastAuthClick={document_id:args.document_id,at:Date.now()};
    return result;
  }
  if(command.op==='site_export'){
    const frames=await browser.tabs.executeScript(oasSiteTab,{allFrames:true,code:'(()=>{try{return {origin:location.origin,values:Object.entries(sessionStorage)};}catch{return null;}})()'});
    const storages={};for(const frame of frames)if(frame&&safeURL(frame.origin))storages[frame.origin]=frame.values;
    return {cookies:await browser.cookies.getAll({}),storages};
  }
  if(command.op==='site_mark') {
    const evidence_values=Object.values(args.constraints||{});
    let state=await message(oasSiteTab,'site_observe',{evidence_values});
    const trigger=state.controls.find(c=>c.ref===args.trigger_ref);
    const link=typeof trigger?.href==='string'&&/^https?:\/\//.test(trigger.href)&&safeURL(trigger.href)&&trigger.href.split('#')[0]!==state.url?.split('#')[0]?trigger.href:undefined;
    const target_url=typeof args.target_url==='string'&&safeURL(args.target_url)?args.target_url:link;
    // Commit focused fields before recording the values for this submission.
    if(args.trigger_ref&&!target_url){
      await message(oasSiteTab,'site_prepare',{document_id:state.document_id,action:args.trigger_action||{action:'click',ref:args.trigger_ref,purpose:'submit'},manual:false});
      state=await message(oasSiteTab,'site_observe',{evidence_values});
    }
    const parameter_evidence=Object.entries(args.parameters||{}).map(([field,value])=>{
      const control=oasSiteParameterControl(state.controls,field,value,args.parameter_refs?.[field]);
      const display=oasSiteParameterDisplay(control);
      return {field,planned:value,ref:control?.ref,actual:control?.value,display_value:display,matched:oasSiteParameterEqual(control?.value,value)||display===value};
    });
    oasSiteMark={id:args.id,url:state.url,planned_parameters:args.parameters||{},parameter_evidence,evidence_values,kind:target_url?'navigation':'form',target_url,receipts:[],sequence:oasSiteNetworkSequence,start_sequence:oasSiteStartSequence,document_id:state.document_id,revision:state.revision,
      submission:state.submission,at:Date.now(),results:state.results,fields:state.controls.filter(c=>c.value!==undefined).map(c=>({ref:c.ref,value:c.value,name:c.name}))};
    return oasSiteMark;
  }
  if(command.op==='site_observe') {
    const {wait_for_response,...observationArgs}=args;
    const waitForResponse=wait_for_response===true&&!oasSiteManual;
    // Leave one poll interval and transport time to deliver a pending observation.
    const waitUntil=Math.min(Date.now()+1000,command.expires-100);
    return poll(command,async()=>{
      let value;
      try{value=await message(oasSiteTab,'site_observe',{...observationArgs,evidence_values:oasSiteMark?.evidence_values});}catch{value=null;}
      const ready=value&&oasSiteReady(value);
      if(!waitForResponse&&!ready)return null;
      const status=oasSiteStatus.get(oasSiteTab);
      oasSiteCheckStatus();
      const events=oasSiteEvents(value?.url);
      const failed=oasSiteMark&&events.find(e=>e.sequence>oasSiteMark.sequence&&e.started_sequence>oasSiteMark.start_sequence&&e.started_at>=oasSiteMark.at&&oasSiteAssociated(e,value?.url)&&e.status>=400);
      if(failed)throw Error([401,403].includes(failed.status)?'ACCESS_DENIED':'SITE_QUERY_FAILED');
      const authWall=waitForResponse&&value?.auth_wall;
      if(!ready&&!authWall)return null;
      const pending=!!oasSiteMark&&!events.some(e=>e.sequence>oasSiteMark.sequence&&e.started_sequence>oasSiteMark.start_sequence&&e.started_at>=oasSiteMark.at&&oasSiteAssociated(e,value.url)&&e.status>=200&&e.status<400);
      const query_started=!!oasSiteMark&&(!pending||[...oasSiteStarted.values()].some(e=>e.sequence>oasSiteMark.start_sequence&&e.at>=oasSiteMark.at&&oasSiteAssociated(e,value.url)));
      const changed=oasSiteMark&&(value.document_id!==oasSiteMark.document_id||value.results.some(r=>!oasSiteMark.results.some(old=>old.ref===r.ref&&old.text===r.text&&old.epoch===r.epoch)));
      if(!authWall&&oasSiteMark?.revalidation&&value.document_id===oasSiteMark.document_id)return null;
      if(oasSiteMark&&pending&&!oasSiteMark.revalidation&&!value.auth_wall&&value.document_id===oasSiteMark.document_id&&Date.now()-oasSiteMark.at>=1200){
        const before=oasSiteRoute(oasSiteMark.url),after=oasSiteRoute(value.url);
        if(before&&after&&before!==after&&new URL(before).origin===new URL(after).origin){
          // A SPA may render prefetched data without a post-submit request.
          // Confirm its observed result route with one fresh, read-only GET.
          // Do not refresh failed same-URL forms or accept the prefetch itself.
          oasSiteMark.revalidation={url:value.url,at:Date.now()};
          await browser.tabs.reload(oasSiteTab,{bypassCache:true});
          return null;
        }
      }
      // Explicit reads give a still-running request another bounded interval.
      // A received response keeps only the original post-submit DOM grace.
      if(!authWall&&oasSiteMark&&(pending||!changed)){
        if(waitForResponse&&pending){
          if(query_started&&Date.now()<waitUntil)return null;
        }else if(Date.now()-oasSiteMark.at<1200)return null;
      }
      return {...value,network_sequence:oasSiteNetworkSequence,source_status:status,
        query_pending:!!oasSiteMark&&(pending||!changed),query_request_started:query_started,query_response_received:!!oasSiteMark&&!pending,query_capture_complete:!oasSiteCaptureOverflow,
        form_changed_since_submit:!!oasSiteMark&&oasSiteMark.fields.some(old=>value.controls.some(c=>c.ref===old.ref&&c.value!==old.value))};
    });
  }
  if(command.op==='site_verify') {
    if(oasSiteManual)throw Error('SITE_ACTION_FORBIDDEN');
    if(!args.read&&oasSiteCaptureOverflow)throw Error('SITE_RESULT_UNVERIFIED');
    const observe=()=>message(oasSiteTab,'site_observe',{evidence_values:oasSiteMark?.evidence_values});
    const view=await observe();
    if(view.auth_wall)throw Error('ACCESS_DENIED');
    const fresh=oasSiteMark && oasSiteEvents(view.url).filter(e=>e.sequence>oasSiteMark.sequence && e.started_sequence>oasSiteMark.start_sequence && e.started_at>=oasSiteMark.at && oasSiteAssociated(e,view.url) && e.status>=200 && e.status<400);
    if(!args.read && (!fresh?.length || args.submission_id!==oasSiteMark.id))throw Error('SITE_STALE_RESULT');
    const date_bindings=args.read||oasSiteMark.kind==='navigation'?[]:(oasSiteMark.parameter_evidence||[]).filter(p=>p.actual===p.planned&&/^\d{4}-\d{2}-\d{2}$/.test(p.actual)).map(p=>p.actual);
    const cited=new Set([...(args.content_refs||[]),args.empty_ref]);
    const baseline=!args.read&&view.document_id===oasSiteMark.document_id?
      oasSiteMark.results.filter(row=>cited.has(row.ref)).map(({ref,text,epoch})=>({ref,text,epoch})):undefined;
    const proof={...args,document_id:view.document_id,date_bindings,baseline,candidate_refs:view.results.map(r=>r.ref)};
    oasSiteRequireFresh(proof,view.results);
    const captured=oasSiteArchive?pageCaptures.get(oasSiteTab):null;
    // Use only completed bytes. Never wait for resources or a subsequent render.
    const sameDocument=captured?.document_id===view.document_id;
    const expires=Math.min(command.expires-750,Date.now()+400);
    const archive=captured?{resources:sameDocument&&Date.now()<expires?captured.resources:{},
      missing:sameDocument?captured.missing+captured.pending.size:1,expires}:undefined;
    const evidence=await message(oasSiteTab,'site_evidence',{...proof,archive});
    const current=await observe();
    if(current.auth_wall)throw Error('ACCESS_DENIED');
    if(current.document_id!==evidence.document_id || evidence.url && (evidence.url!==view.url || current.url!==evidence.url))
      throw Error('SITE_STALE_RESULT');
    if(args.read&&!oasSiteReady(current))throw Error('SITE_RESULT_UNVERIFIED');
    const response=args.read?null:{...fresh.at(-1),route:undefined,associated:true,association:fresh.at(-1).type==='main_frame'?'navigation':fresh.at(-1).associated?'submitted_values':'route_transition'};
    return {...evidence,submission:args.read?null:{id:oasSiteMark.id,kind:oasSiteMark.kind,target_url:oasSiteMark.target_url,revalidation:oasSiteMark.revalidation,planned_parameters:oasSiteMark.planned_parameters,parameter_evidence:oasSiteMark.parameter_evidence,fields:oasSiteMark.fields,submitted_fields:current.last_submission?.fields||oasSiteMark.fields,response},verified:!evidence.mismatches.length,code:evidence.mismatches.length?'SITE_CONDITION_MISMATCH':null};
  }
  if(['site_prepare','site_identity','site_set_value','site_activate'].includes(command.op))return message(oasSiteTab,command.op,args);
  if(command.op==='site_article')return message(oasSiteTab,'site_read_text',{});
  throw Error('SITE_ACTION_INVALID');
}
