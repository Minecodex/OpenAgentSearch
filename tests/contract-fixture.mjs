// A new portal, deliberately absent from the bundled site catalog. Its DOM and
// inputs are used by both deterministic regression and real-model acceptance.
export function contractPage(url){
 if(!url.pathname.startsWith('/site/parameter-portal/'))return null;
 return `<!doctype html><meta charset="utf-8"><title>Regional forecast search</title><main><h1>Regional forecast search</h1>
 <form role="search" id="query"><label>Country<select name="country" id="country"><option value="r01">中国</option><option value="r02">United States</option></select></label>
 <label>Region<button type="button" role="combobox" aria-haspopup="listbox" aria-controls="regions" id="region">Choose region</button></label><div id="regions" role="listbox" hidden></div>
 <label>City<input name="city" id="city" role="combobox" aria-controls="cities" autocomplete="off"></label><ul id="cities" role="listbox"></ul>
 <label>Date<input name="date" id="date" type="date" min="2026-12-08" max="2026-12-10"></label><button type="submit">Search forecast</button></form>
 <section id="results" aria-live="polite"></section></main>
 <script>
 const regions={r01:['广东','江苏'],r02:['Massachusetts','Georgia']},places={'广东':['广州','深圳','Empty','同名城','同名城'],'江苏':['南京'],'Massachusetts':['Boston'],'Georgia':['Athens']};
 const country=document.querySelector('#country'),region=document.querySelector('#region'),cities=document.querySelector('#cities'),city=document.querySelector('#city'),popup=document.querySelector('#regions');
 region.onclick=()=>{popup.hidden=false;popup.replaceChildren();for(const name of regions[country.value]){const b=document.createElement('button');b.type='button';b.role='option';b.textContent=name;b.onclick=()=>{region.textContent=name;region.dataset.selected=name;popup.hidden=true;city.value='';cities.replaceChildren();};popup.append(b);}};
 city.oninput=()=>{cities.replaceChildren();const names=[...(places[region.dataset.selected]||[])];if(document.querySelector('#date').value==='2026-12-09'&&region.dataset.selected==='广东')names.push('广州');for(const name of names){if(!name.includes(city.value))continue;const li=document.createElement('li');li.role='option';li.textContent=name+' - '+region.dataset.selected+' / '+country.selectedOptions[0].text;li.onclick=()=>{city.value=name;city.dataset.selected=name;cities.replaceChildren();};cities.append(li);}};
 document.querySelector('#query').onsubmit=e=>{e.preventDefault();const result=document.querySelector('#results');result.replaceChildren();const h=document.createElement('h2');h.textContent='Query conditions: '+city.dataset.selected+' | '+document.querySelector('#date').value;const p=document.createElement('p');const empty=city.dataset.selected==='深圳'||city.dataset.selected==='Empty';result.dataset.state=empty?'empty':'ready';p.textContent=(empty?'No results':'Forecast value: 12 degrees')+'; '+country.selectedOptions[0].text+' / '+region.dataset.selected;result.append(h,p);};
 </script>`;
}
export function contractModel(name,data){
 if(name==='oas_site_analyze'&&data.url?.includes('/site/parameter-portal/')){
  const byName=name=>data.page.controls.find(c=>c.name===name||c.locator?.selector==='#'+name);
  const definitions=[['country','Country','enum',[],null],['region','Region','text',['country'],null],['city','City','text',['country','region'],null],['date','Date','date',[],['2026-12-08','2026-12-10']]];
  return {title:'Regional forecast search',category:{name:'Weather',description:'Regional city forecasts'},country:'',auth_needed:false,result_fields:['Forecast value'],fields:definitions.map(([key,label,type,parents,dates])=>({key,label,type,required:true,choices:[],ref:byName(key)?.ref,contract:{description:'Select the actual '+label,semantic_type:key,source:parents.length?'cascade':'free_text',depends_on:parents,minimum:null,maximum:null,min_date:dates?.[0]||null,max_date:dates?.[1]||null,min_day_offset:null,max_day_offset:null}}))};
 }
 if(name==='oas_query_page'&&data.page?.url?.includes('/site/parameter-portal/')){
  if(/1900|unsupported history/i.test(data.query))return {unavailable:'Historical dates are outside the declared bounds'};
  const us=/Boston/i.test(data.query),country=data.page.fields.find(f=>f.key==='country').contract.options.find(o=>o.label===(us?'United States':'中国')).value,inputs={country,region:us?'Massachusetts':'广东',city:us?'Boston':/深圳/.test(data.query)?'深圳':/Empty/.test(data.query)?'Empty':/同名城/.test(data.query)?'同名城':'广州市',date:data.query.match(/\d{4}-\d{2}-\d{2}/)?.[0]||'2026-12-08'};
  return {inputs,constraints:Object.entries({...inputs,country:us?'US':'CN'}).map(([key,value])=>({key,value})),requested_outputs:['Forecast value']};
 }
 if(name==='oas_site_resolve_option'){
  // This is the deterministic provider, not a production alias table.
  const expected=String(data.requested).replace(/市$/,'');
  const matches=data.candidates.filter(c=>c.text.split(/\s+-\s+/)[0]===expected);
  return {status:matches.length===1?'selected':matches.length?'ambiguous':'not_found',selector:matches.length===1?matches[0].selector:null,reason:'Fixture matches the requested identity and displayed parent',search_text:!matches.length&&expected!==data.search_text?expected:null};
 }
 if(name==='oas_site_answer'&&data.documents?.some(d=>d.url.includes('/site/parameter-portal/'))){
  const country=data.fields.find(f=>f.key==='country').contract.options.find(o=>o.value===data.parameters.country)?.label;
  const text=data.documents.map(d=>d.markdown).join('\n'),source=data.documents.map(d=>d.id),empty=text.includes('No results'),supported=(text.includes('12 degrees')||empty)&&text.includes(data.parameters.city.replace(/市$/,''))&&text.includes(data.parameters.date)&&text.includes(data.parameters.region)&&Boolean(country&&text.includes(country));
  return {supported,answer:supported?empty?'No results':'Forecast value: 12 degrees':'Not supported',citations:source,conditions:supported?Object.entries(data.constraints).map(([field,value])=>({field,value,source_ids:source})):[],outputs:supported?data.requested_outputs.map(name=>({name,source_ids:source})):[],missing:supported?[]:['Result identity mismatch'],empty,scope:'Current regional result only'};
 }
 return null;
}
