import { MarkdownView } from "./search";
import { useApp } from "./state";
import { isObject, rows, str } from "./trace-payload";
import { StageData, TraceList } from "./trace-values";

// A replay contains this call's scores. The scoring stage separately displays
// the final selection across calls.
export function TraceAnswer({ value, input }: { value: unknown; input?: unknown }) {
  const { t } = useApp();
  if (!isObject(value) || value.error || value.code) return <StageData value={value}/>;
  if (Array.isArray(value.queries)) return <section><h4>{t("生成的查询", "Generated queries")}</h4>
    <StageData value={value.queries}/></section>;
  if (Array.isArray(value.scores)) {
    const candidates = rows(isObject(input) ? input.candidates : null);
    return <section><h4>{t("本次候选评分", "Scores from this call")}</h4>
      <TraceList items={rows(value.scores)}>{row => {
        const candidate = candidates.find(c => c.candidate_id === row.candidate_id);
        return <div className="trace-score-row"><strong>{str(candidate?.title) || str(row.candidate_id)}</strong>
          <span>{typeof row.score === "number" && row.score + " / 100"}</span>
          {typeof row.relevant === "boolean" && <small>{row.relevant ? t("相关", "Relevant") : t("不相关", "Not relevant")}</small>}
        </div>;
      }}</TraceList>
    </section>;
  }
  if (typeof value.summary !== "string" && !Array.isArray(value.passages)) return <StageData value={value}/>;
  return <div className="trace-reading">
    {typeof value.summary === "string" && <section><h4>{t("总结", "Summary")}</h4>
      {value.summary ? <MarkdownView text={value.summary}/> : <p className="muted">{t("本次总结为空", "Empty summary")}</p>}
    </section>}
    {Array.isArray(value.passages) && <section><h4>{t("段落分析结果", "Passage assessments")}</h4>
      <StageData value={value.passages}/></section>}
    {Array.isArray(value.citations) && <section><h4>{t("引用", "Citations")}</h4>
      <ul className="trace-tags">{rows(value.citations).map((citation, i) =>
        <li key={i}>{[str(citation.source_id), str(citation.segment_id)].filter(Boolean).join(" · ")}</li>)}</ul>
      {!value.citations.length && <p className="muted">{t("本次没有引用", "No citations returned")}</p>}
    </section>}
  </div>;
}
