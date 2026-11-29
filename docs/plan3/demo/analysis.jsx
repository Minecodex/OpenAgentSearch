import React, { useState } from 'react';
import { FileSearch, ArrowLeft } from 'lucide-react';
import { Editor } from './editors';
import { CountrySelect, newId, QueryFields } from './field-editor';
import { countryOptions, countryName } from './countries.mjs';
import { analysisExamples, inspectDocument, recommendCategory, snapshotFor } from './page-analysis.mjs';
import { addAnalyzedPage, entryUrl, localName, revision } from './model.mjs';
import { Btn, Field, Pill } from './ui';

export function Analysis({t,data,update,finish,close}) {
  const [stage,setStage]=useState('input');
  const [url,setUrl]=useState(analysisExamples[0][0]);
  const [html,setHtml]=useState('');
  const [draft,setDraft]=useState(null);
  const [destination,setDestination]=useState('');
  const [categoryName,setCategoryName]=useState('');
  const [description,setDescription]=useState('');
  const [expected,setExpected]=useState(0);
  const [categoryId] = useState(newId);
  const [pageId] = useState(newId);
  const titles={input:['网页分析','Analyze webpage'],review:['审阅分析结果','Review analysis'],confirm:['确认归入分类','Confirm category']};
  function modify(patch) {setDraft(value=>({...value,...patch}));}
  function analyze() {
    const parsed=entryUrl(url,false); if(!parsed)throw Error('url');
    const source=snapshotFor(parsed.href) || html.trim();
    if (!source) throw Error('analysisSource');
    const doc=new DOMParser().parseFromString(source,'text/html');
    const next=inspectDocument(doc,parsed.href);
    setDraft(next);
    setCategoryName(localName(next.category.name,t));setDescription(localName(next.category.description,t));
    setDestination(recommendCategory(data.categories,next) || 'new');
    setStage('review');
  }
  function confirmDraft() {
    if(!draft.fields.length)throw Error('noFields');
    setExpected(revision(data.categories.find(c=>c.id===destination)));
    setStage('confirm');
  }
  async function commit() {
    const {category,kind,evidence,resultStatus,...page}=draft;
    const dest={create:destination==='new',id:destination,categoryId,revision:expected,name:categoryName.trim(),description:description.trim()};
    let id;
    await update(value=>{id=addAnalyzedPage(value,{...page,id:pageId},dest);});
    finish(id,pageId,{name:page.name,text:['网页已添加','Webpage added']});
  }
  const action=stage==='input'?analyze:stage==='review'?confirmDraft:commit;
  const confirm=stage==='input'?t('分析网页','Analyze webpage'):stage==='review'?t('选择归属分类','Choose category'):t('确认添加','Confirm addition');
  return <Editor key={stage} t={t} title={t(...titles[stage])} onClose={close} onSubmit={action} confirm={confirm}>
    {stage==='input' && <>
      <Field label={t('页面样例','Page sample')}><select data-testid="analysis-example" value={analysisExamples.some(e=>e[0]===url)?url:'custom'} onChange={e=>{setUrl(e.target.value==='custom'?'':e.target.value);setHtml('');}}>
        {analysisExamples.map(([address,zh,en])=><option value={address} key={address}>{t(zh,en)}</option>)}<option value="custom">{t('自定义网页','Custom webpage')}</option></select></Field>
      <Field label={t('网页地址','Webpage URL')}><input required type="url" value={url} onChange={e=>setUrl(e.target.value)}/></Field>
      {!snapshotForSafe(url) && <Field label={t('页面 HTML（离线分析用）','Page HTML (offline analysis)')}><textarea required rows={5} value={html} onChange={e=>setHtml(e.target.value)} placeholder={'<h1>...</h1><form>...</form>'}/></Field>}
      <p className="sub">{t('本地分析读取样例或粘贴的页面结构。实际接入时由浏览器读取获准网页。','Local analysis reads a fixture or pasted markup. A deployed browser would read the authorized page.')}</p>
    </>}
    {stage==='review' && <>
      <Pill tone="blue">{t('分析草稿，确认后保存','Draft; save after confirmation')}</Pill>
      <Field label={t('网页标题','Page title')}><input required maxLength={120} value={localName(draft.name,t)} onChange={e=>modify({name:e.target.value})}/></Field>
      <Field label={t('建议分类','Suggested category')}><input required maxLength={80} value={categoryName} onChange={e=>setCategoryName(e.target.value)}/></Field>
      <Field label={t('适用问题','When to use')}><textarea rows={2} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
      <CountrySelect t={t} value={draft.country} onChange={country=>modify({country})} options={countryOptions(t)}/>
      <Field label={t('访问方式','Access mode')}><select value={draft.protected?'login':'public'} onChange={e=>modify({protected:e.target.value==='login'})}>
        <option value="public">{t('无需登录','Public access')}</option><option value="login">{t('需要登录','Sign-in required')}</option></select></Field>
      {draft.protected && <Field label={t('绑定账号','Bound account')}><select value={draft.account} onChange={e=>modify({account:e.target.value})}><option value="">{t('稍后绑定','Bind later')}</option>
        {data.accounts.filter(a=>a.enabled).map(a=><option key={a.id} value={a.id}>{localName(a.name,t)}</option>)}</select></Field>}
      <QueryFields t={t} fields={draft.fields} onChange={fields=>modify({fields})}/>
      <details><summary>{t('查看页面依据','View page evidence')}</summary><ul>{draft.evidence.map((e,i)=><li key={i}>{e}</li>)}</ul>
        <p className="sub">{t('结果列','Result columns')} · {draft.resultFields.join(' / ') || t('尚未发现','Not observed')}</p>
        <p className="sub">{t('仅分析页面结构，结果能力待试查核验。','Only the structure was analyzed. Verify actual results with a trial.')}</p></details>
    </>}
    {stage==='confirm' && <>
      <div className="analysis-summary"><FileSearch/><div><b>{localName(draft.name,t)}</b><small>{draft.url}</small>
        <small>{countryName(draft.country,t)} · {draft.fields.length} {t('个网页字段','webpage fields')}</small></div></div>
      <Field label={t('归入分类','Destination category')}><select data-testid="destination-category" value={destination} onChange={e=>{setDestination(e.target.value);setExpected(revision(data.categories.find(c=>c.id===e.target.value)));}}>
        <option value="new">{t('新建分类','Create category')}</option>{data.categories.map(c=><option key={c.id} value={c.id}>{localName(c.name,t)}</option>)}</select></Field>
      {destination==='new' ? <>
        <Field label={t('分类名称','Category name')}><input required value={categoryName} maxLength={80} onChange={e=>setCategoryName(e.target.value)}/></Field>
        <Field label={t('适用问题','When to use')}><textarea rows={2} value={description} onChange={e=>setDescription(e.target.value)}/></Field>
      </> : <p className="sub">{localName(data.categories.find(c=>c.id===destination)?.description,t)}</p>}
      <p>{t('查询字段将保存在这条网页入口。','Query fields will be saved on this webpage entry.')}</p>
      <Btn small onPress={()=>setStage('review')}><ArrowLeft/>{t('返回审阅','Back to review')}</Btn>
    </>}
  </Editor>;
}
function snapshotForSafe(url) {
  try{return snapshotFor(new URL(url).href);}catch{return null;}
}
