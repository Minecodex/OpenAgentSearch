import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SiteInputQueue} from '../src/site-input-queue.ts';

test('disconnect invalidates queued secret text and aborts the active request before a new task can send',async()=>{
 const sent=[];let release;
 const queue=new SiteInputQueue(async(value,signal)=>{
  sent.push(value);
  if(sent.length===1)await new Promise(resolve=>{release=resolve;signal.addEventListener('abort',resolve,{once:true});});
 });
 const first=queue.push({kind:'pointer',phase:'down',document_id:'old'});
 const secret=queue.push({kind:'text',text:'private-input-that-must-not-replay',document_id:'old'});
 queue.invalidate();release();await Promise.all([first,secret]);
 await queue.push({kind:'key',key:'Tab',document_id:'new'});
 assert.deepEqual(sent.map(v=>v.document_id),['old','new']);
 assert.ok(sent.every(v=>v.text===undefined));
});

test('a slow pointer channel coalesces motion but keeps press and release in order',async()=>{
 const sent=[];let release;
 const queue=new SiteInputQueue(async value=>{sent.push(value);if(sent.length===1)await new Promise(resolve=>{release=resolve;});});
 const jobs=[queue.push({kind:'pointer',phase:'down',x:1}),queue.push({kind:'pointer',phase:'move',x:2}),queue.push({kind:'pointer',phase:'move',x:3}),queue.push({kind:'pointer',phase:'up',x:3})];
 release();await Promise.all(jobs);
 assert.deepEqual(sent.map(v=>[v.phase,v.x]),[['down',1],['move',3],['up',3]]);
});
