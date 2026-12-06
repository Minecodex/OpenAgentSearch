/* OAS_QUERY_METADATA {"description":"切换本站热门城市并查询当天预报。目标城市今天夜间预报可给天气、温度和风力；页面实况区有自己的观测时刻。周边地区列表的18:00等更新时间只属于周边列表，不能当目标城市预报发布时间。当天预报区未显示独立发布时间时明确说明未标注，不能用访问时间、实况时刻或周边更新时间补造；可同时报告已标注的实况时间并区分。用户必须取得精确预报发布时间时本站不支持；不查询历史天气。","requested_outputs":["目标城市当日预报的实际可见数据、实况时间及各自时间归属，未标注预报发布时间时如实说明"],"sample_queries":["查看广州今天夜间的天气，告诉我气温、风力和天气现象；附页面实况时间，并如实说明页面是否标注了预报发布时间。","查看北京今天夜间的天气，告诉我气温、风力和天气现象；附页面实况时间，并如实说明页面是否标注了预报发布时间。"]} */
module.exports = async function query(ctx, input) {
  const page = ctx.page;
  const fail = (code, message, diagnostics = {}) => ({status:'error', error:{code,message}, diagnostics});
  try {
    const entry=await page.inspect(),city=input.city.trim();
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    let crumbs=await page.waitFor('.crumbs',{timeout_ms:8000});
    const currentCity=()=>crumbs.text.split('>').map(s=>s.trim()).includes(city);
    const lookup='city_picker';let selectedUrl=entry.url;
    {
      const candidate={css:'a[href*="/weather1d/"][href*="#search"]',text:city,exact:true};
      await page.wait(1200);
      await page.click('#txtZip');
      try{await page.waitFor(candidate,{timeout_ms:5000});}
      catch(error){
        if(!/(?:SITE_NODE_)?WAIT_CONDITION/.test(error.message))throw error;
        await page.press('#txtZip','Tab');await page.wait(400);await page.click('#txtZip');
        await page.waitFor(candidate,{timeout_ms:5000});
      }
      const links=(await page.inspect(candidate)).controls.filter(c=>c.tag==='a'&&c.label===city&&/\/weather1d\/\d+\.shtml#search/.test(c.href||''));
      if(links.length!==1)return fail('CITY_NOT_IN_PICKER','未找到唯一当日预报城市链接。');
      selectedUrl=links[0].href;await page.submit(links[0].selector);
      crumbs=await page.waitFor('.crumbs',{text:city,timeout_ms:11500});
    }
    const day=Number(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Shanghai',day:'numeric'}).format(new Date()));
    await page.waitFor({css:'#today li',text:day+'日'},{timeout_ms:9000});
    await page.waitFor('#today li',{text:'°C',timeout_ms:6000});
    if(!currentCity())return fail('QUERY_NOT_READY','目标城市与当天预报未就绪。');
    let observedTime='';
    for(let attempt=0;attempt<12;attempt++){
      observedTime=(await page.inspect()).text.match(/(\d{1,2}:\d{2})\s*实况/)?.[1]||'';
      if(observedTime)break;
      await page.wait(500);
    }
    if(!observedTime)return fail('OBSERVATION_NOT_READY','预报已出现，但本次实况及其观测时刻尚未就绪。',{city});
    return {status:'ready',diagnostics:{city,query_echo:crumbs.text,observation_time:observedTime,lookup_mode:lookup,selected_url:selectedUrl,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
