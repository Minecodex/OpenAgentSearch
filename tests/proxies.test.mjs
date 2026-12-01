import {test} from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {readProxyBytes,tunnel} from './proxies.mjs';

async function socketPair(){
  const server=net.createServer({allowHalfOpen:true});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const accepted=once(server,'connection');
  const client=net.connect({host:'127.0.0.1',port:server.address().port,allowHalfOpen:true});
  try{
    await once(client,'connect');
    const [peer]=await accepted;
    return [client,peer];
  }finally{server.close();}
}

async function fragmentedHandshake(){
  const [client,socket]=await socketPair();
  try{
    const pending=readProxyBytes(socket,2);
    client.write(Buffer.from([5]));
    // The first fragment must let the event loop process the remaining bytes.
    setTimeout(()=>client.write(Buffer.from([1,2,9,8])),25);
    const header=await pending;
    assert.deepEqual(header,Buffer.from([5,1]));
    assert.deepEqual(await readProxyBytes(socket,header[1]),Buffer.from([2]));
    assert.deepEqual(await readProxyBytes(socket,2),Buffer.from([9,8]));
    assert.equal(socket.listenerCount('readable'),0);
  }finally{client.destroy();socket.destroy();}
}

function incoming(socket){
  return new Promise((resolve,reject)=>{
    const chunks=[];
    socket.on('data',chunk=>chunks.push(chunk));
    socket.once('end',()=>resolve(Buffer.concat(chunks)));
    socket.once('error',reject);
  });
}

if(process.argv[2]==='--fragmented-handshake'){
  await fragmentedHandshake();
}else{
  test('fragmented SOCKS fields leave the event loop and following field usable',async()=>{
    // An event-loop stall also starves timers in the affected process.
    await promisify(execFile)(process.execPath,[fileURLToPath(import.meta.url),'--fragmented-handshake'],
      {timeout:3000,killSignal:'SIGKILL',windowsHide:true});
  });

  test('an incomplete SOCKS field rejects on EOF or reset and releases its temporary listeners',{timeout:2000},async()=>{
    for(const failure of ['end','reset']){
      const [client,socket]=await socketPair();
      try{
        const events=['readable','end','close','error'];
        const before=events.map(event=>socket.listenerCount(event));
        const result=readProxyBytes(socket,3);
        if(failure==='end')client.end(Buffer.from([5]));
        else client.resetAndDestroy();
        await assert.rejects(result);
        for(let i=0;i<events.length;i++)assert.ok(socket.listenerCount(events[i])<=before[i],events[i]);
      }finally{client.destroy();socket.destroy();}
    }
  });

  test('an explicitly paused tunnel forwards one marked HTTP header and the complete binary body across half-close',{timeout:2000},async t=>{
    const [client,socket]=await socketPair(),[remote,origin]=await socketPair();
    t.after(()=>{for(const s of [client,socket,remote,origin])s.destroy();});
    socket.pause();
    const request=incoming(origin),response=incoming(client);
    const body=Buffer.from([0,255,13,10,13,10,128]);
    tunnel(socket,remote,'socks');
    client.write('POST /rain HTTP/1.1\r\nContent-Length: 7\r');
    client.end(Buffer.concat([Buffer.from('\n\r\n'),body]));
    assert.deepEqual(await request,Buffer.concat([Buffer.from('POST /rain HTTP/1.1\r\nContent-Length: 7\r\nX-OAS-Fixture-Egress: socks\r\n\r\n'),body]));
    const reply=Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\n\r\n'),Buffer.alloc(128*1024,0xa5)]);
    origin.end(reply);
    assert.deepEqual(await response,reply);
  });

  test('an upstream TCP reset closes a client still waiting for its response',{timeout:2000},async t=>{
    const [client,socket]=await socketPair(),[remote,origin]=await socketPair();
    t.after(()=>{for(const s of [client,socket,remote,origin])s.destroy();});
    client.on('error',()=>{});client.once('end',()=>client.end());client.resume();
    const closed=new Promise(resolve=>client.once('close',resolve));
    const submitted=once(origin,'data');
    tunnel(socket,remote,'https',Buffer.from('GET /held HTTP/1.1\r\n\r\n'));
    await submitted;origin.resetAndDestroy();
    await closed;
  });

  test('HTTPS CONNECT head bytes and the subsequent stream retain their order',{timeout:2000},async t=>{
    const [client,socket]=await socketPair(),[remote,origin]=await socketPair();
    t.after(()=>{for(const s of [client,socket,remote,origin])s.destroy();});
    const request=incoming(origin);
    const head=Buffer.from('POST /head HTTP/1.1\r\nContent-Length: 5\r\n\r\nA');
    tunnel(socket,remote,'https',head);
    client.end(Buffer.from([0,13,10,255]));
    assert.deepEqual(await request,Buffer.concat([
      Buffer.from('POST /head HTTP/1.1\r\nContent-Length: 5\r\nX-OAS-Fixture-Egress: https\r\n\r\nA'),
      Buffer.from([0,13,10,255])
    ]));
    origin.end();
  });
}
