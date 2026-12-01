import { useEffect, useState } from "react";
import { useApp } from "./state";
import { Btn, Dialog, Field, Notice } from "./ui";
import type { SiteAccount } from "./site-types";
import { useSiteLogin } from "./use-site-login";
import { loginAddress, loginCountdown } from "./site-login-types";
import { SiteLoginFrame } from "./site-login-frame";

export function SiteLogin({ project, id, account, input, close, saved }: {
  project: string; id: string; account?: SiteAccount; input?: Record<string, unknown>; close: () => void; saved: () => void;
}) {
  const { t } = useApp();
  const session = useSiteLogin({ project, id, input, close, saved });
  const [text, setText] = useState("");
  const [code, setCode] = useState("");
  const [identity, setIdentity] = useState(account?.expected_identity || account?.username || "");
  const [autofillNotice, setAutofillNotice] = useState("");
  const progress = session.progress, challenge = progress?.challenge;
  const address = loginAddress(session.observation?.url);
  const disconnected = session.connection === "disconnected";
  const manual = session.live && !session.automatic;
  const countdown = loginCountdown(session.task.data?.expires_at, session.now);
  const terminalMessage = session.expired
    ? t("登录窗口已过期，请重新登录。旧画面和输入已停止。", "This sign-in window expired. Start a new sign-in; the old view and input are stopped.")
    : session.task.data?.state === "cancelled"
      ? t("登录任务已取消。", "This sign-in was cancelled.")
      : session.task.data?.error?.message;
  useEffect(() => { if (!session.live) { setCode(""); setText(""); } }, [session.live]);
  async function autofill() {
    setAutofillNotice("");
    const view = session.observation, fields = view?.controls || [];
    const password = fields.find(field => field.type === "password");
    const username = fields.find(field => field.autocomplete === "username") || fields.find(field => ["email", "tel"].includes(field.type || "")) ||
      fields.find(field => field.tag === "input" && /user|email|phone|用户名|邮箱|手机号/i.test((field.label || "") + " " + field.name));
    if (!username && !password) {
      setAutofillNotice(t("当前页面没有可代填的账号或密码字段，请选择登录方式或继续自动登录。", "No credential fields are visible. Select a sign-in method or resume automatic sign-in.")); return;
    }
    if (username && account?.username) await session.control({ ref: username.ref, document_id: view?.document_id, credential_ref: "username" });
    if (password && account?.has_secret) await session.control({ ref: password.ref, document_id: view?.document_id, credential_ref: "password" });
  }
  return <Dialog title={t("网页登录", "Webpage sign-in")} layout="wide" close={session.dismiss}
    save={() => void session.verify(identity)} saveLabel={t("核验并返回分类", "Verify and return to category")}
    busy={session.busy || !session.live || session.automatic || !identity}>
    <div className="form-stack site-form">
      <p className="field-help">{t("这是执行器中同一个 Firefox 的实时画面。Agent 自动勾选登录协议、填写账号密码、点击登录或获取验证码；需要扫码、填写收到的验证码或完成人工验证时，再由你操作。", "This live view controls the same Firefox session. The agent accepts sign-in terms, fills credentials, signs in and requests codes automatically. Scan a QR code, enter a received code or complete manual verification when needed.")}</p>
      <div className="site-login-status" role="status">
        <b>{session.expired ? t("已过期", "Expired") : session.terminal ? t("已结束", "Ended") : disconnected ? t("连接中断", "Disconnected") : session.live ? t("已连接", "Connected") : t("正在连接", "Connecting")}</b>
        {countdown && !session.terminal && <span>{t("剩余时间", "Time remaining")}: {countdown}</span>}
        {address && session.live && <span className="site-login-address"><code>{address.origin}</code><small>{address.path}</small></span>}
      </div>
      <Notice error={!session.expired && disconnected ? t("连接已中断，画面和输入已停止。请重新连接或关闭窗口。", "Connection lost. The view and input are stopped. Reconnect or close the window.") : session.error || (!session.expired && terminalMessage)} />
      {session.expired && <p role="status">{terminalMessage}</p>}
      {(session.terminal || disconnected) && <div className="site-live-actions">
        {disconnected && <Btn onPress={() => void session.reconnect()} pending={session.busy} disabled={session.busy}>{t("重新连接", "Reconnect")}</Btn>}
        {session.canRestart && <Btn onPress={() => void session.restart()} disabled={session.busy}>{t("重新登录", "Start new sign-in")}</Btn>}
      </div>}
      {!session.frame && !session.terminal && !disconnected && <p role="status">{t("正在打开站点浏览器…", "Opening the site browser…")}</p>}
      {session.live && <>
        {session.assistAvailable && <section className="site-login-progress" aria-label={t("自动登录进度", "Automatic sign-in progress")}>
          <div className="site-live-actions">
            <b>{session.automatic ? t("Agent 正在登录…", "The agent is signing in…") : progress?.mode === "manual" ? t("手动操作", "Manual control") : t("等待下一步", "Waiting for the next step")}</b>
            {typeof progress?.steps === "number" && <span className="field-help">{t("已执行步骤", "Actions completed")}: {progress.steps}</span>}
            {session.automatic ? <Btn onPress={() => void session.pause()}>{t("暂停并手动接管", "Pause and take control")}</Btn>
              : <Btn onPress={() => void session.run(true)} disabled={session.busy}>{t("继续自动登录", "Resume automatic sign-in")}</Btn>}
          </div>
          {progress?.instruction && <p>{progress.instruction}</p>}
          {(challenge?.kind === "agreement" || challenge?.kind === "origin") && <div className="site-login-challenge">
            <p>{challenge.kind === "origin" ? t("请确认允许接收此账号凭据的登录域。", "Confirm the exact sign-in origin that may receive these credentials.") : t("Agent 无法可靠识别这份协议，请查看网页后手动处理。", "The agent could not reliably identify these terms. Review and handle them in the webpage.")}</p>
            {challenge.origin && <code>{challenge.origin}</code>}
            {challenge.title && <p>{challenge.title}</p>}
            {challenge.links?.map((link, index) => /^https?:\/\//i.test(link.url) && <a href={link.url} target="_blank" rel="noopener noreferrer" key={index}>{link.label || link.url}</a>)}
            {challenge.kind === "origin" && (progress?.reason === "origin_configuration"
              ? <p role="status">{t("请先关闭窗口，在网页配置中添加这个登录域，再重新登录。", "Close this window, add this sign-in origin in the webpage settings, and start sign-in again.")}</p>
              : <Btn primary onPress={() => void session.approve()} disabled={session.busy}>{t("允许此登录域接收绑定凭据并继续", "Allow credentials for this sign-in origin and continue")}</Btn>)}
          </div>}
          {challenge?.kind === "sms" && <div className="site-login-challenge">
            <p>{t("请填写收到的验证码。验证码直接交给执行器，不发送给模型。", "Enter the received code. It goes directly to the executor, never to the model.")} {challenge.destination_masked}</p>
            <Field label={t("短信验证码", "SMS verification code")} value={code} change={setCode} type="password" autoComplete="one-time-code" disabled={session.busy} />
            <Btn primary disabled={!code || session.busy} onPress={() => { const value = code; setCode(""); void session.submitCode(value); }}>{t("提交验证码并继续", "Submit code and continue")}</Btn>
          </div>}
          {challenge?.kind === "qr" && <p role="status">{t("请扫描画面中的登录二维码，完成后将继续当前会话。", "Scan the sign-in QR code in the live view to continue this session.")}</p>}
          {challenge?.kind === "captcha" && <p role="status">{t("请在画面中完成图形或滑块验证，再继续自动登录。", "Complete the visual or slider verification in the live view, then resume automatic sign-in.")}</p>}
        </section>}
        {session.frame && <SiteLoginFrame frame={session.frame} enabled={manual} control={session.control} />}
        <div className="site-live-actions">
          {(account?.has_secret || account?.username) && <Btn disabled={!manual} onPress={() => void autofill()}>{t("代填绑定凭据", "Fill bound credentials")}</Btn>}
          <Btn disabled={!manual} onPress={() => void session.control({ kind: "scroll", delta: 1 })}>{t("向下滚动", "Scroll down")}</Btn>
          <Btn disabled={!manual} onPress={() => void session.control({ kind: "scroll", delta: -1 })}>{t("向上滚动", "Scroll up")}</Btn>
          <Btn disabled={!manual} onPress={() => void session.control({ kind: "key", key: "Return" })}>{t("回车", "Enter")}</Btn>
        </div>
        {autofillNotice && <p role="status">{autofillNotice}</p>}
        <Field label={t("输入到已点击的网页字段", "Text for the selected webpage field")} value={text} change={setText} type="password" autoComplete="off" disabled={!manual} />
        <Btn disabled={!text || !manual} onPress={() => { const value = text; setText(""); void session.control({ kind: "text", text: value }); }}>{t("发送输入", "Send text")}</Btn>
        <Field label={t("站点显示的账号标识", "Identity displayed by the site")} value={identity} change={setIdentity} disabled={session.automatic}
          hint={t("只有系统无法核验账号时需要确认此标识；请使用网站实际显示的昵称或账号。", "Confirm this only when automatic identity verification needs help. Use the actual displayed account name or identity.")} />
      </>}
    </div>
  </Dialog>;
}
