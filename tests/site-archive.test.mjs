import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync, readFileSync} from 'node:fs';
import vm from 'node:vm';

const {chromium} = createRequire(new URL('../web/package.json', import.meta.url))('playwright-core');
const script = path => readFileSync(new URL('../apps/browser-worker/src/' + path, import.meta.url), 'utf8');
let browser;
before(async () => {
  browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
    ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium'].find(existsSync)});
});
after(async () => { await browser?.close(); });

async function fixture(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  const requests = [];
  await page.route('https://source.test/**', route => {
    requests.push(route.request().url());
    return route.fulfill({status: 200, contentType: 'image/png', body: ''});
  });
  await page.setContent(`<main style="color:rgb(23, 45, 67)"><h1>Forecast</h1><p id="report">Today's verified result</p>
    <img src="https://source.test/icon.png?token=private-image-key"><a href="https://source.test/?token=private-link-key">Details</a>
    <input value="private-field"><textarea>private-note</textarea><div contenteditable>private-edit</div>
    <span data-secret="private-metadata" style="display:none">private-hidden</span><script type="application/json">"private-script"</script></main>`);
  const files = ['native/dom-text.js', 'native/site-dom.js', 'native/site-auth.js', 'native/site-freshness.js', 'native/site-archive.js', 'native/content.js'];
  await page.addScriptTag({content: `const browser={runtime:{onMessage:{addListener:callback=>window.receive=callback},sendMessage:()=>Promise.resolve()}};
    Object.defineProperty(navigator,'webdriver',{get:()=>false});window.wrappedJSObject=window;
    function oasBuildLayout(){${script('layout.js')}}\n` +
    files.map(script).join('\n')});
  return {page, requests};
}

test('ordinary reader captures sibling panels, public links and labels while excluding hidden/form data', async t => {
  const {page}=await fixture(t);
  const result=await page.evaluate(async()=>{
    document.body.insertAdjacentHTML('beforeend','<article>Second report</article><section><span>Humidity</span><em>52%</em><div style="display:none">Hidden reader canary</div></section>');
    return (await window.receive({op:'article'})).body;
  });
  for(const value of ["Today's verified result","Second report","Humidity","52%"])assert.ok(result.includes(value),value);
  assert.doesNotMatch(result,/private-(field|note|edit|metadata|hidden|script)|Hidden reader canary/);
});

function capture(page, mode) {
  return page.evaluate(async mode => {
    const report = document.querySelector('#report');
    const ref = oasSiteRef(report);
    const args = {document_id: oasDocument, content_refs: [ref], facts: [], read: true, full_read: true,
      archive: {resources: {'https://source.test/icon.png?token=private-image-key': 'data:image/png;base64,AAAA'},
        missing: 0, expires: Date.now() + (mode === 'expired' ? -1 : 5000)}};
    if (mode === 'mismatch') args.facts.push({field: 'city', value: 'Sydney', ref});
    if (mode === 'auth') document.body.insertAdjacentHTML('beforeend','<input type="password">');
    if (mode === 'username') document.body.insertAdjacentHTML('beforeend','<form><input autocomplete="username"><button>Sign in</button></form>');
    if (mode === 'qr') document.body.insertAdjacentHTML('beforeend','<section><h2>扫码登录</h2><canvas aria-label="二维码"></canvas></section>');
    if (mode === 'byte-limit') document.body.insertAdjacentHTML('beforeend','<aside>'+ '日'.repeat(400000) + '</aside>');
    queueMicrotask(() => { report.textContent = 'Later unrelated state'; });
    return window.receive({op: 'site_evidence', args});
  }, mode);
}

test('verified full read freezes HTML, passive assets and text from the same turn without field or URL secrets', async t => {
  const {page, requests} = await fixture(t);
  const loaded = [...requests];
  const result = await capture(page, 'verified');
  assert.match(result.body, /Forecast[\s\S]*Today.s verified result/);
  assert.match(result._archive?.archive_body || '', /<main[^>]*>[\s\S]*Today.s verified result/);
  const layout = result._archive.layout;
  assert.match(layout.srcdoc, /data:image\/png;base64,AAAA/);
  assert.match(layout.srcdoc, /23, 45, 67/);
  assert.doesNotMatch(JSON.stringify(result), /Later unrelated state|private-(field|note|edit|metadata|hidden|script|image-key|link-key)/);
  assert.deepEqual(requests, loaded);
});

test('archive time exhaustion returns the verified text and a diagnostic without substituting another DOM', async t => {
  const {page} = await fixture(t);
  const result = await capture(page, 'expired');
  assert.match(result.body, /Today.s verified result/);
  assert.equal(result._archive?.reason, 'site_archive_budget');
  assert.equal(result._archive?.archive_body, undefined);
});

test('a failed fact never yields an archive and a visible login wall cannot be read or archived', async t => {
  const {page} = await fixture(t);
  const result = await capture(page, 'mismatch');
  assert.ok(result.mismatches.length);
  assert.equal(result._archive, undefined);
  await assert.rejects(capture(page, 'auth'), /ACCESS_DENIED/);
});

test('username-first login and visible oversized pages preserve the authentication and archive limits', async t => {
  const {page} = await fixture(t);
  const result = await capture(page, 'byte-limit');
  assert.equal(result._archive?.reason, 'site_archive_byte_limit');
  assert.equal(result._archive?.archive_body, undefined);
  await assert.rejects(capture(page, 'username'), /ACCESS_DENIED/);
});

test('a restored document cannot consume the replacement document’s resources, even at the same URL', async () => {
  const url = 'https://source.test/result', handlers = [], event = {addListener(){}};
  const state = {document_id: 'replacement', url, ready: 'complete', controls: [], results: [{ref:'row'}]};
  const resources = {[url+'/image']: 'data:image/png;base64,AA=='};
  const capture = {resources, url, missing: 0, pending: new Set()};
  const passed = [];
  const context = vm.createContext({Date, Map, Set, URL, pageCaptures: new Map([[7,capture]]),
    browser:{runtime:{onMessage:{addListener:f=>handlers.push(f)}},webRequest:{onBeforeRequest:event,onHeadersReceived:event,onCompleted:event}},
    message: async (_tab, op, args) => {
      if(op === 'site_observe') return state;
      passed.push({...args.archive.resources});
      return {document_id:state.document_id,url,mismatches:[]};
    }});
  vm.runInContext(script('native/site-freshness.js')+'\n'+script('native/site-background.js'),context);
  vm.runInContext('oasSiteTab=7; oasSiteArchive=true',context);
  for (const handler of handlers) await handler({op:'site_archive_document',document_id:'replacement'}, {tab:{id:7},frameId:0,url});
  const run = vm.runInContext('oasSiteBackground',context);
  const verify = () => run({op:'site_verify',expires:Date.now()+5000},{read:true});
  await verify();
  state.document_id = 'restored';
  await verify();
  assert.deepEqual(passed, [resources, {}]);
});

test('QR sign-in challenges never enter a verified site archive', async t => {
  const {page} = await fixture(t);
  await assert.rejects(capture(page,'qr'), /ACCESS_DENIED/);
});

test('protected full read excludes private descendants masked by an ancestor in text and both HTML copies', async t => {
  const {page} = await fixture(t);
  await page.locator('body').evaluate(root => root.insertAdjacentHTML('afterbegin',
    '<aside style="opacity:0"><article>private-earlier-root</article></aside>'));
  await page.locator('main').evaluate(root => root.insertAdjacentHTML('beforeend',
    '<div aria-hidden="true"><p>private-aria</p></div><div style="opacity:0"><p>private-opacity</p></div><span class="katex"><span aria-hidden="true"><math alttext="private-formula"></math></span><span>Visible formula</span></span><p>Visible for readers</p>'));
  const result = await capture(page, 'verified');
  for (const value of [result.body, result._archive.archive_body, result._archive.layout.srcdoc]) {
    assert.match(value, /Visible for readers/);
    assert.doesNotMatch(value, /private-aria|private-opacity|private-earlier-root|private-formula/);
  }
});

test('zero-result evidence retains the verified empty notice once when the content citation is only a heading', async t => {
  const {page} = await fixture(t);
  for (const include of [false,true]) {
    const result = await page.evaluate(include => {
      const el = document.querySelector('#report');
      el.textContent = 'No results for York';
      const empty_ref = oasSiteRef(el), heading = oasSiteRef(document.querySelector('h1'));
      return window.receive({op:'site_evidence',args:{document_id:oasDocument,empty:true,empty_ref,content_refs: include ? [heading, empty_ref] : [heading]}});
    },include);
    assert.equal(result.body, 'Forecast\n\nNo results for York');
  }
});

test('same-document known stale proof is rejected before accessing archive resources', async t => {
  const {page} = await fixture(t);
  const outcome = await page.evaluate(async () => {
    const view = oasSiteMessage('site_observe', {}), ref = oasSiteRef(document.querySelector('#report'));
    let accessed = 0, failure;
    try {
      await window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs:[ref],facts:[],
        baseline:view.results.map(({ref,text,epoch})=>({ref,text,epoch})),candidate_refs:[ref],
        get archive(){accessed++;return undefined;}}});
    } catch(e) { failure = e.message; }
    return {accessed,failure};
  });
  assert.deepEqual(outcome, {accessed:0,failure:'SITE_STALE_RESULT'});
});

test('a freshly replaced zero-result notice proves an unchanged query heading from this submission', async t => {
  const {page}=await fixture(t);
  const result=await page.evaluate(() => {
    const heading=oasSiteRef(document.querySelector('h1')), node=document.querySelector('#report'), empty_ref=oasSiteRef(node);
    const baseline=oasSiteMessage('site_observe',{}).results;
    node.textContent='No results today';
    return window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs:[heading],facts:[],empty:true,empty_ref,
      baseline,candidate_refs:[heading,empty_ref]}});
  });
  assert.equal(result.body,'Forecast\n\nNo results today');
});

test('visible unsupported graphics mark a partial layout and expanded details keep their captured state', async t => {
  const {page} = await fixture(t);
  await page.locator('main').evaluate(root => root.insertAdjacentHTML('beforeend',
    '<details open><summary>More</summary>Expanded result</details><svg width="4" height="4"></svg><canvas></canvas><video controls></video><div hidden><canvas></canvas></div>'));
  const result = await capture(page, 'verified');
  assert.equal(result._archive.layout.state,'partial');
  assert.equal(result._archive.layout.missing_resource_count,3);
  const opened = await page.evaluate(doc => new DOMParser().parseFromString(doc,'text/html').querySelector('details').open,result._archive.layout.srcdoc);
  assert.equal(opened,true);
});

test('ordinary site observation, fact proof, mismatch feedback and result body use visible text only', async t => {
  const {page}=await fixture(t);
  const {view,result,mismatch,hiddenError,hiddenOnlyError}=await page.evaluate(async()=>{
    document.querySelector('main').innerHTML='<h1 id="city">Forecast for York<span aria-hidden="true"> PRIVATE-AREA</span></h1>'+
      '<p id="value">12 degrees<span style="opacity:0"><b>PRIVATE-RESULT</b></span></p>'+
      '<p id="new">Forecast for <span aria-hidden="true">Sydney</span></p><aside style="opacity:0"><p id="hidden">Melbourne</p></aside>'+
      '<p id="hiddenOnly"><span style="opacity:0">Perth</span></p>'+
      '<a href="#more">Details<span aria-hidden="true">PRIVATE-LINK</span></a>'+
      '<form><label>City<span style="opacity:0">PRIVATE-LABEL</span><input name="city"></label></form>';
    const view=oasSiteMessage('site_observe',{}), ref=id=>oasSiteRef(document.getElementById(id));
    const verify=(city,id)=>window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs:[ref('city'),ref('value')],
      candidate_refs:view.results.map(row=>row.ref),facts:[{field:'city',value:city,ref:ref(id)}]}});
    const result=await verify('York','city'),mismatch=await verify('Sydney','new');
    let hiddenError,hiddenOnlyError;
    try{await verify('Melbourne','hidden');}catch(e){hiddenError=e.message;}
    try{await window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs:[ref('hiddenOnly')],facts:[]}});}catch(e){hiddenOnlyError=e.message;}
    return {view,result,mismatch,hiddenError,hiddenOnlyError};
  });
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE-|Sydney|Melbourne|Perth/);
  assert.equal(result.mismatches.length,0);
  assert.equal(result.body,'Forecast for York\n\n12 degrees');
  assert.equal(result.facts[0].text,'Forecast for York');
  assert.equal(mismatch.mismatches[0].expected,'Sydney');
  assert.doesNotMatch(mismatch.mismatches[0].observed,/Sydney/);
  assert.equal(hiddenError,'SITE_RESULT_UNVERIFIED');
  assert.equal(hiddenOnlyError,'SITE_RESULT_UNVERIFIED');
});

test('changes confined to masked descendants cannot refresh a public result; rewriting the rendered value can', async t=>{
  const {page}=await fixture(t);
  const states=await page.evaluate(async()=>{
    const node=document.querySelector('#report'),ref=oasSiteRef(node);
    node.innerHTML='<span id="public">12 degrees</span><span aria-hidden="true" id="private">old</span>';
    const baseline=oasSiteMessage('site_observe',{}).results,check=async()=>{
      await Promise.resolve();
      try{await window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs:[ref],facts:[],candidate_refs:[ref],baseline}});return 'fresh';}
      catch(e){return e.message;}
    };
    const hidden=node.querySelector('#private');
    hidden.textContent='updated';const states=[await check()];
    hidden.remove();states.push(await check());
    node.insertAdjacentHTML('beforeend','<span style="opacity:0">new hidden panel</span>');states.push(await check());
    node.querySelector('#public').textContent='12 degrees';states.push(await check());
    return states;
  });
  assert.deepEqual(states,['SITE_STALE_RESULT','SITE_STALE_RESULT','SITE_STALE_RESULT','fresh']);
});

test('shadow hosts omit unprojected light DOM in observations, verification, full text and replay while ordinary custom elements remain visible', async t=>{
  const {page}=await fixture(t);
  const result=await page.evaluate(async()=>{
    const root=document.querySelector('main');
    root.innerHTML='<p id="report">Published forecast <c-wiz>ordinary custom result</c-wiz>'+
      '<open-widget>private-open<span>private-open-child</span></open-widget>'+
      '<span id="closed">private-closed<span>private-closed-child</span></span></p>';
    for(const [host,mode] of [[root.querySelector('open-widget'),'open'],[root.querySelector('#closed'),'closed']]){
      const shadow=host.attachShadow({mode});
      shadow.innerHTML='<span>Widget visual</span>';
      // This test uses a normal Chromium page. Firefox extension content
      // scripts expose this native accessor for both modes.
      Object.defineProperty(host,'openOrClosedShadowRoot',{get:()=>shadow});
    }
    const observation=oasSiteObserve({}), content_refs=[oasSiteRef(root.querySelector('#report'))];
    const verify=full=>window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs,facts:[],read:full,full_read:full,
      archive:{resources:{},missing:0,expires:Date.now()+5000}}});
    const {body,_archive}=await verify(false), full=await verify(true);
    return {recordings:[observation.results.map(r=>r.text).join(' '),body,full.body,_archive.archive_body,_archive.layout.srcdoc],
      state:_archive.layout.state,missing:_archive.layout.missing_resource_count};
  });
  for(const material of result.recordings){
    assert.match(material,/Published forecast/);assert.match(material,/ordinary custom result/);
    assert.doesNotMatch(material,/private-(open|closed)/);
  }
  assert.equal(result.state,'partial');assert.equal(result.missing,2);
});

test('explicit content-visibility hidden stays private and auto offscreen article text remains available', async t=>{
  const {page}=await fixture(t);
  const result=await page.evaluate(async()=>{
    const root=document.querySelector('main');
    root.innerHTML='<p id="report">Public forecast <span style="content-visibility:hidden">private-cv</span></p>'+
      '<div style="height:6000px"></div><section style="content-visibility:auto;contain-intrinsic-size:200px"><p id="offscreen">Offscreen forecast</p></section>';
    await new Promise(requestAnimationFrame);
    const observation=oasSiteObserve({}), content_refs=['report','offscreen'].map(id=>oasSiteRef(document.getElementById(id)));
    const verify=full=>window.receive({op:'site_evidence',args:{document_id:oasDocument,content_refs,facts:[],read:full,full_read:full,
      archive:{resources:{},missing:0,expires:Date.now()+5000}}});
    const {body,_archive}=await verify(false), full=await verify(true);
    return [observation.results.map(r=>r.text).join(' '),body,full.body,_archive.archive_body,_archive.layout.srcdoc];
  });
  for(const material of result){
    assert.doesNotMatch(material,/private-cv/);
    assert.match(material,/Public forecast/);assert.match(material,/Offscreen forecast/);
  }
});
