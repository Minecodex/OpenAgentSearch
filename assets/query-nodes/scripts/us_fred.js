/* OAS_QUERY_METADATA {"description":"输入关键词并进入FRED经济数据系列检索结果页；名称、频率、更新信息及链接由平台按问题读取。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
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
    const entry = await openPage("https://fred.stlouisfed.org/");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const q = input.search_term.trim();
    await page.fill('#homepage-search-container input',q);
    try { await page.submit('#homepage-search-container button'); }
    catch(error) {
      if(!/networkProtocolError|nssFailure2|connection.*reset/i.test(error.message)) throw error;
      const template=entry.controls.find(c=>c.href?.startsWith('https://fred.stlouisfed.org/searchresults') && new URL(c.href).searchParams.has('st'));
      if(!template)throw error;
      const search=new URL(template.href);
      search.searchParams.set('st',q);
      await page.wait(700);
      await openPage(search.href);
    }
    const result = await page.waitFor('#breadcrumbs',{text:q,timeout_ms:13000});
    const echo = result.text.trim().replace(/\s+/g,' ').replace(/\.$/,'').toLowerCase();
    if (!echo.endsWith(' for '+q.toLowerCase())) return fail('TERM_MISMATCH',result.text);
    const totals=await page.read('#breadcrumbs .total-results');
    if(totals.length===1&&totals[0].text.trim()==='0')return {status:'empty',diagnostics:{query:q,query_echo:result.text,result_url:await page.url()}};
    await page.waitFor('#search-results-list a[href*="/series/"]',{timeout_ms:9500});
    return {status:'ready',diagnostics:{query:q,query_echo:result.text,result_url:await page.url()}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
