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
  const metadata=source.trimStart().startsWith('/* OAS_QUERY_METADATA')?JSON.parse(source.trimStart().slice('/* OAS_QUERY_METADATA'.length).split('*/')[0]):{};
  const cases=metadata.acceptance_cases||task.acceptance_cases;
  if(!inputFile&&(!Array.isArray(cases)||cases.length<3||!cases.some(c=>c.expected==='unsupported')||cases.filter(c=>c.expected==='ready').length<2))throw Error('Supply a frozen acceptance plan with two different supported targets and an unsupported case.');
  if(!inputFile)for(const tag of task.required_coverage||[])if(!cases.some(c=>c.covers?.includes(tag)))throw Error('Acceptance plan is missing coverage: '+tag);
  const samples=inputFile?[JSON.parse(await readFile(inputFile,'utf8'))]:cases.map(c=>c.query);
  if(!samples?.length)throw Error('Add at least two different natural-language sample_queries to the temporary task before complete-chain acceptance. Parameter-only inputs are development diagnostics.');
  if(!inputFile&&(samples.length<2||new Set(samples).size<2||samples.some(q=>typeof q!=='string'||!q.trim())))throw Error('Natural-language acceptance needs two different questions.');
  const first=cases?.find(c=>c.expected==='ready');
  const inputs=inputFile?samples:[...samples,first.query];
  const expected=inputFile?[]:[...cases,first];
  const hash=createHash('sha256').update(source).digest('hex');
  const directory=resolve('node-results-'+new Date().toISOString().replace(/[:.]/g,'-'));
  await mkdir(directory);
  for(const [index,input] of inputs.entries()){
    const started=Date.now();deadline=started+120000;
    let job=null,clientError;
    try{
      const local=new Date(),offset=-local.getTimezoneOffset(),shifted=new Date(local.getTime()+offset*60000);
      const current_time=shifted.toISOString().slice(0,-1)+(offset<0?'-':'+')+String(Math.floor(Math.abs(offset)/60)).padStart(2,'0')+':'+String(Math.abs(offset)%60).padStart(2,'0');
      job=(await request(task.test_path,{method:'POST',body:JSON.stringify({source,current_time,...(typeof input==='string'?{query:input}:{parameters:input}),expected_version:task.resource_version})})).data;
      activeJob=job.id;
      while(['pending','running'].includes(job.state)){
        if(Date.now()>=deadline)throw Error('Total node test deadline reached.');
        await new Promise(done=>setTimeout(done,350));
        job=(await request(task.task_path+'/'+encodeURIComponent(job.id))).data;
      }
      activeJob=null;
    }catch(error){clientError=String(error.message).slice(0,1500);}
    const result={input,expected:expected[index],script_sha256:hash,business_validation:typeof input==='string'?'platform_model_and_author_review':'parameter_debug_only',elapsed_ms:Date.now()-started,client_error:clientError,task:job};
    const prefix=directory+'/'+(index+1);
    await writeFile(prefix+'.json',JSON.stringify(result,null,2)+'\n');
    const runs=job?.result?.queries||[job?.result];
    const docs=runs.flatMap(run=>run?.result?.documents||[]);
    await writeFile(prefix+'.md',docs.map(doc=>doc.markdown).join('\n\n'));
    await writeFile(prefix+'.txt',docs.map(doc=>doc.text).join('\n\n'));
    console.log(JSON.stringify({run:index+1,input,state:clientError?'error':job.state,client_error:clientError,documents:docs.length,elapsed_ms:Date.now()-started,evidence:prefix+'.json'}));
    const semanticError={unsupported:'SITE_QUERY_UNSUPPORTED',ambiguous:'SITE_INPUT_AMBIGUOUS'}[expected[index]?.expected];
    let matched=semanticError?job?.error?.code===semanticError:job?.state==='complete'&&(!expected[index]||job.result.queries?.every(q=>q.node.status===expected[index].expected&&q.result.answer.empty===(expected[index].expected==='empty')));
    if(expected[index]?.parameters)matched&&=job?.result?.queries?.some(q=>Object.entries(expected[index].parameters).every(([key,value])=>q.parameters[key]===value));
    if(clientError||!matched){process.exitCode=1;break;}
  }
}finally{
  if(activeJob)await request(task.task_path+'/'+encodeURIComponent(activeJob),{method:'DELETE'},true).catch(()=>{});
  if(ownsSession)await request('/admin/v1/session',{method:'DELETE'},true).catch(()=>{});
}
