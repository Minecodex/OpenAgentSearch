import React, { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { displayField } from './fields.mjs';
import { countryName } from './countries.mjs';
import { localName } from './model.mjs';
import { executePlans, planCategory } from './planning.mjs';
import { trialSite } from './trial-sites.mjs';
import { fillForm, inspectForm, readResult, submitForm, verifyResult } from './trial-executor.mjs';
import { SiteForm } from './trial-form';
import { Btn, Field, Pill } from './ui';

const statuses = {
  ready:['适用','Applicable'],fields:['本站字段不足或有歧义','Missing or ambiguous site inputs'],
  capability:['返回能力不适用','Unsupported answer'],access:['需要登录','Sign-in required'],unmapped:['待配置网页字段','Configure webpage fields'],
};
function Probe({t,task,enabled,complete}) {
  const surface=useRef(null),started=useRef(false),callback=useRef(complete);
  const [state,setState]=useState(null);
  callback.current=complete;
  useEffect(()=>{
    if(!enabled || started.current)return;
    started.current=true;
    let live=true;
    async function execute() {
      try {
        const prep=task.constraints;
        const plan=inspectForm(surface.current,prep.fields,prep.values,task.question);
        if(plan.problems.length || !fillForm(plan))throw Error('form');
        const sent=submitForm(surface.current,plan);
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(!live)return;
        const result=verifyResult(plan,sent,readResult(surface.current));
        setState(result);callback.current(task.taskId,result);
      }catch {
        if(live){const result={accepted:false,reason:'failed',rows:[]};setState(result);callback.current(task.taskId,result);}
      }
    }
    void execute();
    return ()=>{live=false;};
  },[enabled]);
  return <section className="probe"><div className="probe-label"><b>{localName(task.page.name,t)}</b>
    <Pill tone={state?.accepted?'good':'neutral'}>{state?state.accepted?t('已核验','Verified'):t('核验失败','Verification failed'):enabled?t('查询中','Querying'):t('等待执行','Queued')}</Pill>
    {state && <span className="sub">{t('可采用','Accepted')} {state.rows.length}</span>}</div>
    <SiteForm site={trialSite(task.page,task.page.fields)} page={task.page} scenario="normal" t={t} surface={surface}/>
  </section>;
}
export function CandidateTrial({t,category,question,access}) {
  const [address,setAddress]=useState('浙江省杭州市西湖区');
  const [plan,setPlan]=useState(null);
  const [batch,setBatch]=useState(null);
  const [results,setResults]=useState({});
  const [active,setActive]=useState({});
  const waiting=useRef(new Map());
  const context=useRef(question);
  useEffect(()=>{if(context.current!==question){context.current=question;setPlan(null);setBatch(null);setResults({});}},[question]);
  function generate(){setBatch(null);setResults({});setPlan(planCategory(category,question,address,access));}
  function record(id,value){
    setResults(previous=>({...previous,[id]:value}));
    waiting.current.get(id)?.(value);waiting.current.delete(id);
  }
  useEffect(()=>{
    if(!batch)return;
    const controller=new AbortController();
    setActive({});
    void executePlans(batch.tasks,task=>new Promise(resolve=>{
      waiting.current.set(task.taskId,resolve);
      setActive(previous=>({...previous,[task.taskId]:true}));
    }),{concurrency:3,signal:controller.signal});
    return ()=>{
      controller.abort();
      for(const resolve of waiting.current.values())resolve({accepted:false,rows:[]});
      waiting.current.clear();
    };
  },[batch]);
  const completed=Object.keys(results).length;
  return <section className="board candidate-panel"><div className="panel-title"><h2>{t('同类网页兼容性试查','Rehearse compatible webpages')}</h2></div>
    <div className="editor-fields"><Field label={t('调用方地址（样例解析）','Caller address (sample parsing)')}><input value={address} onChange={e=>{setAddress(e.target.value);setPlan(null);setBatch(null);}}/></Field>
      <p className="sub">{t('用当前问题检查本分类各入口。整体自动分类与业务返回请使用已有检索调试。','Check this category’s entries against the current sample question. Use the existing playground for full classification and API responses.')}</p>
      <div className="trial-buttons"><Btn small id="candidate-plan" onPress={generate}>{t('生成各网页参数','Plan parameters for each webpage')}</Btn>
        {plan?.tasks.length>0 && <Btn small primary id="candidate-run" disabled={!!batch} onPress={()=>{setResults({});setBatch(plan);}}><Play/>{t('试查全部适用入口','Rehearse all applicable entries')}</Btn>}</div>
      {plan && <><p className="sub">{t('目标国家 / 地区','Target country / region')} · {[...new Set(plan.targets.map(target=>countryName(target.country,t)))].join(' / ')}</p>
        {plan.defaultFlow && <p role="status">{t('没有适用入口，整体请求将进入普通检索流程。','No applicable entry. The overall request would use ordinary search.')}</p>}
        <div className="sample-table"><table><thead><tr><th>{t('网页','Webpage')}</th><th>{t('判定','Decision')}</th><th>{t('本站参数','Site parameters')}</th></tr></thead>
          <tbody>{plan.decisions.map((d,i)=><tr key={i}><td>{localName(d.page.name,t)}</td><td>{t(...statuses[d.status])}{d.fallback && ' · '+t('默认','Default')}</td>
            <td>{d.parameters.map(params=>Object.entries(params).map(([key,value])=>displayField((d.constraints.fields.find(f=>f.key===key)),t)+'='+value).join(' / ')).join('\n') ||
              d.problems.map(p=>displayField(p.field,t)).join(' / ') || '—'}</td></tr>)}</tbody></table></div></>}
      {batch && <><p role="status">{t('已完成','Completed')} {completed} / {batch.tasks.length} · {t('可采用','Accepted')} {Object.values(results).reduce((n,r)=>n+r.rows.length,0)}</p>
        {batch.tasks.map(task=><Probe key={task.taskId} {...{t,task}} enabled={!!active[task.taskId]} complete={record}/>)}</>}
    </div></section>;
}
