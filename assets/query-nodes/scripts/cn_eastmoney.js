/* OAS_QUERY_METADATA {"description":"根据精确A股代码选择真实证券候选并进入行情页；平台读取价格、涨跌幅、交易指标和状态。","requested_outputs":["平台按问题读取的实际查询结果及来源"]} */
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
    const entry = await openPage("https://quote.eastmoney.com/center/");
    if (/access denied|403 forbidden|request rejected|地区暂不可用/i.test(entry.title+' '+entry.text.slice(0,350))) return fail('ACCESS_DENIED',entry.title+' '+entry.text.slice(0,220));
    const query=input.keyword.trim();
    await page.wait(1400);
    await page.type('#search_box',query);
    const selector='#suggest_wrapper .modules_stock tr[data-stockdata]';
    await page.waitFor(selector,{timeout_ms:7000});
    const choices=await page.read(selector);
    const exact=choices.filter(r=>r.rows[0]?.some(col=>col.trim()===query));
    const resolution=exact.length===1?{status:'selected',candidate:exact[0]}:await page.resolveOption('keyword',selector);
    if(resolution.status!=='selected')return {status:resolution.status==='ambiguous'?'ambiguous':'unsupported',diagnostics:{resolution}};
    const selected=resolution.candidate;
    const link=selected.links.find(a=>a.text==='行情');
    if(!link)return fail('NO_EXACT_SECURITY','当前候选不能唯一确定证券。');
    const [,symbol,name]=selected.rows[0];
    const target=new URL(link.href);
    if(target.hostname!=='quote.eastmoney.com')return fail('QUOTE_HOST_MISMATCH',target.hostname);
    await openPage(target.href);
    await page.waitFor('table',{text:'最新：',timeout_ms:12000});
    let snapshot,quote,identity;
    for(let i=0;i<10;i++){
      snapshot=await page.inspect();
      quote=snapshot.regions.find(r=>r.tag==='table' && /^最新[：:]\s*[\d,.]+/.test(r.text));
      if(!identity){
        const options=await page.read({css:'div:has(> span),h1',text:name+symbol});
        identity=options.filter(o=>o.text.length<260 && o.text.replace(/\s/g,'').startsWith(name+symbol))
          .sort((a,b)=>a.text.length-b.text.length)[0];
      }
      if(identity && quote && snapshot.title.includes(name))break;
      await page.wait(650);
    }
    if(!identity || !quote || !snapshot.title.includes(name) || !snapshot.url.includes(symbol))
      return fail('QUOTE_IDENTITY_UNVERIFIED','未核实报价页的证券名称、代码和最新价。',{symbol,name,title:snapshot.title,url:snapshot.url,quote:quote?.text,identity:identity?.text});
    return {status:'ready',diagnostics:{symbol,name,selected_url:link.href,result_url:snapshot.url}};
  } catch (error) {
    return fail('QUERY_FAILED',String(error.message).slice(0,1000));
  }
};
