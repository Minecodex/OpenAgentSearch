import React, { useId, useRef, useState } from 'react';
import { Globe, LockKeyhole } from 'lucide-react';
import { initialResult, receiptId, serveTrial } from './trial-sites.mjs';
import { localName } from './model.mjs';
import { canonical, shown } from './trial-language.mjs';

function StationPicker({control,id,t}) {
  const picker = useRef(null);
  function toggle(open) {
    const host = picker.current;
    host.querySelector('[role=listbox]').hidden = !open;
    host.querySelector('[role=combobox]').setAttribute('aria-expanded',String(open));
  }
  function suggest(event) {
    const value = canonical(event.currentTarget.value).toLowerCase();
    const host = picker.current;
    host.querySelector('[type=hidden]').value = '';
    for (const option of host.querySelectorAll('[role=option]')) {
      option.hidden = !value || ![canonical(option.getAttribute('aria-label')),option.textContent].some(label=>label.toLowerCase().includes(value));
    }
    toggle(Boolean(value));
  }
  function choose(option) {
    const host = picker.current;
    host.querySelector('[role=combobox]').value = localName(option.label,t);
    host.querySelector('[type=hidden]').value = option.value;
    toggle(false);
  }
  return <div className="station-picker" ref={picker} onKeyDown={event=>{if(event.key==='Escape') toggle(false);}}>
    <input id={id} name={control.name} required={control.required} role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls={id+'-list'} autoComplete="off" onInput={suggest}/>
    <input type="hidden" name={control.name+'_code'}/>
    <div role="listbox" id={id+'-list'} hidden>{control.options.map(option=><button type="button" role="option" key={option.value} aria-label={localName(option.label,t)}
      onClick={()=>choose(option)}>{localName(option.label,t)} <small>{option.value}</small></button>)}</div>
  </div>;
}

export function SiteForm({ site, page, scenario, t, surface }) {
  const uid = useId();
  const [result,setResult] = useState(initialResult);
  function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const params = Object.fromEntries(new FormData(form));
    const request = receiptId();
    form.dispatchEvent(new CustomEvent('trial-site-submit',{detail:{request,params}}));
    const response = serveTrial(site,params,request,result,scenario);
    setResult(response);
  }
  return <section className="board trial-surface" ref={surface} aria-label={t('样例网站','Sample website')}>
    <div className="panel-title"><h2><Globe/>{localName(page.name,t)}</h2><small className="sub">{site.id==='generic' ? t('按分类生成的通用表单','Generic category form') : t('离线站点表单','Offline site form')}</small></div>
    <div className="chrome"><LockKeyhole/><span>{page.url}</span></div>
    <form onSubmit={submit} className="native-form" aria-label={t('目标站点表单','Target site form')} onReset={event=>{
      for (const list of event.currentTarget.querySelectorAll('[role=listbox]')) list.hidden=true;
      for (const box of event.currentTarget.querySelectorAll('[aria-expanded]')) box.setAttribute('aria-expanded','false');
      for (const code of event.currentTarget.querySelectorAll('.station-picker input[type=hidden]')) code.value='';
    }}>
      {site.controls.map(c => <div key={c.name} className="field"><label htmlFor={uid+c.name}>{localName(c.label,t)}</label>
        {c.type==='autocomplete' ? <StationPicker id={uid+c.name} control={c} t={t}/> : c.type==='select' ? <select id={uid+c.name} name={c.name} required={c.required} defaultValue="">
          <option value="">{t('请选择','Select')}</option>{c.options.map(option =>
            <option key={option.value} value={option.value}>{localName(option.label,t)}</option>)}</select> :
          <input id={uid+c.name} name={c.name} type={c.type} required={c.required} autoComplete="off"/>}</div>)}
      <div className="native-actions"><button type="reset">{t('清空','Clear')}</button>
        <button type="submit" className="site-submit">{t(...site.action)}</button></div>
    </form>
    <div className="site-output" data-query-output="" data-request={result.request} data-response={result.response}
      data-version={result.version} data-complete={String(result.complete)}>
      <h3>{t('站点结果区','Site results')}</h3>
      {result.version===0 ? <p className="sub">{t('欢迎页，尚无本次查询的结果。','Initial page. No result for this submission yet.')}</p> :
        <div className="echo-strip">{site.controls.filter(c => result.echo[c.name]).map(c => <span key={c.name}
          data-echo-name={c.name} data-echo-value={result.echo[c.name]}>{localName(c.label,t)} · {
            localName(c.options.find(o=>o.value===result.echo[c.name])?.label,t) || result.echo[c.name]}</span>)}
          {site.controls.filter(c=>c.type==='autocomplete' && result.echo[c.name+'_code']).map(c=><span key={c.name+'_code'} data-echo-name={c.name+'_code'} data-echo-value={result.echo[c.name+'_code']}>
            {localName(c.label,t)} · {result.echo[c.name+'_code']}</span>)}</div>}
      <div className="sample-table"><table><thead><tr>{site.columns.map(c => <th key={c.key}>{localName(c.label,t)}</th>)}</tr></thead>
        <tbody>{result.rows.map((row,i) => <tr key={i}>{site.columns.map(c => <td key={c.key}>{shown(row[c.key],t)}</td>)}</tr>)}</tbody></table></div>
      {result.empty && <p className="sub" data-explicit-empty="">{t('站点已完成查询，符合条件的记录为 0 条。','Search complete. The site reports zero matching records.')}</p>}
    </div>
  </section>;
}
