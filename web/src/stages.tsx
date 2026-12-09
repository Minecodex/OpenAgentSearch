import { CacheLookupStage, CacheReadStage } from "./cache-trace";
import { recordedSearchHits } from "./cache-trace-model";
import { StageData, RawPayload } from "./trace-values";
import { SiteStage, isSiteStage } from "./trace-site-stage";
import { TraceAnswer } from "./trace-answer";
import { rewriteView } from "./rewrite-view";
import { testOutcome } from "./request-display";
import { CandidateTable } from "./candidate-table";
import { RequestParameters } from "./request-parameters";
import type { Entity } from "./api";
import { useApp } from "./state";
import { Facts } from "./ui";
import { MarkdownView, SearchCards, SearchResultRows } from "./search";
const stages: Record<string, [string, string]> = {
  admit: ["请求准入", "Admission"],
  rewrite: ["问题改写", "Query rewriting"],
  site_understand:["问题理解","Question understanding"],
  site_analyze:["网页分析","Webpage analysis"],
  site_plan:["网页参数规划","Webpage planning"],
  site_step:["浏览器动作","Browser action"],
  site_collect:["AI 区域选择","AI region selection"],
  site_answer:["网页条件核对与回答","Webpage checks and answer"],
  site_resolve_option:["网页候选解析","Webpage candidate resolution"],
  site_query:["网页查询与核验","Webpage query and verification"],
  search: ["网页搜索", "Web search"],
  cache_lookup:["缓存检索","Cache lookup"],
  cache_read:["读取缓存正文","Cached article read"],
  dedup: ["候选去重", "Deduplication"],
  score: ["候选评分", "Candidate scoring"],
  materials: ["网页材料", "Webpage materials"],
  source: ["来源处理", "Source preparation"],
  extract: ["提取正文", "Article extraction"],
  segments: ["分段分析", "Passage analysis"],
  compress: ["证据压缩", "Evidence compression"],
  synthesis: ["整体总结", "Synthesis"],
  test: ["连通测试", "Capability test"],
};
export function useStageLabel() {
  const { t } = useApp();
  return (value: string) => (stages[value] ? t(...stages[value]) : value);
}
export { StageData } from "./trace-values";
export function StagePresentation({
  span,
  evidence,
  openCandidate,
  record,
  evidenceLoading,
  showRaw = true,
}: {
  span: Entity;
  evidence: Entity;
  record: Entity;
  openCandidate: (id: string) => void;
  evidenceLoading?: boolean;
  showRaw?: boolean;
}) {
  const { t } = useApp();
  const stage = span.span?.stage;
  const rawPayload = <RawPayload title={t("原始执行载荷", "Raw execution payload")}
    value={{ input: span.input, output: span.output }}/>;
  if (isSiteStage(stage)) return <>
    <SiteStage stage={stage} input={span.input} output={span.output} diagnostics={span.diagnostics}
      failed={span.span?.status === "error"}/>
    {showRaw && rawPayload}
  </>;
  const rewrite = stage === "rewrite" ? rewriteView(span,evidence,record) : null;
  if (stage === "admit" && record.snapshot?.project)
    return (
      <RequestParameters
        op={record.metadata.operation}
        input={record.request_payload || {}}
        project={record.snapshot.project}
      />
    );
  const test = record.metadata.origin.endsWith("_test");
  return (
    <>
          {span.output?.search_readiness && <Facts items={[
            [t("卡片等待结果","Card readiness"),({ai_answer_ready:t("AI 回答已完成并稳定","AI answer complete and stable"),material_ready:t("搜索材料已就绪","Search material ready"),deadline_material:t("预算到期，交付已有材料","Budget reached; returning available material")} as Record<string,string>)[span.output?.search_readiness.return_reason] || "—"],
            [t("AI 回答状态","AI answer state"),({none:t("未发现","Not found"),pending:t("未完成或缺少引用","Incomplete or missing citations"),ready:t("已完成","Complete")} as Record<string,string>)[span.output?.search_readiness.answer_state] || "—"],
            [t("普通卡片","Ordinary cards"),span.output?.search_readiness.card_count],
            [t("提交后耗时","Elapsed after submission"),span.output?.search_readiness.elapsed_ms+" ms"],
          ]} />}
      {stage === "cache_lookup"
        ? <CacheLookupStage span={span} evidence={evidence} record={record} loading={evidenceLoading} openCandidate={openCandidate} />
        : <SearchCards cards={span.output?.cards || []} className="source-card" />}
      {stage === "cache_read" && <CacheReadStage span={span} evidence={evidence} record={record} openCandidate={openCandidate} />}
      {!test && stage === "rewrite" && (
        <>
        {rewrite && <Facts items={[
          [t("请求改写数","Requested rewrites"),rewrite.requested],
          [t("有效改写数","Usable rewrites"),rewrite.used],
          [t("处理结果","Outcome"),({used:t("已生成有效查询","Usable queries generated"),fallback:t("已回退原问题","Original-query fallback"),failed:t("未生成可用查询","No usable query")} as Record<string,string>)[rewrite.state]],
          [t("回退原因","Fallback reason"),rewrite.fallback_reason==="no_usable_rewrite"?t("重复、空白或无效改写","Duplicate, blank or invalid rewrites"):rewrite.fallback_reason?testOutcome(rewrite.fallback_reason,t):"—"],
        ]} />}
        <div className="variant-cards">
          {[
            { variant_id: "Q0", query: span.input?.query },
            ...(rewrite?.entries || []),
          ].map((q: Entity, index: number) => (
            <article className="source-card" key={q.variant_id || q.state+index}>
              <small>{q.variant_id || ({duplicate_original:t("与原问题重复，未搜索","Duplicate original; not searched"),duplicate_rewrite:t("重复改写，未搜索","Duplicate rewrite; not searched"),invalid:t("无效改写，未搜索","Invalid rewrite; not searched"),over_limit:t("超出数量，未搜索","Beyond limit; not searched"),not_searched:t("未执行该查询","Query not executed")} as Record<string,string>)[q.state]}{q.variant_id === "Q0" && record.snapshot?.project?.search_original_query === false
                ? t(" · 仅作评分和总结依据，不参与搜索", " · Scoring and synthesis context; excluded from search") : ""}</small>
              <p>{q.query}</p>
            </article>
          ))}
        </div>
        </>
      )}
      {!test && stage === "search" && Array.isArray(span.output?.hits) && (
        <>
          <h3>
            {span.input?.variant_id} · {span.input?.query}
          </h3>
          <p>
            {t("原始命中", "Raw hits")} {span.output?.hits?.length ?? "—"} ·{" "}
            {t("唯一网页", "Unique pages")}{" "}
            {
              new Set(
                (span.output?.hits || []).map(
                  (h: Entity) => h.url?.split("#")[0],
                ),
              ).size
            }
          </p>
          <div className="hit-list"><SearchResultRows
            items={recordedSearchHits(span.output.hits, evidence.candidates || [])}
            openCandidate={openCandidate} /></div>
        </>
      )}
      {!test && stage === "score" && (
        <>
          <h3>
            {t("评分批次", "Score batch")} · {span.input?.batch_id}
          </h3>
          <CandidateTable candidates={evidence.candidates || (span.input?.candidates || []).map((c:Entity)=>({
            ...c,...span.output?.scores?.find((score:Entity)=>score.candidate_id===c.candidate_id),
          }))} openCandidate={openCandidate}/>

        </>
      )}
      {stage === "source" && <p className="muted">
        {t("来源处理为已选网页准备总结材料，并记录正文可用性与处理结果。提取正文阶段展示各接入点的取文尝试。",
           "Source preparation records the usable evidence and processing result for a selected page. Article extraction shows each reader attempt.")}
      </p>}
      {!test && stage === "segments" && (
        <>
          <h3>
            {span.input?.source_id} · {span.input?.segment_id}
          </h3>
          <MarkdownView text={span.output?.summary || ""} />
          {Array.isArray(span.output?.passages) && <StageData value={span.output.passages}/>}
        </>
      )}
      {stage === "dedup" && evidence.candidates?.length > 0 && (
        <div className="stage-candidates">
          {evidence.candidates.map((c: Entity) => (
            <button
              key={c.candidate_id}
              className="candidate-row"
              onClick={() => openCandidate(c.candidate_id)}
            >
              <span>
                <b>{c.title || c.url}</b>
                <small>
                  {c.hits?.length ?? "—"} {t("次命中", "hits")}
                </small>
              </span>
              <small>{c.score ?? "—"} / 100</small>
            </button>
          ))}
        </div>
      )}
      {!(stage === "cache_lookup" || stage === "cache_read") && (test ||
        ![
          "search",
          "dedup",
          "rewrite",
          "score",
          "extract",
          "segments",
        ].includes(stage) ||
        !span.output ||
        span.output?.code) && (
        <>
          <h3>{t("实际输入", "Actual input")}</h3>
          <StageData value={span.input} />
          <h3>{t("实际输出", "Actual output")}</h3>
          {["synthesis", "compress", "cache_summary"].includes(stage) ?
            <TraceAnswer value={span.output} input={span.input}/> : <StageData value={span.output}/>}
        </>
      )}

      {rawPayload}
    </>
  );
}
