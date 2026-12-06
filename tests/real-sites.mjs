// Optional local acceptance. Credentials stay in memory and are copied only
// into the owned disposable project's encrypted endpoint configuration.
import {execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';
import {settled} from './support.mjs';
import {resourceFlags} from './resources.mjs';
import {realSiteContext} from './real-site-support.mjs';
const {api,admin,cookie,made,model,root}=await realSiteContext('Plan 3 real websites');
const report={model,cases:[],business:[]};
const probe=await fixture();
if(process.env.OAS_REAL_SKIP_GEODATA!=='1')try{
 console.log('Initializing the versioned public place dataset');
 const container=process.env.OAS_TEST_SERVER.replace(/-api$/,'-geodata');
 const image=execFileSync('docker',['inspect','--format','{{.Config.Image}}',process.env.OAS_TEST_SERVER],{encoding:'utf8'}).trim();
 const networks=JSON.parse(execFileSync('docker',['inspect','--format','{{json .NetworkSettings.Networks}}',process.env.OAS_TEST_SERVER],{encoding:'utf8'}));
 const network=Object.keys(networks).find(n=>/^oas-local-[a-f0-9]{8}-net$/.test(n));
 assert.match(image,/^oas-local-[a-f0-9]{8}:api$/);assert.ok(network);
 let raw;
 try{raw=execFileSync('docker',['run','--rm','--name',container,...resourceFlags('build'),'--network',network,'--read-only','--tmpfs','/tmp:rw,noexec,nosuid,size=512m,mode=1777','-e','DATABASE_URL=postgres://oas:oas-local-only@'+process.env.OAS_TEST_DB+':5432/oas','-e','OAS_MASTER_KEY='+'01'.repeat(32),'-e','OAS_WORKER_KEY=geo-fixture-only',image,'geo-update','plan3-real-acceptance'],{encoding:'utf8',timeout:900000,stdio:['pipe','pipe','pipe']});}
 finally{try{execFileSync('docker',['rm','-f',container],{stdio:'ignore'});}catch{}}
 report.geodata=JSON.parse(raw.trim().split('\n').at(-1));
 console.log(JSON.stringify({geodata:report.geodata.records,version:report.geodata.version}));
}catch(error){report.geodata_error='PUBLIC_GEODATA_IMPORT_FAILED';report.geodata_reason=String(error.stderr||error.message).slice(-2500);report.geodata_exit_code=error.status;console.log(JSON.stringify({error:report.geodata_error,reason:report.geodata_reason,exit:report.geodata_exit_code}));}
async function task(kind,input){
 const attempts=[];
 for(let retry=0;retry<2;retry++){
  const started=await admin(root+kind,input),until=Date.now()+180000;
  let finished;
  while(Date.now()<until){
   const t=await admin(root+'tasks/'+started.id);
   if(['complete','error','expired','cancelled'].includes(t.state)){finished=t;break;}
   await new Promise(r=>setTimeout(r,500));
  }
  if(!finished)throw Error('Management task exceeded its bound');
  attempts.push({id:finished.id,state:finished.state,error:finished.error});
  try{await settled(api,finished.id,{Cookie:cookie});await writeFile('artifacts/plan3-real/'+finished.id+'.json',JSON.stringify(await admin('requests/'+finished.id+'/export'),null,2));}catch{}
  if(finished.state==='error'&&['MODEL_FAILED','SERVICE_UNAVAILABLE','UPSTREAM_TIMEOUT'].includes(finished.error?.code)&&retry===0){console.log(JSON.stringify({task:kind,retry:'transient',error:finished.error.code}));continue;}
  finished.attempts=attempts;return finished;
 }
}
await mkdir('artifacts/plan3-real',{recursive:true});
const ticketDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date(Date.now()+86400000));
const specifications=[
 {name:'World weather',url:'https://www.timeanddate.com/weather/',query:'Find the current weather and temperature in Beijing, China.',country:''},
 {name:'British stations',url:'https://www.nationalrail.co.uk/stations/',query:'Find the full name, station code and address for WAT railway station.',country:'GB'},
 {name:'Rail ticket availability',url:'https://kyfw.12306.cn/otn/leftTicket/init',query:`查询 ${ticketDate} 上海虹桥到杭州东的列车和二等座余票，只查询，不购票。`,country:'CN'},
 {name:'China Weather Guangzhou',url:'https://www.weather.com.cn/weather1d/101280101.shtml#input',query:'查询广州今天白天和夜间的天气、气温和预报日期。',country:'CN'},
];
let weatherCategory;
for(const spec of specifications){
 const started=Date.now(),entry={name:spec.name,url:spec.url};
 console.log('Analyzing '+spec.name);
 try{
  const analysis=await task('analysis',{url:spec.url,current_time:new Date().toISOString()});
  entry.analysis={id:analysis.id,state:analysis.state,error:analysis.error};
  entry.analysis_attempts=analysis.attempts;
  try{await settled(api,analysis.id,{Cookie:cookie});await writeFile('artifacts/plan3-real/'+analysis.id+'.json',JSON.stringify(await admin('requests/'+analysis.id+'/export'),null,2));}catch{}
  if(analysis.state==='complete'){
   entry.fields=analysis.result.page.fields;
   const weather=/weather/i.test(spec.name);
   const reviewed={page:{...analysis.result.page,country:spec.country},...(weather&&weatherCategory?{category_id:weatherCategory.id,category_version:weatherCategory.version}:{category:analysis.result.category})};
   const confirmed=await admin(root+'tasks/'+analysis.id+'/confirm',reviewed);
   if(weather)weatherCategory=confirmed.category;
   const trial=await task('trials',{page_id:confirmed.page.id,query:spec.query,current_time:new Date().toISOString()});
   entry.trial={id:trial.id,state:trial.state,error:trial.error,parameters:trial.result?.parameters,verified:trial.result?.verified,body:trial.result?.result?.body,actions:trial.result?.actions};
   entry.trial_attempts=trial.attempts;
   for(const id of [trial.id]){
    try{await settled(api,id,{Cookie:cookie});await writeFile('artifacts/plan3-real/'+id+'.json',JSON.stringify(await admin('requests/'+id+'/export'),null,2));}catch{}
   }
  }
 }catch(error){entry.error=error.message;}
 entry.elapsed_ms=Date.now()-started;report.cases.push(entry);
 console.log(JSON.stringify({name:entry.name,analysis:entry.analysis?.state,trial:entry.trial?.state,verified:entry.trial?.verified,error:entry.error||entry.trial?.error?.code||entry.analysis?.error?.code,elapsed_ms:entry.elapsed_ms}));
 await writeFile('artifacts/plan3-real/report.json',JSON.stringify(report,null,2));
}
for(const [index,op] of ['list','summary','list','summary','list'].entries()){
 if(index>=3&&report.business.some(b=>b.operation==='summary'&&b.http===200)&&report.business.some(b=>b.operation==='list'&&b.phase==='after_summary'&&b.http===200))break;
 const started=Date.now();
 const budget=op==='list'?made.project.list_timeout_ms:made.project.summary_timeout_ms;
 const response=await fetch(api+'/v1/search/'+op,{method:'POST',headers:{Authorization:'Bearer '+made.api_key,'Content-Type':'application/json'},body:JSON.stringify({query:'Find the current weather and temperature in Beijing, China.',region:'Shanghai, China',current_time:new Date().toISOString(),language:'en'}),signal:AbortSignal.timeout(budget+5000)});
 const result=await response.json(),elapsed_ms=Date.now()-started;
 const entry={operation:op,phase:op==='list'&&index>0?'after_summary':'initial',attempt:index<3?1:2,http:response.status,status:result.status,request_id:result.request_id,elapsed_ms,error:result.error};
 report.business.push(entry);
 try{await settled(api,result.request_id,{Cookie:cookie});await writeFile('artifacts/plan3-real/'+result.request_id+'.json',JSON.stringify(await admin('requests/'+result.request_id+'/export'),null,2));}catch{}
 await writeFile('artifacts/plan3-real/report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(entry));
 assert.ok(elapsed_ms<budget+500,'Real business request exceeded its project deadline');
 if(response.status!==200){assert.ok(['STAGE_BUDGET_EXCEEDED','DEADLINE_EXCEEDED','SERVICE_UNAVAILABLE','MODEL_FAILED','UPSTREAM_TIMEOUT'].includes(result.error?.code),JSON.stringify(result.error));continue;}
 assert.equal(response.status,200,JSON.stringify(result.error));
 const sources=op==='list'?result.data.items:result.data.sources;
 assert.ok(sources.some(s=>/^https?:\/\/www\.timeanddate\.com\/weather\/china\/beijing\/?(?:[?#]|$)/.test(s.url)||/^https?:\/\/www\.weather\.com\.cn\/weather(?:1d)?\/101010100\.shtml(?:[?#]|$)/.test(s.url)),
  'The real business entry must return a verified Beijing page from an applicable country-specific or default weather source');
}
probe.closeAllConnections();probe.close();
assert.equal(report.cases.length,specifications.length,'All configured real website types must be exercised');
assert.deepEqual(report.cases.filter(c=>c.trial?.verified!==true).map(c=>({name:c.name,error:c.error||c.trial?.error?.code||c.analysis?.error?.code})),[],
 'Every configured public website requires a verified result; one success cannot mask another failure');
assert.ok(!report.geodata_error,report.geodata_reason);
assert.ok(report.business.some(b=>b.operation==='summary'&&b.http===200),'No real synthesis request returned verified sources');
assert.ok(report.business.some(b=>b.operation==='list'&&b.phase==='after_summary'&&b.http===200),'No warm real list request returned verified sources');
