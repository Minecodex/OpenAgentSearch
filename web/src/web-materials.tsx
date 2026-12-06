import { useQueries } from "@tanstack/react-query";
import type { Entity } from "./api";
import { useApp } from "./state";
import { Empty, Facts, Notice, Status } from "./ui";
import { ExecutionTabs } from "./execution-tabs";
import { ArchivedMaterials } from "./material-preview";
import { StagePresentation } from "./stages";
import { isSiteSourceProjection, isSnippetMaterial, linkedMaterialPage, preferredMaterialSpan, savedSiteSourceText, type MaterialPage } from "./trace-model";
import { retryRequestRead, useRequestRead } from "./request-access";
import { testOutcome } from "./request-display";
import { traceValue } from "./trace-labels";
import { MarkdownView } from "./search";
import { traceLabel } from "./trace-labels";
import { pairs, str } from "./trace-payload";
import { TraceFacts } from "./trace-values";
import { RecordedQueryConditions } from "./trace-site-result";

function parameterCaption(parameters: unknown, t: (zh:string, en:string)=>string) {
  return pairs(parameters).filter(([, v]) => typeof v === "string" || typeof v === "number")
    .map(([key, value]) => traceLabel(key, t) + " " + value).join(" · ");
}

export function WebMaterials({requestId, pages, activeSpanId, calls, record, evidence, siteDetail, select, openCandidate, openCall}: {
  requestId: string;
  pages: MaterialPage[];
  activeSpanId: string;
  calls: Entity[];
  record: Entity;
  evidence: Entity;
  siteDetail?: {data?: Entity; error?: unknown; isLoading: boolean};
  select: (spanId: string) => void;
  openCandidate: (candidateId: string) => void;
  openCall: (callId: string) => void;
}) {
  const {t} = useApp();
  const readRequest = useRequestRead(requestId);
  const page = linkedMaterialPage(pages, activeSpanId) || pages[0];
  const attempt = page?.attempts.find(s => s.span_id === activeSpanId) || (page && preferredMaterialSpan(page));
  const suppliedKind = page?.candidate?.material;
  const snippet = isSnippetMaterial(suppliedKind);
  const inlineCalls = !page?.attempts.length || snippet ? calls.filter(call =>
    page?.candidate?.hits?.some((hit:Entity) => hit.call_id === call.call_id)) : [];
  const siteSnippetCalls = new Set(snippet ? inlineCalls.filter(call => call.stage === "site_query").map(call => call.call_id) : []);
  const siteSnippet = siteSnippetCalls.size > 0;
  const ids = page?.site ? [] :
    [...new Set([page?.root?.span_id, ...page?.attempts.map(s => s.span_id) || [], ...inlineCalls.map(call => call.span_id)].filter(Boolean))];
  const payloads = useQueries({queries: ids.map(spanId => ({
    queryKey: ["span", requestId, spanId],
    queryFn: () => readRequest<Entity>("/spans/" + spanId),
    retry: retryRequestRead,
  }))});
  if (!page || !attempt) return <Empty>{t("暂无网页材料", "No webpage materials recorded")}</Empty>;
  const root = payloads.find(q => q.data?.span.span_id === page.root?.span_id)?.data;
  const detail = page.site ? siteDetail : payloads.find(q => q.data?.span.span_id === attempt.span_id);
  const related = calls.filter(call => call.span_id === attempt.span_id);
  const replay = page.site ? page.site.replay : siteSnippet ? [] : page.attempts.length ? detail?.data?.replay || [] : payloads.flatMap(q => q.data?.replay || [])
    .filter(m => m.kind !== "model" && (m.source_id === page.candidate?.source_id || m.url === page.url));
  const uniqueReplay = [...new Map<string, Entity>(replay.map((m:Entity) => [m.material_id, {...m, title:page.title || m.title}])).values()];
  const reason = root?.output?.reason || page.candidate?.material_reason;
  const kind = suppliedKind || ((root?.output?.segments > 0 || uniqueReplay.length) ? (page.attempts.length ? "reader_body" : "inline_body") : undefined);
  const successful = page.attempts.filter(s => s.status === "success").length;
  const savedReplay: Entity[] = payloads.flatMap(q => q.isError ? [] : q.data?.replay || []);
  const siteSnippetReplay = siteSnippet ? savedReplay.filter(m => siteSnippetCalls.has(m.call_id)) : [];
  const finalSnippet = snippet ? [...new Map<string, Entity>((siteSnippet ? siteSnippetReplay : savedReplay)
    .filter(m => siteSnippet ? m.material_role === "source_projection" && isSiteSourceProjection(m, page.candidate?.source_id) :
      m.kind !== "model" && (m.source_id === page.candidate?.source_id || m.url === page.url))
    .map((m:Entity) => [m.material_id, {...m,title:page.title || m.title}])).values()] : [];
  const historical = siteDetail?.isLoading ? undefined : page.site?.historical;
  const snippetText = siteSnippet && page.candidate ?
    savedSiteSourceText(siteSnippetReplay, page.candidate, evidence) : undefined;
  const inspect = <>
    <Notice error={detail?.error}/>
    {detail?.isLoading && <Empty>{t("读取网页材料…", "Loading webpage materials…")}</Empty>}
    {detail?.data && page.attempts.length > 0 && <StagePresentation span={detail.data} record={record} evidence={evidence} openCandidate={openCandidate}/>}
    <ArchivedMaterials key={page.id} requestId={requestId} materials={uniqueReplay} historical={historical} siteResult={!!page.site}/>
    {!siteSnippet && detail?.data && !uniqueReplay.length && !historical && <p className="muted">{t("此次处理未保存可回放的网页材料。", "No archived webpage was saved for this attempt.")}</p>}
    {page.site && detail?.data && !detail.error && <details>
      <summary>{t("执行诊断", "Execution diagnostics")}</summary>
      <StagePresentation span={detail.data} record={record} evidence={evidence} openCandidate={openCandidate}/>
    </details>}
    {!page.site && !!related.length && <div className="stage-endpoints">{related.map(call => <button className="text-link" key={call.call_id} onClick={() => openCall(call.call_id)}>
      {call.endpoint_name} · {call.execution_ms} {t("毫秒", "ms")} ↗
    </button>)}</div>}
  </>;
  return <ExecutionTabs kind="page" label={t("网页材料", "Webpage materials")} items={pages.map(page => {
    const parameters = page.site && parameterCaption(page.site.parameters, t);
    const title = page.title || t("网页材料", "Webpage material");
    return {id:page.id, title: parameters ? `${title} · ${parameters}` : title, status:page.status, duration:page.duration};
  })} value={page.id} change={id => {const next=pages.find(page => page.id===id);if(next)select(preferredMaterialSpan(next).span_id);}}>
    <div className="web-material-page">
      <h3 className="web-material-title">{page.title || t("网页材料", "Webpage material")}</h3>
      <p className="source-address">{page.url}</p>
      {page.site ? <div className="trace-reading"><TraceFacts items={[
        [t("材料结果", "Material result"), <Status value={page.status}/>],
        [t("核验结果", "Verification result"), page.site.verified === true ? t("已核验", "Verified") :
          page.site.verified === false ? t("未通过", "Not verified") : null],
      ]}/>
        <RecordedQueryConditions input={{parameters:page.site.parameters,constraints:page.site.constraints,fields:page.site.fields}}/>
        {!!page.site.submissionFields?.length && <details><summary>{t("实际提交的表单值", "Submitted form values")}</summary>
          <TraceFacts items={page.site.submissionFields.map(f => [str(f.label) || str(f.name),
            f.type === "password" ? t("已隐藏", "Hidden") : String(f.display_value ?? f.value ?? "—")])}/>
        </details>}
      </div> : <Facts items={[
        [t("材料结果", "Material result"), <Status value={page.status}/>],
        [t("最终采用", "Final material"), kind === "search_snippet" ? t("搜索简介", "Search snippet") :
          kind ? traceValue("material",kind,t) : root ? t("未取得可用材料", "No usable material") : t("正在读取", "Loading")],
        [t("取文尝试", "Reader attempts"), page.attempts.length ? `${page.attempts.length} · ${t("成功", "successful")} ${successful}` : t("无需调用正文接入点", "No reader endpoint was called")],
      ]}/>}
      {page.site?.reason && <p className="notice">{testOutcome(page.site.reason,t)}</p>}
      {reason && <p className="notice">{t("材料处理原因：", "Material processing reason: ")}{testOutcome(reason,t)}</p>}
      {snippet && <section className="final-snippet">
        <h3>{t("最终采用的搜索简介", "Final search snippet")}</h3>
        {finalSnippet.length ? <ArchivedMaterials requestId={requestId} materials={finalSnippet} projectionOnly/> : siteSnippet ?
          snippetText ? <pre className="code-box">{snippetText}</pre> :
            <p className="muted">{payloads.some(q => q.isLoading) ? t("正在读取搜索简介…", "Loading the search snippet…") :
              t("未保存完整的最终搜索简介。", "The complete final search snippet was not saved.")}</p> : <>
          <p className="muted">{t("搜索简介预览", "Search snippet preview")}</p>
          <MarkdownView text={page.candidate?.snippet_preview || ""}/>
        </>}
      </section>}
      {page.attempts.length ? <ExecutionTabs label={t("取文尝试", "Reader attempts")} items={page.attempts.map(span => ({
        id:span.span_id, title:calls.find(call => call.span_id===span.span_id)?.endpoint_name || t("正文接入点", "Reader endpoint"), status:span.status, duration:span.duration_ms,
      }))} value={attempt.span_id} change={select}>{inspect}</ExecutionTabs> : inspect}
    </div>
  </ExecutionTabs>;
}
