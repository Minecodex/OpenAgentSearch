// Real DOM/forms, XHR and HttpOnly cookies. Model replies are deterministic only
// in this isolated acceptance fixture; the production agent observes Firefox.
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {parseModelPrompt} from './prompt-fixture.mjs';
import {toolReply} from './model-tools-fixture.mjs';
import {contractPage,contractModel} from './contract-fixture.mjs';
const escape=value=>String(value).replace(/[&<>\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[c]));
const json=(res,value)=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const expired=new Set();
const platformModelFailures=new Set();
export const siteReplayAssetRequests=[];
export const siteFlowVariants=new Map();
export const siteAuthEvents=[];
export const siteFlowModes=new Map();
export const siteFlowEmptyTexts=new Map();
export const siteFlowOutputLabels=new Map();
export const expireSiteAccount=name=>expired.add(name);
function model(input){
 const taskName=input.tools?.[0]?.function?.name;
 let contractInput;try{contractInput=JSON.parse(input.messages.find(m=>m.role==='user').content);}catch{}
 if(contractInput){const result=contractModel(taskName,contractInput);if(result)return result;}
 if(input.tool_choice?.function?.name==='oas_query_page'){
  const data=JSON.parse(input.messages.find(m=>m.role==='user').content);
  if(data.query_module){
   if(data.query==='Show historical weather observations from 1900')return {unavailable:'Historical observations are outside this fixture capability'};
   const operation={id:'host-bound',mode:'query',validation:'platform_collection',inputs:data.page.fields.map(f=>f.key),required_inputs:data.required_inputs,checks:[],outputs:data.available_outputs};
   const result=model({messages:[{role:'system',content:'受限网页检索组件：逐项判断全部给定网页'},{role:'user',content:JSON.stringify({query:data.query,pages:[{...data.page,id:'current',capabilities:[operation]}],_correction:data.correction})}]}).pages[0];
   if(!result.applicable)return {unavailable:result.reason};
   return result.queries.map(q=>({inputs:q.parameters,constraints:Object.entries(q.constraints).map(([key,value])=>({key,value})),requested_outputs:q.requested_outputs}));
  }
  const capabilities=data.operations.map(op=>({...op,id:String(op.use)}));
  const fixturePage={...data.page,id:'current',capabilities};
  const planned=model({messages:[{role:'system',content:'受限网页检索组件：逐项判断全部给定网页'},
    {role:'user',content:JSON.stringify({query:data.query,pages:[fixturePage],_correction:data.correction})}]});
  const result=planned.pages[0];
  if(!result.applicable)return {unavailable:result.reason};
  return result.queries.map(q=>{
   if(typeof q!=='object')return q;
   const op=capabilities.find(c=>c.id===q.capability_id)||capabilities[0];
   return {use:op.use,inputs:q.parameters,checks:Object.fromEntries(op.checks.map(k=>[k,q.constraints[k]??null]))};
  });
 }
 const system=input.messages?.[0]?.content||'';
 if(system.includes('选择绑定账号登录的单一步骤')){
  const view=JSON.parse(input.messages.find(m=>m.role==='user').content),controls=view.controls||[];
  const find=kind=>controls.find(c=>c.kind===kind),act=c=>({action:c.kind,ref:c.ref});
  if(['qr','captcha'].includes(view.challenge))return {action:'handoff'};
  const agreement=find('agreement');if(agreement&&!agreement.checked)return view.agreement_ready?act(agreement):{action:'handoff'};
  if(view.submitted)return {action:controls.some(c=>['username','password','code','submit'].includes(c.kind))?'wait':'finish_check'};
  const entry=find('open_sign_in');if(entry)return act(entry);
  const username=find('username');if(username&&!username.filled&&view.has_username!==false)return act(username);
  const password=find('password');if(password&&!password.filled&&view.has_password!==false)return act(password);
  const code=find('code');if(code&&!code.filled){const send=find('send_sms');return send&&!view.sms_sent?act(send):{action:'handoff'};}
  const submit=find('submit');if(submit)return act(submit);
  const mode=controls.find(c=>c.kind==='choose_mode'&&c.method===(view.has_password===false?'qr':'password'));if(mode)return act(mode);
  return {action:view.submitted?'finish_check':'wait'};
 }
 if(!system.includes('受限网页检索组件')){
  const data=parseModelPrompt(input.messages);
  if(data.kind==='score'&&data.query.includes('directed-irrelevant'))return {scores:data.candidates.map(c=>({candidate_id:c.candidate_id,relevant:false,score:0}))};
  return null;
 }
 let data;try{data=JSON.parse(input.messages.find(m=>m.role==='user').content);}catch{return {error:'bad input'};}
 if(taskName==='oas_site_collect'){
  if(data.query.includes('scope check')&&!data.capability_scope?.includes('Fixture city query'))return {error:'The operation scope was lost before collection'};
  const regions=data.observation.regions||[],whole=regions.find(r=>r.text.includes('Query conditions:')&&(r.text.includes('Forecast value:')||r.text.includes('No results')));
  return whole?{region_refs:[whole.ref],max_records:null,reason:'Read the complete fixture result, including conditions and value.'}:{error:'No actual query result region'};
 }
 if(taskName==='oas_site_answer'){
  const text=data.documents.map(d=>d.markdown).join('\n'),source=data.documents.map(d=>d.id),expected=[data.parameters.city,data.parameters.date].filter(Boolean);
  const link=text.match(/\[Forecast details\]\(([^)]+)\)/)?.[1],needsLink=data.query.includes('show the Forecast details link');
  const actual=text.match(/Query conditions:\s*([^|\n]+)\s*\|\s*(\d{4}-\d{2}-\d{2})/);
  const supported=expected.every(v=>text.includes(v))&&(!data.parameters.city||actual?.[1]?.trim()===data.parameters.city)&&(!data.parameters.date||actual?.[2]===data.parameters.date)&&(text.includes('Forecast value:')||text.includes('No results'))&&!/unsupported detail/i.test(data.query)&&(!needsLink||Boolean(link))&&(!data.query.includes('scope check')||data.capability_scope?.includes('Fixture city query'));
  const value=text.includes('No results')?'No results':text.match(/Forecast value:\s*([^\n]+)/)?.[1]||'';
  return {supported,answer:supported?data.parameters.city+' | '+data.parameters.date+': '+value+(needsLink?' [Forecast details]('+link+')':''):'The requested result is not supported by the captured material.',citations:source,
    conditions:supported?Object.entries(data.constraints).map(([field,value])=>({field,value,source_ids:source})):[],
    outputs:supported?data.requested_outputs.map(name=>({name,source_ids:source})):[],missing:supported?[]:['The captured result does not cover the requested conditions or detail.'],empty:text.includes('No results'),scope:'Complete fixture result and its query conditions'};
 }
 if(system.includes('category_ids=[]')){
  const categories=data.categories.filter(c=>/weather|天气/i.test(c.name));
  if(/Boston|广州/.test(data.query)){const us=/Boston/.test(data.query);return {category_ids:categories.map(c=>c.id),targets:[{location_kind:'place',location:us?'Boston':'广州',country:us?'US':'CN',country_explicit:true,question:data.query,constraints:{country:us?'US':'CN',city:us?'Boston':'广州'}}]};}
  return {category_ids:/weather|天气/i.test(data.query)?categories.map(c=>c.id):[],targets:[{location_kind:'place',location:/Tokyo/i.test(data.query)?'Tokyo':'Beijing',country:/Tokyo/i.test(data.query)?'JP':'CN',country_explicit:false,question:data.query.includes('workflow-original')?'Resolved target: '+data.query:data.query,constraints:{}}]};
 }
 if(system.includes('逐项判断全部给定网页')){const planned={pages:data.pages.map(p=>{
  if(p.url.includes('/site/date-context'))return {page_id:p.id,applicable:true,reason:'Guangzhou forecast detail',queries:[{mode:'read',parameters:{},constraints:data.query==='今天天气'?{city:'广州'}:{city:'广州',date:'2026-12-01'},requested_outputs:['天气','气温','数据更新时间']}]};
  const unavailable=p.name.includes('Unsupported')||p.fields.some(f=>f.key==='city'&&f.type==='number');
  return {page_id:p.id,applicable:!unavailable,reason:unavailable?'Required station or numeric place identifier was not provided':'Weather form',
   queries:unavailable?[]:(/two dates/i.test(data.query)?['2026-11-29','2026-11-30']:[p.capabilities?.some(c=>c.validation==='platform_collection')?data.query.match(/\d{4}-\d{2}-\d{2}/)?.[0]||'2026-11-29':'2026-11-29']).map(date=>{
    const parameters=Object.fromEntries(p.fields.map(f=>[f.key,f.key==='city'?(/\bEmpty\b/i.test(data.query)?'Empty':/Tokyo/i.test(data.query)?'Tokyo':'Beijing'):f.key==='date'?date:f.type==='enum'?f.choices[0]:f.key==='station'?'BJP':f.type==='number'?1:'value']));
    return {parameters,constraints:{...parameters},...(p.capabilities?.some(c=>c.validation==='platform_collection')?{requested_outputs:['Forecast value']}:{})};
   })};
 })};
 for(const page of planned.pages)if(siteFlowOutputLabels.has(page.page_id))for(const query of page.queries)query.requested_outputs=siteFlowOutputLabels.get(page.page_id);
 if(data.pages.some(page=>page.capabilities?.length)){
  for(const result of planned.pages){
   const page=data.pages.find(page=>page.id===result.page_id);
   for(const query of result.queries){
    const capability=page.capabilities?.find(cap=>cap.mode===(query.mode||'query')
      && Object.keys(query.parameters).sort().join() === [...cap.inputs].sort().join()
      && (['script_author','platform_collection'].includes(cap.validation)||Object.keys(query.constraints).every(key=>cap.checks.includes(key))));
    query.capability_id=capability?.id??null;
   }
  }
 }
 if(data.query.includes('tool-schema-')){
  if(!data._correction||data.query.includes('tool-schema-repeat-invalid'))planned.pages[0].queries.push('requested_outputs');
  else if(data.query.includes('tool-schema-drop-valid'))planned.pages[0]={...planned.pages[0],applicable:false,reason:'Fixture deliberately drops prior queries',queries:[]};
  else for(const page of planned.pages)for(const query of page.queries)query.requested_outputs=['Weather','Temperature'];
 }
 return planned;}
 if(system.includes('分析给出的真实页面观察')){
  const fields=data.page.controls.filter(c=>['city','date','metric'].includes(c.name)).map(c=>({key:c.name,label:c.label,type:c.name==='date'?'date':c.tag==='select'?'enum':'text',required:c.required===true,choices:c.options?.map(o=>o.label)||[],ref:c.ref}));
  if(data.url.includes('/site/flight-controls')&&!data._correction){const custom=data.page.controls.find(c=>c.tag==='div'&&c.role==='button');if(custom)fields.push({key:'adults',label:'Adults',type:'number',required:false,choices:[],ref:custom.ref});}
  return {title:'Weather forecast',category:{name:'Weather',description:'Weather forecasts for a place and date'},country:'CN',auth_needed:false,fields,result_fields:['Temperature']};
 }
 if(system.includes('你在执行已授权的只读站点查询')){
  if(data.query.includes('flow-fail-always'))return {error:'The fixture deliberately refuses this workflow'};
  if(data.query.includes('flow-retry-once')&&!data.learning_feedback)return {error:'A transient first learning attempt'};
  const controls=data.observation.controls,results=data.observation.results;
  if(data.observation.url.includes('/site/date-context')){
   const place=results.find(r=>r.text.includes('全国')&&r.text.includes('广州'));
   const stamp=results.find(r=>r.text.startsWith('07:30更新'));
   const forecasts=results.filter(r=>/1日(?:白天|夜间)/.test(r.text)&&/°C/.test(r.text));
   if(!forecasts.length&&data.observation.observation_window==='date_context')return {action:{action:'read'}};
   const detached=data.observation.url.includes('detached=1');
   if(detached&&data.observation.observation_window==='date_context')return {action:{action:'read'}};
   const content=forecasts.map(r=>r.ref);
   if(data.observation.url.includes('capability=1'))content.push(place.ref);
   if(stamp&&!data.observation.url.includes('mode=overnight')&&(!detached||!data.verification_feedback))content.push(stamp.ref);
   return {action:{action:'finish'},facts:[{field:'city',value:'广州',ref:place.ref},{field:'date',value:'2026-12-01',ref:forecasts[0].ref}],content_refs:content,empty:false,empty_ref:null};
  }
  const condition=results.find(r=>r.text.startsWith('Query conditions:'));
  if(data.submission_id&&data.observation.query_pending)return {action:{action:'read'}};
  if(data.submission_id&&data.observation.url.includes('/site/link-flow')){
   const summary=results.find(r=>r.text.startsWith('Displaying ')),links=controls.filter(c=>c.tag==='a'&&c.label.startsWith('Series ')).slice(0,2);
   return {action:{action:'finish'},facts:Object.entries(data.constraints).map(([field,value])=>({field,value,ref:summary.ref})),content_refs:links.map(c=>c.ref),empty:false,empty_ref:null};
  }
  if(data.submission_id&&condition&&data.observation.url.includes('/site/table-flow')){
   const group=results.find(r=>r.collection_hint?.kind==='table_rows');
   if(group)return {action:{action:'finish'},facts:Object.entries({...data.parameters,...data.constraints}).map(([field,value])=>({field,value,ref:condition.ref})),content_refs:[group.ref],empty:false,empty_ref:null};
  }
  if(data.submission_id&&condition){
   const proof=/mode=proof_retry/.test(data.observation.url)&&!data.verification_feedback?results.find(r=>r.text.startsWith('Forecast value:')):condition;
   return {action:{action:'finish'},facts:Object.entries({...data.parameters,...data.constraints}).map(([field,value])=>({field,value,ref:proof.ref})),content_refs:results.filter(r=>/Query conditions:|Forecast value:|No results/i.test(r.text)).map(r=>r.ref),empty:results.some(r=>r.text==='No results'),empty_ref:results.find(r=>r.text==='No results')?.ref||null};
  }
  if(!Object.keys(data.parameters).length){
   const member=results.filter(r=>r.text.includes('Member forecast'));
   const selected=member.length?member:results.filter(r=>/Query conditions:|Forecast value:/i.test(r.text));
   const facts=Object.entries(data.constraints||{}).map(([field,value])=>({field,value,ref:results.find(r=>r.text.includes(String(value)))?.ref}));
   return {action:{action:'finish'},facts,content_refs:selected.map(r=>r.ref),empty:false,empty_ref:null};
  }
  const fields=controls.filter(c=>Object.hasOwn(data.parameters,c.name)&&String(c.value)!==String(data.parameters[c.name]));
  if(data.query.includes('flow-binding-correction')&&!data._correction){const field=controls.find(c=>c.name==='city');return {action:{action:'fill',ref:field.ref,value:String(data.parameters.city).toLowerCase()},parameter_refs:{city:data.parameters.city}};}
  const writes=data._correction?.required_parameter_writes||(!data.query.includes('flow-default-date')?data.required_parameter_writes:[]);
  if(writes?.length){const first=writes[0];return {action:{action:first.action,ref:first.ref,value:first.value},parameter_refs:{[first.field]:first.ref}};}
  if(fields.length)return {actions:fields.map(field=>({action:field.tag==='select'?'select':'fill',ref:field.ref,value:data.parameters[field.name]}))};
  if(data.query.includes('flow-same-document')&&!data.verification_feedback?.retry_same_document)return {action:{action:'submit',ref:controls.find(c=>c.name==='forecast-submit')?.ref},parameter_refs:Object.fromEntries(controls.filter(c=>Object.hasOwn(data.parameters,c.name)).map(c=>[c.name,c.ref]))};
  return {action:{action:'click',ref:controls.find(c=>c.name==='forecast-submit')?.ref,purpose:'submit'},parameter_refs:Object.fromEntries(controls.filter(c=>Object.hasOwn(data.parameters,c.name)).map(c=>[c.name,c.ref]))};
 }
 return {error:'Unknown site task'};
}
export async function siteHandler(req,res,url,input,raw){
 const portal=contractPage(url);if(portal!==null){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(portal);return true;}
 if(url.pathname==='/site/replay.css'){
  siteReplayAssetRequests.push({kind:'style',case:url.searchParams.get('case')});
  res.writeHead(200,{'Content-Type':'text/css'});res.end('.archive-marker{color:rgb(12,34,56);border:3px solid rgb(32,64,96);padding:8px}');return true;
 }
 if(url.pathname==='/site/replay.png'){
  siteReplayAssetRequests.push({kind:'image',case:url.searchParams.get('case')});
  res.writeHead(200,{'Content-Type':'image/png'});res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2l8AAAAASUVORK5CYII=','base64'));return true;
 }
 if(url.pathname==='/v1/chat/completions'){
  const value=model(input);if(value){
   const user=input.messages?.find(m=>m.role==='user')?.content||'';
   let task;try{task=JSON.parse(user);}catch{}
   const name=input.tool_choice?.function?.name;
   if(name==='oas_site_understand'&&task?.query?.includes('project-timeout-understand')){
    await new Promise(resolve=>{const timer=setTimeout(resolve,6500);res.once('close',()=>{clearTimeout(timer);resolve();});});
    if(res.destroyed)return true;
   }
   if(['oas_site_plan','oas_query_page'].includes(name)&&task?.query?.includes('flow-plan-')){
    const key='plan:'+task.query,always=/flow-plan-(down|denied)/.test(task.query);
    if(always||!platformModelFailures.has(key)){
     platformModelFailures.add(key);
     if(/flow-plan-(reset|down)/.test(task.query)){res.destroy();return true;}
     res.writeHead(task.query.includes('flow-plan-denied')?401:503,{'Content-Type':'application/json'});
     res.end(JSON.stringify({error:{message:'Fixture planning backend failure'}}));return true;
    }
   }
   if(name==='oas_site_step'&&task?.query?.includes('flow-platform-retry')&&!platformModelFailures.has(task.query)){
    platformModelFailures.add(task.query);res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'Temporary model backend failure'}}));return true;
   }
   if(name==='oas_site_step'&&task?.query?.includes('long-model-wait')&&!task.history?.length||['oas_site_plan','oas_query_page'].includes(name)&&task?.query?.includes('cancel-long-model')){
    await new Promise(resolve=>{const timer=setTimeout(resolve,130000);res.once('close',()=>{clearTimeout(timer);resolve();});});
    if(res.destroyed)return true;
   }
   if(name==='oas_site_step'&&task?.query?.includes('flow-edit-race')&&!task.history?.length){
    await new Promise(resolve=>{const timer=setTimeout(resolve,2000);res.once('close',()=>{clearTimeout(timer);resolve();});});if(res.destroyed)return true;
   }
   if(['oas_query_page','oas_site_answer'].includes(name)&&task?.query?.includes('node-slow-model')){
    await new Promise(resolve=>{const timer=setTimeout(resolve,1500);res.once('close',()=>{clearTimeout(timer);resolve();});});if(res.destroyed)return true;
   }
   const reply=toolReply(input,value,{prompt_tokens:400,completion_tokens:100});
   if(name==='oas_site_plan'&&task?.query==='今天天气'){
    const fn=reply.choices[0].message.tool_calls[0].function;
    fn.arguments=JSON.stringify({result:JSON.parse(fn.arguments).result.pages});
   }
   json(res,reply);return true;
  }
 }
 if(!url.pathname.startsWith('/site/'))return false;
 if(url.pathname==='/site/qr-only'){
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<main aria-label="扫码登录"><h1>扫码登录</h1><img width="200" height="200" alt="扫码登录二维码" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2l8AAAAASUVORK5CYII="></main>');return true;
 }
 if(url.pathname==='/site/public-challenge'){
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<main><h1>Human verification required</h1><div role="slider">Verify that you are human</div></main>');return true;
 }
 if(url.pathname==='/site/flight-controls'){
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<main><h1>Flight search</h1><form method="get"><label>City<input name="city"></label><label>Date<input name="date" type="date"></label><div role="button" tabindex="0" aria-label="Adults">1 adult</div><button>Search</button></form></main>');return true;
 }
 if(url.pathname==='/site/link-flow'){
  const term=url.searchParams.get('term')||'',flow=url.searchParams.get('flow')||'links';
  const links=term?Array.from({length:2},(_,i)=>'<li><a href="/site/series/'+encodeURIComponent(term)+'-'+(i+1)+'">Series '+escape(term)+' '+(i+1)+'</a></li>').join(''):'';
  const body='<h1>Series search</h1><form role="search" action="/site/link-flow" method="get"><input type="hidden" name="flow" value="'+escape(flow)+'"><label>Search<input type="search" name="term" value="'+escape(term)+'"></label><button name="forecast-submit">Search</button></form><main id="link-results"><section><p>Displaying '+(term?2:0)+' series for '+escape(term||'none')+'.</p></section><section><ul>'+links+'</ul></section></main>';
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<!doctype html><html><head><title>Series search</title></head><body>'+body+'</body></html>');return true;
 }
 if(url.pathname==='/site/table-result'){
  const values=Object.fromEntries(url.searchParams),count=values.date==='2026-12-01'?344:values.date==='2026-11-30'?3:2;
  json(res,{...values,rows:Array.from({length:count},(_,i)=>({city:values.city,date:values.mode==='wrong_all'||values.mode==='mixed'&&i===count-1?'2026-11-28':values.date,train:'Train-'+(i+1),fare:20+i}))});return true;
 }
 if(url.pathname==='/site/table-flow'){
  const mode=siteFlowModes.get(url.searchParams.get('flow'))||'normal';
  const body=`<h1>Rail result collection</h1><form role="search" id="query"><label>City<input name="city" value="OldTown"></label><label>Date<input type="date" name="date" value="2026-11-29"></label><button name="forecast-submit">Search</button></form>
   <main><p id="conditions">Query conditions: OldTown | 2026-11-28</p><table><thead><tr><th>City</th><th>Date</th><th>Train</th><th>Fare</th></tr></thead><tbody id="rows"><tr><td>OldTown</td><td>2026-11-28</td><td>OLD_RESULT</td><td>999</td></tr></tbody></table></main>
   <script>document.querySelector('#query').onsubmit=async e=>{e.preventDefault();const params=new URLSearchParams(new FormData(e.target));params.set('mode',${JSON.stringify(mode)});const data=await(await fetch('/site/table-result?'+params)).json();document.querySelector('#conditions').textContent='Query conditions: '+data.city+' | '+data.date;const body=document.querySelector('#rows');body.replaceChildren();for(const row of data.rows){const tr=document.createElement('tr');for(const key of ['city','date','train','fare']){const td=document.createElement('td');td.textContent=row[key];tr.append(td);}body.append(tr);}};</script>`;
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<!doctype html><html><head><title>Rail result collection</title></head><body>'+body+'</body></html>');return true;
 }
 if(url.pathname==='/site/date-context'){
  const overnight=url.searchParams.get('mode')==='overnight';
  const date=url.searchParams.get('mode')==='stale'?'2026-11-01':overnight?'2026-11-30':'2026-12-01';
  const stamp='<p>07:30更新 | 数据来源 中央气象台</p>',detached=url.searchParams.has('detached');
  let body=`<main><div class="crumbs"><a>全国</a> &gt; <a>广东</a> &gt; <a>广州</a></div>
   <div><input type="hidden" name="forecast_internal_update_time" value="${date} 07:30"><ul>${overnight?'<li><h1>30日夜间</h1><p>多云 17°C</p></li>':''}<li><h1>1日白天</h1><p>多云 26°C</p></li>${overnight?'':'<li><h1>1日夜间</h1><p>多云 17°C</p></li>'}</ul>${detached?'':stamp}</div>${detached?stamp:''}
   <aside><h1>周边地区 2026-12-01 07:30更新</h1><p>Nearby forecasts</p></aside></main>`;
  if(url.searchParams.has('capability')&&siteFlowModes.get('daily-forecast')==='evening'){
   body=body.replaceAll('07:30','18:00').replace(/<ul>.*?<\/ul>/s,'<ul><li><h1>1日夜间</h1><p>多云 19°C</p></li><li><h1>2日白天</h1><p>晴 30°C</p></li></ul>');
  }
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});res.end('<html><head><title>广州今日天气</title></head><body>'+body+'</body></html>');return true;
 }
 if(url.pathname==='/site/result'){
  if(url.searchParams.get('mode')==='slow')await new Promise(r=>setTimeout(r,20000));
  const values=Object.fromEntries(url.searchParams);if(values.mode==='wrong'||values.mode==='partial_trial'&&values.date==='2026-11-29')values.date='2026-11-28';
  json(res,values);return true;
 }
 if(url.pathname==='/site/send-code'){
  siteAuthEvents.push({path:url.pathname,method:req.method});
  json(res,{sent:true});return true;
 }
 if(url.pathname==='/site/login'&&req.method==='POST'){
  siteAuthEvents.push({path:url.pathname,method:req.method});
  const values=new URLSearchParams(raw.toString());
  if(url.searchParams.has('agreement')&&values.get('terms')!=='on'){res.writeHead(403);res.end('Agreement missing');return true;}
  if(values.get('password')!=='site-test-password'&&values.get('otp')!=='246810'){res.writeHead(403);res.end('Invalid login');return true;}
  if(url.searchParams.has('slowlogin'))await new Promise(resolve=>setTimeout(resolve,700));
  res.writeHead(303,{'Set-Cookie':'oas_site_user='+encodeURIComponent(values.get('username')||'member')+'; Path=/site; Secure; HttpOnly; SameSite=Lax','Location':'/site/member?fresh=1'});res.end();return true;
 }
 if(url.searchParams.has('entry'))siteAuthEvents.push({path:'login-entry',method:req.method});
 const member=['/site/member','/site/sso','/site/assist'].includes(url.pathname),cookieUser=decodeURIComponent((req.headers.cookie||'').match(/oas_site_user=([^;]+)/)?.[1]||''),user=expired.has(cookieUser)?'':cookieUser;
 if(!member){
  if(/oas_public_probe=used/.test(req.headers.cookie||'')){res.writeHead(500);res.end('Anonymous browser context leaked from a prior job');return true;}
  res.setHeader('Set-Cookie','oas_public_probe=used; Path=/site; SameSite=Lax');
 }
 let body;
 if(member&&!user&&url.pathname==='/site/assist'){
  const sms=url.searchParams.has('sms'),terms=url.searchParams.has('agreement');
  const loginQuery=new URLSearchParams();if(terms)loginQuery.set('agreement','1');if(url.searchParams.has('slowlogin'))loginQuery.set('slowlogin','1');
  body='<header><button type="button">Register</button></header><main><h1>Member sign in</h1><form action="/site/login'+(loginQuery.size?'?'+loginQuery:'')+'" method="post"><label>Username<input autocomplete="username" name="username"></label>'+
   (sms?'<label>SMS code<input required name="otp" autocomplete="one-time-code"></label><button type="button" id="send-code" onclick="fetch(\'/site/send-code\').then(()=>{this.disabled=true;this.textContent=\'Code sent\'})">Send code</button>':'<label>Password<input name="password" type="password"></label>')+
   (terms?'<label id="terms-label"><input type="checkbox" style="position:absolute;opacity:0;width:1px;height:1px" name="terms" required>Read and agree to <a href="/site/terms?version=1">Service agreement</a></label><button type="button" onclick="document.querySelector(\'#terms-label a\').href=\'/site/terms?version=2\';document.querySelector(\'#terms-label a\').textContent=\'New service agreement\'">Change terms</button>':'')+
   (url.searchParams.has('implicit')?'<p>By signing in, you agree to the <a href="/site/terms?version=1">Terms of Service</a>.</p>':'')+
   '<button type="submit">Sign in</button></form></main>';
  if(url.searchParams.has('slider'))body+='<div role="slider" style="position:fixed;left:40px;top:350px;width:250px;height:40px;z-index:10;background:#ddd" onmousedown="if(!event.isTrusted)return;const node=this,start=event.clientX;document.onmouseup=e=>{if(e.isTrusted&&e.clientX-start>80)node.remove();document.onmouseup=null}">Owned verification fixture: drag</div>';
 }
 else if(member&&!user)body='<h1>Sign in</h1><form action="/site/login" method="post"><label>Username<input name="username"></label><label>Password<input name="password" type="password"></label><label>SMS code<input name="otp" autocomplete="one-time-code"></label><button>Login</button></form><button type="button" onclick="window.open(\'/site/sso\',\'signin\',\'width=720,height=700\')">SSO</button>';
 else body=(member?'<header id="identity">Signed in as '+escape(user)+'</header><article><h1>Member forecast</h1><p>Member forecast: authenticated weather report.</p>'+ (url.searchParams.has('long')?Array.from({length:120},(_,n)=>'<p>Protected paragraph '+(n+1)+'</p>').join(''):'')+'</article>':'<h1>Weather forecast</h1>')+
  '<form id="weather"><label>City<input required name="city"></label><label>Date<input required type="date" name="date" placeholder="YYYY-MM-DD"></label><label>Metric<select name="metric"><option>Temperature</option><option>Rain</option></select></label><button name="forecast-submit">Search forecast</button></form><main id="results"><p>Query conditions: Beijing | 2026-11-29 | Temperature</p><p>Forecast value: previous result</p></main>'+
  '<script>document.querySelector("#weather").onsubmit=async e=>{e.preventDefault();const params=new URLSearchParams(new FormData(e.target));params.set("mode",new URL(location.href).searchParams.get("mode")||"normal");const data=await(await fetch("/site/result?"+params)).json();if(data.mode==="stale")return;document.querySelector("#results").replaceChildren();for(const text of ["Query conditions: "+data.city+" | "+data.date+" | "+data.metric,(data.city==="Empty"||data.mode==="mixed_empty"&&data.date==="2026-11-30")?"No results":"Forecast value: 12 degrees"]){const p=document.createElement("p");p.textContent=text;document.querySelector("#results").append(p);}};</script>';
 if(url.searchParams.get('flow')==='query-node')body+='<script>{const form=document.querySelector("#weather"),original=form.onsubmit;form.onsubmit=async e=>{await original(e);const link=document.createElement("a");link.textContent="Forecast details";link.href="/site/details?"+new URLSearchParams(new FormData(form));document.querySelector("#results").append(link);};}</script>';
 if(member&&user)body+='<script>const contextValue='+JSON.stringify('context:'+user)+';if(new URL(location.href).searchParams.has("fresh"))sessionStorage.setItem("site_context",contextValue);if(window.opener){window.opener.sessionStorage.setItem("site_context",contextValue);window.opener.location="/site/member";window.close();}if(sessionStorage.getItem("site_context")!==contextValue)document.body.innerHTML="<h1>Session context missing</h1>";</script>';
 const adaptive=url.searchParams.get('collection_case');
 if(adaptive==='context')body+='<aside>'+('budgettoken '.repeat(6500))+'</aside>';
 if(adaptive==='characters')body+='<aside>'+('A'.repeat(100100))+'</aside>';
 if(adaptive==='conflict')body+='<aside>Beijing 2026-11-29 Forecast value: 999 degrees, unrelated neighboring panel.</aside>';
 const replay=url.searchParams.get('replay'),assets=replay?'<link rel="stylesheet" href="/site/replay.css?case='+escape(replay)+'">':'';
 if(replay)body+='<aside class="archive-marker">Archive marker '+escape(replay)+'<img alt="Archive marker" src="/site/replay.png?case='+escape(replay)+'"></aside>';
 if(member&&!user&&url.searchParams.has('header'))body='<header><a href="/site/member?header=1&entry=1">Sign in</a></header>'+body;
 const emptyText=siteFlowEmptyTexts.get(url.searchParams.get('flow'));
 if(emptyText)body=body.replaceAll('"No results"',JSON.stringify(emptyText));
 const initialDate=url.searchParams.get('initial_date');
 if(initialDate)body=body.replace('placeholder="YYYY-MM-DD"','value="'+escape(initialDate)+'" placeholder="YYYY-MM-DD"');
 const mode=siteFlowModes.get(url.searchParams.get('flow'));
 if(mode)body=body.replace('new URL(location.href).searchParams.get("mode")||"normal"',JSON.stringify(mode));
 const variant=siteFlowVariants.get(url.searchParams.get('flow'));
 if(variant)body=body.replaceAll('id="weather"','id="weather-flow-'+variant+'"').replaceAll('id="results"','id="results-flow-'+variant+'"').replaceAll('#weather','#weather-flow-'+variant).replaceAll('#results','#results-flow-'+variant);
 if(replay==='oversized')body+='<aside>'+('x'.repeat(2*1024*1024))+'</aside>';
 if(replay==='visual')body+='<svg width="30" height="30" aria-label="Visible chart"><rect width="30" height="30" fill="blue"/></svg>';
 if(replay==='private')body=body.replace('</article>','<p aria-hidden="true">Hidden aria member canary</p><div style="opacity:0"><p>Transparent member canary</p></div><details open><summary>Expanded section</summary><p>Expanded visible member marker</p></details></article>');
 if(replay==='masked')body=body.replace('document.querySelector("#results").append(p);','if(text.startsWith("Forecast value:")){const masked=document.createElement("span");masked.style.opacity="0";masked.textContent="Hidden trial result canary";p.append(masked);const hidden=document.createElement("div");hidden.style.contentVisibility="hidden";hidden.style.minHeight="20px";hidden.textContent="Hidden rendering result canary";p.append(hidden);if(!customElements.get("replay-shadow"))customElements.define("replay-shadow",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"closed"}).textContent="Visible omitted widget";}});const shadow=document.createElement("replay-shadow");shadow.textContent="Unprojected shadow result canary";p.append(shadow);const custom=document.createElement("ordinary-result");custom.textContent="Visible custom result marker";p.append(custom);}document.querySelector("#results").append(p);');
 res.writeHead(member&&!user&&url.searchParams.has('challenge')?403:200,{'Content-Type':'text/html;charset=utf-8'});res.end('<!doctype html><html><head><title>Weather fixture</title>'+assets+'<style>body{font:18px sans-serif;padding:32px}label{display:block;margin:16px}input,select,button{font:inherit;padding:8px}</style></head><body>'+body+'</body></html>');return true;
}
export async function secureSiteFixture(port=18884){
 const dir=process.env.OAS_PROXY_FIXTURE_DIR;
 const server=https.createServer({key:readFileSync(resolve(dir,'proxy-key.pem')),cert:readFileSync(resolve(dir,'proxy-cert.pem'))},async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks);
  if(!await siteHandler(req,res,new URL(req.url,'https://fixture'),{},raw)){res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(port,'0.0.0.0',r));return server;
}
