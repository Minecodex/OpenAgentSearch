import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {existsSync,readFileSync} from 'node:fs';

const {chromium}=createRequire(new URL('../web/package.json',import.meta.url))('playwright-core');
const source=['site-dom.js','site-auth.js'].map(name=>readFileSync(new URL('../apps/browser-worker/src/native/'+name,import.meta.url),'utf8')).join('\n');
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});});
after(async()=>{await browser?.close();});

async function fixture(t,html){
  const page=await browser.newPage();
  t.after(()=>page.close());
  await page.setContent(html);
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  return page;
}
async function action(page,id,action,purpose,op='site_prepare',manual=false){
  return page.evaluate(({id,action,purpose,op,manual})=>{
    const ref=oasSiteRef(document.getElementById(id));
    return oasSiteMessage(op,{document_id:oasDocument,action:{action,ref,purpose},manual});
  },{id,action,purpose,op,manual});
}
test('account and unclassified controls stay outside query actions, including implicit submission',async t=>{
  const page=await fixture(t,`<main><form aria-label="Edit account" method="post" onsubmit="event.preventDefault()">
    <label>Display name<input id="display"></label><button id="save">Save changes</button>
    <button id="update">Update</button><button id="confirm">Confirm</button><button id="search">Search</button>
    </form><button id="unknown">Continue</button></main>`);
  for(const op of ['site_prepare','site_activate']){
    for(const id of ['save','update','confirm','search','unknown']){
      for(const purpose of ['choose','submit','expand','next'])
        await assert.rejects(action(page,id,'click',purpose,op),/SITE_ACTION_FORBIDDEN/);
    }
    for(const operation of ['submit','fill'])
      await assert.rejects(action(page,'display',operation,undefined,op),/SITE_ACTION_FORBIDDEN/);
  }
  assert.equal((await action(page,'save','click','submit','site_prepare',true)).label,'Save changes');
  await assert.rejects(page.evaluate(()=>oasSiteMessage('site_set_value',{
    document_id:oasDocument,ref:oasSiteRef(document.querySelector('#display')),value:'new value'
  })),/SITE_ACTION_FORBIDDEN/);
});
test('query controls, their open suggestions, disclosure, and pagination retain their capabilities',async t=>{
  const page=await fixture(t,`<main><form role="search"><label>City<input id="city" aria-controls="cities"></label>
    <button id="query">Search forecast</button></form><ul id="cities" role="listbox"><li id="option" role="option">Tokyo</li></ul>
    <button type="button" id="more" aria-expanded="false">Show details</button><a id="next" href="?page=2" rel="next">Next</a></main>`);
  for(const [id,kind,purpose] of [['city','fill'],['city','submit'],['query','click','submit'],['more','click','expand'],['next','click','next']])
    await action(page,id,kind,purpose);
  await page.locator('#city').fill('Tokyo');
  await page.evaluate(()=>oasSiteObserve({}));
  await action(page,'option','click','choose');
});

test('only an owned or associated popup is a candidate; matching static search links remain ordinary links',async t=>{
  const page=await fixture(t,`<main><form role="search"><input id="term" aria-controls="suggestions" placeholder="Search data"><button id="search">Submit Search</button></form>
    <section id="generic-results"><h2>Trending Search Terms</h2><a id="trend" href="https://example.com/search?term=gdp">gdp</a></section>
    <aside style="position:absolute;top:800px"><a id="remote" href="https://example.com/search?term=gdp">gdp</a></aside>
    <ul id="suggestions" role="listbox"><li id="choice" role="option">gdp</li></ul>
    <input id="other" aria-controls="other-options"><ul id="other-options" role="listbox"><li id="foreign" role="option">gdp</li></ul></main>`);
  await page.locator('#term').fill('gdp');
  const controls=await page.evaluate(()=>oasSiteObserve({}).controls);
  const mapped=await page.evaluate(controls=>Object.fromEntries(['term','search','trend','remote','choice','foreign'].map(id=>[id,controls.find(c=>c.ref===oasSiteRef(document.getElementById(id)))])),controls);
  assert.equal(mapped.choice.candidate_for,mapped.term.ref);
  assert.equal(mapped.trend.candidate_for,undefined);
  assert.equal(mapped.foreign.candidate_for,undefined);
  assert.equal(mapped.remote.candidate_for,undefined);
  assert.equal(mapped.trend.navigation_href,'https://example.com/search?term=gdp');
  assert.ok(mapped.term.allowed_actions.includes('fill'));assert.ok(mapped.term.allowed_actions.includes('submit'));
  assert.ok(mapped.search.allowed_actions.includes('click:submit'));assert.ok(!mapped.search.allowed_actions.includes('submit'));
  await assert.rejects(action(page,'search','submit'),/SITE_ACTION_FORBIDDEN/);
  await page.locator('#term').evaluate(n=>n.setAttribute('aria-controls','generic-results'));
  assert.equal(await page.evaluate(()=>oasSiteObserve({}).controls.find(c=>c.ref===oasSiteRef(document.querySelector('#trend'))).candidate_for),undefined,'ARIA controls can refer to a result region rather than autocomplete');
  await page.locator('#term').evaluate(n=>n.removeAttribute('aria-controls'));
  assert.equal(await page.evaluate(()=>oasSiteObserve({}).controls.find(c=>c.ref===oasSiteRef(document.querySelector('#remote'))).candidate_for),undefined,'a shared main parent cannot associate a distant positioned region');
  await page.locator('#suggestions').evaluate(n=>n.hidden=true);
  assert.equal(await page.evaluate(()=>oasSiteQueryChoice(document.querySelector('#choice'))),false);
  await assert.rejects(action(page,'foreign','click','choose'),/SITE_ACTION_FORBIDDEN/);
});

test('a local positioned suggestion remains selectable without ARIA while readonly and unsafe controls expose no write capability',async t=>{
  const page=await fixture(t,`<main><form role="search"><div style="position:relative"><input id="city" placeholder="Search city"><div id="popup" style="position:absolute"><span id="choice" style="cursor:pointer">Tokyo</span></div></div>
    <input id="date" type="date" readonly value="2026-12-02"><select id="kind"><option>Forecast</option></select><button id="go">Search</button></form>
    <form aria-label="Edit account"><input id="account"><button id="save">Save changes</button></form></main>`);
  await page.locator('#city').fill('Tokyo');
  const mapped=await page.evaluate(()=>{const controls=oasSiteObserve({}).controls;return Object.fromEntries(['city','choice','date','kind','account','save'].map(id=>[id,controls.find(c=>c.ref===oasSiteRef(document.getElementById(id)))]));});
  assert.equal(mapped.choice.candidate_for,mapped.city.ref);
  assert.ok(mapped.choice.allowed_actions.includes('click:choose'));
  assert.ok(!mapped.date.allowed_actions.includes('fill'));assert.ok(mapped.kind.allowed_actions.includes('select'));
  assert.deepEqual(mapped.account.allowed_actions,[]);assert.deepEqual(mapped.save.allowed_actions,[]);
  await action(page,'choice','click','choose');
});

test('text-only Buy and Save controls block a formless search widget and remain unsafe in array predicates',async t=>{
  const page=await fixture(t,`<main><div class="search"><input id="buy-field"><img id="buy-icon" src="search.png" alt="Search" width="24" height="24"><button id="buy">Buy</button></div>
    <div class="search"><input id="save-field"><img id="save-icon" src="search.png" alt="Search" width="24" height="24"><button id="save">Save</button></div></main>`);
  assert.deepEqual(await page.evaluate(()=>['buy','save'].map(id=>[document.getElementById(id)].some(oasSiteUnsafeControl))),[true,true]);
  for(const prefix of ['buy','save']){
    assert.equal(await page.evaluate(prefix=>oasSiteSearchWidget(document.getElementById(prefix+'-field'))===null,prefix),true);
    await assert.rejects(action(page,prefix+'-field','fill'),/SITE_ACTION_FORBIDDEN/);
    await assert.rejects(action(page,prefix+'-icon','click','submit'),/SITE_ACTION_FORBIDDEN/);
  }
});

async function evidence(page,facts,content){
  return page.evaluate(({facts,content})=>{
    const ref=id=>oasSiteRef(document.getElementById(id));
    const evidence=oasSiteEvidence({facts:facts.map(([field,value,id])=>({field,value,ref:ref(id)})),content_refs:content.map(ref)});
    return evidence.mismatches.length===0;
  },{facts,content}).catch(error=>{
    if(error.message.includes('SITE_RESULT_UNVERIFIED'))return false;
    throw error;
  });
}
test('all selected rows must satisfy every record constraint and the cited seat column',async t=>{
  const page=await fixture(t,`<main><h1 id="city">Trains from London</h1><time id="date">2026-12-01</time>
    <table id="table"><thead><tr><th>Destination</th><th id="class">First</th><th>Standard</th></tr></thead>
    <tbody><tr id="a"><td id="ay">York</td><td id="af">£110</td><td id="as">£45</td></tr>
    <tr id="b"><td id="bc">Bath</td><td id="bf">£80</td><td id="bs">£35</td></tr></tbody></table></main>`);
  const facts=[['from','London','city'],['date','2026-12-01','date'],['to','York','ay'],['class','First','class']];
  assert.equal(await evidence(page,facts,['af']),true);
  assert.equal(await evidence(page,facts,['bf']),false,'another row cannot supply its fare');
  assert.equal(await evidence(page,facts,['af','bf']),false,'each delivered row needs proof');
  assert.equal(await evidence(page,facts,['as']),false,'another seat column cannot supply the fare');
  assert.equal(await evidence(page,facts,['table']),false,'an aggregate table contains unrelated fares');
  assert.equal(await evidence(page,[['to','York','ay'],['fare','£80','bf']],['af']),false);
});
test('a page identity and detail metadata can qualify sibling content in the same record only',async t=>{
  const page=await fixture(t,`<main><h1 id="place">Weather in Beijing</h1>
    <article><time id="day">2026-12-01</time><p id="right">Temperature: 9 C</p></article>
    <article><time>2026-12-02</time><p id="other">Temperature: 3 C</p></article></main>`);
  const facts=[['city','Beijing','place'],['date','2026-12-01','day']];
  assert.equal(await evidence(page,facts,['right']),true);
  assert.equal(await evidence(page,facts,['other']),false);
  const station=await fixture(t,'<main><h1 id="station">London Waterloo (WAT)</h1><section><h2>Address</h2><address id="address">Station Approach, London SE1</address></section></main>');
  assert.equal(await evidence(station,[['station','WAT','station']],['address']),true);
});

test('calendar choices belong to the query field that opened the date picker',async t=>{
  const page=await fixture(t,`<main><form role="search"><input aria-label="Travel date" id="date" readonly aria-controls="calendar">
    <button>Search</button></form><div role="grid" id="calendar"><button id="day">12</button></div>
    <div role="grid"><button id="other">12</button></div></main>`);
  await action(page,'date','click','choose','site_activate');
  await action(page,'day','click','choose');
  await assert.rejects(action(page,'other','click','choose'),/SITE_ACTION_FORBIDDEN/);
});
test('an explicit column in a delivered row takes precedence over a matching global filter',async t=>{
  const page=await fixture(t,`<main><p id="query">Query conditions: York | 2026-12-01</p>
    <table><thead><tr><th>Destination</th><th>Date</th><th>Fare</th></tr></thead><tbody>
    <tr><td>York</td><td>2026-12-01</td><td id="ok">£25</td></tr>
    <tr><td>Bath</td><td>2026-12-01</td><td id="wrongCity">£20</td></tr>
    <tr><td>York</td><td>2026-12-02</td><td id="wrongDate">£18</td></tr></tbody></table></main>`);
  const facts=[['to_station','York','query'],['date','2026-12-01','query']];
  assert.equal(await evidence(page,facts,['ok']),true);
  assert.equal(await evidence(page,facts,['wrongCity']),false);
  assert.equal(await evidence(page,facts,['wrongDate']),false);
});
test('the first compacted preview keeps the summary date, headers, and matching individual records',async t=>{
  const noise=Array.from({length:25},(_,i)=>'<tr><td>Ordinary '+i+'</td><td>18</td></tr>').join('');
  const page=await fixture(t,`<h1>Rail services</h1><main><p>Search results: 12月01日</p>
    <table><thead><tr><th>Route</th><th>First</th></tr></thead><tbody>${noise}
    <tr><td>York → Bath</td><td>28</td></tr></tbody></table></main>`);
  const preview=await page.evaluate(()=>oasSiteObserve({evidence_values:['York','Bath','2026-12-01']}).results.slice(0,6));
  for(const expected of ['12月01日','First','York → Bath'])assert.ok(preview.some(r=>r.text.includes(expected)),expected);
  assert.ok(preview.filter(r=>!r.collection_hint).every(r=>!r.text.includes('Ordinary 0')||!r.text.includes('Ordinary 1')));
  assert.equal(preview.find(r=>r.collection_hint).collection_hint.row_count,26);
});

test('a result-table reference expands current rows, includes headers and verifies every record',async t=>{
  const page=await fixture(t,`<main><p id="conditions">Query conditions: York | 2026-12-01</p>
    <table><thead><tr><th>City</th><th>Date</th><th>Fare</th></tr></thead><tbody id="data">
    <tr><td>York</td><td>2026-12-01</td><td>25</td></tr><tr><td>York</td><td>2026-12-01</td><td>28</td></tr>
    <tr hidden><td>secret-canary</td><td>2025-01-01</td><td>999</td></tr></tbody></table></main>`);
  const group=await page.evaluate(()=>oasSiteObserve({}).results.find(row=>row.collection_hint));
  assert.equal(group.collection_hint.row_count,2);assert.ok(!group.text.includes('secret-canary'));
  assert.equal(await evidence(page,[['city','York','conditions'],['date','2026-12-01','conditions']],['data']),true);
  const read=()=>page.evaluate(()=>oasSiteEvidence({facts:[{field:'city',value:'York',ref:oasSiteRef(document.querySelector('#conditions'))},{field:'date',value:'2026-12-01',ref:oasSiteRef(document.querySelector('#conditions'))}],content_refs:[oasSiteRef(document.querySelector('#data'))]}));
  await page.locator('#data').evaluate(n=>n.insertAdjacentHTML('beforeend','<tr><td>York</td><td>2026-12-01</td><td>33</td></tr>'));
  const result=await read();assert.equal(result.mismatches.length,0);assert.ok(result.body.includes('Fare'));assert.ok(result.body.includes('33'));assert.ok(!result.body.includes('secret-canary'));
  await page.locator('#data tr').last().evaluate(n=>n.children[1].textContent='2026-12-02');
  const filtered=await read();assert.equal(filtered.mismatches.length,0);assert.equal(filtered.filtered_row_count,1);
  assert.ok(!filtered.body.includes('2026-12-02'));assert.ok(!filtered.body.includes('33'));
  await page.locator('#data tr:not([hidden])').evaluateAll(rows=>rows.forEach(n=>n.children[1].textContent='2026-12-02'));
  assert.ok((await read()).mismatches.some(m=>m.field==='date'),'an entirely mismatched table is an error, never an empty result');
  assert.equal(await evidence(page,[['city','York','data']],['data']),false,'a collection cannot prove its own mixed conditions');
});

test('result links are readable references and query-count summaries qualify the current result list only',async t=>{
  const page=await fixture(t,`<main><section><p id="summary">Displaying 2 series for gdp.</p></section>
    <section><ul><li><a id="first" href="https://data.example/series/GDP">Gross Domestic Product</a></li>
    <li><a id="second" href="https://data.example/series/REAL">Real output</a></li>
    <li><a id="private" href="https://data.example/item?%74oken=credential-canary">Private link</a></li></ul></section></main>
    <aside><a id="foreign" href="https://example.org/related">Related result</a></aside>`);
  const view=await page.evaluate(()=>oasSiteObserve({}));
  const refs=await page.evaluate(()=>['first','second'].map(id=>oasSiteRef(document.getElementById(id))));
  assert.ok(refs.every(ref=>view.controls.some(c=>c.ref===ref)&&view.results.some(r=>r.ref===ref)));
  assert.equal(await evidence(page,[['search_term','GDP','summary']],['first','second']),true);
  assert.equal(await evidence(page,[['search_term','gdp','summary']],['first','second']),true);
  assert.equal(await evidence(page,[['search_term','cpi','summary']],['first','second']),false);
  await page.locator('#summary').evaluate(node=>node.textContent='Displaying 2 series for cpi.');
  assert.equal(await evidence(page,[['search_term','cpi','summary']],['first','second']),true);
  assert.equal(await evidence(page,[['search_term','gdp','summary']],['first','second']),false);
  assert.equal(await evidence(page,[['city','cpi','summary']],['first','second']),false);
  assert.equal(await evidence(page,[['search_term','cpi','summary']],['foreign']),false);
  await page.locator('#summary').evaluate(node=>node.textContent='Displaying 2 series for cpi core.');
  assert.equal(await evidence(page,[['search_term','CPI','summary']],['first','second']),false);
  await page.locator('#summary').evaluate(node=>node.textContent='Showing 2 results for C-P-I.');
  assert.equal(await evidence(page,[['search_term','c-p-i','summary']],['first','second']),true);
  assert.equal(await evidence(page,[['search_term','CPI','summary']],['first','second']),false);
  await page.locator('#summary').evaluate(node=>node.textContent='Displaying 2 series for gdp.');
  assert.equal(await evidence(page,[['search_term','GDP','summary']],['foreign']),false);
  assert.equal(await evidence(page,[['city','GDP','summary']],['first','second']),false,'a free-text search echo is not a geographic condition');
  const result=await page.evaluate(()=>oasSiteEvidence({facts:[{field:'search_term',value:'GDP',ref:oasSiteRef(document.querySelector('#summary'))}],content_refs:['first','second','private'].map(id=>oasSiteRef(document.getElementById(id)))}));
  assert.ok(result.body.includes('https://data.example/series/GDP'));assert.ok(!result.body.includes('credential-canary'));
});

test('rowspan headers keep their actual column while a sticky mirror requires a matching local header',async t=>{
  const page=await fixture(t,`<main><p id="query">Query conditions: York | 2026-12-01</p>
    <table><thead><tr><th rowspan="2">City</th><th rowspan="2">Date</th><th colspan="2">Seats</th></tr>
    <tr><th>First class</th><th id="seat">Second class</th></tr></thead><tbody id="data">
    <tr><td>York</td><td>2026-12-01</td><td>--</td><td>Available</td></tr></tbody></table>
    <table><thead><tr><th id="mirror">Second class</th></tr></thead></table></main>`);
  const conditions=[['city','York','query'],['date','2026-12-01','query'],['seat','Second class','seat']];
  assert.equal(await evidence(page,conditions,['data']),true);
  assert.equal(await evidence(page,[...conditions.slice(0,2),['seat','Second class','mirror']],['data']),true);
  await page.locator('#seat').evaluate(n=>n.textContent='Economy');
  assert.equal(await evidence(page,[...conditions.slice(0,2),['seat','Second class','mirror']],['data']),false,'another table cannot invent a missing seat column');
});

test('oversized or explicitly empty tables cannot bypass collection limits with a guessed reference',async t=>{
  for(const rows of [Array.from({length:501},()=>'<tr><td>York</td><td>9</td></tr>').join(''),'<tr><td>'+('X'.repeat(80001))+'</td></tr>','<tr><td>No results</td></tr>']){
    const page=await fixture(t,'<main><table><tbody id="data">'+rows+'</tbody></table></main>');
    assert.ok((await page.evaluate(()=>oasSiteObserve({}).results)).every(r=>!r.collection_hint));
    assert.equal(await evidence(page,[],['data']),false);
  }
});

test('a bounded collection reads every row in a large DOM and its epoch covers changes beyond the preview',async t=>{
  const row=Array.from({length:100},(_,n)=>'<tr><td>'+Array.from({length:100},()=>'<span>'+n+'</span>').join('')+'</td><td class="fare">20</td></tr>').join('');
  const page=await fixture(t,'<main><table><tbody id="data">'+row+'</tbody></table></main>');
  const observe=()=>page.evaluate(()=>oasSiteObserve({}).results.find(r=>r.collection_hint));
  const before=await observe();assert.equal(before.collection_hint.row_count,100);assert.ok(before.text.length>0);
  await page.locator('.fare').last().evaluate(n=>n.textContent='987654');
  const after=await observe();assert.equal(after.text,before.text);assert.ok(after.epoch>before.epoch,'a non-preview row changes the freshness proof');
  const result=await page.evaluate(()=>oasSiteEvidence({content_refs:[oasSiteRef(document.querySelector('#data'))]}));
  assert.ok(result.body.includes('987654'));
});
test('combined origin and destination columns preserve station order',async t=>{
  const page=await fixture(t,`<table><thead><tr><th>Train</th><th>出发站<br>到达站</th><th>Fare</th></tr></thead>
    <tbody><tr id="row"><td colspan="2"><div><div>G123</div><div><strong>杭州东</strong><br><strong>上海虹桥</strong></div></div></td><td id="fare">20</td></tr></tbody></table>`);
  const route=(from,to)=>[['from_station',from,'row'],['to_station',to,'row']];
  assert.equal(await evidence(page,route('杭州东','上海虹桥'),['fare']),true);
  assert.equal(await evidence(page,route('上海虹桥','杭州东'),['fare']),false);
});
test('fragment controls require independent disclosure semantics; real result links can navigate',async t=>{
  const page=await fixture(t,`<main><a id="confirm" href="#">Confirm</a><a id="fragment" href="#purchase">Continue</a>
    <a id="detail" href="/detail">Station details</a><a id="expand" href="#panel" aria-expanded="false">More</a></main>`);
  // A real document URL makes the resolved hash an ordinary HTTPS URL.
  await page.route('https://fixture.invalid/**',route=>route.fulfill({body:'<main></main>',contentType:'text/html'}));
  const html=await page.locator('main').evaluate(node=>node.outerHTML);
  await page.goto('https://fixture.invalid/search');
  await page.setContent(html);
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  for(const id of ['confirm','fragment'])for(const purpose of ['choose','submit'])
    await assert.rejects(action(page,id,'click',purpose),/SITE_ACTION_FORBIDDEN/);
  await action(page,'detail','click','choose');
  await action(page,'expand','click','expand');
});
test('direct result navigation and read-link clicks reject all inline event handlers and choice-only links',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',
    body:`<main><form role="search"><input type="search" id="query" aria-controls="cities"></form><ul id="cities" role="listbox">
      <li><a role="option" href="/choice" id="choice" onfocus="void 0">York</a></li></ul>
      <a id="safe" href="/result">Result</a>
      <a id="down" href="/down" onpointerdown="void 0">Details</a>
      <a id="up" href="/up" onpointerup="void 0">Details</a>
      <a id="focus" href="/focus" onfocus="void 0">Details</a></main>`}));
  await page.goto('https://fixture.invalid/search');
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const allow=url=>page.evaluate(url=>oasSiteMessage('site_allow_navigation',{url,document_id:oasDocument}),url);
  for(const id of ['down','up','focus']){
    await assert.rejects(action(page,id,'click','choose'),/SITE_ACTION_FORBIDDEN/);
    await assert.rejects(allow('https://fixture.invalid/'+id),/SITE_ACTION_FORBIDDEN/);
  }
  await page.locator('#query').fill('York');
  await action(page,'choice','click','choose');
  await assert.rejects(allow('https://fixture.invalid/choice'),/SITE_ACTION_FORBIDDEN/);
  assert.equal((await allow('https://fixture.invalid/result')).accepted,true);
  assert.equal((await allow('https://fixture.invalid/search')).accepted,true);
});
test('typed record facts override a conflicting global filter for articles and cards',async t=>{
  const page=await fixture(t,`<main><p id="summary">Query conditions: York | 2026-12-01</p>
    <article><time datetime="2026-12-01">Tuesday</time><p id="ok">9 C</p></article>
    <article><time datetime="2026-12-02">Wednesday</time><p id="wrong">3 C</p></article>
    <div class="card"><dl><dt>City</dt><dd>York</dd></dl><p id="city">£8</p></div>
    <div class="card"><dl><dt>City</dt><dd>Bath</dd></dl><p id="other">£5</p></div></main>`);
  const date=[['date','2026-12-01','summary']],city=[['city','York','summary']];
  assert.equal(await evidence(page,date,['ok']),true);
  assert.equal(await evidence(page,date,['wrong']),false);
  assert.equal(await evidence(page,city,['city']),true);
  assert.equal(await evidence(page,city,['other']),false);
});
test('the top level banner heading identifies detail records across layout sections',async t=>{
  const page=await fixture(t,`<header><section><div><h1 id="identity">Weather in Beijing, China</h1></div></section></header>
    <main><article><section><p id="value">62 °F</p><table><tr><th>Latest report</th><td id="stamp">09:30</td></tr></table></section></article>
    <aside><section><h1 id="foreign">Weather in Tokyo</h1></section></aside></main>`);
  assert.equal(await evidence(page,[['city','Beijing','identity'],['country','China','identity']],['value','stamp']),true);
  assert.equal(await evidence(page,[['city','Tokyo','foreign']],['value']),false);
});
test('page breadcrumbs expose exact geographic segments for forecasts in sibling sections',async t=>{
  const page=await fixture(t,`<div class="crumbs fl" id="place"><a>全国</a> &gt; <a>广东</a> &gt; <a>广州</a> &gt; <a>城区</a></div>
    <main><ul><li><p id="day">Today 26°C</p></li><li><p id="night">Tonight 15°C</p></li></ul></main>`);
  const preview=await page.evaluate(()=>oasSiteObserve({}).results.slice(0,8));
  assert.ok(preview.some(s=>s.text.includes('广州')));
  assert.equal(await evidence(page,[['city','广州','place']],['day','night']),true);
  assert.equal(await evidence(page,[['city','广','place']],['day','night']),false);
});

test('a forecast uses its own structured update date to qualify visible day and time labels',async t=>{
  const page=await fixture(t,`<main><div class="crumbs" id="place"><a>全国</a> &gt; <a>广东</a> &gt; <a>广州</a></div>
    <div id="forecast"><input type="hidden" id="forecast_internal_update_time" value="2026-12-01 07:30">
      <ul><li id="day"><h1>1日白天</h1><p>多云 26°C</p></li><li id="night"><h1>1日夜间</h1><p>多云 17°C</p></li></ul>
      <p id="updated">07:30更新 | 数据来源 中央气象台</p></div>
    <aside><h1 id="around">周边地区 2026-12-01 07:30更新</h1><p>Nearby forecasts</p></aside></main>`);
  const facts=[['city','广州','place'],['date','2026-12-01','updated']];
  assert.equal(await evidence(page,facts,['day','night','updated']),true);
  assert.equal(await evidence(page,[['date','2026-12-01','around']],['day','night']),false,'a neighboring module cannot qualify the main forecast');
  const view=await page.evaluate(()=>oasSiteObserve({}));
  assert.ok(view.results.some(r=>r.text.includes('1日白天')&&r.date_context?.date==='2026-12-01'));
  await page.locator('#forecast_internal_update_time').evaluate(n=>n.value='2026-11-01 07:30');
  assert.equal(await evidence(page,facts,['day','night','updated']),false,'the same day number from a different month is stale');
});

test('structured dates stay with their result area and ignore authentication and form fields',async t=>{
  const page=await fixture(t,`<main><div id="a"><input type="hidden" name="report_update_time" value="2026-12-01 07:30">
    <time id="date">07:30 updated</time><ul><li id="today">1日白天 26°C</li><li id="tomorrow">2日白天 18°C</li></ul></div>
    <div id="b"><input type="hidden" name="report_update_time" value="2026-11-01 07:30"><p id="other">1日白天 10°C</p></div>
    <form><input type="hidden" name="report_update_time" value="2026-12-01 07:30"><p id="form">1日白天 40°C</p></form>
    <section><input type="hidden" name="csrf_update_time" value="2026-12-01 07:30"><p id="auth">1日白天 41°C</p></section>
    <section><input type="hidden" name="account_updated_time" value="2026-12-01 07:30"><p id="account">1日白天 42°C</p></section></main>`);
  const facts=[['date','2026-12-01','date']];
  assert.equal(await evidence(page,facts,['today']),true);
  for(const id of ['tomorrow','other','form','auth','account'])assert.equal(await evidence(page,facts,[id]),false,id);
  await page.locator('#today').evaluate(node=>node.textContent='2025年 1日白天 26°C');
  assert.equal(await evidence(page,facts,['today']),false,'an explicit conflicting year cannot use the update date');
  const view=await page.evaluate(()=>oasSiteObserve({}));
  for(const text of ['40°C','41°C','42°C'])assert.ok(view.results.filter(r=>r.text.includes(text)).every(r=>!r.date_context));
});

test('adjacent night and daylight records cross calendar boundaries without moving the publication time',async t=>{
  for(const [source,date] of [['2026-12-02','2026-12-03'],['2026-11-30','2026-12-01'],['2026-12-31','2027-01-01']]){
    const page=await fixture(t,`<main><div id="area"><input type="hidden" name="forecast_update_time" value="${source} 18:00">
      <ul><li id="night">${Number(source.slice(8))}日夜间 17°C</li><li id="day"><h1>${Number(date.slice(8))}日白天</h1><p>晴 29°C</p></li></ul></div>
      <aside><p id="other">${Number(date.slice(8))}日白天 10°C</p></aside></main>`);
    const context=()=>page.evaluate(()=>oasSiteDateContext(document.querySelector('#day')));
    const value=await context();assert.equal(value.date,date);assert.equal(value.source_date,source);assert.equal(value.source_time,'18:00');assert.equal(value.time,undefined);
    assert.equal(await evidence(page,[['date',date,'day']],['day']),true);
    assert.equal(await evidence(page,[['date',date,'day']],['night']),false);
    assert.equal(await evidence(page,[['date',date,'day']],['other']),false);
    await page.locator('#day p').evaluate(n=>n.textContent='2025年11月1日 晴 29°C');
    assert.equal(await context(),undefined,'a conflicting explicit date is not inferred from a partial child heading');
    await page.locator('#day p').evaluate(n=>n.textContent='晴 29°C');
    await page.locator('input').evaluate(n=>n.name='observed_at');
    assert.equal(await context(),undefined,'an observed timestamp does not prove a future forecast');
  }
});
test('ASCII route separators retain exact origin, destination, date and selected row',async t=>{
  const page=await fixture(t,`<main><p id="summary">上海虹桥 --&gt; 杭州东（12月1日 周二）共计344个车次</p>
    <table><thead><tr><th>出发站</th><th>到达站</th><th id="seat">二等座</th></tr></thead><tbody>
    <tr id="correct"><td>上海虹桥</td><td>杭州东</td><td>有</td></tr>
    <tr id="wrong"><td>上海松江</td><td>杭州东</td><td>有</td></tr></tbody></table></main>`);
  const facts=[['from_station','上海虹桥','summary'],['to_station','杭州东','summary'],['seat','二等座','seat']];
  assert.equal(await evidence(page,facts,['correct']),true);
  assert.equal(await evidence(page,facts,['wrong']),false);
});
test('an observed station tile exposes direct navigation while an active widget and command links retain their own input semantics',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',
    body:`<main><form role="search"><input role="combobox" value="WAT"></form>
    <ul role="listbox"><li><a href="/candidate">London WAT</a></li></ul>
    <section><ul><li><a href="/station"><b>London Waterloo</b></a></li></ul></section>
    <a href="/command" onfocus="void 0">Command</a></main>`}));
  await page.goto('https://fixture.invalid/search');
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const nodes=await page.evaluate(()=>oasSiteObserve({}).controls);
  assert.equal(nodes.find(n=>n.label==='London Waterloo').navigation_href,'https://fixture.invalid/station');
  assert.equal(nodes.find(n=>n.label==='London WAT').navigation_href,undefined);
  assert.equal(nodes.find(n=>n.label==='Command').navigation_href,undefined);
});
test('hidden tooltip lists do not turn visible forecast records into aggregates',async t=>{
  const page=await fixture(t,`<div class="column"><div class="crumbs" id="crumb"><a>Country</a> &gt; <a>York</a></div></div>
    <div class="column"><main><ul><li id="forecast"><p>Day: 8 C</p><aside hidden><ul><li>Tooltip sample</li></ul></aside></li></ul></main></div>`);
  assert.equal(await evidence(page,[['city','York','crumb']],['forecast']),true);
  await page.locator('aside').evaluate(n=>n.hidden=false);
  assert.equal(await evidence(page,[['city','York','crumb']],['forecast']),false);
});
test('navigation binds the observed document and the clicked anchor even when another anchor retains the old URL',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',
    body:'<main><a id="original" href="/detail">Detail</a><a href="/detail">Another link</a></main>'}));
  await page.goto('https://fixture.invalid/search');
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const ref=await page.evaluate(()=>oasSiteRef(document.querySelector('#original')));
  const detail='https://fixture.invalid/detail',current='https://fixture.invalid/search';
  const allow=(document_id,url,ref)=>page.evaluate(args=>oasSiteMessage('site_allow_navigation',args),{document_id,url,ref});
  assert.equal((await allow('current',detail,ref)).accepted,true);
  await assert.rejects(allow('old',detail,ref),/SITE_DOCUMENT_CHANGED/);
  await assert.rejects(allow('old',current),/SITE_DOCUMENT_CHANGED/);
  await page.locator('#original').evaluate(a=>a.href='/other');
  await assert.rejects(allow('current',detail,ref),/SITE_DOCUMENT_CHANGED/);
  assert.equal((await allow('current',detail)).accepted,true);
  assert.equal((await allow('current',current)).accepted,true);
});
test('a route summary retains origin and destination roles when the table contains only train and fare',async t=>{
  const page=await fixture(t,`<main><p id="summary">Query conditions: 上海虹桥 --&gt; 杭州东（12月1日）</p>
    <table><thead><tr><th>Train</th><th>Fare</th></tr></thead><tbody><tr id="row"><td>G12</td><td>120</td></tr></tbody></table></main>`);
  const facts=(from,to)=>[['from_station',from,'summary'],['to_station',to,'summary']];
  assert.equal(await evidence(page,facts('上海虹桥','杭州东'),['row']),true);
  assert.equal(await evidence(page,facts('杭州东','上海虹桥'),['row']),false);
  await page.locator('#summary').evaluate(n=>n.textContent='Query conditions: 杭州东 ← 上海虹桥');
  assert.equal(await evidence(page,facts('上海虹桥','杭州东'),['row']),true);
  await page.locator('#summary').evaluate(n=>n.textContent='Query conditions: 上海虹桥 → 杭州东 → 南京南');
  assert.equal(await evidence(page,facts('上海虹桥','杭州东'),['row']),false);
});
test('private sign-in observation separates owner consent from model metadata and binds a credential to its receiver',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/**',route=>route.fulfill({contentType:'text/html',body:`<h1>Sign in</h1><main>
    <form method="post" action="/session"><label>Username<input name="username" autocomplete="username" value="secret-user-canary"></label>
    <label>Password<input type="password" autocomplete="current-password" value="secret-pass-canary"></label>
    <label><input type="checkbox">I agree to the <a href="/terms?private=token-canary">Terms of Service</a></label>
    <button>Sign in</button></form><p>private-body-canary</p></main>`}));
  await page.goto('https://fixture.invalid/login?auth=private-url-canary');
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const view=await page.evaluate(()=>oasSiteMessage('site_auth_observe',{}));
  const serialized=JSON.stringify(view.model);
  for(const secret of ['canary','fixture.invalid','Terms of Service'])assert.ok(!serialized.includes(secret),secret);
  const agreement=view.model.controls.find(c=>c.kind==='agreement'),password=view.model.controls.find(c=>c.kind==='password');
  assert.ok(agreement&&password);assert.equal(view.challenge.kind,'agreement');
  const act=(kind,ref,extra)=>page.evaluate(({kind,ref,extra})=>oasSiteMessage('site_auth_act',{
    document_id:'current',kind,ref,origins:['https://fixture.invalid'],...extra
  }),{kind,ref,extra});
  await assert.rejects(act('agreement',agreement.ref,{}),/SITE_ACTION_FORBIDDEN/);
  await assert.rejects(act('password',password.ref,{origins:['https://other.invalid'],secret:'test'}),/SITE_ACTION_FORBIDDEN/);
  await assert.rejects(act('password',agreement.ref,{secret:'test'}),/SITE_ACTION_FORBIDDEN/);
  await act('password',password.ref,{secret:'test-only'});
  assert.equal(await page.locator('input[type=password]').inputValue(),'test-only');
});
test('signup and password-reset forms cannot solicit the bound credentials on an approved origin',async t=>{
  const page=await fixture(t,`<form action="/account/reset"><label>Email<input type="email" autocomplete="username"></label>
    <label>Password<input type="password"></label><button>Reset password</button></form>`);
  const view=await page.evaluate(()=>oasSiteMessage('site_auth_observe',{}));
  assert.ok(!view.model.controls.some(c=>['username','password','submit'].includes(c.kind)));
});
test('unclassified mandatory agreement cannot be approved by a login decision',async t=>{
  const page=await fixture(t,'<form><input autocomplete="username"><input type="password"><div><i></i>I have read and agree to the Terms of Service</div><button>Sign in</button></form>');
  const view=await page.evaluate(()=>oasSiteMessage('site_auth_observe',{}));
  assert.equal(view.challenge.kind,'unknown');
});
test('spaced sign-in labels, public navigation and visible labels for hidden consent boxes remain distinct',async t=>{
  const page=await fixture(t,`<header><button>注 册</button><button id="enter">登 录</button></header>
    <form><label>用户名<input autocomplete="username"></label><input type="password"><input hidden type="checkbox" id="agreement">
    <label for="agreement">我已阅读并同意服务协议</label><button id="submit">登 录</button></form><button>Book</button>`);
  const [view,entry,submit]=await page.evaluate(()=>[oasAuthObserve(),oasSiteRef(document.querySelector('#enter')),oasSiteRef(document.querySelector('#submit'))]);
  assert.equal(view.model.controls.find(n=>n.ref===entry)?.kind,'open_sign_in');
  assert.equal(view.model.controls.find(n=>n.ref===submit)?.kind,'submit');
  assert.equal(view.challenge?.kind,'agreement');
});
test('private agreement binding includes the precise legal document and rejects a replacement',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/**',r=>r.fulfill({contentType:'text/html',body:'<form><input type="password"><label><input type="checkbox">I agree to the <a href="/policy?type=1">Terms of Service</a></label><button>Sign in</button></form>'}));
  await page.goto('https://fixture.invalid/login');await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const old=await page.evaluate(()=>{const v=oasAuthObserve();return {...v.challenge,binding:v.bindings[v.challenge.ref]};});
  assert.equal(old.links[0].url,'https://fixture.invalid/policy?type=1');
  await page.locator('a').evaluate(a=>a.href='/policy?type=2');
  const fresh=await page.evaluate(()=>oasAuthObserve().challenge);
  assert.notEqual(old.proof,fresh.proof);
  await assert.rejects(page.evaluate(c=>oasAuthAct({kind:'agreement',ref:c.ref,document_id:c.document_id,terms_proof:c.binding,origins:[location.origin]}),old),/SITE_AUTH_TERMS_CHANGED/);
});
test('QR handoff belongs to the active sign-in pane and never an app-download footer',async t=>{
  const page=await fixture(t,'<header><button>Sign in</button></header><main></main><footer>Download app<img alt="QR code" width="50" height="50"></footer>');
  assert.equal(await page.evaluate(()=>oasAuthObserve().challenge),null);
  await page.locator('main').evaluate(n=>n.innerHTML='<section role="dialog" aria-label="Scan to sign in"><h2>扫码登录</h2><img alt="QR code" width="50" height="50"></section>');
  assert.equal(await page.evaluate(()=>oasAuthObserve().challenge.kind),'qr');
});
test('a station code inside a detail heading belongs to the heading and its address, never to another station card',async t=>{
  const page=await fixture(t,'<main><h1 id="title">London Waterloo <span id="code">(WAT)</span></h1><address id="address">Station Approach</address><article><h2>Brighton <span id="other">(BTN)</span></h2></article></main>');
  assert.equal(await evidence(page,[['station_code','WAT','code']],['title','code','address']),true);
  assert.equal(await evidence(page,[['station_code','BTN','other']],['title','address']),false);
});
test('a formless single-field search widget gets its own icon control without granting account-edit inputs',async t=>{
  const page=await fixture(t,`<div class="search"><input id="legacy" type="text"><div><img id="icon" src="/assets/search.png" alt="" width="24" height="24"></div></div>
    <div class="search"><input id="account" name="username"><img src="/assets/search.png" width="24" height="24"></div>`);
  const controls=await page.evaluate(()=>oasSiteObserve({}).controls);
  assert.ok(controls.some(n=>n.label==='Search'&&n.tag==='img'));
  await action(page,'legacy','fill');await action(page,'icon','click','submit');
  await assert.rejects(action(page,'account','fill'),/SITE_ACTION_FORBIDDEN/);
});
test('ordinary implicit sign-in terms can bind submission while oversized agreements require the actual owner window',async t=>{
  for(const notice of ['By signing in, you agree to the Terms of Service','登录即表示同意《用户协议》']){
    const p=await fixture(t,'<form><input type="password"><p>'+notice+'</p><button>Sign in</button></form>');
    assert.equal(await p.evaluate(()=>oasAuthObserve().challenge?.kind),undefined);
    assert.ok(await p.evaluate(()=>oasAuthObserve().bindings?.[oasSiteRef(document.querySelector('button'))]));
  }
  const p=await fixture(t,'<form><input type="password"><label><input type="checkbox">I agree to the Terms of Service '+ 'A'.repeat(501)+'</label><button>Sign in</button></form>');
  const challenge=await p.evaluate(()=>oasAuthObserve().challenge);
  assert.equal(challenge.kind,'unknown');assert.equal(challenge.proof,undefined);
});
test('each observation scans an authentication region once and sees changed controls on the next observation',async t=>{
  const p=await fixture(t,'<main>'+Array.from({length:180},(_,i)=>'<a href="/item/'+i+'">Page '+i+'</a>').join('')+'<button>Sign in</button></main>');
  const measured=await p.evaluate(()=>{
    const original=Element.prototype.querySelectorAll;let scans=0;
    Element.prototype.querySelectorAll=function(selector){if(this.tagName==='MAIN'&&selector==='button,[role=button],input[type=submit],a[href]')scans++;return original.call(this,selector);};
    try{
      const first=oasAuthObserve();document.querySelector('main').insertAdjacentHTML('afterbegin','<input type="password">');
      const second=oasAuthObserve();return [scans,first.model.controls.map(c=>c.kind),second.model.controls.map(c=>c.kind)];
    }finally{Element.prototype.querySelectorAll=original;}
  });
  assert.ok(measured[0]<=2,'only one command scan per scope per observation: '+measured[0]);
  assert.ok(measured[1].includes('open_sign_in'));assert.ok(measured[2].includes('submit'));
});
test('a checked privacy box never covers separate implicit service terms on the submitted form',async t=>{
  const page=await fixture(t,'');
  const privacy='<label><input type="checkbox" checked>I agree to the Privacy Policy</label>';
  const notice='<p>By signing in, you agree to the <a href="/terms">Terms of Service</a> and recurring membership charges.</p>';
  await page.route('https://fixture.invalid/login',r=>r.fulfill({contentType:'text/html',body:
    '<form id="other">'+privacy+'</form><form id="login" onsubmit="event.preventDefault()"><input autocomplete="username" value="member"><input type="password" value="test-only">'+notice+'<button>Sign in</button></form>'}));
  await page.goto('https://fixture.invalid/login');
  await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const observe=()=>page.evaluate(()=>oasAuthObserve().challenge?.kind);
  const submit=()=>page.evaluate(()=>oasAuthAct({kind:'submit',ref:oasSiteRef(document.querySelector('#login button')),document_id:'current',origins:[location.origin],identifier:'member',terms_proof:oasAuthObserve().bindings?.[oasSiteRef(document.querySelector('#login button'))]}));
  assert.equal(await observe(),'unknown','a checkbox in another form cannot represent this notice');
  await assert.rejects(submit(),/SITE_ACTION_FORBIDDEN/);
  await page.evaluate(()=>document.querySelector('#login').prepend(document.querySelector('#other label')));
  assert.equal(await observe(),'unknown','the privacy label excludes only its own text');
  await assert.rejects(submit(),/SITE_ACTION_FORBIDDEN/);
  await page.locator('#login p').evaluate(p=>p.remove());
  assert.equal(await observe(),undefined);
  assert.equal((await submit()).accepted,true,'the represented checkbox label does not manufacture a second notice');
});
test('automatic agreement and submission bind the exact observed sign-in terms and exclude marketing',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/login',r=>r.fulfill({contentType:'text/html',body:`<form onsubmit="event.preventDefault();this.dataset.submitted='yes'">
    <input autocomplete="username" value="member"><input type="password" value="test-only">
    <label><input type="checkbox" required>Read and agree to <a href="/terms?v=1">Service agreement</a></label>
    <p>By logging in, you agree to the <a href="/policy?v=1">Privacy Policy</a>.</p><button>Sign in</button></form>`}));
  await page.goto('https://fixture.invalid/login');await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const prepare=kind=>page.evaluate(kind=>{const v=oasAuthObserve(),ref=v.model.controls.find(c=>c.kind===kind).ref;return {kind,ref,terms_proof:v.bindings?.[ref],document_id:v.document_id,origins:[location.origin],identifier:'member'};},kind);
  const run=args=>page.evaluate(args=>oasAuthAct(args),args);
  const old=await prepare('agreement');
  await page.locator('label a').evaluate(a=>a.href='/terms?v=2');
  await assert.rejects(run(old),/SITE_AUTH_TERMS_CHANGED/);
  await run(await prepare('agreement'));
  assert.ok(await page.locator('input[type=checkbox]').isChecked());
  const submit=await prepare('submit');
  await page.locator('p a').evaluate(a=>a.href='/policy?v=2');
  await assert.rejects(run(submit),/SITE_AUTH_TERMS_CHANGED/);
  await run(await prepare('submit'));assert.equal(await page.locator('form').getAttribute('data-submitted'),'yes');
  await page.locator('label').evaluate(label=>{label.querySelector('input').checked=false;label.append(' and subscribe to marketing emails');});
  assert.equal(await page.evaluate(()=>oasAuthObserve().challenge.kind),'unknown');
});
test('sign-in cannot attach a separate marketing consequence to ordinary service terms',async t=>{
  const page=await fixture(t,'');
  await page.route('https://fixture.invalid/login',r=>r.fulfill({contentType:'text/html',body:`<aside>By signing in, you also subscribe to marketing emails.</aside>
    <form onsubmit="event.preventDefault();this.dataset.sent='yes'"><input autocomplete="username" value="member"><input type="password" value="test-only">
    <p id="terms">By signing in, you agree to the Terms of Service.</p><label><input id="optional" type="checkbox">Subscribe to the newsletter (optional)</label><button>Sign in</button></form>`}));
  await page.goto('https://fixture.invalid/login');await page.addScriptTag({content:"const oasDocument='current';\n"+source});
  const prepare=()=>page.evaluate(()=>{const view=oasAuthObserve(),ref=oasSiteRef(document.querySelector('button'));return {challenge:view.challenge?.kind,ref,terms_proof:view.bindings[ref]};});
  const submit=args=>page.evaluate(args=>oasAuthAct({...args,kind:'submit',document_id:'current',origins:[location.origin],identifier:'member'}),args);
  const original=await prepare();assert.equal(original.challenge,undefined);assert.ok(original.terms_proof);
  for(const notice of ['By clicking Sign in, you also subscribe to marketing emails.','登录将自动订阅营销邮件。',
    'By signing in, you also subscribe to marketing emails.','登录即自动订阅营销邮件。',
    'Your account will be enrolled in promotional emails.','系统会为您订阅推广邮件。']){
    await page.locator('#terms').evaluate((node,text)=>node.insertAdjacentHTML('afterend','<p id="extra">'+text+'</p>'),notice);
    assert.equal((await prepare()).challenge,'unknown');
    assert.equal((await prepare()).terms_proof,undefined);
    await assert.rejects(submit(original),/SITE_ACTION_FORBIDDEN|SITE_AUTH_TERMS_CHANGED/);
    await page.locator('#terms').evaluate(node=>node.hidden=true);
    assert.equal((await prepare()).challenge,'unknown','a login-triggered side effect needs no accompanying legal title');
    await page.locator('#terms').evaluate(node=>node.hidden=false);
    await page.locator('#extra').evaluate(node=>node.remove());
  }
  await page.locator('#optional').evaluate(n=>n.checked=true);
  assert.equal((await prepare()).challenge,'unknown','preselected offers are not independent unchecked options');
  await page.locator('#optional').evaluate(n=>n.checked=false);
  await submit(await prepare());assert.equal(await page.locator('form').getAttribute('data-sent'),'yes');
  assert.equal(await page.locator('#optional').isChecked(),false);
});
