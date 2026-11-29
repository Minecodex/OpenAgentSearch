// Optional public, read-only checks. Run explicitly; offline regression tests never visit these sites.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here=dirname(fileURLToPath(import.meta.url));
const {chromium}=createRequire(resolve(here,'../../../web/package.json'))('playwright-core');
const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ||
  ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(existsSync)});

async function weatherForm(p) {
  await p.goto('https://www.timeanddate.com/weather/',{waitUntil:'domcontentloaded'});
  const field=p.getByPlaceholder('Search for city, state or country');
  await field.fill('Beijing');
  await Promise.all([
    p.waitForURL(url=>url.searchParams.get('query')==='Beijing',{waitUntil:'commit'}),
    field.locator('xpath=ancestor::form').locator('button').click(),
  ]);
  await p.getByText(/Results for "Beijing"/).first().waitFor();
  const exact=p.locator('a[href="/weather/china/beijing"]').filter({visible:true}).first();
  await Promise.all([p.waitForURL(url=>url.pathname==='/weather/china/beijing',{waitUntil:'commit'}),exact.click()]);
  await p.locator('h1').filter({hasText:/Beijing/i}).first().waitFor();
  await p.locator('#qlook').waitFor();
  assert.match(await p.locator('#qlook').innerText(),/\d+\s*°/);
  return {input:'Beijing',result:new URL(p.url()).pathname,heading:await p.locator('h1').first().innerText()};
}

async function weatherApi(p) {
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const query=new URLSearchParams({latitude:'39.90',longitude:'116.40',timezone:'Asia/Shanghai',daily:'temperature_2m_max',start_date:date,end_date:date});
  const response=await p.goto('https://api.open-meteo.com/v1/forecast?'+query,{waitUntil:'commit'});
  assert.equal(response.status(),200);
  const body=await response.json();
  assert.equal(body.timezone,'Asia/Shanghai');
  assert.ok(Math.abs(body.latitude-39.9)<0.25 && Math.abs(body.longitude-116.4)<0.25);
  assert.deepEqual(body.daily.time,[date]);
  assert.equal(body.daily_units.temperature_2m_max,'°C');
  assert.ok(Number.isFinite(body.daily.temperature_2m_max[0]));
  return {date,area:'Beijing',variable:'temperature_2m_max',timezone:body.timezone};
}

async function stationForm(p) {
  await p.goto('https://www.nationalrail.co.uk/stations/',{waitUntil:'domcontentloaded'});
  const field=p.getByPlaceholder('Station name or code');
  await field.fill('Waterloo (Merseyside)');
  const option=p.getByRole('option').filter({hasText:/Waterloo \(Merseyside\).*WLO/i});
  await option.first().waitFor(); assert.equal(await option.count(),1);
  await option.click();
  if (new URL(p.url()).pathname==='/stations/') await p.locator('#button-sf').click();
  await p.waitForURL(url=>url.pathname==='/stations/waterloo-merseyside/',{waitUntil:'commit'});
  await p.locator('h1').filter({hasText:/Waterloo \(Merseyside\)/i}).first().waitFor();
  return {selected:'Waterloo (Merseyside) (WLO)',result:new URL(p.url()).pathname};
}

async function ticketForm(p) {
  // The station chooser is wired after the initial HTML is displayed.
  await p.goto('https://kyfw.12306.cn/otn/leftTicket/init',{waitUntil:'load'});
  async function station(input,pinyin,name,hidden,code) {
    const box=p.locator(input).filter({visible:true}).first();
    await box.click(); await box.pressSequentially(pinyin,{delay:60});
    const choice=p.getByText(name,{exact:true}).filter({visible:true});
    await choice.first().waitFor(); assert.equal(await choice.count(),1); await choice.click();
    assert.equal(await box.inputValue(),name);
    assert.equal(await p.locator(hidden).first().inputValue(),code);
  }
  await station('#fromStationText','shanghai','上海虹桥','input#fromStation','AOH');
  await station('#toStationText','hangzhou','杭州东','input#toStation','HGH');
  const date=await p.locator('input#train_date:visible').first().inputValue();
  const before=await p.locator('#queryLeftTable tr[id^=ticket_]').count();
  assert.equal(before,0);
  const [response]=await Promise.all([
    p.waitForResponse(r=>{
      const u=new URL(r.url());
      return u.hostname==='kyfw.12306.cn' && u.pathname.includes('/leftTicket/query') &&
        u.searchParams.get('leftTicketDTO.train_date')===date && u.searchParams.get('leftTicketDTO.from_station')==='AOH' &&
        u.searchParams.get('leftTicketDTO.to_station')==='HGH';
    }),
    p.getByText('查询',{exact:true}).filter({visible:true}).first().click(),
  ]);
  assert.equal(response.status(),200);
  const rows=p.locator('#queryLeftTable tr[id^=ticket_]').filter({hasText:'上海虹桥'}).filter({hasText:'杭州东'});
  await rows.first().waitFor();
  const train=await rows.first().locator('a.number').first().innerText();
  assert.match(train,/^[A-Z]?\d+$/i);
  const seat=(await rows.first().locator('td[id^="ZE_"]').innerText()).trim();
  assert.ok(seat,'Expected a visible second-class seat value');
  return {date,origin:'上海虹桥 / AOH',destination:'杭州东 / HGH',firstTrain:train,secondClassCell:seat,matchedRows:await rows.count()};
}

try {
  const checks={weatherForm,weatherApi,stationForm,ticketForm};
  const selected=process.argv.slice(2);
  const names=selected.length?selected:Object.keys(checks);
  for(const name of names) assert.ok(Object.hasOwn(checks,name),'Unknown public check: '+name);
  const results=await Promise.allSettled(names.map(async name=>{
    const page=await browser.newPage();page.setDefaultTimeout(16000);page.setDefaultNavigationTimeout(22000);
    try { return await checks[name](page); } finally { await page.close(); }
  }));
  for (let i=0;i<results.length;i++) {
    const result=results[i];
    if (result.status==='fulfilled') console.log(names[i],JSON.stringify(result.value));
    else { process.exitCode=1;console.error(names[i],String(result.reason?.message || result.reason).split('\n')[0]); }
  }
} finally { await browser.close(); }
