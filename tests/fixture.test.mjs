import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.mjs';

test('releasing a held URL also releases later navigation retries for that URL',async t=>{
 const server=await fixture(0),base='http://127.0.0.1:'+server.address().port;
 t.after(()=>{for(const release of server.held||[])release();server.closeAllConnections();server.close();});
 const first=fetch(base+'/hold-article?first',{signal:AbortSignal.timeout(3000)});
 for(let i=0;i<100&&!server.held?.length;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(server.held.length,1);server.held[0]();server.held=[];
 assert.equal((await first).status,200);
 assert.equal((await fetch(base+'/hold-article?first',{signal:AbortSignal.timeout(1000)})).status,200);
 assert.equal(server.held.length,0);
 const next=fetch(base+'/hold-article?different',{signal:AbortSignal.timeout(3000)});
 for(let i=0;i<100&&!server.held.length;i++)await new Promise(r=>setTimeout(r,5));
 assert.equal(server.held.length,1);server.held[0]();assert.equal((await next).status,200);
});
