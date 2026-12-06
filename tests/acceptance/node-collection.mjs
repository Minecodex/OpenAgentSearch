import {test,before,after} from 'node:test';
import {writeFile} from 'node:fs/promises';
import {assert} from './proof.mjs';
import {setup,close,admin,project,endpoint,recorded,upstream,sleep,server} from './context.mjs';
const fields=[{key:'city',label:'City',type:'text',required:true,choices:[]},{key:'date',label:'Date',type:'date',required:true,choices:[]}];
const samples=[{city:'Beijing',date:'2026-11-29'},{city:'Tokyo',date:'2026-11-30'}];
const source=String.raw`module.exports=async function query(ctx,input){const p=ctx.page;await p.wait(600);await p.fill('input[name=city]',input.city);await p.fill('input[name=date]',input.date);await p.submit('button[name=forecast-submit]');await p.waitFor('#results',{text:'12 degrees',timeout_ms:10000});return {status:'ready'};};`;
before(setup);after(close);
async function fixture(name,options,url){
 const model=await endpoint('model','',{options:{model:'fixture',tokenizer:'cl100k_base',max_input_tokens:8192,max_output_tokens:2048,...options}});
 const made=await project({name:'Adaptive collection '+name,list_timeout_ms:120000,summary_timeout_ms:120000},{model}),prefix='projects/'+made.project.id+'/site-';
 const category=await admin(prefix+'categories',{name:'Weather',description:'Weather query'},'POST',201);
 let page=await admin(prefix+'pages',{name:'Adaptive '+name,url:upstream+url,country:'CN',fields,category_id:category.id,account_id:null,protected:false,enabled:false,allowed_origins:[],login_origins:[]},'POST',201);
 page=await admin(prefix+'pages/'+page.id+'/node',{source,description:'Fixture city query; platform chooses collection strategy by real answer budget.',requested_outputs:['Forecast value'],samples,sample_queries:['Beijing weather on 2026-11-29','Tokyo weather on 2026-11-30'],expected_version:page.version},'PUT');
 return {prefix,page};
}
async function run(test,override){
 const created=await admin(test.prefix+'pages/'+test.page.id+'/node-test',{query:'Beijing weather on 2026-11-29',expected_version:test.page.version,...(override?{source:override}:{})},'POST',202);const end=Date.now()+125000;let task;
 while(Date.now()<end){task=await admin(test.prefix+'tasks/'+created.id);if(['complete','error','cancelled','expired'].includes(task.state))break;await sleep(150);}
 await recorded(created.id);const record=await admin('requests/'+created.id+'/export');
 if(task.state!=='complete')await writeFile('artifacts/failed-adaptive-'+created.id+'.json',JSON.stringify({task,record},null,2));
 return {task,record};
}
for(const spec of [
 {name:'short page',options:{max_input_tokens:262144},url:'/site/weather?replay=adaptive-short',mode:'full_page',reason:null},
 {name:'character limit',options:{max_input_tokens:262144},url:'/site/weather?collection_case=characters&replay=adaptive-characters',mode:'ai_regions',reason:'character_limit'},
 {name:'configured input limit',options:{max_input_tokens:8192},url:'/site/weather?collection_case=context&replay=adaptive-context',mode:'ai_regions',reason:'model_context'},
 {name:'context window minus output reservation',options:{max_input_tokens:262144,context_window_tokens:12288,max_output_tokens:4096},url:'/site/weather?collection_case=context&replay=adaptive-window',mode:'ai_regions',reason:'model_context'},
])test('adaptive collection: '+spec.name,async()=>{
 const test=await fixture(spec.name,spec.options,spec.url),{task,record}=await run(test);assert.equal(task.state,'complete',JSON.stringify(task.error));const result=task.result.queries[0].result,collection=result.collection;
 assert.equal(collection.selection_mode,spec.mode);assert.equal(collection.selection_reason,spec.reason);assert.equal(collection.character_limit,100000);assert.equal(result.answer.supported,true);
 const choices=record.calls.filter(c=>c.stage==='site_collect');assert.equal(choices.length,spec.mode==='full_page'?0:1);assert.equal(record.calls.filter(c=>c.stage==='site_answer').length,1);assert.equal(record.calls.filter(c=>c.kind==='model').length,spec.mode==='full_page'?2:3);
 if(spec.reason==='character_limit')assert.ok(collection.page_characters>100000);else assert.ok(collection.page_characters<100000);
 const answer=record.payloads.find(p=>p.span.stage==='site_answer'),selector=record.payloads.find(p=>p.span.stage==='site_collect');
 if(selector){assert.equal(selector.input.selection_trigger.reason,spec.reason);assert.equal(selector.input.selection_trigger.character_limit,100000);if(spec.options.context_window_tokens)assert.equal(selector.input.selection_trigger.answer_input_token_limit,8192);}
 else assert.match(answer.input.documents[0].markdown,/Archive marker adaptive-short/,'the whole page reaches the single answer call');
 const material=record.payloads.flatMap(p=>p.replay||[]).find(m=>m.kind==='webpage'&&m.material_role==='site_result');assert.ok(material);assert.equal(material.media_type,'text/html');const before=server.requests.length;await admin('requests/'+task.id+'/replay/'+material.material_id+'/layout');await admin('requests/'+task.id+'/replay/'+material.material_id+'/document');assert.equal(server.requests.length,before,'selected or full collection never causes history refetches');
});
test('full-page answering cannot accept a matching neighboring city instead of the actual result',async()=>{
 const test=await fixture('neighbor conflict',{max_input_tokens:262144},'/site/weather?collection_case=conflict');
 const wrong=source.replace("p.fill('input[name=city]',input.city)","p.fill('input[name=city]','WrongCity')"),{task,record}=await run(test,wrong);assert.equal(task.state,'error');assert.equal(record.calls.filter(c=>c.stage==='site_collect').length,0);assert.equal(record.payloads.flatMap(p=>p.replay||[]).filter(m=>m.kind==='webpage').length,0);assert.equal((await admin(test.prefix+'pages/'+test.page.id)).node.can_enable,false);
});
