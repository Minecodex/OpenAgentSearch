// Pure browser standards are shared with the interpreter through this fixed dispatch.
function oasNodePure(method,args) {
  if(method==='url'){
    const value=args.base==null?new URL(args.value):new URL(args.value,args.base);
    if(args.key){
      if(!['href','protocol','username','password','host','hostname','port','pathname','search','hash'].includes(args.key))throw Error('SITE_ACTION_INVALID');
      value[args.key]=args.update;
    }
    return Object.fromEntries(['href','origin','protocol','username','password','host','hostname','port','pathname','search','hash'].map(key=>[key,value[key]]));
  }
  if(method==='params'){
    if(args.method==='construct')return {query:new URLSearchParams(args.value).toString()};
    const value=new URLSearchParams(args.query);
    if(!['append','set','delete','get','getAll','has','sort','size','entries','keys','values'].includes(args.method))throw Error('SITE_ACTION_INVALID');
    let result=args.method==='size'?value.size:value[args.method](...(args.args||[]));
    if(['entries','keys','values'].includes(args.method))result=Array.from(result);
    return {query:value.toString(),value:result??null};
  }
  if(method==='date'){
    if(!['format','formatToParts','resolvedOptions','formatRange'].includes(args.method))throw Error('SITE_ACTION_INVALID');
    return new Intl.DateTimeFormat(args.locales,args.options)[args.method](...(args.values||[]));
  }
  if(method==='encode')return Array.from(new TextEncoder().encode(args.value));
  if(method==='encodeInto'){
    const encoder=new TextEncoder(),length=Math.min(args.length,encoder.encode(args.value).length);
    const destination=new Uint8Array(length),result=encoder.encodeInto(args.value,destination);
    return {...result,bytes:Array.from(destination.slice(0,result.written))};
  }
  if(method==='decode')return new TextDecoder(args.label,args.options).decode(new Uint8Array(args.value));
  if(method==='atob')return atob(args.value);
  if(method==='btoa')return btoa(args.value);
  throw Error('SITE_ACTION_INVALID');
}
