import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, write } from "./api";
import { useApp } from "./state";
import { Btn, Dialog, Field, Facts, Notice, Status } from "./ui";
import { localTimestamp } from "./date-time";
import { sitePath, siteFieldLabel, type SitePage } from "./site-types";
import { cancelSiteTask, useSiteTask } from "./site-task";
import { SiteTrialResult } from "./site-trial-result";
import { SiteTrialDiagnostics } from "./site-trial-diagnostics";

export function SiteTrial({ project, page, close, saved }: { project: string; page: SitePage; close: () => void; saved: () => void }) {
  const { t } = useApp();
  const [current, setCurrent] = useState(page), [query, setQuery] = useState(""), [submitted, setSubmitted] = useState(""), [examples, setExamples] = useState<string[]>([]);
  const [id, setId] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  const task = useSiteTask(project, id), path = sitePath(project) + "/site-pages/" + encodeURIComponent(page.id);
  const running = !!id && ["pending", "running"].includes(task.data?.state || "pending"), progress = task.data?.result as any;
  const phases: Record<string,string> = {executing:t("正在执行查询脚本", "Running the query script"),collecting:t("平台正在读取网页结果", "Collecting webpage results"),selecting:t("正文较长，AI 正在按需选区", "AI is selecting regions for an oversized page"),answering:t("AI 正在核对并回答", "Checking evidence and answering")};
  useEffect(() => { let active=true; void api<{ page: SitePage; node: { sample_queries?: string[] } }>(path + "/node").then(v => { if(active){setCurrent(v.page);setExamples(v.node?.sample_queries || []);} }).catch(setError); return()=>{active=false;}; }, [path]);
  useEffect(() => { if (id && ["complete", "error", "cancelled", "expired"].includes(task.data?.state || "")) { saved(); void api<SitePage>(path).then(setCurrent).catch(setError); } }, [id, task.data?.state, path]);
  async function run() {
    if (busy || running || !query.trim()) return;
    setBusy(true); setError(undefined);
    try { const next=await write(path + "/node-test", {query:query.trim(),current_time:localTimestamp(),expected_version:current.version});setSubmitted(query.trim());setId(next.id); }
    catch (e) {setError(e);} finally {setBusy(false);}
  }
  const labels=(values:Record<string,unknown>)=>Object.entries(values || {}).map(([key,value])=>[siteFieldLabel(page.fields,key,t),String(value)] as [string,string]);
  return <Dialog title={t("网页试用", "Webpage trial") + " · " + page.name} close={() => { if (running) void cancelSiteTask(project, id).catch(() => {}); close(); }}
    footerActions={<>{running && <Btn onPress={() => void cancelSiteTask(project, id).then(() => task.refetch()).catch(setError)}>{t("取消", "Cancel")}</Btn>}<Btn primary disabled={!query.trim() || query.length>2048 || busy || running || !page.node || page.node.state === "stale"} pending={busy || running} onPress={() => void run()}>{t("开始试用", "Run trial")}</Btn></>}>
    <div className="form-stack site-form"><Notice error={error || task.error || task.data?.error?.message} />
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
