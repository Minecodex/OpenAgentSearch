import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, ClipboardCheck, ListChecks, Play, RotateCcw, Save } from 'lucide-react';
import { definitionKey, displayField } from './fields.mjs';
import { localName } from './model.mjs';
import { Btn, Field, message, Pill } from './ui';
import { exampleQuestion, referenceDay, shown } from './trial-language.mjs';
import { fillForm, inspectForm, readResult, submitForm, verifyResult } from './trial-executor.mjs';
import { trialSite } from './trial-sites.mjs';
import { SiteForm } from './trial-form';
import { preparePage } from './planning.mjs';
import { CandidateTrial } from './candidate-trial';

const reasons = {
  noFields:['此网页还没有查询字段。','Configure this webpage’s fields first.'],
  missing:['缺少必填字段','Missing required field'],invalid:['字段值或日期无效','Invalid value or date'],unclear:['存在多个可能值，请明确一个值','Multiple possible values; specify one'],
  button:['无法唯一确定查询按钮。','A unique query button could not be identified.'],
  inventory:['该入口只返回时刻，结果区没有余票字段。','This entrance returns timetables without availability.'],
  unmapped:['表单和结果区均无法核实该字段','Field unavailable in the form and results'],
  ambiguous:['存在多个可能的控件','Ambiguous controls'],option:['未找到唯一匹配的选项','No exact option'],
  siteRequired:['网站另有未填写的必填项。','The site has another required field.'],
  changed:['控件或选项已经变化，请重新识别。','The controls changed. Inspect the form again.'],
  stale:['结果仍属于先前页面或提交，本轮拒绝采用。','The result belongs to an earlier page or submission and was rejected.'],
  mismatch:['站点回显与本次要求或实际提交的字段不同。','The echoed values differ from the intended or submitted fields.'],
  material:['结果行或明确空态缺少完整证据。','The rows or explicit empty state lack complete evidence.'],
  verified:['已核验本次结果','Result verified'],empty:['已核验，符合条件的记录为零','Verified zero matching records'],
};
const modes = {normal:['正常响应','Normal response'],stale:['保留上一次结果','Keep previous result'],
  mismatch:['回显错误条件','Echo different conditions'],empty:['明确返回零条','Explicit zero results']};
const phases = [['识别表单','Inspect form'],['填写字段','Fill fields'],['点击查询','Submit search'],['核验结果','Verify result']];
const short = id => id === 'initial' ? 'initial' : id?.slice(0,8) || '—';

export function Trial({ t, english, category, page, access, accessFor, accountVersion, onSave, back, signIn, bound }) {
  const previous = page.trialMethod;
  const definition = definitionKey(category,page);
  const [question,setQuestion] = useState(() => previous?.question || exampleQuestion(category,t,page));
  const [mode,setMode] = useState('normal');
  const [step,setStep] = useState(0);
  const [auto,setAuto] = useState(false);
  const [issues,setIssues] = useState([]);
  const [plan,setPlan] = useState(null);
  const [sent,setSent] = useState(null);
  const [verification,setVerification] = useState(null);
  const [saved,setSaved] = useState(false);
  const [failure,setFailure] = useState(null);
  const [saving,setSaving] = useState(false);
  const surface = useRef(null);
  const language = useRef(english);
  const site = trialSite(page,page.fields);
  const allowed = access==='public' || access==='valid';
  function reset() {
    setAuto(false); setStep(0); setIssues([]); setPlan(null); setSent(null); setVerification(null);
    setSaved(false); setFailure(null);
    surface.current?.querySelector('form')?.reset();
  }
  useLayoutEffect(() => {
    if (language.current===english) return;
    const oldExample = exampleQuestion(category,(zh,en)=>language.current?en:zh,page);
    language.current=english;
    if (question===oldExample) setQuestion(exampleQuestion(category,t,page));
    reset();
  },[english]);
  function stop(list) { setIssues(list); setAuto(false); }
  function advance() {
    if (!allowed) return;
    if (!step) {
      if (!page.fields.length) return stop([{reason:'noFields'}]);
      const parsed = preparePage(page,question);
      if (parsed.problems.length) return stop(parsed.problems);
      const usable = previous?.definition===definition ? previous : null;
      const next = inspectForm(surface.current,parsed.fields,parsed.values,question,usable);
      setPlan(next);
      if (next.problems.length) return stop(next.problems);
    } else if (step===1) {
      if (!fillForm(plan)) return stop([{reason:'changed'}]);
    } else if (step===2) {
      const current = submitForm(surface.current,plan);
      if (!current) return stop([{reason:'changed'}]);
      setSent(current);
    } else if (step===3) {
      const response = readResult(surface.current);
      setVerification({...verifyResult(plan,sent,response),response});
      setAuto(false);
    } else return;
    setStep(step+1);
  }
  useEffect(() => {
    if (!auto || !allowed) return;
    const timer = setTimeout(advance,380);
    return () => clearTimeout(timer);
  });
  async function save() {
    if (!allowed || !verification?.accepted || !verification.rows.length) return;
    setSaving(true); setFailure(null);
    try {
      await onSave({definition,accountVersion,question,verifiedRows:verification.rows.length,action:plan.action,
        mappings:plan.mappings.filter(m => m.mode!=='omitted').map(m => ({key:m.field.key,label:m.label || m.column,mode:m.mode})),
        checks:['submit_response','echo','result_rows']});
      setSaved(true);
    } catch(error) { setFailure(error); }
    finally { setSaving(false); }
  }
  if (!allowed) return <section className="board empty"><h2>{access==='expired' ? t('此网页登录已过期','Sign-in has expired') : t('此网页需要登录','This webpage requires sign-in')}</h2>
    <p>{bound ? t('使用已绑定的账号登录后，可从原网页行试查。','Sign in with the bound account, then open the trial from this row.') : t('请先在网页行绑定启用的网站账号。','Bind an enabled account on this webpage row first.')}</p>
    <Btn primary onPress={bound ? signIn : back}>{bound ? t('登录此网页','Sign in to webpage') : t('返回分类','Back to category')}</Btn></section>;
  const finished = step===4 || issues.length>0;
  return <div className="trial-layout"><section className="board trial-input"><div className="panel-title"><h2><ListChecks/>{t('试查条件','Trial inputs')}</h2><Pill>{t('单网页','One webpage')}</Pill></div>
    <div className="editor-fields"><Field label={t('样例问题','Sample question')}><textarea data-testid="trial-question" rows={2} maxLength={1200} value={question} onChange={e => {reset();setQuestion(e.target.value);}}/></Field>
      <small className="sub">{t('相对日期按样例时间解释','Relative dates use the sample clock')} · {referenceDay} · Asia/Shanghai</small>
      <div className="trial-fields">{page.fields.map(f => <span key={f.key}>{displayField(f,t)} <b>{f.required ? t('必填','Required') : t('可选','Optional')}</b></span>)}</div>
      <Field label={t('样例站点响应','Sample site response')}><select data-testid="trial-mode" value={mode} onChange={e => {reset();setMode(e.target.value);}}>
        {Object.entries(modes).map(([id,words]) => <option value={id} key={id}>{t(...words)}</option>)}</select></Field>
      <div className="trial-buttons">{finished ? <Btn id="trial-reset" onPress={reset}><RotateCcw/>{t('重新试查','Run again')}</Btn> :
        <><Btn primary id="trial-auto" disabled={!question.trim()} onPress={() => setAuto(!auto)}><Play/>{auto ? t('暂停','Pause') : t('自动试查','Run automatically')}</Btn>
          <Btn id="trial-step" disabled={auto || !question.trim()} onPress={advance}>{t(...phases[step])}<ChevronRight/></Btn></>}</div>
      <p className="sub">{t('本地规则模拟 Agent。可在问题里写“字段名=值”，多项用分号分开。','A local rule-based agent runs this rehearsal. Use field=value pairs separated by semicolons for custom inputs.')}</p>
    </div></section>
    <SiteForm surface={surface} site={site} page={page} scenario={mode} t={t}/>
    <section className="board trial-log" aria-live="polite"><div className="panel-title"><h2><ClipboardCheck/>{t('执行与核验','Execution and evidence')}</h2>
      {verification && <Pill tone={verification.accepted ? 'good':'warn'}>{t(...reasons[verification.reason])}</Pill>}</div>
      <div className="trial-log-body"><ol className="steps">{phases.map((names,i) => <li key={i} data-state={i<step ? 'done' : i===step ? 'current':'future'}>{i<step && <Check/>}{t(...names)}</li>)}</ol>
        {issues.length>0 && <div role="alert" className="trial-error">{issues.map((issue,i) => <p key={i}>{issue.field && displayField(issue.field,t)+' · '}{t(...reasons[issue.reason])}</p>)}</div>}
        {plan && <><div className="sample-table"><table><thead><tr><th>{t('网页字段或用户条件','Webpage field or constraint')}</th><th>{t('问题给出的值','Question value')}</th><th>{t('识别到的控件或结果列','Matched control or result column')}</th><th>{t('执行方式','Action')}</th></tr></thead>
          <tbody>{plan.mappings.map(m => <tr key={m.field.key}><td>{displayField(m.field,t)}</td><td>{shown(m.value,t) || '—'}</td><td>{m.label || m.column || '—'}{m.role && ' · '+m.role}</td><td>{
            m.mode==='omitted' ? t('可选，跳过','Optional, skipped') : m.mode==='result' ? t('按结果列过滤','Filter result column') : m.mode==='projected' ? t('填城市，再核对车站','Fill city, check station') : t('填写','Fill')
          }{m.reused && <small>{t('已复核保存的映射','Saved mapping rechecked')}</small>}{step>=2 && m.element && <small>{m.name} = {m.raw}</small>}{m.selectedOption && <small>{t('选中候选','Selected suggestion')} · {m.selectedOption}</small>}</td></tr>)}</tbody></table></div>
          {plan.action && <p className="sub">{t('识别到的查询按钮','Detected submit button')} · <b>{plan.action}</b>{step>=3 && t('（已点击）',' (clicked)')}</p>}</>}
        {sent && <p className="trial-id">{t('捕获本次提交','Observed submission')} <code>{short(sent.request)}</code></p>}
        {verification && <div className="verification">
          <p><b>{t('回执归属','Response ownership')}</b> · {t('响应关联的提交','Response refers to')} {short(verification.response.request)} / {t('本次提交','Current submission')} {short(sent.request)} · {t('结果版本','Result version')} {sent.baselineVersion} → {verification.response.version} · {verification.checks.fresh ? t('匹配','Matched') : t('不匹配','Mismatch')}</p>
          <div className="sample-table"><table><thead><tr>{[t('站点字段','Site field'),t('计划值','Planned'),t('实际提交','Submitted'),t('结果侧回显','Echoed by result')].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{verification.echoes.map(item => <tr key={item.label}><td>{item.label}</td><td>{item.expected}</td><td>{item.sent || '—'}</td><td>{item.returned || '—'}</td></tr>)}</tbody></table></div>
          <p><b>{t('结果核验','Result check')}</b> · {t(...reasons[verification.reason])} · {t('站点返回','Site rows')} {verification.rawCount} / {t('可采用','Accepted')} {verification.rows.length}</p>
          {verification.rows.length>0 && <details><summary>{t('查看可采用的行','View accepted rows')}</summary>
            {verification.rows.map((row,i) => <p key={i}>{Object.values(row).join(' · ')}</p>)}</details>}
          {verification.accepted && verification.rows.length>0 && <Btn small id="save-trial" onPress={save} disabled={saved || saving}><Save/>{saved ? t('样例方法已保存','Sample method saved') : t('保存已验证的样例方法','Save verified sample method')}</Btn>}
        </div>}
        {!plan && !issues.length && <p className="sub">{t('开始后可查看本页实际识别的控件、提交字段与站点回执。','Start the trial to inspect controls, submitted fields and the site response.')}</p>}
        {failure && <p role="alert" className="error">{message(failure,t)}</p>}
      </div></section><CandidateTrial key={JSON.stringify([english,category.pages.map(p=>[definitionKey(category,p),accessFor(p)])])}
        {...{t,category,question}} access={accessFor}/></div>;
}
