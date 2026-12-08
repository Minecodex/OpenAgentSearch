import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../apps/browser-worker/src/native/background.js',import.meta.url),'utf8');
function fixture(deferred=false){
 const tabs=new Map([[1,{id:1,cookieStoreId:'owned',url:'about:blank'}],[2,{id:2,cookieStoreId:'other',url:'about:blank'}]]),identities=new Set(['owned','other']),removed=[],captures=new Map(),routes=new Map();
 let nextTab=10,nextStore=1,release;const gate=new Promise(yes=>{release=yes;});
 const browser={runtime:{getURL:p=>'moz-extension://test/'+p,connectNative:()=>({onMessage:{addListener(){}}})},
  tabs:{query:async filter=>[...tabs.values()].filter(t=>!filter.cookieStoreId||t.cookieStoreId===filter.cookieStoreId),remove:async ids=>{for(const id of Array.isArray(ids)?ids:[ids])tabs.delete(id);},
   create:async args=>{const tab={id:nextTab++,...args};tabs.set(tab.id,tab);return tab;},get:async id=>tabs.get(id),
   update:async(id,args)=>{Object.assign(tabs.get(id),args);Object.assign(captures.get(id),{status:200,url:args.url});},
   sendMessage:async id=>({webdriver:false,page_webdriver:false,ready:'complete',document_uri:tabs.get(id).url,url:tabs.get(id).url})},
  contextualIdentities:{create:async()=>{if(deferred)await gate;const cookieStoreId='reader-'+nextStore++;identities.add(cookieStoreId);return {cookieStoreId};},
   remove:async store=>{assert.equal([...tabs.values()].filter(t=>t.cookieStoreId===store).length,0,'close owned tabs before removing their identity');identities.delete(store);removed.push(store);}},
 };
 const route={port:3000,key:'owned-context',active:true};routes.set('owned',route);
 const context=vm.createContext({browser,URL,Map,Set,console,OAS_NATIVE_DEBUG:false,oasSlotRoutes:routes,pageCaptures:captures,pause:async()=>{},normalizedURL:s=>s,
  startCapture:id=>{const state={};captures.set(id,state);return state;}});
 vm.runInContext(source,context);
 const controller=vm.runInContext('oasController',context)('owned',route);
 return {controller,tabs,identities,removed,routes,release};
}
const command=op=>({op,args:{url:'https://fixture.test/article'},expires:Date.now()+2000});

test('reader and primary retirement explicitly close all owned tabs and leave another slot untouched',async()=>{
 const f=fixture(),opened=await f.controller.run(command('open_reader'));
 const store=f.tabs.get(opened.tab).cookieStoreId;
 f.tabs.set(99,{id:99,cookieStoreId:store,url:'https://fixture.test/popup'});
 f.controller.setActive(false);assert.equal(f.routes.get(store).active,false);f.controller.setActive(true);
 await Promise.all([f.controller.run(command('close_readers')),f.controller.run(command('close_readers'))]);
 assert.equal(f.controller.readerCount,0);assert.equal(f.removed.filter(s=>s===store).length,1);assert.equal(f.tabs.size,2);
 await Promise.all([f.controller.close(),f.controller.close()]);
 assert.deepEqual([...f.tabs.keys()],[2]);assert.deepEqual([...f.identities],['other']);assert.equal(f.removed.filter(s=>s==='owned').length,1);
});

test('retiring a context waits for a pending reader creation and closes its late tab',async()=>{
 const f=fixture(true),opening=f.controller.run(command('open_reader'));
 const rejection=assert.rejects(opening,/BROWSER_FAILED/);let closed=false;
 const closing=f.controller.close().then(()=>{closed=true;});await Promise.resolve();assert.equal(closed,false);
 f.release();await closing;await rejection;
 assert.deepEqual([...f.tabs.keys()],[2]);assert.deepEqual([...f.identities],['other']);assert.equal(f.controller.readerCount,0);
});
