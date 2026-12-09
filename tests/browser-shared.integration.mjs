import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {writeFile,mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {fixture} from './fixture.mjs';
import {proxies} from './proxies.mjs';
import {isolationFixture} from './shared-isolation-fixture.mjs';
import {configureResourceGroup,resourceFlags,recordBrowserRuntime} from './resources.mjs';
const exec=promisify(execFile),docker=async(...args)=>(await exec('docker',args,{timeout:30000,maxBuffer:3*1024*1024})).stdout.trim();
async function parents(name){const raw=await docker('exec',name,'sh','-c','cat /proc/[0-9]*/stat 2>/dev/null || :');return raw.split('\n').flatMap(line=>{const m=/^(\d+) \((.*)\) (\S) (\d+) (\d+) /.exec(line);return m?[{pid:m[1],name:m[2],state:m[3],group:m[5]}]:[];});}

test('one real Firefox multiplexes six proxy-bound slots and cancels openings without leaking contexts',{timeout:150000},async t=>{
 configureResourceGroup();await mkdir('artifacts/browser-refactor',{recursive:true});const site=await fixture();
 const transfers=[],commands=[];
 site.on('request',(request,response)=>{const row={url:request.url,egress:request.headers['x-oas-fixture-egress'],received_at:Date.now()};transfers.push(row);response.once('finish',()=>{row.finished_at=Date.now();row.bytes_written=response.socket?.bytesWritten;});response.once('close',()=>{row.closed_at=Date.now();row.complete=response.writableFinished;});});
 t.after(()=>writeFile('artifacts/browser-refactor/shared-network.json',JSON.stringify({transfers,commands,requests:site.requests},null,2)));
 t.after(()=>{site.closeAllConnections();return new Promise(yes=>site.close(yes));});
 const outlets=await proxies();t.after(()=>outlets.close());
 const isolated=await isolationFixture(outlets);t.after(()=>isolated.close());
 const name='oas-shared-'+randomUUID().slice(0,8),key=randomUUID(),image=process.env.OAS_TEST_BROWSER_IMAGE;assert.ok(image);
 const ca=resolve(process.env.OAS_PROXY_FIXTURE_DIR||'artifacts','proxy-ca-cert.pem');
 await docker('run','-d','--name',name,...resourceFlags('browser'),'--shm-size=256m','--add-host','host.docker.internal:host-gateway','-p','127.0.0.1::8090','-v',ca+':/app/test-ca.pem:ro','-e','SSL_CERT_FILE=/app/test-ca.pem','-e','OAS_NATIVE_DEBUG=1','-e','OAS_WORKER_KEY='+key,'-e','POD_UID='+name,'-e','OAS_WORKER_ROLE=shared','-e','OAS_WORKER_SLOTS=6','-e','OAS_EGRESS_ALLOW_HOSTS=host.docker.internal',image);
 t.after(async()=>{try{recordBrowserRuntime(name,'before-remove');}finally{const logs=await exec('docker',['logs',name],{timeout:30000,maxBuffer:4*1024*1024});await writeFile('artifacts/browser-refactor/shared-worker.log',logs.stdout+'\n'+logs.stderr);await docker('rm','-fv',name);}});
 const base='http://'+await docker('port',name,'8090/tcp');
 const ready=async()=>(await fetch(base+'/health/ready',{signal:AbortSignal.timeout(2000)})).json();
 for(let i=0;i<120;i++){try{if((await ready()).status==='ready')break;}catch{}if(i===119)assert.fail('shared worker not ready');await delay(150);}
 const job=()=>({job_id:randomUUID(),request_id:randomUUID(),owner:'shared-e2e',pod_uid:name,deadline_ms:30000});
 async function command(job,action,extra={}){const started=Date.now();const r=await fetch(base+'/internal/jobs',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({...job,deadline_ms:action==='open'?120000:30000,action,...extra}),signal:AbortSignal.timeout(35000)});const value=await r.json();commands.push({job_id:job.job_id,action,url:extra.url,started_at:started,elapsed_ms:Date.now()-started,status:r.status,...(!r.ok?{error:value}:{})});return {status:r.status,value};}
 const proxy=scheme=>({id:scheme,version:1,scheme,host:'host.docker.internal',port:scheme==='socks5'?18781:18782,auth_mode:'password',secret:{username:'sample',password:'sample-password'}});
 const jobs=Array.from({length:6},job);
 await Promise.all(jobs.map(async(j,i)=>assert.equal((await command(j,'open',{proxy:proxy(i%2?'https':'socks5')})).value.opened,true)));
 const initial=await ready();assert.equal(initial.browser_instances,1);assert.equal(initial.contexts.contexts,6);assert.equal(initial.free_slots,0);
 const original=(await parents(name)).filter(p=>p.name==='firefox-esr'&&p.pid===p.group);assert.equal(original.length,1);
 const inventory=async()=>{const response=await fetch(base+'/internal/browser',{headers:{Authorization:'Bearer '+key}});assert.equal(response.status,200);return response.json();};
 for(let round=0;round<8;round++){
  await Promise.all(jobs.map(async(j,i)=>{const result=await command(j,'extract',{url:'http://host.docker.internal:18780/article?slot='+i+'&round='+round});assert.equal(result.status,200,JSON.stringify(result.value));assert.match(result.value.body,/Rainfall measurements/);assert.equal(result.value._egress.proxy_connected,true);}));
  assert.equal((await inventory()).scoped_tabs,0,'reader cleanup must close actual tabs, not just remove identities');
 }
 await Promise.all(jobs.map(async(j,i)=>{const r=await command(j,'extract',{url:'https://host.docker.internal:18784/isolation?token='+i});assert.equal(r.status,200,JSON.stringify(r.value));}));
 for(let i=0;i<6;i++){
  const report=isolated.reports.get(String(i));assert.ok(report,JSON.stringify([...isolated.reports]));assert.equal(report.error,undefined);assert.equal(report.cookie,'');assert.equal(report.local,null);assert.equal(report.session,null);assert.equal(report.indexed,null);assert.equal(report.retained,true);
  for(const kind of ['iframe','worker','service'])assert.equal(report[kind],'routed',JSON.stringify(report));
  const rows=isolated.records.filter(r=>r.token===String(i));for(const path of ['/isolation','/resource','/iframe','/worker.js','/sw.js','/stream','/done'])assert.ok(rows.some(r=>r.path===path),path);assert.ok(rows.every(r=>r.egress===(i%2?'https':'socks')),JSON.stringify(rows));
 }
 for(let i=0;i<100&&isolated.streams.size;i++)await delay(25);assert.equal(isolated.streams.size,0,'reader retirement closes long connections');assert.equal((await inventory()).scoped_tabs,0);
 await writeFile('artifacts/browser-refactor/shared-isolation.json',JSON.stringify({reports:[...isolated.reports.values()],requests:isolated.records,rounds:8,inventory:await inventory(),runtime:recordBrowserRuntime(name,'isolation')},null,2));
 assert.ok(outlets.count.socks>0&&outlets.count.https>0);assert.equal((await ready()).contexts.readers,0);
 outlets.stopSocks();
 await Promise.all(jobs.map(async(j,i)=>{const r=await command(j,'extract',{url:'http://host.docker.internal:18780/article?fault='+i});if(i%2)assert.equal(r.status,200,JSON.stringify(r.value));else assert.notEqual(r.status,200);}));
 for(let i=0;i<6;i+=2){assert.equal((await command(jobs[i],'close')).value.closed,true);jobs[i]=job();assert.equal((await command(jobs[i],'open',{proxy:proxy('https')})).value.opened,true);}
 const rebound=await Promise.all(jobs.map((j,i)=>command(j,'extract',{url:'http://host.docker.internal:18780/article?rebound='+i})));
 await writeFile('artifacts/browser-refactor/shared-rebound.json',JSON.stringify({replies:rebound,ready:await ready(),processes:await parents(name),requests:site.requests,runtime:recordBrowserRuntime(name,'rebound')},null,2));
 for(const r of rebound)assert.equal(r.status,200,JSON.stringify(r.value));
 assert.equal((await parents(name)).find(p=>p.pid===original[0].pid)?.state!=='Z',true,'slot rebind must retain the same Firefox');
 await Promise.all(jobs.map(async j=>assert.equal((await command(j,'close')).value.closed,true)));
 const retired=await command(job(),'open',{worker_boot:'retired-runtime'});assert.equal(retired.status,409);assert.equal(retired.value.code,'WORKER_REPLACED');
 const oldGrant=await command(job(),'open',{slot:{expected_generation:0,binding:{id:0,generation:1,pool_id:null,proxy_id:null,proxy_version:null,project_id:'stale'}}});assert.equal(oldGrant.status,409);assert.equal(oldGrant.value.code,'STALE_SLOT');
 for(let cycle=0;cycle<16;cycle++){
  const j=job(),opening=command(j,'open');const cancelled=await command(j,'cancel');await opening;assert.equal(cancelled.value.closed,true);
  const state=await ready();assert.equal(state.free_slots,6);assert.ok(state.contexts.contexts<=6,JSON.stringify(state));assert.equal(state.contexts.readers,0);
 }
 const final=job();assert.equal((await command(final,'open')).value.opened,true);assert.equal((await command(final,'extract',{url:'http://host.docker.internal:18780/article'})).status,200);await command(final,'close');
 const table=await parents(name);assert.ok(!table.some(p=>p.state==='Z'));assert.equal(table.filter(p=>p.name==='firefox-esr'&&p.pid===p.group).length,1);assert.equal((await ready()).free_slots,6);
});
