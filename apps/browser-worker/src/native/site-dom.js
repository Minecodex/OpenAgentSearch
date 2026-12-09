// References belong to this document and are never selectors supplied by a model.
const oasSiteNodes=new Map(),oasSiteRefs=new WeakMap();
const oasSiteTextEpochs=new WeakMap();
let oasSiteTextSequence=0;
let oasSiteNext=0,oasSiteRevision=0,oasSiteSubmission=0,oasSiteLastSubmit=null;
new MutationObserver(records=>{
  oasSiteRevision++;
  for(const record of records){
    if(record.type==='characterData')oasSiteTextEpochs.set(record.target,++oasSiteTextSequence);
  }
}).observe(document,{subtree:true,childList:true,characterData:true});
const oasSiteVisible=node=>node?.isConnected && !node.closest('[hidden],[inert]') && node.getClientRects().length>0 &&
  getComputedStyle(node).visibility!=='hidden' && getComputedStyle(node).display!=='none';
// A reading cache lives for one synchronous observation/verification. Only
// visible text nodes contribute to a row's epoch; replacing hidden markup
// cannot confer freshness on an otherwise unchanged result.
let oasSiteReading=null;
function oasSiteWithReading(read){
  if(oasSiteReading)return read();
  oasSiteReading={visibility:new WeakMap(),nodes:new WeakMap(),columns:new WeakMap(),tables:new WeakSet()};
  try{return read();}finally{oasSiteReading=null;}
}
function oasSiteDisplayed(node){
  if(!node)return false;
  const cache=oasSiteReading?.visibility;
  for(let current=node;current;current=current.parentElement){
    const known=cache?.get(current);
    if(known!==undefined){cache.set(node,known);return known;}
    if(oasSiteContentHidden(current)){cache?.set(current,false);cache?.set(node,false);return false;}
  }
  cache?.set(node,true);return true;
}
const oasSiteContentSkip='script,style,noscript,template,iframe,frame,object,embed,input,textarea,select,option,button,dialog,canvas,video,audio,svg,math,[role=dialog],[role=textbox],[role=button],[role=listbox],[role=option],[contenteditable]:not([contenteditable=false])';
const oasSiteAuthorShadowTags=new Set('article aside blockquote body div footer h1 h2 h3 h4 h5 h6 header main nav p section span'.split(' '));
function oasSiteShadowHost(node){
  // Firefox content scripts can distinguish a real closed root from an
  // ordinary custom tag. Exclude author shadow boundaries, not native input
  // controls whose browser-owned rendering is needed to operate a form.
  return (node.localName?.includes('-')||oasSiteAuthorShadowTags.has(node.localName))&&
    !!(node.openOrClosedShadowRoot||node.shadowRoot);
}
function oasSiteAutoRegion(node){
  for(let parent=node;parent;parent=parent.parentElement)
    if(getComputedStyle(parent).contentVisibility==='auto')return true;
  return false;
}
const oasSiteMasked={text:'',epoch:0,masked:true};
function oasSiteDisplay(node,controlLabel=false,skip=oasSiteContentSkip,maxText=100000){
  if(!node?.tagName)return {text:node?.innerText||'',epoch:0};
  if(!oasSiteDisplayed(node))return oasSiteMasked;
  let visited=0;
  function read(el,depth){
    const labelRoot=controlLabel&&depth===0,cache=labelRoot||skip!==oasSiteContentSkip?null:oasSiteReading?.nodes,known=cache?.get(el);
    if(known)return known;
    if(++visited>8192||depth>128)return null;
    if(oasSiteContentHidden(el)||(!labelRoot&&el.matches(skip)))return oasSiteMasked;
    let text='',epoch=0,masked=false;
    for(const child of el.childNodes||[]){
      if(child.nodeType===3){
        const value=child.nodeValue;
        if(text.length+value.length>maxText)return null;
        text+=value;
        if(value.trim()){
          if(!oasSiteTextEpochs.has(child))oasSiteTextEpochs.set(child,++oasSiteTextSequence);
          epoch=Math.max(epoch,oasSiteTextEpochs.get(child));
        }
      }else if(child.nodeType===1){
        const part=read(child,depth+1);if(!part)return null;
        masked||=part.masked;epoch=Math.max(epoch,part.epoch);
        if(!part.text && (part.masked||child.tagName!=='BR'))continue;
        const display=getComputedStyle(child).display;
        const separator=child.tagName==='BR'?'\n':display==='table-cell'?'\t':
          ['block','list-item','table-row','flex','grid'].includes(display)?'\n':'';
        if(text.length+part.text.length+2>maxText)return null;
        text+=separator+part.text+separator;
      }
    }
    // Preserve the browser's rendered whitespace/table semantics whenever its
    // subtree is entirely public. Otherwise compose just the visible leaves.
    if(!masked){
      const rendered=el.innerText||'';
      // An auto-skipped, offscreen article can have no browser innerText.
      // Its public DOM is still readable, while explicit hidden subtrees
      // were pruned above. Preserve those leaves when composing ancestors.
      if(!rendered&&text.trim()&&oasSiteAutoRegion(el))masked=true;
      else text=rendered;
    }
    const value={text,epoch,masked};cache?.set(el,value);return value;
  }
  return read(node,0)||oasSiteMasked;
}
const oasSiteText=node=>oasSiteDisplay(node).text;
const oasSiteLabelText=node=>oasSiteDisplay(node,true).text;
const oasSiteName=(node,labelText=n=>n.innerText)=>(node.getAttribute('aria-label')||
  (node.labels?.[0]&&labelText(node.labels[0]))||node.getAttribute('placeholder')||
  node.getAttribute('title')||labelText(node)||node.name||'').trim().slice(0,250);
const oasSiteRef=node=>{
  if(!oasSiteRefs.has(node)){const ref=oasDocument+':'+(++oasSiteNext);oasSiteRefs.set(node,ref);oasSiteNodes.set(ref,node);}
  return oasSiteRefs.get(node);
};
// Private workflow locators are learned from real nodes, never accepted as an
// AI action. References are rebound from each fresh observation on replay.
function oasSiteLocator(node){
  const parts=[];
  for(let current=node;current&&current!==document.documentElement;current=current.parentElement){
    const tag=current.localName;
    if(!tag||parts.length>=32)return null;
    const id=current.id;
    if(id&&/^[a-z_][a-z0-9_-]{0,63}$/i.test(id)&&!/[0-9]{4}|react|radix|headlessui/i.test(id)&&document.querySelectorAll('[id="'+id+'"]').length===1){
      parts.unshift(tag+'#'+id);break;
    }
    const peers=current.parentElement?[...current.parentElement.children].filter(n=>n.localName===tag):[current];
    parts.unshift(tag+(peers.length>1?':nth-of-type('+(peers.indexOf(current)+1)+')':''));
  }
  return {path:parts.join('>'),tag:node.localName};
}
const oasSiteNormalize=value=>String(value??'').normalize('NFKC').replace(/[\s年月日/]/g,'').replaceAll('-','').toLowerCase();
const oasSiteFactMatches=(node,value,dateBindings=[])=>{
  const text=oasSiteText(node),expected=oasSiteNormalize(value);
  if(!text.trim())return false;
  const parts=[text,...text.split(/-+>|[|,，;；\n\t→↔>›:：()（）]/u),node.getAttribute('datetime')||''];
  if(parts.some(part=>oasSiteNormalize(part)===expected))return true;
  if(parts.some(part=>{const match=part.match(/(?:^|\s)(?:in|at|for|from|to|of)\s+(.+)$/iu);return match&&oasSiteNormalize(match[1])===expected;}))return true;
  if(/^[A-Z0-9]{3,12}$/.test(String(value))){
    const tokens=text.normalize('NFKC').split(/[^\p{L}\p{N}]+/u);
    if(tokens.some(token=>token.toLowerCase()===String(value).toLowerCase()))return true;
  }
  if(typeof value==='number'){
    const number=text.trim().match(/^([+-]?\d+(?:\.\d+)?)\s*(?:[^\d].*)?$/u);
    return !!number&&Number(number[1])===value;
  }
  if(/^\d{4}-\d{2}-\d{2}$/.test(String(value))){
    const full=[...text.matchAll(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?/g)];
    if(full.length)return full.some(match=>[match[1],match[2].padStart(2,'0'),match[3].padStart(2,'0')].join('-')===value);
    const months=Array.from({length:12},(_,m)=>['long','short'].map(style=>new Intl.DateTimeFormat('en',{month:style,timeZone:'UTC'}).format(new Date(Date.UTC(2000,m,1)))));
    const monthPattern=months.flat().join('|');
    const english=[...text.matchAll(new RegExp('\\b('+monthPattern+')\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b','gi'))].map(m=>[m[3],months.findIndex(names=>names.some(name=>name.toLowerCase()===m[1].toLowerCase()))+1,m[2]]);
    english.push(...[...text.matchAll(new RegExp('\\b(\\d{1,2})\\s+('+monthPattern+')\\.?\\s+(\\d{4})\\b','gi'))].map(m=>[m[3],months.findIndex(names=>names.some(name=>name.toLowerCase()===m[2].toLowerCase()))+1,m[1]]));
    if(english.length)return english.some(([y,m,d])=>[y,String(m).padStart(2,'0'),d.padStart(2,'0')].join('-')===value);
    if(!dateBindings.includes(value))return false;
    const [year,month,day]=value.split('-').map(Number);
    if([...text.matchAll(/\b(?:19|20)\d{2}\b/g)].some(m=>Number(m[0])!==year))return false;
    if([...text.matchAll(/(\d{1,2})月(\d{1,2})日/g)].some(m=>Number(m[1])===month&&Number(m[2])===day))return true;
    const date=new Date(Date.UTC(year,month-1,day));
    const names=['long','short'].map(style=>new Intl.DateTimeFormat('en',{month:style,timeZone:'UTC'}).format(date)).join('|');
    return new RegExp('(?:\\b(?:'+names+')\\.?\\s+'+day+'\\b|\\b'+day+'\\s+(?:'+names+')\\b)','i').test(text);
  }
  return false;
};
const oasSiteSensitiveIdentifier=/password|passwd|otp|csrf|token|secret|verification|验证码|口令/i;
const oasSiteSensitive=node=>node.matches('input[type=password],input[autocomplete*=password],input[autocomplete="one-time-code"]') ||
  oasSiteSensitiveIdentifier.test(node.name||node.id||'');
function oasSiteFieldMatches(node,field,value,bindings=[]){
  if(oasSiteSearchField(field)&&oasSiteSearchSummary(oasSiteText(node))){
    const query=oasSiteText(node).trim().match(/\bfor\s+([\s\S]+)$/i)?.[1];
    const normalize=text=>String(text).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    return !!query&&[query,query.replace(/[.。]$/u,'')].some(text=>normalize(text)===normalize(value));
  }
  const direction=String(field).toLowerCase().replace(/[_\s-]+/g,'');
  const origin=/^(from|origin|departure)(station|city|location|airport|port|place|terminal)?$|^(出发|始发)(站|地|城市|机场)?$/.test(direction);
  const destination=/^(to|destination|arrival)(station|city|location|airport|port|place|terminal)?$|^(到达|终点|目的)(站|地|城市|机场)?$/.test(direction);
  if(origin||destination){
    const parts=oasSiteText(node).split(/(<-+|-+>|←|→|↔)/u);
    if(parts.length>1){
      if(parts.length!==3||parts[1]==='↔')return false;
      const left=parts[0].split(/[|,，;；\n\t:：]/u).at(-1);
      const right=parts[2].split(/[|,，;；\n\t(（]/u)[0];
      const forwards=!/^(←|<)/u.test(parts[1]);
      return oasSiteNormalize(origin===forwards?left:right)===oasSiteNormalize(value);
    }
  }
  return oasSiteFactMatches(node,value,bindings)||
    (/date|日期/i.test(field)&&oasSiteDateContext(node)?.date===value);
}
const oasSiteMutation=/购买|支付|付款|下单|预订|删除|退出|注销|登录|登入|注册|保存|修改|编辑|确认订单|\b(pay|buy|purchase|checkout|book|order now|delete|remove|logout|login|sign out|sign in|register|save|update|edit|unsubscribe|reset)\b/i;
const oasSiteAccount=/账户|账号|个人资料|支付|付款|密码|收货|\b(account|profile|settings|billing|payment|checkout|password|credentials?|login|register|username|display name)\b/i;
const oasSiteQuery=/查询|搜索|查找|检索|筛选|\b(search|find|filter|lookup|look up|query)\b/i;
const oasSiteQueryFilter=/出发站|到达站|查询日期|出发日期|到达日期|\b(station|origin|destination|travel date|departure date|arrival date)\b/i;
const oasSiteControlLabel=node=>[oasSiteName(node),node.matches('input[type=submit],input[type=button]')?node.value:''].join(' ').trim();
function oasSiteHints(node,attributes){
  return attributes.map(key=>node.getAttribute(key)||'').join(' ').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_/.-]/g,' ');
}
function oasSiteUnsafeControl(node){return oasSiteUnsafeLabel(node,oasSiteControlLabel(node));}
function oasSiteUnsafeLabel(node,label){
  return oasSiteMutation.test(label) ||
    oasSiteAccount.test(oasSiteHints(node,['id','name','aria-label','autocomplete','href','formaction','action']));
}
function oasSiteQueryForm(form){
  const members=[...(form.elements||form.querySelectorAll('input,button,select,textarea'))];
  if(members.length>256||oasSiteAccount.test(oasSiteHints(form,['id','name','action','aria-label']))||
    members.some(n=>!n.matches('input[type=hidden]')&&(oasSiteSensitive(n)||oasSiteUnsafeControl(n))))return false;
  return form.matches('[role=search]')||oasSiteQuery.test(oasSiteHints(form,['id','name','action','aria-label']))||
    members.some(n=>n.matches('input[type=search],[role=searchbox]')||oasSiteQuery.test(oasSiteControlLabel(n)))||
    [...form.querySelectorAll('a,[role=button]')].some(n=>oasSiteQuery.test(oasSiteControlLabel(n)));
}
function oasSiteQueryField(node){return oasSiteQueryFieldLabel(node,oasSiteControlLabel(node));}
function oasSiteQueryFieldLabel(node,label){
  const choice=node.matches('[role=combobox],[role=listbox],[aria-haspopup=listbox]');
  if(!node.matches('input,select,textarea,[role=combobox],[role=listbox],[aria-haspopup=listbox],[role=searchbox],[contenteditable=true]')||
    ['hidden','submit','reset','image','file','password'].includes(node.type)||node.type==='button'&&!choice||oasSiteSensitive(node)||oasSiteUnsafeLabel(node,label))return false;
  const scope=node.form||node.closest('form,[role=form],[role=search]');
  if(scope)return oasSiteQueryForm(scope);
  const hint=label+' '+oasSiteHints(node,['id','name','placeholder']);
  return node.matches('[role=searchbox],input[type=search]')||oasSiteQuery.test(hint)||oasSiteQueryFilter.test(hint)||!!oasSiteSearchWidget(node);
}
const oasSiteWidgetSelector='.search,.search-box,.searchbox,.search-form,.search-widget';
function oasSiteSearchWidget(node){
  const scope=node.closest(oasSiteWidgetSelector);
  if(!scope||scope.closest('form,[role=form]'))return null;
  const fields=[...scope.querySelectorAll('input:not([type=hidden]),textarea,select')];
  if(fields.length!==1||!['text','search'].includes(fields[0].type)||oasSiteSensitive(fields[0])||oasSiteUnsafeControl(fields[0]))return null;
  if([...scope.querySelectorAll('button,a,[role=button]')].some(node=>oasSiteUnsafeControl(node)))return null;
  const icons=[...scope.querySelectorAll('img')].filter(img=>oasSiteVisible(img)&&
    (oasSiteQuery.test(img.alt||img.title||'')||/(?:^|\/)(?:search|find)(?:[-_]icon)?\.(?:png|svg|gif|webp)(?:[?#]|$)/i.test(img.getAttribute('src')||'')));
  return icons.length===1&&(node===fields[0]||node===icons[0])?{field:fields[0],icon:icons[0]}:null;
}
function oasSiteCalendarChoice(node,field){
  if(!field||!oasSiteQueryField(field)||!(/日期|\bdate\b/i.test(oasSiteControlLabel(field)+' '+oasSiteHints(field,['id','name','type']))))return false;
  const owner=field.getAttribute('aria-controls')||field.getAttribute('aria-owns');
  const picker=owner&&owner.split(/\s+/).map(id=>document.getElementById(id)).find(p=>p?.contains(node));
  const calendar=node.closest('[role=grid],[role=dialog],[class*=calendar i],[id*=calendar i],[class*=datepicker i]');
  if(!picker&&(!calendar||owner||!oasSiteVisible(calendar)||!calendar.parentElement?.contains(field)))return false;
  const label=oasSiteControlLabel(node);
  return /^(0?[1-9]|[12]\d|3[01])(?:日)?$/.test(label)||/^\d{4}-\d{2}-\d{2}$/.test(label);
}
function oasSiteCandidateOwner(node,field=document.activeElement){
  if(!field||!oasSiteQueryField(field)||!node.matches('li,div,span,a,[role=option]'))return null;
  const owner=field.getAttribute('aria-controls')||field.getAttribute('aria-owns');
  if(owner)return owner.split(/\s+/).some(id=>{
    const popup=document.getElementById(id);
    if(!popup||popup.contains(field)||!oasSiteVisible(popup)||!popup.contains(node))return false;
    return popup.matches('[role=listbox]')||!!node.closest('[role=option]')||
      /suggest|autocomplete|typeahead|dropdown/i.test([popup.id,popup.className].join(' '))||
      ['list','both'].includes(field.getAttribute('aria-autocomplete'))||field.matches('[role=combobox]');
  })?field:null;
  const bounds=field.getBoundingClientRect();
  for(let popup=node.parentElement,depth=0;popup&&depth<6&&!popup.matches('body,form,main,article');popup=popup.parentElement,depth++){
    if(popup.contains(field)||!oasSiteVisible(popup))continue;
    const hint=[popup.id,popup.className].join(' '),position=getComputedStyle(popup).position;
    if(!/suggest|autocomplete|typeahead|dropdown/i.test(hint)&&!['absolute','fixed'].includes(position))continue;
    if(popup.id&&[...document.querySelectorAll('[aria-controls],[aria-owns]')].some(other=>
      other!==field&&[other.getAttribute('aria-controls'),other.getAttribute('aria-owns')].join(' ').split(/\s+/).includes(popup.id)))continue;
    const rect=popup.getBoundingClientRect();
    const adjacent=(rect.top>=bounds.bottom-8&&rect.top<=bounds.bottom+160)||(rect.bottom<=bounds.top+8&&rect.bottom>=bounds.top-160);
    if(rect.right>bounds.left&&rect.left<bounds.right&&adjacent)return field;
  }
  return null;
}
function oasSiteQueryChoice(node){
  const field=oasSiteCandidateOwner(node);
  if(!field)return false;
  if(node.closest('[role=listbox]')&&node.closest('[role=option]'))return true;
  const entered=String(field.value||'').trim().toLowerCase();
  return entered.length>=2&&entered===String(node.innerText||'').trim().split(/[\r\n]/)[0].trim().toLowerCase();
}
function oasSiteReadLink(node){return oasSiteReadLinkLabel(node,oasSiteControlLabel(node));}
function oasSiteReadLinkLabel(node,label){
  if(!node.matches('a[href]')||node.hasAttribute('download')||node.getAttributeNames().some(name=>/^on/i.test(name))||oasSiteUnsafeLabel(node,label))return false;
  const form=node.closest('form,[role=form],[role=search]');
  if(form&&!oasSiteQueryForm(form))return false;
  try{
    const target=new URL(node.href),current=new URL(location.href);
    target.hash='';current.hash='';
    return target.href!==current.href&&['http:','https:'].includes(target.protocol)&&
      !oasSiteMutation.test(decodeURI(target.pathname+target.search).replace(/[^\p{L}\p{N}]+/gu,' '))&&
      !!node.closest('main,article,section,table,li,[role=main],[role=listbox],[role=row]');
  }catch{return false;}
}
function oasSiteAllows(node,action){return oasSiteAllowsLabel(node,action,oasSiteControlLabel(node));}
function oasSiteAllowsLabel(node,action,label){
  if(oasSiteUnsafeLabel(node,label))return false;
  const form=node.form||node.closest('form,[role=form],[role=search]');
  if(form&&!oasSiteQueryForm(form))return false;
  if(['fill','select','submit'].includes(action.action)){
    if(!oasSiteQueryFieldLabel(node,label))return false;
    if(action.action!=='submit'||!form)return true;
    const first=[...(form.elements||[])].find(element=>['submit','image'].includes(element.type)&&!element.disabled);
    return !first||oasSiteQuery.test(oasSiteControlLabel(first))||
      (form.matches('[role=search]')&&/^(go|submit)?$/i.test(oasSiteControlLabel(first)));
  }
  if(action.action!=='click')return false;
  if(oasSiteQueryChoice(node))return ['choose','submit'].includes(action.purpose);
  if(action.purpose==='submit')return oasSiteQuery.test(label)||oasSiteReadLinkLabel(node,label)||(node.matches('img')&&oasSiteSearchWidget(node)?.icon===node)||
    (form?.matches('[role=search]')&&node.type==='submit'&&/^(go|submit)?$/i.test(label));
  if(action.purpose==='expand')return node.matches('summary,[aria-expanded]')||
    /展开|阅读全文|查看详情|\b(expand|read more|show (more|details)|view details)\b/i.test(label);
  if(action.purpose==='next')return node.matches('[rel~=next],[rel~=prev]')||/下一页|上一页|^(next|previous)( page)?$/i.test(label);
  if(action.purpose==='choose')return oasSiteReadLinkLabel(node,label)||oasSiteQueryFieldLabel(node,label)||oasSiteCalendarChoice(node,document.activeElement)||
    (node.matches('label')&&node.control&&oasSiteQueryField(node.control));
  return false;
}
function oasSiteActions(node,name){
  if(node.disabled)return [];
  const label=[name,node.matches('input[type=submit],input[type=button]')?node.value:''].join(' ').trim();
  const actions=[];
  if(node.matches('input,textarea,[contenteditable=true]')&&!node.readOnly&&
    !['checkbox','radio','button','submit','reset','image','hidden','file','password'].includes(node.type)&&oasSiteAllowsLabel(node,{action:'fill'},label))actions.push('fill');
  if(node.matches('select')&&oasSiteAllowsLabel(node,{action:'select'},label))actions.push('select');
  if(node.matches('input:not([type=password]),textarea,[role=combobox]')&&oasSiteAllowsLabel(node,{action:'submit'},label))actions.push('submit');
  for(const purpose of ['choose','submit','expand','next'])if(oasSiteAllowsLabel(node,{action:'click',purpose},label))actions.push('click:'+purpose);
  return actions;
}
const oasSiteBreadcrumbSelector='[aria-label="breadcrumb" i],[aria-label="breadcrumbs" i],[aria-label="面包屑"],.breadcrumb,.breadcrumbs,.crumbs,[itemtype$="/BreadcrumbList"]';
function oasSiteBreadcrumb(node){
  return !!node.matches?.(oasSiteBreadcrumbSelector)&&!!node.querySelector('a[href],a,[itemprop=itemListElement]');
}
function oasSiteResultNode(node,visible=oasSiteVisible){
  if(!node||(!visible(node)&&!(node.isConnected&&oasSiteAutoRegion(node)))||!oasSiteDisplayed(node)||node.closest('form,label,'+oasSiteContentSkip))return false;
  if(node.closest('nav,[role=navigation]')&&!oasSiteBreadcrumb(node))return false;
  if(node.closest('header')&&!node.closest('main,article,[role=main]')&&!node.matches('h1')&&!oasSiteBreadcrumb(node))return false;
  return !node.matches('input,select,textarea,[role=option]')&&!node.querySelector?.('form,input:not([type=checkbox]):not([type=radio]),select,textarea,[contenteditable]:not([contenteditable=false])');
}
const oasSiteEmptyText=text=>/无票|无结果|没有.*(结果|记录|列车)|未(?:找到|查询到).*(结果|记录|列车)|零条|0\s*(条|个)|no (results|records|trains)|sold out|not available/i.test(text);
function oasSiteFields(form) {
  return [...(form||document).querySelectorAll('input:not([type=hidden]),select,textarea')].filter(node=>oasSiteVisible(node)&&oasSiteDisplayed(node)&&!oasSiteSensitive(node)&&(!node.matches('input[type=radio],input[type=checkbox]')||node.checked))
    .slice(0,64).map(node=>({ref:oasSiteRef(node),name:node.name||node.id,label:oasSiteName(node,oasSiteLabelText),
      value:node.value,display_value:node.tagName==='SELECT'&&node.selectedOptions[0]?oasSiteLabelText(node.selectedOptions[0]).trim():undefined}));
}
document.addEventListener('submit',event=>{
  oasSiteSubmission++;oasSiteLastSubmit={document_id:oasDocument,epoch:oasSiteSubmission,at:Date.now(),fields:oasSiteFields(event.target)};
},true);
document.addEventListener('click',event=>{
  const node=event.target.closest('button,a,[role=button],input[type=submit]');
  if(node && /查询|搜索|查找|检索|筛选|查看|search|find|filter|show/i.test(oasSiteName(node))) {
    oasSiteSubmission++;oasSiteLastSubmit={document_id:oasDocument,epoch:oasSiteSubmission,at:Date.now(),fields:oasSiteFields(node.closest('form'))};
  }
},true);
function oasSiteObserve(args) {
  return oasSiteWithReading(()=>oasSiteObserveRows(args));
}
function oasSiteObserveRows(args) {
  const visibility=new WeakMap();
  const labelText=args.auth?n=>n.innerText:oasSiteLabelText;
  const visible=node=>{if(!visibility.has(node))visibility.set(node,oasSiteVisible(node)&&(args.auth||oasSiteDisplayed(node)));return visibility.get(node);};
  const explicit=[...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,a[href],[role=button],[role=option],[role=tab],[role=combobox],[role=checkbox],[role=radio],[onclick],[tabindex],label')];
  if(!args.auth)for(const node of [...document.querySelectorAll('.search img,.search-box img,.searchbox img,.search-form img,.search-widget img')].slice(0,64)){
    if(oasSiteSearchWidget(node))explicit.push(node);
  }
  const customNodes=[...document.querySelectorAll('div,span,li')];
  const custom=customNodes.slice(0,2048).filter(visible).filter(node=>{
    const text=node.textContent||'';return text.trim()&&text.length<=160&&getComputedStyle(node).cursor==='pointer';
  });
  const focused=document.activeElement,entered=String(focused?.value||'').normalize('NFKC').trim().toLowerCase();
  const suggestions=new WeakMap();
  const candidate=node=>{
    if(args.auth||!focused?.matches('input,textarea')||entered.length<2||entered.length>120||!/[\p{L}]/u.test(entered)||node===focused||node.matches('input,select,textarea,label')||node.closest('nav,[role=navigation],header,footer'))return false;
    const text=String(node.textContent||'').normalize('NFKC').trim();
    return text.length<=160&&text.split(/[\n\r]/)[0].trim().toLowerCase()===entered&&!!oasSiteCandidateOwner(node,focused);
  };
  const priority=node=>{
    if(candidate(node)){suggestions.set(node,oasSiteRef(focused));return -1;}
    return node.matches('input,select,textarea,[role=option]')?0:node.closest('main,article,[role=main]')?1:node.matches('a,label')?3:2;
  };
  const controlNodes=[...new Set([...explicit,...custom])].filter(visible).map(node=>({node,rank:priority(node)})).sort((a,b)=>a.rank-b.rank);
  const controls=controlNodes.slice(0,160).map(({node})=>{
      const rect=node.getBoundingClientRect();
      const label=oasSiteName(node,labelText)||(!args.auth&&node.matches('input,img')&&oasSiteSearchWidget(node)?'Search':'');
      return {ref:oasSiteRef(node),locator:args.auth?undefined:oasSiteLocator(node),allowed_actions:args.auth?undefined:oasSiteActions(node,label),tag:node.tagName.toLowerCase(),role:node.getAttribute('role'),type:node.type||null,
        label,name:node.name||node.id||'',required:!!node.required,disabled:!!node.disabled,readonly:!!node.readOnly,min:node.getAttribute('min'),max:node.getAttribute('max'),
        form:node.form?oasSiteRef(node.form):null,form_label:node.form?labelText(node.form).trim().slice(0,250):undefined,href:node.tagName==='A'?node.href:undefined,
        navigation_href:!args.auth&&node.tagName==='A'&&!suggestions.has(node)&&!node.closest('form,[role=listbox],[role=option]')&&oasSiteReadLinkLabel(node,label)?node.href:undefined,
        autocomplete:node.getAttribute('autocomplete'),expanded:node.getAttribute('aria-expanded'),popup:node.getAttribute('aria-haspopup'),controls:node.getAttribute('aria-controls'),candidate_for:suggestions.get(node),
        checked:node.matches('input[type=checkbox],input[type=radio]')?node.checked:undefined,
        validation:node.validationMessage||node.getAttribute('aria-invalid')||null,
        value:args.auth||oasSiteSensitive(node)?undefined:node.value,options:node.tagName==='SELECT'&&(args.auth||!oasSiteSensitive(node))?[...node.options].slice(0,512).filter(o=>args.auth||!o.closest('[data-private]')&&!oasSiteSensitive(o)).map(o=>({value:o.value,label:(o.label||o.textContent).replace(/\s+/g,' ').trim(),disabled:o.disabled||o.parentElement?.disabled===true})):undefined,
        options_complete:node.tagName==='SELECT'?node.options.length<=512:undefined,option_count:node.tagName==='SELECT'?node.options.length:undefined,
        bounds:{x:rect.x,y:rect.y,width:rect.width,height:rect.height}};
    });
  const viewport=node=>{const r=node.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight;};
  // The page identity must survive a small model context even when many large
  // tables precede it. A weather station row is not the queried city's heading.
  const evidenceValues=(args.evidence_values||[]).slice(0,64).map(value=>[String(value),oasSiteNormalize(value)]);
  const rank=(node,text)=>{
    const normalized=oasSiteNormalize(text);
    const score=evidenceValues.filter(([value,key])=>normalized.includes(key)||
      (/^\d{4}-\d\d-\d\d$/.test(value)&&new RegExp(Number(value.slice(5,7))+'月0?'+Number(value.slice(8))+'日').test(text))).length;
    if(node.matches('h1'))return -100;
    if(oasSiteBreadcrumb(node))return -95;
    if(node.matches('address'))return -80;
    if(node.matches('tr,[role=row]')&&oasSiteHeaderRow(node))return -65;
    if(node.matches('a[href]')&&!node.closest('aside,footer')&&oasSiteReadLink(node))return -64;
    if(score&&!node.closest('tr,[role=row]')&&(node.matches('p,time,h2,h3')||/\d月\d|\d[-/]\d/.test(text)))return -78-Math.min(score,6);
    if(score&&node.matches('tr,[role=row]'))return -55-Math.min(score,10)*2;
    return (node.matches('h2,h3,tr,[role=row]')?1:2)+(node.closest('main,article,[role=main]')?0:3)+(viewport(node)?0:20);
  };
  const resultNodes=[...document.querySelectorAll('h1,h2,h3,p,tr,td,th,li,time,address,dl,dt,dd,caption,[role=row],div,span,a[href],'+oasSiteBreadcrumbSelector)];
  const rows=[];
  for(const node of resultNodes.slice(0,4096)){
    if(!oasSiteResultNode(node,visible))continue;
    if(node.matches('a[href]')&&!oasSiteReadLink(node))continue;
    if(node.matches('div,span')&&!oasSiteBreadcrumb(node)&&![...(node.childNodes||[])].some(child=>child.nodeType===3&&child.textContent.trim()))continue;
    const text=oasSiteText(node).trim();
    if(text&&text.length<=2500)rows.push({node,text,rank:rank(node,text)});
  }
  rows.sort((a,b)=>a.rank-b.rank);
  const results=rows.slice(0,100).map(({node,text})=>({ref:oasSiteRef(node),locator:args.auth?undefined:oasSiteLocator(node),text:text.slice(0,1800),full_chars:text.length,epoch:oasSiteDisplay(node).epoch,
    identity_hint:!args.auth&&oasSiteBreadcrumb(node)||undefined,
    empty_candidate:!args.auth&&oasSiteEmptyText(text)&&!oasSiteAggregate(node)&&(!node.matches(oasSiteRowSelector)||oasSiteCells(node).length===1)||undefined,
    structure_hint:!args.auth&&(node.matches('caption,th:not([scope=row]),[role=columnheader]')||node.matches(oasSiteRowSelector)&&oasSiteHeaderRow(node))||undefined,
    condition_hint:!args.auth&&!oasSiteAggregate(node)&&(oasSiteSearchSummary(text)||!oasSiteRecord(node)&&/query conditions|search results|查询条件|查询结果|-->|→|←|(?:19|20)\d{2}[-/年]\d{1,2}[-/月]\d{1,2}|\d{1,2}月\d{1,2}日/i.test(text))||undefined,
    date_context:args.auth?undefined:oasSiteDateContext(node)}));
  const collections=[];
  if(!args.auth)for(const node of [...document.querySelectorAll('table,tbody,[role=table],[role=grid]')].slice(0,32)){
    const members=oasSiteCollectionRows(node);if(!members)continue;
    const parts=members.map(row=>oasSiteDisplay(row)),text=parts.map(part=>part.text).join('\n'),epoch=Math.max(...parts.map(part=>part.epoch)),table=node.closest(oasSiteTableSelector);
    const headers=[...(table?.querySelectorAll('tr,[role=row]')||[])].filter(row=>oasSiteVisible(row)&&oasSiteHeaderRow(row));
    collections.push({ref:oasSiteRef(node),locator:oasSiteLocator(node),text:text.slice(0,600),full_chars:text.length,epoch,
      collection_hint:{kind:'table_rows',row_count:members.length,has_numeric_result:members.some(row=>/\p{N}/u.test(oasSiteText(row))),
        columns:headers.flatMap(oasSiteCells).map(cell=>oasSiteText(cell).trim().slice(0,80)).slice(0,32),sample_rows:members.slice(0,3).map(row=>oasSiteText(row).slice(0,300))}});
    if(collections.length>=8)break;
  }
  let collectionAt=results.findIndex(row=>!row.identity_hint&&!row.structure_hint&&row.locator?.tag!=='h1');
  if(collectionAt<0)collectionAt=results.length;
  results.splice(collectionAt,0,...collections);
  const challenge=!args.auth&&typeof oasAuthObserve==='function'?oasAuthObserve().challenge?.kind:null;
  return {document_id:oasDocument,revision:oasSiteRevision,submission:oasSiteSubmission,last_submission:args.auth?null:oasSiteLastSubmit,
    human_challenge:['qr','sms','captcha'].includes(challenge)?challenge:undefined,
    url:location.href,title:document.title,ready:document.readyState,controls,results,
    truncated:customNodes.length>2048||resultNodes.length>4096||controlNodes.length>160||rows.length>100||results.some(row=>row.text.length<row.full_chars),
    viewport:{width:innerWidth,height:innerHeight,screen_x:Math.round(window.mozInnerScreenX||0),screen_y:Math.round(window.mozInnerScreenY||0)},auth_wall:oasSiteAuthWall()};
}
function oasSiteAuthWall(){
  return [...document.querySelectorAll('input[type=password],input[autocomplete*=password],input[autocomplete~="username"],input[autocomplete="one-time-code"],input[name*="otp" i],input[name*="sms_code" i],input[placeholder*=验证码]')].some(oasSiteVisible);
}
function oasSitePrepare(args) {
  if(args.document_id!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
  const action=args.action;
  const node=oasSiteNodes.get(action.ref);
  if(!oasSiteVisible(node)||node.disabled)throw Error('SITE_DOCUMENT_CHANGED');
  if(!args.manual&&!oasSiteAllows(node,action))throw Error('SITE_ACTION_FORBIDDEN');
  if(action.action==='click'&&action.purpose==='submit'&&!oasSiteQueryChoice(node)){
    if(document.activeElement!==node)document.activeElement?.blur();
    node.focus({preventScroll:true});
    if(!oasSiteVisible(node))throw Error('SITE_DOCUMENT_CHANGED');
  }
  node.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
  const rect=node.getBoundingClientRect();
  const label=oasSiteName(node);
  if(!args.manual&&document.elementFromPoint){
    const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    if(!hit||(!node.contains(hit)&&hit.closest('label')?.control!==node))throw Error('SITE_ACTION_FORBIDDEN');
  }
  if(['fill','credential'].includes(action.action)&&!node.matches('input,textarea,[contenteditable=true]'))throw Error('SITE_ACTION_INVALID');
  if(action.action==='fill'&&node.readOnly)throw Error('SITE_ACTION_INVALID');
  if(!args.manual&&node.type==='file')throw Error('SITE_ACTION_FORBIDDEN');
  if(action.action==='submit'&&!node.matches('input:not([type=password]),textarea,[role=combobox]'))throw Error('SITE_ACTION_INVALID');
  if(action.action==='credential' && location.origin!==args.credential_origin)throw Error('SITE_ACTION_FORBIDDEN');
  if(action.action!=='credential' && oasSiteSensitive(node))throw Error('SITE_ACTION_FORBIDDEN');
  const output={document_id:oasDocument,label,tag:node.tagName.toLowerCase(),type:node.type,x:Math.round((window.mozInnerScreenX||0)+rect.x+rect.width/2),y:Math.round((window.mozInnerScreenY||0)+rect.y+rect.height/2)};
  if(action.action==='select') {
    if(node.tagName!=='SELECT')throw Error('SITE_ACTION_INVALID');
    const matches=[...node.options].map((option,index)=>({option,index})).filter(({option})=>!option.disabled &&
      [option.value,option.textContent.trim()].includes(String(action.value)));
    if(matches.length!==1)throw Error('SITE_ACTION_INVALID');
    output.option_index=matches[0].index;
  }
  return output;
}
const oasSiteRowSelector='tr,[role=row]';
const oasSiteTableSelector='table,[role=table],[role=grid]';
const oasSiteCellSelector='td,th,[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]';
const oasSiteCells=row=>[...row.children].filter(cell=>cell.matches(oasSiteCellSelector));
function oasSiteCollectionRows(node){
  if(!node?.matches('table,tbody,[role=table],[role=grid]')||!oasSiteResultNode(node)||
    node.matches('table')&&node.querySelector('tbody'))return null;
  const candidates=node.querySelectorAll(oasSiteRowSelector);if(candidates.length>5000)return null;
  const members=[];let size=0;
  for(const row of candidates){
    if(row.closest('tbody,table,[role=table],[role=grid]')!==node||!oasSiteVisible(row)||oasSiteHeaderRow(row)||!oasSiteResultNode(row)||oasSiteAggregate(row))continue;
    const part=oasSiteDisplay(row);if(part===oasSiteMasked)return null;
    if(!part.text.trim())continue;
    members.push(row);size+=part.text.length;if(members.length>500||size>80000)return null;
  }
  if(!members.length||members.every(row=>oasSiteCells(row).length===1&&oasSiteEmptyText(oasSiteText(row))))return null;
  return members;
}
function oasSiteExpandContent(refs,grouped){
  const content=[];
  for(const ref of refs){
    const node=oasSiteNodes.get(ref),members=oasSiteCollectionRows(node);
    if(!members){content.push(node);continue;}
    const table=node.closest(oasSiteTableSelector);
    const headers=[...(table?.querySelectorAll(oasSiteRowSelector)||[])].filter(row=>
      row.closest(oasSiteTableSelector)===table&&oasSiteVisible(row)&&oasSiteHeaderRow(row));
    content.push(...headers,...members);
    for(const member of members)grouped?.add(member);
  }
  return [...new Set(content)];
}
function oasSiteNextForecastDate(record,scope,context){
  // A night forecast followed by the next day's daylight forecast is one
  // bounded period pair. Its publication timestamp still belongs to the night.
  if(!record||!scope.contains(record)||/observed?/i.test(context.source_field))return undefined;
  const group=record.parentElement,previous=record.previousElementSibling;
  if(!group||group.children.length>4||!previous||oasSiteRecord(previous)!==previous)return undefined;
  const period=node=>[...oasSiteText(node).matchAll(/(?:^|\s)(\d{1,2})日(白天|夜间|夜晚)(?=\s|$)/g)];
  const before=period(previous),after=period(record);
  if(before.length!==1||after.length!==1||before[0][2]==='白天'||after[0][2]!=='白天'||
    Number(before[0][1])!==Number(context.date.slice(8)))return undefined;
  const next=new Date(context.date+'T00:00:00Z');next.setUTCDate(next.getUTCDate()+1);
  const date=next.toISOString().slice(0,10);
  if(Number(after[0][1])!==next.getUTCDate())return undefined;
  const texts=[oasSiteText(previous),oasSiteText(record)];
  // Explicit dates and year/month captions are not replaced by an inferred day.
  for(const child of scope.children)if(child!==group&&!child.contains(group)&&child.matches('h1,h2,h3,caption,time'))texts.push(oasSiteText(child));
  if(texts.some(text=>/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}|\d{1,2}月\d{1,2}日/.test(text)||
    [...text.matchAll(/\b((?:19|20)\d{2})年?\s*(?:(\d{1,2})月)?/g)].some(m=>m[1]!==date.slice(0,4)||m[2]&&Number(m[2])!==next.getUTCMonth()+1)))return undefined;
  return {date,source_date:context.date,source_time:context.time,source_field:context.source_field};
}
function oasSiteDateContext(node){
  if(!oasSiteDisplayed(node)||node.closest('form,[role=form]'))return undefined;
  for(let scope=node.parentElement;scope&&!scope.matches('body,html');scope=scope.parentElement){
    const dates=[];
    for(const field of scope.children){
      if(!field.matches('input[type=hidden]')||oasSiteSensitive(field))continue;
      const name=oasSiteHints(field,['id','name']);
      if(oasSiteSensitiveIdentifier.test(name)||oasSiteAccount.test(name)||!/\b(update[ds]?|publish(?:ed)?|issued?|observed?|forecast|report)\b/i.test(name)||
        !/\b(time|date|at)\b/i.test(name))continue;
      const value=String(field.value||'').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?)?$/);
      if(!value)continue;
      const date=value.slice(1,4).join('-');
      const parsed=new Date(date+'T00:00:00Z');
      if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)continue;
      dates.push({date,time:value[4]?value[4]+':'+value[5]:undefined,source_field:field.name||field.id});
    }
    if(!dates.length)continue;
    if(new Set(dates.map(value=>value.date)).size!==1)return undefined;
    const record=oasSiteRecord(node);
    const texts=[oasSiteText(node)];
    if(record&&!oasSiteAggregate(record))texts.push(oasSiteText(record));
    const context=dates.find(value=>texts.some(text=>{
      if(oasSiteFactMatches({innerText:text,getAttribute:()=>null},value.date,[value.date]))return true;
      // Conflicting explicit dates cannot borrow the area's update date.
      if(/\d{4}[-/年]\d{1,2}[-/月]\d{1,2}|\d{1,2}月\d{1,2}日/.test(text))return false;
      if([...text.matchAll(/\b(?:19|20)\d{2}\b/g)].some(year=>year[0]!==value.date.slice(0,4)))return false;
      const days=[...text.matchAll(/(?:^|\s)(\d{1,2})日(?:白天|夜间|夜晚|\s|$)/g)];
      if(days.length)return days.every(day=>Number(day[1])===Number(value.date.slice(8)));
      return value.time&&text.includes(value.time)&&/更新|发布|观测|\b(updated?|issued?|published|observed|report)\b/i.test(text);
    }));
    const derived=context||dates.map(value=>oasSiteNextForecastDate(record,scope,value)).find(Boolean);
    return derived?{...derived,scope_ref:oasSiteRef(scope)}:undefined;
  }
  return undefined;
}
function oasSiteDateApplies(condition,proof,material){
  if(!/date|日期/i.test(condition.field)||!/^\d{4}-\d{2}-\d{2}$/.test(String(condition.expected)))return false;
  const source=oasSiteDateContext(proof),target=oasSiteDateContext(material);
  return source?.date===condition.expected&&target?.date===condition.expected&&source.scope_ref===target.scope_ref;
}
function oasSiteConditionApplies(condition,proof,material){
  const inferred=/date|日期/i.test(condition.field)&&
    !oasSiteFactMatches(proof,condition.expected)&&oasSiteDateContext(proof)?.date===condition.expected;
  if(inferred)return oasSiteDateApplies(condition,proof,material);
  if(oasSiteSearchSummaryApplies(condition,proof,material)||oasSiteApplies(proof,material))return true;
  const source=proof.closest(oasSiteCellSelector),table=material.closest(oasSiteTableSelector);
  if(!source||!table||!oasSiteHeaderRow(source.closest(oasSiteRowSelector))||source.closest(oasSiteTableSelector)===table)return false;
  // Sticky headers may be rendered in a separate table. Only a matching header
  // in the actual data table can attest its column; an unrelated value cannot.
  const local=[...table.querySelectorAll('th,[role=columnheader]')].filter(cell=>cell.closest(oasSiteTableSelector)===table&&
    oasSiteVisible(cell)&&oasSiteHeaderRow(cell.closest(oasSiteRowSelector))&&
    condition.values.some(value=>oasSiteFieldMatches(cell,condition.field,value)));
  const ranges=new Set(local.map(cell=>oasSiteColumn(cell)).filter(Boolean).map(column=>column.start+':'+column.end));
  return ranges.size===1&&local.some(cell=>oasSiteApplies(cell,material));
}
const oasSiteSearchSummary=text=>/^(?:displaying|showing)\b[\s\S]{0,160}\b(?:results?|series|records?)\b[\s\S]{0,80}\bfor\b/i.test(text.trim());
const oasSiteSearchField=field=>/^(?:q|query|search(?:_?(?:term|text|query))?|keyword|term|搜索词|检索词)$/i.test(field);
function oasSiteSearchSummaryApplies(condition,proof,material){
  if(!oasSiteSearchField(condition.field)||
    !oasSiteSearchSummary(oasSiteText(proof))||proof.closest('aside,footer,nav,form')||material.closest('aside,footer,nav,form'))return false;
  return (proof.closest('main,[role=main]')||document.body)===(material.closest('main,[role=main]')||document.body);
}
function oasSiteHeaderRow(row){
  if(!row)return false;
  if(row.closest('thead'))return true;
  const cells=oasSiteCells(row);
  return cells.length>0&&cells.every(cell=>cell.matches('th:not([scope=row]),[role=columnheader]'));
}
function oasSiteRecord(node){
  const row=node.closest(oasSiteRowSelector);
  if(row)return oasSiteHeaderRow(row)?null:row;
  const semantic=node.closest('li,[role=listitem],article,[itemscope]');
  if(!semantic&&oasSiteBreadcrumb(node)&&!node.closest('aside,footer'))return null;
  // A page article can itself contain a collection of sibling cards.
  for(let item=node;item&&item!==semantic;item=item.parentElement){
    if(!item.matches('div,section'))continue;
    const peer=[item.previousElementSibling,item.nextElementSibling].find(other=>
      other?.tagName===item.tagName&&
      ((item.className&&item.className===other.className)||
       (item.children.length>=2&&Array.from(item.children,n=>n.tagName).join(',')===Array.from(other.children,n=>n.tagName).join(','))));
    if(peer)return item;
  }
  return semantic;
}
function oasSiteAggregate(node){
  if(oasSiteBreadcrumb(node))return false;
  return node.matches('table,tbody,[role=table],[role=grid]')||
    [...(node.querySelectorAll?.('tr,[role=row],li,[role=listitem],article,[itemscope]')||[])].some(oasSiteVisible)||
    [...(node.querySelectorAll?.('div,section')||[])].some(child=>oasSiteVisible(child)&&oasSiteRecord(child)===child);
}
function oasSiteColumn(cell){
  const row=cell.closest(oasSiteRowSelector);
  if(!row)return null;
  const table=row.closest(oasSiteTableSelector);
  if(!table)return null;
  if(oasSiteReading?.tables.has(table))return oasSiteReading.columns.get(cell)||null;
  oasSiteReading?.tables.add(table);
  const rows=[...table.querySelectorAll(oasSiteRowSelector)].filter(row=>row.closest(oasSiteTableSelector)===table);
  if(rows.length>5000)return null;
  const occupied=[],columns=new Map();
  for(let index=0;index<rows.length;index++){
    let start=0;
    for(const current of oasSiteCells(rows[index])){
      const width=current.colSpan||Number(current.getAttribute?.('aria-colspan'))||1;
      const height=current.rowSpan===0?rows.length-index:current.rowSpan||Number(current.getAttribute?.('aria-rowspan'))||1;
      if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>256||height>5000)return null;
      while(start<256&&Array.from({length:width},(_,n)=>occupied[start+n]||0).some(Boolean))start++;
      if(start+width>256)return null;
      const end=start+width;columns.set(current,{table,start,end});
      for(let col=start;col<end;col++)occupied[col]=height;
      start=end;
    }
    for(let col=0;col<occupied.length;col++)occupied[col]=Math.max(0,(occupied[col]||0)-1);
  }
  for(const [node,column]of columns)oasSiteReading?.columns.set(node,column);
  return columns.get(cell)||null;
}
function oasSiteProofNode(node,values,bindings){
  // A header row can only attest a value in one unambiguous column.
  if(node.matches(oasSiteRowSelector)&&oasSiteHeaderRow(node)){
    const cells=oasSiteCells(node).filter(cell=>values.some(v=>oasSiteFactMatches(cell,v,bindings)));
    return cells.length===1?cells[0]:null;
  }
  return oasSiteAggregate(node)?null:node;
}
const oasSiteColumnNames=[
  [/^(from|origin|departure|出发|始发)/i,/\b(from|origin|departure (station|city))\b|出发站|始发站|发站/i],
  [/^(to$|to_|destination|arrival|到达|终点)/i,/\b(to|destination|arrival (station|city))\b|到达站|终点站|到站/i],
  [/date|日期/i,/\bdate\b|日期/i],
  [/^(city|location|place|城市|地点)$/i,/\b(city|location|place)\b|城市|地点/i],
  [/seat|class|席别|座席/i,/^(seat( class)?|class|席别|座席)$/i]
];
function oasSiteOwnField(field,label){
  const alias=oasSiteColumnNames.find(([keys])=>keys.test(field))?.[1];
  return oasSiteNormalize(label)===oasSiteNormalize(field)||!!alias?.test(label);
}
function oasSiteRecordCondition(record,condition,bindings){
  if(!record)return true;
  if(record.matches(oasSiteRowSelector))return oasSiteRowCondition(record,condition,bindings);
  const date=/^\d{4}-\d{2}-\d{2}$/.test(condition.expected);
  for(const node of record.querySelectorAll('time,dd,[itemprop],[data-field],[aria-label]')){
    if(!oasSiteResultNode(node)||oasSiteRecord(node)!==record)continue;
    const term=node.matches('dd')&&node.previousElementSibling?.matches('dt')?oasSiteText(node.previousElementSibling):'';
    const named=[term,node.getAttribute('itemprop'),node.getAttribute('data-field'),node.getAttribute('aria-label')]
      .some(label=>label&&oasSiteOwnField(condition.field,label));
    if(!named&&!(date&&node.matches('time')))continue;
    const stamp=node.getAttribute('datetime');
    if(date&&stamp){
      // HH:mm describes the time of day only and supplies no local date.
      if(/^\d{2}:\d{2}/.test(stamp)&&!named)continue;
      if(!/^\d{4}-\d{2}-\d{2}(?:$|[T ])/i.test(stamp)||stamp.slice(0,10)!==condition.expected)return false;
    }else if(!condition.values.some(value=>oasSiteFactMatches(node,value,bindings)))return false;
  }
  return true;
}
function oasSiteRowCondition(row,condition,bindings){
  const table=row.closest(oasSiteTableSelector);
  if(!table)return true;
  const field=condition.field, alias=oasSiteColumnNames.find(([keys])=>keys.test(field))?.[1];
  const headers=[...table.querySelectorAll('th,[role=columnheader]')].filter(cell=>
    cell.closest(oasSiteTableSelector)===table&&oasSiteHeaderRow(cell.closest(oasSiteRowSelector))&&
    (oasSiteNormalize(oasSiteText(cell))===oasSiteNormalize(field)||alias?.test(oasSiteText(cell))));
  if(!headers.length)return true;
  return headers.some(header=>{
    const column=oasSiteColumn(header);
    if(!column)return false;
    return oasSiteCells(row).some(cell=>{
      const actual=oasSiteColumn(cell);
      if(!actual||actual.start>column.start||actual.end<column.end)return false;
      let fieldCell=cell;
      if(actual.end-actual.start>column.end-column.start){
        while(fieldCell.children.length===1)fieldCell=fieldCell.firstElementChild;
        if(fieldCell.children.length!==actual.end-actual.start)return false;
        fieldCell=fieldCell.children[column.start-actual.start];
      }
      const split=text=>text.split(/[\r\n\t|→]+/).map(s=>s.trim()).filter(Boolean);
      const labels=split(oasSiteText(header));
      if(labels.length>1&&alias){
        const index=labels.findIndex(label=>alias.test(label)),lines=split(oasSiteText(fieldCell));
        if(index<0||labels.length!==lines.length)return false;
        return condition.values.some(v=>oasSiteNormalize(v)===oasSiteNormalize(lines[index]));
      }
      return condition.values.some(v=>oasSiteFactMatches(fieldCell,v,bindings));
    });
  });
}
function oasSiteApplies(proof,material){
  const heading=proof.closest('h1,h2,h3');
  if(heading&&heading!==proof)return oasSiteApplies(heading,material);
  const headerRow=proof.closest(oasSiteRowSelector);
  if(headerRow&&oasSiteHeaderRow(headerRow)){
    const header=proof.closest(oasSiteCellSelector),column=header&&oasSiteColumn(header);
    const row=material.closest(oasSiteRowSelector);
    if(!column||!row||row.closest(oasSiteTableSelector)!==column.table)return false;
    const applies=cell=>{const target=oasSiteColumn(cell);return target&&target.start>=column.start&&target.end<=column.end;};
    if(row===material)return oasSiteCells(row).some(cell=>applies(cell)&&oasSiteText(cell).trim());
    const cell=material.closest(oasSiteCellSelector);
    return !!cell&&applies(cell);
  }
  const record=oasSiteRecord(proof);
  if(record)return record===oasSiteRecord(material);
  const banner=proof.matches('h1')&&proof.closest('header,[role=banner]');
  if(banner&&!banner.closest('article,section,aside,main,[role=main],li,[itemscope]')&&
    [...document.querySelectorAll('header h1,[role=banner] h1')].filter(n=>oasSiteVisible(n)&&!n.closest('article,aside,li,[itemscope]')).length===1)return true;
  if(oasSiteBreadcrumb(proof)&&!proof.closest('aside,footer'))return true;
  const region=proof.closest('section,aside,main,[role=main],footer');
  if(region&&!region.contains(material))return false;
  if(proof===material)return true;
  if(proof.matches('h1,h2,h3,time,caption'))return !proof.matches('caption')||
    proof.closest(oasSiteTableSelector)===material.closest(oasSiteTableSelector);
  // An explicit query summary or date outside a collection qualifies its
  // result rows. Text from another unlabelled panel cannot qualify them.
  return /query conditions|search results|查询条件|查询结果|\d{1,2}月\d{1,2}日|\d{4}[-/]\d{1,2}[-/]\d{1,2}/i.test(oasSiteText(proof));
}
function oasSiteEvidence(args) {
  return oasSiteWithReading(()=>oasSiteEvidenceRows(args));
}
function oasSiteEvidenceRows(args) {
  const facts=args.facts||[];
  const grouped=new Set(),explicit=new Set((args.content_refs||[]).map(ref=>oasSiteNodes.get(ref)));
  let content=oasSiteExpandContent(args.content_refs||[],grouped);
  if(!content.length || content.some(node=>!oasSiteResultNode(node)||oasSiteAggregate(node)||!oasSiteText(node).trim()))throw Error('SITE_RESULT_UNVERIFIED');
  const proved=[],mismatches=[],conditions=new Map(),references=new Set();
  for(const fact of facts) {
    const node=oasSiteNodes.get(fact.ref);
    if(!oasSiteResultNode(node)||oasSiteAggregate(node)||!oasSiteText(node).trim())throw Error('SITE_RESULT_UNVERIFIED');
    const aliases=Array.isArray(args.aliases?.[fact.field])?args.aliases[fact.field]:[];
    const values=[fact.value,...aliases],bindings=args.date_bindings||[];
    const proof=oasSiteProofNode(node,values,bindings);
    const literal=proof&&values.some(value=>oasSiteFieldMatches(proof,fact.field,value));
    const matched=literal||proof&&oasSiteFieldMatches(proof,fact.field,fact.value,bindings);
    if(!matched){
      const candidates=(args.candidate_refs||[]).map(ref=>({ref,node:oasSiteNodes.get(ref)}))
        .filter(item=>oasSiteResultNode(item.node)&&!oasSiteAggregate(item.node))
        .filter(item=>{const candidate=oasSiteProofNode(item.node,values,bindings);return candidate&&values.some(v=>oasSiteFieldMatches(candidate,fact.field,v,bindings));})
        .map(item=>({ref:item.ref,text:oasSiteText(item.node).trim().slice(0,300)}))
        .sort((a,b)=>a.text.length-b.text.length).slice(0,3);
      mismatches.push({field:fact.field,expected:fact.value,observed:oasSiteText(node).slice(0,2500),candidates});
    }
    references.add(node);
    if(matched){
      const key=JSON.stringify([fact.field,fact.value]);
      if(!conditions.has(key))conditions.set(key,{field:fact.field,expected:fact.value,values,proofs:[]});
      conditions.get(key).proofs.push(proof);
    }
    proved.push({field:fact.field,value:fact.value,text:oasSiteText(proof||node).slice(0,2500),geo_version:aliases.length?args.geo_version:undefined,year_from_submission:matched&&!literal||undefined,
      date_context:/date|日期/i.test(fact.field)?oasSiteDateContext(proof||node):undefined});
  }
  const rejected=[],kept=new Set();
  if(grouped.size&&!mismatches.length){
    for(const node of grouped){
      const failed=[...conditions.values()].filter(condition=>!condition.proofs.some(proof=>oasSiteConditionApplies(condition,proof,node))||
        !oasSiteRecordCondition(oasSiteRecord(node),condition,args.date_bindings||[]));
      if(failed.length)rejected.push({node,fields:failed.map(condition=>condition.field)});else kept.add(node);
    }
    // An entirely rejected collection remains a condition error, never a zero
    // result. Explicitly selected leaves still require their own proof.
    if(kept.size)content=content.filter(node=>!grouped.has(node)||explicit.has(node)||kept.has(node));
  }
  const filtered=rejected.filter(row=>!content.includes(row.node));
  // The header and condition citations may accompany a result. Every other
  // delivered item, and every cited data record, must satisfy every condition.
  const header=node=>{const row=node.closest(oasSiteRowSelector);return row&&oasSiteHeaderRow(row);};
  const answers=content.filter(node=>!references.has(node)&&!header(node));
  if(args.empty)answers.push(oasSiteNodes.get(args.empty_ref));
  const material=answers.length?answers:content.filter(node=>!header(node));
  if(!material.length||material.some(node=>!oasSiteResultNode(node)))throw Error('SITE_RESULT_UNVERIFIED');
  const records=new Set(material.map(oasSiteRecord).filter(Boolean));
  for(const condition of conditions.values()){
    if(condition.proofs.some(proof=>oasSiteRecord(proof)&&!records.has(oasSiteRecord(proof))&&
      !material.every(node=>oasSiteDateApplies(condition,proof,node)||oasSiteSearchSummaryApplies(condition,proof,node)))){
      mismatches.push({field:condition.field,expected:condition.expected,reason:'undelivered_record'});
    }
  }
  for(const condition of conditions.values()){
    const unrelated=material.find(node=>{
      return !condition.proofs.some(proof=>oasSiteConditionApplies(condition,proof,node))||
        !oasSiteRecordCondition(oasSiteRecord(node),condition,args.date_bindings||[]);
    });
    if(unrelated)mismatches.push({field:condition.field,expected:condition.expected,reason:'different_record_or_column',content_ref:oasSiteRef(unrelated)});
  }
  for(const node of content.filter(header)){
    if(!material.some(answer=>answer.closest(oasSiteTableSelector)===node.closest(oasSiteTableSelector)))throw Error('SITE_RESULT_UNVERIFIED');
  }
  if(args.empty) {
    const node=oasSiteNodes.get(args.empty_ref);
    if(!oasSiteVisible(node)||!oasSiteEmptyText(oasSiteText(node)))throw Error('SITE_RESULT_UNVERIFIED');
    if(!content.some(selected=>selected===node||selected.contains(node)))content.push(node);
  }
  const contexts=content.map(node=>args.read?oasSiteDateContext(node):undefined);
  const dates=[...new Set([...proved.map(fact=>fact.date_context),...contexts].filter(Boolean).map(context=>{
    const date=[context.date,context.time].filter(Boolean).join(' ');
    return context.source_date?date+'\nSource timestamp: '+[context.source_date,context.source_time].filter(Boolean).join(' '):date;
  }))];
  const links=[],seenLinks=new Set();let linkChars=0;
  for(const node of content){
    for(const link of [node,...(node.querySelectorAll?.('a[href]')||[])].filter(node=>node.matches('a[href]'))){
      if(!oasSiteResultNode(link)||!oasSiteReadLink(link))continue;
      const url=new URL(link.href);url.hash='';
      let privateURL=!!(url.username||url.password);
      // Firefox content-script URL iterators can cross an Xray boundary.
      // Decode just query names; malformed encodings fail closed.
      try{for(const part of url.search.replace(/^\?/,'').split('&')){
        const key=decodeURIComponent(part.split('=')[0].replace(/\+/g,' ')).normalize('NFKC');
        if(/token|password|secret|signature|credential|session|auth|api.?key|access.?key|jwt|saml|^(key|code|sid|state)$/i.test(key))privateURL=true;
      }}catch{privateURL=true;}
      if(privateURL)continue;
      const label=oasSiteText(link).trim(),value=label+' ('+url.href+')';
      if(!label||seenLinks.has(url.href)||links.length>=100||linkChars+value.length>10000)continue;
      seenLinks.add(url.href);links.push(value);linkChars+=value.length;
    }
  }
  const recordTexts=content.map((node,index)=>{
    const text=oasSiteText(node).trim(),context=contexts[index];
    if(!context)return text;
    // Only expand the day label on this record using its own validated date.
    return text.replace(/^(\d{1,2})日(?=白天|夜间|夜晚)/, (label,day)=>
      Number(day)===Number(context.date.slice(8))?Number(context.date.slice(5,7))+'月'+Number(day)+'日':label);
  });
  const body=[...dates,...recordTexts,...links].join('\n\n');
  return {document_id:oasDocument,revision:oasSiteRevision,url:location.href,title:document.title,
    facts:proved,mismatches,empty:!!args.empty,body:body.slice(0,100000),truncated:body.length>100000,media_type:'text/plain',
    collection_rows:grouped.size,filtered_row_count:filtered.length,rejected_rows:filtered.slice(0,8).map(row=>({ref:oasSiteRef(row.node),fields:row.fields}))};
}
function oasSiteCssHidden(node){
  if(node.hidden||node.hasAttribute?.('inert')||node.getAttribute('aria-hidden')?.toLowerCase()==='true')return true;
  const style=getComputedStyle(node);
  return style.display==='none'||style.opacity==='0'||style.contentVisibility==='hidden'||['hidden','collapse'].includes(style.visibility);
}
function oasSiteContentHidden(node){
  return oasSiteCssHidden(node)||oasSiteShadowHost(node);
}
function oasSiteReadableRoot(node){
  for(let parent=node;parent;parent=parent.parentElement){
    if(oasSiteContentHidden(parent)||parent.matches('form,dialog,[role=dialog],[contenteditable]:not([contenteditable=false])'))return false;
  }
  return true;
}
function oasSiteIdentity(args) {
  const matches=node=>{
    if(!oasSiteVisible(node)||!args.expected)return false;
    const text=node.innerText?.normalize('NFKC').trim().toLowerCase()||'',expected=String(args.expected).normalize('NFKC').trim().toLowerCase();
    let at=text.indexOf(expected);
    while(at>=0){
      const before=text[at-1]||'',after=text[at+expected.length]||'';
      if(!/[\p{L}\p{N}_@.+-]/u.test(before)&&!/[\p{L}\p{N}_@.+-]/u.test(after))return true;
      at=text.indexOf(expected,at+1);
    }
    return false;
  };
  let node;
  if(args.selector) {
    try{node=document.querySelector(args.selector);}catch{throw Error('SITE_IDENTITY_UNVERIFIED');}
  } else node=args.ref?oasSiteNodes.get(args.ref):[...document.querySelectorAll('[id],header *,nav *,[data-testid]')].find(n=>
    !n.closest('form')&&n.innerText?.trim()&&n.innerText.length<500&&matches(n));
  if(!matches(node))throw Error('SITE_IDENTITY_UNVERIFIED');
  let selector=node.id?'#'+CSS.escape(node.id):node.getAttribute('data-testid')?'[data-testid="'+CSS.escape(node.getAttribute('data-testid'))+'"]':null;
  if(!selector){
    const parts=[];let current=node;
    while(current && current!==document.body && parts.length<12){const siblings=[...current.parentElement.children].filter(n=>n.tagName===current.tagName);
      parts.unshift(current.tagName.toLowerCase()+':nth-of-type('+(siblings.indexOf(current)+1)+')');current=current.parentElement;}
    if(current===document.body)selector='body > '+parts.join(' > ');
  }
  if(!selector && !args.selector)throw Error('SITE_IDENTITY_SELECTOR_REQUIRED');
  return {selector:args.selector||selector,expected:args.expected,document_id:oasDocument,url:location.href};
}
function oasSiteMessage(op,args) {
  if(op==='site_auth_document'||op==='site_frame_state')return {document_id:oasDocument,ready:document.readyState,viewport:{width:innerWidth,height:innerHeight}};
  if(op==='site_cancel_pointer'){
    const swallow=e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation();window.removeEventListener('click',swallow,true);}};
    window.addEventListener('click',swallow,true);
    setTimeout(()=>window.removeEventListener('click',swallow,true),400);
    return {accepted:true};
  }
  if(op==='site_auth_observe')return oasAuthObserve();
  if(op==='site_auth_act')return oasAuthAct(args);
  if(op==='site_read_text'){
    const root=[...document.querySelectorAll('article,main,[role=main]'),document.body].find(n=>n&&oasSiteReadableRoot(n));
    if(!root)throw Error('CONTENT_UNAVAILABLE');
    const skip=new Set(root.querySelectorAll('input,button,[role=button],dialog,[role=dialog],[role=textbox],[role=listbox],[role=option],canvas,svg,math,[contenteditable]:not([contenteditable=false])'));
    const text=googleText.read(root,skip,500000,oasSiteContentHidden);
    return {document_id:oasDocument,url:location.href,final_url:location.href,title:document.title,body:text.content,truncated:text.truncated,media_type:'text/plain'};
  }
  if(op==='site_activate'){
    if(args.document_id!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
    const action=args.action;
    if(action.action==='scroll'){window.scrollBy({top:innerHeight*.7*(Number(action.value)<0?-1:1),behavior:'instant'});return {accepted:true};}
    const prepared=oasSitePrepare(args),node=oasSiteNodes.get(action.ref);
    if(action.action==='fill')return oasSiteMessage('site_set_value',{document_id:args.document_id,ref:action.ref,value:action.value,manual:args.manual});
    if(action.action==='select'){
      node.selectedIndex=prepared.option_index;
      node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}));
    }else if(action.action==='click'){
      if(document.activeElement!==node)document.activeElement?.blur();
      node.focus({preventScroll:true});
      if(!oasSiteVisible(node))throw Error('SITE_DOCUMENT_CHANGED');
      node.click();
    }
    else if(action.action==='submit'){
      node.focus();
      const key=type=>new KeyboardEvent(type,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true});
      const proceed=node.dispatchEvent(key('keydown'))&&node.dispatchEvent(key('keypress'));
      node.dispatchEvent(key('keyup'));
      if(proceed&&node.form)node.form.requestSubmit();
    }else throw Error('SITE_ACTION_INVALID');
    return {accepted:true};
  }
  if(op==='site_observe')return oasSiteObserve(args);
  if(op==='site_allow_navigation'){
    if(args.document_id!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
    if(args.ref!=null){
      const node=oasSiteNodes.get(args.ref);
      if(!oasSiteVisible(node)||node.href!==args.url)throw Error('SITE_DOCUMENT_CHANGED');
      if(node.closest('form,[role=listbox],[role=option]')||!oasSiteReadLink(node))throw Error('SITE_ACTION_FORBIDDEN');
      return {accepted:true};
    }
    const allowed=args.url===location.href||[...document.querySelectorAll('a[href]')].some(node=>
      node.href===args.url&&oasSiteVisible(node)&&oasSiteReadLink(node));
    if(!allowed)throw Error('SITE_ACTION_FORBIDDEN');
    return {accepted:true};
  }
  if(op==='site_prepare')return oasSitePrepare(args);
  if(op==='site_evidence')return oasSiteEvidence(args);
  if(op==='site_identity')return oasSiteIdentity(args);
  if(op==='site_set_value'){
    if(args.document_id!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
    const node=oasSiteNodes.get(args.ref);
    if(!oasSiteVisible(node)||node.disabled||node.readOnly||oasSiteSensitive(node))throw Error('SITE_ACTION_INVALID');
    if(!args.manual&&!oasSiteAllows(node,{action:'fill'}))throw Error('SITE_ACTION_FORBIDDEN');
    if(!node.matches('input:not([type=file]):not([type=password]),textarea,[contenteditable=true]'))throw Error('SITE_ACTION_INVALID');
    if(['button','submit','reset','image','hidden','checkbox','radio','file','password'].includes(node.type))throw Error('SITE_ACTION_INVALID');
    node.focus();
    const text=!['date','number','time','datetime-local','month','week'].includes(node.type);
    const last=Array.from(String(args.value)).at(-1)||'Unidentified';
    const code=last.length===1&&last.charCodeAt(0)<128?last.toUpperCase().charCodeAt(0):229;
    const key=type=>new KeyboardEvent(type,{bubbles:true,key:last,keyCode:code,which:code});
    if(text){node.click();node.dispatchEvent(key('keydown'));}
    if(node.isContentEditable)node.textContent=String(args.value);
    else Object.getOwnPropertyDescriptor(node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(node,String(args.value));
    node.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:String(args.value)}));
    if(text&&code===229)node.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:String(args.value)}));
    node.dispatchEvent(new Event('change',{bubbles:true}));
    // Legacy autocomplete widgets can require a text keydown/keyup pair or IME
    // completion. Navigation keys such as End do not reliably start a lookup.
    if(text)node.dispatchEvent(key('keyup'));
    if((node.isContentEditable?node.textContent:node.value)!==String(args.value)||node.validity&&!node.validity.valid)throw Error('SITE_VALUE_INVALID');
    return {accepted:true};
  }
  throw Error('SITE_ACTION_INVALID');
}
