/* OAS_QUERY_METADATA {"description":"按出发候选、到达热门城市和日期查询南航国内单程航班，读取本页机场、当地起降时刻和可见票价列表。当前能力不提供已核验的舱位对应关系：不为价格附加头等、公务或经济舱名，不能忽略空白槽位把价格左移；若用户必须指定舱位报价则不支持。不下单。","requested_outputs":["航班的机场、当地起降时间与可见票价列表，不声明未核验的舱位价格对应"]} */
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
    const entry = await openPage("https://www.csair.com/cn/");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const date=input.departure_date;
    const origin=await page.searchOption('departure_city',input.departure_city.trim(),{input:'#fDepCity',candidates:'#ui-city-list .airport-city',timeout_ms:6500});
    if(origin.status!=='selected')return {status:origin.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:origin}};
    const codeOf=r=>r.html.match(/\bdata-code="([A-Z]{3})"/)?.[1];
    const fromCode=codeOf(origin.candidate),from=origin.candidate.text.split('(')[0].trim();
    await page.click(origin.candidate.selector);
    await page.click('#fArrCity');
    const picker='#ui-city-area-0-tab-content > div:first-of-type > div:first-of-type a.ui-city-link';
    await page.waitFor(picker,{timeout_ms:6500});
    const arrival=await page.resolveOption('arrival_city',picker);
    if(arrival.status!=='selected')return {status:arrival.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution:arrival}};
    if(!fromCode||!codeOf(arrival.candidate))return fail('DESTINATION_UNVERIFIED','未唯一识别到达城市和机场代码。');
    const toCode=codeOf(arrival.candidate),to=arrival.candidate.text.trim();
    await page.click(arrival.candidate.selector);
    await page.click('#fDepDate');
    const day='#months-box li[data-value="'+date+'"] a';
    await page.waitFor(day,{timeout_ms:6500});
    await page.click(day);
    const fareForm=await page.waitUntil(async()=>{const view=await page.inspect('#commonbox');return view.controls.some(c=>c.selector==='#fDepDate'&&c.value===date)&&view;},{timeout_ms:5000,interval_ms:400});
    const written=id=>fareForm.controls.find(c=>c.selector===id)?.value;
    if(written('#fDepCity')!==from||written('#fArrCity')!==to||written('#fDepDate')!==date)
      return fail('FORM_NOT_CONFIRMED','表单未保持本次城市和日期。');
    try { await page.submit({css:'a',text:'立即查询',exact:true}); }
    catch(error) {
      if(!/nssFailure2|networkProtocolError/.test(error.message))throw error;
      const failed=error.message.match(/about:neterror\?[^\s]+/)?.[0];
      const attempted=failed && new URL(failed).searchParams.get('u');
      if(!attempted)throw error;
      const u=new URL(attempted);
      if(u.protocol!=='https:' || u.hostname!=='b2c.csair.com' || u.searchParams.get('c1')!==fromCode ||
          u.searchParams.get('c2')!==toCode || u.searchParams.get('d1')!==date)throw error;
      await page.wait(800);
      await openPage(u.href);
    }
    const flightRows=await page.waitUntil(async()=>{const rows=await page.read('#zls-common li');const flights=rows.filter(row=>(row.text.match(/\b\d{1,2}:\d{2}\b/g)||[]).length>=2&&/[¥￥]/.test(row.text));return flights.length||false;},{timeout_ms:30000,interval_ms:500});
    const results=await page.inspect();
    const route=new URL(results.url).searchParams;
    const bound=id=>results.controls.find(c=>c.selector===id)?.value;
    if(route.get('c1')!==fromCode||route.get('c2')!==toCode||route.get('d1')!==date||
        bound('#single-formCity')!==from||bound('#single-toCity')!==to||bound('#single-formCalender')!==date)
      return fail('RESULT_ROUTE_MISMATCH','航班结果页未回显一致的机场和日期。',{url:results.url,from:bound('#single-formCity'),to:bound('#single-toCity'),date:bound('#single-formCalender')});
    return {status:'ready',diagnostics:{observed_flight_rows:flightRows,from:bound('#single-formCity'),to:bound('#single-toCity'),date:bound('#single-formCalender'),from_code:fromCode,to_code:toCode,result_url:results.url}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
