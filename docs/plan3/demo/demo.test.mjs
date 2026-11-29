import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { accountUses, entryUrl, loginIndex, observeControls, pageStatus, playgroundUrl, removePage, seedProject, targetFor, verifyBinding, writeAccount, writeCategory, writePage } from './model.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(resolve(here,'../../../web/package.json'))('playwright-core');
const demo = pathToFileURL(resolve(here,'../demo.html')).href;

test('visible evidence determines login actions and protected URLs keep their query and fragment', () => {
  assert.equal(loginIndex(['Help','Sign in']),1);
  assert.equal(loginIndex(['登录','立即登录']),-1);
  assert.deepEqual(observeControls(['手机号','发送验证码']),['sms']);
  assert.deepEqual(observeControls(['手机号']),[]);
  assert.deepEqual(observeControls(['QR code','Password','Organization SSO']),['qr','password','sso']);
  assert.equal(entryUrl('http://site.example',true),null);
  assert.equal(entryUrl('https://a:b@site.example',true),null);
  assert.equal(entryUrl('http://site.example/list?q=A#pane',false).href,'http://site.example/list?q=A#pane');
});
test('catalog edits, reuse, expiry, credential rotation and stale completion obey the binding', () => {
  const data = seedProject({ sealed:true });
  const originalPageCount = data.categories[0].pages.length;
  const original = data.categories[0].pages[0];
  const target = targetFor('research','tickets',original,data.accounts[0]);
  verifyBinding(data,target,1000);
  const until = data.sessions[target.key].until;
  assert.equal(pageStatus('research',data.categories[0],original,data,until-1),'valid');
  verifyBinding(data,target,2000,true);
  assert.equal(data.sessions[target.key].until,until);
  assert.equal(pageStatus('research',data.categories[0],original,data,until),'expired');
  assert.equal(pageStatus('purchasing',data.categories[0],original,data,2000),'missing');
  writeCategory(data,{id:'new',name:'Schedules',description:''});
  const extra = { ...original,id:'other',url:new URL('/queries?day=1#app',target.url).href };
  writePage(data,'new',extra);
  const other = data.categories.at(-1);
  assert.equal(pageStatus('research',other,other.pages[0],data,2000),'valid');
  assert.equal(accountUses(data,'team').length,3);
  assert.throws(() => writePage(data,'new',{...extra,id:'duplicate'}),/duplicateUrl/);
  writePage(data,'new',{...extra,account:'institution'});
  assert.equal(pageStatus('research',other,other.pages[0],data,2000),'missing');
  writeAccount(data,{id:'team',name:'New alias',username:'team@example.test',enabled:true},undefined);
  assert.equal(data.accounts[0].version,1);
  writeAccount(data,{id:'team',name:'New alias',username:'team@example.test',enabled:true},{ sealed:'replacement' });
  assert.equal(pageStatus('research',data.categories[0],original,data,2000),'expired');
  assert.throws(() => verifyBinding(data,target,2000),/changed/);
  removePage(data,'new','other');
  assert.equal(other.pages.length,0);
  assert.equal(data.categories[0].pages.length,originalPageCount);
});
test('playground is always an existing console route with no sample identity attached', () => {
  for (const [location,expected] of [
    ['file:///demo.html','http://localhost:8080/playground'],
    ['https://admin.example/docs/plan3/demo.html','https://admin.example/playground'],
    ['http://localhost:4400/demo.html?console=https%3A%2F%2Fadmin.example%2Fapp','https://admin.example/playground'],
    ['https://web.example/demo.html?console=javascript%3Aalert(1)','https://web.example/playground'],
  ]) assert.equal(playgroundUrl(new URL(location)),expected);
});

let browser;
before(async () => {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || [
    'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium',
  ].find(existsSync);
  browser = await chromium.launch({executablePath,headless:true});
});
after(async () => { await browser?.close(); });
async function openPage(t,viewport = {width:1440,height:900}) {
  const context = await browser.newContext({viewport,colorScheme:'light',offline:true});
  const page = await context.newPage();
  const errors = [];
  context.on('page',p => p.on('pageerror',err => errors.push(err.message)));
  page.on('pageerror',err => errors.push(err.message));
  context.on('request',r => { if (/^https?:/.test(r.url())) errors.push(r.url()); });
  t.after(async () => { await context.close(); assert.deepEqual(errors,[]); });
  page.setDefaultTimeout(6500);
  await page.goto(demo); await page.getByTestId('add-page').waitFor();
  return page;
}
const click = (p,id) => p.getByTestId(id).click();
const row = (p,name) => p.getByRole('row').filter({has:p.getByText(name,{exact:true})});
const button = (base,name) => base.getByRole('button',{name,exact:true});
const dialog = p => p.getByRole('dialog');
async function save(p) { await click(p,'save'); await dialog(p).waitFor({state:'hidden'}); }
async function enter(p,id) { await click(p,'login-' + id); await click(p,'agent-entry'); }
async function menu(p,name,option) {
  const item = row(p,name);
  await item.locator('summary').click(); await button(item,option).click();
}
async function addAccount(p,name,username,password) {
  await click(p,'nav-accounts'); await click(p,'new-account');
  await dialog(p).getByLabel('账号别名').fill(name);
  await dialog(p).getByLabel('用户名、邮箱或手机号').fill(username);
  await dialog(p).getByLabel('密码',{exact:true}).fill(password);
  await save(p);
}
test('create category, add own webpage, configure account, use its saved password, return to the originating row', async t => {
  const p = await openPage(t);
  await click(p,'new-category');
  await dialog(p).getByLabel('分类名称').fill('供应商库存');
  await dialog(p).getByLabel('适用问题').fill('按供应商查询库存');
  assert.equal(await p.getByTestId('add-field').count(),0);
  await save(p);
  await p.getByText('这个分类还没有网页',{exact:true}).waitFor();
  await click(p,'add-page');
  await dialog(p).getByLabel('网页名称').fill('华东目录');
  await dialog(p).getByLabel('查询或正文入口 URL').fill('https://partner.example/search?q=stocks#catalog');
  await click(p,'add-field'); await dialog(p).getByLabel('字段名',{exact:true}).fill('品名');
  await click(p,'add-field');
  const region = dialog(p).getByTestId('schema-row').nth(1);
  await region.getByLabel('字段名',{exact:true}).fill('地区'); await region.getByLabel('必填').uncheck();
  await save(p);
  await row(p,'华东目录').getByText('待绑定账号',{exact:true}).waitFor();
  const secret = 'offline-only-example-42';
  await addAccount(p,'采购组','purchasing@example.test',secret);
  await row(p,'采购组').getByText('已配置',{exact:true}).waitFor();
  assert.ok(!(await p.locator('body').innerText()).includes(secret));
  await click(p,'nav-categories');
  await button(row(p,'华东目录'),'绑定账号').click();
  await dialog(p).getByLabel('绑定账号').selectOption({label:'采购组'}); await save(p);
  await button(row(p,'华东目录'),'登录').click();
  await p.getByRole('heading',{name:'网页登录',exact:true}).waitFor();
  await p.getByText('管理员接管',{exact:true}).waitFor();
  await click(p,'agent-entry'); await click(p,'site-entry');
  await p.locator('[data-method="password"]').click(); await click(p,'fill-password');
  assert.equal(await p.getByLabel('已绑定用户名').inputValue(),'purchasing@example.test');
  const field = p.getByLabel('演示密码',{exact:true});
  assert.equal(await field.getAttribute('type'),'password');
  assert.equal(await field.inputValue(),secret);
  await click(p,'password-submit'); await click(p,'verify-save');
  await p.getByRole('heading',{name:'站点分类',exact:true}).waitFor();
  await p.locator('.category-head h2').getByText('供应商库存',{exact:true}).waitFor();
  await row(p,'华东目录').getByText('已登录',{exact:true}).waitFor();
  await p.reload(); await click(p,'nav-accounts');
  await button(row(p,'采购组'),'编辑').click();
  assert.equal(await dialog(p).getByLabel('密码',{exact:true}).inputValue(),'');
  assert.equal(await dialog(p).getByLabel('用户名、邮箱或手机号').inputValue(),'purchasing@example.test');
  await dialog(p).getByLabel('密码',{exact:true}).fill('replacement-demo-123'); await save(p);
  await button(row(p,'采购组'),'供应商库存 › 华东目录').click();
  await row(p,'华东目录').getByText('已过期',{exact:true}).waitFor();
  await button(row(p,'华东目录'),'重新登录').click(); await click(p,'agent-entry'); await click(p,'site-entry');
  await p.locator('[data-method="password"]').click(); await click(p,'fill-password');
  assert.equal(await p.getByLabel('演示密码',{exact:true}).inputValue(),'replacement-demo-123');
  await click(p,'back-category');
  await row(p,'华东目录').getByText('已过期',{exact:true}).waitFor();
  assert.equal(await p.getByTestId('playground').getAttribute('href'),'http://localhost:8080/playground');
  assert.equal(await p.getByRole('navigation').getByRole('button').count(),2);
  assert.equal(await p.getByRole('heading',{name:/查询验证|会话与待办/}).count(),0);
});

test('SMS-only webpage, wrong code and identity, cancellation, expiry and renewal', async t => {
  const p = await openPage(t);
  await row(p,'公开时刻表').getByText('无需登录',{exact:true}).waitFor();
  await enter(p,'rail');
  assert.deepEqual(await p.locator('[data-observe]').allTextContents(),['短信登录']);
  await click(p,'use-detected'); await click(p,'send-code');
  await p.getByTestId('sms-code').fill('999999'); await click(p,'sms-submit'); await p.getByRole('alert').waitFor();
  await p.getByTestId('sms-code').fill('246810'); await click(p,'sms-submit');
  await p.getByLabel('站点返回的身份（演示）').selectOption('other'); await click(p,'verify-save');
  await p.getByRole('heading',{name:'账号不匹配'}).waitFor();
  await click(p,'back-category'); await row(p,'铁路信息台').getByText('未登录',{exact:true}).waitFor();
  await row(p,'铁路信息台').getByText('返回账号不匹配').waitFor();
  async function sms() {
    await enter(p,'rail'); await click(p,'use-detected'); await click(p,'send-code');
    await p.getByTestId('sms-code').fill('246810'); await click(p,'sms-submit'); await click(p,'verify-save');
    await row(p,'铁路信息台').getByText('已登录',{exact:true}).waitFor();
  }
  await sms(); await menu(p,'铁路信息台','模拟登录过期');
  await row(p,'铁路信息台').getByText('已过期',{exact:true}).waitFor(); await sms();
});

test('QR, project isolation, shared same-site login, new-tab verification and automatic expiry', async t => {
  const p = await openPage(t);
  await p.clock.install();
  await click(p,'category-standards'); await enter(p,'library');
  await p.locator('[data-method="qr"]').click(); await p.clock.fastForward(61000);
  assert.equal(await p.getByTestId('qr-confirm').isDisabled(),true);
  await button(p,'刷新二维码').click(); await click(p,'qr-confirm'); await click(p,'verify-save');
  await row(p,'标准资料馆').getByText('已登录',{exact:true}).waitFor();
  await click(p,'category-tickets'); await click(p,'add-page');
  await dialog(p).getByLabel('网页名称').fill('同站另一入口'); await dialog(p).getByLabel('查询或正文入口 URL').fill('https://standards.example/rail');
  await dialog(p).getByLabel('绑定账号').selectOption('team'); await save(p);
  await row(p,'同站另一入口').getByText('已登录',{exact:true}).waitFor();
  await button(row(p,'同站另一入口'),'核验').click(); await p.getByRole('heading',{name:'已复用登录会话'}).waitFor(); await click(p,'verify-save');
  await p.getByTestId('project').selectOption('purchasing'); await click(p,'category-standards');
  await row(p,'标准资料馆').getByText('未登录',{exact:true}).waitFor();
  await p.getByTestId('project').selectOption('research'); await click(p,'category-standards');
  await row(p,'标准资料馆').getByText('已登录',{exact:true}).waitFor();
  await p.clock.fastForward(30 * 60 * 1000 + 1000);
  await row(p,'标准资料馆').getByText('已过期',{exact:true}).waitFor();
});

test('SSO returns through the provider; passwordless accounts can sign in', async t => {
  const p = await openPage(t);
  await click(p,'category-standards'); await enter(p,'institute');
  await click(p,'use-detected'); await click(p,'goto-sso');
  assert.match(await p.locator('.chrome').innerText(),/identity\.example/);
  await click(p,'back-category');
  await row(p,'机构服务台').getByText('未登录',{exact:true}).waitFor();
  await enter(p,'institute'); await click(p,'use-detected'); await click(p,'goto-sso'); await click(p,'sso-confirm');
  assert.match(await p.locator('.chrome').innerText(),/institute\.example/);
  await click(p,'verify-save'); await row(p,'机构服务台').getByText('已登录',{exact:true}).waitFor();
  await row(p,'标准资料馆').getByText('未登录',{exact:true}).waitFor();
});

test('password is encrypted at rest, can be retained or cleared and changes interrupt outdated sign-in', async t => {
  const p = await openPage(t);
  await click(p,'nav-accounts');
  await button(row(p,'研究组账号'),'编辑').click();
  const sample = 'only-a-browser-test-password';
  await dialog(p).getByLabel('密码',{exact:true}).fill(sample); await save(p);
  await button(row(p,'研究组账号'),'编辑').click();
  await dialog(p).getByLabel('账号别名').fill('标准组账号'); await save(p);
  await p.reload(); await click(p,'category-standards'); await enter(p,'library');
  await p.locator('[data-method="password"]').click(); await click(p,'fill-password');
  assert.equal(await p.getByLabel('演示密码',{exact:true}).inputValue(),sample);
  const protectedStorage = await p.evaluate(async phrase => {
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('openagentsearch-plan3-catalog-v2');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    async function read(key) {
      return new Promise((resolve,reject) => {
        const r = db.transaction('catalog').objectStore('catalog').get(key);
        r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
      });
    }
    try {
      const [key,state] = await Promise.all([read('key'),read('state')]);
      const account = state.projects.research.accounts.find(item => item.id === 'team');
      return !key.extractable && account.secret.iv.length === 12 && account.secret.bytes instanceof ArrayBuffer &&
        !new TextDecoder().decode(account.secret.bytes).includes(phrase) && !JSON.stringify(localStorage).includes(phrase);
    } finally { db.close(); }
  },sample);
  assert.equal(protectedStorage,true);
  const second = await p.context().newPage();
  await second.goto(demo); await click(second,'nav-accounts');
  await button(row(second,'标准组账号'),'编辑').click();
  await dialog(second).getByLabel('清除现有密码').check(); await save(second);
  await p.bringToFront();
  await p.getByRole('alert').getByText('绑定已更改，请返回分类查看当前配置。').waitFor();
  await click(p,'back-category'); await enter(p,'library'); await p.locator('[data-method="password"]').click();
  assert.equal(await p.getByTestId('fill-password').isDisabled(),true);
  await p.locator('[data-method="qr"]').click(); await click(p,'qr-confirm'); await click(p,'verify-save');
  await row(p,'标准资料馆').getByText('已登录',{exact:true}).waitFor();
  await button(row(second,'标准组账号'),'编辑').click();
  await dialog(second).getByLabel('启用账号').uncheck(); await save(second);
  await row(p,'标准资料馆').getByText('已过期',{exact:true}).waitFor();
  await row(p,'标准资料馆').getByText('绑定账号已停用',{exact:true}).waitFor();
});

test('add to a category, edit, reject a duplicate and remove a webpage in a narrow dark console', async t => {
  const p = await openPage(t,{width:390,height:844});
  assert.equal(await p.getByRole('heading',{name:'待归类网页'}).count(),0);
  await click(p,'category-standards'); await click(p,'add-page');
  await dialog(p).getByLabel('网页名称').fill('学术资料档案馆');
  await dialog(p).getByLabel('查询或正文入口 URL').fill('https://archive.example/search'); await save(p);
  await row(p,'学术资料档案馆').waitFor();
  await click(p,'add-page'); await dialog(p).getByLabel('网页名称').fill('重复页面');
  await dialog(p).getByLabel('查询或正文入口 URL').fill('https://archive.example/search'); await click(p,'save');
  await dialog(p).getByRole('alert').getByText('这个入口已在当前分类中。').waitFor();
  await button(dialog(p),'取消').click();
  await menu(p,'学术资料档案馆','编辑网页'); await dialog(p).getByLabel('访问方式').selectOption('public'); await save(p);
  await row(p,'学术资料档案馆').getByText('无需登录',{exact:true}).waitFor();
  await menu(p,'学术资料档案馆','从分类移除'); await save(p);
  assert.equal(await row(p,'学术资料档案馆').count(),0);
  await p.getByRole('button',{name:'Switch to English'}).click(); await p.getByRole('button',{name:'Use dark theme'}).click();
  await p.getByRole('heading',{name:'Site categories',exact:true}).waitFor();
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
  await click(p,'nav-accounts'); await click(p,'new-account'); await dialog(p).getByLabel('Account name').waitFor();
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
});
