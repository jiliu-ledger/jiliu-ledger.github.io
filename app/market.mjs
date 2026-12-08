import {parseUnits} from './portfolio.mjs'

const origin='https://quantsource.cc'
const history='stock_cn_a_history'
const catalogRequests=[
  ['sh','stock_cn_info_sh_name_code',{board:'main_board_a_shares'}],
  ['sh','stock_cn_info_sh_name_code',{board:'star_market'}],
  ['sz','stock_cn_info_sz_name_code',{share_class:'a_shares'}]
]
// A small issuer/exchange-verified name index contains identity facts only, never prices.
const etfNames=[
  ['159919','沪深300ETF嘉实','嘉实沪深300ETF'],
  ['159922','中证500ETF嘉实','嘉实中证500ETF'],
  ['510300','沪深300ETF华泰柏瑞','华泰柏瑞沪深300ETF'],
  ['510880','红利ETF华泰柏瑞','华泰柏瑞上证红利ETF'],
  ['513100','纳指ETF国泰','国泰纳斯达克100QDIIETF'],
  ['513500','标普500ETF博时','博时标普500ETF'],
  ['515450','红利低波50ETF南方','南方标普中国A股大盘红利低波50交易型开放式指数证券投资基金 红利50'],
  ['510500','中证500ETF南方','南方中证500交易型开放式指数证券投资基金']
]
const dayMillis=86_400_000
const catalogLifetime=12*60*60*1000
const timeoutMillis=20_000
const catalogs=new Map()

const cleanText=value=>String(value??'').normalize('NFKC').trim()
const symbolFor=security=>security.code+'.'+security.market.toUpperCase()
const validDay=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
  Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value

export function marketCnyStockCode(query) {
  const input=cleanText(query).toUpperCase()
  const suffix=/^(\d{6})(?:\.(SH|SZ|BJ))?$/.exec(input)
  const prefix=/^(SH|SZ|BJ)(\d{6})$/.exec(input)
  const code=suffix?.[1]??prefix?.[2]
  const selected=(suffix?.[2]??prefix?.[1])?.toLowerCase()
  if(!code)return null
  const etf=/^(?:51|56|58)\d{4}$/.test(code)?'sh':/^159\d{3}$/.test(code)?'sz':null
  const stock=/^(?:600|601|603|605|688|689)\d{3}$/.test(code)?'sh':
    /^(?:000|001|002|003|300|301)\d{3}$/.test(code)?'sz':
      /^(?:430\d{3}|(?:83|87|92)\d{4})$/.test(code)?'bj':null
  const market=etf??stock
  if(!market||selected&&selected!==market)return null
  return {market,code,kind:etf?'etf':'stock',currency:'CNY'}
}

export function supportsPublicMarketQuote(security) {
  if(!security||!['sh','sz','bj'].includes(security.market)||typeof security.code!=='string')return false
  const inferred=marketCnyStockCode(symbolFor(security))
  return !!inferred&&inferred.kind===security.kind&&security.currency==='CNY'
}

function chinaWindow(now) {
  const time=new Date(now??Date.now()).getTime()+8*60*60*1000
  if(!Number.isFinite(time))throw Error('无法确定行情查询日期。')
  // An upstream daily bar can still be forming before the closing session finishes.
  const minutes=(time%dayMillis)/60_000
  const lastClosedDay=minutes<15*60+15?time-dayMillis:time
  return {
    start_date:new Date(lastClosedDay-10*dayMillis).toISOString().slice(0,10),
    end_date:new Date(lastClosedDay).toISOString().slice(0,10)
  }
}

async function publicRows(endpoint, parameters, {fetcher=globalThis.fetch,signal}={}) {
  const target=new URL('/api/public/'+endpoint,origin)
  target.search=new URLSearchParams(parameters).toString()
  const controller=new AbortController()
  const cancel=()=>controller.abort()
  if(signal?.aborted)throw Error('行情查询已取消。')
  signal?.addEventListener('abort',cancel,{once:true})
  const timeout=setTimeout(cancel,timeoutMillis)
  let response
  try {
    response=await fetcher(target,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',
      redirect:'error',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}})
    if(response.ok)return await response.json()
  } catch {
    if(controller.signal.aborted)throw Error(signal?.aborted?'行情查询已取消。':'行情查询超时。')
    // Network exceptions can contain addresses. No request details are shown or recorded.
    throw Error('行情连接失败或返回格式无效。')
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort',cancel)
  }
  throw Error(response.status===429?'行情服务暂时限流。':'行情服务暂不可用。')
}

function confirmedRows(payload, endpoint, maxRows) {
  const meta=payload?.meta
  if(!Array.isArray(payload?.data)||meta?.interface!==endpoint||meta.api_version!=='2'||
    meta.sample_source!=null||payload.error!=null||payload.data.length>maxRows||
    meta.row_count!==payload.data.length||!['complete','empty'].includes(meta.data_status)||
    (meta.data_status==='empty')!==(payload.data.length===0)) {
    throw Error('公开数据格式已变动。')
  }
  return payload.data
}

function latestListedPrice(payload, security, {start_date,end_date}) {
  const rows=confirmedRows(payload,history,11)
  if(!rows.length)return null
  if(payload.meta.units?.close!=='CNY'||payload.meta.timezone!=='Asia/Shanghai')throw Error('交易日期或币种无法核对。')
  const symbol=symbolFor(security)
  const byDate=new Map()
  let latest=null
  for(const row of rows) {
    if(row?.symbol!==symbol||!validDay(row.trade_date)||row.trade_date<start_date||row.trade_date>end_date) {
      throw Error('行情代码或日期与查询不一致。')
    }
    if(typeof row.close!=='number'||!Number.isFinite(row.close)||row.close<=0)continue
    const price=parseUnits(row.close,{positive:true})
    if(byDate.has(row.trade_date)&&byDate.get(row.trade_date)!==price)throw Error('行情日期有冲突的价格。')
    byDate.set(row.trade_date,price)
    if(!latest||row.trade_date>latest.quote.date) {
      const name=typeof row.name==='string'&&row.name.trim()?row.name.trim().slice(0,120):symbol
      const source=row.source==='quantsource_eastmoney.com'?'QuantSource（东方财富）':'QuantSource'
      latest={security,name,quote:{kind:'price',price,date:row.trade_date,at:null,source}}
    }
  }
  return latest
}

async function alternateMarketQuote(instrument,options){
  const target=new URL('https://api.ashareapi.com/v1/quote')
  target.searchParams.set('code',instrument.market+instrument.code)
  const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(7500)]):AbortSignal.timeout(7500)
  const response=await (options.backup??globalThis.fetch)(target,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',
    cache:'no-store',redirect:'error',headers:{Accept:'application/json'},signal})
  if(!response.ok)return null
  const result=await response.json()
  const row=result.data?.[0]
  const now=new Date(options.now??Date.now()), asia=new Date(now.valueOf()+28800000)
  if(result.ok!==true||result.endpoint!=='quote'||result.stale||result.degraded||!Array.isArray(result.data)||
    !validDay(row?.date)||row.date>asia.toISOString().slice(0,10)||now-Date.parse(row.date+'T00:00:00+08:00')>12*dayMillis)return null
  const price=parseUnits(row.last,{positive:true})
  return {security:instrument,name:instrument.code,quote:{kind:'price',price,date:row.date,at:null,source:'A股数据 API · 行情快照'}}
}

export async function fetchPublicMarketQuote(security, options={}) {
  if(!supportsPublicMarketQuote(security))return null
  const instrument=marketCnyStockCode(symbolFor(security))
  const dates=chinaWindow(options.now)
  const firstAlternate=!options.fetcher&&instrument.kind==='etf'
  if(firstAlternate){
    try{const value=await alternateMarketQuote(instrument,options);if(value)return value}catch{}
  }
  let failure
  try{
    const result=await publicRows(history,{symbol:symbolFor(instrument),frequency:'1d',...dates,adjustment:'none',timeout:'8'},options)
    const price=latestListedPrice(result,instrument,dates)
    if(price)return price
  }catch(error){failure=error}
  if(firstAlternate||options.fetcher&&!options.backup||options.signal?.aborted){if(failure)throw failure;return null}
  try{const fallback=await alternateMarketQuote(instrument,options);if(fallback)return fallback}catch{}
  if(failure)throw failure
  return null
}

function toCatalog(payload, endpoint, market) {
  return confirmedRows(payload,endpoint,6_000).flatMap(item=>{
    const code=market==='sz'?item?.a_share_code:item?.symbol
    const label=market==='sz'?item?.a_share_abbreviation:item?.name
    if(typeof code!=='string'||typeof label!=='string')return []
    const security=marketCnyStockCode(code)
    if(!security||security.market!==market||security.kind!=='stock')return []
    const name=label.trim().slice(0,120)
    if(!name)return []
    const company=typeof item.company_name==='string'?item.company_name.trim().slice(0,160):''
    return [{security,name,company}]
  })
}

async function fetchCatalog([market,endpoint,params], options) {
  const key=endpoint+'?'+new URLSearchParams(params).toString()
  const saved=options.fetcher?null:catalogs.get(key)
  if(saved&&Date.now()-saved.cachedAt<catalogLifetime)return saved.rows
  const rows=toCatalog(await publicRows(endpoint,params,options),endpoint,market)
  if(!options.fetcher&&rows.length)catalogs.set(key,{cachedAt:Date.now(),rows})
  return rows
}

export async function searchPublicMarket(query, options={}) {
  const text=cleanText(query)
  if(!text||text.length>48)return []
  const security=marketCnyStockCode(text)
  const keyword=text.replace(/\s+/g,'').toLocaleLowerCase('zh-CN')
  const etfs=etfNames.filter(([code,name,alias])=>security?security.code===code:
    (name+' '+alias).toLocaleLowerCase('zh-CN').includes(keyword))
  if(etfs.length)return etfs.map(([code,name])=>({security:marketCnyStockCode(code),name}))
  if(security) {
    try{
      const result=await fetchPublicMarketQuote(security,options)
      if(result)return [{security:result.security,name:result.name,quote:result.quote}]
    }catch(error){if(options.signal?.aborted)throw error}
    return [{security,name:'证券 '+security.code,unverified:true}]
  }
  if(/^[A-Za-z.0-9]+$/.test(text)&&!/[A-Za-z]{2}/.test(text))return []
  const jobs=await Promise.allSettled(catalogRequests.map(request=>fetchCatalog(request,options)))
  const companies=new Map()
  for(const job of jobs) {
    if(job.status!=='fulfilled')continue
    for(const item of job.value)companies.set(symbolFor(item.security),item)
  }
  if(jobs.every(job=>job.status==='rejected'))throw Error('股票名称目录暂不可用，可用证券代码查询。')
  const matched=Array.from(companies.values()).filter(item=>
    (item.name+' '+item.company).replace(/\s+/g,'').toLocaleLowerCase('zh-CN').includes(keyword))
  if(!matched.length&&jobs.some(job=>job.status==='rejected')) {
    throw Error('部分股票名称目录暂不可用，可用证券代码查询。')
  }
  matched.sort((a,b)=>Number(b.name===text)-Number(a.name===text)||
    Number(b.name.startsWith(text))-Number(a.name.startsWith(text))||a.security.code.localeCompare(b.security.code))
  return matched.slice(0,16).map(({security,name})=>({security,name}))
}

export async function fetchDividendNotices(security,options={}){
  if(!supportsPublicMarketQuote(security)||security.kind!=='stock')return []
  const key='stock_cn_history_dividend_detail'
  const payload=await publicRows(key,{symbol:symbolFor(security),indicator_id:'dividend'},options)
  const rows=confirmedRows(payload,key,2000)
  return rows.filter(r=>r?.progress==='实施'&&validDay(r.announcement_date)&&validDay(r.ex_rights_ex_dividend_date))
    .sort((a,b)=>b.announcement_date.localeCompare(a.announcement_date)).slice(0,10)
    .map(r=>({notice:r.announcement_date,ex:r.ex_rights_ex_dividend_date,register:validDay(r.equity_registration_date)?r.equity_registration_date:null}))
}
