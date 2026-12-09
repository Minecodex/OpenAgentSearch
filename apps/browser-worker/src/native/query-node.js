// Fixed DOM bridge for the query-node SDK. Uploaded code runs in QuickJS.
let oasNodeInput=null;
let oasNodeInputLabel='';
function oasNodeDOM(method,target,options={}) {
  if(method!=='url'&&typeof oasAuthObserve==='function'){
    const challenge=oasAuthObserve().challenge?.kind;
    if(['qr','sms','captcha','password'].includes(challenge))throw Error('SITE_LOGIN_REQUIRES_USER');
  }
  const visible=node=>oasSiteVisible(node)&&oasSiteDisplayed(node)&&!node.closest('[data-private]');
  const privateControl=node=>oasSiteSensitive(node)||node.matches('input[type=file]');
  const plain=node=>oasSiteDisplay(node,false,'script,style,noscript,template,iframe,frame,object,embed,input,textarea,select,option,[data-private]').text;
  function text(node) {
    const rendered=plain(node),names=[];
    const selector='[role=link][aria-label],[role=img][aria-label]';
    for(const item of [...(node.matches(selector)?[node]:[]),...node.querySelectorAll(selector)].slice(0,200)){
      const name=item.getAttribute('aria-label')?.trim();
      if(name&&visible(item)&&!privateControl(item)&&!plain(item).trim()&&!rendered.includes(name)&&!names.includes(name))names.push(name);
    }
    return [rendered,...names].filter(Boolean).join('\n');
  }
  const label=node=>(node.getAttribute('aria-label')||(node.labels?.[0]&&text(node.labels[0]))||node.getAttribute('placeholder')||node.title||text(node)||node.name||'').trim();
  function path(node) {
    if(node.id&&document.querySelectorAll('#'+CSS.escape(node.id)).length===1)return '#'+CSS.escape(node.id);
    const parts=[];
    for(let current=node;current&&current!==document.documentElement;current=current.parentElement){
      if(current.id&&document.querySelectorAll('#'+CSS.escape(current.id)).length===1){parts.unshift('#'+CSS.escape(current.id));break;}
      const siblings=[...(current.parentElement?.children||[])].filter(n=>n.localName===current.localName);
      parts.unshift(current.localName+(siblings.length>1?':nth-of-type('+(siblings.indexOf(current)+1)+')':''));
    }
    return parts.join('>');
  }
  function select(spec) {
    spec=typeof spec==='string'?{css:spec}:(spec||{});
    const nodes=[...document.querySelectorAll(spec.css||'*')];
    if(nodes.length>100000)throw Error('SITE_NODE_LIMIT');
    return nodes.filter(node=>visible(node)&&!privateControl(node)).filter(node=>{
      if(spec.role&&node.getAttribute('role')!==spec.role)return false;
      const expected=spec.label||spec.text;
      const actual=spec.label?label(node):(text(node)||node.getAttribute('aria-label')||'');
      return !expected||(spec.exact?actual.trim()===expected:actual.includes(expected));
    });
  }
  function one() {
    const nodes=select(target);
    if(nodes.length!==1)throw Error('SITE_NODE_LOCATOR_COUNT');
    const node=nodes[0];
    if(oasSiteSensitive(node)||node.closest('[data-private]'))throw Error('SITE_ACTION_FORBIDDEN');
    return node;
  }
  const doc=()=>({url:publicURL(location.href,true),generation:oasDocument,ready:document.readyState});
  if(method==='url')return doc().url;
  function publicURL(value,strict=false) {
    try{
      const u=new URL(value,location.href);
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return '';
      // Firefox's content-script Xray exposes these native methods but not
      // the page-realm iterator returned by keys().
      const keys=[];u.searchParams.forEach((_,key)=>keys.push(key));
      for(const key of keys)if(/^(?:token|access_token|auth|authorization|signature|api_key|apikey|csrf|nonce|sessionid|sid|password|secret)$/i.test(key))u.searchParams.delete(key);
      return u.href;
    }catch(error){
      if(strict)throw Error('SITE_NODE_URL_'+String(error.name).toUpperCase()+'_'+(error.lineNumber||0));
      return '';
    }
  }
  function cleanHTML(node) {
    if(node.matches('input,textarea,select')&&!queryField(node))return '';
    const clone=node.cloneNode(true);
    const originals=[node,...node.querySelectorAll('*')],copies=[clone,...clone.querySelectorAll('*')];
    for(let i=0;i<originals.length;i++)if(!oasSiteDisplayed(originals[i])||originals[i].closest('[data-private]'))copies[i].remove();
    for(let i=0;i<originals.length;i++)if(originals[i].matches('input,textarea,select')&&!queryField(originals[i]))copies[i].remove();
    for(const item of clone.querySelectorAll('script,style,noscript,iframe,object,embed,input[type=hidden],input[type=password],input[type=file],[data-private]'))item.remove();
    for(const item of [clone,...clone.querySelectorAll('*')]){
      for(const attr of [...item.attributes])if(/^on/i.test(attr.name)||/nonce|token|secret|csrf|password|session/i.test(attr.name))item.removeAttribute(attr.name);
      for(const name of ['href','src','action','formaction'])if(item.hasAttribute(name)){
        const safe=publicURL(item.getAttribute(name));
        if(safe)item.setAttribute(name,safe);else item.removeAttribute(name);
      }
    }
    return clone.outerHTML.slice(0,240000);
  }
  function markdown(node,removed=null) {
    if(!(removed instanceof Set))removed=null;
    if(removed?.has(node))return '';
    if(node.nodeType===3)return node.textContent;
    if(node.nodeType!==1||!visible(node)||node.matches('script,style,noscript,input,textarea,select,button,iframe,object,embed,[data-private]'))return '';
    if(node.matches('table,[role=table],[role=grid]')){
      const rows=[...node.querySelectorAll('tr,[role=row]')].filter(row=>row.closest('table,[role=table],[role=grid]')===node&&visible(row)&&(!removed||![...removed].some(root=>root.contains(row))));
      return tableMarkdown(node,rows);
    }
    let value=[...node.childNodes].map(child=>markdown(child,removed)).join('');
    if(!value.trim()&&node.matches('[role=link][aria-label],[role=img][aria-label]'))value=node.getAttribute('aria-label').trim();
    const url=node.localName==='a'&&publicURL(node.href);
    if(url)value='['+value.trim()+']('+url+')';
    if(/^h[1-6]$/.test(node.localName))value='\n'+'#'.repeat(Number(node.localName[1]))+' '+value+'\n';
    if(node.localName==='li')value='\n- '+(value.trim()?value:'[empty slot]');
    if(node.localName==='br')value='\n';
    if(['div','p','section','article','main'].includes(node.localName))value='\n'+value+'\n';
    return value;
  }
  function tableMarkdown(node,rows) {
    const table=node.matches('table,[role=table],[role=grid]')?node:node.closest('table,[role=table],[role=grid]');
    const headers=[...(table?.querySelectorAll('tr,[role=row]')||[])].filter(row=>row.closest('table,[role=table],[role=grid]')===table&&visible(row)&&oasSiteHeaderRow(row)).flatMap(oasSiteCells).filter(visible);
    const cellText=cell=>markdown(cell).trim().replaceAll('|','\\|').replace(/\s*\n\s*/g,'<br>');
    const merged=rows.some(row=>oasSiteCells(row).some(cell=>(cell.colSpan||1)>1||(cell.rowSpan||1)>1));
    if(merged&&headers.length){
      let carried=[];
      const records=rows.filter(row=>!oasSiteHeaderRow(row));
      return '\n'+records.map((row,index)=>{
        const own=oasSiteCells(row).filter(visible),cells=[...carried.map(item=>item.cell),...own].sort((a,b)=>(oasSiteColumn(a)?.start||0)-(oasSiteColumn(b)?.start||0));
        carried=carried.map(item=>({...item,remaining:item.remaining-1})).filter(item=>item.remaining>0);
        for(const cell of own){const height=cell.rowSpan===0?records.length-index:cell.rowSpan||Number(cell.getAttribute('aria-rowspan'))||1;if(height>1)carried.push({cell,remaining:height-1});}
        return '\n'+(index+1)+'. '+cells.map(cell=>{
        const column=oasSiteColumn(cell),names=column?headers.filter(header=>{const head=oasSiteColumn(header);return head&&head.start<column.end&&head.end>column.start;}).map(text):[];
        return '\n   - '+[...new Set(names.map(name=>name.trim().replace(/\s*\n\s*/g,' / ')))].join(' / ')+': '+cellText(cell);
        }).join('');
      }).join('\n')+'\n';
    }
    const grid=rows.map(row=>oasSiteCells(row).filter(visible).map(cellText)).filter(row=>row.length);
    return '\n'+grid.map((row,index)=>'| '+row.join(' | ')+' |'+(index===0?'\n| '+row.map(()=>'---').join(' | ')+' |':'')).join('\n')+'\n';
  }
  function safeAction(node,kind) {
    if(node.disabled||oasSiteUnsafeControl(node)||node.matches('input[type=password],input[type=file],input[type=hidden]'))return false;
    if(['fill','type'].includes(kind)&&node.readOnly)return false;
    const form=node.form||node.closest('form,[role=form]');
    if(form&&!queryScope(form))return false;
    if(['fill','type','select'].includes(kind))return queryField(node);
    if(kind==='press')return node===document.activeElement||queryField(node)||!!oasSiteCandidateOwner(node,oasNodeInput);
    if(queryField(node))return true;
    if(oasSiteActions(node,label(node)).some(action=>action.startsWith('click:')))return true;
    if(['click','submit'].includes(kind)&&node.matches('button,a,[role=button],input[type=submit]')&&oasSiteQuery.test(label(node))){
      for(let scope=node.parentElement,depth=0;scope&&!scope.matches('body,html')&&depth<16;scope=scope.parentElement,depth++)if(queryScope(scope))return true;
    }
    if(oasSiteCandidateOwner(node,oasNodeInput)||oasSiteCalendarChoice(node,oasNodeInput)||linkedCandidate(node))return true;
    // Date dialogs can move focus between their own fields and confirmation.
    const dialog=node.closest('[role=dialog],[class*=calendar i],[class*=datepicker i]');
    if(dialog&&oasNodeInput&&queryField(oasNodeInput)&&/日期|时间|\bdate\b/i.test(label(oasNodeInput)))return true;
    if(oasNodeInput&&queryField(oasNodeInput)&&node.matches('li,div,span,a,[role=option]')){
      for(let popup=node.parentElement,depth=0;popup&&!popup.matches('body,html')&&depth<6;popup=popup.parentElement,depth++){
        if(/suggest|autocomplete|typeahead|dropdown|listbox|city|station|airport|location/i.test(popup.id+' '+popup.className)&&
            !popup.contains(oasNodeInput)&&visible(popup)&&(popup.innerText||'').length<16000)return true;
      }
    }
    return /^(?:重新加载|重试|retry|reload)$/i.test(label(node));
  }
  function queryScope(scope) {
    if(oasSiteAccount.test(oasSiteHints(scope,['id','name','action','aria-label'])))return false;
    if(scope.matches('form,[role=form],[role=search]')&&oasSiteQueryForm(scope))return true;
    const fields=[...scope.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(visible);
    if(!fields.length||fields.length>32||fields.some(n=>privateControl(n)||oasSiteUnsafeControl(n)))return false;
    return [...scope.querySelectorAll('button,a,[role=button],input[type=submit]')].some(n=>visible(n)&&oasSiteQuery.test(label(n)))||
      scope.localName==='form'&&scope.method.toLowerCase()==='get'&&fields.some(n=>/city|station|zip|forecast/i.test(label(n)+' '+n.name));
  }
  function queryField(node) {
    if(oasSiteQueryField(node))return true;
    if(!node.matches('input,textarea,select,[role=combobox],[role=listbox],[aria-haspopup=listbox]')||oasSiteSensitive(node)||oasSiteUnsafeControl(node))return false;
    if(['password','hidden','file','submit','reset'].includes(node.type)||node.type==='button'&&!node.matches('[role=combobox],[role=listbox],[aria-haspopup=listbox]'))return false;
    if(node===oasNodeInput&&label(node)===oasNodeInputLabel)return true;
    if(node!==oasNodeInput&&oasNodeInput&&oasNodeInputLabel&&label(node)===oasNodeInputLabel&&queryField(oasNodeInput)&&node.matches('input[role=combobox][aria-controls]')&&
       node.getAttribute('aria-controls').split(/\s+/).some(id=>document.getElementById(id)?.isConnected))return true;
    for(let scope=node.parentElement,depth=0;scope&&!scope.matches('body,html')&&depth<16;scope=scope.parentElement,depth++)if(queryScope(scope))return true;
    return false;
  }
  function linkedCandidate(node) {
    if(!oasNodeInput||!queryField(oasNodeInput))return false;
    return (oasNodeInput.getAttribute('aria-controls')||oasNodeInput.getAttribute('aria-owns')||'').split(/\s+/).some(id=>{
      const popup=document.getElementById(id);
      return popup&&visible(popup)&&popup.contains(node)&&!popup.contains(oasNodeInput)&&(popup.matches('[role=listbox]')||!!node.closest('[role=option]'));
    });
  }
  // Host-owned collection: opaque references belong to this live document.
  // Uploaded query modules cannot call these methods or choose final material.
  function captureMembers(node) {
    if(node.matches('table,tbody,[role=table],[role=grid]'))return [...node.querySelectorAll('tr,[role=row]')].filter(visible);
    if(node.matches('ul,ol,dl,[role=list]'))return [...node.children].filter(visible);
    return null;
  }
  function captureSlice(node,limit=500) {
    const members=captureMembers(node);
    if(!members)return null;
    const table=node.matches('table,tbody,[role=table],[role=grid]'),headers=table?members.filter(oasSiteHeaderRow):[],records=members.filter(n=>!headers.includes(n));
    return {nodes:[...headers,...records.slice(0,limit)],total:records.length,limited:records.length>limit};
  }
  function captureText(node,limit=500) {
    const selection=captureSlice(node,limit);
    return selection?selection.nodes.map(text).join('\n').trim():text(node).trim();
  }
  if(method==='capture'){
    const values=(options.values||[]).filter(v=>typeof v==='string'||typeof v==='number').map(v=>String(v).replace(/\s/g,'')).filter(Boolean).slice(0,32);
    const query_values=[...document.querySelectorAll('input,select,textarea')].filter(n=>visible(n)&&!privateControl(n)&&queryField(n)).slice(0,64).map(n=>({label:label(n),value:n.value,checked:n.matches('input[type=checkbox],input[type=radio]')?n.checked:undefined,selector:path(n),matches_query:values.includes(String(n.value).replace(/\s/g,''))}));
    if(options.outline===false)return {...doc(),title:document.title,regions:[],query_values,truncated:false};
    const candidates=[...document.querySelectorAll('h1,h2,h3,h4,main,article,section,table,tbody,ul,ol,dl,div[id],p,[role=main],[role=table],[role=grid]')];
    const found=[],seen=new Set();
    for(const node of candidates.slice(0,1500)){
      if(!visible(node)||node.closest('nav,footer,aside,[role=navigation],[data-private]')||privateControl(node))continue;
      const content=captureText(node);if(content.length<4||seen.has(content))continue;
      seen.add(content);
      const semantic=node.matches('main,article,[role=main]')?40:node.matches('table,tbody,ul,ol,dl,[role=table],[role=grid]')?25:node.matches('h1,h2,h3,h4')?15:5;
      const score=semantic+values.filter(v=>content.replace(/\s/g,'').includes(v)).length*6;
      found.push({node,score,content});
    }
    found.sort((a,b)=>b.score-a.score);
    const selected=found.slice(0,120).sort((a,b)=>a.node===b.node?0:a.node.compareDocumentPosition(b.node)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
    const regions=selected.map(({node,content})=>({ref:oasSiteRef(node),tag:node.localName,text:content.slice(0,1200),chars:content.length,date_context:oasSiteDateContext(node),
      rows:captureSlice(node)?.total||0,region_truncated:captureSlice(node)?.limited||false,graphics:node.querySelectorAll('canvas,svg').length}));

    return {...doc(),title:document.title,regions,query_values,truncated:found.length>selected.length||candidates.length>1500};
  }
  if(method==='capturePage'){
    if(options.generation!==oasDocument||!document.body)throw Error('SITE_DOCUMENT_CHANGED');
    return oasNodeDOM('captureRead',[oasSiteRef(document.body)],{...options,full_page:true});
  }
  if(method==='captureRead'){
    if(options.generation!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
    if(!Array.isArray(target)||!target.length||target.length>20)throw Error('SITE_NODE_OUTPUT_INVALID');
    const nodes=target.map(ref=>oasSiteNodes.get(ref));
    if(nodes.some(node=>!node||!visible(node)||privateControl(node)||node.closest('[data-private]')))throw Error('SITE_DOCUMENT_CHANGED');
    const selected=[...new Set(nodes)],bounded=Number.isInteger(options.max_records);
    const collections=bounded?selected.filter(node=>captureMembers(node)).filter(node=>!selected.some(other=>other!==node&&captureMembers(other)&&other.contains(node))):[];
    const unique=selected.filter(node=>collections.includes(node)||!selected.some(other=>other!==node&&other.contains(node)));
    const fullPage=options.full_page===true,fullLimit=Math.max(1,Math.min(100001,Number(options.max_chars)||100001));
    const privatePage='form,dialog,[role=dialog],[role=textbox],[contenteditable]:not([contenteditable=false]),[data-private]';
    let remaining=fullPage?fullLimit:80000;
    const documents=unique.map(node=>{
      const recordLimit=bounded?Math.max(1,Math.min(500,options.max_records)):500,excluded=collections.filter(other=>other!==node&&node.contains(other)),selection=excluded.length?null:captureSlice(node,recordLimit);
      const privacy=fullPage?[...node.querySelectorAll(privatePage)]:[];
      const omitted=[...excluded,...privacy];
      const full=fullPage?oasSiteDisplay(node,false,'script,style,noscript,template,iframe,frame,object,embed,input,textarea,select,option,'+privatePage,4*1024*1024).text.trim():excluded.length?oasSiteDisplay(node,false,'script,style,noscript,template,iframe,frame,object,embed,input,textarea,select,option,[data-private],'+excluded.map(path).join(',')).text.trim():captureText(node,recordLimit);
      let rawMD=omitted.length?markdown(node,new Set(omitted)):selection?.limited?selection.nodes.map(markdown).join('\n'):markdown(node);
      if(selection&&node.matches('table,tbody,[role=table],[role=grid]'))rawMD=tableMarkdown(node,selection.nodes);
      const md=rawMD.replace(/\n{3,}/g,'\n\n').trim(),limit=Math.max(0,remaining);remaining-=Math.min(full.length,limit);
      const date_contexts=[node,...node.querySelectorAll('h1,h2,h3,li,p,time')].filter(visible).filter(item=>!omitted.some(root=>root.contains(item))).slice(0,200).map(item=>({text:text(item).slice(0,180),context:oasSiteDateContext(item)})).filter(item=>item.context);
      if(fullPage){
        const chars=Array.from(full||md),mdChars=Array.from(md);
        return {...doc(),ref:oasSiteRef(node),selector:path(node),tag:node.localName,text:chars.slice(0,fullLimit).join(''),markdown:mdChars.slice(0,fullLimit).join(''),date_contexts,
          truncated:chars.length>fullLimit||mdChars.length>fullLimit,full_chars:chars.length,markdown_characters:mdChars.length,total_rows:null,record_limit:null,graphics:node.querySelectorAll('canvas,svg').length};
      }
      return {...doc(),ref:oasSiteRef(node),selector:path(node),tag:node.localName,text:full.slice(0,limit),markdown:md.slice(0,Math.min(80000,limit*3)),date_contexts,
        truncated:full.length>limit||md.length>Math.min(80000,limit*3)||selection?.limited||false,full_chars:full.length,total_rows:selection?.total||0,record_limit:recordLimit,graphics:node.querySelectorAll('canvas,svg').length};
    }).filter(row=>row.text&&row.markdown);
    if(fullPage){
      const pageCharacters=documents.reduce((sum,d)=>sum+Math.max(d.full_chars,d.markdown_characters),0);
      return {...doc(),title:document.title,page_characters:pageCharacters,documents,
        ...(options.freeze===true&&pageCharacters<fullLimit?{_archive:oasSiteArchive(options.archive||{resources:{},missing:1,expires:Date.now()+400})}:{})};
    }
    if(options.freeze===true)return {...doc(),documents,_archive:oasSiteArchive(options.archive||{resources:{},missing:1,expires:Date.now()+400})};
    return documents;
  }
  if(method==='inspect'){
    const root=target?select(target)[0]:document.body;
    if(!root)return {...doc(),controls:[],regions:[],text:'',html:''};
    const control='input,textarea,select,button,a[href],[role=button],[role=combobox],[role=option],[role=tab],[contenteditable=true],[onclick],[tabindex],li,summary';
    const controls=[...(root.matches(control)?[root]:[]),...root.querySelectorAll(control)].filter(visible).filter(n=>!privateControl(n)).slice(0,500).map(node=>({
      selector:path(node),tag:node.localName,type:node.type,role:node.getAttribute('role'),label:label(node).slice(0,700),value:node.matches('input,textarea,select')&&!queryField(node)?undefined:node.value,
      readonly:node.readOnly,disabled:node.disabled,min:node.getAttribute('min'),max:node.getAttribute('max'),checked:node.matches('input[type=checkbox],input[type=radio]')?node.checked:undefined,href:node.localName==='a'?publicURL(node.href):undefined,
      controls:node.getAttribute('aria-controls'),expanded:node.getAttribute('aria-expanded'),
      options:node.localName==='select'&&queryField(node)?[...node.options].filter(o=>!privateControl(o)&&!o.closest('[data-private]')).map(o=>({value:o.value,text:o.text,selected:o.selected})):undefined
    }));
    const regions=[...root.querySelectorAll('h1,h2,h3,h4,table,main,article,section,div[id],p[id],ul[id]')].filter(visible).filter(n=>n.innerText?.trim().length>3).slice(0,400)
      .map(node=>({selector:path(node),tag:node.localName,text:text(node).trim().slice(0,280)}));
    return {...doc(),title:document.title,controls,regions,text:text(root).slice(0,120000),html:cleanHTML(root)};
  }
  if(method==='exists')return select(target).some(n=>!options.text||(n.innerText||n.value||'').includes(options.text));
  if(method==='value'){const node=one();return {...doc(),selector:path(node),value:node.value};}
  if(method==='locate'||method==='focus'){
    const node=one(),kind=options.method;
    if(options.generation&&options.generation!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
    if(!safeAction(node,kind))throw Error('SITE_ACTION_FORBIDDEN');
    node.scrollIntoView({block:'center',inline:'center'});
    if(node.matches('input,textarea,select,[role=combobox],[role=listbox],[aria-haspopup=listbox]')&&queryField(node)){oasNodeInput=node;oasNodeInputLabel=label(node);}
    if(method==='focus')node.focus();
    const rect=node.getBoundingClientRect();
    const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    if(method==='locate'&&hit&&hit!==node&&!node.contains(hit)&&!(hit.localName==='label'&&hit.control===node))throw Error('SITE_NODE_INTERCEPTED');
    return {...doc(),selector:path(node),tag:node.localName,type:node.type,label:label(node).slice(0,700),value:node.value,
      readonly:node.readOnly,x:rect.x+rect.width/2+window.mozInnerScreenX,y:rect.y+rect.height/2+window.mozInnerScreenY};
  }
  if(method==='select'){
    const node=one();
    if(node.localName!=='select'||!safeAction(node,'select'))throw Error('SITE_ACTION_FORBIDDEN');
    const all=[...node.options],byValue=all.filter(o=>o.value===String(options.value));
    const matches=byValue.length?byValue:all.filter(o=>(o.label||o.text)===String(options.value));
    if(matches.length>1)throw Error('SITE_NODE_OPTION_AMBIGUOUS');
    const option=matches[0];
    if(!option||option.disabled||option.parentElement?.disabled===true||privateControl(option)||option.closest('[data-private]'))throw Error('SITE_VALUE_INVALID');
    node.selectedIndex=all.indexOf(option);node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));
    return {value:node.value};
  }
  if(method==='inputEvents'||method==='setValue'){
    const node=one();
    if(!safeAction(node,'type')||node.readOnly)throw Error('SITE_ACTION_FORBIDDEN');
    const text=String(options.value),last=Array.from(text).at(-1)||'Unidentified';
    if(method==='setValue'){
      const prototype=node.localName==='textarea'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,text);
    }
    node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));
    node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:text}));
    node.dispatchEvent(new Event('change',{bubbles:true}));
    node.dispatchEvent(new KeyboardEvent('keyup',{bubbles:true,key:last,keyCode:229,which:229}));
    if(method==='setValue'&&(node.value!==text||node.validity&&!node.validity.valid))throw Error('SITE_VALUE_INVALID');
    return {value:node.value};
  }
  if(method==='read'){
    const nodes=select(target);
    if(nodes.length>500)throw Error('SITE_NODE_LIMIT');
    return nodes.map(node=>({...doc(),selector:path(node),tag:node.localName,in_form:!!node.closest('form'),text:text(node).trim().slice(0,60000),
      properties:Object.fromEntries([...node.attributes].filter(a=>/^(?:id|value|title|aria-label|data-(?:[\w]+-)*(?:code|value|id|key|name))$/i.test(a.name)&&!/secret|token|csrf|password|nonce|session|auth/i.test(a.name)).slice(0,16).map(a=>[a.name,a.value.slice(0,512)])),
      markdown:markdown(node).replace(/\n{3,}/g,'\n\n').trim().slice(0,80000),html:cleanHTML(node).slice(0,100000),
      rows:[...(node.localName==='tr'?[node]:[]),...node.querySelectorAll('tr')].filter(visible).map(row=>[...row.querySelectorAll('th,td')].map(cell=>text(cell).trim())).slice(0,120),
      links:[...(node.matches('a[href]')?[node]:[]),...node.querySelectorAll('a[href]')].filter(visible).map(n=>({text:text(n),href:publicURL(n.href)})).filter(n=>n.href).slice(0,100)}));
  }
  throw Error('SITE_ACTION_INVALID');
}
