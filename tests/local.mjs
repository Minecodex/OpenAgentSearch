// Isolated Docker acceptance stack. Every owned container, volume and image is
// removed in finally, including when a test fails. Requires Node 24 and Docker.
import {spawn,spawnSync} from 'node:child_process';
import {createWriteStream,existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {randomBytes} from 'node:crypto';
import {mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {resolve,dirname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fingerprint} from './acceptance/fingerprint.mjs';
import {execFileSync} from 'node:child_process';
import {embeddingFixture,fixtureMatcherProfile} from './cache-embedding.mjs';
import {cargoJobs,resourceFlags,configureResourceGroup,verifyBuildContainer,ensureImageBuilder,imageBuilder,recordBrowserRuntime,readDevelopmentRuntime,verifyDevelopmentRuntime,withRuntimeVerification} from './resources.mjs';
import {createHash} from 'node:crypto';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
process.chdir(root);
const tag='oas-local-'+randomBytes(4).toString('hex'), network=tag+'-net';
const names=Object.fromEntries(['db','index','hot','objects','api','browser','interactive','web'].map(k=>[k,tag+'-'+k]));
const images=Object.fromEntries(['api','browser','web'].map(k=>[k,tag+':'+k]));
const api=process.env.OAS_TEST_API||'http://127.0.0.1:18080';const port=new URL(api).port||'18080';
const password=process.env.OAS_TEST_PASSWORD||'admin123';
const testMasterKey=randomBytes(32).toString('hex');
const browserSlots=Number(process.env.OAS_TEST_BROWSER_SLOTS||6);
if(!Number.isInteger(browserSlots)||browserSlots<1||browserSlots>8)throw Error('Invalid test browser capacity');
const artifacts=resolve('artifacts/local-'+tag);
const cert=(name)=>resolve(artifacts,name);
const run=(program,args,env={},log)=>new Promise((resolve,reject)=>{
  if(program==='docker'&&args[0]==='exec'&&args.includes(builder)&&args.includes('cargo')){
    args=args.map(value=>value.startsWith('CARGO_BUILD_JOBS=')?'CARGO_BUILD_JOBS='+cargoJobs:value);
    args=['exec','-e','CARGO_BUILD_JOBS='+cargoJobs,'-e','CARGO_PROFILE_DEV_DEBUG=0',...args.slice(1)];
  }
  const sink=log?createWriteStream(log):null;
  const child=spawn(program,args,{cwd:root,stdio:log?['ignore','pipe','pipe']:'inherit',env:{...process.env,...env}});
  if(sink){child.stdout.on('data',b=>{process.stdout.write(b);sink.write(b);});child.stderr.on('data',b=>{process.stderr.write(b);sink.write(b);});}
  child.once('error',reject);child.once('exit',code=>{const done=()=>code===0?resolve():reject(new Error(program+' exited '+code));if(sink)sink.end(done);else done();});
});
const docker=(...args)=>{
  if(args[0]==='build')return run('docker',['buildx','build','--builder',imageBuilder,'--load',...args.slice(1)]);
  if(args[0]==='run'){
    const name=args[args.indexOf('--name')+1];
    const role=Object.keys(names).find(key=>names[key]===name)||'build';
    args=['run',...resourceFlags(role),...args.slice(1)];
  }
  return run('docker',args);
};
const npm=(...args)=>process.platform==='win32'?run(process.execPath,[resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),...args]):run('npm',args);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function ready(url){for(let n=0;n<120;n++){try{const r=await fetch(url,{signal:AbortSignal.timeout(1000)});if(r.ok)return;}catch{}await wait(500);}throw Error('Service not ready: '+url);}
let failed,createdBuilder=false,imageBuilderReady=false,sourceFingerprint,completed=false,embedding,budget;const proofFiles=[];const imageEvidence=[];
const cacheImages=['qdrant/qdrant:v1.20.0','valkey/valkey:9.0.1-alpine','chrislusf/seaweedfs:4.53'];
const newCacheImages=cacheImages.filter(image=>spawnSync('docker',['image','inspect',image],{stdio:'ignore'}).status!==0);
const builder=process.env.OAS_BUILD_CONTAINER||tag+'-build';
const development=process.env.OAS_TEST_DEV_BINARIES==='1';
if(development&&!process.env.OAS_TEST_FILES)throw Error('Development binaries are only permitted for a selected diagnostic suite');
const reports=resolve('artifacts/acceptance-'+tag);
const interactive=process.env.OAS_TEST_INTERACTIVE==='1';
const interactiveMinutes=Number(process.env.OAS_MANUAL_WAIT_MINUTES||45);
if(!Number.isInteger(interactiveMinutes)||interactiveMinutes<1||interactiveMinutes>60)throw Error('Interactive wait must be 1–60 minutes');
const finishFile=resolve(reports,'finish-interactive.json');
let interactiveStarted=0;
const suiteFailures=[];
async function checkSuite(name,action){
  try{await action();}
  catch(error){
    if(process.env.OAS_TEST_COLLECT_FAILURES!=='1')throw error;
    suiteFailures.push(name);process.stderr.write('Failed suite: '+name+'; collecting remaining checks\n');
    for(const container of [names.api,names.browser]){
      const logs=spawnSync('docker',['logs','--tail','200',container],{encoding:'utf8',timeout:5000});
      await writeFile(resolve(reports,name.replaceAll('/','-')+'-'+container+'.log'),(logs.stdout||'')+'\n'+(logs.stderr||''));
    }
  }
}
async function executeSuite(test,env){
  env={...env,OAS_RUNTIME_SUITE:test};
  if(test==='manual-sites.mjs')interactiveStarted=Date.now();
  const file=test.replaceAll('/','-')+'.assertions.jsonl';
  if(test.startsWith('acceptance/')||test==='administrator.integration.mjs')proofFiles.push({path:file});
  await withRuntimeVerification(()=>checkSuite(test,()=>run(process.execPath,['--test',...(process.env.OAS_TEST_PATTERN?['--test-name-pattern='+process.env.OAS_TEST_PATTERN]:[]),'--test-reporter=spec','--test-reporter=tap','--test-reporter-destination=stdout','--test-reporter-destination='+resolve(reports,test.replaceAll('/','-')+'.tap'),'tests/'+test],{...env,OAS_SUITE:'docker',OAS_SOURCE_FINGERPRINT:sourceFingerprint,OAS_RUN_ID:tag,OAS_ASSERTIONS_FILE:resolve(reports,file),...(test==='trace-ui.e2e.mjs'?{OAS_TRACE_DEV_URL:api}:{}),...(test==='manual-sites.mjs'?{OAS_MANUAL_WAIT_MINUTES:String(interactiveMinutes),OAS_TEST_FINISH_FILE:finishFile}:{})})),()=>checkSuite('resources-'+test,async()=>{
    recordBrowserRuntime(names.browser,'suite-end',{file:resolve(reports,'browser-runtime.jsonl'),suite:test});
    recordBrowserRuntime(names.interactive,'suite-end',{file:resolve(reports,'browser-runtime.jsonl'),suite:test,role:'interactive'});
  }),error=>process.stderr.write('Additional resource verification failure: '+error.message+'\n'));
}
try{
  await mkdir(artifacts,{recursive:true});
  await mkdir(reports,{recursive:true});
  budget=configureResourceGroup();await writeFile(resolve(reports,'resource-budget.json'),JSON.stringify(budget,null,2));
  if(!process.env.OAS_TEST_FILES&&!process.env.OAS_TEST_PATTERN){
    await rm('artifacts/acceptance-subset.json',{force:true});
    await rm('artifacts/acceptance-docker.json',{force:true});
  }
  // Docker web build always performs a clean npm ci. Reuse local dependencies
  // when a running Windows dev process holds a native DLL open.
  if(!existsSync('web/node_modules')||process.env.OAS_TEST_REINSTALL_NODE_MODULES==='1')await npm('--prefix','web','ci');
  await run(process.execPath,[resolve(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),'--prefix','web','test'],{},resolve(reports,'web-unit.log'));
  await run(process.execPath,['--test','tests/acceptance/gate.test.mjs']);
  await run(process.execPath,['--test','tests/resources.test.mjs']);
  await run(process.execPath,['--test','tests/proxies.test.mjs']);
  await run(process.execPath,['--test','tests/fixture.test.mjs']);
  await run(process.execPath,['--test','tests/native-extension.test.mjs']);
  await run(process.execPath,['--test','tests/browser-lifecycle.test.mjs']);
  await run(process.execPath,['--test','tests/native-references.test.mjs']);
  await run(process.execPath,['--test','tests/site-dom.audit.test.mjs']);
  await run(process.execPath,['--test','tests/query-node.test.mjs']);
  await run(process.execPath,['--test','tests/site-archive.test.mjs']);
  await npm('--prefix','web','run','generate');
  sourceFingerprint=await fingerprint(root);
  await mkdir(reports,{recursive:true});
  await docker('network','create',network);
  if(!process.env.OAS_BUILD_CONTAINER){
    const registry=resolve(homedir(),'.cargo/registry');
    const target='oas-cargo-'+createHash('sha256').update(root).digest('hex').slice(0,12);
    await docker('volume','create','--label','oas.purpose=build-cache',target);
    await docker('run','-d','--name',builder,'--label','oas.task='+tag,'-v',root+':/work','-v',target+':/work/target/linux',...(existsSync(registry)?['-v',registry+':/usr/local/cargo/registry']:[]),'-e','CARGO_TARGET_DIR=/work/target/linux','-e','CARGO_BUILD_JOBS='+cargoJobs,'-w','/work','rust:1.97.1-slim-bookworm','sleep','43200');createdBuilder=true;
    await docker('exec',builder,'rustup','component','add','clippy');
  }
  verifyBuildContainer(builder);
  await docker('exec',builder,'rustup','component','add','clippy','rustfmt');
  await docker('exec',builder,'cargo','fmt','--all','--check');
  await docker('exec',builder,'cargo','clippy','--workspace','--all-targets','--features','oas-adapters/database-tests','--','-D','warnings');
  const unitProof=resolve(reports,'unit.assertions.jsonl');proofFiles.push({path:'unit.assertions.jsonl'});
  const linuxProof='/work/'+relative(root,unitProof).replaceAll('\\','/');
  await run('docker',['exec','-e','OAS_SOURCE_FINGERPRINT='+sourceFingerprint,'-e','OAS_RUN_ID='+tag,'-e','OAS_SUITE=rust','-e','OAS_ASSERTIONS_FILE='+linuxProof,builder,'cargo','test','--workspace'],{},resolve(reports,'unit.log'));
  imageBuilderReady=true;ensureImageBuilder();


  let dockerfile='deploy/Dockerfile',contexts=[];
  if(development){
    await docker('exec','-e','CARGO_BUILD_JOBS='+cargoJobs,builder,'cargo','build','--workspace');
    const bin=resolve(artifacts,'bin');await mkdir(bin,{recursive:true});
    const linuxBin='/work/'+relative(root,bin).replaceAll('\\','/');
    for(const name of ['oas-server','oas-browser-worker','oasctl']){
      await docker('exec',builder,'cp','/work/target/linux/debug/'+name,linuxBin+'/'+name);
      await docker('exec',builder,'strip','--strip-debug',linuxBin+'/'+name);
    }
    const source=await readFile('deploy/Dockerfile','utf8');
    dockerfile=resolve(artifacts,'Dockerfile');
    await writeFile(dockerfile,'FROM scratch AS rust-build\nCOPY --from=oas-bin / /output/\n'+source.slice(source.indexOf('FROM node:')));
    contexts=['--build-context','oas-bin='+bin];
  }
  for(const target of ['api','browser','web']){
    for(let attempt=0;attempt<3;attempt++){
      try{await docker('build','-f',dockerfile,...contexts,'--target',target,'--build-arg','CARGO_BUILD_JOBS='+cargoJobs,'--label','org.openagentsearch.source='+sourceFingerprint,'-t',images[target],'.');break;}
      catch(error){if(attempt===2)throw error;await wait(2000);}
    }
  }
  for(const image of Object.values(images)){const found=JSON.parse(execFileSync('docker',['image','inspect',image],{encoding:'utf8'}))[0];imageEvidence.push({image,id:found.Id,fingerprint:found.Config.Labels?.['org.openagentsearch.source']});}
  // Fixture CA is trusted only by the disposable worker. TLS validation stays on.
  const openssl=(...args)=>docker('run','--rm','-v',artifacts+':/cert','--entrypoint','openssl',images.api,...args);
  await openssl('req','-x509','-newkey','rsa:2048','-nodes','-keyout','/cert/proxy-ca-key.pem','-out','/cert/proxy-ca-cert.pem','-days','2','-subj','/CN=OAS local fixture CA','-addext','basicConstraints=critical,CA:TRUE');
  await openssl('req','-newkey','rsa:2048','-nodes','-keyout','/cert/proxy-key.pem','-out','/cert/proxy.csr','-subj','/CN=host.docker.internal');
  await writeFile(cert('proxy-leaf.ext'),'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:host.docker.internal\n');
  await openssl('x509','-req','-in','/cert/proxy.csr','-CA','/cert/proxy-ca-cert.pem','-CAkey','/cert/proxy-ca-key.pem','-CAcreateserial','-out','/cert/proxy-cert.pem','-days','2','-extfile','/cert/proxy-leaf.ext');
  await docker('run','-d','--name',names.db,'--network',network,'-e','POSTGRES_DB=oas','-e','POSTGRES_USER=oas','-e','POSTGRES_PASSWORD=oas-local-only','postgres:18.6-alpine');
  await docker('run','-d','--name',names.index,'--network',network,cacheImages[0]);
  await docker('run','-d','--name',names.hot,'--network',network,cacheImages[1]);
  await docker('run','-d','--name',names.objects,'--network',network,'-e','AWS_ACCESS_KEY_ID=oas','-e','AWS_SECRET_ACCESS_KEY=oas-local-only','-e','S3_BUCKET=cache',cacheImages[2],'mini','-dir=/data');
  embedding=await embeddingFixture();
  for(let n=0;n<120;n++){
    try{execFileSync('docker',['exec',names.db,'pg_isready','-h','127.0.0.1','-U','oas','-d','oas'],{stdio:'ignore'});break;}
    catch(error){if(n===119)throw error;await wait(500);}
  }
  const bootstrapEnv={OAS_TEST_DB:names.db,OAS_SUITE:'docker',OAS_SOURCE_FINGERPRINT:sourceFingerprint,OAS_RUN_ID:tag,OAS_ASSERTIONS_FILE:resolve(reports,'bootstrap.assertions.jsonl')};proofFiles.push({path:'bootstrap.assertions.jsonl'});
  await run(process.execPath,['tests/acceptance/bootstrap.mjs','before'],bootstrapEnv);
  const common=['--label','oas.test.run='+tag,'--network',network,'--add-host','host.docker.internal:host-gateway','--add-host','wrong-proxy.test:host-gateway'];
  const workerKey=randomBytes(24).toString('hex');
  await docker('run','-d','--name',names.browser,...common,'--shm-size=512m','-v',cert('proxy-ca-cert.pem')+':/app/test-ca.pem:ro',
    '-e','OAS_PROXY_TEST_URL=http://host.docker.internal:18780/probe','-e','OAS_PROXY_TEST_EXPECTED_BODY=oas-probe-ok','-e','SSL_CERT_FILE=/app/test-ca.pem','-e','OAS_WORKER_ROLE=shared','-e','OAS_WORKER_KEY='+workerKey,'-e','POD_UID=local-worker','-e','OAS_WORKER_SLOTS='+browserSlots,'-e','OAS_NATIVE_DEBUG='+(process.env.OAS_TEST_NATIVE_DEBUG||'0'),'-e','OAS_EGRESS_ALLOW_HOSTS=host.docker.internal',
    '-e','OAS_TEST_GOOGLE_ORIGIN=http://host.docker.internal:18780','-e','OAS_TEST_BAIDU_ORIGIN=http://host.docker.internal:18780','-e','OAS_TEST_GOOGLE_PROBE_URL=http://host.docker.internal:18780/probe',images.browser);
  await docker('run','-d','--name',names.interactive,...common,'--shm-size=512m','-v',cert('proxy-ca-cert.pem')+':/app/test-ca.pem:ro',
    '-e','OAS_PROXY_TEST_URL=http://host.docker.internal:18780/probe','-e','OAS_PROXY_TEST_EXPECTED_BODY=oas-probe-ok','-e','SSL_CERT_FILE=/app/test-ca.pem','-e','OAS_WORKER_ROLE=interactive','-e','OAS_WORKER_KEY='+workerKey,'-e','POD_UID=local-interactive','-e','OAS_WORKER_SLOTS=1','-e','OAS_NATIVE_DEBUG='+(process.env.OAS_TEST_NATIVE_DEBUG||'0'),'-e','OAS_EGRESS_ALLOW_HOSTS=host.docker.internal',
    '-e','OAS_TEST_GOOGLE_ORIGIN=http://host.docker.internal:18780','-e','OAS_TEST_BAIDU_ORIGIN=http://host.docker.internal:18780','-e','OAS_TEST_GOOGLE_PROBE_URL=http://host.docker.internal:18780/probe',images.browser);
  await docker('run','-d','--name',names.api,...common,'-e','DATABASE_URL=postgres://oas:oas-local-only@'+names.db+':5432/oas',
    '-e','OAS_CACHE_MATCHER_URL=http://host.docker.internal:18790/v1/cache/match',
    '-e','OAS_CACHE_MATCHER_PROFILE='+fixtureMatcherProfile,'-e','OAS_CACHE_MATCHER_API_KEY=cache-fixture-only',
    '-e','OAS_CACHE_EMBEDDING_BASE_URL=http://host.docker.internal:18790/v1','-e','OAS_CACHE_EMBEDDING_MODEL=acceptance-only','-e','OAS_CACHE_EMBEDDING_DIMENSIONS=3',
    '-e','OAS_CACHE_QDRANT_URL=http://'+names.index+':6333','-e','OAS_CACHE_VALKEY_URL=redis://'+names.hot+':6379',
    '-e','OAS_CACHE_S3_ENDPOINT=http://'+names.objects+':8333','-e','OAS_CACHE_S3_BUCKET=cache','-e','OAS_CACHE_S3_ACCESS_KEY=oas','-e','OAS_CACHE_S3_SECRET_KEY=oas-local-only',
    '-e','OAS_MASTER_KEY='+testMasterKey,'-e','OAS_WORKER_KEY='+workerKey,...(process.env.OAS_TEST_PASSWORD?['-e','OAS_ADMIN_PASSWORD='+password]:[]),'-e','OAS_PUBLIC_ORIGIN='+api,
    '-e','OAS_WORKERS='+JSON.stringify([{uid:'local-worker',name:'worker-a',address:'http://'+names.browser+':8090',slots:browserSlots},{uid:'local-interactive',name:'interactive-a',address:'http://'+names.interactive+':8090',slots:1},{uid:'local-worker-transfer',name:'worker-b',address:'http://'+tag+'-interactive-transfer:8090',slots:browserSlots}]),
    '-e','OAS_HISTORY_GC_SECONDS=3600','-e','OAS_PROXY_TEST_URL=http://host.docker.internal:18780/probe','-e','OAS_EGRESS_ALLOW_HOSTS=host.docker.internal',images.api);
  await docker('run','-d','--name',names.web,...common,'-p',port+':80','-e','OAS_API_HOST='+names.api,images.web);
  await ready(api+'/health/ready');
  if(interactive&&!interactiveStarted)interactiveStarted=Date.now();
  const env={OAS_TEST_API:api,OAS_TEST_PASSWORD:password,OAS_TEST_BROWSER_SLOTS:String(browserSlots),OAS_PROXY_FIXTURE_DIR:artifacts,OAS_TEST_DB:names.db,OAS_TEST_BROWSER:names.browser,OAS_TEST_INTERACTIVE_BROWSER:names.interactive,OAS_TEST_TRANSFER_BROWSER:tag+'-interactive-transfer',OAS_TEST_BROWSER_IMAGE:images.browser,OAS_TEST_SERVER:names.api,OAS_TEST_WORKER_KEY:workerKey,OAS_BOOTSTRAP_DEFAULT_ADMIN:process.env.OAS_TEST_PASSWORD?'0':'1',OAS_RUNTIME_FILE:resolve(reports,'browser-runtime.jsonl')};
  await run(process.execPath,['tests/acceptance/bootstrap.mjs','after'],{...env,...bootstrapEnv});
  await checkSuite('site-console',()=>run(process.execPath,['--test','tests/site-login-ui.test.mjs'],{...env,OAS_UI_TEST_BASE:api},resolve(reports,'site-console.log')));
  for(const test of (process.env.OAS_TEST_FILES?.split(',')||['acceptance/site-nodes.mjs','acceptance/site-contracts.mjs','acceptance/node-collection.mjs','acceptance/project-timeouts.mjs','acceptance/site-flows.mjs','acceptance/site-timeouts.mjs','acceptance/site-controls.mjs','acceptance/site-dates.mjs','acceptance/site-replay.mjs','acceptance/site-model.mjs','integration.mjs','deepseek.integration.mjs','regression.integration.mjs','browser.integration.mjs','native-browser.integration.mjs','browser-shared.integration.mjs','acceptance/browser-concurrency.mjs','browser-reaping.integration.mjs','proxy.integration.mjs','web.e2e.mjs','trace-ui.e2e.mjs','acceptance/api.mjs','acceptance/project-snippets.mjs','acceptance/history.mjs','acceptance/browser.mjs','acceptance/ui.mjs','administrator.integration.mjs','acceptance/cache.mjs','acceptance/site-scopes.mjs','acceptance/sites.mjs','acceptance/site-lifecycle.mjs','acceptance/site-transfer.mjs','acceptance/site-assist.mjs']))await executeSuite(test,env);

  if(process.env.OAS_TEST_NODE_LIVE==='1'&&!process.env.OAS_TEST_FILES?.split(',').includes('site-node-live.mjs'))await executeSuite('site-node-live.mjs',env);
  if(builder){
    await docker('network','connect',network,builder);
    try{proofFiles.push({path:'storage.assertions.jsonl'});await run('docker',['exec','-e','OAS_SOURCE_FINGERPRINT='+sourceFingerprint,'-e','OAS_RUN_ID='+tag,'-e','OAS_SUITE=database','-e','OAS_ASSERTIONS_FILE=/work/'+relative(root,resolve(reports,'storage.assertions.jsonl')).replaceAll('\\','/'),'-e','OAS_TEST_MASTER_KEY='+testMasterKey,'-e','OAS_TEST_DATABASE_URL=postgres://oas:oas-local-only@'+names.db+':5432/oas','-e','OAS_CACHE_QDRANT_URL=http://'+names.index+':6333','-e','OAS_CACHE_EMBEDDING_BASE_URL=http://host.docker.internal:18790/v1','-e','OAS_CACHE_EMBEDDING_MODEL=acceptance-only','-e','OAS_CACHE_EMBEDDING_DIMENSIONS=3','-e','OAS_CACHE_S3_ENDPOINT=http://'+names.objects+':8333','-e','OAS_CACHE_S3_BUCKET=cache','-e','OAS_CACHE_S3_ACCESS_KEY=oas','-e','OAS_CACHE_S3_SECRET_KEY=oas-local-only',builder,'cargo','test','-p','oas-adapters','--features','database-tests','--test','storage','--test','administrators','--test','cache','--test','sites'],{},resolve(reports,'storage.log'));}
    finally{await docker('network','disconnect',network,builder);}
  }
  await checkSuite('contracts',()=>run(process.env.PYTHON||'python',['tests/contracts.py'],{...env,...(existsSync(resolve("artifacts/python-deps"))?{PYTHONPATH:resolve("artifacts/python-deps")}: {})}));
  if(!suiteFailures.length&&process.env.OAS_TEST_REAL_CONTRACTS==='1'&&!process.env.OAS_TEST_FILES?.split(',').includes('site-contract-live.mjs'))await executeSuite('site-contract-live.mjs',env);
  // User authentication is the last integration step after the deterministic
  // core, storage and contract checks; a failed baseline never consumes a login.
  if(!process.env.OAS_TEST_FILES&&!suiteFailures.length){
    if(process.env.OAS_REAL_MANUAL_URL)await executeSuite('manual-sites.mjs',env);
    if(process.env.OAS_REAL_NAMESPACE&&process.env.OAS_TEST_REAL_CONTRACTS!=='1')await executeSuite('real-sites.mjs',env);
  }
  const runtime=readDevelopmentRuntime();
  await writeFile(resolve(reports,'development-runtime.json'),JSON.stringify({before:budget.runtime,after:runtime},null,2));
  verifyDevelopmentRuntime(budget.runtime,runtime);
  if(await fingerprint(root)!==sourceFingerprint)throw Error('Source changed while tests were running');
  if(suiteFailures.length)throw Error('Acceptance suites failed: '+suiteFailures.join(', '));
  completed=true;

}catch(error){failed=error;}
finally{
  if(interactive&&interactiveStarted){
    const deadline=interactiveStarted+interactiveMinutes*60000;
    console.log(JSON.stringify({interactive_environment_held:true,finish_file:finishFile,expires_at:new Date(deadline).toISOString()}));
    while(Date.now()<deadline&&!existsSync(finishFile))await wait(1000);
  }
  try{
    const running=spawnSync('docker',['inspect','--format','{{.State.Running}}',names.browser],{encoding:'utf8',timeout:5000});
    if(running.status===0&&running.stdout.trim()==='true'){recordBrowserRuntime(names.browser,'before-remove',{file:resolve(reports,'browser-runtime.jsonl'),suite:'cleanup'});recordBrowserRuntime(names.interactive,'before-remove',{file:resolve(reports,'browser-runtime.jsonl'),suite:'cleanup',role:'interactive'});}
    else if(completed)throw Error('The completed suite lost its browser before resource verification');
  }catch(error){completed=false;failed??=error;}
  embedding?.closeAllConnections();embedding?.close();
  if(failed)for(const name of [names.api,names.browser]){
    const logs=spawnSync('docker',['logs','--tail','500',name],{encoding:'utf8',timeout:5000});
    await writeFile(resolve(reports,name+'.log'),(logs.stdout||'')+'\n'+(logs.stderr||''));
  }
  if(createdBuilder)await docker('rm','-fv',builder).catch(()=>{});
  if(imageBuilderReady)await docker('buildx','rm','--keep-state',imageBuilder).catch(()=>{});
  await docker('rm','-fv',tag+'-interactive-transfer').catch(()=>{});
  for(const name of Object.values(names).reverse())await docker('rm','-fv',name).catch(()=>{});
  await docker('network','rm',network).catch(()=>{});
  for(const image of Object.values(images))await docker('image','rm',image).catch(()=>{});
  for(const image of newCacheImages)await docker('image','rm',image).catch(()=>{});
  if(budget)try{
    const runtime=readDevelopmentRuntime();
    await writeFile(resolve(reports,'development-runtime.json'),JSON.stringify({before:budget.runtime,after:runtime},null,2));
    verifyDevelopmentRuntime(budget.runtime,runtime);
  }catch(error){completed=false;failed??=error;}
  if(dirname(artifacts)!==resolve(root,'artifacts'))throw Error('Unexpected artifact path');
  await rm(artifacts,{recursive:true,force:true});
  if(completed)await writeFile((process.env.OAS_TEST_FILES||process.env.OAS_TEST_PATTERN)?'artifacts/acceptance-subset.json':'artifacts/acceptance-docker.json',JSON.stringify({version:2,suite:'docker',suites:['rust','database','docker'],run_id:tag,fingerprint:sourceFingerprint,directory:reports,report_directory:reports,full:!process.env.OAS_TEST_FILES&&!process.env.OAS_TEST_PATTERN,completed:true,assertions:proofFiles,images:imageEvidence},null,2));

}
if(failed)throw failed;
