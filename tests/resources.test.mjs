import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,unlinkSync,rmdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as resources from './resources.mjs';
const {cargoJobs,resourceFlags,resourceParent,ensureImageBuilder,verifyBrowserRuntime,verifyDevelopmentRuntime}=resources;

test('owned image builder names cannot select an unbounded or unrelated default builder',()=>{
 assert.equal(resources.builderName('oas-query-natural-private'),'oas-query-natural-private');
 for(const name of ['default','other-builder','oas-../shared','oas-bad name','oas-'+'x'.repeat(80)])assert.throws(()=>resources.builderName(name));
});

test('development and every acceptance service use the shared hard budget without swap',()=>{
 assert.equal(cargoJobs,1);
 for(const role of ['build','api','browser','interactive','db','index','hot','objects','web']){
  const flags=resourceFlags(role);
  assert.ok(flags.includes('--cgroup-parent='+resourceParent));
  const memory=flags.find(x=>x.startsWith('--memory=')).slice('--memory='.length);
  assert.ok(flags.includes('--memory-swap='+memory));
  assert.ok(Number(flags.find(x=>x.startsWith('--cpus=')).slice(7))<=1.5);
  assert.ok(flags.some(x=>x.startsWith('--pids-limit=')));
 }
 assert.throws(()=>resourceFlags('unbounded'));
});

test('a successful BuildKit bootstrap rechecks readiness after a stale inspect timeout',()=>{
 let attempts=0;
 const run=(...args)=>{
  if(args[0]==='buildx')return args.includes('--bootstrap')?(++attempts===1?'Error: context deadline exceeded':'Status: running'):'Name: oas-low-resource';
  return JSON.stringify([{HostConfig:{CgroupParent:resourceParent,Memory:3*1024**3,MemorySwap:3*1024**3,CpuQuota:150000,CpuPeriod:100000}}]);
 };
 ensureImageBuilder(run);
 assert.equal(attempts,2);
});

test('readiness retries never authorize a builder outside the shared resource budget',()=>{
 const run=(...args)=>args[0]==='buildx'?'Status: running':JSON.stringify([{HostConfig:{CgroupParent:'',Memory:0,MemorySwap:0,CpuQuota:0,CpuPeriod:0}}]);
 assert.throws(()=>ensureImageBuilder(run),/resource policy/);
});

test('Firefox has bounded thread headroom and a recovered request cannot hide denied tasks',()=>{
 assert.ok(resourceFlags('browser').includes('--pids-limit=1024'));
 const healthy={current:439,limit:1024,peak:600,denied:0,oom_kill:0,hierarchical_events:true};
 assert.doesNotThrow(()=>verifyBrowserRuntime(healthy));
 assert.throws(()=>verifyBrowserRuntime({...healthy,denied:4}),/task limit/);
 assert.throws(()=>verifyBrowserRuntime({...healthy,oom_kill:1}),/memory limit/);
 assert.throws(()=>verifyBrowserRuntime({...healthy,limit:0}),/PID policy/);
});

test('shared PID event deltas survive browser container restarts without blaming an earlier run',()=>{
 const before={current:300,limit:1536,denied:7,oom_kill:2,hierarchical_events:true};
 const after={...before,current:400,peak:800};
 assert.doesNotThrow(()=>verifyDevelopmentRuntime(before,after));
 assert.throws(()=>verifyDevelopmentRuntime(before,{...after,denied:8}),/task limit/);
 assert.throws(()=>verifyDevelopmentRuntime(before,{...after,oom_kill:3}),/memory limit/);
 assert.doesNotThrow(()=>verifyDevelopmentRuntime({...before,hierarchical_events:false},{...after,hierarchical_events:false}));
});

test('older local-only PID counters never claim descendant coverage based on missing mount flags',()=>{
 const raw={current:400,limit:1024,denied:0,oom_kill:0,local_events:false,mount_local_events:false,cgroup_inode:'123'};
 const read=extra=>resources.readBrowserRuntime('mock',()=>JSON.stringify({...raw,...extra}));
 assert.equal(read({}).hierarchical_events,false);
 assert.equal(read({local_events:true}).hierarchical_events,true);
 assert.equal(read({local_events:true,mount_local_events:true}).hierarchical_events,false);
});

test('a new browser incarnation cannot overwrite denied-task evidence captured before removal',()=>{
 const directory=mkdtempSync(join(tmpdir(),'oas-runtime-')),file=join(directory,'events.jsonl');
 const healthy={current:400,limit:1024,peak:600,denied:0,oom_kill:0,hierarchical_events:false,cgroup_inode:'new'};
 try{
  assert.throws(()=>resources.recordBrowserRuntime('worker','before-remove',{file,suite:'lifecycle',read:()=>({...healthy,cgroup_inode:'old',denied:4})}),/task limit/);
  resources.recordBrowserRuntime('worker','suite-end',{file,suite:'lifecycle',read:()=>healthy});
  const rows=readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line));
  assert.deepEqual(rows.map(row=>[row.container,row.event,row.cgroup_inode,row.denied]),[['worker','before-remove','old',4],['worker','suite-end','new',0]]);
 }finally{try{if(existsSync(file))unlinkSync(file);}finally{rmdirSync(directory);}}
});

test('a resource failure is recorded without replacing the original failed suite',async()=>{
 const businessError=Error('original suite failure'),resourceError=Error('task limit'),reported=[];
 await assert.rejects(resources.withRuntimeVerification(async()=>{throw businessError;},async()=>{throw resourceError;},error=>reported.push(error)),error=>error===businessError);
 assert.deepEqual(reported,[resourceError]);
 await assert.rejects(resources.withRuntimeVerification(async()=>{},async()=>{throw resourceError;}),error=>error===resourceError);
 assert.equal(await resources.withRuntimeVerification(async()=>42,async()=>{}),42);
});
