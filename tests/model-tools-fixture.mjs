// The HTTP fixture exercises the real function-call adapter, not content JSON.
const entries=value=>Object.entries(value||{}).map(([key,value])=>({key,value}));
export function toolResult(input,output){
 const task=input.tools?.[0]?.function?.name?.replace(/^oas_/,''),result=structuredClone(output);
 if(task==='site_understand')for(const target of result.targets||[])target.constraints=entries(target.constraints);
 if(task==='site_plan')for(const page of result.pages||[])for(const query of page.queries||[]){
  if(!query||typeof query!=='object')continue;
  query.mode??='query';query.parameters=entries(query.parameters);query.constraints=entries(query.constraints);query.requested_outputs??=[];
 }
 if(task==='site_login_step')result.ref??=null;
 if(task==='site_analyze')for(const field of result.fields||[])field.contract??=null;
 if(task==='site_step'&&!result.error&&result.action?.action!=='finish'){
  result.parameter_refs=result.parameter_refs?entries(result.parameter_refs):null;
  if(result.action?.action==='read')result.action.ref??=null;
 }
 return result;
}
export function toolReply(input,output,tokens={prompt_tokens:40,completion_tokens:30}){
 const name=input.tools?.[0]?.function?.name;
 return {choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'call_fixture',type:'function',function:{name,arguments:JSON.stringify({result:toolResult(input,output)})}}]}}],usage:tokens};
}
export function recordedToolResult(material){
 return JSON.parse(material.model_output.choices[0].message.tool_calls[0].function.arguments).result;
}
