// Two distinct worker identities, running sequentially under the shared budget.
import {test,before,after} from 'node:test';
import {execFileSync} from 'node:child_process';
import {createCipheriv,randomBytes} from 'node:crypto';
import {secureSiteFixture} from '../site-fixture.mjs';
import {resourceFlags,recordBrowserRuntime} from '../resources.mjs';
import {assert,check} from './proof.mjs';
import {setup,close,admin,project,sql,sleep,recorded} from './context.mjs';
let tls;
before(async()=>{await setup();tls=await secureSiteFixture();});
after(()=>{tls?.closeAllConnections();tls?.close();close();});
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:30000,stdio:['pipe','pipe','pipe']});
async function workers(count){
 for(let i=0;i<160;i++){
  const state=(await admin('diagnostics')).scheduler;
  if(state.ready_workers===count&&state.recovering_workers===0&&Object.values(state.active_leases).every(n=>n===0))return;
  await sleep(150);
 }
 assert.fail('Worker transfer did not settle at '+count+' ready workers');
}
test('encrypted login profile transfers to another worker and unusable snapshots recover through a fresh password login',async()=>{
 const first=process.env.OAS_TEST_BROWSER,second=process.env.OAS_TEST_TRANSFER_BROWSER,api=process.env.OAS_TEST_SERVER;
 assert.match(first||'',/^oas-local-[a-f0-9]{8}-browser$/);
 assert.equal(second,first+'-transfer');assert.equal(api,first.replace(/-browser$/,'-api'));
 const source=JSON.parse(docker('inspect',first))[0],apiConfig=JSON.parse(docker('inspect',api))[0];
 const network=Object.keys(source.NetworkSettings.Networks).find(n=>/^oas-local-[a-f0-9]{8}-net$/.test(n));
 const trust=source.Mounts.find(m=>m.Destination==='/app/test-ca.pem');
 assert.ok(network&&trust);assert.match(source.Config.Image,/^oas-local-[a-f0-9]{8}:browser$/);
 const made=await project({name:'Cross-worker site profile'}),root='projects/'+made.project.id+'/site-';
 const category=await admin(root+'categories',{name:'Transfer weather'},'POST',201);
 const account=await admin(root+'accounts',{name:'Transfer identity',username:'transfer-member',expected_identity:'transfer-member',enabled:true,secret_action:'replace',secret:{password:'site-test-password'}},'POST',201);
 const fields=[{key:'city',label:'City',type:'text',required:true},{key:'date',label:'Date',type:'date',required:true},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
 const page=await admin(root+'pages',{category_id:category.id,name:'Transfer protected forecast',url:'https://host.docker.internal:18884/site/member',country:'CN',fields,protected:true,enabled:true,account_id:account.id,allowed_origins:[]},'POST',201);
 async function task(kind,input,state='complete'){
  let value=await admin(root+kind,input,'POST',202);
  for(let i=0;i<600;i++){
   value=await admin(root+'tasks/'+value.id);
   if(value.state===state)return value;
   if(['error','expired','cancelled'].includes(value.state))assert.fail(JSON.stringify(value.error));
   await sleep(100);
  }
  assert.fail('Transfer task did not finish');
 }
 const login=await task('login',{page_id:page.id},'waiting_user'),path=root+'tasks/'+login.id;
 const view=await admin(path+'/observe');
 for(const name of ['username','password'])await admin(path+'/control',{document_id:view.document_id,ref:view.controls.find(c=>c.name===name).ref,credential_ref:name});
 await admin(path+'/control',{document_id:view.document_id,kind:'key',key:'Return'});
 for(let i=0;i<100;i++){const next=await admin(path+'/observe');if(!next.auth_wall&&next.results.some(r=>r.text.includes('Member forecast')))break;await sleep(100);}
 await admin(path+'/finish',{expected_identity:'transfer-member'});
 const original=await task('trials',{page_id:page.id,query:'Beijing weather'});
 assert.equal(original.result.browser_job.pod_uid,'local-worker');
 let runtimeError,secondStarted=false;
 try{
  try{recordBrowserRuntime(first,'before-stop');}catch(error){runtimeError=error;}
  docker('stop','--time','15',first);await workers(0);
  const env=source.Config.Env.filter(e=>!e.startsWith('POD_UID=')).flatMap(e=>['-e',e]);
  docker('run','-d','--name',second,...resourceFlags('browser'),'--label','oas.test.run='+first.replace(/-browser$/,''),'--network',network,'--add-host','host.docker.internal:host-gateway','--add-host','wrong-proxy.test:host-gateway','--shm-size=512m','-v',trust.Source+':/app/test-ca.pem:ro',...env,'-e','POD_UID=local-worker-transfer',source.Config.Image);
  secondStarted=true;
  await workers(1);
  const moved=await task('trials',{page_id:page.id,query:'Beijing weather'});
  check('P40.cross_worker',()=>{
   assert.equal(moved.result.browser_job.pod_uid,'local-worker-transfer');
   assert.equal(moved.result.browser_job.reused_context,true);assert.equal(moved.result.verified,true);
  });
  // Authenticated ciphertext with an unusable browser archive exercises restore
  // failure rather than an unrelated master-key/decryption error.
  const master=Buffer.from(apiConfig.Config.Env.find(e=>e.startsWith('OAS_MASTER_KEY=')).slice('OAS_MASTER_KEY='.length),'hex');
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',master,nonce);
  const value=Buffer.from(JSON.stringify(Buffer.from('invalid browser archive').toString('base64')));
  const encrypted=Buffer.concat([nonce,cipher.update(value),cipher.final(),cipher.getAuthTag()]);
  sql("UPDATE site_sessions SET profile=decode('"+encrypted.toString('hex')+"','hex') WHERE account_id='"+account.id+"'");
  const recovered=await task('trials',{page_id:page.id,query:'Beijing weather'});
  await recorded(recovered.id);const history=await admin('requests/'+recovered.id+'/export');
  check('P40.restore_failure',()=>{
   assert.equal(recovered.result.verified,true);
   assert.ok(history.payloads.some(p=>p.input?.learning_feedback?.details?.cause==='SITE_PROFILE_RESTORE_FAILED'),'the invalid archive is rejected before password recovery');
   assert.equal(sql("SELECT state FROM site_sessions WHERE account_id='"+account.id+"'"),'authenticated');
   assert.equal(sql("SELECT profile IS NOT NULL AND lease_id IS NULL FROM site_sessions WHERE account_id='"+account.id+"'"),'t');
  });
 }finally{
  try{
   if(secondStarted)try{recordBrowserRuntime(second,'before-remove');}catch(error){runtimeError??=error;}
   docker('rm','-fv',second);await workers(0);
  }finally{docker('start',first);await workers(1);}
 }
 if(runtimeError)throw runtimeError;
});
