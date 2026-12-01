import {test,before,after} from 'node:test';
import {assert,check} from './proof.mjs';
import {secureSiteFixture} from '../site-fixture.mjs';
import {setup,close,admin,project,sql,sleep} from './context.mjs';
let tls;
before(async()=>{await setup();tls=await secureSiteFixture();});
after(()=>{tls?.closeAllConnections();tls?.close();close();});

test('disabled and archived pages release their active manual browser and session lease',async()=>{
 const made=await project({name:'Page lifecycle acceptance'}),root='projects/'+made.project.id+'/site-';
 const category=await admin(root+'categories',{name:'Private weather'},'POST',201);
 for(const [label,archive,publicPage] of [['disable',false,false],['archive',true,false],['public',false,true]]){
  const account=publicPage?null:await admin(root+'accounts',{name:'Page lifecycle '+label,username:'page-member',enabled:true},'POST',201);
  const input={name:'Page lifecycle '+label,url:'https://host.docker.internal:18884/site/member?page_lifecycle='+label,category_id:category.id,country:'CN',fields:[],protected:!publicPage,account_id:account?.id||null,enabled:true,allowed_origins:[]};
  const page=await admin(root+'pages',input,'POST',201);
  let task=await admin(root+'login',{page_id:page.id},'POST',202);
  try{
   for(let n=0;n<400&&task.state!=='waiting_user';n++){await sleep(100);task=await admin(root+'tasks/'+task.id);assert.ok(!['error','expired','cancelled'].includes(task.state),JSON.stringify(task.error));}
   assert.equal(task.state,'waiting_user');
   const job=task.result.handle.job_id;
   assert.equal(sql("SELECT count(*) FROM browser_jobs WHERE id='"+job+"'"),'1');
   if(archive)await admin(root+'pages/'+page.id+'?expected_version='+page.version,undefined,'DELETE');
   else await admin(root+'pages/'+page.id,{...input,enabled:false,expected_version:page.version},'PUT');
   for(let n=0;n<100&&sql("SELECT count(*) FROM browser_jobs WHERE id='"+job+"'")!=='0';n++)await sleep(100);
   check('P39.revocation_cleanup',()=>assert.equal(sql("SELECT count(*) FROM browser_jobs WHERE id='"+job+"'"),'0'));
   if(account)assert.equal(sql("SELECT count(*) FROM site_sessions WHERE account_id='"+account.id+"' AND lease_id IS NOT NULL"),'0');
  }finally{await admin(root+'tasks/'+task.id,undefined,'DELETE').catch(()=>{});}
 }
});
