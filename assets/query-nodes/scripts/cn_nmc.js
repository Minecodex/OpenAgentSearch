/* OAS_QUERY_METADATA {"description":"按中文城市进入中央气象台当前预报页，读取页面实际可见的预报日期、天气、温度和风向风力。当天白天结束后通常只展示当晚最低温，后续完整日有最高/最低温；按可见数据查询时，已过且未显示的时段仅说明未提供，不要求补出。页面未显示预报发布时刻，不能将访问时间或版权年份当更新时间；用户未要求发布时间时不额外添加。用户明确要求的具体日期或时段若未提供仍不支持，不查询历史天气。","requested_outputs":["页面实际展示的逐日期和时段的天气、温度、风向风力及来源，未显示项如实注明"]} */
module.exports = async function query(ctx, input) {
  const page = ctx.page;
  const fail = (code, message, diagnostics = {}) => ({status:'error', error:{code,message}, diagnostics});
  try {
    const entry = await page.inspect();
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const city = input.city.trim();
    await page.waitUntil(async()=>/ac_input/.test((await page.inspect('#searchInput')).html),{timeout_ms:8000,interval_ms:400});
    const selected=await page.searchOption('city',city,{input:'#searchInput',candidates:'.ac_results li',timeout_ms:5500});
    if(selected.status!=='selected')return {status:selected.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{city,resolution:selected}};
    const nativeCity=selected.candidate.text.split(/\s+-\s+/)[0].trim();
    await page.submit(selected.candidate.selector);
    const identity=await page.waitFor('#breadcrumb',{text:nativeCity+'天气预报',timeout_ms:12000});
    await page.waitFor('#day7',{text:'℃',timeout_ms:10000});
    return {status:'ready',diagnostics:{city,selected:selected.candidate.text,query_echo:identity.text,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
