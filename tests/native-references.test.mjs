import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {searchDocument} from './search-fixtures.mjs';
const {chromium}=createRequire(new URL('../web/package.json',import.meta.url))('playwright-core');
const source=['dom-text.js','search-material.js','baidu.js'].map(name=>readFileSync(new URL('../apps/browser-worker/src/native/'+name,import.meta.url),'utf8')).join('\n');
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/chromium'].find(existsSync)});});
after(async()=>{await browser?.close();});
async function pageFor(t,query,delay=30,portal='body'){
 const page=await browser.newPage();t.after(()=>page.close());
 const mount=portal==='root'?"document.querySelector('[tpl=wenda_generate]')":portal==='answer'?"document.querySelector('.cosd-markdown-content')":'document.body';
 const html=searchDocument('baidu',query,'https://example.org/article').replace('},30);','},'+delay+');').replaceAll('document.body.insertAdjacentHTML',mount+'.insertAdjacentHTML');
 await page.route('https://fixture.test/**',route=>route.fulfill({contentType:'text/html',body:html}));
 await page.goto('https://fixture.test/s?wd='+query);await page.addScriptTag({content:source});
 await page.locator('span.cosd-citation').waitFor();return page;
}
const tick=page=>page.evaluate(()=>{
 const value=baiduSearch.snapshot(5,true);
 if(value.ai.answerNeedsSources)baiduSearch.references(value.ai.answerSignature);
 return {answer:value.ai.answer,cards:value.cards};
});
async function answer(page){
 for(let i=0;i<40;i++){const state=await tick(page);if(state.answer)return state.answer;await page.waitForTimeout(75);}
 assert.fail('The controlled reference panel did not produce its current answer');
}

test('a completed old popup is excluded when the current body reopens its own reference',async t=>{
 const page=await pageFor(t,'popup-stale-ai-card');const result=await answer(page);
 assert.match(result.content,/New rainfall answer/);assert.deepEqual(result.sources.map(s=>s.url),['https://example.org/rain-source']);
 assert.equal(await page.locator('.cosd-citation-tooltip').count(),3,'both citation clicks reached their actual fixture handlers');
});

test('a late old-body popup cannot become the new answer source while its original click is unresolved',async t=>{
 const page=await pageFor(t,'popup-stale-ai-card',120);let state;
 for(let i=0;i<12;i++){state=await tick(page);assert.equal(state.answer,undefined,'unresolved old clicks cannot supply a new body reference');await page.waitForTimeout(75);}
 assert.ok(state.cards.some(card=>card.content.includes('New rainfall answer')),'the current readable card remains available');
});

test('accepted popup sources remain frozen when the floating panel is later repurposed',async t=>{
 const page=await pageFor(t,'popup-ai-card');const first=await answer(page);
 await page.locator('.cosd-citation-tooltip').last().locator('a').evaluate(node=>{node.href='https://example.org/unrelated-later';node.textContent='Unrelated later panel';});
 const current=(await tick(page)).answer;
 assert.deepEqual(current.sources,first.sources);assert.equal(current.sources[0].url,'https://example.org/rain-source');
});

for(const portal of ['root','answer']){
 test('nested '+portal+' floating panels cannot enter the inline-reference path or answer text',async t=>{
  const page=await pageFor(t,'popup-stale-ai-card',120,portal);let state;
  for(let i=0;i<12;i++){state=await tick(page);assert.equal(state.answer,undefined);await page.waitForTimeout(75);}
  assert.ok(state.cards.some(card=>card.content==='New rainfall answer.'));
  assert.doesNotMatch(JSON.stringify(state),/Old unrelated tooltip|stale-answer-source|stale-source/);
 });
 test('nested '+portal+' panel reuse cannot replace already accepted sources',async t=>{
  const page=await pageFor(t,'popup-ai-card',30,portal);const first=await answer(page);
  assert.equal(first.content,'A rain gauge measures precipitation.');
  await page.locator('.cosd-citation-tooltip').last().locator('a').evaluate(node=>{node.href='https://example.org/unrelated-later';node.textContent='Unrelated later panel';});
  assert.deepEqual((await tick(page)).answer,first);
 });
}

test('the first observation after a citation window expires cannot adopt an unobserved late panel',async t=>{
 const page=await pageFor(t,'popup-ai-card');await tick(page);await page.waitForTimeout(350);
 const state=await tick(page);assert.equal(state.answer,undefined);
 assert.ok(state.cards.some(card=>card.content==='A rain gauge measures precipitation.'));
});
