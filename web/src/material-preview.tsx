import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Entity } from "./api";
import { useApp } from "./state";
import { Empty, Notice, ViewTabs } from "./ui";
import { MarkdownView } from "./search";
import { testOutcome } from "./request-display";
import type { HistoricalSiteMaterial } from "./trace-model";
import { isRequestAccessDenied, useRequestRead } from "./request-access";

export function MaterialPreview({
  requestId,
  material: m,
  historical,
}: {
  requestId: string;
  material: Entity;
  historical?: boolean;
}) {
  const { t } = useApp();
  const readRequest = useRequestRead(requestId);
  const canReadLayout = !historical && !!m.material_id && !!m.layout_state && m.layout_state !== "unavailable";
  const [format, setFormat] = useState(
    m.kind === "model" ? "model_input" : canReadLayout ? "layout" : "preview",
  );
  const layout = useQuery({
    queryKey: ["layout", requestId, m.material_id],
    queryFn: () => readRequest<Entity>(`/replay/${m.material_id}/layout`),
    enabled: format === "layout" && canReadLayout,
    retry: false,
  });
  if (isRequestAccessDenied(layout.error)) return <Notice error={layout.error} />;
  const layoutLoss = m.state === "complete" && m.layout_state === "unavailable"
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
      {m.state !== "complete" && (
        <p className="notice">
          {t("材料不完整：", "Material incomplete: ")}
          {testOutcome(m.reason, t)}
        </p>
      )}
      {m.kind === "model" ? (
        <ViewTabs label={t("模型往返", "Model exchange")} value={format} change={setFormat}
          items={[["model_input",t("模型输入","Model input")],["model_output",t("模型输出","Model output")]]}>
          <pre className="code-box model-replay">{JSON.stringify(m[format],null,2)}</pre>
        </ViewTabs>
      ) : (
        <>
          <ViewTabs
            label={t("归档格式", "Archive format")}
            value={format}
            change={setFormat}
            items={(
              [
                ["layout", t("网页原貌", "Page layout")],
                ["preview", t("Markdown 预览", "Markdown preview")],
                ["markdown", t("Markdown 源文", "Markdown source")],
                ["text", t("纯文本", "Plain text")],
                ["source", t("网页源文", "Page source")],
              ] as [string, string][]
            ).filter(([v]) => v === "layout" ? canReadLayout : !historical || (
              v !== "source" && (v !== "markdown" || m.media_type === "text/markdown")
            ))}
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


export function ArchivedMaterials({requestId, materials, historical}: {
  requestId: string;
  materials: Entity[];
  historical?: HistoricalSiteMaterial;
}) {
  const {t}=useApp();
  const [selected,setSelected]=useState("");
  const active=materials.find(m=>m.material_id===selected)||materials[0];
  if(!active)return historical ? <MaterialPreview requestId={requestId} material={historical} historical/> : null;
  if(materials.length===1)return <MaterialPreview key={active.material_id} requestId={requestId} material={active}/>;
  return <ViewTabs label={t("归档材料","Archived materials")} value={active.material_id} change={setSelected}
    items={materials.map((m,i)=>[m.material_id,m.title||m.url||t("材料 ","Material ")+(i+1)])}>
    <MaterialPreview key={active.material_id} requestId={requestId} material={active}/>
  </ViewTabs>;
}
