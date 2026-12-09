import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, write } from "./api";
import { useApp } from "./state";
import { Btn, Dialog, Field, Facts, Notice, Status } from "./ui";
import { localTimestamp } from "./date-time";
import { sitePath, siteFieldLabel, type SitePage, type SiteTask } from "./site-types";
import { cancelSiteTask, useSiteTask } from "./site-task";
import { SiteTrialResult } from "./site-trial-result";
import { SiteTrialDiagnostics } from "./site-trial-diagnostics";

export function SiteTrial({ project, page, close, saved }: { project: string; page: SitePage; close: () => void; saved: () => void }) {
  const { t } = useApp();
  const [current, setCurrent] = useState(page), [query, setQuery] = useState(""), [submitted, setSubmitted] = useState(""), [examples, setExamples] = useState<string[]>([]);
  const [id, setId] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  const cancelled = useRef(false), activeId=useRef(""), [suiteProgress,setSuiteProgress]=useState(""), [expected,setExpected]=useState("");
  const task = useSiteTask(project, id), path = sitePath(project) + "/site-pages/" + encodeURIComponent(page.id);
  const running = !!id && ["pending", "running"].includes(task.data?.state || "pending"), progress = task.data?.result as any;
  const phases: Record<string,string> = {executing:t("正在执行查询脚本", "Running the query script"),collecting:t("平台正在读取网页结果", "Collecting webpage results"),selecting:t("正文较长，AI 正在按需选区", "AI is selecting regions for an oversized page"),answering:t("AI 正在核对并回答", "Checking evidence and answering")};
  useEffect(() => { let active=true; void api<{ page: SitePage; node: { sample_queries?: string[] } }>(path + "/node").then(v => { if(active){setCurrent(v.page);setExamples(v.node?.sample_queries || []);} }).catch(setError); return()=>{active=false;}; }, [path]);
  useEffect(() => { if (id && ["complete", "error", "cancelled", "expired"].includes(task.data?.state || "")) { saved(); void api<SitePage>(path).then(setCurrent).catch(setError); } }, [id, task.data?.state, path]);
  async function run() {
    if (busy || running || !query.trim()) return;
    setBusy(true); setError(undefined);
    setExpected("");setSuiteProgress("");
    try { const next=await write(path + "/node-test", {query:query.trim(),current_time:localTimestamp(),expected_version:current.version});setSubmitted(query.trim());setId(next.id); }
    catch (e) {setError(e);} finally {setBusy(false);}
  }
  async function runSuite() {
    const cases=current.node?.acceptance_cases;
    if(busy||running||!cases?.length)return;
    const first=cases.find(c=>c.expected==="ready");
    if(!first)return;
    cancelled.current=false;setBusy(true);setError(undefined);
    const sequence=[...cases,first];
    try {
      for(const [index,testCase] of sequence.entries()) {
        if(cancelled.current)break;
        setSuiteProgress(`${index+1} / ${sequence.length}`);setExpected(testCase.expected);
        const fresh=await api<SitePage>(path);
        if(cancelled.current)break;
        const next=await write(path+"/node-test",{query:testCase.query,current_time:localTimestamp(),expected_version:fresh.version});
        activeId.current=next.id;setId(next.id);setSubmitted(testCase.query);
        if(cancelled.current){await cancelSiteTask(project,next.id);break;}
        let finished:SiteTask|undefined;
        while(!cancelled.current) {
          finished=await api<SiteTask>(sitePath(project)+"/site-tasks/"+next.id);
          if(!["pending","running"].includes(finished.state))break;
          await new Promise(resolve=>setTimeout(resolve,400));
        }
        if(cancelled.current)break;
        const semanticError=({unsupported:"SITE_QUERY_UNSUPPORTED",ambiguous:"SITE_INPUT_AMBIGUOUS"} as Record<string,string>)[testCase.expected];
        if(semanticError ? finished?.error?.code!==semanticError : finished?.state!=="complete"||!finished.result?.queries?.every((q:any)=>q.node.status===testCase.expected&&q.result.answer.empty===(testCase.expected==="empty"))) {
          throw new Error(t("验收未通过，请查看本次诊断。", "Acceptance failed. Inspect this run's diagnostics."));
        }
      }
      if(!cancelled.current){const fresh=await api<SitePage>(path);setCurrent(fresh);saved();if(!fresh.node?.can_enable)throw new Error(t("本次请求已完成，但验收覆盖仍不完整。", "The requests finished, but acceptance coverage is incomplete."));}
    } catch(e){setError(e);} finally{setBusy(false);activeId.current="";}
  }
  function stop() {cancelled.current=true;const key=activeId.current||id;if(key)return cancelSiteTask(project,key).then(()=>task.refetch());return Promise.resolve();}
  const labels=(values:Record<string,unknown>)=>Object.entries(values || {}).map(([key,value])=>[siteFieldLabel(page.fields,key,t),String(value)] as [string,string]);
  const evidence=(current.node?.acceptance?.cases || {}) as Record<string,{request_ids?:string[];outcome?:string}>;
  const firstReady=current.node?.acceptance_cases?.find(c=>c.expected==="ready")?.id;
  return <Dialog title={t("网页试用", "Webpage trial") + " · " + page.name} close={() => { if (running||busy) void stop().catch(() => {}); close(); }}
    footerActions={<>{(running||busy) && <Btn onPress={() => void stop().catch(setError)}>{t("取消", "Cancel")}</Btn>}{!!current.node?.acceptance_cases?.length&&<Btn disabled={busy||running||current.node.state==="stale"} pending={busy} onPress={()=>void runSuite()}>{t("运行全部验收", "Run acceptance suite")}</Btn>}<Btn primary disabled={!query.trim() || query.length>2048 || busy || running || !page.node || page.node.state === "stale"} pending={running&&!busy} onPress={() => void run()}>{t("开始试用", "Run trial")}</Btn></>}>
    <div className="form-stack site-form"><Notice error={error || task.error || ((expected==="unsupported"&&task.data?.error?.code==="SITE_QUERY_UNSUPPORTED"||expected==="ambiguous"&&task.data?.error?.code==="SITE_INPUT_AMBIGUOUS")?undefined:task.data?.error?.message)} />
      {!!suiteProgress&&<p role="status">{t("验收进度", "Acceptance progress")} · {suiteProgress}</p>}
      {current.node?.scope&&<section><h4>{t("当前能力范围", "Current capability")}</h4><p className="field-help">{current.node.scope.operation} · {current.node.scope.time_range} · {current.node.scope.coverage}</p></section>}
      {!current.node?.can_enable&&<p className="field-help">{t("开启前需完成当前版本的全部验收场景，并在新会话重复首个成功场景。单次查询成功不授予开启资格。", "Activation requires every acceptance case for this version and a repeat of the first successful case in a fresh session. One successful query does not grant activation.")}</p>}
      {!!current.node?.acceptance_cases?.length&&<ul className="site-acceptance-cases">{current.node.acceptance_cases.map(c=>{
        const count=evidence[c.id]?.request_ids?.length||0,passed=evidence[c.id]?.outcome===c.expected&&count>=(c.id===firstReady?2:1);
        return <li key={c.id}><Status value={passed?"success":"pending"}/><span>{c.query}</span>{c.id===firstReady&&count===1&&<span className="field-help">{t("需在新会话再运行一次", "Repeat in a fresh session")}</span>}</li>;
      })}</ul>}
      {task.data?.state === "error" && <SiteTrialDiagnostics error={task.data.error} />}
      {task.data?.state === "cancelled" && <p role="status">{t("试用已取消，可以修改问题后重新运行。", "The trial was cancelled. Edit the question and run again.")}</p>}
      <p className="field-help">{t("描述你想查询的问题。AI 会解析参数，调用脚本，再由平台读取结果并生成有来源的回答；完整试用成功后可手动开启。", "Describe your question. AI plans the inputs, the script runs the query, and the platform collects results for a sourced answer. A successful complete trial allows manual activation.")}</p>
      <Field label={t("你的问题", "Your question")} value={query} change={setQuery} multiline required disabled={busy || running} placeholder={t("说明查询目标、日期，以及想了解的信息。", "Describe the target, date and information you need.")} />
      {!!examples.length && <div className="row-actions">{examples.slice(0,2).map((example,index)=><Btn key={index} small disabled={busy || running} onPress={()=>setQuery(example)}>{t("示例", "Example")} {index+1}</Btn>)}</div>}
      {running && <><Status value="running" /><p role="status">{phases[progress?.phase] || t("AI 正在分析问题和参数", "AI is planning the query inputs")}</p>
        {progress?.planned_queries?.map((plan:any,index:number)=><section className="form-stack" key={index}><h4>{t("AI 解析出的参数", "AI-planned inputs")}</h4><Facts items={labels(plan.parameters)} />{!!Object.keys(plan.constraints || {}).length && <><h4>{t("需要核对的查询条件", "Conditions to check")}</h4><Facts items={labels(plan.constraints)} /></>}<p className="field-help">{(plan.requested_outputs || []).join(" · ")}</p></section>)}</>}
      {id && task.data?.state !== "complete" && <Link className="text-link" to={"/requests/" + id}>{t("查看请求记录", "View request record")}</Link>}
      {task.data?.state === "complete" && <>{current.node?.can_enable && current.node.trial?.request_id === id && <p role="status">{t("试用成功，可返回列表开启。", "Trial successful. You can enable the entry in the list.")}</p>}<SiteTrialResult value={task.data.result} page={current} id={id} submittedQuery={submitted} /></>}
    </div>
  </Dialog>;
}
