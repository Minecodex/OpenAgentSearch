import { SiteAnswerResult, SiteCollectionResult } from "./trace-site-result";
import { useApp } from "./state";
import { testOutcome } from "./request-display";
import { ActionList, BrowserDecision, Observation } from "./trace-browser-action";
import { QueryConditions, SiteAnalysis, SitePlanning, SiteUnderstanding, type Perspective } from "./trace-site-plan";
import { isObject, object, rows, str, type TraceObject } from "./trace-payload";
import { StageData, TraceDisclosure, TraceFacts } from "./trace-values";

export function isSiteStage(stage: string) {
  return ["site_plan", "site_step", "site_analyze", "site_understand", "site_query", "site_collect", "site_answer", "site_resolve_option"].includes(stage);
}

function Context({ input }: { input: TraceObject }) {
  const { t, language } = useApp();
  const region = str(input.region) || str(object(input.address).raw);
  const title = str(input.page_title) || str(input.title) || str(object(input.page).title);
  const referenceTime = str(input.current_time) || str(input.local_time);
  const date = new Date(referenceTime);
  if (!input.query && !region && !title && !input.current_time && !input.local_time && !input.url) return null;
  return <div className="trace-context">
    {str(input.query) && <><h4>{t("查询问题", "Question")}</h4><p className="trace-context-question">{str(input.query)}</p></>}
    <TraceFacts items={[
      [t("查询网页", "Webpage"), title],
      [t("调用地区", "Caller region"), region],
      [t("查询时间", "Reference time"), referenceTime && <time dateTime={referenceTime} title={referenceTime}>
        {Number.isNaN(date.getTime()) ? referenceTime : date.toLocaleString(language, {dateStyle:"medium",timeStyle:"long"})}
      </time>],
      [t("网页地址", "Page URL"), str(input.url)],
    ]}/>
  </div>;
}

export function TraceIssue({ value, title }: { value: unknown; title?: string }) {
  const { t } = useApp();
  if (value == null || value === false || value === "" || (isObject(value) && !Object.keys(value).length)) return null;
  const issue = object(value);
  const code = str(issue.code) || str(value);
  const label = code && testOutcome(code, t);
  return <aside className="trace-issue">
    <strong>{title || t("执行问题", "Execution issue")}</strong>
    {code && <div>{label !== code && <span>{label} · </span>}<code>{code}</code></div>}
    {str(issue.message) && <p>{str(issue.message)}</p>}
    {str(issue.reason) && <p>{str(issue.reason)}</p>}
    {rows(issue.mismatches).length > 0 && <StageData value={issue.mismatches}/>}
    {(issue.details != null || issue.invalid != null) && <StageData value={issue.details ?? issue.invalid}/>}
    {!code && !issue.message && !issue.reason && !issue.details && !issue.invalid && !issue.mismatches &&
      <StageData value={value}/>}
  </aside>;
}

export function SiteStage({ stage, input: recordedInput, output: recordedOutput, diagnostics,
  view = "both", failed = false }: {
  stage: string; input: unknown; output?: unknown; diagnostics?: unknown; view?: Perspective; failed?: boolean;
}) {
  const { t } = useApp();
  const input = object(recordedInput), output = object(recordedOutput), diag = object(diagnostics);
  const hasInput = view !== "output", hasOutput = view !== "input";
  const error = output.error ?? (output.code ? { code: output.code, details: output.details } : undefined);
  const rejected = failed || error != null || !!diag.validation;
  const showDecision = hasOutput && !rejected;
  const history = rows(input.history);
  return <div className="trace-reading">
    {hasInput && <Context input={input}/>}
    {hasOutput && rejected && <TraceIssue
      value={error || diag.validation || t("本次调用失败", "This call failed")}
      title={t("本次调用未通过", "This call did not pass")}/>}
    {hasInput && <TraceIssue value={input.verification_feedback || input.learning_feedback}
      title={t("上一步的核验反馈", "Previous verification feedback")}/>}
    {hasInput && isObject(input._correction) && <TraceDisclosure title={t("本次纠正要求", "Requested correction")}>
      <StageData value={input._correction}/></TraceDisclosure>}
    {stage === "site_plan" && (!rejected || hasInput) && <SitePlanning input={input} output={output} view={rejected ? "input" : view}/>}
    {stage === "site_resolve_option" && <section><h4>{t("候选解析", "Candidate resolution")}</h4><TraceFacts items={[
      [t("参数", "Parameter"),str(object(input.field).label)],
      [t("查询目标", "Requested target"),str(input.requested)],
      [t("解析状态", "Resolution"),output.status==="selected"?t("已匹配", "Matched"):output.status==="ambiguous"?t("存在歧义", "Ambiguous"):output.status==="not_found"?t("未找到匹配项", "No match"):""],
      [t("说明", "Reason"),str(output.reason)],
    ]}/>{hasInput&&<TraceDisclosure title={t("网页实际候选", "Observed candidates")}><ul>{rows(input.candidates).map((candidate,index)=><li key={index}>{str(candidate.text)}{candidate.selector===output.selector?" · "+t("已选择", "Selected"):""}</li>)}</ul></TraceDisclosure>}</section>}
    {stage === "site_understand" && (!rejected || hasInput) && <SiteUnderstanding input={input} output={output} view={rejected ? "input" : view}/>}
    {stage === "site_analyze" && <>
      {showDecision && <SiteAnalysis output={output}/>}
      {hasInput && <Observation value={input.page}/>}
    </>}
    {stage === "site_step" && <>
      {hasInput && <QueryConditions group={input}/>}
      {showDecision && <BrowserDecision input={input} output={output}/>}
      {hasInput && history.length > 0 && <TraceDisclosure title={t("此前的动作", "Previous actions") + " (" + history.length + ")"}>
        <ActionList value={history}/></TraceDisclosure>}
      {hasInput && <Observation value={input.observation}/>}
    </>}
    {stage === "site_collect" && !rejected && (hasOutput ? <SiteCollectionResult input={hasInput ? input : {}} output={output}/> : <QueryConditions group={input}/>)}
    {stage === "site_answer" && !rejected && (hasOutput ? <SiteAnswerResult input={hasInput ? input : {}} output={output}/> : <QueryConditions group={input}/>)}
    {stage === "site_query" && <>
      <QueryConditions group={input}/>
      <TraceFacts items={[
        [t("执行方式", "Execution method"), diag.workflow_execution === "replay" ? t("重放已保存流程", "Replay saved workflow") :
          diag.workflow_execution === "script" ? t("执行查询脚本", "Execute query script") :
          diag.workflow_execution === "learning" ? t("学习网页流程", "Learn workflow") : str(diag.workflow_execution)],
        [t("脚本契约", "Script contract"), output.contract === "valid" ? t("输出契约通过", "Output contract passed") : null],
        [t("业务验收", "Business validation"), output.business === "platform_model" ? t("平台取材与 AI 条件核对", "Platform collection and AI condition checks") : output.business === "script_author" ? t("由脚本作者验证", "Validated by the script author") : output.business === "not_assessed" ? t("仅参数调试，未进行完整试用", "Parameter debug only; complete trial not run") : null],
        [t("核验结果", "Verification result"), output.verified === true ? t("已核验", "Verified") :
          output.verified === false ? t("未通过", "Not verified") : null],
        [t("返回内容", "Returned content"), output.empty === true && output.verified === true ?
          t("已确认无匹配结果", "Confirmed no matches") : str(output.title)],
      ]}/>
    </>}
  </div>;
}
