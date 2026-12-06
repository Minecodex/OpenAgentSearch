(() => {
  const bridge=globalThis.__oas_bridge;
  delete globalThis.__oas_bridge;
  function call(method,args) {
    const response=JSON.parse(bridge(method,JSON.stringify(args)));
    if(response.error)throw Error(response.error);
    return response.value;
  }
  const pure=(method,args)=>call('_pure',[method,args]);
  const methods=['goto','inspect','read','fill','type','press','click','submit','select','waitFor','wait','url'];
  Object.defineProperty(globalThis,'__oas_page',{value:Object.freeze(Object.fromEntries(methods.map(method=>[method,async(...args)=>call(method,args)])))});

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
