import {test,before,after} from 'node:test';
import {assert} from './proof.mjs';
import {setup,close,admin,project,upstream,sleep,recorded} from './context.mjs';
import {siteFlowOutputLabels,siteFlowModes} from '../site-fixture.mjs';

let made,category;
const path=suffix=>'projects/'+made.project.id+'/site-'+suffix;
before(async()=>{
 await setup();made=await project({name:'Scoped date acceptance'});
 for(let n=0;n<200;n++){
  if((await admin('diagnostics')).scheduler.ready_workers>=1)break;
  assert.ok(n<199);await sleep(100);
 }
 category=await admin(path('categories'),{name:'Weather',description:'City weather'},'POST',201);
});
after(close);

test('a paraphrased trial uses the learned operation, resolves the omitted local date and extracts both current periods',async()=>{
 const page=await admin(path('pages'),{name:'日期预报查询',url:upstream+'/site/date-context?capability=1',category_id:category.id,country:'CN',fields:[],protected:false},'POST',201);
 const run=async query=>{
  let task=await admin(path('trials'),{page_id:page.id,query,region:'中国广东广州',current_time:'2026-12-01T00:15:00+08:00'},'POST',202);
  for(let n=0;n<300&&['pending','running'].includes(task.state);n++){await sleep(100);task=await admin(path('tasks/')+task.id);}
  assert.equal(task.state,'complete',JSON.stringify(task.error));
  await recorded(task.id);
  return {run:task.result.queries[0],record:await admin('requests/'+task.id+'/export')};
 };
 try{
  const cold=await run('今天天气怎么样');
  assert.ok(cold.record.calls.some(c=>c.stage==='site_step'));
  assert.equal(cold.run.flow.cache_hit,false);
  siteFlowOutputLabels.set(page.id,['天气预报概况','白天和夜里的温度']);
  const warm=await run('今天天气');
  assert.equal(warm.run.flow.cache_hit,true);
  assert.equal(warm.record.calls.filter(c=>c.stage==='site_step').length,0);
  assert.equal(warm.record.calls.filter(c=>c.stage==='site_query').length,1);
  assert.equal(warm.record.calls.filter(c=>c.stage==='site_plan').length,1,'a valid list-shaped tool result needs no model correction');
  assert.equal(warm.run.constraints.date,'2026-12-01');
  assert.equal(warm.run.result.facts.find(f=>f.field==='date').date_context.date,'2026-12-01');
  assert.match(warm.run.result.body,/2026-12-01 07:30/);
  assert.match(warm.run.result.body,/12月1日白天/);assert.match(warm.run.result.body,/12月1日夜间/);
  const plan=warm.record.payloads.find(p=>p.span.stage==='site_plan');
  assert.equal(plan.replay[0].model_input.tool_choice.function.name,'oas_query_page');
  assert.ok(plan.input.pages[0].capabilities.some(c=>c.id===plan.output.pages[0].queries[0].capability_id));
  siteFlowModes.set('daily-forecast','evening');
  const evening=await run('今天天气');
  assert.equal(evening.run.flow.cache_hit,true);assert.equal(evening.run.verified,true);
  assert.equal(evening.record.calls.filter(c=>c.stage==='site_step').length,0);
  assert.equal(evening.record.calls.filter(c=>c.stage==='site_query').length,1);
  assert.match(evening.run.result.body,/12月1日夜间/);assert.match(evening.run.result.body,/19°C/);
  assert.match(evening.run.result.body,/2026-12-01 18:00/);assert.doesNotMatch(evening.run.result.body,/2日白天|30°C/);
 }finally{siteFlowOutputLabels.delete(page.id);siteFlowModes.delete('daily-forecast');}
});

test('Firefox verifies scoped dates, recovers from an unrelated time note and rejects another month beside a fresh module',async()=>{
 for(const scenario of [{suffix:'',stale:false},{suffix:'?detached=1',stale:false,detached:true},{suffix:'?mode=overnight',stale:false,overnight:true},{suffix:'?mode=stale',stale:true}]){
  const page=await admin(path('pages'),{name:'广州今日天气',url:upstream+'/site/date-context'+scenario.suffix,category_id:category.id,country:'CN',fields:[],protected:false,enabled:true,account_id:null},'POST',201);
  let task=await admin(path('trials'),{page_id:page.id,query:'今天天气怎么样',region:'中国 广东 广州',current_time:'2026-12-01T01:06:02Z'},'POST',202);
  for(let n=0;n<300&&['pending','running'].includes(task.state);n++){
   await sleep(100);task=await admin(path('tasks/')+task.id);
  }
  assert.equal(task.state,scenario.stale?'error':'complete',JSON.stringify(task.error));
  if(scenario.stale){
   assert.equal(task.error.code,'SITE_CONDITION_MISMATCH');
   assert.equal(task.error.details.queries[0].constraints.date,'2026-12-01');
  }else{
   assert.equal(task.result.verified,true);
   assert.ok(task.result.result.body.includes(scenario.overnight?'Source timestamp: 2026-11-30 07:30':'2026-12-01 07:30'));
   if(scenario.overnight){
    assert.ok(!task.result.result.body.includes('2026-12-01 07:30'),'publication time is not shifted to the next day');
    assert.ok(!task.result.result.body.includes('30日夜间'),'the previous date is excluded from delivered forecast records');
    assert.equal(task.result.result.facts.find(f=>f.field==='date').date_context.source_date,'2026-11-30');
   }
   assert.ok(task.result.result.body.includes('26°C'));
   assert.ok(!task.result.result.body.includes('周边地区'));
   assert.equal(task.result.result.facts.find(f=>f.field==='date').date_context.date,'2026-12-01');
   if(scenario.detached){
    await recorded(task.id);const exported=await admin('requests/'+task.id+'/export');
    assert.ok(exported.payloads.some(p=>p.span.stage==='site_step'&&p.input.observation_window==='full'),'an explicit read expands the model view rather than repeatedly hiding other modules');
    assert.ok(exported.payloads.some(p=>p.span.stage==='site_step'&&p.input.verification_feedback),'the learning phase rejects the unrelated note before a fresh independent replay');
    assert.ok(!task.result.result.body.includes('数据来源'),'the unqualified note is removed while its scoped timestamp remains');
   }
  }
 }
});
