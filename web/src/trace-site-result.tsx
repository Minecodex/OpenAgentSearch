import { useApp } from "./state";
import { MarkdownView } from "./search";
import { StageData, TraceFacts } from "./trace-values";
import { object, pairs, rows, str, strings, type TraceObject } from "./trace-payload";
import { traceLabel } from "./trace-labels";

export function RecordedQueryConditions({ input }: { input: TraceObject }) {
  const { t } = useApp();
  const fields = rows(input.fields);
  const label = (key: string) => str(fields.find(field => field.key === key)?.label) || traceLabel(key, t);
  const parameters = pairs(input.parameters), constraints = pairs(input.constraints);
  const extra = constraints.filter(([key, value]) => !parameters.some(([name, actual]) => name === key && JSON.stringify(actual) === JSON.stringify(value)));
  if (!parameters.length && !extra.length) return null;
  return <section className="trace-query-facts"><h4>{t("查询条件", "Query conditions")}</h4>
    <TraceFacts items={[
      ...parameters.map(([key, value]): [string, React.ReactNode] => [label(key), <StageData value={value} field={key}/>]),
      ...extra.map(([key, value]): [string, React.ReactNode] => [label(key) + (parameters.some(([name]) => name === key) ? t("（结果要求）", " (required result)") : ""), <StageData value={value} field={key}/>]),
    ]}/>
  </section>;
}

export function SiteCollectionResult({ input, output }: { input: TraceObject; output: TraceObject }) {
  const { t } = useApp();
  const selected = strings(output.region_refs), trigger = object(input.selection_trigger);
  return <>
    <RecordedQueryConditions input={input}/>
    <section className="trace-result-summary"><h4>{t("选区结果", "Region selection result")}</h4>
      {trigger.reason === "character_limit" && <p className="notice">{t("正文超过10万字符，已按需使用AI选区。", "The page exceeded 100,000 characters; AI region selection was required.")}</p>}
      {trigger.reason === "model_context" && <p className="notice">{t("整页回答请求超出所配置模型的输入预算，已按需使用AI选区。", "The whole-page answer request exceeded the configured model budget; AI region selection was required.")}</p>}
      <p>{str(output.reason) || (selected.length ? t("已选取符合本次查询条件的网页内容，供回答核对。", "Relevant page content selected for answer verification.") : t("未记录可用的取材结果。", "No usable collection result was recorded."))}</p>
      {typeof output.max_records === "number" && <p className="muted">{t("本次读取前", "Read the first ")}{output.max_records}{t("条结果", " results")}</p>}
    </section>
  </>;
}

export function SiteAnswerResult({ input, output }: { input: TraceObject; output: TraceObject }) {
  const { t } = useApp();
  const missing = strings(output.missing), supported = output.supported === true;
  const collection = object(input.collection), documents = rows(input.documents);
  const incomplete = collection.material_truncated === true || documents.some(d => d.truncated === true);
  return <>
    <RecordedQueryConditions input={input}/>
    {collection.selection_mode === "full_page" && <p className="muted">{t("平台直接读取完整网页正文后核对回答。", "The platform read the whole page for direct verification and answering.")}</p>}
    {collection.selection_mode === "ai_regions" && <p className="muted">{collection.selection_reason === "character_limit" ? t("正文超过10万字符，本次依据AI选取的区域回答。", "The page exceeded 100,000 characters; this answer uses AI-selected regions.") : t("整页内容超出模型预算，本次依据AI选取的区域回答。", "The whole page exceeded the model budget; this answer uses AI-selected regions.")}</p>}
    <section className="trace-result-summary">
      <header><h3>{t("AI 回答", "AI answer")}</h3>
        {typeof output.supported === "boolean" && <span className={"trace-verdict " + (supported ? "selected" : "")}>
          {supported ? output.empty === true ? t("已核对无匹配结果", "No matches verified") : t("已根据网页核对", "Verified against the page") : t("依据不足", "Insufficient evidence")}
        </span>}
      </header>
      {str(output.answer) ? <MarkdownView text={str(output.answer)}/> : <p className="muted">{t("未保存可读回答。", "No readable answer was saved.")}</p>}
    </section>
    {!!missing.length && <aside className="trace-issue"><strong>{t("尚缺少的信息", "Missing information")}</strong><ul>{missing.map((item, index) => <li key={index}>{item}</li>)}</ul></aside>}
    {str(output.scope) && <section><h4>{t("材料范围", "Evidence coverage")}</h4><p>{str(output.scope)}</p></section>}
    {incomplete && <p className="notice">{t("部分材料已截断，回答仅依据本次实际读取的内容。", "Some material was truncated. The answer uses only the content actually read.")}</p>}
  </>;
}
