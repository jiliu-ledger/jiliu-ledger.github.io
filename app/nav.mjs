import {marketCnyStockCode} from './market.mjs'
import {parseUnits, validSecurity} from './portfolio.mjs'

export const NAV_ORIGIN = 'https://quantsource.cc'
export const NAV_SOURCE = 'QuantSource · 披露单位净值（转引）'
const NAV_PATH = '/api/public/fund_open_fund_info'
const FUND_PATH = '/api/public/fund_rating_all'
const NAV_INTERFACE = 'fund_open_fund_info'
const FUND_INTERFACE = 'fund_rating_all'
const CHINA_OFFSET = 8 * 60 * 60 * 1000
const CATALOG_MAX_AGE = 6 * 60 * 60 * 1000
const catalogueCache = new WeakMap()

const isDay = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date
const normalize = text => String(text ?? '').normalize('NFKC').replace(/\s+/g, '').toUpperCase()
const publicCode = code => typeof code === 'string' && /^\d{6}$/.test(code)

async function loadPublicRows(path, expectedInterface, options, query = {}) {
  const {fetcher = globalThis.fetch, signal} = options
  if (typeof fetcher !== 'function') throw new Error('当前设备无法读取联网净值。')
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal.reason)
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, {once: true})
  const timeout = setTimeout(() => controller.abort(new Error('基金数据响应超时。')), 28000)
  const url = new URL(path, NAV_ORIGIN)
  url.search = new URLSearchParams(query).toString()
  try {
    const response = await fetcher(url.href, {
      method: 'GET', mode: 'cors', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal,
      headers: {Accept: 'application/json'}
    })
    if (!response.ok || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      throw new Error('基金数据源暂不可用。')
    }
    const {data, meta} = await response.json()
    if (!Array.isArray(data) || data.length > 50000 || meta?.interface !== expectedInterface ||
        meta.visibility !== 'public' || (meta.data_status !== 'complete' && data.length)) {
      throw new Error('基金数据格式或完整性异常。')
    }
    return data
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', onAbort)
  }
}

function readUnitNav(rows, today) {
  const byDate = new Map()
  for (const row of rows) {
    const date = row?.net_worth_date
    const value = row?.net_asset_value
    if (!isDay(date) || date > today || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue
    let price
    try { price = parseUnits(value, {positive: true}) } catch { continue }
    if (byDate.has(date) && byDate.get(date) !== price) byDate.set(date, null)
    else byDate.set(date, price)
  }
  let latest = null
  for (const [date, price] of byDate) {
    if (price !== null && (latest === null || date > latest.date)) latest = {date, price}
  }
  return latest
}

export async function fetchPublicFundNav(security, options = {}) {
  if (!validSecurity(security) || security.market !== 'fund') throw new Error('仅支持已确认的人民币场外基金代码。')
  const {code, kind} = security
  const instant = new Date(options.now ?? Date.now()).valueOf()
  if (!Number.isFinite(instant)) throw new Error('当前日期不可用。')
  const today = new Date(instant + CHINA_OFFSET).toISOString().slice(0, 10)
  const rows = await loadPublicRows(NAV_PATH, NAV_INTERFACE, options, {
    symbol: code, indicator_id: 'unit_nav', lookback_period: '1mo'
  })
  const result = readUnitNav(rows, today)
  return result && {security: {market: 'fund', code, kind, currency: 'CNY'},
    quote: {kind: 'nav', at: null, source: NAV_SOURCE, ...result}}
}

function catalogueEntry(row) {
  const code = row?.symbol
  const name = typeof row?.name === 'string' ? row.name.trim() : ''
  const type = typeof row?.type === 'string' ? row.type.trim() : ''
  if (!publicCode(code) || !name || name.length > 120 || !type) return null
  const nameKey = normalize(name)
  if (/美元|港元|港币|外币|欧元|日元|澳元|英镑|新币|\b(?:USD|HKD|EUR|JPY|AUD|GBP|SGD)\b/i.test(name)) return null
  if (/货币型|REIT/i.test(type) || /货币ETF|REIT|封闭式基金/i.test(nameKey)) return null
  if (/ETF|交易型开放式/.test(nameKey) && !/联接|连接/.test(nameKey)) {
    const security=marketCnyStockCode(code)
    return security?.kind==='etf'?{name,nameKey,security,requiresCurrencyConfirmation:false}:null
  }
  const qdii = /QDII/i.test(name) || /QDII|海外|境外/i.test(type)
  if (!qdii && !/混合|指数|股票|债券|FOF|商品/i.test(type)) return null
  return {
    name, nameKey, security: {market: 'fund', code, kind: qdii ? 'qdii' : 'fund', currency: 'CNY'},
    requiresCurrencyConfirmation: qdii && !/人民币|\bCNY\b/i.test(name)
  }
}

async function publicFundCatalogue(options) {
  const fetcher = options.fetcher ?? globalThis.fetch
  const cached = typeof fetcher === 'function' ? catalogueCache.get(fetcher) : null
  if (cached && Date.now() - cached.at < CATALOG_MAX_AGE) return cached.entries
  const rows = await loadPublicRows(FUND_PATH, FUND_INTERFACE, options)
  const byCode = new Map()
  for (const row of rows) {
    const entry = catalogueEntry(row)
    if (!entry) continue
    const code = entry.security.code
    const previous = byCode.get(code)
    if (byCode.has(code) && (!previous || previous.nameKey !== entry.nameKey || previous.security.kind !== entry.security.kind)) {
      byCode.set(code, null)
    } else byCode.set(code, entry)
  }
  const entries = [...byCode.values()].filter(Boolean)
  if (entries.length) catalogueCache.set(fetcher, {at: Date.now(), entries})
  return entries
}

export async function searchPublicFunds(query, options = {}) {
  const keyword = normalize(query)
  if (keyword.length < 2 || keyword.length > 80 || (/^\d+$/.test(keyword) && !publicCode(keyword))) return []
  const entries = await publicFundCatalogue(options)
  const fuzzy=(name,query)=>{
    if(name.includes(query))return true
    if(query.length<3||!/[\u4e00-\u9fff]/.test(query))return false
    let cursor=0
    for(const ch of query){const i=name.indexOf(ch,cursor);if(i<0||i-cursor>12)return false;cursor=i+1}
    return true
  }
  return entries.filter(({security, nameKey}) => publicCode(keyword) ? security.code === keyword : fuzzy(nameKey, keyword))
    .sort((a, b) => Number(b.nameKey.startsWith(keyword)) - Number(a.nameKey.startsWith(keyword))
      || a.name.length - b.name.length || a.security.code.localeCompare(b.security.code))
    .slice(0, 20).map(({name, security, requiresCurrencyConfirmation}) =>
      ({name, security: {...security}, requiresCurrencyConfirmation}))
}

