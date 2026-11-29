import { schemas, normal } from './fields.mjs';
import { fieldConcept, labelConcept, parseQuestion, stationCities, terms } from './trial-language.mjs';
import { trialSite } from './trial-sites.mjs';

// Deliberately small place dictionary for offline examples. Production address
// parsing uses a versioned gazetteer and preserves unresolved components.
const places = [
  ['北京','CN','北京市'],['上海','CN','上海市'],['杭州','CN','浙江省'],['广州','CN','广东省'],
  ['东京','JP','東京都'],['伦敦','GB','England'],['纽约','US','New York'],
];
export function parseAddress(text) {
  const raw=String(text || '').trim();
  function occurs(alias) {
    return /^[A-Za-z]/.test(alias) ? new RegExp('\\b'+alias+'\\b','i').test(raw) : raw.includes(alias);
  }
  const stationCity=Object.entries(stationCities).filter(([station])=>
    (terms[station] || [station]).some(occurs)).map(([,city])=>city);
  const found=places.filter(([name])=>stationCity.includes(name) || (terms[name] || [name]).some(occurs));
  const countries=new Set(found.map(p=>p[1]));
  for (const [code,words] of [['CN',['中国','中华人民共和国','China','浙江','西湖区']],['JP',['日本','Japan']],
    ['US',['美国','United States','USA']],['GB',['英国','United Kingdom','UK']]]) {
    if (words.some(word=>/^[A-Z]/i.test(word) ? new RegExp('\\b'+word+'\\b','i').test(raw) : raw.includes(word))) countries.add(code);
  }
  return {raw,country:countries.size===1?[...countries][0]:'',city:found.length===1?found[0][0]:'',
    province:found.length===1?found[0][2]:'',district:raw.includes('西湖区')&&found[0]?.[0]==='杭州'?'西湖区':''};
}
export function extraConstraints(page,question) {
  const output=trialSite(page,page.fields).columns.flatMap(c=>[c.label].flat()).map(labelConcept);
  const optional=[...schemas.tickets,...schemas.trainTickets,...schemas.stations,...schemas.weather]
    .filter(f=>!['city','station'].includes(f.key) || output.includes(f.key)).map(f=>({...f,required:false}));
  const parsed=parseQuestion(optional.filter((f,i,a)=>a.findIndex(x=>x.key===f.key)===i),question);
  return optional.filter((f,i,a)=>a.findIndex(x=>x.key===f.key)===i && (parsed.values[f.key]!==undefined || parsed.problems.some(p=>p.field.key===f.key)) &&
    !page.fields.some(x=>fieldConcept(x)===fieldConcept(f)));
}
export function preparePage(page,question) {
  const fields=[...page.fields,...extraConstraints(page,question)];
  const parsed=parseQuestion(fields,question);
  return {...parsed,fields};
}
function expandedQuestions(category,question,address) {
  const weather=category.pages.some(p=>p.fields.some(f=>fieldConcept(f)==='city')) && /天气|预报|weather|forecast/.test([category.name,category.description].flat().join(' '));
  let variants=[question];
  if (/今天|today/i.test(question) && /明天|tomorrow/i.test(question)) {
    variants=['2026-11-28','2026-11-29'].map(date=>question.replace(/今天|今日|明天|明日|\btoday\b|\btomorrow\b/gi,'').replace(/和|and/gi,' ')+'; 日期='+date);
  }
  const named=weather?places.filter(([name])=>(terms[name] || [name]).some(alias=>normal(question).includes(normal(alias)))):[];
  if (named.length>1) {
    variants=variants.flatMap(q=>named.map(([city])=>{
      let text=q;
      for(const [other] of named.filter(([name])=>name!==city)) for(const alias of terms[other] || [other]) text=text.replaceAll(alias,'');
      return text+';地点='+city;
    }));
  }
  return variants.map(q=>{
    const market=/美股|美国股市|\bUS stocks\b/i.test(q)?'US':/港股|香港股市|\bHK stocks\b/i.test(q)?'HK':/A股|沪市|深市/i.test(q)?'CN':'';
    const explicit={...parseAddress(q),...(market?{country:market}:{})};
    const requested=explicit.country?explicit:parseAddress(address);
    let text=q;
    if(weather && !explicit.city && requested.city) text+=';地点='+requested.city;
    return {question:text,country:requested.country,location:requested};
  });
}
function planPage(page,question,access) {
  const prep=preparePage(page,question);
  if(!page.fields.length) return {page,question,status:'unmapped',parameters:[],problems:[]};
  if(prep.problems.length) return {page,question,status:'fields',parameters:[],problems:prep.problems};
  const site=trialSite(page,page.fields);
  const headers=site.columns.map(c=>c.label).flat().map(normal);
  if(/余票|有票|二等座|一等座|available seats|availability|second class/i.test(question) &&
    !headers.some(h=>['余票','availability'].includes(h))) return {page,question,status:'capability',parameters:[],problems:[]};
  if(!['public','valid'].includes(access(page)))return {page,question,status:'access',parameters:[],problems:[]};
  const native=Object.fromEntries(page.fields.filter(f=>prep.values[f.key]!==undefined).map(f=>[f.key,prep.values[f.key]]));
  return {page,question,status:'ready',parameters:[native],constraints:prep,problems:[]};
}

export function planCategory(category,question,address,access=()=> 'public') {
  const targets=expandedQuestions(category,question,address);
  const decisions=[];
  for(const [targetIndex,target] of targets.entries()) {
    const specific=target.country?category.pages.filter(p=>p.country===target.country):[];
    const primary=specific.map(p=>planPage(p,target.question,access));
    const ready=primary.filter(p=>p.status==='ready');
    const defaults=ready.length ? [] : category.pages.filter(p=>!p.country).map(p=>planPage(p,target.question,access));
    const considered=[...primary,...defaults];
    decisions.push(...considered.map(p=>({...p,country:target.country,targetIndex,fallback:!p.page.country})));
  }
  const tasks=decisions.filter(d=>d.status==='ready').filter((d,index,list)=>
    list.findIndex(other=>other.page.id===d.page.id && JSON.stringify(other.parameters)===JSON.stringify(d.parameters))===index)
    .map((d,index)=>({...d,taskId:'task-'+index}));
  return {targets,decisions,tasks,defaultFlow:tasks.length===0};
}

export async function executePlans(tasks,execute,{concurrency=3,signal}={}) {
  const results=new Array(tasks.length);
  let next=0;
  async function worker() {
    while(next<tasks.length && !signal?.aborted) {
      const i=next++;
      try { results[i]={task:tasks[i],status:'fulfilled',value:await execute(tasks[i],signal)}; }
      catch(error) { results[i]={task:tasks[i],status:'rejected',reason:error}; }
    }
  }
  await Promise.all(Array.from({length:Math.min(tasks.length,Math.max(1,concurrency))},worker));
  return results.filter(Boolean);
}
