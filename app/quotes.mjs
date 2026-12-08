import { fetchPublicMarketQuote, marketCnyStockCode, searchPublicMarket } from './market.mjs'
import { fetchPublicFundNav, searchPublicFunds } from './nav.mjs'
import { formatUnits, portfolioKinds, securityKey, validSecurity } from './portfolio.mjs'

export const securityKinds=portfolioKinds
export const securityMarkets={sh:'上海',sz:'深圳',bj:'北京',fund:'场外'}
export const securityId=security=>securityKey(security)+":"+security.kind

export function derivedSecurity(code,kind,market) {
  const value={code:String(code??'').normalize('NFKC').trim(),kind,market:['fund','qdii'].includes(kind)?'fund':market,currency:'CNY'}
  const listed=marketCnyStockCode(value.code)
  if(listed?.kind==='etf'&&(value.market!==listed.market||kind!=='etf'))return null
  return validSecurity(value)?value:null
}

export async function lookupSecurities(query, {onProgress}={}) {
  const offline=globalThis.navigator?.onLine===false
  const key=String(query??'').normalize('NFKC').trim()
  if(key.length<2)return {items:[],note:'请输入完整代码或至少两个字。'}
  const listed=/^(?:[A-Za-z]{2}\d{6}|\d{6}\.[A-Za-z]{2})$/.test(key)
  const providers=offline||listed?[searchPublicMarket]:[searchPublicMarket,searchPublicFunds]
  const items=new Map()
  let failed=0
  const list=()=>[...items.values()].sort((a,b)=>
    Number(b.security.code===key)-Number(a.security.code===key)||
    Number(a.unverified??false)-Number(b.unverified??false)||
    Number(a.security.market==='fund')-Number(b.security.market==='fund')).slice(0,24)
  await Promise.all(providers.map(async search=>{
    try {
      const options=offline?{fetcher:async()=>{throw Error('离线')}}:undefined
      for(const item of await search(key,options)){
        if(!validSecurity(item?.security)||typeof item.name!=='string'||!item.name.trim())continue
        const id=securityId(item.security), old=items.get(id)
        if(!old||old.unverified||!item.unverified&&!old.quote)items.set(id,item)
      }
    } catch {failed++}
    if(items.size)onProgress?.({items:list(),note:'继续查询其他目录…'})
  }))
  return {items:list(),note:offline?'离线，请按需要手工录入报价。':failed?'部分目录暂时不可用，可直接输入代码。':''}
}

export function loadSecurityQuote(security) {
  if(!validSecurity(security))return Promise.resolve(null)
  return security.market==='fund'?fetchPublicFundNav(security):fetchPublicMarketQuote(security)
}

const chinaDay=(date=new Date())=>new Date(date.getTime()+8*60*60*1000).toISOString().slice(0,10)
export function quoteIsOld(quote, security, now=new Date()) {
  if(!quote||!['price','nav'].includes(quote.kind))return false
  const age=(Date.parse(chinaDay(now))-Date.parse(quote.date))/86400000
  return age>(security.kind==='qdii'?8:5)
}

export function quoteDescription(quote) {
  if(!quote)return '待补价格，暂无有效行情'
  const type={price:quote.source.includes('行情快照')?'市场行情快照':'最近未复权收盘价',nav:'披露单位净值',manual:'手工估值',adjusted:'保留估算值'}[quote.kind]
  const amount=quote.price==null?'':' ¥'+formatUnits(quote.price)
  const timing=quote.at?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(quote.at))+' 北京时间':''
  return [type+amount,quote.date,timing,quote.source].filter(Boolean).join(' · ')
}
