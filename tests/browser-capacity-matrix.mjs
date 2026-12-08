import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const exec=promisify(execFile),docker=async(...args)=>(await exec('docker',args,{timeout:30000})).stdout.trim();
const names=[process.env.OAS_TEST_SERVER,process.env.OAS_TEST_BROWSER,process.env.OAS_TEST_INTERACTIVE_BROWSER].filter(Boolean),paused=[];
const cases=[['six-1.5cpu-2g',6,'1.5','2g'],['six-1cpu-2g',6,'1','2g'],['six-1cpu-1g',6,'1','1g'],['two-1.5cpu-2g',2,'1.5','2g']];
const reports=[];
try{
 for(const name of names){assert.match(name,/^oas-local-[a-f0-9]{8}-(?:api|browser|interactive)$/);const item=JSON.parse(await docker('inspect',name))[0];assert.equal(item.Config.Labels['oas.test.run'],name.replace(/-(?:api|browser|interactive)$/,''));await docker('pause',name);paused.push(name);}
 for(const [id,slots,cpu,memory]of cases){const path=resolve('artifacts/browser-refactor/'+id+'.json');await exec(process.execPath,['tests/browser-capacity.mjs'],{timeout:180000,maxBuffer:3*1024*1024,env:{...process.env,OAS_BENCH_IMAGE:process.env.OAS_TEST_BROWSER_IMAGE,OAS_BENCH_SLOTS:String(slots),OAS_BENCH_CPU:cpu,OAS_BENCH_MEMORY:memory,OAS_BENCH_REPORT:path}});const report=JSON.parse(await readFile(path,'utf8'));assert.equal(report.passed,true,report.error);reports.push(report);}
}finally{for(const name of paused.reverse())await docker('unpause',name);}
await mkdir('artifacts/browser-refactor',{recursive:true});await writeFile('artifacts/browser-refactor/capacity-matrix.json',JSON.stringify(reports,null,2));
console.log(JSON.stringify(reports.map(({slots,cpu,memory,median_ms,p95_ms,memory_peak_bytes,runtime})=>({slots,cpu,memory,median_ms,p95_ms,memory_peak_bytes,pid_peak:runtime.peak})),null,2));
