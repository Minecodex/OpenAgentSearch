export const portalScope={operation:'Regional forecast query',entities:'Country, region and city',time_range:'2026-12-08 through 2026-12-10',coverage:'Current selected city result',limitations:['No historical observations','No booking or account changes'],result_identity:['country','region','city','date']};
export const portalCases=[
 {id:'cn',query:'查询中国广东广州市2026-12-08的天气。',expected:'ready',covers:['variation','selection','dependency']},
 {id:'us',query:'What is the forecast for Boston, Massachusetts, United States on 2026-12-08?',expected:'ready',covers:['paraphrase','selection','dependency']},
 {id:'history',query:'Show unsupported history for Guangzhou in 1900.',expected:'unsupported',covers:['unsupported','date_boundary']},
 {id:'empty',query:'查询中国广东深圳在2026-12-08的天气，若没有结果请如实说明。',expected:'empty',covers:['empty']},
 {id:'ambiguous',query:'查询中国广东广州2026-12-09的天气。',expected:'ambiguous',covers:['ambiguity']},
];
export const portalSource=String.raw`module.exports=async(ctx,input)=>{
 const p=ctx.page;
 await p.fill('input[type=date]',input.date);
 await p.select('select[name=country]',input.country);
 await p.click('[role=combobox][aria-controls=regions]');
 await p.waitFor('#regions [role=option]',{timeout_ms:5000});
 const region=await p.resolveOption('region','#regions [role=option]');
 if(region.status!=='selected')return {status:region.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:region}};
 await p.click(region.candidate.selector);
 const city=await p.searchOption('city',input.city,{input:'input[aria-controls=cities]',candidates:'#cities [role=option]',timeout_ms:2500});
 if(city.status!=='selected')return {status:city.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:city}};
 await p.click(city.candidate.selector);
 const date=(await p.inspect('input[type=date]')).controls[0]?.value;
 if(date!==input.date)return {status:'unsupported',diagnostics:{date_rejected:input.date}};
 await p.submit('button[type=submit]');
 const result=await p.waitForState({ready:'#results[data-state=ready]',empty:'#results[data-state=empty]'},{timeout_ms:10000});
 return {status:result.state,diagnostics:{selected_city:city.candidate.text,selected_region:region.candidate.text,reference_date:ctx.reference_date}};
};`;
