import { labelConcept } from './trial-language.mjs';
import { normal } from './fields.mjs';
import { knownSite } from './trial-sites.mjs';

const categoryDefinitions = {
  tickets:{name:['火车余票','Train tickets'],description:['查询车次、区间和各席别的余票。','Find trains, routes and seat availability.']},
  weather:{name:['天气预报','Weather'],description:['按地点和日期查询天气指标。','Look up weather variables by place and date.']},
  stations:{name:['车站查询','Station lookup'],description:['根据站名或代码查找车站和所在地。','Find a station and its location by name or code.']},
  standards:{name:['标准检索','Standards'],description:['按关键词或编号检索标准和正文。','Find standards and articles by keyword or number.']},
  general:{name:['站内查询','Site search'],description:['在这个入口提交条件并查询站内资料。','Submit conditions to search this site.']},
};
const escape = text=>String(text).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export const analysisExamples = [
  ['https://weather.example/forecast','城市和日期天气预报','City and date forecast','CN'],
  ['https://weather.example/extended','按日期查询城市天气指标','Daily weather variables','CN'],
  ['https://worldweather.example/daily','全球城市天气预报','Worldwide city forecast',''],
  ['https://tickets.example/train','按车次和日期查询余票','Availability by train and date','CN'],
  ['https://tickets.example/offers','按城市和日期查询班次余票','Departures and seats by city','CN'],
  ['https://rail.example/stations','按站名或代码查找车站','Station name or code lookup','CN'],
];
export function snapshotFor(url) {
  const site=knownSite(url);
  if (!site) return null;
  const entry=analysisExamples.find(item=>item[0]===url);
  const title=entry?.[1] || '站点查询';
  const fields=site.controls.map((c,index)=> {
    const attrs='id="field-'+index+'" name="'+escape(c.name)+'"'+(c.required?' required':'');
    const body=c.type==='select'?'<select '+attrs+'>'+c.options.map(o=>'<option value="'+escape(o.value)+'">'+escape(o.label[0])+'</option>').join('')+'</select>':
      '<input '+attrs+' type="'+(c.type==='autocomplete'?'text':c.type)+'">';
    return '<label for="field-'+index+'">'+escape(c.label[0])+'</label>'+body;
  }).join('');
  return '<h1>'+title+'</h1><form>'+fields+'<button type="submit">'+escape(site.action[0])+'</button></form><table><thead><tr>'+
    site.columns.map(c=>'<th>'+escape(c.label[0])+'</th>').join('')+'</tr></thead></table>';
}
export function inspectDocument(document,url) {
  const form=[...document.querySelectorAll('form')].find(f=>f.querySelector('input,select,textarea'));
  const controls=form?[...form.querySelectorAll('input:not([type=hidden]):not([type=submit]),select,textarea')]:[];
  const evidence=[],fields=[];
  const title=document.querySelector('h1,title')?.textContent.trim() || new URL(url).hostname;
  for(const [index,el] of controls.entries()) {
    if (['password','email','tel'].includes(el.type) || /password|密码|手机号|用户名/i.test(el.name)) continue;
    const label=el.getAttribute('aria-label') || el.labels?.[0]?.textContent.trim() || el.getAttribute('placeholder') || el.name;
    if (!label) continue;
    const key=labelConcept(label) || 'field-'+index;
    if (fields.some(f=>f.key===key)) continue;
    const options=el.tagName==='SELECT'?[...el.options].filter(o=>o.value && !o.disabled).map(o=>o.textContent.trim()):[];
    const type=options.length?'enum':el.type==='date'?'date':el.type==='number'?'number':'text';
    fields.push({key,label,type,required:el.required,choices:options});
    evidence.push(label+' · '+type+' · '+(el.required?'required':'optional'));
  }
  const resultFields=[...document.querySelectorAll('th')].map(el=>el.textContent.trim()).filter(Boolean);
  const words=[title,...resultFields,...fields.map(f=>f.label)].join(' ');
  const kind=/余票|席别|车次|班次|available seats|train|departure/i.test(words)?'tickets':
    /预报|天气|forecast|weather/i.test(words)?'weather':/站名|车站|station/i.test(words)?'stations':
    /标准|standard/i.test(words)?'standards':'general';
  const country=analysisExamples.find(entry=>entry[0]===url)?.[3] || '';
  return {name:title,url,fields,resultFields,country,protected:false,account:'',
    category:categoryDefinitions[kind],kind,evidence,resultStatus:resultFields.length?'headings':'unknown'};
}
export function recommendCategory(categories,proposal) {
  const matches=categories.filter(category=>{
    const words=[category.name,category.description].flat().filter(Boolean).join(' ');
    return words.includes(proposal.category.name[0]) || words.toLowerCase().includes(proposal.category.name[1].toLowerCase()) ||
      category.id===proposal.kind;
  });
  return matches[0]?.id || '';
}
