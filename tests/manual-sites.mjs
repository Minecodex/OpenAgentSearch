// Opt-in authentication through the real console. External credentials, OTPs,
// QR approval and received codes are supplied through the login window.
// Ordinary login agreements and steps use the production assisted flow.
import assert from 'node:assert/strict';
import {mkdir,writeFile,readdir,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {fixture} from './fixture.mjs';
import {realSiteContext} from './real-site-support.mjs';
import {settled} from './support.mjs';
const url=process.env.OAS_REAL_MANUAL_URL,query=process.env.OAS_REAL_MANUAL_QUERY;
assert.ok(url&&query,'Set the manual site URL and read-only query explicitly');
const target=new URL(url);assert.equal(target.protocol,'https:');
if(/^oas-local-[a-f0-9]{8}$/.test(process.env.OAS_RUN_ID||'')){
 const directory='artifacts/acceptance-'+process.env.OAS_RUN_ID;
 const failed=[];
 for(const file of await readdir(directory))if(file.endsWith('.tap')&&file!=='manual-sites.mjs.tap'&&/^not ok /m.test(await readFile(directory+'/'+file,'utf8')))failed.push(file);
 assert.deepEqual(failed,[],'Repair the failed core regression before asking the user to sign in');
}
const {api,admin,cookie,made,model,root}=await realSiteContext('Plan 3 手动登录实站');
const probe=await fixture(),report={url,model,project_id:made.project.id,state:'waiting_for_human'};
await mkdir('artifacts/plan3-manual',{recursive:true});
const save=()=>writeFile('artifacts/plan3-manual/report.json',JSON.stringify(report,null,2));
async function task(kind,input){
 let value=await admin(root+kind,input),until=Date.now()+180000;
 while(Date.now()<until){
  value=await admin(root+'tasks/'+value.id);
  if(['complete','error','expired','cancelled'].includes(value.state))break;
  await new Promise(r=>setTimeout(r,500));
 }
 try{await settled(api,value.id,{Cookie:cookie});await writeFile('artifacts/plan3-manual/'+value.id+'.json',JSON.stringify(await admin('requests/'+value.id+'/export'),null,2));}catch{}
 assert.equal(value.state,'complete',JSON.stringify(value.error));return value;
}
try{
 const category=await admin(root+'categories',{name:'人工登录查询',description:query});
 const account=await admin(root+'accounts',{name:'实站登录账号',enabled:true,secret_action:'keep'});
 const origins=JSON.parse(process.env.OAS_REAL_MANUAL_ORIGINS||'[]');
 const loginOrigins=JSON.parse(process.env.OAS_REAL_MANUAL_LOGIN_ORIGINS||'[]');
 const page=await admin(root+'pages',{category_id:category.id,name:target.hostname+' 登录入口',url,country:process.env.OAS_REAL_MANUAL_COUNTRY||'',fields:[],protected:true,enabled:true,account_id:account.id,allowed_origins:origins,login_origins:loginOrigins});
 report.page_id=page.id;await save();
 const minutes=Number(process.env.OAS_MANUAL_WAIT_MINUTES||45);
 assert.ok(Number.isInteger(minutes)&&minutes>=1&&minutes<=60,'Human wait must be 1–60 minutes');
 const until=Date.now()+minutes*60000;let authenticated=false;
 console.log(JSON.stringify({manual_sign_in_ready:true,console:api+'/site-categories',project:made.project.name,page:page.name,login_task_minutes:15,environment_expires_at:new Date(until).toISOString(),finish_file:process.env.OAS_TEST_FINISH_FILE}));
 while(Date.now()<until){
  if(process.env.OAS_TEST_FINISH_FILE&&existsSync(process.env.OAS_TEST_FINISH_FILE))throw Error('Interactive acceptance was ended by its operator');
  if((await admin(root+'catalog')).pages.find(p=>p.id===page.id)?.login_state==='authenticated'){authenticated=true;break;}
  await new Promise(r=>setTimeout(r,1000));
 }
 assert.ok(authenticated,'Complete sign-in and identity verification in the console');
 report.state='analyzing_after_login';await save();
 const analysis=await task('analysis',{url,account_id:account.id,current_time:new Date().toISOString()});
 report.analysis={id:analysis.id,fields:analysis.result.page.fields};await save();
 const confirmed=await admin(root+'tasks/'+analysis.id+'/confirm',{page:{...analysis.result.page,country:page.country,allowed_origins:origins,login_origins:loginOrigins},category:analysis.result.category});
 const input={page_id:confirmed.page.id,query,current_time:new Date().toISOString()};
 const first=await task('trials',input),repeated=await task('trials',input);
 assert.equal(first.result.verified,true);assert.equal(repeated.result.verified,true);
 assert.ok(repeated.result.queries.every(q=>q.browser_job.reused_context===true),'A later query must restore the saved account profile');
 report.state='verified';report.queries=[first.id,repeated.id];report.reused_context=true;await save();
 console.log(JSON.stringify({manual_site_verified:true,reused_context:true}));
}catch(error){report.state='error';report.error=error.message;await save();throw error;}
finally{probe.closeAllConnections();probe.close();}
