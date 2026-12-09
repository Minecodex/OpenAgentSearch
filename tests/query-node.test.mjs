import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
const {chromium}=createRequire(new URL('../web/package.json',import.meta.url))('playwright-core');
const scripts=['site-dom.js','site-auth.js','query-node.js'].map(name=>readFileSync(new URL('../apps/browser-worker/src/native/'+name,import.meta.url),'utf8')).join('\n');
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});});
after(async()=>{await browser?.close();});
async function page(t,html){
 const view=await browser.newPage();t.after(()=>view.close());
 await view.route('https://fixture.example/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
 await view.goto('https://fixture.example/search');
 await view.addScriptTag({content:"const oasDocument='current';\n"+scripts});
 return view;
}
const op=(view,method,target,options={})=>view.evaluate(({method,target,options})=>oasSiteWithReading(()=>oasNodeDOM(method,target,options)),{method,target,options});

test('native selection rejects ambiguous values instead of choosing the first option',async t=>{
 const view=await page(t,'<form role="search"><label>City<select id="city"><option value="same">City A</option><option value="same">City B</option></select></label><button>Search</button></form>');
 await assert.rejects(op(view,'select','#city',{value:'same'}),/SITE_NODE_OPTION_AMBIGUOUS/);
 await op(view,'select','#city',{value:'City B'});assert.equal(await view.locator('#city').evaluate(n=>n.selectedIndex),1);
});

test('candidate identities retain native codes and root links without exposing private attributes',async t=>{
 const view=await page(t,'<main><a id="same" data-code="a" data-secret="PRIVATE_TOKEN" href="/place/a?access_token=PRIVATE_TOKEN">Same city</a><a id="same" data-code="b" href="/place/b">Same city</a></main>');
 const rows=await op(view,'read','main a');assert.equal(rows.length,2);assert.notEqual(rows[0].selector,rows[1].selector);
 assert.equal(rows[0].properties['data-code'],'a');assert.equal(rows[1].properties['data-code'],'b');
 assert.equal(rows[0].links[0].href,'https://fixture.example/place/a');
 assert.ok(!JSON.stringify(rows).includes('PRIVATE_TOKEN'));
});

test('a composite query selector owns its real popup without granting account-edit controls',async t=>{
 const view=await page(t,'<form role="search"><label>City<input id="query"></label><button id="region" role="combobox" aria-haspopup="listbox" aria-controls="regions" type="button">Choose region</button><div id="regions" role="listbox"><button id="option" role="option" type="button">Guangdong</button></div><button>Search</button></form><form aria-label="Edit account"><button id="account" role="combobox" aria-haspopup="listbox" type="button">Change region</button></form>');
 await op(view,'locate','#region',{method:'click'});
 await op(view,'locate','#option',{method:'click'});
 await assert.rejects(op(view,'locate','#account',{method:'click'}),/SITE_ACTION_FORBIDDEN/);
});

test('analysis retains native option labels and values and marks incomplete option observations',async t=>{
 const view=await page(t,'<form role="search"><label>Region<select id="region"><option value="gd">广东</option><option disabled value="blocked">Blocked</option></select></label><button>Search</button></form>');
 const observation=await view.evaluate(()=>oasSiteObserve({}));
 const region=observation.controls.find(c=>c.tag==='select');
 assert.equal(region.options_complete,true);assert.equal(region.option_count,2);
 assert.deepEqual(region.options.map(o=>[o.value,o.label,o.disabled]),[['gd','广东',false],['blocked','Blocked',true]]);
 await view.locator('#region').evaluate(node=>{for(let i=0;i<511;i++)node.add(new Option('Label '+i,'value-'+i));});
 const expanded=await view.evaluate(()=>oasSiteObserve({}));
 assert.equal(expanded.controls.find(c=>c.tag==='select').options_complete,false);
 assert.equal(expanded.controls.find(c=>c.tag==='select').option_count,513);
});

test('platform collection reads complete regions and rejects stale or invented references',async t=>{
 const rows=Array.from({length:20},(_,i)=>'<tr><td>Train '+(i+1)+'</td><td>'+(100+i)+'</td></tr>').join('');
 const view=await page(t,'<nav>Unrelated navigation</nav><main id="result"><h1>Tokyo forecast</h1><p>Updated 2026-12-05</p><table><tr><th>Train</th><th>Value</th></tr>'+rows+'</table><div data-private>SECRET_PRIVATE</div><section hidden>SECRET_HIDDEN</section></main>');
 const observed=await op(view,'capture',null,{values:['Tokyo']});const root=observed.regions.find(r=>r.tag==='main');assert.ok(root);
 const docs=await op(view,'captureRead',[root.ref],{generation:observed.generation});assert.equal(docs.length,1);assert.match(docs[0].text,/Train 20/);assert.match(docs[0].markdown,/Train 20/);assert.match(docs[0].markdown,/Updated 2026-12-05/);assert.equal(docs[0].truncated,false);
 assert.ok(!JSON.stringify({observed,docs}).includes('SECRET_PRIVATE'));assert.ok(!JSON.stringify({observed,docs}).includes('SECRET_HIDDEN'));
 const table=observed.regions.find(r=>r.tag==='table');assert.ok(table);const limited=await op(view,'captureRead',[root.ref,table.ref],{generation:observed.generation,max_records:10});
 assert.equal(limited.length,2);assert.match(limited.map(d=>d.text).join('\n'),/Tokyo forecast/);assert.match(limited.map(d=>d.text).join('\n'),/Train 10/);assert.ok(!limited.map(d=>d.text).join('\n').includes('Train 11'));
 assert.ok(!limited.map(d=>d.markdown).join('\n').includes('Train 11'));assert.match(limited.map(d=>d.markdown).join('\n'),/Updated 2026-12-05/);
 await assert.rejects(op(view,'captureRead',['invented'],{generation:observed.generation}),/SITE_DOCUMENT_CHANGED/);
 await assert.rejects(op(view,'captureRead',[root.ref],{generation:'old'}),/SITE_DOCUMENT_CHANGED/);
});

test('large result tables are read by records and report the collection limit',async t=>{
 const rows=Array.from({length:550},(_,i)=>'<tr><td>Train '+(i+1)+'</td><td>'+Array.from({length:18},()=>'<span>12</span>').join('')+'</td></tr>').join('');
 const view=await page(t,'<table id="trains"><tr><th>Train</th><th>Temperature</th></tr>'+rows+'</table>');
 const observed=await op(view,'capture',null,{values:['Train']});const table=observed.regions.find(r=>r.tag==='table');assert.ok(table);assert.equal(table.rows,550);assert.equal(table.region_truncated,true);
 const [material]=await op(view,'captureRead',[table.ref],{generation:observed.generation});assert.equal(material.truncated,true);assert.match(material.text,/Train 499/);assert.ok(!material.text.includes('Train 550'));assert.match(material.markdown,/Temperature/);
 const [ten]=await op(view,'captureRead',[table.ref],{generation:observed.generation,max_records:10});assert.match(ten.text,/Train 10/);assert.ok(!ten.text.includes('Train 11'));assert.match(ten.markdown,/Temperature/);assert.equal(ten.total_rows,550);assert.equal(ten.record_limit,10);
});

test('uploaded query scripts retain the account and mutation action boundary',async t=>{
 const view=await page(t,'<form aria-label="Edit account"><label>Display name<input id="display"></label><button id="save">Save</button><button id="search">Search</button><button id="confirm">Confirm</button></form><button id="buy">Buy now</button>');
 for(const target of ['#save','#search','#confirm','#buy'])await assert.rejects(op(view,'locate',target,{method:'click'}),/SITE_ACTION_FORBIDDEN/);
 await assert.rejects(op(view,'locate','#display',{method:'fill'}),/SITE_ACTION_FORBIDDEN/);
 await assert.rejects(op(view,'focus','#display',{method:'press'}),/SITE_ACTION_FORBIDDEN/);
});

test('colspan and row headers keep exact seat labels and links when a table is limited',async t=>{
 const view=await page(t,'<table id="result"><thead><tr><th>Train</th><th>Route</th><th>Time</th><th>First class</th><th>Second class</th></tr></thead><tbody><tr><td colspan="3"><a href="/detail?train=7">G7</a><br>Station A → Station B<br>08:00 → 09:00</td><td>Sold out</td><td>4 seats</td></tr><tr><td colspan="3">G8</td><td>8 seats</td><td>Sold out</td></tr></tbody></table>');
 const observed=await op(view,'capture',null,{}),table=observed.regions.find(r=>r.tag==='table');
 const [doc]=await op(view,'captureRead',[table.ref],{generation:observed.generation,max_records:1});
 assert.match(doc.markdown,/First class: Sold out/);assert.match(doc.markdown,/Second class: 4 seats/);assert.match(doc.markdown,/\[G7\]\(https:\/\/fixture.example\/detail\?train=7\)/);assert.ok(!doc.markdown.includes('G8'));
 const [whole]=await op(view,'captureRead',[table.ref],{generation:observed.generation});assert.match(whole.markdown,/Second class: Sold out/);
});

test('simple table result links survive both complete and bounded host collection',async t=>{
 const view=await page(t,'<table><tr><th>Filing</th><th>Date</th></tr><tr><td><a href="/filing?id=17">10-K</a></td><td>2026-12-05</td></tr><tr><td><a href="/filing?id=18">8-K</a></td><td>2026-12-04</td></tr></table>');
 const observed=await op(view,'capture',null,{}),table=observed.regions.find(r=>r.tag==='table');
 for(const max_records of [1,500]){const [doc]=await op(view,'captureRead',[table.ref],{generation:observed.generation,max_records});assert.match(doc.markdown,/\[10-K\]\(https:\/\/fixture.example\/filing\?id=17\)/);assert.match(doc.markdown,/2026-12-05/);}
});

test('visible empty list slots retain their positions beside price columns',async t=>{
 const view=await page(t,'<main><ul><li>First</li><li>Business</li><li>Premium</li><li>Economy</li></ul><ul id="prices"><li></li><li>¥1770</li><li>¥1030</li><li>¥990</li></ul></main>');
 const material=(await op(view,'read','#prices'))[0];assert.match(material.markdown,/- \[empty slot\][\s\S]*- ¥1770[\s\S]*- ¥1030[\s\S]*- ¥990/);
});

test('rowspan identities stay attached to their later records and checkbox state is live',async t=>{
 const view=await page(t,'<form role="search"><label>Station<input type="checkbox" id="station" name="station" value="Tokyo" checked></label><button>Search</button></form><table><tr><th>Company</th><th>Type</th><th>Value</th></tr><tr><td rowspan="2">Company A</td><td>10-K</td><td>4</td></tr><tr><td>8-K</td><td>7</td></tr></table>');
 const observed=await op(view,'capture',null,{values:['Tokyo']}),table=observed.regions.find(r=>r.tag==='table');const [doc]=await op(view,'captureRead',[table.ref],{generation:observed.generation});assert.equal(doc.markdown.match(/Company: Company A/g).length,2);assert.match(doc.markdown,/Type: 8-K/);
 assert.equal((await op(view,'inspect','#station')).controls[0].checked,true);assert.equal(observed.query_values.find(c=>c.selector==='#station').checked,true);await view.locator('#station').uncheck();assert.equal((await op(view,'inspect','#station')).controls[0].checked,false);
});

test('the node SDK reads query candidates and confirms native date values',async t=>{
 const view=await page(t,'<form role="search"><label>City<input id="city" aria-controls="choices"></label><label>Date<input type="date" id="date"></label><button id="go">Search</button></form><ul role="listbox" id="choices"><li role="option">Tokyo<br>Metropolitan city</li></ul>');
 await op(view,'locate','#city',{method:'fill'});
 const rows=await op(view,'read','[role=option]');assert.match(rows[0].text,/Tokyo/);assert.match(rows[0].text,/Metropolitan/);
 const date=await op(view,'setValue','#date',{value:'2026-12-10'});assert.equal(date.value,'2026-12-10');
 const controls=(await op(view,'inspect','#date')).controls;assert.equal(controls[0].value,'2026-12-10');
 await assert.rejects(op(view,'locate','#go',{method:'click',generation:'old'}),/SITE_DOCUMENT_CHANGED/);
});

test('node text, HTML and Markdown keep hidden, shadow and credential values private',async t=>{
 const view=await page(t,'<main id="result"><p>Public forecast</p><table><tr><th>City</th><th>Value</th></tr><tr><td>Tokyo</td><td>12<span data-private>TABLE_SECRET</span></td></tr></table><section style="content-visibility:hidden">HIDDEN_VALUE</section><div data-private>PRIVATE_VALUE</div><div id="shadow">LIGHT_VALUE</div><a href="/detail?id=7&amp;access_token=SECRET_QUERY">Details</a></main><form role="search" action="/query"><input id="term" name="keyword"><input type="hidden" name="csrf" value="CSRF_VALUE"><button>Search</button></form><form hidden><input type="password" id="password" value="PASSWORD_VALUE"></form><input type="file" id="attachment">');
 await view.evaluate(()=>{const node=document.getElementById('shadow');const shadow=node.attachShadow({mode:'closed'});shadow.innerHTML='<span>SHADOW_VALUE</span>';Object.defineProperty(node,'openOrClosedShadowRoot',{value:shadow});});
 const rows=await op(view,'read','#result');
 const dump=JSON.stringify(rows);
 for(const value of ['HIDDEN_VALUE','PRIVATE_VALUE','LIGHT_VALUE','SHADOW_VALUE','SECRET_QUERY','TABLE_SECRET'])assert.ok(!dump.includes(value),value);
 assert.match(rows[0].markdown,/Public forecast/);assert.match(rows[0].markdown,/https:\/\/fixture\.example\/detail\?id=7/);
 assert.deepEqual(await op(view,'read','#password'),[]);assert.deepEqual(await op(view,'read','#attachment'),[]);
 const form=await op(view,'inspect','form[role=search]');assert.ok(!form.html.includes('CSRF_VALUE')&&!form.html.includes('PASSWORD_VALUE'));assert.match(form.html,/name="keyword"/);
});

test('deep query widgets expose their own inputs while hidden triggers cannot authorize edits',async t=>{
 const nested='<div>'.repeat(12)+'<label>From<input id="from"></label>'+'</div>'.repeat(12);
 const view=await page(t,'<section>'+nested+'<button id="go">Search</button><div hidden><input type="password"></div></section><section><label>Biography<input id="bio"></label><button hidden>Search</button><button>Post</button></section>');
 assert.equal((await op(view,'locate','#from',{method:'fill'})).selector,'#from');
 assert.equal((await op(view,'locate','#go',{method:'submit'})).selector,'#go');
 await assert.rejects(op(view,'locate','#bio',{method:'fill'}),/SITE_ACTION_FORBIDDEN/);
});

test('a query combobox can move into its associated popup without authorizing another field',async t=>{
 const view=await page(t,'<section><label>From<input id="start"></label><button>Search</button></section>');
 await op(view,'locate','#start',{method:'click'});
 await view.evaluate(()=>{
  const dialog=document.createElement('div');dialog.setAttribute('role','dialog');
  dialog.innerHTML='<input id="popup" placeholder="From" role="combobox" aria-controls="places"><div id="places"></div><input id="other" placeholder="Biography">';document.body.append(dialog);
 });
 assert.equal((await op(view,'locate','#popup',{method:'fill'})).selector,'#popup');
 await view.evaluate(()=>{document.getElementById('places').innerHTML='<ul role="listbox"><li id="tokyo" role="option">Tokyo</li></ul>';});
 assert.equal((await op(view,'locate','#tokyo',{method:'click'})).selector,'#tokyo');
 await assert.rejects(op(view,'locate','#other',{method:'fill'}),/SITE_ACTION_FORBIDDEN/);
});

test('current accessible names of empty public links survive in both material formats',async t=>{
 const view=await page(t,'<li id="fare"><div role="link" aria-label="435 USD; depart Airport A; arrive Airport B"></div><p>06:00 - 09:16</p><div data-private role="link" aria-label="PRIVATE_NAME"></div><div aria-hidden="true" role="link" aria-label="HIDDEN_NAME"></div></li>');
 const row=(await op(view,'read','#fare'))[0];
 for(const value of [row.text,row.markdown]){assert.match(value,/Airport A/);assert.match(value,/Airport B/);assert.ok(!value.includes('PRIVATE_NAME')&&!value.includes('HIDDEN_NAME'));}
});

test('manual verification gates stop writes and clicks before a script can act',async t=>{
 const view=await page(t,'<form role="search"><label>City<input id="city"></label><button id="go">Search</button></form>');
 await view.evaluate(()=>{oasAuthObserve=()=>({challenge:{kind:'captcha'}});});
 for(const [method,target,options] of [['read','#city',{}],['locate','#go',{method:'click'}],['focus','#city',{method:'type'}],['setValue','#city',{value:'Tokyo'}],['exists','#city',{}]])
  await assert.rejects(op(view,method,target,options),/SITE_LOGIN_REQUIRES_USER/);
});


test('host capture freezes the whole page with the selected excerpt before a later render',async t=>{
 const view=await page(t,'<h1>Complete result page</h1><main id="result"><h2>Current flights</h2><table><tr><th>Flight</th><th>Fare</th></tr><tr><td>MF100</td><td>120 USD</td></tr><tr><td>MF200</td><td>140 USD</td></tr><tr><td>MF300</td><td>160 USD</td></tr></table></main><aside>Captured neighboring panel</aside><div data-private>PRIVATE_ARCHIVE_CANARY</div><p hidden>HIDDEN_ARCHIVE_CANARY</p><input value="PRIVATE_INPUT_CANARY">');
 const archive=readFileSync(new URL('../apps/browser-worker/src/native/site-archive.js',import.meta.url),'utf8');
 const layout=readFileSync(new URL('../apps/browser-worker/src/layout.js',import.meta.url),'utf8');
 await view.addScriptTag({content:'function oasBuildLayout(){'+layout+'}\n'+archive});
 const frozen=await view.evaluate(()=>oasSiteWithReading(()=>{
  const observed=oasNodeDOM('capture',null,{values:[]}),table=observed.regions.find(r=>r.tag==='table');
  queueMicrotask(()=>{document.querySelector('main').textContent='Later unrelated state';});
  return oasNodeDOM('captureRead',[table.ref],{generation:observed.generation,max_records:1,freeze:true,archive:{resources:{},missing:0,expires:Date.now()+5000}});
 }));
 assert.equal(frozen.documents.length,1);assert.match(frozen.documents[0].text,/MF100/);assert.ok(!frozen.documents[0].text.includes('MF300'));
 assert.match(frozen._archive.archive_body,/MF300/);assert.match(frozen._archive.archive_body,/Captured neighboring panel/);assert.match(frozen._archive.layout.srcdoc,/MF300/);
 assert.doesNotMatch(JSON.stringify(frozen),/Later unrelated state|PRIVATE_ARCHIVE_CANARY|HIDDEN_ARCHIVE_CANARY|PRIVATE_INPUT_CANARY/);
 assert.equal(frozen.generation,frozen.documents[0].generation);
});


test('full-page capture counts Unicode characters at the 100000 boundary without the old 80000 cap',async t=>{
 const view=await page(t,'<main></main>');
 for(const [char,n] of [['雨',100000],['雨',100001],['😀',100000]]){
  await view.evaluate(({char,n})=>{document.body.innerHTML='<main><p>'+char.repeat(n)+'</p></main>';},{char,n});
  const data=await op(view,'capturePage',null,{generation:'current',max_chars:100001});
  assert.equal(data.page_characters,n);assert.equal(Array.from(data.documents[0].markdown).length,n);assert.equal(data.documents[0].truncated,false);
 }
 await view.evaluate(()=>{document.body.innerHTML='<main>'+'x'.repeat(100050)+'</main>';});
 const large=await op(view,'capturePage',null,{generation:'current',max_chars:100001});assert.equal(large.page_characters,100050);assert.equal(large.documents[0].markdown.length,100001);assert.equal(large.documents[0].truncated,true);
});
test('full-page body preserves all loaded table rows while excluding private forms and editors',async t=>{
 const table=Array.from({length:550},(_,n)=>'<tr><td>Train '+(n+1)+'</td><td>'+n+'</td></tr>').join('');
 const view=await page(t,'<main><table><tr><th>Train</th><th>Fare</th></tr>'+table+'</table></main><aside>Adjacent public panel</aside><form>PRIVATE_FORM_CANARY<input value="PRIVATE_INPUT_CANARY"></form><div contenteditable>PRIVATE_EDITOR_CANARY</div><div role="textbox">PRIVATE_TEXTBOX_CANARY</div><p hidden>PRIVATE_HIDDEN_CANARY</p>');
 const data=await op(view,'capturePage',null,{generation:'current'});assert.match(data.documents[0].markdown,/Train 550/);assert.match(data.documents[0].markdown,/Adjacent public panel/);assert.equal(data.documents[0].truncated,false);assert.doesNotMatch(JSON.stringify(data),/PRIVATE_/);await assert.rejects(op(view,'capturePage',null,{generation:'stale'}),/SITE_DOCUMENT_CHANGED/);
});

async function weatherPickerModule(failures=0,gate=false){
 const {runInNewContext}=await import('node:vm'),module={exports:{}},events=[];let attempts=0,submitted=false;
 const code=readFileSync(new URL('../assets/query-nodes/scripts/cn_weather.js',import.meta.url),'utf8');
 runInNewContext(code,{module,URL},{timeout:1000});
 const candidate='a[href$=".shtml#search"]';
 const page={
  inspect:async()=>({title:'Weather page',url:'https://weather.example/entry',text:'09:15 实况'}),
  click:async target=>events.push(['click',target]),
  press:async(...args)=>events.push(['press',...args]),
  wait:async ms=>events.push(['wait',ms]),
  goto:async url=>{events.push(['goto',url]);return {url};},
  waitFor:async(target,options={})=>{events.push(['waitFor',target]);if(target===candidate){attempts++;if(gate)throw Error('SITE_LOGIN_REQUIRES_USER');if(attempts<=failures)throw Error('SITE_NODE_WAIT_CONDITION');}return {text:submitted?'Observed native place':'Entry default place'};},
  resolveOption:async(field,target)=>{assert.equal(field,'city');assert.equal(target,candidate);events.push(['resolved']);return {status:'selected',candidate:{selector:'#observed-place',text:'Observed native place',links:[{href:'https://www.weather.com.cn/weather1d/observed.shtml#search'}]}};},
  submit:async target=>{assert.equal(target,'#observed-place');submitted=true;events.push(['submit',target]);},
  url:async()=>submitted?'https://weather.example/observed':'https://weather.example/entry',
  waitUntil:async check=>check(),
 };
 const input=Object.freeze({city:'Original requested place'}),result=await module.exports({page,reference_date:'2026-12-09'},input);
 assert.equal(input.city,'Original requested place');return {result,events};
}
test('weather picker normal readiness does not add a recovery delay',async()=>{
 const {result,events}=await weatherPickerModule();assert.equal(result.status,'ready');assert.equal(events.filter(e=>e[0]==='click').length,1);assert.equal(events.some(e=>e[0]==='wait'),false);
});
test('weather picker refocuses once only after its menu failed to open',async()=>{
 const {result,events}=await weatherPickerModule(1);assert.equal(result.status,'ready');assert.equal(events.filter(e=>e[0]==='click'&&e[1]==='#txtZip').length,2);assert.ok(events.some(e=>e[0]==='press'&&e[1]==='#txtZip'&&e[2]==='Tab'));assert.equal(events.filter(e=>e[0]==='submit').length,1);assert.equal(result.diagnostics.city,'Original requested place');
});
test('weather picker unresolved readiness stays a failure and never uses its entry city',async()=>{
 const {result,events}=await weatherPickerModule(3);assert.equal(result.status,'error');assert.equal(events.filter(e=>e[0]==='click'&&e[1]==='#txtZip').length,3);assert.equal(events.filter(e=>e[0]==='goto').length,1);assert.equal(events.some(e=>e[0]==='resolved'||e[0]==='submit'),false);
});
test('weather picker can reload the same observed entry once without changing its target',async()=>{
 const {result,events}=await weatherPickerModule(2);assert.equal(result.status,'ready');assert.equal(events.filter(e=>e[0]==='goto').length,1);assert.equal(events.filter(e=>e[0]==='submit').length,1);assert.equal(result.diagnostics.city,'Original requested place');
});
test('weather candidate observation includes both relative and absolute result links',async t=>{
 const view=await page(t,'<a id="relative" href="native.shtml#search">Native place</a><a id="absolute" href="https://fixture.example/weather1d/other.shtml#search">Other place</a>');await view.evaluate(()=>history.replaceState(null,'','/weather1d/current.shtml'));const rows=await op(view,'read','a[href$=".shtml#search"]');assert.equal(rows.length,2);assert.equal(rows.find(r=>r.selector==='#relative').links[0].href,'https://fixture.example/weather1d/native.shtml#search');
});
test('weather picker human verification is not retried as an initialization error',async()=>{
 const {result,events}=await weatherPickerModule(0,true);assert.equal(result.status,'error');assert.match(result.error.message,/SITE_LOGIN_REQUIRES_USER/);assert.equal(events.filter(e=>e[0]==='click').length,1);assert.equal(events.some(e=>e[0]==='press'||e[0]==='submit'),false);
});
