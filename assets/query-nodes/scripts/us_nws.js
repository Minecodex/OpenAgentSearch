/* OAS_QUERY_METADATA {"description":"按城市与州进入NWS本地预报页；平台读取相关预报、当前条件与来源时间，不提供历史观测查询。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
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
    const entry = await openPage("https://www.weather.gov/");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const location = input.location.trim();
    const form = await page.inspect('#getForecast');
    const action = form.html.match(/\baction=["']([^"']+)["']/i)?.[1];
    const name = form.html.match(/<input\b[^>]*\bid=["']inputstring["'][^>]*\bname=["']([^"']+)["']/i)?.[1];
    if(!action || !name || !/method=["']get["']/i.test(form.html)) return fail('SEARCH_FORM_CHANGED','Native GET form unavailable.');
    const native = new URL(action,form.url);
    if(native.hostname!=='forecast.weather.gov')return fail('FORM_DESTINATION_CHANGED',native.hostname);
    const written = await page.fill('#inputstring',location);
    if(!written.value_matches) return fail('LOCATION_NOT_WRITTEN','Location field rejected the request.');
    native.searchParams.set(name,location);
    await openPage(native.href);
    const heading = await page.waitFor('#seven-day-forecast h2',{timeout_ms:12000});
    const normalize = s=>s.toLowerCase().replace(/[,.\s]+/g,' ').trim();
    const place = heading.text.replace(/Similar City Names\s*$/i,'').trim();
    if(!normalize(place).endsWith(normalize(location))) return fail('FORECAST_LOCATION_UNVERIFIED',heading.text);
    await page.waitFor('#seven-day-forecast-list',{text:'°',timeout_ms:8500});
    return {status:'ready',diagnostics:{location:place,submitted_get:native.href,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
