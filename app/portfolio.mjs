import { MAX } from './model.mjs'

const SCALE = 1_000_000
const PRICE_DIVISOR = BigInt(SCALE) ** 2n
const securities = {
  sh: ['stock', 'etf'], sz: ['stock', 'etf'], bj: ['stock', 'etf'], fund: ['fund', 'qdii']
}
export const portfolioKinds = { stock:'A 股', etf:'场内 ETF', fund:'场外基金', qdii:'QDII 基金' }
export const positionTradeKinds = { buy:'买入', sell:'卖出', sip:'定投', dividend:'现金分红', split:'份额折算' }
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const integer = (value, min=0, max=Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max
const money = (value, min=0) => integer(value, min, MAX)
const nonempty = (value, length) => typeof value === 'string' && value.length <= length && value.trim().length > 0
const localId = value => typeof value === 'string' && /^[a-z0-9_-]{1,100}$/i.test(value)
const isDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value
const isTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const chinaDay = iso => new Date(Date.parse(iso)+8*60*60*1000).toISOString().slice(0,10)
const rounded = (value, divisor) => (value + divisor / 2n) / divisor

export function parseUnits(raw, {optional=false, positive=false} = {}) {
  const text = String(raw ?? '').trim()
  if (!text && optional) return null
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text)
  if (!match) throw Error('请输入非负数，最多保留六位小数。')
  const scaled = BigInt(match[1]) * BigInt(SCALE) + BigInt((match[2] ?? '').padEnd(6, '0'))
  const result = Number(scaled)
  if (!integer(result, positive?1:0)) throw Error(positive?'数值应大于零且在可用范围内。':'数值超出可用范围。')
  return result
}

export function formatUnits(value) {
  if (value == null) return ''
  if (!integer(value)) throw Error('数量或单价不在可用范围内。')
  const units = BigInt(value)
  const remainder = String(units % BigInt(SCALE)).padStart(6,'0').replace(/0+$/,'')
  return String(units / BigInt(SCALE)) + (remainder?'.'+remainder:'')
}

export function unitValue(quantity, price) {
  if (!integer(quantity)||!integer(price,1)) throw Error('份额或单价无效。')
  const result = Number(rounded(BigInt(quantity)*BigInt(price)*100n, PRICE_DIVISOR))
  if (!money(result)) throw Error('持仓市值超出可用金额。')
  return result
}

export function validSecurity(security) {
  return isObject(security) && Object.hasOwn(securities,security.market) &&
    securities[security.market].includes(security.kind) && typeof security.code==='string' &&
    /^\d{6}$/.test(security.code) && security.currency === 'CNY'
}

export const securityKey = security => security.market + ':' + security.code
export const publicQuoteKind = security => security.market === 'fund' ? 'nav' : 'price'

export function validQuote(quote, security) {
  if (!isObject(quote)||!isDay(quote.date)||!nonempty(quote.source,120)||
    (quote.at!==null&&(!isTime(quote.at)||chinaDay(quote.at)!==quote.date))) return false
  if (quote.kind === 'adjusted') return quote.price === null
  return [publicQuoteKind(security),'manual'].includes(quote.kind) && integer(quote.price,1)
}

export function validPositionHolding(holding) {
  const p = holding.position
  if (!isObject(p)||!validSecurity(p.security)||!integer(p.quantity)||!money(p.cost)||
    !money(p.realized,-MAX)||!money(p.dividends)||(p.quantity===0&&p.cost!==0)||
    (p.quoteAfter!==undefined&&!isDay(p.quoteAfter))) return false
  if (p.quote===null) return holding.value===(p.quantity?null:0)
  if (!validQuote(p.quote,p.security)||!money(holding.value)||
    (p.quoteAfter&&p.quote.kind===publicQuoteKind(p.security)&&p.quote.date<=p.quoteAfter)) return false
  if (p.quote.kind==='adjusted') return p.quantity>0||holding.value===0
  try { return holding.value===unitValue(p.quantity,p.quote.price) } catch { return false }
}

export function validTradeRecord(record, holding) {
  const trade = record.trade
  return isObject(trade)&&holding?.position&&holding.accountId===record.accountId&&
    Object.hasOwn(positionTradeKinds,record.kind)&&money(trade.basisChange,-MAX)&&
    money(trade.realized,-MAX)&&
    (record.kind==='split' ? record.amount===null&&integer(trade.quantity,1)&&trade.basisChange===0&&trade.realized===0 :
      record.kind==='dividend' ? money(record.amount,1)&&trade.quantity===null&&trade.basisChange===0&&trade.realized===0 :
        money(record.amount,1)&&integer(trade.quantity,1)&&
        (record.kind==='sell' ? trade.basisChange<=0&&trade.realized===record.amount+trade.basisChange :
          trade.basisChange===record.amount&&trade.realized===0))
}

const copySecurity = ({market,code,kind,currency}) => ({market,code,kind,currency})
const copyQuote = ({kind,price,date,at,source}) => ({kind,price,date,at,source})
const scaledMoney = (amount, units, total) => Number(rounded(BigInt(amount)*BigInt(units), BigInt(total)))
export const tracked = account => account?.portfolioCash!==undefined
export const portfolioCashLimit = account => tracked(account) ? account.portfolioCash : account?.balance ?? 0

function investmentAccount(state, id) {
  const account = state.accounts.find(entry=>entry.id===id&&entry.kind==='invest')
  if (!account) throw Error('请先选择投资账户。')
  return account
}

function portfolioBalance(state, accountId, cash, replacement=null) {
  const values = state.holdings.filter(h=>h.accountId===accountId&&h.id!==replacement?.id).map(h=>h.value)
  if (replacement) values.push(replacement.value)
  if (values.some(value=>!money(value))) throw Error('请先给此账户的待估值持仓填写价格或取得行情。')
  const total = values.reduce((balance,value)=>balance+value,cash)
  if (!money(total)) throw Error('账户余额超出可用金额。')
  return total
}

function changeBalance(account, balance, at) {
  if (account.balance!==balance&&at) account.balanceAt=at
  account.balance=balance
}

export function setPortfolioCash(state, accountId, cash, at) {
  if (!money(cash)) throw Error('投资账户现金余额应为有效的非负金额。')
  const account = investmentAccount(state,accountId)
  const balance = portfolioBalance(state,accountId,cash)
  account.portfolioCash=cash
  changeBalance(account,balance,at)
  return balance
}

export function recalculatePortfolio(state, accountId, at) {
  const account = investmentAccount(state,accountId)
  return tracked(account) ? setPortfolioCash(state,accountId,account.portfolioCash,at) : account.balance
}

export function putPosition(state, input, at) {
  const {id,accountId,name,category,security,quantity,cost} = input
  const account = investmentAccount(state,accountId)
  if (!localId(id)||!nonempty(name,300)||!nonempty(category,300)||!validSecurity(security)||
    !integer(quantity)||!money(cost)||(quantity===0&&cost!==0)||!isTime(at)) throw Error('持仓资料无效，请核对证券、份额和成本。')
  const index = state.holdings.findIndex(item=>item.id===id)
  const existing = state.holdings[index]
  if (existing && (existing.accountId!==accountId||existing.position&&
    (securityKey(existing.position.security)!==securityKey(security)||existing.position.security.kind!==security.kind))) {
    throw Error('已录入的持仓请保留原账户和证券。另一只证券请新增持仓。')
  }
  if (state.holdings.some(h=>h.id!==id&&h.accountId===accountId&&h.position&&securityKey(h.position.security)===securityKey(security))) {
    throw Error('此投资账户已有这只证券，请更新现有持仓。')
  }
  const quote = input.quote ?? existing?.position?.quote ?? null
  if (quote!==null&&(!validQuote(quote,security)||quote.date>chinaDay(at)||
    quote.kind==='adjusted'&&(quote!==existing?.position?.quote||quantity!==existing.position.quantity))) {
    throw Error('请输入折算后的有效单价及日期。')
  }
  const value = quote?.kind==='adjusted' ? existing.value : quote ? unitValue(quantity,quote.price) : quantity ? null : 0
  const position = {security:copySecurity(security),quantity,cost,realized:existing?.position?.realized??0,
    dividends:existing?.position?.dividends??0,quote:quote?copyQuote(quote):null}
  if (existing?.position?.quoteAfter) position.quoteAfter=existing.position.quoteAfter
  const holding = {id,accountId,name:name.trim(),category:category.trim(),value,at,position}
  const balance = tracked(account) ? portfolioBalance(state,accountId,account.portfolioCash,holding) : account.balance
  if (existing) state.holdings[index]=holding
  else state.holdings.push(holding)
  changeBalance(account,balance,at)
  return holding
}

export function setManualQuote(state, id, quote, at) {
  const holding = state.holdings.find(item=>item.id===id&&item.position)
  if (!holding||quote?.kind!=='manual') throw Error('请填写这只持仓的手工单价。')
  return putPosition(state,{...holding,...holding.position,quote},at)
}

function acceptsQuote(previous, incoming, after) {
  if (after && incoming.date<=after) return false
  if (!previous) return true
  if (incoming.date!==previous.date) return incoming.date>previous.date
  if (previous.kind==='manual'||previous.kind==='adjusted') return true
  if(previous.kind==='price'&&!previous.source.includes('行情快照')&&incoming.source.includes('行情快照'))return false
  if (previous.at && (!incoming.at||incoming.at<previous.at)) return false
  return ['kind','price','date','at','source'].some(field=>incoming[field]!==previous[field])
}

export function applyMarketQuotes(state, rows, at) {
  if (!isTime(at)) throw Error('刷新时间无效。')
  const available = new Map()
  for (const row of rows) {
    const {security,quote} = row ?? {}
    if (!validSecurity(security)||!validQuote(quote,security)||quote.kind!==publicQuoteKind(security)||
      quote.date>chinaDay(at)||quote.at&&quote.at>at) continue
    const key = securityKey(security)
    if (acceptsQuote(available.get(key)?.quote,quote)) available.set(key,{security,quote})
  }
  const accounts = new Map(state.accounts.map(a=>[a.id,a]))
  const changed = new Set()
  let accepted=0
  for (const holding of state.holdings) {
    const position=holding.position
    if (!position||!position.quantity) continue
    const row = available.get(securityKey(position.security))
    if (!row||row.security.kind!==position.security.kind||!acceptsQuote(position.quote,row.quote,position.quoteAfter)) continue
    const account=accounts.get(holding.accountId)
    if (!account) continue
    let value
    try { value=unitValue(position.quantity,row.quote.price) } catch { continue }
    const balance=tracked(account)?account.balance+value-holding.value:account.balance
    if (!money(balance)) continue
    position.quote=copyQuote(row.quote)
    holding.value=value
    holding.at=at
    accepted++
    if(balance!==account.balance) {
      changeBalance(account,balance,at)
      changed.add(account.id)
    }
  }
  return {accepted,changed:[...changed]}
}

export function recordPositionTrade(state, input, at) {
  const {id,holdingId,kind,date,quantity,amount} = input
  const holding = state.holdings.find(h=>h.id===holdingId&&h.position)
  if (!holding||!localId(id)||state.records.some(r=>r.id===id)||!Object.hasOwn(positionTradeKinds,kind)||
    !isDay(date)||!isTime(at)||date>chinaDay(at)||(typeof (input.note??'')!=='string'||(input.note??'').length>1000)||
    state.records.some(r=>r.trade?.holdingId===holdingId&&r.date>date)) {
    throw Error('交易资料无效。日期请按这只持仓的实际交易顺序填写。')
  }
  const account=investmentAccount(state,holding.accountId)
  const position={...holding.position}
  const priorQuantity=position.quantity
  const buys=kind==='buy'||kind==='sip'
  const sells=kind==='sell'
  const split=kind==='split'
  const dividend=kind==='dividend'
  if (split ? !integer(quantity,1)||quantity===priorQuantity||!priorQuantity||amount!==null :
    !money(amount,1)||(dividend ? quantity!==null : !integer(quantity,1))) throw Error('请核对份额和金额。')
  if (sells&&quantity>priorQuantity) throw Error('卖出数量超过当前持有份额。')
  const basisChange = buys ? amount : sells ? -scaledMoney(position.cost,quantity,priorQuantity) : 0
  const realized = sells ? amount+basisChange : 0
  position.cost+=basisChange
  position.realized+=realized
  if (dividend) position.dividends+=amount
  position.quantity = split ? quantity : buys ? priorQuantity+quantity : sells ? priorQuantity-quantity : priorQuantity
  let value = holding.value
  if (split) {
    // Carry the total across the fold. A quote from the effective date can still be the old denomination.
    position.quoteAfter = date
    position.quote = value===null ? null : {kind:'adjusted',price:null,date,at:null,source:'折算前总估值'}
  } else if (buys||sells) {
    if (position.quote && position.quote.kind!=='adjusted') {
      value=unitValue(position.quantity,position.quote.price)
    } else if (buys) {
      value=(value??0)+amount
      position.quote={kind:'adjusted',price:null,date,at:null,source:'最近有效估值及买入成本'}
    } else if (!position.quantity) {
      value=0
    } else if (value!==null) {
      value=scaledMoney(value,position.quantity,priorQuantity)
    }
  }
  const revised={...holding,position,value,at}
  if (!validPositionHolding(revised)) throw Error('更新后的持仓金额或份额超出可用范围。')
  const record={id,accountId:account.id,kind,date,amount,note:(input.note??'').trim(),trade:{holdingId,quantity,basisChange,realized}}
  let balance=account.balance
  if (tracked(account)) {
    const cash=account.portfolioCash+(input.updateCash===false?0:buys?-amount:sells||dividend?amount:0)
    if (!money(cash)) throw Error(buys?'账户可用现金不足。请先记录入金或核对现金余额。':'交易导致现金余额超出可用范围。')
    balance=portfolioBalance(state,account.id,cash,revised)
    account.portfolioCash=cash
  }
  changeBalance(account,balance,at)
  state.holdings[state.holdings.indexOf(holding)]=revised
  state.records.push(record)
  return record
}

export function positionProfit(holding) {
  const p=holding.position
  return p && holding.value!==null ? holding.value-p.cost+p.realized+p.dividends : null
}
