/* OAS_QUERY_METADATA {"description":"切换本站热门城市并查询当天预报。目标城市今天夜间预报可给天气、温度和风力；页面实况区有自己的观测时刻。周边地区列表的18:00等更新时间只属于周边列表，不能当目标城市预报发布时间。当天预报区未显示独立发布时间时明确说明未标注，不能用访问时间、实况时刻或周边更新时间补造；可同时报告已标注的实况时间并区分。用户必须取得精确预报发布时间时本站不支持；不查询历史天气。","requested_outputs":["目标城市当日预报的实际可见数据、实况时间及各自时间归属，未标注预报发布时间时如实说明"],"sample_queries":["查看广州今天夜间的天气，告诉我气温、风力和天气现象；附页面实况时间，并如实说明页面是否标注了预报发布时间。","查看北京今天夜间的天气，告诉我气温、风力和天气现象；附页面实况时间，并如实说明页面是否标注了预报发布时间。"]} */
module.exports = async function query(ctx, input) {
  const page = ctx.page;
  const fail = (code, message, diagnostics = {}) => ({status:'error', error:{code,message}, diagnostics});
  try {
    const entry=await page.inspect(),city=input.city.trim();
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    let crumbs=await page.waitFor('.crumbs',{timeout_ms:8000});
    const lookup='city_picker';let selectedUrl=entry.url;
    {
      const candidate='a[href$=".shtml#search"]';
      await page.click('#txtZip');
      try { await page.waitFor(candidate,{timeout_ms:5000}); }
      catch(error) {
        if(!/(?:SITE_NODE_)?WAIT_CONDITION/.test(error.message))throw error;
        await page.press('#txtZip','Tab');
        await page.wait(400);
        await page.click('#txtZip');
        try { await page.waitFor(candidate,{timeout_ms:5000}); }
        catch(retryError) {
          if(!/(?:SITE_NODE_)?WAIT_CONDITION/.test(retryError.message))throw retryError;
          await page.goto(entry.url);
          await page.waitFor('.crumbs',{timeout_ms:8000});
          await page.click('#txtZip');
          await page.waitFor(candidate,{timeout_ms:5000});
        }
      }
      const selected=await page.resolveOption('city',candidate);
      if(selected.status!=='selected')return {status:selected.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{city,resolution:selected}};
      if(!selected.candidate.links?.some(link=>{try{const url=new URL(link.href);return url.hostname==='www.weather.com.cn'&&/^\/weather1d\/[^/]+\.shtml$/.test(url.pathname);}catch{return false;}}))return {status:'unsupported',diagnostics:{city,reason:'Selected candidate is not an observed day-forecast link.'}};
      const nativeCity=selected.candidate.text.trim();
      await page.submit(selected.candidate.selector);
      selectedUrl=await page.url();
      crumbs=await page.waitFor('.crumbs',{text:nativeCity,timeout_ms:11500});
    }
    const reference=ctx.reference_date;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(reference||''))return fail('REFERENCE_DATE_REQUIRED','缺少本次请求的参考日期。');
    const day=Number(reference.split('-')[2]);
    await page.waitFor({css:'#today li',text:day+'日'},{timeout_ms:9000});
    await page.waitFor('#today li',{text:'°C',timeout_ms:6000});
    const observedTime=await page.waitUntil(async()=>(await page.inspect()).text.match(/(\d{1,2}:\d{2})\s*实况/)?.[1],{timeout_ms:8000,interval_ms:400});
    return {status:'ready',diagnostics:{city,query_echo:crumbs.text,observation_time:observedTime,lookup_mode:lookup,selected_url:selectedUrl,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
