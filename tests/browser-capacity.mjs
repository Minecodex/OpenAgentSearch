// Real worker latency/resource evidence. Run serially against baseline/new images.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fixture} from './fixture.mjs';
import {configureResourceGroup,resourceFlags,readBrowserRuntime,verifyBrowserRuntime} from './resources.mjs';
const exec=promisify(execFile),name='oas-capacity-'+randomUUID().slice(0,8),key=randomUUID();
const docker=async(...args)=>(await exec('docker',args,{timeout:30000,maxBuffer:3*1024*1024})).stdout.trim();
const image=process.env.OAS_BENCH_IMAGE||process.env.OAS_TEST_BROWSER_IMAGE,slots=Number(process.env.OAS_BENCH_SLOTS||2),cpu=process.env.OAS_BENCH_CPU||'1.5',memory=process.env.OAS_BENCH_MEMORY||'2g';
if(!image)throw Error('OAS_BENCH_IMAGE is required');
const report={image,slots,cpu,memory,samples:[],started_at:new Date().toISOString()};
let site,base,started=false;
async function command(job,action,fields={}){
 const r=await fetch(base+'/internal/jobs',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({...job,action,...fields}),signal:AbortSignal.timeout(35000)});
 const value=await r.json();if(!r.ok)throw Error(action+': '+JSON.stringify(value));return value;
}
try{
 configureResourceGroup();site=await fixture();
 await docker('run','-d','--name',name,...resourceFlags('browser'),'--cpus='+cpu,'--memory='+memory,'--memory-swap='+memory,'--shm-size=256m','--add-host','host.docker.internal:host-gateway','-p','127.0.0.1::8090','-e','OAS_NATIVE_DEBUG='+(process.env.OAS_BENCH_DEBUG||'0'),'-e','OAS_WORKER_KEY='+key,'-e','POD_UID='+name,'-e','OAS_WORKER_SLOTS='+slots,'-e','OAS_WORKER_ROLE=shared','-e','OAS_EGRESS_ALLOW_HOSTS=host.docker.internal',image);started=true;
 base='http://'+await docker('port',name,'8090/tcp');
 for(let i=0;i<100;i++){try{if((await fetch(base+'/health/ready')).ok)break;}catch{}if(i===99)throw Error('worker not ready');await delay(150);}
 const jobs=Array.from({length:slots},()=>({job_id:randomUUID(),request_id:randomUUID(),owner:'capacity-proof',pod_uid:name,deadline_ms:30000}));
 const cold=performance.now();await Promise.all(jobs.map(job=>command(job,'open')));report.cold_open_ms=performance.now()-cold;
 for(let round=0;round<5;round++){
  const elapsed=await Promise.all(jobs.map(async job=>{const begin=performance.now();const value=await command(job,'extract',{url:'http://host.docker.internal:18780/article'});if(!value.body?.includes('Rainfall'))throw Error('missing article');return performance.now()-begin;}));
  report.samples.push({round,elapsed_ms:elapsed});
 }
 report.memory_peak_bytes=Number(await docker('exec',name,'cat','/sys/fs/cgroup/memory.peak'));
 report.cpu_stat=await docker('exec',name,'cat','/sys/fs/cgroup/cpu.stat');
 report.stats=await docker('stats','--no-stream','--format','{{json .}}',name);
 report.runtime=readBrowserRuntime(name);verifyBrowserRuntime(report.runtime);
 await Promise.all(jobs.map(job=>command(job,'close')));report.ready=await(await fetch(base+'/health/ready')).json();report.passed=true;
}catch(error){report.passed=false;report.error=error.stack;process.exitCode=1;}
finally{
 if(started){try{report.runtime??=readBrowserRuntime(name);}catch(error){report.runtime_error=error.message;}finally{const logs=await exec('docker',['logs',name],{timeout:30000,maxBuffer:4*1024*1024}).catch(()=>({stdout:'',stderr:''}));report.logs=logs.stdout+'\n'+logs.stderr;await docker('rm','-f',name);}}
 site?.closeAllConnections();await new Promise(yes=>site?site.close(yes):yes());
 const times=report.samples.slice(1).flatMap(s=>s.elapsed_ms).sort((a,b)=>a-b);report.median_ms=times[Math.floor(times.length/2)];report.p95_ms=times[Math.min(times.length-1,Math.floor(times.length*.95))];
 await mkdir('artifacts/browser-refactor',{recursive:true});const file=process.env.OAS_BENCH_REPORT||'artifacts/browser-refactor/capacity.json';await writeFile(file,JSON.stringify(report,null,2));console.log(JSON.stringify({...report,logs:undefined},null,2));
}
