(() => {
  const bridge=globalThis.__oas_bridge;
  delete globalThis.__oas_bridge;
  function call(method,args) {
    const response=JSON.parse(bridge(method,JSON.stringify(args)));
    if(response.error)throw Error(response.error);
    return response.value;
  }
  const pure=(method,args)=>call('_pure',[method,args]);
  const methods=['goto','inspect','read','fill','type','press','click','submit','select','waitFor','wait','url','resolveOption'];
  const page=Object.fromEntries(methods.map(method=>[method,async(...args)=>call(method,args)]));
  page.waitUntil=async(check,{timeout_ms=10000,interval_ms=150}={})=>{
    if(typeof check!=='function'||!Number.isFinite(timeout_ms)||timeout_ms<1||timeout_ms>30000)throw Error('SITE_NODE_LIMIT');
    const end=Date.now()+timeout_ms;
    while(Date.now()<end){const value=await check();if(value)return value;await page.wait(Math.max(50,Math.min(500,interval_ms)));}
    throw Error('SITE_NODE_WAIT_TIMEOUT');
  };
  page.waitForState=async(states,options={})=>page.waitUntil(async()=>{
    const found=[];
    for(const [state,target] of Object.entries(states)){
      const rows=await page.read(target);if(rows.length)found.push({state,rows});
    }
    if(found.length>1)throw Error('SITE_NODE_STATE_AMBIGUOUS');
    return found[0];
  },options);
  page.searchOption=async(field,value,{input,candidates,timeout_ms=5000}={})=>{
    let search=String(value),last={status:'not_found',candidate:null};
    let resolutions=0,staleRetries=0,stableMiss=false;
    const attempted=[];
    for(let attempt=0;attempt<3;attempt++){
      stableMiss=false;
      await page.fill(input,search);
      const ready=await page.waitUntil(async()=>{
        const control=(await page.inspect(input)).controls.find(c=>c.value!==undefined);
        if(!control||control.value!==search)return {overwritten:true};
        return (await page.read(candidates)).length?{ready:true}:false;
      },{timeout_ms,interval_ms:350}).catch(error=>{if(error.message==='SITE_NODE_WAIT_TIMEOUT')return {ready:false};throw error;});
      if(ready.overwritten)continue;
      if(resolutions>=3)break;
      resolutions++;
      if(!attempted.includes(search))attempted.push(search);
      try{last=await page.resolveOption(field,candidates,{search_text:search,attempted_searches:[...attempted]});}
      catch(error){if(error.message==='SITE_DOCUMENT_CHANGED'&&attempt<2&&staleRetries<1){staleRetries++;resolutions--;continue;}throw error;}
      const control=(await page.inspect(input)).controls.find(c=>c.value!==undefined);
      if(!control||control.value!==search)continue;
      if(last.status==='selected'||last.status==='ambiguous')return last;
      stableMiss=last.status==='not_found';
      if(!last.search_text||attempted.includes(last.search_text))return last;
      search=last.search_text;
    }
    if(stableMiss)return {...last,search_text:null,lookup_exhausted:true,attempted_searches:attempted};
    throw Error('SITE_NODE_STATE_UNSTABLE');
  };
  Object.defineProperty(globalThis,'__oas_page',{value:Object.freeze(page)});
  Object.defineProperty(globalThis,'__oas_context',{value:value=>{
    const freeze=item=>{if(item&&typeof item==='object'&&!Object.isFrozen(item)){for(const child of Object.values(item))freeze(child);Object.freeze(item);}return item;};
    return freeze(value);
  }});

  class URLSearchParams {
    constructor(value='',changed=null) {
      this.query=pure('params',{method:'construct',value}).query;
      this.changed=changed;
    }
    apply(method,args=[]) {
      const result=pure('params',{query:this.query,method,args});
      this.query=result.query;
      if(this.changed&&['append','set','delete','sort'].includes(method))this.changed(this.query);
      return result.value;
    }
    append(...args){this.apply('append',args);}
    set(...args){this.apply('set',args);}
    delete(...args){this.apply('delete',args);}
    get(...args){return this.apply('get',args);}
    getAll(...args){return this.apply('getAll',args);}
    has(...args){return this.apply('has',args);}
    sort(){this.apply('sort');}
    get size(){return this.apply('size');}
    entries(){return this.apply('entries')[Symbol.iterator]();}
    keys(){return this.apply('keys')[Symbol.iterator]();}
    values(){return this.apply('values')[Symbol.iterator]();}
    forEach(fn,thisArg){for(const [key,value] of this.entries())fn.call(thisArg,value,key,this);}
    [Symbol.iterator](){return this.entries();}
    toString(){return this.query;}
  }
  class URL {
    constructor(value,base) {
      this.data=pure('url',{value:String(value),base:base===undefined?null:String(base)});
      this.params=new URLSearchParams(this.data.search,query=>{this.data=pure('url',{value:this.data.href,key:'search',update:query});});
    }
    get searchParams(){this.params.query=this.data.search.replace(/^\?/,'');return this.params;}
    toString(){return this.data.href;}
    toJSON(){return this.data.href;}
    static canParse(value,base){try{new URL(value,base);return true;}catch{return false;}}
  }
  for(const key of ['href','origin','protocol','username','password','host','hostname','port','pathname','search','hash'])
    Object.defineProperty(URL.prototype,key,{get(){return this.data[key];},...(key==='origin'?{}:{set(value){this.data=pure('url',{value:this.data.href,key,update:String(value)});}})});
  class DateTimeFormat {
    constructor(locales,options){this.locales=locales;this.options=options;}
    format(value=Date.now()){return pure('date',{locales:this.locales,options:this.options,method:'format',values:[Number(value)]});}
    formatToParts(value=Date.now()){return pure('date',{locales:this.locales,options:this.options,method:'formatToParts',values:[Number(value)]});}
    resolvedOptions(){return pure('date',{locales:this.locales,options:this.options,method:'resolvedOptions',values:[]});}
    formatRange(start,end){return pure('date',{locales:this.locales,options:this.options,method:'formatRange',values:[Number(start),Number(end)]});}
  }
  class TextEncoder {
    get encoding(){return 'utf-8';}
    encode(value=''){return new Uint8Array(pure('encode',{value:String(value)}));}
    encodeInto(value,destination){const result=pure('encodeInto',{value:String(value),length:destination.length});destination.set(result.bytes);return {read:result.read,written:result.written};}
  }
  class TextDecoder {
    constructor(label='utf-8',options={}){this.label=label;this.options=options;}
    decode(value=new Uint8Array(),options={}){if(options.stream)throw Error('Streaming decoding is unavailable');return pure('decode',{label:this.label,options:this.options,value:Array.from(new Uint8Array(value.buffer||value,value.byteOffset||0,value.byteLength))});}
  }
  Object.assign(globalThis,{URL,URLSearchParams,Intl:Object.freeze({DateTimeFormat}),TextEncoder,TextDecoder,
    atob:value=>pure('atob',{value:String(value)}),btoa:value=>pure('btoa',{value:String(value)})});
})();
