/* OAS_QUERY_METADATA {"description":"按精确出发站、到达站和日期执行12306查询；平台按问题读取本次列车表和可见席别、时刻与票价。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
module.exports = async function query(ctx, input) {
  const page = ctx.page;
  async function openPage(url) {
    for(let attempt=0;attempt<3;attempt++){
      try { return await page.goto(url); }
      catch(error) {
        if(attempt===2 || !/nssFailure2|networkProtocolError|connection.*reset/i.test(error.message)) throw error;
        await page.wait((attempt+1)*800);
      }
    }
  }
  const fail = (code, message, diagnostics = {}) => ({status:'error', error:{code,message}, diagnostics});
  try {
    const entry = await openPage("https://kyfw.12306.cn/otn/leftTicket/init");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    async function pickStation(key,field,name) {
      const selected=await page.searchOption(key,name,{input:field,candidates:'#panel_cities [id^=citem_]',timeout_ms:4500});
      if(selected.status==='selected')await page.click(selected.candidate.selector);
      return selected;
    }
    const origin=await pickStation('from_station','#fromStationText',input.from_station.trim());
    if(origin.status!=='selected')return {status:origin.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:origin}};
    const destination=await pickStation('to_station','#toStationText',input.to_station.trim());
    if(destination.status!=='selected')return {status:destination.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:destination}};
    const from=origin.candidate.text.split('\n')[0].trim(),to=destination.candidate.text.split('\n')[0].trim(),date=input.train_date;
    await page.fill('#train_date',date);
    await page.press('#train_date','Tab');
    const fields = await page.inspect('#train_date');
    if(fields.controls[0]?.value!==date) return fail('DATE_REJECTED','出发日期未生效');
    await page.submit('#query_ticket');
    const [,month,day] = date.split('-');
    const summary = await page.waitFor('#sear-result',{text:'共计',timeout_ms:16000});
    if(!summary.text.includes(from+' --> '+to) || !summary.text.includes(Number(month)+'月'+Number(day)+'日'))
      return fail('ROUTE_DATE_MISMATCH',summary.text);
    if(/共计\s*0\s*趟/.test(summary.text))return {status:'empty',diagnostics:{from_station:from,to_station:to,train_date:date,query_echo:summary.text}};
    await page.waitFor('#queryLeftTable > tr[id^=ticket_]',{timeout_ms:10000});
    // The site's initial result also includes other stations in both cities.
    // Apply its real station filters before declaring this exact query ready.
    const isChecked=async selector=>(await page.inspect(selector+':checked')).controls.length===1;
    for(const [prefix,name] of [['#cc_from_station_',from],['#cc_to_station_',to]]){
      const options=(await page.inspect()).controls.filter(c=>c.type==='checkbox'&&c.selector.startsWith(prefix));
      const exact=options.filter(c=>c.value===name);
      if(exact.length!==1)return fail('EXACT_STATION_FILTER_MISSING','结果页不能唯一筛选本次精确车站。',{name});
      for(const control of options){
        const checked=await isChecked(control.selector),wanted=control.value===name;
        if(checked!==wanted)await page.click(control.selector);
      }
      if(!await isChecked(exact[0].selector))return fail('STATION_FILTER_NOT_APPLIED','精确车站筛选未生效。',{name});
    }
    await page.wait(450);
    const visible=await page.read('#queryLeftTable > tr[id^=ticket_]');
    if(!visible.length||!visible.every(row=>{const lines=row.text.split(/\n/).map(value=>value.trim());return lines.includes(from)&&lines.includes(to);}))
      return fail('RESULT_STATION_MISMATCH','结果仍包含其他车站，未进入精确车站结果。',{visible_rows:visible.length});
    return {status:'ready',diagnostics:{from_station:from,to_station:to,train_date:date,query_echo:summary.text,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
