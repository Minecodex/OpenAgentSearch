import { Link } from "react-router-dom";
import { useApp } from "./state";
import { MarkdownView } from "./search";
import { Empty, Facts, Notice, Status } from "./ui";
import { siteFieldLabel, type SitePage } from "./site-types";
import { RawPayload, TraceFieldValues } from "./trace-values";
import { ActionList } from "./trace-browser-action";

function display(value: unknown): string {
  if (value == null || value === "") return "—";
  if (Array.isArray(value)) return value.map(display).join(" · ");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
function completed(run: any) {
  return run.node ? run.verified && run.result?.answer?.supported === true : run.verified;
}

export function SiteTrialResult({ value, page, id, submittedQuery }: { value: any; page: SitePage; id: string; submittedQuery: string }) {
  const { t } = useApp();
  const runs = value.queries?.length ? value.queries : [value];
  const label = (key: string) => siteFieldLabel(page.fields,key,t);
  const empty = runs.every((run: any) => completed(run) && run.result?.empty === true);
  return <section className="site-trial-result" aria-label={t("试查结果", "Trial result")}>
    <header className="site-trial-result-head">
      <h3>{t("试查结果", "Trial result")}</h3>
      <Status value={value.partial ? "partial" : empty ? "empty" : runs.every(completed) ? "success" : "error"} />
      <Link className="text-link" to={"/requests/" + id}>{t("查看请求记录", "View request record")}</Link>
    </header>
    {submittedQuery && <p className="field-help">{t("本次提交的问题", "Submitted question")} · <strong>{submittedQuery}</strong></p>}
    {value.partial && <p className="field-help">{t("部分参数组未完成或未通过核验。以下分别展示各组结果。", "Some parameter groups did not complete or pass verification. Results are shown separately below.")}</p>}
    {runs.map((run: any, index: number) => <article className="site-trial-run" key={index}>
      {runs.length > 1 && <header className="site-trial-result-head">
        <h4>{t("查询", "Query")} {index + 1}</h4>
        <Status value={completed(run) ? run.result?.empty ? "empty" : "success" : "error"} />
      </header>}
      {run.result?.answer?.supported && <><h4>{t("AI 回答", "AI answer")}</h4><MarkdownView text={run.result.answer.answer} /><p className="field-help">{run.result.answer.scope}</p>
        <div className="row-actions">{run.result.answer.citations?.map((ref:string)=>{const doc=run.result.documents?.find((d:any)=>d.id===ref);return doc?<a className="text-link" key={ref} href={doc.url} target="_blank" rel="noreferrer">{doc.title}</a>:null;})}</div></>}
      <h4>{t("AI 解析出的参数", "AI-planned inputs")}</h4>
      {run.node && <p className="field-help">{t("脚本执行后，由平台读取实际材料并由 AI 核对本次问题与条件。", "After script execution, the platform captures live material and AI checks it against this question and its conditions.")}</p>}
      {run.flow && <p className="field-help">{run.flow.cache_hit ? t("已复用查询流程", "Reused saved workflow") : t("已学习并通过独立重放验证", "Learned and independently replayed")}
        {run.flow.replay_verified && !value.partial ? t(" · 网页已自动启用", " · Webpage activated") : ""}</p>}
      {Object.keys(run.parameters || {}).length ? <Facts items={Object.entries(run.parameters).map(([key, value]) => [label(key), display(value)])} />
        : <p className="field-help">{t("本次查询没有额外表单参数。", "This query has no additional form parameters.")}</p>}
      {run.result?.collection && <p className="field-help">{t("平台取材", "Platform collection")} · {run.result.collection.document_count} {t("个区域", "regions")} · {run.result.collection.characters} {t("字符", "characters")}{run.result.collection.material_truncated ? t(" · 已按问题或限额截取，覆盖范围见回答说明", " · Selected to the question or limit; see answer scope") : ""}</p>}
      <h4>{t("网页原文", "Webpage material")}</h4>
      {completed(run) ? run.result?.empty ? <Empty>{t("本次查询没有匹配结果。", "No matching results for this query.")}</Empty>
        : <div className="site-trial-material"><MarkdownView text={run.result?.body || ""} /></div>
        : <Notice error={run.error?.message || t("未通过本次提交的归属核验，请查看执行证据。", "The result could not be verified against this submission. Inspect the execution evidence.")} />}
      <details className="site-trial-evidence">
        <summary>{t("执行与核验证据", "Execution and verification evidence")}</summary>
        <div className="form-stack">
          <Facts items={[
            [t("提交方式", "Submission method"), run.result?.submission?.kind === "navigation" ? t("访问结果链接", "Open result link") : run.result?.submission ? t("提交查询", "Submit query") : "—"],
            [t("实际表单值", "Actual form values"), (run.result?.submission?.submitted_fields || []).filter((field: any) => field.name).map((field: any) => `${field.label || field.name}: ${display(field.display_value ?? field.value)}`).join(" · ") || "—"],
          ]} />
          {!!Object.keys(run.constraints || {}).length && <section><h4>{t("结果约束", "Result constraints")}</h4>
            <TraceFieldValues value={run.constraints} fields={page.fields}/></section>}
          {!!run.actions?.length && <ActionList value={run.actions}/>}
          <RawPayload title={t("原始核验记录", "Raw verification record")} value={run}/>
        </div>
      </details>
    </article>)}
  </section>;
}
