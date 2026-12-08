import https from 'node:https';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
export async function isolationFixture(outlets){
 const directory=process.env.OAS_PROXY_FIXTURE_DIR,records=[],reports=new Map(),pending=new Map(),streams=new Set();
 const server=https.createServer({key:await readFile(resolve(directory,'proxy-key.pem')),cert:await readFile(resolve(directory,'proxy-cert.pem'))},async(req,res)=>{
  const url=new URL(req.url,'https://host.docker.internal:18784'),token=url.searchParams.get('token');records.push({token,path:url.pathname,egress:outlets.egressPorts.get(req.socket.remotePort)});res.setHeader('Cache-Control','no-store');
  if(url.pathname==='/done'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);reports.set(token,JSON.parse(Buffer.concat(chunks)));res.end('recorded');const opened=pending.get(token);if(opened){clearTimeout(opened.timer);opened.res.end();pending.delete(token);}return;
  }
  if(url.pathname==='/stream'){res.writeHead(200,{'Content-Type':'text/plain'});res.write('ready');streams.add(token);res.once('close',()=>streams.delete(token));return;}
  if(url.pathname==='/worker.js'){res.writeHead(200,{'Content-Type':'application/javascript'});res.end('fetch("/resource?kind=worker&token='+encodeURIComponent(token)+'").then(r=>r.text()).then(value=>postMessage(value));');return;}
  if(url.pathname==='/sw.js'){res.writeHead(200,{'Content-Type':'application/javascript','Service-Worker-Allowed':'/'});res.end('self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));self.addEventListener("message",e=>e.waitUntil(fetch("/resource?kind=service&token='+encodeURIComponent(token)+'").then(r=>r.text()).then(value=>e.ports[0].postMessage(value))));');return;}
  if(url.pathname==='/iframe'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<script>fetch("/resource?kind=iframe&token='+encodeURIComponent(token)+'").then(r=>r.text()).then(value=>parent.postMessage({token:'+JSON.stringify(token)+',value},"*"));</script>');return;}
  if(url.pathname==='/resource'){res.end('routed');return;}
  if(url.pathname!=='/isolation'){res.writeHead(404);res.end();return;}
  res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'});
  const timer=setTimeout(()=>{pending.delete(token);res.end();},18000);pending.set(token,{res,timer});
  res.write(`<!doctype html><html><head><title>Isolated slot</title></head><body><article><h1>Shared isolation proof</h1><p>Slot ${token} verifies independent state and routed resources.</p></article><script>
  (async()=>{const token=${JSON.stringify(token)},proof={token};try{
   proof.cookie=document.cookie;proof.local=localStorage.getItem('canary');proof.session=sessionStorage.getItem('canary');
   const db=await new Promise((yes,no)=>{const r=indexedDB.open('oas-state',1);r.onupgradeneeded=()=>r.result.createObjectStore('values');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});
   proof.indexed=await new Promise((yes,no)=>{const r=db.transaction('values').objectStore('values').get('canary');r.onsuccess=()=>yes(r.result??null);r.onerror=()=>no(r.error);});
   document.cookie='canary='+token+'; Path=/; Secure; SameSite=Lax';localStorage.setItem('canary',token);sessionStorage.setItem('canary',token);
   await new Promise((yes,no)=>{const tx=db.transaction('values','readwrite');tx.objectStore('values').put(token,'canary');tx.oncomplete=yes;tx.onerror=()=>no(tx.error);});
   await fetch('/resource?kind=main&token='+token);
   const frame=new Promise(yes=>addEventListener('message',e=>{if(e.data?.token===token)yes(e.data.value);}));const iframe=document.createElement('iframe');iframe.src='/iframe?token='+token;document.body.append(iframe);proof.iframe=await frame;
   const worker=new Worker('/worker.js?token='+token);proof.worker=await new Promise((yes,no)=>{worker.onmessage=e=>yes(e.data);worker.onerror=no;});worker.terminate();
   const registration=await navigator.serviceWorker.register('/sw.js?token='+token);await navigator.serviceWorker.ready;
   proof.service=await new Promise(yes=>{const channel=new MessageChannel();channel.port1.onmessage=e=>yes(e.data);registration.active.postMessage('fetch',[channel.port2]);});await registration.unregister();
   await fetch('/stream?token='+token);const stored=await new Promise((yes,no)=>{const r=db.transaction('values').objectStore('values').get('canary');r.onsuccess=()=>yes(r.result);r.onerror=()=>no(r.error);});proof.retained=stored===token&&localStorage.getItem('canary')===token&&sessionStorage.getItem('canary')===token&&document.cookie.includes('canary='+token);db.close();
  }catch(error){proof.error=String(error);}await fetch('/done?token='+token,{method:'POST',body:JSON.stringify(proof)});})();
  </script></body></html>`);
 });await new Promise(yes=>server.listen(18784,'0.0.0.0',yes));
 return {records,reports,streams,close(){for(const {res,timer}of pending.values()){clearTimeout(timer);res.destroy();}server.closeAllConnections();return new Promise(yes=>server.close(yes));}};
}
