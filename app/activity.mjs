import {MAX,today} from './model.mjs'
import {unitValue,parseUnits} from './portfolio.mjs'
import {billSources,billTypes,localBillDay,normalizeText} from './bills.mjs'

export const standardCategories=['油费及过路费','餐饮','恋爱支出','购物','娱乐','日常生活','其他']
export const dividendStatus={announced:'已公告',review:'待核对',cash:'现金已到账',reinvest:'红利已再投'}
export function newActivity(){
  return {bills:[],rules:[],categories:standardCategories.map((name,i)=>({name,budget:null,essential:[0,1,5].includes(i)})),
    completeMonths:[],dividends:[],coverage:[],references:[],pendingFunds:[]}
}
const isText=(x,max)=>typeof x==='string'&&x.length<=max
const isName=x=>isText(x,60)&&Boolean(x.trim())
const id=x=>typeof x==='string'&&/^[a-z0-9_-]{1,100}$/i.test(x)
const money=(x,low=0)=>Number.isSafeInteger(x)&&x>=low&&x<=MAX
const day=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x
const timestamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x
const month=x=>typeof x==='string'&&/^\d{4}-(?:0[1-9]|1[0-2])$/.test(x)
const quantity=x=>Number.isSafeInteger(x)&&x>0
const uniq=(rows,key)=>new Set(rows.map(x=>x[key])).size===rows.length
const knownFields=(row,allowed)=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).every(k=>allowed.includes(k))

export function checkActivity(state){
  const a=state.activity
  const invalid=()=>{throw Error('账单、分红或生活目标数据无效。')}
  if(!knownFields(a,Object.keys(newActivity())))invalid()
  for(const [name,limit] of Object.entries({bills:50000,rules:1000,categories:30,completeMonths:1200,dividends:5000,coverage:100,references:1000,pendingFunds:5000}))
    if(!Array.isArray(a[name])||a[name].length>limit)invalid()
  if(!uniq(a.categories,'name')||!a.categories.length||a.categories.some(c=>!knownFields(c,['name','budget','essential'])||
    !isName(c.name)||c.budget!==null&&!money(c.budget,1)||typeof c.essential!=='boolean'))invalid()
  const categories=new Set(a.categories.map(c=>c.name))
  const holdingIds=new Set(state.holdings.map(h=>h.id)), records=new Map(state.records.map(r=>[r.id,r]))
  const billIds=new Set(a.bills.map(b=>b.id))
  if(!uniq(a.bills,'id')||!uniq(a.bills,'signature')||a.bills.some(b=>!knownFields(b,['id','at','precision','source','amount','direction','kind','merchant','sub','reference','signature','status','category','candidate'])||
    !id(b.id)||!timestamp(b.at)||!['day','minute','second','captured'].includes(b.precision)||!Object.hasOwn(billSources,b.source)||!money(b.amount,1)||
    !['out','in'].includes(b.direction)||!Object.hasOwn(billTypes,b.kind)||!isText(b.merchant,60)||!['statement','manual','notice','family'].includes(b.sub)||
    b.reference!==null&&!/^[a-f0-9]{32}$/.test(b.reference)||!id(b.signature)||!['pending','confirmed','ignored'].includes(b.status)||
    b.category!==null&&!categories.has(b.category)||b.candidate!==null&&(!billIds.has(b.candidate)||b.candidate===b.id)))invalid()
  if(!uniq(a.rules,'merchant')||a.rules.some(r=>!knownFields(r,['merchant','category'])||!isName(r.merchant)||!categories.has(r.category)))invalid()
  if(a.completeMonths.some(m=>!month(m))||new Set(a.completeMonths).size!==a.completeMonths.length)invalid()
  const usedLinks=new Set()
  if(!uniq(a.dividends,'id')||a.dividends.some(d=>{
    if(!knownFields(d,['id','holdingId','status','pay','ex','gross','tax','units','link','evidence'])||!id(d.id)||!holdingIds.has(d.holdingId)||
      !Object.hasOwn(dividendStatus,d.status)||!day(d.pay)||d.ex!==null&&!day(d.ex)||d.gross!==null&&!money(d.gross,1)||
      !money(d.tax)||d.tax>(d.gross??0)||!isText(d.evidence,160))return true
    if(d.status==='cash'||d.status==='reinvest'){
      if(d.gross===null||d.status==='reinvest'&&!quantity(d.units)||d.status==='cash'&&d.units!==null)return true
    }else if(d.tax||d.units!==null||d.link!==null)return true
    if(d.link!==null){
      const r=records.get(d.link)
      if(!r||r.kind!=='dividend'||r.trade?.holdingId!==d.holdingId||r.date!==d.pay||r.amount!==d.gross-d.tax||usedLinks.has(d.link))return true
      usedLinks.add(d.link)
    }
    return false
  }))invalid()
  if(!uniq(a.references,'holdingId')||a.references.some(r=>!knownFields(r,['holdingId','annual','asOf','evidence'])||
    !holdingIds.has(r.holdingId)||!quantity(r.annual)||!day(r.asOf)||!isName(r.evidence)))invalid()
  if(!uniq(a.coverage,'id')||a.coverage.some(g=>!knownFields(g,['id','name','target','hit'])||!id(g.id)||!isName(g.name)||
    !money(g.target,1)||g.hit!==null&&(!knownFields(g.hit,['year','at','target'])||!Number.isInteger(g.hit.year)||g.hit.year<2000||g.hit.year>2099||!timestamp(g.hit.at)||!money(g.hit.target,1))))invalid()
  if(!uniq(a.pendingFunds,'id')||a.pendingFunds.some(p=>!knownFields(p,['id','holdingId','amount','kind','placed','done','linkedBill'])||
    !id(p.id)||!holdingIds.has(p.holdingId)||!money(p.amount,1)||!['buy','sip'].includes(p.kind)||!day(p.placed)||
    p.done!==null&&!day(p.done)||p.linkedBill!==null&&!billIds.has(p.linkedBill)))invalid()
  return a
}

export function dividendTotals(state, date=today()) {
  const {dividends}=state.activity
  const links=new Set(dividends.map(d=>d.link).filter(Boolean))
  const cash=dividends.filter(d=>d.status==='cash'&&d.pay<=date).map(d=>({day:d.pay,amount:d.gross-d.tax,holdingId:d.holdingId}))
  for(const record of state.records){
    if(record.kind==='dividend'&&record.trade?.holdingId&&record.date<=date&&!links.has(record.id))cash.push({day:record.date,amount:record.amount,holdingId:record.trade.holdingId})
  }
  const reinvested=dividends.filter(d=>d.status==='reinvest'&&d.pay<=date).reduce((sum,d)=>sum+d.gross-d.tax,0)
  return {cash,month:cash.filter(c=>c.day.startsWith(date.slice(0,7))).reduce((n,c)=>n+c.amount,0),
    year:cash.filter(c=>c.day.startsWith(date.slice(0,4))).reduce((n,c)=>n+c.amount,0),
    lifetime:cash.reduce((n,c)=>n+c.amount,0),reinvested}
}

export function referenceIncome(state,holding,date=today()){
  const ref=state.activity.references.find(r=>r.holdingId===holding.id)
  if(!ref||ref.asOf>date||!holding.position?.quantity)return null
  try{
    const annual=unitValue(holding.position.quantity,ref.annual)
    return {annual,yieldPct:holding.value>0?100*annual/holding.value:null,ref}
  }catch{return null}
}
export function referenceTotals(state){
  const marked=state.holdings.filter(h=>h.position?.quantity)
  const refs=marked.map(h=>referenceIncome(state,h)).filter(Boolean)
  return {amount:refs.length?refs.reduce((n,r)=>n+r.annual,0):null,covered:refs.length,total:marked.length}
}
export function unlockCoverage(state,at){
  const date=localBillDay(at), period=dividendTotals(state,date)
  for(const g of state.activity.coverage)if(g.hit===null&&period.year>=g.target)g.hit={year:Number(date.slice(0,4)),at,target:g.target}
}
export function listSpending(state,monthKey=today().slice(0,7)){
  const groups=new Map()
  for(const row of state.activity.bills){
    if(row.status!=='confirmed'||!localBillDay(row.at).startsWith(monthKey))continue
    const amount=row.kind==='expense'&&row.direction==='out'?row.amount:row.kind==='refund'&&row.direction==='in'&&row.category?-row.amount:0
    if(!amount)continue
    const category=row.category??'未分类'
    groups.set(category,(groups.get(category)??0)+amount)
  }
  return {total:[...groups.values()].reduce((n,x)=>n+x,0),groups:[...groups].sort((a,b)=>b[1]-a[1])}
}
export function pastMonths(now=today(),count=6){
  const [year,num]=now.split('-').map(Number)
  return Array.from({length:count},(_,i)=>new Date(Date.UTC(year,num-2-i,1)).toISOString().slice(0,7))
}
export function spendingProjection(state,now=today()){
  const complete=new Set(state.activity.completeMonths)
  const necessary=new Set(state.activity.categories.filter(c=>c.essential).map(c=>c.name))
  const recent=pastMonths(now,3)
  const unresolved=state.activity.bills.some(b=>recent.includes(localBillDay(b.at).slice(0,7))&&
    (b.status==='pending'||b.status==='confirmed'&&b.direction==='out'&&b.kind==='expense'&&!b.category))
  if(unresolved||!necessary.size||recent.some(month=>!complete.has(month)))return null
  const samples=recent.map(month=>listSpending(state,month))
  const sums=samples.map(s=>s.groups.filter(([k])=>necessary.has(k)).reduce((n,[,v])=>n+v,0))
  if(sums.some(n=>n<=0)||samples.some(s=>s.total<=0))return null
  const increment=10000
  const round=n=>Math.round(n/increment)*increment
  const estimate=Math.ceil(sums.reduce((n,a)=>n+a,0)/sums.length/increment)*increment
  return {estimate,range:[round(Math.min(...samples.map(s=>s.total))),round(Math.max(...samples.map(s=>s.total)))],months:recent}
}

export function positionCost(mode,input,units,quotePrice=null) {
  const cost=mode==='total'||input===0?input:unitValue(units,input)
  const market=quotePrice==null?null:unitValue(units,quotePrice)
  const suspicious=cost>0&&market>0&&(cost*4<market||cost>market*4)
  return {cost,market,profit:market===null?null:market-cost,suspicious}
}
export function impliedUnitCost(cost,units){
  if(!units)return null
  const calculated=Number((BigInt(cost)*10_000_000_000n+BigInt(units)/2n)/BigInt(units))
  return Number.isSafeInteger(calculated)?calculated:null
}
