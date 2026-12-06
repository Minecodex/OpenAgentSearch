/* OAS_QUERY_METADATA {"description":"执行SEC EDGAR全文关键词查询，按当前结果页读取主体、类型、日期与文件链接，不是精确公司筛选。表格当前可见的100行等只是本页记录数，不能当全站总命中数；只有读到明确的搜索总数回显才能报告总命中数，否则只说明本次前N条及未翻页。保留页面实际默认日期范围。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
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
    const entry = await openPage("https://www.sec.gov/edgar/search/");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const query = input.query.trim();
    await page.click('#show-full-search-form');
    await page.fill('#keywords',query);
    await page.submit('#search');
    await page.waitFor('#hits table tbody tr a[href*="/Archives/edgar/data/"]',{timeout_ms:18000});
    const resultUrl=await page.url(),term=new URLSearchParams(new URL(resultUrl).hash.replace(/^#\/?/,'')).get('q');
    if(term!==query)return fail('QUERY_MISMATCH','全文关键词与本次输入不一致。');
    return {status:'ready',diagnostics:{query:term,search_mode:'document full text',result_url:resultUrl}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
