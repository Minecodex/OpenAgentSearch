// Management credentials remain in this process and never enter task evidence.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

const [taskFile='task.json',sourceFile='node.js',inputFile]=process.argv.slice(2);
const task=JSON.parse(await readFile(taskFile,'utf8'));
const source=await readFile(sourceFile,'utf8');
const platform=process.env.OAS_BASE_URL||task.platform_url;
if(!platform)throw Error('Set OAS_BASE_URL in the test process environment.');
const endpoint=new URL(platform);
if(!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password)throw Error('Invalid OAS_BASE_URL');
let cookie=process.env.OAS_ADMIN_COOKIE,csrf=process.env.OAS_CSRF_TOKEN,ownsSession=false;
let activeJob,deadline;

async function request(path,options={},cleanup=false){
  const target=new URL(path,endpoint);
  if(target.origin!==endpoint.origin)throw Error('Task endpoint is outside OAS_BASE_URL');
  const timeout=cleanup?5000:Math.max(1,Math.min(125000,(deadline||Date.now()+125000)-Date.now()));
  const headers={'Content-Type':'application/json',Origin:endpoint.origin,...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{})};
  const response=await fetch(target,{...options,headers,signal:AbortSignal.timeout(timeout)});
  const body=await response.json();
  if(!response.ok||body.error)throw Error(body.error?.message||'Management request failed '+response.status);
  return {data:body.data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
}

try{
  if(!cookie||!csrf){
    if(!process.env.OAS_ADMIN_USERNAME||!process.env.OAS_ADMIN_PASSWORD)
      throw Error('Provide OAS_ADMIN_COOKIE and OAS_CSRF_TOKEN, or OAS_ADMIN_USERNAME and OAS_ADMIN_PASSWORD in the test process environment.');
    const session=await request('/admin/v1/session',{method:'POST',body:JSON.stringify({username:process.env.OAS_ADMIN_USERNAME,password:process.env.OAS_ADMIN_PASSWORD})});
    cookie=session.cookie;csrf=session.data.csrf_token;ownsSession=true;
  }
  const samples=inputFile?[JSON.parse(await readFile(inputFile,'utf8'))]:task.sample_queries;
  if(!samples?.length)throw Error('Add at least two different natural-language sample_queries to the temporary task before complete-chain acceptance. Parameter-only inputs are development diagnostics.');
  if(!inputFile&&(samples.length<2||new Set(samples).size<2||samples.some(q=>typeof q!=='string'||!q.trim())))throw Error('Natural-language acceptance needs two different questions.');
  const inputs=inputFile?samples:[...samples,samples[0]];
  const hash=createHash('sha256').update(source).digest('hex');
  const directory=resolve('node-results-'+new Date().toISOString().replace(/[:.]/g,'-'));
  await mkdir(directory);
  for(const [index,input] of inputs.entries()){
    const started=Date.now();deadline=started+120000;
    let job=null,clientError;
    try{
      const local=new Date(),offset=-local.getTimezoneOffset(),shifted=new Date(local.getTime()+offset*60000);
      const current_time=shifted.toISOString().slice(0,-1)+(offset<0?'-':'+')+String(Math.floor(Math.abs(offset)/60)).padStart(2,'0')+':'+String(Math.abs(offset)%60).padStart(2,'0');
      job=(await request(task.test_path,{method:'POST',body:JSON.stringify({source,...(typeof input==='string'?{query:input,current_time}:{parameters:input}),expected_version:task.resource_version})})).data;
      activeJob=job.id;
      while(['pending','running'].includes(job.state)){
        if(Date.now()>=deadline)throw Error('Total node test deadline reached.');
        await new Promise(done=>setTimeout(done,350));
        job=(await request(task.task_path+'/'+encodeURIComponent(job.id))).data;
      }
      activeJob=null;
    }catch(error){clientError=String(error.message).slice(0,1500);}
    const result={input,script_sha256:hash,business_validation:typeof input==='string'?'platform_model_and_author_review':'parameter_debug_only',elapsed_ms:Date.now()-started,client_error:clientError,task:job};
    const prefix=directory+'/'+(index+1);
    await writeFile(prefix+'.json',JSON.stringify(result,null,2)+'\n');
    const runs=job?.result?.queries||[job?.result];
    const docs=runs.flatMap(run=>run?.result?.documents||[]);
    await writeFile(prefix+'.md',docs.map(doc=>doc.markdown).join('\n\n'));
    await writeFile(prefix+'.txt',docs.map(doc=>doc.text).join('\n\n'));
    console.log(JSON.stringify({run:index+1,input,state:clientError?'error':job.state,client_error:clientError,documents:docs.length,elapsed_ms:Date.now()-started,evidence:prefix+'.json'}));
    if(clientError||job.state!=='complete'){process.exitCode=1;break;}
  }
}finally{
  if(activeJob)await request(task.task_path+'/'+encodeURIComponent(activeJob),{method:'DELETE'},true).catch(()=>{});
  if(ownsSession)await request('/admin/v1/session',{method:'DELETE'},true).catch(()=>{});
}
