import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { displayField, fieldTypes, splitChoices } from './fields.mjs';
import { Btn, Field } from './ui';
export const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), number=>number.toString(36)).join('-');
export function QueryFields({t,fields,onChange}) {
  function modify(key,patch) { onChange(fields.map(item=>item.key===key?{...item,...patch}:item)); }
  return <fieldset className="schema-editor"><legend>{t('网页查询字段','Webpage query fields')}</legend>
    {fields.map((item,index)=><div className="schema-row" key={item.key} data-testid="schema-row">
      <Field label={t('字段名','Field name')}><input required maxLength={55} value={displayField(item,t)} onChange={e=>modify(item.key,{label:e.target.value})}/></Field>
      <Field label={t('类型','Type')}><select value={item.type} onChange={e=>modify(item.key,{type:e.target.value})}>
        {Object.entries(fieldTypes).map(([type,label])=><option key={type} value={type}>{t(...label)}</option>)}</select></Field>
      <label className="check"><input type="checkbox" checked={item.required} onChange={e=>modify(item.key,{required:e.target.checked})}/>{t('必填','Required')}</label>
      <Btn small iconOnly label={t('移除字段','Remove field')+' '+(index+1)} onPress={()=>onChange(fields.filter(f=>f.key!==item.key))}><Trash2/></Btn>
      {item.type==='enum' && <div className="schema-options"><Field label={t('可选值（用逗号分隔）','Choices (comma-separated)')}><input required value={item.choices.join(', ')} onChange={e=>modify(item.key,{choices:splitChoices(e.target.value)})}/></Field></div>}
    </div>)}
    <Btn small id="add-field" onPress={()=>onChange([...fields,{key:newId(),label:'',type:'text',required:true,choices:[]}])}><Plus/>{t('添加字段','Add field')}</Btn>
  </fieldset>;
}
export function CountrySelect({t,value,onChange,options}) {
  return <Field label={t('国家 / 地区','Country / region')}><select data-testid="page-country" value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">{t('默认（未指定国家）','Default (no country)')}</option>
    {options.map(({code,name})=><option key={code} value={code}>{name}</option>)}</select></Field>;
}
