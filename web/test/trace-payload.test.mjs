import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exchangeInput, exchangeOutput, pairs, planPages, recordedNode} from '../src/trace-payload.ts';

test('plans are associated by the recorded page ID even when titles repeat and decisions are reordered',()=>{
  const pages=[{id:'a',name:'Forecast'},{id:'b',name:'Forecast'},{id:'c'}];
  const decisions=[{page_id:'b',queries:[]},{page_id:'a',queries:[{mode:'query'},{mode:'read'}]},{page_id:'old'}];
  const result=planPages({pages},{pages:decisions});
  assert.deepEqual(result.map(({decision})=>decision?.page_id),['a','b',undefined,'old']);
  assert.equal(result[3].page.name,undefined);
  assert.equal(result[0].decision.queries.length,2);
  assert.deepEqual(pairs([{key:'count',value:0},{key:'enabled',value:false}]),pairs({count:0,enabled:false}));
});

test('model replay distinguishes typed results, incomplete calls and historical assistant text',()=>{
  const response=(message,finish_reason='stop')=>({choices:[{message,finish_reason}]});
  const tool={type:'function',function:{name:'oas_site_step',arguments:'{"result":{"action":{"action":"finish"}}}'}};
  assert.equal(exchangeInput({messages:[{role:'user',content:'{"query":"weather"}'}]}).query,'weather');
  assert.deepEqual(exchangeOutput(response({tool_calls:[tool]}),'site_step').value,{action:{action:'finish'}});
  assert.equal(exchangeOutput(response({tool_calls:[tool]}),'site_plan').kind,'invalid');
  assert.equal(exchangeOutput(response({tool_calls:[tool,tool]}),'site_step').kind,'invalid');
  assert.equal(exchangeOutput(response({tool_calls:[tool]},'length'),'site_step').kind,'truncated');
  assert.equal(exchangeOutput(response({refusal:'declined'}),'site_step').kind,'refused');
  assert.equal(exchangeOutput(response({content:'legacy answer'}),'synthesis').value,'legacy answer');
  assert.equal(exchangeOutput(response({content:'not a tool'}),'site_step',true).kind,'invalid');
  assert.equal(exchangeOutput(null,'site_step').kind,'missing');
});

test('browser references match only the recorded observation and document',()=>{
  const observation={controls:[{ref:'new:2',label:'City'}],results:[{ref:'new:3',text:'Current forecast'}]};
  assert.equal(recordedNode(observation,'new:2').label,'City');
  assert.equal(recordedNode(observation,'new:3').text,'Current forecast');
  assert.equal(recordedNode(observation,'old:3'),undefined);
  assert.equal(recordedNode(observation,undefined),undefined);
});
