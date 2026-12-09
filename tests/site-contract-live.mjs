// Optional real-model acceptance, only against an owned disposable stack.
// OAS_REAL_NAMESPACE supplies a read-only credential source; no live config is changed.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {fixture} from './fixture.mjs';
import {realSiteContext} from './real-site-support.mjs';
import {portalSource,portalScope,portalCases} from './site-contract-support.mjs';
import {localTimestamp} from '../web/src/date-time.ts';

const extraSource=String.raw`module.exports=async(ctx,input)=>{
 const p=ctx.page,keys=Object.keys(input);if(keys.length!==1)return {status:'error',error:{code:'INPUT_CONTRACT_CHANGED',message:'This module requires one declared search field.'}};const key=keys[0];let search=input[key];const attempted=[];
 for(let attempt=0;attempt<3;attempt++){
  const field='form[action="/weather/"] input[name=query]';
  const form=await p.inspect('form[action="/weather/"]');
  const action=form.html.match(/\baction=["']([^"']+)["']/i)?.[1],name=form.html.match(/<input\b[^>]*\bname=["']([^"']+)["']/i)?.[1];
  if(!action||!name||/\bmethod=["']post["']/i.test(form.html))return {status:'error',error:{code:'FORM_CHANGED',message:'The observed read-only GET form changed.'}};
  const target=new URL(action,form.url);target.searchParams.set(name,search);
  await p.fill(field,search);await p.goto(target.href);
  await p.waitUntil(async()=>new URL(await p.url()).searchParams.get('query')===search,{timeout_ms:15000,interval_ms:400});
  await p.waitFor('h1',{timeout_ms:10000});
  attempted.push(search);const choice=await p.resolveOption(key,'table a[href*="/weather/"]',{search_text:search,attempted_searches:attempted});
  if(choice.status==='ambiguous')return {status:'ambiguous',diagnostics:{resolution:choice}};
  if(choice.status==='selected'){
   const link=choice.candidate.links.find(l=>l.href);
   if(!link)return {status:'error',error:{code:'MISSING_OBSERVED_LINK',message:'The selected candidate has no observed link.'}};
   await p.goto(link.href);await p.waitFor('h1',{text:'Weather',timeout_ms:15000});
   await p.waitFor('body',{text:'°',timeout_ms:10000});
   return {status:'ready',diagnostics:{selected:choice.candidate.text,result_url:await p.url()}};
  }
  if(!choice.search_text||choice.search_text===search)return {status:'unsupported',diagnostics:{resolution:choice}};
  search=choice.search_text;
 }
 return {status:'unsupported'};
};`;

test('real models exercise noncatalog onboarding and public modules without platform site branches',{skip:process.env.OAS_TEST_REAL_CONTRACTS!=='1'},async()=>{
 const probe=await fixture(),real=await realSiteContext('Real parameter contracts'),{admin,root}=real;
 const directory='artifacts/real-contracts-'+process.env.OAS_RUN_ID;await mkdir(directory,{recursive:true});
 const report={model:real.model,source_fingerprint:process.env.OAS_SOURCE_FINGERPRINT,sites:[],held_out:[]};
 const save=()=>writeFile(directory+'/summary.json',JSON.stringify(report,null,2));
 async function trace(id,name){for(let attempt=0;attempt<40;attempt++){try{const status=await admin('requests/'+id);if(status.metadata.status==='running'||status.incomplete_reasons?.includes('diagnostics_pending')){await new Promise(r=>setTimeout(r,200));continue;}await writeFile(directory+'/'+name+'-trace.json',JSON.stringify(await admin('requests/'+id+'/export'),null,2));return;}catch{await new Promise(r=>setTimeout(r,200));}}}
 async function terminal(id,budget=125000){const end=Date.now()+budget;let latest;while(Date.now()<end){latest=await admin(root+'tasks/'+id);if(!['pending','running'].includes(latest.state))return latest;await new Promise(r=>setTimeout(r,400));}await writeFile(directory+'/timeout-'+id+'.json',JSON.stringify(latest,null,2));await admin(root+'tasks/'+id,undefined,'DELETE');throw Error('Absolute task deadline');}
 const category=await admin(root+'categories',{name:'Independent real query modules',description:'Current weather, transport and public financial source queries'});
 function body(page,extra={}){return {...Object.fromEntries(['name','url','country','fields','account_id','protected','allowed_origins','login_origins'].map(k=>[k,page[k]])),category_id:category.id,enabled:false,...extra};}
 async function install(definition,node){let page=await admin(root+'pages',body(definition));page=await admin(root+'pages/'+page.id+'/node',{source:node.source,description:node.description,requested_outputs:node.requested_outputs,scope:node.scope,acceptance_cases:node.acceptance_cases,sample_queries:node.sample_queries||[],samples:node.samples||[],expected_version:page.version},'PUT');return page;}
 async function run(page,key,cases,heldOut=[]){
  const record={site:key,builtin:page.node?.builtin===true,runs:[],verified:false};report.sites.push(record);
  const first=cases.find(c=>c.expected==='ready');
  for(const [index,c] of [...cases,first].entries()){
   const started=Date.now(),queued=await admin(root+'pages/'+page.id+'/node-test',{query:c.query,current_time:key==='new-portal'?'2026-12-08T12:00:00+08:00':localTimestamp(),expected_version:page.version});
   const task=await terminal(queued.id),actual=task.error?.code==='SITE_QUERY_UNSUPPORTED'?'unsupported':task.error?.code==='SITE_INPUT_AMBIGUOUS'?'ambiguous':task.result?.queries?.every(q=>q.node.status==='empty')?'empty':task.state==='complete'?'ready':'error';
   await trace(queued.id,key+'-'+index);
   const evidence={case_id:c.id,expected:c.expected,actual,elapsed_ms:Date.now()-started,task};record.runs.push(evidence);
   await writeFile(directory+'/'+key+'-'+index+'.json',JSON.stringify(evidence,null,2));await save();
   console.log(JSON.stringify({site:key,case_id:c.id,expected:c.expected,actual,error:task.error?.code,elapsed_ms:evidence.elapsed_ms}));
   if(actual!==c.expected){record.error=task.error;break;}
  }
  const current=await admin(root+'pages/'+page.id);record.verified=current.node.can_enable===true;
  if(record.verified)for(const [index,query] of heldOut.entries()){
   const queued=await admin(root+'pages/'+page.id+'/node-test',{query,current_time:localTimestamp(),expected_version:page.version}),task=await terminal(queued.id);
   const evidence={site:key,query,state:task.state,error:task.error,task};report.held_out.push(evidence);await writeFile(directory+'/'+key+'-held-out-'+index+'.json',JSON.stringify(evidence,null,2));
  }
  await save();return record;
 }
 try{
  const keys=process.env.OAS_REAL_CONTRACT_KEYS?.split(',');
  if(!keys||keys.includes('new-portal')){
   const queued=await admin(root+'analysis',{url:(process.env.OAS_TEST_FIXTURE_BASE||'http://host.docker.internal:18780')+'/site/parameter-portal/'+crypto.randomUUID()}),analysis=await terminal(queued.id,305000);await writeFile(directory+'/new-portal-analysis.json',JSON.stringify(analysis,null,2));
   await trace(queued.id,'new-portal-analysis');
   assert.equal(analysis.state,'complete',JSON.stringify(analysis.error));
   const definition=analysis.result.page,fields=definition.fields;
   const country=fields.find(f=>f.type==='enum'&&/country|国家/i.test(f.key+' '+f.label));
   const date=fields.find(f=>f.type==='date');
   const city=fields.find(f=>/city|城市/i.test(f.key+' '+f.label));
   const region=fields.find(f=>/region|province|地区|省/i.test(f.key+' '+f.label)&&f!==city);
   assert.ok(country&&date&&city&&region,'Author must resolve observed field identities; no first-field fallback');
   // Author review confirms these actual dependent widgets before freezing.
   region.contract={...region.contract,source:'cascade',complete:false,depends_on:[country.key]};
   city.contract={...city.contract,source:'cascade',complete:false,depends_on:[country.key,region.key]};
   const map={country:country.key,region:region.key,city:city.key,date:date.key};
   const source=portalSource.replace('const p=ctx.page;','const p=ctx.page;input={'+Object.entries(map).map(([key,value])=>JSON.stringify(key)+':input['+JSON.stringify(value)+']').join(',')+'};').replace("resolveOption('region'",'resolveOption('+JSON.stringify(region.key)).replace("searchOption('city'",'searchOption('+JSON.stringify(city.key));
   const page=await install(definition,{source,description:'Regional forecast query from independently analyzed field identities',requested_outputs:['Forecast value'],scope:{...portalScope,result_identity:Object.values(map)},acceptance_cases:portalCases});
   await run(page,'new-portal',portalCases);
  }
  if(!keys||keys.includes('new-weather')){
   const queued=await admin(root+'analysis',{url:'https://www.timeanddate.com/weather/'}),analysis=await terminal(queued.id,305000);await writeFile(directory+'/new-weather-analysis.json',JSON.stringify(analysis,null,2));
   await trace(queued.id,'new-weather-analysis');
   assert.equal(analysis.state,'complete',JSON.stringify(analysis.error));
   const definition=analysis.result.page,choices=definition.fields.filter(f=>/city|城市|地点|location/i.test(f.key+' '+f.label));
   assert.equal(choices.length,1,'The author must identify the weather search, not select an arbitrary navigation field');
   const field=choices[0];field.type='text';field.choices=[];field.required=true;field.contract={...field.contract,source:'dynamic',complete:false,options:[],depends_on:[],description:'The observed native search accepts city and state/province words. Use the city plus the explicitly supplied state/province in English as the search text; keep the country, dates and requested output fields in result constraints rather than adding them to this search text. Select only an actual matching city candidate, preserving all original geographical restrictions.'};definition.fields=[field];definition.country='';
   const cases=[{id:'gz',query:'查询中国广东广州当前的天气，保留网站显示的温度单位、观测站和本地观测时间。',expected:'ready',covers:['variation','selection']},{id:'boston',query:'What is the current weather in Boston, Massachusetts, United States? Include the displayed station, units and local observation time.',expected:'ready',covers:['paraphrase','selection']},{id:'history',query:'请查询广州1900年1月1日的历史实测天气。',expected:'unsupported',covers:['unsupported']}];
   const scope={operation:'Current weather for a selected geographical place',entities:'City with country and state/province',time_range:'Current displayed observations and forecasts only',coverage:'Current selected location page; preserve the displayed station, local observation time and units',limitations:['No historical observations','A reporting station does not prove uniform conditions in every district'],result_identity:[field.key]};
   const page=await install(definition,{source:extraSource,description:scope.coverage,requested_outputs:['Current weather with displayed units, station and local observation time'],scope,acceptance_cases:cases});
   await run(page,'new-weather',cases,['帮我看下广东省广州市现在的天气，注明页面实际单位和观测时间。']);
  }
  const catalog=(await admin('site-catalog')).pages;
  for(const original of catalog.filter(p=>p.node?.builtin&&(!keys||keys.includes(new URL(p.url).hostname)))){
   const saved=await admin('site-pages/'+original.id+'/node'),node=saved.node;
   const page=await install(original,node);await run(page,new URL(original.url).hostname.replace(/[^a-z0-9]/g,'-'),node.acceptance_cases);
  }
 }finally{await save();await probe.close();}
 assert.ok(report.sites.length);assert.deepEqual(report.sites.filter(s=>!s.verified).map(s=>s.site),[],'Real-site acceptance remains unverified; inspect the saved failures rather than treating fixture success as business acceptance');
 assert.deepEqual(report.held_out.filter(s=>s.state!=='complete').map(s=>s.site),[],'Held-out question failed');
});
