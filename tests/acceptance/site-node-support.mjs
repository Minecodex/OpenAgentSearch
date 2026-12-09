import {admin,sleep,recorded} from './context.mjs';
import {assert} from './proof.mjs';
export const fields=[{key:'city',label:'City',type:'text',required:true,choices:[]},{key:'date',label:'Date',type:'date',required:true,choices:[]},{key:'metric',label:'Metric',type:'enum',choices:['Temperature','Rain']}];
export const source=String.raw`module.exports=async function query(ctx,input){
 const page=ctx.page;await page.wait(600);
 await page.fill('input[name=city]',input.city);await page.fill('input[name=date]',input.date);
 await page.select('select[name=metric]',input.metric||'Temperature');await page.submit('button[name=forecast-submit]');
 await page.waitFor('#results',{text:input.city==='Empty'?'No results':'12 degrees',timeout_ms:24000});
 return {status:input.city==='Empty'?'empty':'ready'};
};`;
export const root=owner=>(owner?'projects/'+owner+'/':'')+'site-';
export const acceptanceScope={operation:'Fixture weather query',entities:'city',time_range:'Fixture-supported dates',coverage:'Current fixture result',limitations:['No historical observations'],result_identity:['city','date']};
export function acceptanceCases(fields){return [
 {id:'a',query:'Beijing weather on 2026-11-29',expected:'ready',covers:['variation',...(fields.some(f=>f.type==='enum'||['dynamic','static','cascade'].includes(f.contract?.source))?['selection']:[]),...(fields.some(f=>f.contract?.depends_on?.length)?['dependency']:[]),...(fields.some(f=>f.contract?.minimum!=null||f.contract?.maximum!=null)?['bounds']:[])]},
 {id:'b',query:'Tokyo weather on 2026-11-30',expected:'ready',covers:['paraphrase']},
 {id:'unsupported',query:'Show historical weather observations from 1900',expected:'unsupported',covers:['unsupported',...(fields.some(f=>f.type==='date')?['date_boundary']:[])]},
];}
export function pageInput(page,extra={}){return {...Object.fromEntries(['name','url','country','fields','category_id','account_id','protected','allowed_origins','login_origins'].map(k=>[k,page[k]])),enabled:page.enabled,expected_version:page.version,...extra};}
export async function install(owner,page,options={}){
 const prefix=root(owner),current=await admin(prefix+'pages/'+page.id);
 return admin(prefix+'pages/'+page.id+'/node',{source,description:'Fixture city query; the platform owns material and answering',requested_outputs:['Forecast value'],samples:[{city:'Beijing',date:'2026-11-29',metric:'Temperature'},{city:'Tokyo',date:'2026-11-30',metric:'Temperature'}].map(values=>Object.fromEntries(current.fields.map(f=>[f.key,values[f.key]]))),sample_queries:['Beijing weather on 2026-11-29','Tokyo weather on 2026-11-30'],scope:acceptanceScope,acceptance_cases:acceptanceCases(current.fields),authoring_status:'complete',expected_version:current.version,...options},'PUT');
}
export async function terminal(owner,id){
 const until=Date.now()+125000;
 while(Date.now()<until){const value=await admin(root(owner)+'tasks/'+id);if(['complete','error','cancelled','expired'].includes(value.state))return value;await sleep(100);}
 await admin(root(owner)+'tasks/'+id,undefined,'DELETE').catch(()=>{});assert.fail('Node task exceeded its absolute deadline');
}
export async function trial(owner,page,query='Beijing weather on 2026-11-29',extra={}){
 const current=await admin(root(owner)+'pages/'+page.id),task=await admin(root(owner)+'pages/'+page.id+'/node-test',{query,expected_version:current.version,...extra},'POST',202);
 return terminal(owner,task.id);
}
export async function acceptance(owner,page){let current=await admin(root(owner)+'pages/'+page.id);if(!current.node.can_enable){const saved=await admin(root(owner)+'pages/'+page.id+'/node'),cases=saved.node.acceptance_cases;for(const c of [...cases,cases.find(c=>c.expected==='ready')]){const done=await trial(owner,page,c.query);assert.equal(c.expected==='unsupported'?done.error?.code:done.state,c.expected==='unsupported'?'SITE_QUERY_UNSUPPORTED':'complete',JSON.stringify(done.error));}current=await admin(root(owner)+'pages/'+page.id);assert.equal(current.node.can_enable,true);}return current;}
export async function activate(owner,page){const current=await acceptance(owner,page);return admin(root(owner)+'pages/'+page.id,pageInput(current,{enabled:true}),'PUT');}
export async function verifyAndEnable(owner,page,input={query:'Beijing weather on 2026-11-29'}){
 await install(owner,page);const done=await trial(owner,page,input.query);if(done.state!=='complete')await recorded(done.id);assert.equal(done.state,'complete',JSON.stringify(done.error));assert.equal(done.result.verified,true);return activate(owner,page);
}
