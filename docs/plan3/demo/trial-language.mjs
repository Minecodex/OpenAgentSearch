import { displayField, labelNames, normal } from './fields.mjs';

export const referenceDay = '2026-11-28';
const aliases = {
  city:['地点','城市','预报城市','所在城市','Place','City','Forecast city','City filter'],
  date:['日期','乘车日','乘车日期','出发日期','预报日','预报日期','Date','Travel date','Forecast date','Departure date'],
  metric:['天气指标','指标','预报项目','Weather metric','Metric','Forecast variable'],
  origin:['出发站','起点车站','发车站','Origin','Origin station','Departure station'],
  destination:['到达站','终点车站','抵达站','Destination','Destination station','Arrival station'],
  originCity:['出发城市','出发地城市','Origin city','Departing city'],
  destinationCity:['到达城市','目的地城市','Destination city','Arrival city'],
  seat:['席别','席位类型','车厢等级','Seat class','Class','Seating class'],
  station:['站名或代码','站名或拼音','车站名称','Station name or code','Station lookup','Station name','车站','Station'],
  keyword:['关键词','检索词','Keyword','Search term'], code:['标准编号','标准代号','Standard number','Standard code'],
  availability:['余量','余票','Availability','Seats available'],
  train:['车次','车次号','Train','Train number'],
  latitude:['纬度','Latitude'],longitude:['经度','Longitude'],
};
export const terms = {
  '北京':['北京','Beijing'], '上海':['上海','Shanghai'], '杭州':['杭州','Hangzhou'], '广州':['广州','Guangzhou'],
  '伦敦':['伦敦','London'], '上海虹桥':['上海虹桥','Shanghai Hongqiao','AOH'], '杭州东':['杭州东','Hangzhou East','HGH'],
  '东京':['东京','Tokyo'], '纽约':['纽约','New York'],
  '上海南':['上海南','Shanghai South','SNH'], '杭州西':['杭州西','Hangzhou West','HVU'],
  '伦敦滑铁卢':['伦敦滑铁卢','London Waterloo','WAT'], '伦敦滑铁卢东':['伦敦滑铁卢东','London Waterloo East','WAE'],
  '二等座':['二等座','Second class'], '一等座':['一等座','First class'],
  '商务座':['商务座','Business class'], '最高气温':['最高气温','Maximum temperature','最高温','high temperature'],
  '降水概率':['降水概率','Rain probability','降雨概率','chance of rain'],
};
export const stationCities = { '上海虹桥':'上海','上海南':'上海','杭州东':'杭州','杭州西':'杭州','伦敦滑铁卢':'伦敦','伦敦滑铁卢东':'伦敦' };
const cities = ['北京','上海','杭州','广州','伦敦','东京','纽约'];
const escape = text => text.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');
const aliasesFor = key => [key,...(aliases[key] || [])];
const known = Object.keys(aliases);
export function labelConcept(text) {
  return known.find(key => aliasesFor(key).some(name => normal(name) === normal(text)));
}
export function fieldConcept(field) {
  return known.includes(field.key) ? field.key : labelNames(field.label).map(labelConcept).find(Boolean) || field.key;
}
export function canonical(value) {
  const raw = String(value ?? '').trim();
  const station = raw.endsWith('站') ? raw.slice(0,-1) : '';
  return Object.keys(terms).find(key => terms[key].some(term => normal(term) === normal(raw))) ||
    (Object.hasOwn(stationCities,station) ? station : raw);
}
export function shown(value,t) {
  return terms[value] ? t(terms[value][0],terms[value][1]) : value;
}
function mentions(text, keys) {
  const tokens = keys.flatMap(key => (terms[key] || [key]).map(word => [word,key])).sort((a,b) => b[0].length-a[0].length);
  if (!tokens.length) return [];
  const pattern = tokens.map(([word]) => /^[a-z0-9]/i.test(word) ? '\\b' + escape(word) + '\\b' : escape(word)).join('|');
  return Array.from(text.matchAll(new RegExp(pattern,'gi')), m => tokens.find(([word]) => normal(word) === normal(m[0]))[1]);
}
function assigned(text,names) {
  for (const name of names) {
    const match = text.match(new RegExp('(?:^|[\\s,，;；])' + escape(name) + '\\s*[=:：＝]\\s*([^;；,，\\n]+)','i'));
    if (match) return match[1].trim().replace(/[。？?]$/,'').trim();
  }
  return '';
}
const uncertain = Symbol('ambiguous date');
function dateFrom(text) {
  const dates = new Set();
  for (const m of text.matchAll(/(?:(\d{4})[-/年]\s*)?(\d{1,2})(?:[-/]|月)\s*(\d{1,2})(?:日|号)?/g)) {
    const iso = [m[1] || referenceDay.slice(0,4),m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-');
    const date = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(+date) || !date.toISOString().startsWith(iso)) return null;
    dates.add(iso);
  }
  if (/明天|明日|\btomorrow\b/i.test(text)) dates.add('2026-11-29');
  if (/今天|今日|\btoday\b/i.test(text)) dates.add(referenceDay);
  return dates.size>1 ? uncertain : [...dates][0] || '';
}
export function parseQuestion(fields, question) {
  const text = question.normalize('NFKC').trim();
  const stations = mentions(text,Object.keys(stationCities));
  const route = /(?:到|至|→|\bto\b)/i.test(text);
  const values = {}, problems = [];
  for (const f of fields) {
    const concept = fieldConcept(f);
    const names = [...labelNames(f.label), ...aliasesFor(concept)];
    let value = assigned(text,names);
    if (f.type === 'date') value = dateFrom(value || text);
    else if (!value && (f.type === 'enum' || concept === 'city')) {
      const matches = [...new Set(mentions(text,f.type==='enum' ? f.choices : cities))];
      if (matches.length>1) { problems.push({field:f,reason:'unclear'}); continue; }
      if (!matches.length && ((concept==='seat' && /硬座|软卧|硬卧|无座|standing ticket/i.test(text)) ||
          (concept==='metric' && /风速|湿度|最低气温|humidity|wind speed/i.test(text)))) { problems.push({field:f,reason:'invalid'}); continue; }
      value = matches[0] || '';
    }
    else if (!value && concept === 'station') {
      const places = [...new Set(stations.length ? stations : /车站|站点|stations?/i.test(text) ? mentions(text,cities) : [])];
      value = places.length>1 ? uncertain : places[0] || '';
    }
    else if (!value && concept === 'origin' && route) value = stations[0] || '';
    else if (!value && concept === 'destination' && route && stations.length >= 2) value = stations[1];
    else if (!value && ['originCity','destinationCity'].includes(concept) && route) {
      const index=concept==='originCity'?0:1;
      value=stationCities[stations[index]] || mentions(text,cities)[index] || '';
    }
    else if (!value && concept==='train') value=text.match(/\b[GDCKZT]\d{1,5}\b/i)?.[0]?.toUpperCase() || '';
    else if (!value && concept === 'code') value = text.match(/\b[A-Z]+-\d+\b/i)?.[0] || '';
    if (value === uncertain) { problems.push({field:f,reason:'unclear'}); continue; }
    if (value === null) { problems.push({field:f,reason:'invalid'}); continue; }
    if (!value) { if (f.required) problems.push({field:f,reason:'missing'}); continue; }
    if (f.type === 'number') {
      if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value))) { problems.push({field:f,reason:'invalid'}); continue; }
      value = String(Number(value));
    } else if (f.type === 'enum') {
      const choice = f.choices.find(choice => normal(canonical(choice)) === normal(canonical(value)));
      if (!choice) { problems.push({field:f,reason:'invalid'}); continue; }
      value = choice;
    }
    values[f.key] = canonical(value);
  }
  return {values,problems};
}
export function exampleQuestion(category,t,page) {
  const samples = {
    weather:['北京明天的最高气温是多少？','What is the maximum temperature in Beijing tomorrow?'],
    tickets:['2026-11-29 上海虹桥到杭州东，哪些车还有二等座？','On 2026-11-29, which trains from Shanghai Hongqiao to Hangzhou East have second class seats?'],
    stations:['查上海虹桥站，城市=上海','Look up Shanghai Hongqiao station; City=Shanghai'],
    standards:['关键词=检索；标准编号=OAS-17','Keyword=search; Standard number=OAS-17'],
  };
  if (page?.fields.some(f=>fieldConcept(f)==='train')) return t('明天 G701 有二等座吗？','Does G701 have second class seats tomorrow?');
  if (samples[category.id]) return t(...samples[category.id]);
  return (page?.fields || []).map(f => {
    const v = f.type === 'date' ? '2026-11-29' : f.type === 'number' ? '2' : f.type === 'enum' ? f.choices[0] : t('样例','Sample');
    return displayField(f,t) + '=' + v;
  }).join('; ');
}
