// Offline target websites. They receive only their own native form payload.
// Field recognition and result verification live in the executor, not in these fixtures.
import { stationCities, canonical } from './trial-language.mjs';
const choice = (value,zh,en) => ({value,label:[zh,en]});
const cities = [choice('BJ','北京','Beijing'),choice('SH','上海','Shanghai'),choice('HZ','杭州','Hangzhou'),choice('LDN','伦敦','London'),choice('TYO','东京','Tokyo'),choice('NYC','纽约','New York')];
const stations = [choice('AOH','上海虹桥','Shanghai Hongqiao'),choice('HGH','杭州东','Hangzhou East'),choice('SNH','上海南','Shanghai South'),choice('HVU','杭州西','Hangzhou West')];
const seats = [choice('ZE','二等座','Second class'),choice('ZY','一等座','First class'),choice('SW','商务座','Business class')];
const metrics = [choice('high','最高气温','Maximum temperature'),choice('rain','降水概率','Rain probability')];
const input = (name,label,type='text',options=[],required=false) => ({name,label,type,options,required});
const column = (key,zh,en) => ({key,label:[zh,en]});
const railColumns = [
  column('train','车次','Train'),column('origin','出发站','Origin station'),column('destination','到达站','Destination station'),
  column('date','乘车日','Travel date'),column('seat','席别','Seat class'),column('availability','余票','Availability'),
];
const railRows = [
  ['G701','上海虹桥','杭州东','二等座','8'],['G701','上海虹桥','杭州东','一等座','2'],
  ['D705','上海虹桥','杭州东','二等座','3'],['G703','上海南','杭州东','二等座','6'],
  ['G707','上海虹桥','杭州西','二等座','5'],
].map(([train,origin,destination,seat,availability]) => ({train,origin,destination,seat,availability,date:'2026-11-29'}));
const stationRows = [
  {station:'上海虹桥',code:'AOH',city:'上海'},{station:'上海南',code:'SNH',city:'上海'},
  {station:'杭州东',code:'HGH',city:'杭州'},{station:'伦敦滑铁卢',code:'WAT',city:'伦敦'},{station:'伦敦滑铁卢东',code:'WAE',city:'伦敦'},
];
const weatherRows = [
  ['北京','2026-11-29','最高气温','8 °C'],['北京','2026-11-29','降水概率','20%'],
  ['上海','2026-11-29','最高气温','16 °C'],['杭州','2026-11-29','最高气温','17 °C'],
  ['北京','2026-11-28','最高气温','7 °C'],
  ['东京','2026-11-29','最高气温','15 °C'],['伦敦','2026-11-29','最高气温','9 °C'],['纽约','2026-11-29','最高气温','6 °C'],
].map(([city,date,metric,observation]) => ({city,date,metric,observation}));
const railInputs = [
  input('dep',['起点车站','Departure station'],'autocomplete',stations,true), input('arr',['终点车站','Arrival station'],'autocomplete',stations,true),
  input('ride',['出发日期','Departure date'],'date',[],true),input('cabin',['席位类型','Seating class'],'select',seats),
];
const profiles = {
  weather:{
    action:['查询预报','Find forecast'], controls:[input('location',['预报城市','Forecast city'],'select',cities,true),input('when',['预报日期','Forecast date'],'date',[],true),input('variable',['预报项目','Forecast variable'],'select',metrics)],
    columns:[column('city','城市','City'),column('date','日期','Date'),column('metric','指标','Metric'),column('observation','样例预报','Sample forecast')],
    search:p => weatherRows.filter(r => r.city===p.location && r.date===p.when && (!p.variable || r.metric===p.variable)),
  },
  stations:{
    action:['查找车站','Find station'],controls:[input('term',['站名或拼音','Station name or code'],'text',[],true),input('area',['所在城市','City filter'],'select',cities)],
    columns:[column('station','车站','Station'),column('code','车站代码','Station code'),column('city','所在城市','City')],
    search:p => stationRows.filter(r => (Object.hasOwn(stationCities,canonical(p.term)) ? r.station===canonical(p.term) :
      r.station.includes(canonical(p.term)) || r.code===p.term.toUpperCase()) && (!p.area || r.city===p.area)),
  },
  rail:{
    action:['查询余票','Find available seats'],controls:railInputs,columns:railColumns,
    search:p => railRows.filter(r => r.origin===p.dep && r.destination===p.arr && r.date===p.ride && (!p.cabin || r.seat===p.cabin)),
  },
  byTrain:{
    action:['查询车次余票','Find train availability'],controls:[input('train',['车次号','Train number'],'text',[],true),input('ride',['乘车日','Travel date'],'date',[],true)],
    columns:railColumns,search:p=>railRows.filter(r=>r.train===p.train && r.date===p.ride),
  },
  offers:{
    action:['查看班次','Show departures'],controls:[input('from',['出发城市','Departing city'],'select',cities,true),input('to',['到达城市','Arrival city'],'select',cities,true),input('day',['日期','Date'],'date',[],true)],
    columns:railColumns,search:p => railRows.filter(r => stationCities[r.origin]===p.from && stationCities[r.destination]===p.to && r.date===p.day),
  },
  schedule:{
    action:['查询时刻','Find timetable'],controls:railInputs.slice(0,3),columns:railColumns.slice(0,4),
    search:p => railRows.filter(r => r.origin===p.dep && r.destination===p.arr && r.date===p.ride),
  },
};
const entries = {
  'https://weather.example/forecast':'weather','https://rail.example/stations':'stations',
  'https://rail.example/timetable':'rail','https://rail.example/schedules':'schedule','https://tickets.example/offers':'offers',
  'https://tickets.example/train':'byTrain','https://worldweather.example/daily':'weather','https://weather.example/extended':'weather',
};
export function knownSite(url) {
  const parsed=new URL(url);
  const id=entries[parsed.origin+parsed.pathname];
  return id ? {...profiles[id],id} : null;
}
export function trialSite(page,fields) {
  const known=knownSite(page.url);
  if (known) return known;
  const controls = fields.map((f,index) => input('field' + index,f.label,
    f.type === 'enum' ? 'select' : f.type,(f.choices || []).map(value => choice(value,value,value)),f.required));
  return {
    id:'generic',action:['搜索','Search'], controls,
    columns:[...controls.map(c => ({key:c.name,label:c.label})),column('note','样例条目','Sample record')],
    search:p => [{...p,note:'DEMO'}],
  };
}
export function initialResult() {
  return {request:'initial',response:'initial',version:0,echo:{},rows:[],empty:false,complete:false};
}
export function receiptId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)),n => n.toString(16).padStart(8,'0')).join('-');
}
export function serveTrial(site, raw, request, previous, scenario) {
  if (scenario === 'stale') return previous;
  const echo = {...raw};
  if (scenario === 'mismatch') {
    const key = Object.keys(echo).find(k => site.controls.some(c => c.name===k && c.type==='date')) || Object.keys(echo)[0];
    if (key) echo[key] = echo[key] === '2026-11-28' ? '2026-11-27' : '2026-11-28';
  }
  const decoded = {};
  for (const control of site.controls) {
    const value = echo[control.type==='autocomplete' ? control.name+'_code' : control.name] || '';
    decoded[control.name] = control.options.find(option => option.value===value)?.label[0] || value;
  }
  const rows = scenario === 'empty' ? [] : site.search(decoded);
  return {request,response:receiptId(),version:previous.version+1,echo,rows,empty:!rows.length,complete:true};
}
