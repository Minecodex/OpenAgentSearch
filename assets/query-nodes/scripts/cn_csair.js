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
    const from=input.departure_city.trim(),to=input.arrival_city.trim(),date=input.departure_date;
    await page.wait(1100);
    await page.fill('#fDepCity',from);
    await page.waitFor({css:'#ui-city-list .airport-city',text:from},{timeout_ms:6500});
    const candidates=await page.read('#ui-city-list .airport-city');
    const origins=candidates.filter(r=>r.text.split('(')[0].trim()===from);
    if(origins.length!==1)return fail('ORIGIN_UNVERIFIED','未唯一识别出发城市。');
    const codeOf=r=>r.html.match(/\bdata-code="([A-Z]{3})"/)?.[1];
    const fromCode=codeOf(origins[0]);
    await page.click(origins[0].selector);
    await page.wait(550);
    await page.click('#fArrCity');
    const picker='#ui-city-area-0-tab-content > div:first-of-type > div:first-of-type a.ui-city-link';
    const target={css:picker,text:to,exact:true};
    await page.waitFor(target,{timeout_ms:6500});
    const arrivals=await page.read(target);
    if(arrivals.length!==1||!fromCode||!codeOf(arrivals[0]))return fail('DESTINATION_UNVERIFIED','未唯一识别到达城市和机场代码。');
    const toCode=codeOf(arrivals[0]);
    await page.click(arrivals[0].selector);
    await page.click('#fDepDate');
    const day='#months-box li[data-value="'+date+'"] a';
    await page.waitFor(day,{timeout_ms:6500});
    await page.click(day);
    await page.wait(700);
    const fareForm=await page.inspect('#commonbox');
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
    await page.waitFor({css:'#zls-common li',text:'¥'},{timeout_ms:18000});
    const flightList={css:'#zls-common li',text:'国际机场'};
    await page.waitFor(flightList,{timeout_ms:11500});
    const results=await page.inspect();
    const route=new URL(results.url).searchParams;
    const bound=id=>results.controls.find(c=>c.selector===id)?.value;
    if(route.get('c1')!==fromCode||route.get('c2')!==toCode||route.get('d1')!==date||
        bound('#single-formCity')!==from||bound('#single-toCity')!==to||bound('#single-formCalender')!==date)
      return fail('RESULT_ROUTE_MISMATCH','航班结果页未回显一致的机场和日期。',{url:results.url,from:bound('#single-formCity'),to:bound('#single-toCity'),date:bound('#single-formCalender')});
    return {status:'ready',diagnostics:{from:bound('#single-formCity'),to:bound('#single-toCity'),date:bound('#single-formCalender'),from_code:fromCode,to_code:toCode,result_url:results.url}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
