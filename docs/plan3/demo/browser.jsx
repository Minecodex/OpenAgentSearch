import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Check, ChevronRight, CloudSun, Eye, FileText, Globe, KeyRound, Landmark, LockKeyhole, LogIn, Monitor, MousePointer2, RefreshCw, ScanLine, ShieldCheck, Smartphone, TrainFront } from 'lucide-react';
import { localName, loginIndex, methods, observeControls, sites } from './model.mjs';
import { Btn, Field, message, Pill, SampleCode, Steps } from './ui.jsx';

const methodIcons = { qr: ScanLine, sms: Smartphone, password: KeyRound, sso: Landmark };
const siteIcons = { library: BookOpen, rail: TrainFront, institute: Landmark, weather: CloudSun, custom: Globe };

export function Browser({ t, english, target, account, repository, reuse, onSave, onIssue }) {
  const site = sites[target.site];
  const SiteIcon = siteIcons[target.site];
  const [phase, setPhase] = useState(reuse ? 'reused' : 'home');
  const [method, setMethod] = useState('');
  const [observed, setObserved] = useState([]);
  const [knownEntry, setKnownEntry] = useState(false);
  const [manual, setManual] = useState(false);
  const [filledPassword, setFilledPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [incorrect, setIncorrect] = useState(false);
  const [wrongIdentity, setWrongIdentity] = useState(false);
  const [version, setVersion] = useState(0);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now);
  const surface = useRef(null);
  const entryControl = useRef(null);
  const done = phase === 'reused';
  const accountLabel = localName(account.name, t);
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const readyStep = phase === 'home' ? 1 : phase === 'auth' || phase === 'provider' ? 2 : 3;
  const address = phase === 'provider' ? 'https://identity.example/authorize' : phase === 'auth' ? target.origin + '/login' : target.url;

  useLayoutEffect(() => {
    const buttons = [...surface.current.querySelectorAll('button,a,[role="button"]')];
    const labels = buttons.map(el => el.getAttribute('aria-label') || el.textContent);
    entryControl.current = phase === 'home' ? buttons[loginIndex(labels)] : null;
    setKnownEntry(Boolean(entryControl.current));
    const fields = [...surface.current.querySelectorAll('label')].map(el => el.textContent);
    setObserved(observeControls([...labels, ...fields]));
  }, [phase, method, english]);
  useEffect(() => {
    if (phase !== 'auth' || method !== 'qr') return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [phase, method]);

  function newCode() {
    const time = Date.now();
    setNow(time); setDeadline(time + 60000); setVersion(previous => previous + 1);
  }
  function choose(next) {
    setMethod(next); setSent(false); setFilledPassword(''); setIncorrect(false); setCode(''); setError(null);
    if (next === 'qr') newCode();
  }
  async function checkIdentity() {
    setBusy(true); setError(null);
    try {
      if (wrongIdentity) { await onIssue(); setPhase('failed'); }
      else await onSave(phase === 'reused');
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }
  async function fillPassword() {
    setBusy(true); setError(null);
    try {
      const secret = await repository.reveal(account.secret);
      if (!secret) throw Error('secret');
      setFilledPassword(secret);
    } catch { setError(Error('secret')); }
    finally { setBusy(false); }
  }
  function submitPassword() {
    if (!filledPassword) { void fillPassword(); return; }
    setFilledPassword('');
    setPhase('verify');
  }
  function title() {
    if (phase === 'provider') return t('身份提供方', 'Identity provider');
    if (done) return t('已恢复登录', 'Sign-in restored');
    return t('交互中', 'Interactive');
  }
  const methodList = phase === 'auth';
  function observation() {
    if (phase === 'home') return !knownEntry ? t('入口含义不明确，请接管页面并手动打开。', 'The entry is ambiguous. Take control and open it manually.') : t('检测到受保护目录和“登录”按钮，可以打开该入口查看网站提供的方式。', 'A protected catalog and a sign-in button are visible. Open it to inspect the available methods.');
    if (phase === 'provider') return t('当前处于登记的演示身份提供方。授权后回到原站点核验身份。', 'The registered demo identity provider is active. Authorization returns to the original site for verification.');
    if (phase === 'auth' && method === 'sms') return t('当前页面有手机号字段与发送验证码按钮，验证码在短信中送达。', 'The page offers a phone field and a send-code action. The code arrives by text message.');
    if (phase === 'auth' && method === 'qr') return t('二维码由站点在本会话内显示。真实场景在手机上确认，本地用按钮模拟确认。', 'The site displays the QR code in this session. The demo button stands in for confirmation on a phone.');
    if (phase === 'auth' && method === 'password') return t('示例执行器只向当前绑定站点代填演示凭据。', 'The sample executor fills the demo credential for this bound site.');
    if (phase === 'auth' && method === 'sso') return t('检测到机构 SSO 入口，跳转目的地应匹配该站登记的身份提供方。', 'An SSO entry is visible. Its destination must match the registered identity provider.');
    if (phase === 'auth') return t('根据当前页面的可见控件识别到', 'Methods identified from the visible controls') + ' · ' + observed.map(id => t(...methods[id])).join(' / ');
    if (phase === 'verify') return t('站点已回跳。核验返回账号和目标资源，成功后才保存会话。', 'The site returned from sign-in. Check the account and protected resource before saving the session.');
    if (phase === 'failed') return t('返回的身份与绑定不符。原因已记在来源网页行，可重试登录。', 'The returned identity differs from the binding. The source row shows the reason. You can retry.');
    return t('已恢复本项目与站点账号的登录状态，可核验目标资源并返回。', 'The project and site account session was restored. Verify the resource and return.');
  }
  return <section className="browser-column" aria-label={t('站点浏览器', 'Site browser')}>
    <div className="browser-card">
      <div className="panel-title"><h2><Monitor/>{t('站点浏览器', 'Site browser')}</h2><Pill tone={done ? 'good' : phase === 'idle' ? 'neutral' : 'blue'}>{title()}</Pill></div>
      <div className="chrome"><span className="lights" aria-hidden="true"><i/><i/><i/></span><div><LockKeyhole/>{address}</div></div>
      <div className="remote" ref={surface}>
        <div className="site-banner"><div className="site-mark"><SiteIcon/></div><div><small>{phase === 'provider' ? 'identity.example' : new URL(target.origin).host}</small>
          <h3>{phase === 'provider' ? t('机构身份中心', 'Identity Center') : localName(target.name,t)}</h3></div></div>
        {phase === 'home' && <div className="site-body">
          <div className="split"><h4>{t(...site.resource)}</h4><span className="muted">{site.methods.length ? <LockKeyhole/> : <Globe/>}{site.methods.length ? t('成员访问', 'Member access') : t('公开', 'Public')}</span></div>
          <div className="catalog">{site.records.map(row => <div key={row[0]}><FileText/><span><small>{row[0]}</small><b>{row[english ? 2 : 1]}</b></span><ChevronRight/></div>)}</div>
          <Btn primary id="site-entry" disabled={target.site === 'custom' && !manual} onPress={() => setPhase('auth')}><LogIn/>{target.site === 'custom' ? t('打开成员入口', 'Open member area') : t('登录', 'Sign in')}</Btn>
        </div>}
        {methodList && <div className="site-body">
          <h4>{t('登录到站点', 'Sign in to the site')}</h4>
          <div className="method-tabs">{site.methods.map(id => {
            const Icon = methodIcons[id];
            return <button type="button" key={id} data-observe="" data-method={id} aria-pressed={method === id} onClick={() => choose(id)}><Icon/>{t(...methods[id])}</button>;
          })}</div>
          {!method && <p className="sub">{t('选择这个页面实际提供的登录方式。', 'Choose a sign-in method offered on this page.')}</p>}
          {method === 'qr' && <div className="qr-box"><SampleCode version={version} label={t('本地演示二维码', 'Local demo QR code')}/><div><b>{t('使用手机扫码', 'Scan with your phone')}</b>
            <p className="sub">{remaining ? t('有效期剩余', 'Valid for') + ' ' + remaining + ' s' : t('二维码已过期', 'QR code expired')}</p>
            <Btn primary small id="qr-confirm" disabled={!remaining} onPress={() => { if (Date.now() < deadline) setPhase('verify'); else setNow(Date.now()); }}>{t('模拟手机确认', 'Simulate phone approval')}</Btn>
            <button className="link" onClick={newCode}><RefreshCw/>{t('刷新二维码', 'Refresh QR code')}</button></div></div>}
          {method === 'sms' && <div className="mini-form"><Field label={t('演示手机号', 'Demo phone number')}><input readOnly value={/^[+\d][\d ()-]{5,}$/.test(account.username) ? account.username : '+1 202-555-0148'}/></Field>
            <Btn small id="send-code" onPress={() => { setSent(true); setCode(''); setIncorrect(false); }}><Smartphone/>{sent ? t('重新发送', 'Resend code') : t('发送验证码', 'Send code')}</Btn>
            {sent && <><Field label={t('输入演示码 246810', 'Enter demo code 246810')}><input data-testid="sms-code" inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={event => { setCode(event.target.value); setIncorrect(false); }}/></Field>
              {incorrect && <small role="alert" className="error">{t('演示验证码不匹配，请重试。', 'Incorrect demo code. Try again.')}</small>}
              <Btn primary small id="sms-submit" disabled={!code} onPress={() => code === '246810' ? setPhase('verify') : setIncorrect(true)}>{t('验证并登录', 'Verify and sign in')}</Btn></>}
          </div>}
          {method === 'password' && <div className="mini-form"><Field label={t('已绑定用户名', 'Bound username')}><input readOnly value={filledPassword ? account.username : ''}/></Field>
            <Field label={t('演示密码', 'Demo password')}><input readOnly type="password" autoComplete="off" value={filledPassword}/></Field>
            <Btn primary small disabled={!account.secret || busy} id={filledPassword ? 'password-submit' : 'fill-password'} onPress={submitPassword}><KeyRound/>{filledPassword ? t('登录', 'Sign in') : t('代填绑定凭据', 'Fill bound credential')}</Btn>
            {!account.secret && <p className="sub">{t('此账号尚未配置密码，可选其他登录方式或在网站账号中设置密码。','No password is configured. Choose another method or edit the website account.')}</p>}</div>}
          {method === 'sso' && <Btn primary id="goto-sso" onPress={() => setPhase('provider')}><Landmark/>{t('前往机构身份中心', 'Open identity provider')}</Btn>}
        </div>}
        {phase === 'auth' && target.site === 'custom' && !method && <div className="manual-option">
          <Btn small id="manual-confirm" onPress={() => setPhase('verify')}>{t('模拟完成人工登录', 'Simulate manual sign-in')}</Btn></div>}
        {phase === 'provider' && <div className="site-body"><h4>{t('选择机构账号并授权', 'Choose an organization account')}</h4>
          <p className="sub">{accountLabel} · {t('将返回', 'Returns to')} {new URL(target.origin).host}</p>
          <Btn primary id="sso-confirm" onPress={() => setPhase('verify')}><ShieldCheck/>{t('模拟授权并返回', 'Simulate consent and return')}</Btn></div>}
        {phase === 'verify' && <div className="site-body"><h4><ShieldCheck/>{t('验证受保护资源', 'Verify protected resource')}</h4>
          <p className="sub">{t('绑定账号', 'Expected account')} · {accountLabel}　{t('读取目标', 'Read target')} · {t(...site.resource)}</p>
          <Field label={t('站点返回的身份（演示）', 'Identity returned by site (demo)')}><select value={wrongIdentity ? 'other' : 'bound'} onChange={event => setWrongIdentity(event.target.value === 'other')}><option value="bound">{accountLabel}</option><option value="other">{t('其他机构账号', 'Different organization account')}</option></select></Field>
          <Btn primary disabled={busy} id="verify-save" onPress={checkIdentity}><ShieldCheck/>{t('核验并返回分类', 'Verify and return to category')}</Btn></div>}
        {phase === 'failed' && <div className="site-body"><h4>{t('账号不匹配', 'Account mismatch')}</h4><p className="sub">{t('本次登录未产生有效会话。', 'This sign-in produced no valid session.')}</p>
          <Btn id="retry-login" onPress={() => { choose(''); setWrongIdentity(false); setPhase('home'); }}><RefreshCw/>{t('重新登录', 'Sign in again')}</Btn></div>}
        {done && <div className="site-body success-block"><span className="success-icon"><Check/></span><h4>{t('已复用登录会话', 'Session restored')}</h4>
          <p className="sub">{accountLabel} · {t(...site.resource)}</p><Btn primary disabled={busy} id="verify-save" onPress={checkIdentity}>{t('核验并返回分类', 'Verify and return to category')}<ArrowRight/></Btn></div>}
        {error && <p className="error local-error" role="alert">{message(error,t)}</p>}
      </div>
      <div className="observer"><Eye/><div><strong>{t('页面观察', 'Page observation')}</strong><p aria-live="polite">{observation()}</p>
        {phase === 'home' && <Btn small id="agent-entry" onPress={() => knownEntry && surface.current.contains(entryControl.current) ? entryControl.current.click() : setManual(true)} disabled={!knownEntry && manual}>
          <MousePointer2/>{knownEntry ? t('让 Agent 打开登录入口', 'Let the agent open sign-in') : t('管理员接管', 'Take control')}</Btn>}
        {phase === 'auth' && observed.length === 1 && !method && <Btn small id="use-detected" onPress={() => surface.current.querySelector('[data-method="' + observed[0] + '"]')?.click()}>{t('使用识别到的方式', 'Use detected method')}<ArrowRight/></Btn>}</div></div>
    </div>
    <div className="flow-card"><h2>{t('访问链路', 'Access flow')}</h2>
      {phase === 'reused' ? <Steps at={2} items={[t('打开新标签','Open new tab'),t('恢复会话','Restore session'),t('核验身份','Verify identity'),t('返回分类','Return to category')]}/> :
          <Steps at={readyStep} items={[t('打开站点', 'Open site'),t('检查访问', 'Check access'),t('站点登录', 'Site sign-in'),t('核验身份', 'Verify identity'),t('读取资源', 'Read resource')]}/>}</div>
  </section>;
}
