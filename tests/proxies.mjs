import net from 'node:net';
import https from 'node:https';
import {Transform} from 'node:stream';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
function waitForData(socket){
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{
      socket.off('readable',readable);socket.off('end',closed);
      socket.off('close',closed);socket.off('error',error);
    };
    const readable=()=>{cleanup();resolve();};
    const error=cause=>{cleanup();reject(cause);};
    const closed=()=>error(new Error('Connection ended before the SOCKS field was complete'));
    socket.once('readable',readable);socket.once('end',closed);
    socket.once('close',closed);socket.once('error',error);
  });
}

export async function readProxyBytes(socket,n){
  const bytes=Buffer.alloc(n);
  let offset=0;
  while(offset<n){
    const remaining=n-offset;
    // Consume a partial field before waiting again. A 'readable' event does
    // not guarantee that an entire field arrived in one TCP packet.
    const chunk=socket.read(Math.min(socket.readableLength||remaining,remaining));
    if(chunk!==null){offset+=chunk.copy(bytes,offset);continue;}
    if(socket.errored)throw socket.errored;
    if(socket.destroyed||socket.readableEnded)throw new Error('Connection ended before the SOCKS field was complete');
    await waitForData(socket);
  }
  return bytes;
}

export function tunnel(socket,remote,label,head=Buffer.alloc(0)){
  let prefix=Buffer.alloc(0);
  const marked=new Transform({
    transform(chunk,_encoding,done){
      if(prefix===null)return done(null,chunk);
      const data=prefix.length?Buffer.concat([prefix,chunk]):chunk;
      // A CONNECT tunnel may carry TLS records. Preserve encrypted bytes; the
      // local target records the connected proxy through its source port.
      if(data[0]===0x16){prefix=null;return done(null,data);}
      const at=data.indexOf('\r\n\r\n');
      if(at<0){
        if(data.length>16384)return done(new Error('Fixture HTTP headers exceeded their limit'));
        prefix=data;return done();
      }
      if(at+4>16384)return done(new Error('Fixture HTTP headers exceeded their limit'));
      prefix=null;
      this.push(data.subarray(0,at));
      this.push('\r\nX-OAS-Fixture-Egress: '+label+'\r\n\r\n');
      done(null,data.subarray(at+4));
    },
    flush(done){done(prefix===null?null:new Error('Incomplete fixture HTTP headers'));}
  });
  const abort=()=>{marked.destroy();socket.destroy();remote.destroy();};
  for(const side of [socket,remote]){
    side.once('error',abort);
    side.once('close',()=>{
      // A clean EOF is already relayed by pipe(). Let the peer finish flushing.
      if(!side.readableEnded||!side.writableFinished)abort();
    });
  }
  marked.once('error',abort);
  if(socket.destroyed||remote.destroyed){abort();return;}
  remote.pipe(socket);
  marked.pipe(remote);
  if(head.length)marked.write(head);
  socket.pipe(marked);
  socket.resume();
}
export async function proxies(){
  const owned=new Set();
  const socksClients=new Set();
  let closing=false;
  const track=socket=>{
    owned.add(socket);socket.once('close',()=>owned.delete(socket));
    if(closing)socket.destroy();
    return socket;
  };
  const connect=(host,port)=>new Promise((resolve,reject)=>{
    if(closing){reject(new Error('Fixture proxy is closing'));return;}
    const socket=track(net.connect({host,port,allowHalfOpen:true}));
    const cleanup=()=>{
      socket.off('connect',connected);socket.off('error',failed);socket.off('close',closed);
    };
    const connected=()=>{cleanup();resolve(socket);};
    const failed=error=>{cleanup();reject(error);};
    const closed=()=>failed(socket.errored||new Error('Fixture connection closed'));
    socket.once('connect',connected);socket.once('error',failed);socket.once('close',closed);
  });
  const count={socks:0,https:0},egressPorts=new Map();
  const socks=net.createServer({allowHalfOpen:true},async socket=>{
    socksClients.add(socket);socket.once('close',()=>socksClients.delete(socket));
    track(socket);
    socket.on('error',()=>{});
    try{
      const read=n=>readProxyBytes(socket,n);const header=await read(2);await read(header[1]);socket.write(Buffer.from([5,2]));
      const auth=await read(2),username=(await read(auth[1])).toString(),len=await read(1),password=(await read(len[0])).toString();
      socket.write(Buffer.from([1,username==='sample'&&password==='sample-password'?0:1]));
      if(username!=='sample'||password!=='sample-password')return socket.end();
      const command=await read(4);let host;
      if(command[3]===3){const size=await read(1);host=(await read(size[0])).toString();}
      else if(command[3]===1)host=[...(await read(4))].join('.');
      else throw Error('unsupported address');
      const port=(await read(2)).readUInt16BE();
      if(host!=='host.docker.internal')throw Error('fixture destination only');
      const remote=await connect('127.0.0.1',port),peerPort=remote.localPort;egressPorts.set(peerPort,'socks');remote.once('close',()=>egressPorts.delete(peerPort));count.socks++;socket.write(Buffer.from([5,0,0,1,127,0,0,1,0,0]));tunnel(socket,remote,'socks');
    }catch{socket.end();}
  });
  const secure=https.createServer({key:readFileSync(resolve(process.env.OAS_PROXY_FIXTURE_DIR||'artifacts','proxy-key.pem')),cert:readFileSync(resolve(process.env.OAS_PROXY_FIXTURE_DIR||'artifacts','proxy-cert.pem'))});
  secure.on('connection',track);
  secure.on('tlsClientError',error=>{console.error('Fixture TLS handshake:',error.message)});
  secure.on('connect',async(req,socket,head)=>{
    socket.on('error',()=>{});
    try{
      if(req.headers['proxy-authorization']!=='Basic '+Buffer.from('sample:sample-password').toString('base64')){socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');return;}
      const[host,port]=req.url.split(':');if(host!=='host.docker.internal')throw Error('fixture destination only');
      const remote=await connect('127.0.0.1',Number(port)),peerPort=remote.localPort;egressPorts.set(peerPort,'https');remote.once('close',()=>egressPorts.delete(peerPort));count.https++;socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');tunnel(socket,remote,'https',head);
    }catch{socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');}
  });
  await Promise.all([new Promise(r=>socks.listen(18781,'0.0.0.0',r)),new Promise(r=>secure.listen(18782,'0.0.0.0',r))]);
  return {count,egressPorts,stopSocks(){socks.close();for(const socket of socksClients)socket.destroy();},close(){closing=true;socks.close();secure.close();for(const socket of owned)socket.destroy();}};
}
