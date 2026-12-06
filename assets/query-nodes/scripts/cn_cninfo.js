/* OAS_QUERY_METADATA {"description":"按关键词执行巨潮资讯标题+全文检索，平台读取当前结果页的公告名称、代码、日期和详情链接；不提供精确公司或日期筛选。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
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
    const entry = await openPage("https://www.cninfo.com.cn/new/fulltextSearch");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const keyword = input.keyword.trim(), field = '#fulltext-search input[role=textbox]';
    const mode="#fulltext-search input[placeholder='请选择']";
    await page.waitFor(mode,{timeout_ms:6500});
    await page.wait(650);
    await page.click(mode);
    const option={css:'li',text:'标题+全文',exact:true};
    try { await page.waitFor(option,{timeout_ms:2500}); }
    catch(error){
      if(!/WAIT_CONDITION/.test(error.message))throw error;
      await page.click(mode);await page.waitFor(option,{timeout_ms:2500});
    }
    await page.click(option);
    await page.fill(field,keyword);
    await page.press(field,'Escape');
    await page.press(field,'Enter');
    const echo = '包含"'+keyword+'"关键词的搜索结果';
    await page.waitFor('#fulltext-search',{text:echo,timeout_ms:10000});
    await page.waitFor('table a[href*="/disclosure/detail"]',{timeout_ms:9000});
    const current = await page.inspect('#fulltext-search');
    if(new URL(current.url).searchParams.get('keyWord')!==keyword || !current.text.includes(echo))
      return fail('SEARCH_TERM_UNVERIFIED',current.url);
    return {status:'ready',diagnostics:{keyword,search_mode:'标题+全文',query_echo:current.text.split('\n').find(l=>l.includes(echo)),result_url:current.url}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
