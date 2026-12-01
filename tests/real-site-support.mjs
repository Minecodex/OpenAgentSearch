// Real model configuration is read only; credentials stay in memory and in the
// owned disposable project's encrypted endpoint, never in acceptance reports.
import {execFileSync} from 'node:child_process';
import {createDecipheriv} from 'node:crypto';
import assert from 'node:assert/strict';
export async function realSiteContext(name){
 assert.match(process.env.OAS_TEST_SERVER||'',/^oas-local-[a-f0-9]{8}-api$/);
 assert.match(process.env.OAS_TEST_DB||'',/^oas-local-[a-f0-9]{8}-db$/);
 const api=process.env.OAS_TEST_API||'http://127.0.0.1:18080',namespace=process.env.OAS_REAL_NAMESPACE;
 if(!namespace)throw Error('Set OAS_REAL_NAMESPACE explicitly');
 const kubectl=(...args)=>execFileSync('kubectl',['-n',namespace,...args],{encoding:'utf8',maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']});
 const deployment=JSON.parse(kubectl('get','deployment','oas-api','-o','json'));
 const reference=deployment.spec.template.spec.containers[0].env.find(e=>e.name==='OAS_MASTER_KEY').valueFrom.secretKeyRef;
 const keys=JSON.parse(kubectl('get','secret',reference.name,'-o','json'));
 const master=Buffer.from(Buffer.from(keys.data[reference.key],'base64').toString().trim(),'hex');
 const record=JSON.parse(kubectl('exec','oas-postgres-0','--','psql','-X','-U','oas','-d','oas','-Atc',"SELECT json_build_object('body',body,'secret',encode(secret,'base64')) FROM resources WHERE kind='endpoints' AND body->>'kind'='model' AND NOT archived AND secret IS NOT NULL ORDER BY created_at DESC LIMIT 1"));
 const encrypted=Buffer.from(record.secret,'base64'),decipher=createDecipheriv('aes-256-gcm',master,encrypted.subarray(0,12));
 decipher.setAuthTag(encrypted.subarray(-16));
 const secret=JSON.parse(Buffer.concat([decipher.update(encrypted.subarray(12,-16)),decipher.final()]).toString());
 const login=await fetch(api+'/admin/v1/session',{method:'POST',headers:{Origin:api,'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:process.env.OAS_TEST_PASSWORD||'admin123'})});
 assert.ok(login.ok,'Owned acceptance console login failed');
 const cookie=login.headers.get('set-cookie').split(';')[0],csrf=(await login.json()).data.csrf_token;
 async function admin(path,input,method=input?'POST':'GET'){
  const r=await fetch(api+'/admin/v1/'+path,{method,headers:{Cookie:cookie,Origin:api,'X-CSRF-Token':csrf,'Content-Type':'application/json'},...(input!==undefined?{body:JSON.stringify(input)}:{})});
  const value=await r.json();if(!r.ok)throw Error(path+': '+value.error?.code);return value.data;
 }
 const body=structuredClone(record.body);
 if(process.env.OAS_REAL_MODEL){body.options.model=process.env.OAS_REAL_MODEL;delete body.options.reasoning_effort;}
 const endpoint=await admin('endpoints',{name:name+' model',kind:'model',provider:'openai_compatible',adapter:'chat_model',base_url:body.base_url,
  timeout_ms:Math.max(12000,body.timeout_ms),max_concurrency:4,rpm:1000,options:{...body.options,max_input_tokens:8192,max_output_tokens:Math.min(4096,body.options.max_output_tokens||2048)},secret_action:'replace',secret});
 const made=await admin('projects',{name,model_endpoint_id:endpoint.id,search_pools:[['00000000-0000-4000-8000-000000000001']],reader_pools:[['00000000-0000-4000-8000-000000000002']],rewrite_count:0});
 return {api,admin,cookie,made,model:body.options.model,root:'projects/'+made.project.id+'/site-'};
}
