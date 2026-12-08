import { empty,VERSION,MAX,kinds,goalKinds,terms,risks,incomeKinds,recordKinds,keys,sum,totals } from './model.mjs'
import { flowKinds } from './ledger.mjs'
import { securityKey, tracked, validPositionHolding, validTradeRecord } from './portfolio.mjs'

import {newActivity,checkActivity} from './activity.mjs'

export const BACKUP_MAX_BYTES = 64*1024*1024
const format = 'jiliu-wealth-backup'
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x)
const str=(x,max=300)=>typeof x==='string' && x.length<=max
const named=x=>str(x) && x.trim().length>0
const number=(x,min=0,max=MAX)=>Number.isSafeInteger(x) && x>=min && x<=max
const revision=x=>number(x,0,Number.MAX_SAFE_INTEGER)
const decimal=(x,max)=>typeof x==='number' && Number.isFinite(x) && x>=0 && x<=max
const optional=(x,check)=>x===null || check(x)
const member=(map,x)=>typeof x==='string' && Object.hasOwn(map,x)
const date=x=>str(x,10) && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0,10)===x
const timestamp=x=>str(x,30) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x) && Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x
const list=(x,check)=>Array.isArray(x) && x.length<=100000 && x.every(check)
const id=x=>str(x,100) && /^[a-z0-9_-]+$/i.test(x)
const rows=(x,check)=>list(x,v=>object(v)&&id(v.id)&&check(v)) && new Set(x.map(v=>v.id)).size===x.length
const balanceRow=a=>object(a)&&id(a.id)&&named(a.name)&&member(kinds,a.kind)&&number(a.balance)
const snapshotKinds=['opening','unknown','flow','market']
const cashKinds=['daily','emergency','short']
const components=['salary','backpay','bonus','other']
const strategyIds=['balanced','liquidity','goal']
const instruments=['cash','bank','wealth','fund','stock','mixed','debt','other']

function validChange(c) {
  if (!object(c)||!id(c.accountId)||!named(c.name)||!member(kinds,c.kind)||!snapshotKinds.includes(c.type)||!number(c.delta,-MAX)) return false
  if (c.type==='flow' ? !number(c.flow,-MAX) : c.type==='market' ? c.flow!==0||c.kind!=='invest' : c.flow!==null) return false
  const gain=c.kind==='invest'&&c.flow!==null?c.delta-c.flow:null
  if (c.gain!==gain) return false
  if (c.flowKind===undefined) return c.transferId===undefined
  if (c.type!=='flow'||!c.flow||!member(flowKinds,c.flowKind)) return false
  if (c.flowKind==='transfer') return id(c.transferId)&&c.flow===c.delta
  if (c.transferId!==undefined) return false
  if (c.flowKind==='principal') return c.kind==='invest'
  return cashKinds.includes(c.kind) && (c.flowKind==='income'?c.flow>0:c.flow<0)
}

function validHistory(snapshots,accounts) {
  if (!Array.isArray(snapshots)||snapshots.length>100000) return false
  let before=new Map()
  for (const shot of snapshots) {
    if (!object(shot)||!timestamp(shot.at)||!object(shot.totals)||!rows(shot.balances,b=>balanceRow(b)&&accounts.get(b.id)?.kind===b.kind)||!list(shot.changes,validChange)||!shot.changes.length) return false
    const after=new Map(shot.balances.map(b=>[b.id,b]))
    const changes=new Map(shot.changes.map(c=>[c.accountId,c]))
    if (changes.size!==shot.changes.length || Object.entries(totals(shot.balances)).some(([key,value])=>value!==shot.totals[key])) return false
    if ([...before.keys()].some(key=>!after.has(key))) return false
    const transfers=new Map()
    const first=before.size===0
    for (const [key,balance] of after) {
      const prior=before.get(key), change=changes.get(key)
      const delta=balance.balance-(prior?.balance??0)
      if (!change) {
        if ((!prior&&!first)||(prior&&delta!==0)) return false
        continue
      }
      if (change.kind!==balance.kind||change.name!==balance.name) return false
      // Imported accounts can precede the first retained snapshot.
      if (first&&change.type!=='opening') {
        if (!number(balance.balance-change.delta)) return false
      } else if (change.delta!==delta||(change.type==='opening')!==!prior) return false
      if (change.flowKind==='transfer') {
        const legs=transfers.get(change.transferId)??[]
        legs.push(change)
        transfers.set(change.transferId,legs)
      }
    }
    if (shot.changes.some(c=>!after.has(c.accountId))) return false
    for (const legs of transfers.values()) {
      if (legs.length!==2 || legs.every(c=>c.kind==='debt') || sum(legs.map(c=>c.kind==='debt' ? -c.delta:c.delta))!==0 || legs.some(c=>c.kind==='debt'&&c.delta>0)) return false
    }
    before=after
  }
  return !snapshots.length || ([...accounts.values()].every(a=>before.get(a.id)?.balance===a.balance)&&before.size===accounts.size)
}

function validPlan(p) {
  if (!date(p.date)||!member(incomeKinds,p.kind)||!number(p.amount,1)||typeof p.included!=='boolean'||!str(p.reference,80)||!timestamp(p.at)||!number(p.unavailable,0,p.amount)||!list(p.warnings,x=>str(x,1000))||!object(p.items)) return false
  if (!keys.every(k=>object(p.items[k])&&number(p.items[k].amount)&&str(p.items[k].why,1000)) || sum(keys.map(k=>p.items[k].amount))!==p.amount || p.items.hold.amount<p.unavailable) return false
  if (p.strategyId!==undefined&&!strategyIds.includes(p.strategyId)) return false
  if (p.includedAmount!==undefined&&(!number(p.includedAmount,0,p.amount)||p.included!==(p.includedAmount>0)||p.unavailable>p.includedAmount)) return false
  if (p.components==null) return true
  return object(p.components) && Object.entries(p.components).every(([k,v])=>components.includes(k)&&number(v)) && sum(Object.values(p.components))===p.amount
}

export function validate(s) {
  const fail=section=>{throw Error(`账本中的${section}无效或超出支持范围。`)}
  if (!object(s)||s.version!==VERSION||!revision(s.rev)||!optional(s.lastBackup,timestamp)) fail('版本或时间')
  const f=s.settings
  if (!object(f)||!optional(f.monthly,number)||!optional(f.due,number)||!number(f.emergencyMonths,1,24)||!decimal(f.highApr,100)||!optional(f.targetInvest,v=>decimal(v,100))||!member(risks,f.risk)||!str(f.strategy,4000)||!['auto','light','dark'].includes(f.theme)) fail('财务参数')
  if (!rows(s.accounts,a=>balanceRow(a)&&optional(a.apr,v=>decimal(v,300))&&optional(a.minimum,number)&&optional(a.balanceAt,timestamp)&&
    (a.instrument===undefined||instruments.includes(a.instrument))&&(a.reviewedAt===undefined||optional(a.reviewedAt,timestamp))&&
    (!tracked(a)||(a.kind==='invest'&&number(a.portfolioCash)))) || s.accounts.length>1000) fail('账户')
  const accounts=new Map(s.accounts.map(a=>[a.id,a]))
  const account=(aid,kind)=>accounts.has(aid)&&(!kind||accounts.get(aid).kind===kind)
  if (!validHistory(s.snapshots,accounts)) fail('资产历史')
  if (!rows(s.goals,g=>named(g.name)&&member(goalKinds,g.kind)&&member(terms,g.term)&&number(g.target,1)&&number(g.current)&&optional(g.monthly,number)&&optional(g.due,date)&&typeof g.priority==='boolean'&&
    (g.kind==='account'?account(g.accountId):g.accountId===null)&&rows(g.tasks,t=>named(t.name)&&typeof t.done==='boolean')&&(g.kind==='tasks'?g.tasks.length>0:g.tasks.length===0)&&
    optional(g.achievement,a=>object(a)&&timestamp(a.at)&&named(a.name)&&member(goalKinds,a.kind)&&number(a.target,1)))) fail('目标')
  if (!rows(s.holdings,h=>account(h.accountId,'invest')&&named(h.name)&&named(h.category)&&timestamp(h.at)&&
    (h.position===undefined?number(h.value):validPositionHolding(h)))) fail('持仓')
  const managedBalances=new Map(s.accounts.filter(tracked).map(a=>[a.id,a.portfolioCash]))
  const holdings=new Map(s.holdings.map(h=>[h.id,h]))
  const securities=new Set()
  for(const holding of s.holdings) {
    if (holding.position) {
      const key=holding.accountId+':'+securityKey(holding.position.security)
      if (securities.has(key)) fail('重复持仓')
      securities.add(key)
    }
    if (!managedBalances.has(holding.accountId)) continue
    if (holding.value===null) fail('自动估值账户中的未估值持仓')
    managedBalances.set(holding.accountId,managedBalances.get(holding.accountId)+holding.value)
  }
  if ([...managedBalances].some(([aid,balance])=>accounts.get(aid).balance!==balance)) fail('自动估值账户的余额')
  if (!rows(s.records,r=>account(r.accountId,'invest')&&date(r.date)&&member(recordKinds,r.kind)&&optional(r.amount,number)&&str(r.note,1000)&&
    (r.trade===undefined?!['sip','split'].includes(r.kind):validTradeRecord(r,holdings.get(r.trade?.holdingId))))) fail('投资记录')
  if (!rows(s.notes,n=>timestamp(n.at)&&named(n.title)&&str(n.text,12000)&&n.text.trim().length>0&&
    (n.kind===undefined||['analysis','plan'].includes(n.kind))&&(n.reviewOn===undefined||optional(n.reviewOn,date))&&
    (n.completedAt===undefined||optional(n.completedAt,timestamp)))) fail('建议与计划')
  if (!rows(s.plans,validPlan)) fail('收入方案')
  checkActivity(s)
  return s
}

function checkBackupSize(raw) {
  if (typeof raw!=='string'||raw.length>BACKUP_MAX_BYTES||new Blob([raw]).size>BACKUP_MAX_BYTES) throw Error('备份文件超出 64 MB 或格式无效。')
}

export function decode(raw) {
  checkBackupSize(raw)
  let data
  try {
    data=JSON.parse(raw.replace(/^\uFEFF/,''),(key,value)=>{
      if (key==='__proto__') throw Error('保留属性')
      return value
    })
  } catch { throw Error('请选择积流导出的 JSON 完整备份。') }
  if (!object(data)||data.format!==format||!object(data.data)) throw Error('文件不是积流完整备份。')
  return migrate(data.data)
}

export function migrate(s) {
  if (s?.version===1) {
    const fields=empty()
    s={...fields,...s,version:2,settings:{...fields.settings,...s.settings},accounts:Array.isArray(s.accounts)?s.accounts.map(a=>({balanceAt:null,...a})):s.accounts}
  }
  if (s?.version===2) s={...s,version:3}
  if (s?.version===3) s={...s,version:4}
  if (s?.version===4) s={...s,version:5,activity:newActivity()}
  if (s?.version!==VERSION) throw Error('账本版本暂不支持，请使用能够读取该版本的积流。')
  return validate(s)
}

export function encode(state,exportedAt) {
  const raw=JSON.stringify({format,exportedAt,data:state})
  checkBackupSize(raw)
  return raw
}

export function openStore() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('jiliu-wealth',1)
    let blocked=false
    request.onupgradeneeded=()=>request.result.createObjectStore('journal')
    request.onsuccess=()=>{
      const db=request.result
      if (blocked) {db.close();return}
      db.onversionchange=()=>db.close()
      resolve(db)
    }
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>{blocked=true;reject(Error('本地数据库正在其他窗口中使用。'))}
  })
}

function readRaw(db) {
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('journal','readonly')
    const request=transaction.objectStore('journal').get('state')
    transaction.oncomplete=()=>resolve(request.result)
    transaction.onabort=()=>reject(transaction.error??Error('本地读取失败。'))
  })
}
const storedRevision=record=>record===undefined?0:revision(record?.rev)?record.rev:null
const isFutureRecord=record=>Number.isSafeInteger(record?.version)&&record.version>VERSION
const futureRecordError=()=>Error('本机账本由更新版本的积流创建，已保留。请联网更新积流后再恢复。')
export async function readStoreRevision(db) {
  const record=await readRaw(db)
  if (isFutureRecord(record)) throw futureRecordError()
  return storedRevision(record)
}
export async function readStore(db) {
  const record=await readRaw(db)
  return record===undefined?empty():migrate(record)
}

export function writeStore(db,state,expected) {
  validate(state)
  if ((expected!==null&&!revision(expected))||state.rev!==(expected??0)+1) throw Error('本地账本版本发生变化，请刷新后重试。')
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction('journal','readwrite',{durability:'strict'})
    const store=transaction.objectStore('journal')
    const read=store.get('state')
    let conflict=false
    let writeError=null
    read.onsuccess=()=>{
      if (isFutureRecord(read.result)) {
        writeError=futureRecordError()
        transaction.abort()
        return
      }
      if (storedRevision(read.result)!==expected) { conflict=true; transaction.abort(); return }
      try {store.put(state,'state')}
      catch (error) {writeError=error;transaction.abort()}
    }
    transaction.oncomplete=()=>resolve()
    transaction.onabort=()=>{
      const error=writeError??transaction.error
      if (conflict) reject(Error('其他窗口刚刚保存了数据，请关闭重复窗口并刷新后重试。'))
      else if (error?.name==='QuotaExceededError') reject(Error('这台设备的可用存储不足。本次未保存，请先备份旧账本。'))
      else reject(error??Error('本地保存失败，请检查存储空间。'))
    }
  })
}
