// Only the fixed control vocabulary and document-scoped refs cross the model boundary.
const oasAuthControls='input:not([type=hidden]),button,a[href],label,[role=button],[role=tab],[role=checkbox],[aria-checked]';
const oasAuthTerms=/terms (?:of|and)|user agreement|privacy policy|service agreement|用户协议|服务协议|隐私政策|阅读并同意|服务条款/i;
const oasAuthLogin=/^(?:立即|安全|会员|账号|账户|手机|短信|密码|验证码)?登[录入]$|^(?:sign[ -]?in|log[ -]?in|login)(?: to (?:your )?account)?$/i;
const oasAuthBlock=/删除|退出|注销|注册|修改|重置|找回|支付|预订|购买|下单|delete|logout|sign out|register|sign up|reset|forgot|change password|checkout|payment|purchase/i;
const oasAuthCode=/one-time-code|\botp\b|verification.?code|sms.?code|验证码|短信码/i;
const oasAuthGrants=new WeakMap(),oasAuthEffects=new WeakMap();
const oasAuthOwnerCodes=new WeakSet();
function oasAuthLabel(n){return (n.getAttribute('aria-label')||n.labels?.[0]?.innerText||n.placeholder||n.title||n.innerText||(n.type==='submit'?n.value:'')||'').trim().replace(/\s+/g,' ').replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'').slice(0,180);}
const oasAuthChecked=n=>(n.control||n).checked===true||n.getAttribute('aria-checked')==='true';
function oasAuthScope(n){
  const scoped=n.form||n.closest('form,[role=form],[role=dialog],header,[role=banner],main,section');
  if(scoped)return scoped;
  for(let p=n.parentElement;p&&p!==document.body;p=p.parentElement)
    if(p.querySelector('input[type=password],input[autocomplete="one-time-code"]')&&p.querySelector('button,[role=button],input[type=submit]'))return p;
  return n.parentElement||document.body;
}
const oasAuthVerify=label=>/^(verify(?: code)?|confirm code|验证|确认验证码)$/i.test(label);
function oasAuthScopeInfo(scope){
  const commands=[...scope.querySelectorAll('button,[role=button],input[type=submit],a[href]')].filter(oasSiteVisible);
  const blocked=oasAuthBlock.test([scope.getAttribute('action'),scope.getAttribute('aria-label')].join(' '))||
    scope.matches('form,[role=form],[role=dialog]')&&commands.some(b=>b.matches('button[type=submit],input[type=submit],button:not([type])')&&oasAuthBlock.test(oasAuthLabel(b)));
  const codeForm=[...scope.querySelectorAll('input[autocomplete="one-time-code"]')].some(oasSiteVisible);
  const signInPurpose=commands.some(b=>oasAuthLogin.test(oasAuthLabel(b)))||codeForm&&commands.some(b=>oasAuthVerify(oasAuthLabel(b)));
  const hasLogin=signInPurpose&&[...scope.querySelectorAll('input[type=password],input[type=tel],input[autocomplete="one-time-code"],input[name*=otp i],input[name*=sms i],input[placeholder*=验证码]')].some(oasSiteVisible);
  return {blocked,codeForm,hasLogin};
}
function oasAuthKind(n,scopes){
  const label=oasAuthLabel(n), hint=[n.name,n.id,n.autocomplete,label].join(' ');
  if(n.disabled||n.readOnly||n.matches('input[type=file],input[autocomplete=new-password]')||oasAuthBlock.test(label))return null;
  if(n.matches('a,button,[role=button],[role=tab]')&&!/登[录入陆]|验证|短信|扫码|sign.?in|log.?in|code|password|verify/i.test(label))return null;
  const scope=oasAuthScope(n);
  let info=scopes?.get(scope);
  if(!info){info=oasAuthScopeInfo(scope);scopes?.set(scope,info);}
  const {blocked,codeForm,hasLogin}=info;
  if(blocked)return null;
  if(n.matches('input')){
    if(hasLogin&&['text','tel','number','password'].includes(n.type)&&oasAuthCode.test(hint))return 'code';
    if(n.type==='password')return hasLogin?'password':null;
    if(n.type==='checkbox'&&oasAuthTerms.test(label+' '+n.parentElement?.innerText?.slice(0,220)))return 'agreement';
    if(hasLogin&&['text','email','tel'].includes(n.type)&&/username|user.?name|account|phone|mobile|email|账号|账户|用户名|手机|邮箱/i.test(hint))return 'username';
    if(!['submit','button'].includes(n.type))return null;
  }
  if((n.matches('[role=checkbox],[aria-checked]')||n.matches('label')&&n.control?.type==='checkbox'&&!oasSiteVisible(n.control))&&oasAuthTerms.test(label+' '+n.parentElement?.innerText?.slice(0,220)))return 'agreement';
  if(n.matches('label'))return null;
  if(/^(?:获取|发送|重新发送)(?:短信)?验证码$|^(?:send|get)(?: (?:sms|verification))? code$/i.test(label)&&hasLogin)return 'send_sms';
  if(/^(?:账号密码|账户密码|密码|短信验证码|验证码|短信|二维码|扫码)登录$|^(?:use |sign in (?:with|by) )(?:a |an )?(?:password|sms|verification code|qr code)$/i.test(label)&&!n.matches('[type=submit]'))return 'choose_mode';
  if(oasAuthLogin.test(label)||codeForm&&oasAuthVerify(label))return hasLogin?'submit':'open_sign_in';
  return null;
}
function oasAuthToken(cache,node,signature){
  let receipt=cache.get(node);
  if(receipt?.signature!==signature){receipt={signature,token:[...crypto.getRandomValues(new Uint32Array(4))].join('-')};cache.set(node,receipt);}
  return receipt.token;
}
function oasAuthOrdinary(title,implicit,required=false){
  if(/marketing|newsletter|subscription|charge|purchase|checkout|sign up|register|share my|推广|营销|注册|订阅|支付|贷款|金融|扣费|会员费|广告/i.test(title))return false;
  const text=title.normalize('NFKC').replace(/\s+/g,' ').trim();
  const prefix=implicit?/^(?:by (?:signing|logging) in,? you (?:agree to|accept)|登[录入](?:即|后即)(?:表示|视为)?(?:您|你)?(?:已)?(?:同意|接受))\s*/i:
    /^(?:(?:i (?:have )?)?(?:read and )?(?:agree to|accept)|(?:我|本人)?(?:已)?(?:阅读并)?(?:同意|接受))\s*/i;
  if(!prefix.test(text)&&!required)return false;
  const body=text.replace(prefix,'');
  const en=/^(?:the )?(?:(?:new|updated) )?(?:terms (?:of (?:service|use)|and conditions)|(?:user|service|login) agreement|privacy (?:policy|notice))$/i;
  const zh=/^(?:[\u3400-\u9fffA-Za-z0-9]{0,10})?(?:服务协议|用户协议|隐私政策|隐私保护政策|个人信息保护政策|服务条款)$/;
  const titles=body.replace(/[。.!！]$/,'').split(/\s*(?:,?\s+and\s+|,|&|、|以及|和|及(?=《)|与(?=《)|》\s*(?=《))\s*/i);
  return !!titles.length&&titles.every(t=>en.test(t.trim())||zh.test(t.trim().replace(/^《|》$/g,'')));
}
function oasAuthAgreement(n,label=n.labels?.[0]||n.closest('label')||n.parentElement,implicit=false){
  const title=label.innerText.trim(),anchors=[...label.querySelectorAll('a[href]')];
  const manual={kind:'unknown',document_id:oasDocument};
  if(!title||title.length>500||anchors.length>8||!oasAuthOrdinary(title,implicit,!implicit&&(n.control||n).required===true))return manual;
  const links=anchors.map(a=>{
    try{const u=new URL(a.href),text=a.innerText.trim();return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=2048&&text&&text.length<=90?{label:text,url:u.href}:null;}catch{return null;}
  });
  if(links.some(link=>!link))return manual;
  const signature=JSON.stringify([title,links]);
  return {kind:'agreement',document_id:oasDocument,ref:oasSiteRef(n),title,links,proof:oasAuthToken(oasAuthGrants,n,signature)};
}
function oasAuthConsent(scope,agreements,proofs){
  const assent=text=>/我已阅读|已阅读并同意|我同意|登[录入].{0,24}(同意|接受)|\b(i|you) (?:have read and )?(agree|accept)\b/i.test(text)&&oasAuthTerms.test(text);
  // Any remaining sign-in consequence needs its own recognition, even when
  // another notice already established the ordinary service agreement.
  const consequence=text=>/\b(?:by|upon|on)\s+(?:(?:signing|logging)\s+in|sign-in|login)\b|登[录入](?:即|后(?:即|将|自动)|时(?:将|自动))/i.test(text);
  const enrollment=text=>/\b(?:subscrib(?:e|es|ed|ing)|enrol(?:l)?(?:ed|ing|s)?|opt(?:s|ed|ing)?[ -]in)\b|\b(?:receiv(?:e|es|ing)|get|sends?|sent|register(?:ed)? for|sign(?:ed)? up for)\b[^.!?。！？]{0,70}\b(?:marketing|promotional|newsletter|advertising)\b|订阅|(?:加入|开通|接收|收取|推送|发送)[^。！？]{0,20}(?:营销|推广|广告|会员)/i.test(text);
  const needsReview=text=>assent(text)||consequence(text)||enrollment(text);
  const represented=new Set();
  let pending=null;
  for(const n of agreements){
    const challenge=oasAuthAgreement(n);
    if(challenge.kind==='unknown')return challenge;
    proofs.push([challenge.ref,challenge.proof,oasAuthChecked(n)]);
    if(!oasAuthChecked(n)&&!pending)pending=challenge;
    // A generic parent may contain separate notices as well as the checkbox.
    // Only an actual label or the control's own accessible subtree is covered.
    const label=n.labels?.[0]||n.closest('label')||(n.matches('[role=checkbox],[aria-checked]')?n:null);
    if(label)represented.add(label);
  }
  if(!needsReview(scope.innerText))return pending;
  // A separate, unchecked newsletter choice has no effect on sign-in. Ignore
  // only the label of that specific optional control, never a generic wrapper.
  for(const box of scope.querySelectorAll('input[type=checkbox]')){
    if(box.checked||box.required||box.getAttribute('aria-required')==='true'||oasAuthScope(box)!==scope)continue;
    for(const label of box.labels||[]){
      if(label.control!==box||!scope.contains(label)||!oasSiteVisible(label))continue;
      const text=label.innerText.normalize('NFKC').trim().replace(/\s+/g,' ');
      if(/^(?:(?:i (?:want|would like) to )?(?:subscribe(?: me)? to|receive|send me) (?:the |your )?(?:newsletters?|marketing emails?|promotional emails?)|(?:我愿意|我希望)?(?:订阅|接收)(?:营销邮件|推广邮件|电子简报|新闻简报))(?:\s*\((?:optional|可选)\))?[.!。]?$/i.test(text))represented.add(label);
    }
  }
  const manual={kind:'unknown',document_id:oasDocument};
  if(/by (?:signing|logging) in|登[录入](?:即|后即)/i.test(scope.innerText)){
    const candidates=[...scope.querySelectorAll('p,small,span,div,label')].reverse();
    if(candidates.length>512)return manual;
    for(const n of candidates){
      if(!oasSiteVisible(n)||[...represented].some(item=>n.contains(item)||item.contains(n)))continue;
      const text=n.innerText.trim();
      if(!/^(?:by (?:signing|logging) in|登[录入](?:即|后即))/i.test(text)||!oasAuthOrdinary(text,true))continue;
      const notice=oasAuthAgreement(n,n,true);
      if(notice.kind==='unknown')return manual;
      represented.add(n);proofs.push([notice.ref,notice.proof,'implicit']);
    }
  }
  if(!represented.size)return manual;
  const walker=document.createTreeWalker(scope,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{acceptNode:node=>
    node.nodeType===Node.TEXT_NODE?NodeFilter.FILTER_ACCEPT:
      represented.has(node)||node.matches('script,style,template')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_SKIP});
  const parts=[],range=document.createRange();
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    if(!node.textContent.trim())continue;
    range.selectNodeContents(node);
    if(range.getClientRects().length)parts.push(node.textContent);
    if(parts.length>512)return manual;
  }
  const remaining=parts.join(' ').replace(/\s+/g,' ').replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'');
  return needsReview(remaining)?manual:pending;
}
function oasAuthObserve(submitter=null){
  const scopes=new WeakMap();
  const found=[...document.querySelectorAll(oasAuthControls)].slice(0,1600).filter(oasSiteVisible).map(n=>[n,oasAuthKind(n,scopes)]).filter(([,kind])=>kind).slice(0,48);
  const controls=found.map(([n,kind])=>({kind,ref:oasSiteRef(n),filled:['username','password','code'].includes(kind)?!!n.value:undefined,
    checked:kind==='agreement'?oasAuthChecked(n):undefined,
    method:kind==='choose_mode'?(/扫码|二维码|qr/i.test(oasAuthLabel(n))?'qr':/sms|短信|验证码/i.test(oasAuthLabel(n))?'sms':'password'):undefined}));
  const human=selector=>[...document.querySelectorAll(selector)].some(oasSiteVisible);
  const challengeRef=kind=>controls.find(c=>c.kind===kind)?.ref;
  const regions=submitter?[oasAuthScope(submitter)]:[...new Set(found.filter(([,k])=>k==='submit').map(([n])=>oasAuthScope(n)))];
  const bindings={},notices=[];
  for(const scope of regions){
    const proofs=[];
    const notice=oasAuthConsent(scope,found.filter(([n,k])=>k==='agreement'&&oasAuthScope(n)===scope).map(([n])=>n),proofs);
    if(notice)notices.push(notice);
    if(notice?.kind==='unknown')continue;
    for(const [n,k] of found){
      if(!['agreement','submit','send_sms'].includes(k)||oasAuthScope(n)!==scope)continue;
      const destination=n.hasAttribute('formaction')?n.formAction:n.form?.action||scope.action||location.href;
      const signature=JSON.stringify([oasSiteRef(scope),destination,proofs]);
      bindings[oasSiteRef(n)]=oasAuthToken(oasAuthEffects,n,signature);
    }
  }
  let challenge=null;
  if(human('iframe[src*=captcha i],iframe[title*=captcha i],[role=slider],input[placeholder*=图形验证码],[aria-label*=人机验证]'))challenge={kind:'captcha'};
  else if(!controls.some(c=>c.kind==='password'||c.kind==='code')&&oasAuthQrChallenge())challenge={kind:'qr'};
  else if(notices.length)challenge=notices.find(c=>c.kind==='unknown')||notices[0];
  else if(found.some(([n,k])=>k==='code'&&!n.value&&(n.required||!controls.some(c=>c.kind==='password'))))challenge={kind:'sms',ref:challengeRef('code')};
  if(challenge)challenge.document_id=oasDocument;
  return {document_id:oasDocument,origin:location.origin,bindings,model:{controls,challenge:challenge?.kind||null},challenge};
}
function oasAuthQrChallenge(){
  return [...document.querySelectorAll('img[alt*=二维码],img[alt*="QR code" i],canvas[aria-label*=二维码],[class*=qrcode i] img,[class*=qrcode i] canvas')].filter(oasSiteVisible).some(image=>{
    if(image.closest('footer,nav,[role=navigation]'))return false;
    for(let region=image.parentElement;region&&region!==document.body;region=region.parentElement){
      const text=region.innerText.trim()+' '+(region.getAttribute('aria-label')||'');
      if(text.length>1000||/下载客户端|下载.?app|download (?:the )?app/i.test(text))return false;
      if(/扫码登录|扫一扫.{0,8}登[录入]|qr.{0,18}(login|sign in)|scan.{0,24}(sign|log) in/i.test(text))return true;
    }
    return false;
  });
}
function oasAuthAct(args){
  if(args.document_id!==oasDocument)throw Error('SITE_DOCUMENT_CHANGED');
  if(!Array.isArray(args.origins)||!args.origins.includes(location.origin)||location.protocol!=='https:')throw Error('SITE_ACTION_FORBIDDEN');
  const n=oasSiteNodes.get(args.ref);
  if(!oasSiteVisible(n)||oasAuthKind(n)!==args.kind)throw Error('SITE_ACTION_FORBIDDEN');
  const view=oasAuthObserve(['submit','send_sms'].includes(args.kind)?n:null),c=view.model.controls.find(c=>c.ref===args.ref);
  if(!c||['captcha','unknown'].includes(view.challenge?.kind)||view.challenge?.kind==='qr'&&!(args.kind==='choose_mode'&&c.method==='password'))throw Error('SITE_ACTION_FORBIDDEN');
  const form=n.form||n.closest('form');
  if(form){
    const destination=n.hasAttribute('formaction')?n.formAction:form.action;
    if(!args.origins.includes(new URL(destination||location.href).origin))throw Error('SITE_ACTION_FORBIDDEN');
  }
  if(['username','password','code'].includes(args.kind)){
    if(typeof args.secret!=='string'||!args.secret.length||args.secret.length>4096)throw Error('SITE_ACTION_FORBIDDEN');
    n.focus();if(!oasSiteVisible(n)||oasAuthKind(n)!==args.kind||n!==document.activeElement)throw Error('SITE_DOCUMENT_CHANGED');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,args.secret);
    n.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));n.dispatchEvent(new Event('change',{bubbles:true}));
    if(args.kind==='code')oasAuthOwnerCodes.add(n);
    return {accepted:true};
  }
  if(['agreement','submit','send_sms'].includes(args.kind)){
    if(!args.terms_proof)throw Error('SITE_ACTION_FORBIDDEN');
    if(view.bindings[args.ref]!==args.terms_proof)throw Error('SITE_AUTH_TERMS_CHANGED');
  }
  if(args.kind==='agreement'&&(c.checked||view.challenge?.ref!==args.ref))throw Error('SITE_ACTION_FORBIDDEN');
  if(['submit','send_sms'].includes(args.kind)&&view.challenge?.kind==='agreement')throw Error('SITE_ACTION_FORBIDDEN');
  if(['submit','send_sms'].includes(args.kind)){
    const ids=view.model.controls.filter(item=>item.kind==='username').map(item=>oasSiteNodes.get(item.ref)).filter(item=>oasAuthScope(item)===oasAuthScope(n));
    const ownerCode=args.kind==='submit'&&view.model.controls.some(c=>c.kind==='code'&&c.filled&&oasAuthOwnerCodes.has(oasSiteNodes.get(c.ref))&&oasAuthScope(oasSiteNodes.get(c.ref))===oasAuthScope(n));
    if(!(ids.length===1&&args.identifier&&ids[0].value.trim()===args.identifier.trim())&&!(ids.length===0&&ownerCode))throw Error('SITE_ACTION_FORBIDDEN');
  }
  if(args.kind==='submit'&&view.challenge?.kind==='sms')throw Error('SITE_ACTION_FORBIDDEN');
  if(!['open_sign_in','choose_mode','agreement','send_sms','submit'].includes(args.kind))throw Error('SITE_ACTION_FORBIDDEN');
  n.click();return {accepted:true};
}
