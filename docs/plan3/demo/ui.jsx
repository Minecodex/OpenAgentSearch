import React from 'react';
import { Button } from '@heroui/react';
import { Check, Circle, Dot } from 'lucide-react';

export function Btn({ children, onPress, primary, small, disabled, iconOnly, label, id, className = '', type = 'button' }) {
  return <Button type={type} variant={primary ? 'primary' : 'outline'} size={small ? 'sm' : 'md'}
    isDisabled={disabled} isIconOnly={iconOnly} onPress={onPress} aria-label={label} data-testid={id}
    className={'action ' + (primary ? 'primary ' : '') + className}>{children}</Button>;
}

const messages = {
  country: ['请选择有效的国家或地区。','Choose a valid country or region.'],
  noFields:['请为这个网页至少添加一个查询字段。','Add at least one query field for this webpage.'],
  analysisSource:['请提供页面 HTML 以完成离线分析。','Provide page HTML for offline analysis.'],
  fields: ['请为每个查询字段填写唯一名称和有效类型。','Give each query field a unique name and a valid type.'],
  choices: ['枚举字段需要至少一个可选值，各值不能重复。','Choice fields need at least one value and distinct choices.'],
  name: ['请填写名称。', 'Enter a name.'], username: ['使用密码时需要填写用户名或手机号。', 'Enter a username or phone number for password sign-in.'],
  duplicateName: ['这个名称已在当前项目中使用。', 'This name is already in use in this project.'],
  url: ['请输入有效的网址。需要登录的网页使用 HTTPS，网址中应省略账号密码。', 'Enter a valid URL. Protected pages require HTTPS and a URL without credentials.'],
  duplicateUrl: ['这个入口已在当前分类中。', 'This entry URL is already in this category.'],
  changed: ['绑定已更改，请返回分类查看当前配置。', 'The binding changed. Return to the category for the current configuration.'],
  expired: ['登录已过期，请返回分类重新登录。', 'Sign-in expired. Return to the category and sign in again.'],
  storage: ['本地保存失败，请重试。', 'Could not save locally. Try again.'],
  secret: ['无法读取演示密码，请在网站账号中重新设置。', 'Could not read the demo password. Set it again under Website accounts.'],
};
export function message(error, t) {
  return t(...(messages[error?.message] || messages.storage));
}
export function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Pill({ children, tone = 'neutral' }) {
  return <span className={'pill ' + tone}><i aria-hidden="true"/>{children}</span>;
}
export function Steps({ items, at }) {
  return <ol className="steps">{items.map((label, index) => <li key={index} data-state={index < at ? 'done' : index === at ? 'current' : 'future'}
    aria-current={index === at ? 'step' : undefined}>{index < at ? <Check/> : index === at ? <Dot/> : <Circle/>}<span>{label}</span></li>)}</ol>;
}

// Each offline matrix encodes only a sample label ("OAS DEMO 01" or "OAS DEMO 02").
const matrices = [
  '1fd97f 104941 17555d 17525d 175c5d 104041 1fd57f c00 1e549d 1b95a1 8454d 121992 57602 10a9 1fc0f1 1047f2 174a63 1754aa 175ebc 105f74 1fd32a',
  '1fdf7f 105b41 174e5d 174b5d 17515d 105441 1fd57f 1e00 1cdff3 7a045 1370fb 11b900 1b7cd9 12e0 1fc79c 105ad6 174bd5 174c38 175867 10593d 1fdc47',
];
export function SampleCode({ version, label }) {
  const path = matrices[version % matrices.length].split(' ').flatMap((row, y) =>
    parseInt(row, 16).toString(2).padStart(21, '0').split('').map((bit, x) => bit === '1' ? 'M' + x + ',' + y + 'h1v1h-1z' : '')).join('');
  return <svg viewBox="-4 -4 29 29" className="qr" role="img" aria-label={label} shapeRendering="crispEdges">
    <rect x="-4" y="-4" width="29" height="29" fill="white"/><path d={path} fill="#152234"/>
  </svg>;
}
