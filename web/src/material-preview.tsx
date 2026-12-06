import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Entity } from "./api";
import { useApp } from "./state";
import { Empty, Notice, ViewTabs } from "./ui";
import { MarkdownView } from "./search";
import { testOutcome } from "./request-display";
import type { HistoricalSiteMaterial } from "./trace-model";
import { isRequestAccessDenied, useRequestRead } from "./request-access";
import { ModelExchange } from "./trace-model-exchange";

export function MaterialPreview({
  requestId,
  material: m,
  historical,
  siteResult = false,
  projectionOnly = false,
}: {
  requestId: string;
  material: Entity;
  historical?: boolean;
  siteResult?: boolean;
  projectionOnly?: boolean;
}) {
  const { t } = useApp();
  const readRequest = useRequestRead(requestId);
  const projection = projectionOnly || m.material_role === "source_projection";
  const canReadLayout = !historical && !projection && !!m.material_id && !!m.layout_state && m.layout_state !== "unavailable";
  const hasDocument = !historical && !projection && m.kind === "webpage" &&
    !!m.material_id && typeof m.body === "string" && m.body.length > 0 &&
    /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(m.media_type || "");
  const missingSiteLayout = siteResult && !canReadLayout && !historical && /^site_archive_/.test(m.reason || "");
  const verified = m.material_role === "site_result" || siteResult;
  const formats: [string, string][] = [];
  if (canReadLayout) formats.push(["layout", t("网页原貌", "Page layout")]);
  formats.push(["preview", t("Markdown 预览", "Markdown preview")]);
  if (!historical || m.media_type === "text/markdown") formats.push(["markdown", t("Markdown 源文", "Markdown source")]);
  formats.push(["text", t("纯文本", "Plain text")]);
  if (!historical && !projection) formats.push(["source", t("网页源文", "Page source")]);
  if (hasDocument && (m.markdown || m.text)) formats.push(["excerpt", verified ? t("本次核验摘录", "Verified query excerpt") : t("当次提取正文", "Recorded extraction")]);
  const [format, setFormat] = useState(
    canReadLayout ? "layout" : "preview",
  );
  const layout = useQuery({
    queryKey: ["layout", requestId, m.material_id],
    queryFn: () => readRequest<Entity>(`/replay/${m.material_id}/layout`),
    enabled: format === "layout" && canReadLayout,
    retry: false,
  });
  const showDocument = hasDocument && ["preview","markdown","text"].includes(format);
  const document = useQuery({
    queryKey: ["replay-document", requestId, m.material_id],
    queryFn: () => readRequest<{markdown:string;text:string}>(`/replay/${m.material_id}/document`),
    enabled: showDocument,
    retry: false,
  });
  if (isRequestAccessDenied(layout.error)) return <Notice error={layout.error} />;
  if (isRequestAccessDenied(document.error)) return <Notice error={document.error} />;
  const layoutLoss = !projection && m.state === "complete" && m.layout_state === "unavailable"
    ? ({
      site_archive_budget: t("归档时间已用尽。", "The capture time budget was exhausted."),
      site_archive_byte_limit: t("布局资源超出大小限额。", "Layout resources exceeded the size limit."),
      site_archive_unavailable: t("未取得可回放的布局。", "A replayable layout could not be captured."),
    } as Record<string, string>)[m.reason] : undefined;
  return (
    <section className="material-preview" aria-label={t("历史回放", "Historical replay")}>
      <Notice error={layout.error} />
      {historical && <p className="notice">{t(
        "此预览来自已保存的核验正文，未采集历史布局。",
        "This preview uses the saved verified text. No historical layout was captured.",
      )}</p>}
      {layoutLoss && <p className="notice">{t(
        "网页原貌不可用，仍可查看已归档的 HTML 和 Markdown。",
        "Page layout unavailable. Archived HTML and Markdown are still available.",
      )}{" "}{layoutLoss}</p>}
      {missingSiteLayout && <p className="notice">{t(
        "此记录未保存网页原貌，以下展示当时保存的正文。打开历史记录不会重新访问网站。",
        "No page layout was saved for this record. The saved text is shown below; opening history does not revisit the website.",
      )}{" "}{testOutcome(m.reason, t)}</p>}
      {m.state !== "complete" && !missingSiteLayout && (
        <p className="notice">
          {t("材料不完整：", "Material incomplete: ")}
          {testOutcome(m.reason, t)}
        </p>
      )}
      {m.kind === "model" ? (
        <ModelExchange material={m}/>
      ) : (
        <>
          <ViewTabs
            label={t("归档格式", "Archive format")}
            value={format}
            change={setFormat}
            items={formats}
          >
            {format === "layout" ? (
              layout.data && !layout.isError ? (
                <>
                  <iframe
                    title={t("归档网页", "Archived page")}
                    sandbox=""
                    referrerPolicy="no-referrer"
                    srcDoc={layout.data.srcdoc.replaceAll('alt="Archived image unavailable"', 'alt="' + t("归档图片不可用", "Archived image unavailable") + '"')}
                    className="replay-frame"
                  />
                  {layout.data.state === "partial" && (
                    <p className="notice">
                      {t(
                        "布局资源不完整，以下内容来自当时归档。",
                        "Some layout resources are missing. This is the captured archive.",
                      )}{" "}
                      · {layout.data.missing_resource_count}
                    </p>
                  )}
                </>
              ) : (
                <Empty>{layout.isPending ? t("正在读取归档页面…","Loading archived page…") : t("暂无可用的布局快照","No layout snapshot available")}</Empty>
              )
            ) : showDocument ? (
              document.isError ? <Notice error={document.error}/> : !document.data ?
                <Empty>{t("正在转换归档网页…", "Converting archived HTML…")}</Empty> :
                format === "preview" ? <MarkdownView text={document.data.markdown}/> :
                  <pre className="code-box">{format === "text" ? document.data.text : document.data.markdown}</pre>
            ) : format === "excerpt" ? (
              m.markdown ? <MarkdownView text={m.markdown}/> : <pre className="code-box">{m.text}</pre>
            ) : format === "preview" ? (
              <MarkdownView
                text={
                  (historical ? m.text : m.markdown) ||
                  (!m.media_type?.includes("html") ? m.body : "") ||
                  t("未记录 Markdown", "Markdown was not recorded")
                }
              />
            ) : (
              <pre className="code-box">
                {format === "source"
                  ? m.body
                  : (historical ? m.text : m[format]) || t("未记录", "Not recorded")}
              </pre>
            )}
          </ViewTabs>
        </>
      )}
    </section>
  );
}


export function ArchivedMaterials({requestId, materials, historical, siteResult, projectionOnly}: {
  requestId: string;
  materials: Entity[];
  historical?: HistoricalSiteMaterial;
  siteResult?: boolean;
  projectionOnly?: boolean;
}) {
  const {t}=useApp();
  const [selected,setSelected]=useState("");
  const active=materials.find(m=>m.material_id===selected)||materials[0];
  if(!active)return historical ? <MaterialPreview requestId={requestId} material={historical} historical/> : null;
  if(materials.length===1)return <MaterialPreview key={active.material_id} requestId={requestId} material={active} siteResult={siteResult} projectionOnly={projectionOnly}/>;
  return <ViewTabs label={t("归档材料","Archived materials")} value={active.material_id} change={setSelected}
    items={materials.map((m,i)=>[m.material_id,m.title||m.url||t("材料 ","Material ")+(i+1)])}>
    <MaterialPreview key={active.material_id} requestId={requestId} material={active} siteResult={siteResult} projectionOnly={projectionOnly}/>
  </ViewTabs>;
}
