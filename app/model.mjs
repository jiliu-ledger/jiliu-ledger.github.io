import {newActivity} from './activity.mjs'
import {attributeFlow,cashFlowSummary,flowKinds} from './ledger.mjs'

export const VERSION = 5
export const MAX = 999999999999
export const kinds = { daily:'日常现金', emergency:'应急资金', short:'短期储蓄', invest:'长期投资', debt:'负债' }
export const incomeKinds = { salary:'月度工资', bonus:'一次性奖金／补发', other:'其他收入' }
export const goalKinds = { net:'净资产', emergency:'应急资金', account:'指定账户', debt:'偿还负债', manual:'手动金额', tasks:'任务清单' }
export const terms = { short:'短期', medium:'中期', long:'长期' }
export const risks = { unknown:'未填写', cautious:'稳健', balanced:'均衡', growth:'进取' }
export const recordKinds = { buy:'买入', sell:'卖出', sip:'定投', dividend:'分红', split:'份额折算', fee:'费用', note:'笔记' }
export const keys = ['living','near','reserve','debt','goal','invest','hold']
export const uid = () => globalThis.crypto.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), x=>x.toString(16).padStart(2,'0')).join('')
export const today = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`
export const time = () => new Date().toISOString()
export const empty = () => ({ version:VERSION, rev:0, accounts:[], snapshots:[], goals:[], plans:[], holdings:[], records:[], notes:[], activity:newActivity(), lastBackup:null, settings:{ monthly:null, due:null, emergencyMonths:3, highApr:8, targetInvest:null, risk:'unknown', strategy:'', theme:'auto' } })
export const sum = (values) => values.reduce((total, value) => total + value, 0)
export const yuan = n => n == null ? '' : (n / 100).toFixed(2).replace(/\.00$/,'')
export function cents(value, {optional=false, signed=false} = {}) {
  const input = String(value ?? '').trim()
  if (optional && !input) return null
  if (!/^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(input)) throw Error('请输入金额，最多保留两位小数。')
  const result = Math.round(Number(input)*100)
  if (!Number.isSafeInteger(result) || Math.abs(result)>MAX || (!signed && result<0)) throw Error('金额超出可用范围。')
  return result || 0
}
const amountFormat=new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY',minimumFractionDigits:0,maximumFractionDigits:2})
export const money = n => n == null ? '待补充' : amountFormat.format(n/100)
export const signedMoney = n => n > 0 ? `+${money(n)}` : money(n)
export function totals(accounts) {
  const values = {daily:0,emergency:0,short:0,invest:0,debt:0}
  for (const a of accounts) values[a.kind] += a.balance
  const cash = values.daily+values.emergency+values.short
  const assets = cash+values.invest
  return {...values,cash,assets,net:assets-values.debt}
}

export function goalProgress(goal, state, now = new Date()) {
  const t = totals(state.accounts)
  const account = state.accounts.find(a=>a.id===goal.accountId)
  const target = goal.kind==='tasks' ? goal.tasks.length : goal.target
  const current = { net:t.net, emergency:t.emergency, account:account?.balance ?? 0, debt:target-t.debt, manual:goal.current, tasks:goal.tasks.filter(task=>task.done).length }[goal.kind]
  const remaining = Math.max(0,target-current)
  const percent = Math.max(0,Math.min(100,current/target*100))
  const months = goal.monthly && remaining > 0 && goal.kind!=='tasks' ? Math.ceil(remaining/goal.monthly) : null
  let eta = null
  if (months && months<=1200) {
    const year=now.getFullYear(), month=now.getMonth()+months
    const lastDay=new Date(year,month+1,0).getDate()
    eta=today(new Date(year,month,Math.min(lastDay,now.getDate())))
  }
  return { current,target,remaining,percent,eta }
}
export function awardGoals(state, at) {
  const names=[]
  for (const goal of state.goals) {
    if (!goal.achievement && goalProgress(goal,state).remaining===0) {
      goal.achievement={at,name:goal.name,kind:goal.kind,target:goal.kind==='tasks'?goal.tasks.length:goal.target}
      names.push(goal.name)
    }
  }
  return names
}

export function snapshot(state, previous, reasons, at) {
  const before = new Map(previous.map(a=>[a.id,a]))
  const changes=[]
  for (const account of state.accounts) {
    const old = before.get(account.id)
    const delta = account.balance-(old?.balance ?? 0)
    const reason = reasons[account.id]
    if (old && !delta && !(reason?.flow)) continue
    const attribution = !old ? {type:'opening'} : reason
    changes.push(attributeFlow({accountId:account.id,name:account.name,kind:account.kind,delta},attribution))
  }
  if (!changes.length) return
  state.snapshots.push({ at, totals:totals(state.accounts), balances:state.accounts.map(({id,name,kind,balance})=>({id,name,kind,balance})), changes })
}
export function performance(snapshots) {
  const changes=snapshots.flatMap(s=>s.changes).filter(c=>c.kind==='invest')
  const observations=changes.filter(c=>c.type!=='opening')
  const unknown=observations.filter(c=>c.gain==null).length
  const known=observations.filter(c=>c.gain!=null)
  const gain=known.length ? sum(known.map(c=>c.gain)) : null
  return { gain,unknown,complete:known.length>0 && !unknown, flows:sum(observations.map(c=>c.flow??0)), observations:observations.length }
}

export function exposure(state) {
  const total=totals(state.accounts)
  const groups=new Map(), positions=new Map(), stale=[]
  let covered=0
  for (const account of state.accounts.filter(a=>a.kind==='invest')) {
    const holdings=state.holdings.filter(h=>h.accountId===account.id&&h.value!==null)
    const value=sum(holdings.map(h=>h.value))
    if (account.portfolioCash===undefined && holdings.length && (value>account.balance || holdings.some(h=>account.balanceAt && h.at<account.balanceAt))) {
      stale.push(account.name)
      continue
    }
    covered+=value
    for (const h of holdings) {
      groups.set(h.category,(groups.get(h.category)??0)+h.value)
      const security=h.position?.security
      const position=security?[security.market,security.code].join(':'):h.name.normalize('NFKC').trim().toLocaleLowerCase('zh-CN')
      const existing=positions.get(position)
      positions.set(position,{name:existing?.name??h.name,value:(existing?.value??0)+h.value})
    }
  }
  return { total:total.invest,covered,stale,categories:[...groups.entries()].sort((a,b)=>b[1]-a[1]), positions:[...positions.values()].sort((a,b)=>b.value-a.value) }
}

export const planItems = {
  living:'本期生活开支', near:'近期用款与最低还款', reserve:'应急储备', debt:'额外降低高成本负债', goal:'优先财富目标', invest:'长期投资', hold:'留在现金／待确认'
}
export function makeBrief(state, question='', aliases=true, detailed=false) {
  const t=totals(state.accounts), p=performance(state.snapshots), ex=exposure(state)
  const label=(value,hidden)=>aliases?hidden:value
  const accountNames=new Map(state.accounts.map((a,i)=>[a.id,label(a.name,`账户 ${i+1}`)]))
  const account=id=>accountNames.get(id)??'账户未知'
  const s=state.settings
  const dates=state.snapshots.slice(detailed?-20:-6)
  const flow=cashFlowSummary(dates)
  const sourceLabels={salary:'工资',backpay:'补发',bonus:'奖金',other:'其他'}
  const changes=change=>{
    if(change.type==='opening')return '期初录入'
    if(change.gain!=null)return `${flowKinds[change.flowKind]??'投资核对'}，净入金 ${money(change.flow)}，盈亏 ${money(change.gain)}`
    return change.type==='flow'?`${flowKinds[change.flowKind]??'未分类资金流'} ${signedMoney(change.flow)}`:'待核对'
  }
  const history=dates.map(x=>{
    const shown=x.changes.slice(0,detailed?30:5)
    const more=x.changes.length-shown.length
    return `- ${today(new Date(x.at))} 净资产 ${money(x.totals.net)}。${shown.map(c=>`${account(c.accountId)} ${signedMoney(c.delta)}（${changes(c)}）`).join(' | ')}${more?`，另有 ${more} 条` : ''}`
  })
  const plans=state.plans.slice(detailed?-12:-5).map(x=>{
    const parts=x.components?Object.entries(x.components).filter(([,v])=>v>0).map(([key,v])=>`${sourceLabels[key]} ${money(v)}`).join(' + '):incomeKinds[x.kind]
    const uses=keys.filter(k=>x.items[k].amount).map(k=>`${planItems[k]} ${money(x.items[k].amount)}`).join('、')
    return `- ${x.date} ${parts}，合计 ${money(x.amount)}，生成时余额已含 ${money(x.includedAmount??(x.included?x.amount:0))}。计划 ${uses}`
  })
  const holdings=state.holdings.slice(0,detailed?100:30).map((h,i)=>`${label(h.name,`持仓 ${i+1}`)} ${h.category} ${money(h.value)}（${account(h.accountId)}，${today(new Date(h.at))}）`)
  const list=(name,items)=>items.length?`${name}\n${items.join('\n')}`:`${name}｜暂无`
  return [
    '请基于以下本人维护的人民币数据，提出可执行的财富管理建议。先说明缺失数据和假设，区分现金流与投资盈亏。估值可能采用最近有效行情或手工输入，请按记录日期解读，不要补造行情、收益率或给出确定性承诺。',
    `快照日期 ${today()}｜${state.accounts.length?`净资产 ${money(t.net)}，现金 ${money(t.cash)}（日常 ${money(t.daily)}，应急 ${money(t.emergency)}，短期 ${money(t.short)}），长期投资 ${money(t.invest)}，负债 ${money(t.debt)}`:'尚未填写账户'}`,
    `参数｜每月必要生活费 ${money(s.monthly)}，未来 90 天近期用款 ${money(s.due)}，应急目标 ${s.emergencyMonths} 个月，高成本阈值 ${s.highApr}%，投资目标占总资产 ${s.targetInvest==null?'待补充':`${s.targetInvest}%`}，风险偏好 ${risks[s.risk]}。`,
    `个人策略｜${s.strategy||'待补充'}`,
    list(`历史快照（近 ${dates.length} 次）`,history),
    `同一快照范围内的手动确认｜收入 ${money(flow.income)}，支出 ${money(flow.expense)}，账户间转账 ${flow.transferCount} 笔，待核对或旧版未分类资金流 ${flow.unclassifiedCount+flow.legacyCount} 条。金额仅覆盖已核对记录。`,
    `投资归因｜可归因盈亏 ${p.gain==null?'暂无':money(p.gain)}，未归因变动 ${p.unknown} 条，已标记净转入 ${money(p.flows)}。`,
    list('账户与债务',state.accounts.map(a=>`- ${account(a.id)} ${kinds[a.kind]} ${money(a.balance)}${a.kind==='debt'?` / 年化 ${a.apr==null?'未知':a.apr+'%'} / 最低还款 ${money(a.minimum)}`:''}`)),
    list('近期收入分配计划',plans),
    `持仓｜${holdings.join(' | ')||'暂无'}${state.holdings.length>holdings.length?`，另有 ${state.holdings.length-holdings.length} 项`:''}。可用于配置分析的覆盖金额 ${money(ex.covered)}，需复核账户 ${ex.stale.length} 个。`,
    list('近期投资活动',state.records.slice(detailed?-12:-5).map(x=>`- ${x.date} ${account(x.accountId)} ${recordKinds[x.kind]} ${money(x.amount)}${aliases?'':` ${x.note}`}`)),
    list('目标',state.goals.map((g,i)=>{const progress=goalProgress(g,state);return `- ${label(g.name,`目标 ${i+1}`)} ${terms[g.term]} ${goalKinds[g.kind]} ${Math.floor(progress.percent)}%，${g.kind==='tasks'?`剩 ${progress.remaining} 项`:`剩 ${money(progress.remaining)}`}，${g.due?`期望 ${g.due}，`:''}${g.achievement?`曾于 ${today(new Date(g.achievement.at))} 达成`:'进行中'}`})),
    `待解决问题｜${question||'如何安排下一笔收入，并在保证流动性的前提下稳步推进财富目标？'}`,
    '请给出优先次序、金额依据、需确认的问题及可以调整的条件。'
  ].join('\n\n')
}
