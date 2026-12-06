import { useApp } from "./state";
import { traceLabel } from "./trace-labels";
import { isObject, nodeName, object, pairs, recordedNode, rows, str, strings, type TraceObject } from "./trace-payload";
import { StageData, TraceDisclosure, TraceFacts, TraceList } from "./trace-values";

type Translate = (zh: string, en: string) => string;
const verbs: Record<string, [string, string]> = {
  fill: ["填写", "Fill"], select: ["选择", "Select"], click: ["点击", "Click"],
  submit: ["提交查询", "Submit search"], navigate: ["访问网页", "Open page"],
  read: ["读取", "Read"], scroll: ["滚动", "Scroll"], finish: ["提取结果", "Extract results"],
  choose: ["选择候选项", "Choose suggestion"], expand: ["展开", "Expand"], next: ["翻页", "Next page"],
  goto: ["访问网页", "Open page"], inspect: ["观察页面", "Inspect page"], type: ["输入文本", "Type text"],
  wait: ["等待", "Wait"], waitFor: ["等待页面条件", "Wait for page condition"], press: ["按键", "Press key"], url: ["读取地址", "Read URL"],
};
function actionName(action: TraceObject, t: Translate) {
  const name = str(action.action) || str(action.method);
  const key = name === "click" && Object.hasOwn(verbs, str(action.purpose)) ? str(action.purpose) : name;
  return Object.hasOwn(verbs, key) ? t(...verbs[key]) : key || t("未记录动作", "Action not recorded");
}

function nodeCaption(observation: unknown, ref: unknown) {
  return nodeName(recordedNode(observation, ref)) || str(ref);
}

export function ActionList({ value, observation }: { value: unknown; observation?: unknown }) {
  const { t } = useApp();
  const actions = Array.isArray(value) ? rows(value) : isObject(value) ? [value] : [];
  return <div className="trace-action-list"><TraceList items={actions}>{(action, i) => {
    const node = recordedNode(observation, action.ref);
    const argument = Array.isArray(action.args) ? action.args[0] : null;
    const target = str(action.label) || str(object(action.control).label) || nodeName(node) || str(action.url) || str(action.ref) || str(argument) || str(object(argument).label) || str(object(argument).text) || str(object(argument).css);
    const value = action.actual_value ?? action.value ?? (["fill", "type", "press", "select"].includes(str(action.method)) && Array.isArray(action.args) ? action.args[1] : null);
    return <div className="trace-action-row">
      {actions.length > 1 && <span className="trace-index">{i + 1}</span>}
      <strong>{actionName(action, t)}</strong>
      {target && <span className="trace-action-target">{target}</span>}
      {value != null && <span className="trace-action-value">
        {node?.type === "password" ? t("已隐藏", "Hidden") : <StageData value={value}/>}</span>}
    </div>;
  }}</TraceList></div>;
}

function ObservedContent({ observation, refs }: { observation: TraceObject; refs: string[] }) {
  const { t } = useApp();
  return <div className="trace-excerpts"><TraceList items={refs}>{ref => {
    const node = recordedNode(observation, ref);
    const time = object(node?.date_context);
    return <div>
      {(str(time.date) || str(time.time)) && <small>{[time.date, time.time].filter(Boolean).join(" ")}</small>}
      <p>{nodeName(node).replace(/\n[ \t\n]*\n/g, "\n") || t("未记录该引用的内容", "No content recorded for this reference")}</p>
      {!nodeName(node) && <small>{ref}</small>}
    </div>;
  }}</TraceList></div>;
}

export function Observation({ value }: { value: unknown }) {
  const { t } = useApp();
  if (!isObject(value)) return null;
  const controls = rows(value.controls), results = rows(value.results);
  return <TraceDisclosure title={t("当时的页面观察", "Recorded page observation") +
    " · " + controls.length + t(" 个控件", " controls") + " · " + results.length + t(" 条内容", " content items")}>
    <TraceFacts items={[[t("页面标题", "Page title"), str(value.title)], [t("地址", "URL"), str(value.url)]]}/>
    {value.truncated === true && <p className="muted">{t("本次只记录了部分页面内容。", "Only part of the page was recorded.")}</p>}
    {controls.length > 0 && <section><h5>{t("识别的控件", "Observed controls")}</h5>
      <TraceList items={controls}>{control => <div className="trace-field-list"><div>
        <strong>{nodeName(control) || str(control.ref)}</strong><span>{str(control.role) || str(control.tag)}</span>
      </div></div>}</TraceList>
    </section>}
    {results.length > 0 && <section><h5>{t("页面内容", "Page content")}</h5>
      <TraceList items={results}>{result => <p className="trace-list-item">{nodeName(result) || str(result.ref)}</p>}</TraceList>
    </section>}
  </TraceDisclosure>;
}

export function BrowserDecision({ input, output }: { input: TraceObject; output: TraceObject }) {
  const { t } = useApp();
  const observation = object(input.observation);
  const refs = strings(output.content_refs), facts = rows(output.facts);
  const actions = output.actions ?? output.action;
  const bindings = pairs(output.parameter_refs);
  return <article className="trace-decision">
    <header><strong>{t("模型选择的动作", "Model-selected action")}</strong></header>
    {actions ? <ActionList value={actions} observation={observation}/> :
      <p className="muted">{t("没有记录可识别的动作", "No recognizable action recorded")}</p>}
    {bindings.length > 0 && <section><h5>{t("参数对应的控件", "Form field bindings")}</h5>
      <TraceFacts items={bindings.map(([key, ref]) => [traceLabel(key, t), nodeCaption(observation, ref)])}/>
    </section>}
    {facts.length > 0 && <section><h5>{t("模型引用的条件依据", "Condition evidence cited by the model")}</h5>
      <TraceList items={facts}>{fact => <div className="trace-fact-evidence">
        <strong>{traceLabel(str(fact.field), t)}</strong><StageData value={fact.value}/>
        {str(fact.ref) && <small>{nodeName(recordedNode(observation, fact.ref)) ||
          t("未记录该依据的页面内容", "Page text for this reference was not recorded")}</small>}
      </div>}</TraceList>
    </section>}
    {refs.length > 0 && <section><h5>{t("模型选取的网页内容", "Page content selected by the model")}</h5>
      <ObservedContent observation={observation} refs={refs}/>
    </section>}
    {output.empty === true && <section><h5>{t("模型报告无匹配结果", "Model reported no matches")}</h5>
      {str(output.empty_ref) && <ObservedContent observation={observation} refs={[str(output.empty_ref)]}/>}
    </section>}
  </article>;
}
