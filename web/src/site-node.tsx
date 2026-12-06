import { useState } from "react";
import { Link } from "react-router-dom";
import { write, download } from "./api";
import { useApp } from "./state";
import { Btn, Dialog, Notice } from "./ui";
import { sitePath, type SitePage } from "./site-types";

export async function downloadSiteSkill(project: string, page: SitePage) {
  const blob = await download(sitePath(project) + "/site-pages/" + encodeURIComponent(page.id) + "/node-task");
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = "skill.md"; link.click(); URL.revokeObjectURL(url);
}
export function SiteScriptHelp({ project, page, close }: { project: string; page: SitePage; close: () => void }) {
  const { t } = useApp();
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  return <Dialog title={t("准备网页执行脚本", "Prepare a webpage script")} close={close} footerActions={<Btn primary pending={busy} onPress={() => {
    setBusy(true); setError(undefined); void downloadSiteSkill(project, page).catch(setError).finally(() => setBusy(false));
  }}>{t("下载 skill.md", "Download skill.md")}</Btn>}>
    <div className="form-stack"><Notice error={error} />
      <p>{t("下载本站的 skill.md，交给能够运行测试的 Coding AI。文件包含网页参数、SDK、编写步骤和完整测试方法，无需下载其他附件。", "Give this webpage's skill.md to a Coding AI that can run tests. It contains the inputs, SDK, authoring steps and complete test method in one file.")}</p>
      <p>{t("AI 应观察实际网页、编写参数化 JS 并完成真实测试和修复。完成后上传 JS 文件，再运行平台试用；当前版本试用成功后才能开启。", "The AI should observe the real page, implement parameterized JS, and test and repair it. Upload the JS, run a platform trial, then enable the successfully tested version.")}</p>
      <p>{t("JS 只负责执行查询并等待结果就绪。正文由平台按你的问题读取，再由 AI 核对条件和回答；不要让脚本固定只返回几条内容。", "JS runs the query and waits for results. The platform reads material for your question, then AI checks conditions and answers. The script should not restrict final material to a few fixed records.")}</p>
      {page.node?.last_trial && <p><Link className="text-link" to={"/requests/"+page.node.last_trial.request_id}>{t("查看最近试用记录", "View the latest trial")}</Link>{page.node.last_trial.error_code && <span> · {page.node.last_trial.error_code}</span>}</p>}
      <p className="field-help">{t("外部 AI 需要能访问平台试查接口。凭据通过本机测试进程环境提供，勿写入脚本或 MD。", "The AI needs access to the platform test API. Supply credentials through the local test process environment, outside the script and MD.")}</p>
    </div>
  </Dialog>;
}
export function SiteNode({ project, page, close, saved }: { project: string; page: SitePage; close: () => void; saved: () => void }) {
  const { t } = useApp();
  const [file, setFile] = useState<File>(), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  async function upload() {
    if (!file || busy) return;
    setBusy(true); setError(undefined);
    try {
      if (file.size > 128 * 1024) throw Error(t("脚本最大为 128 KiB。", "The script limit is 128 KiB."));
      await write(sitePath(project) + "/site-pages/" + encodeURIComponent(page.id) + "/node", { source: await file.text(), expected_version: page.version }, "PUT");
      saved(); close();
    } catch (e) { setError(e); } finally { setBusy(false); }
  }
  return <Dialog title={(page.node ? t("更换脚本", "Replace script") : t("上传脚本", "Upload script")) + " · " + page.name} close={close}
    footerActions={<Btn primary pending={busy} disabled={!file || busy} onPress={() => void upload()}>{t("上传脚本", "Upload script")}</Btn>}>
    <div className="form-stack"><Notice error={error} />
      <p>{t("上传 AI 完成的 JS 执行脚本。上传后进入待试用状态，试用成功后才允许开启。", "Upload the JS execution script completed by the AI. A successful trial is required before enabling it.")}</p>
      {page.node && <p className="field-help">{t("更换成功后会停用此入口并重新试用；上传失败会保留原版本。", "A successful replacement disables this entry until a new trial passes. A failed upload keeps the previous version.")}</p>}
      <label className="field"><span>{t("JS 执行脚本", "JS execution script")}</span><input type="file" accept=".js,.cjs,text/javascript" disabled={busy} onChange={e => setFile(e.target.files?.[0])} /></label>
    </div>
  </Dialog>;
}
