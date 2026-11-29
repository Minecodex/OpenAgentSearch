import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {before,after,test} from 'node:test';
import {addAnalyzedPage,seedProject,writePage,writeCategory,revision} from './model.mjs';
import {schemas} from './fields.mjs';
import {executePlans,parseAddress,planCategory} from './planning.mjs';
import {countryCodes} from './countries.mjs';

test('categories never own fields; analyzed additions commit atomically and leave existing metadata alone',()=>{
  const data=seedProject(null),category=data.categories[0];
  assert.ok(!Object.hasOwn(category,'fields'));
  writeCategory(data,{id:'tmp',name:'New',description:'Description',fields:schemas.weather},0);
  assert.ok(!Object.hasOwn(data.categories.at(-1),'fields'));
  const before=structuredClone(data);
  assert.throws(()=>addAnalyzedPage(data,{id:'p',name:'A',url:'bad'},{
    create:true,categoryId:'must-rollback',name:'Uncommitted',description:''}),/url/);
  assert.deepEqual(data,before);
  const proposal={id:'new-page',name:'Train number availability',url:'https://tickets.example/train',fields:schemas.trainTickets,
    country:'CN',protected:false,account:''};
  addAnalyzedPage(data,proposal,{id:category.id,revision:revision(category)});
  assert.equal(category.fields,undefined);
  const updated=data.categories.find(c=>c.id===category.id);
  assert.deepEqual(updated.name,before.categories[0].name);
  assert.deepEqual(updated.pages.at(-1).fields.map(f=>f.key),['train','date']);
  assert.throws(()=>addAnalyzedPage(data,{...proposal,id:'duplicate'},{id:updated.id,revision:revision(updated)}),/duplicateUrl/);
  assert.throws(()=>writePage(data,updated.id,{...proposal,country:'ZZ'}),/country/);
  assert.equal(countryCodes.length,249);
});

test('all suitable country entries receive their own inputs; defaults are used only after specific entries fail',()=>{
  const data=seedProject(null),c=data.categories.find(c=>c.id==='weather');
  c.pages.push({...c.pages[0],id:'other',name:'Other weather',url:'https://weather.example/extended',fields:schemas.weather.slice(0,2)});
  c.pages.push({...structuredClone(c.pages[0]),id:'default',country:'',url:'https://worldweather.example/daily'});
  let plan=planCategory(c,'北京明天最高气温','英国伦敦');
  assert.equal(plan.tasks.length,2);
  assert.deepEqual(plan.tasks.map(t=>t.page.id),['weather','other']);
  assert.ok(!Object.hasOwn(plan.tasks[1].parameters[0],'metric'));
  plan=planCategory(c,'东京明天最高气温','浙江省杭州市西湖区');
  assert.deepEqual(plan.tasks.map(t=>t.page.id),['default']);
  assert.equal(plan.tasks[0].parameters[0].city,'东京');
  assert.ok(planCategory(c,'北京明天风速','中国').defaultFlow);
  c.pages[0].fields.push({key:'extra',label:'Approval code',type:'text',required:true,choices:[]});
  c.pages[1].fields.push({key:'extra',label:'Station code',type:'text',required:true,choices:[]});
  plan=planCategory(c,'北京明天最高气温','');
  assert.equal(plan.tasks[0].page.id,'default');
  c.pages=c.pages.filter(p=>p.country);
  assert.equal(planCategory(c,'东京明天最高气温','').defaultFlow,true);
  assert.equal(parseAddress('浙江省杭州市西湖区').country,'CN');
  assert.equal(parseAddress('西湖区').city,'');
});

test('multiple dates and countries retain all plans; one site can query by train without origin or destination',async()=>{
  const data=seedProject(null),c=data.categories.find(c=>c.id==='weather');
  c.pages.push({...c.pages[0],id:'second',url:'https://weather.example/extended'});
  assert.equal(planCategory(c,'北京今天和明天最高气温','').tasks.length,4);
  c.pages.push({...c.pages[0],id:'jp',country:'JP'});
  assert.equal(planCategory(c,'北京和东京明天最高气温','').tasks.length,3);
  const tickets=data.categories[0];
  tickets.pages.push({id:'train',name:'Train number availability',url:'https://tickets.example/train',country:'CN',fields:schemas.trainTickets,protected:false});
  const plan=planCategory(tickets,'明天 G701 有二等座吗？','中国');
  assert.deepEqual(plan.tasks.map(t=>t.page.id),['train']);
  assert.deepEqual(plan.tasks[0].parameters[0],{train:'G701',date:'2026-11-29'});
  assert.equal(planCategory(tickets,'明天 G701 有硬座吗？','中国').defaultFlow,true);
  let active=0,peak=0,done=0;
  const results=await executePlans(Array.from({length:7},(_,id)=>({id})),async task=>{
    active++;peak=Math.max(active,peak);
    await new Promise(resolve=>setTimeout(resolve,2));
    active--;done++;
    if(task.id===1)throw Error('one source failed');
    return task.id;
  },{concurrency:2});
  assert.equal(done,7);assert.equal(peak,2);assert.equal(results.filter(r=>r.status==='fulfilled').length,6);
});

const here=dirname(fileURLToPath(import.meta.url));
const {chromium}=createRequire(resolve(here,'../../../web/package.json'))('playwright-core');
const file=pathToFileURL(resolve(here,'../demo.html')).href;
let browser;
before(async()=>{browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(existsSync)});});
after(async()=>{await browser?.close();});
async function open(t,viewport={width:1440,height:940}) {
  const ctx=await browser.newContext({viewport,colorScheme:'light',offline:true}),p=await ctx.newPage();
  const issues=[];p.on('pageerror',e=>issues.push(e.message));ctx.on('request',r=>{if(/^https?:/.test(r.url()))issues.push(r.url());});
  t.after(async()=>{await ctx.close();assert.deepEqual(issues,[]);});
  p.setDefaultTimeout(6500);await p.goto(file);await p.getByTestId('analyze-page').waitFor();return p;
}
const click=(p,id)=>p.getByTestId(id).click();
const dialog=p=>p.getByRole('dialog');
async function analyze(p,url) {
  await click(p,'analyze-page');await p.getByTestId('analysis-example').selectOption(url);
  await click(p,'save');await p.getByRole('heading',{name:'审阅分析结果',exact:true}).waitFor();
}
async function addTo(p,id) {
  await click(p,'save');await p.getByTestId('destination-category').selectOption(id);await click(p,'save');await dialog(p).waitFor({state:'hidden'});
}

test('review and cancel, add to existing category, detect duplicate, and atomically create a new category',async t=>{
  const p=await open(t);
  await analyze(p,'https://tickets.example/train');
  assert.equal(await p.getByTestId('schema-row').count(),2);
  await dialog(p).getByRole('button',{name:'取消',exact:true}).click();
  assert.equal(await p.getByText('按车次和日期查询余票',{exact:true}).count(),0);
  await analyze(p,'https://tickets.example/train');await addTo(p,'tickets');
  const row=p.getByRole('row').filter({hasText:'按车次和日期查询余票'});
  await row.waitFor();
  assert.match(await row.innerText(),/车次号/);
  await row.getByRole('button',{name:'试查',exact:true}).click();await click(p,'trial-auto');await p.locator('.verification').waitFor();
  assert.match(await p.locator('.verification').innerText(),/可采用 1/);
  await click(p,'back-category');
  await analyze(p,'https://tickets.example/train');await click(p,'save');await p.getByTestId('destination-category').selectOption('tickets');await click(p,'save');
  await dialog(p).getByRole('alert').getByText('这个入口已在当前分类中。').waitFor();await dialog(p).getByRole('button',{name:'取消',exact:true}).click();
  await analyze(p,'https://weather.example/extended');
  await dialog(p).getByLabel('建议分类').fill('出行天气');
  await dialog(p).getByLabel('适用问题').fill('旅行前的天气查询');
  await click(p,'save');await p.getByTestId('destination-category').selectOption('new');await click(p,'save');
  await dialog(p).waitFor({state:'hidden'});await p.locator('.category-head h2').getByText('出行天气',{exact:true}).waitFor();
  await click(p,'edit-category');
  assert.equal(await p.getByTestId('schema-row').count(),0);
  assert.equal(await dialog(p).getByLabel('适用问题').inputValue(),'旅行前的天气查询');
});

test('unknown HTML yields editable page-owned fields; country persists independently from category',async t=>{
  const p=await open(t,{width:390,height:844});
  await click(p,'analyze-page');await p.getByTestId('analysis-example').selectOption('custom');
  await dialog(p).getByLabel('网页地址',{exact:true}).fill('https://custom.example/weather');
  await dialog(p).getByLabel('页面 HTML（离线分析用）').fill('<h1>My weather lookup</h1><form><label for="place">Place</label><input id="place" required><label for="day">Date</label><input id="day" type="date" required><button>Search</button></form><table><th>City</th><th>Date</th></table>');
  await click(p,'save');assert.equal(await p.getByTestId('schema-row').count(),2);
  await p.getByTestId('page-country').selectOption('JP');
  await addTo(p,'weather');
  let row=p.getByRole('row').filter({hasText:'My weather lookup'});
  await row.waitFor();assert.equal(await row.getByRole('combobox').inputValue(),'JP');
  await row.getByRole('combobox').selectOption('');
  await p.reload();await p.getByTestId('category-weather').click();
  row=p.getByRole('row').filter({hasText:'My weather lookup'});
  await row.waitFor();assert.equal(await row.getByRole('combobox').inputValue(),'');
  await p.getByRole('button',{name:'Switch to English'}).click();await p.getByRole('button',{name:'Use dark theme'}).click();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await click(p,'analyze-page');await click(p,'save');await dialog(p).getByRole('heading',{name:'Review analysis'}).waitFor();
});

test('all applicable pages execute independent forms for every date and honor default country fallback',async t=>{
  const p=await open(t);
  await analyze(p,'https://weather.example/extended');await addTo(p,'weather');
  await click(p,'trial-weather');await p.getByTestId('trial-question').fill('北京今天和明天最高气温');
  await click(p,'candidate-plan');
  assert.equal(await p.locator('.candidate-panel tbody tr').count(),4);
  await click(p,'candidate-run');
  await p.locator('.candidate-panel').getByRole('status').filter({hasText:'已完成 4 / 4'}).waitFor();
  assert.equal(await p.locator('.probe').count(),4);
  const receipts=await p.locator('.probe [data-query-output]').evaluateAll(nodes=>nodes.map(n=>n.dataset.request));
  assert.equal(new Set(receipts).size,4);
  await click(p,'back-category');await analyze(p,'https://worldweather.example/daily');await addTo(p,'weather');
  await click(p,'trial-weather');await p.getByTestId('trial-question').fill('东京明天最高气温');
  await click(p,'candidate-plan');assert.equal(await p.locator('.candidate-panel tbody tr').count(),1);
  assert.match(await p.locator('.candidate-panel tbody').innerText(),/全球城市天气预报/);
  await click(p,'candidate-run');await p.locator('.candidate-panel').getByRole('status').filter({hasText:'已完成 1 / 1'}).waitFor();
  assert.match(await p.locator('.probe').innerText(),/东京/);
});
