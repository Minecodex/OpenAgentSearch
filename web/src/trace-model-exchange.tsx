import { useState } from "react";
import type { Entity } from "./api";
import { useApp } from "./state";
import { ViewTabs } from "./ui";
import { exchangeInput, exchangeOutput, isObject, object, readJson, rows, str } from "./trace-payload";
import { isSiteStage, SiteStage } from "./trace-site-stage";
import { RawPayload, StageData, TraceDisclosure, TraceFacts } from "./trace-values";
import { TraceAnswer } from "./trace-answer";

export function ModelExchange({ material }: { material: Entity }) {
  const { t } = useApp();
  const [side, setSide] = useState("model_input");
  const input = object(material.model_input), output = object(material.model_output);
  const task = str(material.task) || str(object(object(input.tool_choice).function).name).replace(/^oas_/, "");
  const site = isSiteStage(task);
  const userInput = exchangeInput(input);
  const result = exchangeOutput(material.model_output, task, rows(input.tools).length > 0);
  const usage = object(output.usage);
  const issues = {
    invalid: t("响应中的工具调用无法解析。", "The recorded response does not contain a readable tool call."),
    missing: t("未记录模型输出。", "No model output was recorded."),
    truncated: t("模型输出被截断。", "The model output was truncated."),
    refused: t("模型拒绝了这次调用。", "The model declined this call."),
  };
  const otherMessages = rows(input.messages).filter(message => message.role !== "user");
  return <div className="trace-model-exchange">
    <TraceFacts items={[
      [t("模型", "Model"), str(input.model) || str(output.model)],
      [t("输入 / 输出词元", "Input / output tokens"), usage.prompt_tokens != null || usage.completion_tokens != null
        ? [usage.prompt_tokens ?? "—", usage.completion_tokens ?? "—"].join(" / ") : null],
    ]}/>
    <ViewTabs label={t("模型往返", "Model exchange")} value={side} change={setSide}
      items={[[ "model_input", t("模型输入", "Model input") ], [ "model_output", t("模型输出", "Model output") ]]}>
      <div key={side} className="trace-exchange-side">
        {side === "model_input" ? <>
          {site && isObject(userInput) ? <SiteStage stage={task} input={userInput} view="input"/> :
            userInput != null ? <section><h4>{t("用户消息", "User message")}</h4><StageData value={userInput}/></section> :
              <p className="muted">{t("未记录用户消息。", "No user message was recorded.")}</p>}
          {otherMessages.length > 0 && <TraceDisclosure title={t("提示词与上下文", "Instructions and context")}>
            {otherMessages.map((message, index) => <div className="trace-list-item" key={index}>
              <StageData value={readJson(message.content)}/>
            </div>)}
          </TraceDisclosure>}
        </> : result.kind === "result" ?
          site && isObject(result.value) ? <SiteStage stage={task} input={userInput} output={result.value} view="output"/> :
            <TraceAnswer value={result.value} input={userInput}/> :
          <p className="notice">{issues[result.kind]}</p>}
        <RawPayload title={side === "model_input" ? t("原始模型请求", "Raw model request") : t("原始模型响应", "Raw model response")}
          value={material[side]}/>
      </div>
    </ViewTabs>
  </div>;
}
