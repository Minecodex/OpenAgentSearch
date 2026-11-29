export const fieldTypes = {
  text: ['文本', 'Text'], date: ['日期', 'Date'], number: ['数值', 'Number'], enum: ['枚举', 'Choice'],
};
const field = (key, label, type = 'text', required = true, choices = []) => ({key,label,type,required,choices});
export const schemas = {
  tickets: [
    field('origin',['出发站','Origin station']), field('destination',['到达站','Destination station']),
    field('date',['乘车日','Travel date'],'date'), field('seat',['席别','Seat class'],'enum',false,['二等座','一等座','商务座']),
  ],
  cityTickets: [
    field('originCity',['出发城市','Departing city']),field('destinationCity',['到达城市','Arrival city']),
    field('date',['乘车日','Travel date'],'date'),
  ],
  trainTickets: [field('train',['车次号','Train number']),field('date',['乘车日','Travel date'],'date')],
  weather: [
    field('city',['地点','Place']), field('date',['预报日','Forecast date'],'date'),
    field('metric',['天气指标','Weather metric'],'enum',false,['最高气温','降水概率']),
  ],
  stations: [field('station',['站名或代码','Station name or code']), field('city',['城市','City'],'text',false)],
  standards: [field('keyword',['关键词','Keyword']),field('code',['标准编号','Standard number'],'text',false)],
};
export const displayField = (field, t) => Array.isArray(field.label) ? t(...field.label) : field.label;
export const labelNames = label => (Array.isArray(label) ? label : [label]).filter(Boolean);
export const normal = value => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const split = text => String(text || '').split(/[,，、;\n；]/).map(x => x.trim()).filter(Boolean);
export const splitChoices = split;

export function upgradeFields(value, categoryId) {
  if (Array.isArray(value) && value.every(item => item && typeof item === 'object')) return value;
  const [primary, translated] = Array.isArray(value) ? value : [value];
  const labels = split(primary), en = split(translated);
  const seeds = schemas[categoryId] || [];
  const oldDefaults = { tickets:'出发站、到达站、乘车日', weather:'地点、日期', standards:'标准编号、关键词' };
  if (oldDefaults[categoryId] === primary) return structuredClone(seeds);
  return labels.map((label,index) => {
    const existing = seeds.find(item => labelNames(item.label).some(s => normal(s) === normal(label)));
    if (existing) return structuredClone(existing);
    return field('legacy-' + index,en[index] ? [label,en[index]] : label, /日期|date|乘车日/i.test(label) ? 'date' : 'text');
  });
}
export function checkedFields(fields) {
  const keys = new Set(), names = new Set();
  for (const item of fields) {
    const variants = [...new Set(labelNames(item.label).map(normal))];
    if (!item.key || keys.has(item.key) || !variants.length || variants.some(n => !n || names.has(n)) ||
        !Object.hasOwn(fieldTypes,item.type) || typeof item.required !== 'boolean') throw Error('fields');
    if (item.type === 'enum' && (!Array.isArray(item.choices) || !item.choices.length ||
        item.choices.some(v => !normal(v)) || new Set(item.choices.map(normal)).size !== item.choices.length)) throw Error('choices');
    keys.add(item.key); variants.forEach(n => names.add(n));
  }
  return fields;
}

export function definitionKey(category,page) {
  return JSON.stringify([category.id,page.name,page.fields,page.country || '',page.id,page.url,page.protected,page.account,page.resultFields]);
}
