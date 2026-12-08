const oasSlotRoutes=new Map(),oasControllers=new Map(),oasClosedContexts=new Map();
if(OAS_SHARED)browser.proxy.onRequest.addListener(details=>{
  const route=oasSlotRoutes.get(details.cookieStoreId);
  if(OAS_NATIVE_DEBUG && details.type==='main_frame')console.log('Native proxy selection:',JSON.stringify({tab:details.tabId,store:details.cookieStoreId,port:route?.active?route.port:9,active:route?.active===true,key:route?.key?.slice(0,8)}));
  return [{type:'http',host:'127.0.0.1',port:route?.active?route.port:9,
    connectionIsolationKey:route?.key||'blocked'},null];
},{urls:['<all_urls>']});
if(OAS_SHARED&&OAS_NATIVE_DEBUG)browser.proxy.onError.addListener(details=>console.error('Native proxy error:',String(details.message).replace(/https?:\S+/g,'[url]').slice(0,300)));
async function oasDispatch(command) {
  for(const [id,expires]of oasClosedContexts)if(expires<Date.now())oasClosedContexts.delete(id);
  if(command.op==='inventory'&&OAS_SHARED){
    const tabs=await browser.tabs.query({});
    return {contexts:oasControllers.size,readers:[...oasControllers.values()].reduce((n,c)=>n+c.readerCount,0),tabs:tabs.length,scoped_tabs:tabs.filter(t=>t.cookieStoreId!=='firefox-default').length};
  }
  if(command.op==='context_open') {
    if(!OAS_SHARED||!command.args.context||!Number.isInteger(command.args.port)||command.args.port<1||command.args.port>65535)throw Error('BROWSER_FAILED');
    if(oasControllers.has(command.args.context))throw Error('BROWSER_FAILED');
    if(oasClosedContexts.has(command.args.context))throw Error('BROWSER_FAILED');
    const identity=await browser.contextualIdentities.create({name:'OpenAgentSearch slot',color:'blue',icon:'fingerprint'});
    if(oasClosedContexts.has(command.args.context)){await browser.contextualIdentities.remove(identity.cookieStoreId);throw Error('BROWSER_FAILED');}
    const route={port:command.args.port,key:command.args.context,active:false};
    oasSlotRoutes.set(identity.cookieStoreId,route);
    oasControllers.set(command.args.context,oasController(identity.cookieStoreId,route));
    return {opened:true};
  }
  if(command.op==='context_close') {
    oasClosedContexts.set(command.args.context,Date.now()+60000);
    const context=oasControllers.get(command.args.context);
    if(context){await context.close();oasControllers.delete(command.args.context);}
    return {closed:true};
  }
  if(command.context) {
    const context=oasControllers.get(command.context);
    if(!context)throw Error('BROWSER_FAILED');
    if(command.op==='context_active'){context.setActive(command.args.active===true);return {updated:true};}
    return context.run(command);
  }
  if(OAS_SHARED&&command.op!=='health')throw Error('BROWSER_FAILED');
  return oasDefaultController.run(command);
}
