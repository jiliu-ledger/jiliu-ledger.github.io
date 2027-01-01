import {assetReader} from './recognition.mjs'
import {empty,kinds,incomeKinds,goalKinds,terms,risks,recordKinds,keys,uid,today,time,cents,yuan,money,signedMoney,totals,goalProgress,awardGoals,snapshot,performance,exposure,planItems,makeBrief,sum} from './model.mjs'
import {openStore,readStore,writeStore,readStoreRevision,encode,decode,BACKUP_MAX_BYTES} from './store.mjs'
import {demo} from './demo.mjs'
import {goalTimeline,nextGoalStep,upcomingGoals,netChange} from './focus.mjs'
import {allocationOptions,duplicateReceipt,strategies,validateAllocation} from './planning.mjs'
import {flowKinds,attributeFlow,cashFlowSummary} from './ledger.mjs'
import {startOffline,checkForUpdate,reconsiderUpdate} from './offline.mjs'
import {formatUnits,parseUnits,tracked,portfolioCashLimit,setPortfolioCash,putPosition,setManualQuote,recordPositionTrade,applyMarketQuotes,positionTradeKinds} from './portfolio.mjs'
import {lookupSecurities,loadSecurityQuote,derivedSecurity,securityId,securityKinds,securityMarkets,quoteDescription,quoteIsOld} from './quotes.mjs'

import {activityViews} from './activity-ui.mjs'
import {dividendTotals,referenceIncome,positionCost,impliedUnitCost,spendingProjection,unlockCoverage} from './activity.mjs'
import {localBillDay} from './bills.mjs'

const $=(selector,root=document)=>root.querySelector(selector)
const view=$('#view'), dlg=$('#dialog')
const routes={home:['财富首页','home'],accounts:['资产账户','wallet'],goals:['目标','target'],assistant:['财富助手','spark']}
const icons={home:'<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3Z"/>',wallet:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 8h15m3 4h-5a2 2 0 000 4h5"/>',target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',spark:'<path d="m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2Z"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="m10 3-.8 2.5-2 .9-2.5-1-1.8 3.1L5 10v3l-2.1 1.6 1.8 3.1 2.5-1 2 .9.8 2.4h4l.8-2.4 2-.9 2.5 1 1.8-3.1L19 13v-3l2.1-1.5-1.8-3.1-2.5 1-2-.9L14 3Z"/>',plus:'<path d="M12 5v14M5 12h14"/>',refresh:'<path d="M20 8a8 8 0 1 0 0 8M20 3v5h-5"/>',trophy:'<path d="M8 3h8v8a4 4 0 0 1-8 0V3ZM8 6H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 3v5m-4 0h8"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',history:'<path d="M3 12a9 9 0 1 1 3 6.7M3 7v5h5m4-4v5l3 2"/>'}
const icon=name=>`<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name]??''}</svg>`
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const btn=(label,act,{id='',cls='secondary',glyph=''}={})=>`<button type="button" class="button ${cls}" data-action="${act}" data-id="${esc(id)}">${glyph?icon(glyph):''}${esc(label)}</button>`
const quiet=(label,action,id='')=>`<button type="button" class="quiet" data-action="${action}" data-id="${esc(id)}">${esc(label)}</button>`
const section=(title,body,action='',cls='')=>`<section class="card ${cls}"><div class="card-head"><h2>${title}</h2>${action}</div>${body}</section>`
const heading=(title,sub,action='')=>`<div class="page-head"><div><h1 tabindex="-1">${title}</h1><p>${esc(sub)}</p></div>${action}</div>`
const notice=message=>`<p class="notice">${esc(message)}</p>`
const row=(label,value,detail='')=>`<div class="row"><div><strong>${esc(label)}</strong>${detail?`<p class="small">${esc(detail)}</p>`:''}</div><strong class="right">${esc(value)}</strong></div>`
const dateTime=at=>new Date(at).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const monthDay=at=>new Date(at).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})
const ratio=(x,total)=>total?Math.round(x/total*1000)/10:0
const receiptLabels={salary:'月度工资',backpay:'集中补发',bonus:'一次性奖金',other:'其他收入',mixed:'工资、补发或奖金合并到账'}
const receiptType=p=>{
  if(!p.components)return p.kind
  const parts=Object.keys(receiptLabels).filter(k=>p.components[k]>0)
  return parts.length===1?parts[0]:'mixed'
}
const receiptTitle=p=>p.components?receiptLabels[receiptType(p)]:incomeKinds[p.kind]
const receiptDetails=p=>Object.keys(receiptLabels).filter(k=>p.components?.[k]>0).map(k=>`${receiptLabels[k]} ${money(p.components[k])}`).join(' · ')
const instruments={other:'未分类／其他',cash:'现金',bank:'银行存款',wealth:'理财',fund:'基金',stock:'股票',mixed:'综合投资账户',debt:'借款与分期'}
const invested=a=>a.kind==='invest'
const changeLabels={opening:'期初录入',unknown:'待核对',flow:'已核对资金流',market:'市值变化与留存分红'}
const changeLabel=c=>flowKinds[c.flowKind]??changeLabels[c.type]
let db=null, state=empty(), saved=null, readError='', offline='正在准备离线缓存', updateLabel='', appVersion='', page='home', tab='income', draft=null, busy=false, timer
let actionsInFlight=0
let pendingBackupAt=null
let quoteJob, quoteResults, quoteNotice='', lastQuoteAttempt=0, pendingQuotes=null, quoteTimer
let searchToken=0
let holdingsFilter='all', holdingsSort='value'
const versionText=()=>`积流${appVersion?` V${appVersion}`:''}${updateLabel?` · ${updateLabel}`:''}`
let historyLimit=20
let goalToOpen=null

function toast(message) {
  const el=$('#status')
  const parent=dlg.open?dlg:document.body
  if(el.parentElement!==parent)parent.append(el)
  el.textContent=message
  el.hidden=false
  clearTimeout(timer)
  timer=setTimeout(()=>{el.hidden=true},4500)
}
function updateTheme() {
  if (state.settings.theme==='auto') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme=state.settings.theme
  const dark=state.settings.theme==='dark'||(state.settings.theme==='auto'&&matchMedia('(prefers-color-scheme:dark)').matches)
  $('meta[name="theme-color"]').content=dark?'#101b17':'#f3f6f4'
}
async function commit(mutate,message,{award=false,renderAfter=true}={}) {
  if (busy) throw Error('正在保存，请稍候。')
  busy=true
  try {
    const next=structuredClone(state)
    if(await mutate(next)===false)return false
    const now=time()
    const wasCovered=state.activity.coverage.filter(c=>c.hit).length
    unlockCoverage(next,now)
    const coverageWon=next.activity.coverage.filter(c=>c.hit).length>wasCovered
    const achievements=award?awardGoals(next,now):[]
    next.rev=state.rev+1
    if (!saved) {
      if (!db || readError) throw Error('本地存储当前不可写。请检查浏览器存储设置或先恢复备份。')
      await writeStore(db,next,state.rev)
    }
    state=next
    if (renderAfter) render()
    if (achievements.length) toast(`已获得成就 · ${achievements.join('、')}`)
    else if(coverageWon)toast('生活目标已点亮')
    else if (message) toast(message)
    return true
  } finally { busy=false;reconsiderUpdate() }
}

function chart() {
  const canvas=$('#chart')
  if (!canvas) return
  const data=state.snapshots.slice(-24).map(x=>x.totals.net)
  const width=canvas.clientWidth, height=canvas.clientHeight
  if (!width || !height) return
  const scale=Math.min(devicePixelRatio||1,3)
  canvas.width=width*scale; canvas.height=height*scale
  const ctx=canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(scale,scale)
  const min=Math.min(...data), span=Math.max(1,Math.max(...data)-min)
  const points=data.map((n,i)=>[8+i*(width-16)/(data.length-1),span===1?height/2:height-16-(n-min)/span*(height-32)])
  for(let y=height/4;y<height;y+=height/4){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.strokeStyle='#ffffff1c';ctx.stroke()}
  const trace=()=>{ctx.moveTo(...points[0]); for(const point of points.slice(1))ctx.lineTo(...point)}
  const fill=ctx.createLinearGradient(0,0,0,height)
  fill.addColorStop(0,'#beec9d55');fill.addColorStop(1,'#beec9d00')
  ctx.beginPath();trace();ctx.lineTo(points.at(-1)[0],height);ctx.lineTo(points[0][0],height);ctx.closePath();ctx.fillStyle=fill;ctx.fill()
  ctx.beginPath();trace();ctx.strokeStyle='#c5ed9e';ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.stroke()
  ctx.beginPath();ctx.arc(...points.at(-1),4,0,2*Math.PI);ctx.fillStyle='#defac2';ctx.fill()
}

function allocationCard(t) {
  const categories=['daily','emergency','short','invest']
  if(!state.accounts.length)return section('资产配置','<p class="small">添加账户后，查看各类资金的余额和占比。</p>')
  return section('资产配置',`<div class="stripe" aria-hidden="true">${categories.filter(k=>t[k]).map(k=>`<progress class="${k}" value="1" max="1" data-width="${t[k]/t.assets}"></progress>`).join('')}</div>${categories.map(k=>`<div class="row"><span><i class="dot ${k}"></i>${kinds[k]}</span><strong>${money(t[k])} <small>${ratio(t[k],t.assets)}%</small></strong></div>`).join('')}`, '', 'allocation')
}
function nextFocus() {
  const [focus]=upcomingGoals(state)
  if(!focus) {
    const followup=state.notes.filter(n=>n.kind==='plan'&&!n.completedAt&&n.reviewOn&&n.reviewOn<=today()).sort((a,b)=>a.reviewOn.localeCompare(b.reviewOn))[0]
    if(followup)return section('下一步',`<h3 class="break">${esc(followup.title)}</h3><p class="small">财富计划已到复盘日期 · ${esc(followup.reviewOn)}</p><div class="space">${btn('打开财富计划','review-note',{id:followup.id})}</div>`,'','focus-card')
    const hasGoals=state.goals.length>0
    const label=hasGoals?'设下一个目标':'创建目标'
    const body=state.accounts.length?'从一笔应急金或一个个人计划开始。':'先添加常用账户，也可以从一个个人计划开始。'
    return section('下一步',`<p class="muted">${hasGoals?'当前目标都已达标。':body}</p><div class="wrap space">${btn(label,'goal',{glyph:'plus'})}${state.accounts.length?quiet('分配收入','income'):''}</div>`,'','focus-card')
  }
  const {goal,progress,near,days}=focus
  const step=nextGoalStep(goal,progress)
  const hint=near?(goal.kind==='tasks'?'仅剩一步':'按当前计划约一个月内'):days>=0&&days<=30?'本月计划':null
  const gap=goal.kind==='tasks'?`${progress.remaining} 项待完成`:`还差 ${money(progress.remaining)}`
  return section('下一步',`<div class="between focus-title"><h3 class="break">${esc(goal.name)}</h3>${hint?`<span class="pill focus-pill">${esc(hint)}</span>`:''}</div><div class="between focus-progress"><strong>${Math.floor(progress.percent)}%</strong><span>${esc(gap)}</span></div><progress class="goal-bar" max="100" value="${progress.percent}" aria-label="${esc(goal.name)}当前进度"></progress><p class="small">${esc(goalTimeline(goal,progress))}</p><p class="step-copy">${esc(step.text)}</p><div class="wrap">${btn(step.label,step.action,{id:step.id??goal.id})}${step.action!=='income'?quiet('分配收入','income'):''}</div>`,`<a class="quiet" href="#goals">全部目标</a>`,'focus-card')
}

function home() {
  const t=totals(state.accounts), last=state.snapshots.at(-1), recent=state.snapshots.slice(-24), p=performance(state.snapshots)
  const has=state.accounts.length, prior=state.snapshots.at(-2), period=netChange(state,30)
  const movement=period?`较 ${monthDay(period.from)} ${signedMoney(period.delta)}`:last&&prior?`较上次 ${signedMoney(last.totals.net-prior.totals.net)}`:''
  const hero=`<section class="hero" aria-label="净资产总览"><div class="hero-top"><div><p class="muted">当前净资产</p><p class="big">${has?money(t.net):'—'}</p><small>${last?`更新于 ${dateTime(last.at)}`:'添加第一个账户后开始记录'}</small></div>${btn(has?'更新余额':'添加账户',has?'balances':'account',{cls:'',glyph:has?'refresh':'plus'})}</div>${recent.length>1?`<canvas class="chart" id="chart" role="img" aria-label="最近 ${recent.length} 次净资产，由 ${money(recent[0].totals.net)} 变为 ${money(t.net)}"></canvas><div class="chart-labels"><span>${monthDay(recent[0].at)}</span><span>${esc(movement)}</span><span>${monthDay(last.at)}</span></div>`:''}<div class="metrics">${[['现金',t.cash],['投资',t.invest],['负债',t.debt]].map(([k,n])=>`<div><small>${k}</small><strong>${has?money(n):'—'}</strong></div>`).join('')}</div></section>`
  const achievement=state.goals.flatMap(g=>g.achievement?[g.achievement]:[]).sort((a,b)=>b.at.localeCompare(a.at))[0]
  const celebration=achievement?`<div class="card achievement-strip"><span class="medal">${icon('trophy')}</span><div><p class="small">最近达成 · ${monthDay(achievement.at)}</p><h3 class="break">${esc(achievement.name)}</h3></div><a href="#goals" class="quiet">成就</a></div>`:''
  const returns=section('投资变化',p.gain!=null||p.unknown?row(p.complete?'累计已核对盈亏':'仅已核对部分',p.gain==null?'待核对':signedMoney(p.gain),`${p.unknown?`${p.unknown} 条待核对 · `:''}已确认净转入 ${signedMoney(p.flows)}`):'<p class="small">记录投资余额后，可查看已核对的本金流动和盈亏。</p>',quiet('余额历史','history'))
  const starter=!has&&!saved?section('快速体验','<p class="small">先用虚构账户体验更新余额、目标和收入分配。</p><div class="space">'+btn('体验演示','demo')+'</div>'):''
  const dueDividend=state.activity.dividends.some(d=>['announced','review'].includes(d.status)&&d.pay<=today(new Date(Date.now()+7*86400000)))
  const markStatus=state.holdings.some(h=>h.position?.quantity)?`<div class="wrap space">${quiet('刷新行情','quote-refresh')}<span class="small" data-market-status role="status">${esc(quoteNotice)}</span></div>`:''
  const backup=has&&!saved&&(!state.lastBackup||Date.now()-Date.parse(state.lastBackup)>14*86400000)?`<div class="space notice between"><span>给这台设备的账本留一份完整备份。</span>${quiet('打开备份','settings')}</div>`:''
  return heading('财富首页','')+`<div class="cols home-cols"><div class="stack">${hero}${markStatus}<div class="wrap">${quiet(activity.pending().length?`账单收件箱 · ${activity.pending().length}`:'账单收件箱','open-bills')}${quiet('导入捷径账单','bill-quick')}${state.holdings.some(h=>h.position)?quiet(dueDividend?'有分红待核对':'分红与生活目标','dividend-panel'):''}</div>${nextFocus()}${celebration}</div><div class="stack">${allocationCard(t)}${returns}${starter}</div></div><div class="quick-status small" id="offline-status"><span></span><span>${esc(offline)} · 本机数据</span></div>${backup}`
}

const holdingType=h=>h.position?.security.kind??'manual'
const returnPct=h=>h.position?.cost>0&&h.value!==null?100*(h.value-h.position.cost)/h.position.cost:null
const rate=x=>x===null?'待补':x.toLocaleString('zh-CN',{maximumFractionDigits:2})+'%'
const amountPart=(label,value)=>`<div><small>${esc(label)}</small><b>${esc(value)}</b></div>`

function holdingRows() {
  const matching=h=>holdingsFilter==='all'||holdingsFilter==='fund'&&['fund','qdii'].includes(holdingType(h))||holdingType(h)===holdingsFilter
  const ordering=h=>holdingsSort==='return'?returnPct(h):holdingsSort==='dividend'?referenceIncome(state,h)?.annual:h.value
  return [...state.holdings].filter(matching).sort((a,b)=>(ordering(b)??-Infinity)-(ordering(a)??-Infinity)).map(h=>{
    const position=h.position
    const a=state.accounts.find(a=>a.id===h.accountId)
    if(!position)return `<article class="holding-card"><div class="holding-top"><div class="holding-identity"><h3>${esc(h.name)}</h3><small>手工市值 · ${esc(h.category)}</small></div><div class="holding-value"><small>当前市值</small><strong class="cash-figure">${money(h.value)}</strong></div></div><div class="holding-actions">${quiet('编辑','holding',h.id)}${quiet('关联证券','security-add',h.id)}</div></article>`
    const {security,quantity,cost,quote}=position, reference=referenceIncome(state,h)
    const profit=h.value==null?null:h.value-cost
    const pending=state.activity.pendingFunds.filter(x=>x.holdingId===h.id&&!x.done)
    const status=quoteResults?.get(securityId(security))||(quoteIsOld(quote,security)?'日期较早，沿用最近有效估值':'')
    const note=[quoteDescription(quote),status,!tracked(a)?'账户采用手填总额':''].filter(Boolean).join(' · ')
    return `<article class="holding-card"><div class="holding-top"><div class="holding-identity"><h3>${esc(h.name)}</h3><small>${security.code} · ${securityKinds[security.kind]}${quantity?'':' · 已清仓'}</small></div><div class="holding-value"><small>当前市值</small><strong class="cash-figure">${money(h.value)}</strong></div></div><div class="holding-core">${amountPart('股数／份额',formatUnits(quantity))}${amountPart('单位成本',quantity?'¥'+formatUnits(impliedUnitCost(cost,quantity)):'待补')}${amountPart(security.market==='fund'?'单位净值':'最新价格',quote?.price?'¥'+formatUnits(quote.price):'待补')}${amountPart('持仓盈亏',profit===null?'待补':signedMoney(profit))}</div><details class="holding-more"><summary>收益率与分红</summary><div class="holding-secondary">${amountPart('持仓收益率',rate(returnPct(h)))}${amountPart('参考股息率',rate(reference?.yieldPct??null))}${amountPart('参考年度分红',money(reference?.annual))}</div></details><div class="holding-actions">${quiet('编辑','position-edit',h.id)}${quiet('记录','position-trade',h.id)}${quiet('分红','dividend-add',h.id)}</div>${pending.map(item=>`<div class="pending-fund">${row('待确认份额',money(item.amount),item.placed)}${quiet('已确认份额','fund-confirm',item.id)}</div>`).join('')}<details class="holding-more"><summary>行情与账户详情</summary><p class="small holding-detail-note">${esc(note)}</p><p class="small holding-detail-note">${esc(a?.name??'')} · 总成本 ${money(cost)}</p><div class="wrap">${quiet('录入价格','quote-manual',h.id)}${quiet('录入参考分红','dividend-reference',h.id)}${security.kind==='stock'?quiet('查分红公告','dividend-lookup',h.id):''}${security.market==='fund'?quiet('记录待确认基金','fund-pending',h.id):''}</div></details></article>`
  }).join('')
}

function accounts() {
  const groups=Object.entries(kinds).map(([kind,name])=>{
    const list=state.accounts.filter(a=>a.kind===kind)
    return list.length ? section(name,list.map(a=>`<div class="row"><div><h3 class="break">${esc(a.name)}</h3>${kind==='debt'?`<small>年化 ${a.apr==null?'待填':a.apr+'%'} · 最低还款 ${money(a.minimum)}</small>`:tracked(a)?`<small>现金 ${money(a.portfolioCash)} · 持仓 ${money(a.balance-a.portfolioCash)}</small>`:a.instrument?`<small>${esc(instruments[a.instrument])}</small>`:''}</div><div class="right"><strong>${money(a.balance)}</strong>${quiet('编辑','account',a.id)}</div></div>`).join('')) : ''
  }).join('')
  const ex=exposure(state), investments=state.accounts.some(a=>a.kind==='invest')
  const positions=holdingRows()
  const dividends=dividendTotals(state)
  const valued=state.holdings.filter(h=>h.position&&h.value!==null)
  const gain=valued.length?sum(valued.map(h=>h.value-h.position.cost+h.position.realized)):null
  const marketTotal=state.holdings.some(h=>h.value!==null)?sum(state.holdings.map(h=>h.value??0)):null
  const portfolioTop=`<div class="metrics cash-metrics"><div><small>投资总市值</small><strong>${money(marketTotal)}</strong></div><div><small>持仓盈亏合计</small><strong>${money(gain)}</strong></div><div><small>累计现金分红</small><strong>${money(dividends.lifetime)}</strong></div></div>`
  const filters=`<div class="holding-filters">${select('holdingsType','持仓类型',{all:'全部',stock:'A 股',etf:'场内 ETF',fund:'场外基金及 QDII',manual:'手工持仓'},holdingsFilter)}${select('holdingsOrder','排序',{value:'市值',return:'收益率',dividend:'年度参考分红'},holdingsSort)}</div>`
  const records=state.records.slice().reverse().map(r=>row(`${r.date} · ${recordKinds[r.kind]}`,r.amount==null?'':money(r.amount),`${state.accounts.find(a=>a.id===r.accountId)?.name??''}${r.note?' · '+r.note:''}`)).join('')
  const holdingActions=investments?`<div class="wrap">${btn('添加证券或基金','security-add',{glyph:'plus',cls:''})}${quiet('手工持仓','holding')}${quiet('分红日历','dividend-panel')}${state.holdings.some(h=>h.position?.quantity)?quiet('刷新行情','quote-refresh'):''}</div>`:''
  return heading('资产账户','按用途分开存放，在这里一起更新',btn('添加账户','account',{glyph:'plus',cls:''}))+`<div class="wrap subbar">${btn('截图更新资产','read-assets',{cls:''})}${reader.canUndo()?quiet('撤销本次更新','undo-assets'):''}${btn('批量更新余额','balances',{glyph:'refresh'})}${state.accounts.length>1?btn('账户间转账','transfer'):''}${btn('余额历史','history',{glyph:'history'})}</div><div class="cols"><div class="stack">${groups||section('你的账户','<div class="empty"><p class="muted">从一张银行卡开始。账户名称可用简称。</p></div>')}</div><div class="stack">${allocationCard(totals(state.accounts))}${section('持仓',holdingActions+portfolioTop+filters+`<p class="small" data-market-status role="status">${esc(quoteNotice)}</p>`+(positions||'<p class="small">可按代码或名称添加，也可手工估值。</p>'))}${investments?section('投资记录',`<p class="small">从持仓点「记变动」会同步份额。单独添加的记录用于备查。</p>${records?`<details><summary>查看 ${state.records.length} 条记录</summary>${records}</details>`:''}`,quiet('添加记录','record')):''}${ex.stale.length?notice(`以下账户持仓估值待核对 · ${ex.stale.join('、')}`):''}</div></div>`
}

function goalCard(g,compact=false) {
  const p=goalProgress(g,state)
  const value=g.kind==='tasks'?`${p.current} / ${p.target} 项`:`${money(p.current)} / ${money(p.target)}`
  const remain=g.kind==='tasks'?`剩 ${p.remaining} 项`:`还差 ${money(p.remaining)}`
  const explanation=goalTimeline(g,p)
  return `<div class="goal" data-goal-panel="${esc(g.id)}" tabindex="-1"><div class="between"><div><h3 class="break">${esc(g.name)}</h3><small>${terms[g.term]} · ${goalKinds[g.kind]}${g.priority?' · 优先':''}</small></div>${compact?`<span class="pill">${Math.floor(p.percent)}%</span>`:quiet('编辑','goal',g.id)}</div><progress class="goal-bar" max="100" value="${p.percent}" aria-label="${esc(g.name)}当前进度"></progress><div class="between small"><span>${value}</span><span>${p.remaining?remain:'已达标'}</span></div>${compact?'':`<p class="small tiny-gap">${g.due&&p.eta?`期望 ${esc(g.due)} · `:''}${esc(explanation)}</p>${g.achievement?`<p class="small positive">首次达成 ${dateTime(g.achievement.at)}</p>`:''}${g.kind==='tasks'?`<details class="task-list"><summary>${p.remaining?`任务清单 · 剩 ${p.remaining} 项`:'查看任务清单'}</summary>${g.tasks.map(task=>`<label class="check"><input type="checkbox" data-task="${esc(task.id)}" data-goal="${esc(g.id)}" ${task.done?'checked':''}>${esc(task.name)}</label>`).join('')}</details>`:''}`}</div>`
}
function goals() {
  const achievements=state.goals.filter(g=>g.achievement).map(g=>g.achievement).sort((a,b)=>b.at.localeCompare(a.at))
  const ranked=new Map(upcomingGoals(state).map(({goal},i)=>[goal.id,i]))
  const cards=Object.keys(terms).map(term=>{
    const list=state.goals.filter(g=>g.term===term).sort((a,b)=>(ranked.get(a.id)??Infinity)-(ranked.get(b.id)??Infinity))
    return list.length?section(`${terms[term]}目标`,list.map(g=>goalCard(g)).join('')):''
  }).join('')
  return heading('目标与成就','当前进度与首次达成记录',btn('新建目标','goal',{glyph:'plus',cls:''}))+`<div class="cols"><div class="stack">${cards||section('从一个目标开始','<p class="small">可以按净资产、应急储备、还债或个人任务来设定。</p><div class="wrap space">'+btn('5 万元净资产','preset',{id:'50000'})+btn('10 万元净资产','preset',{id:'100000'})+'</div>')}</div>${section('成就记录',achievements.length?achievements.map(a=>`<div class="row"><div class="row-label"><span class="medal">${icon('trophy')}</span><div><h3 class="break">${esc(a.name)}</h3><small>${dateTime(a.at)} · ${a.kind==='tasks'?`${a.target} 项任务`:money(a.target)}</small></div></div><span class="pill">已达成</span></div>`).join(''):'<p class="small">完成第一个目标后，首次达成的时间和金额会留在这里。</p>')}</div>`
}

function analysis() {
  const t=totals(state.accounts), s=state.settings, ex=exposure(state)
  const reserve=s.monthly>0?`${(t.emergency/s.monthly).toFixed(1)} 个月`:'待补齐生活费'
  const debts=state.accounts.filter(a=>a.kind==='debt'&&a.balance>0).sort((a,b)=>(b.apr??-1)-(a.apr??-1))
  const biggest=ex.positions[0], market=ex.categories[0]
  const observations=[]
  if (!state.accounts.length) observations.push('先录入现金、投资与负债账户，再查看流动性与风险。')
  if (s.monthly==null||s.due==null) observations.push('请补充每月必要生活费和近期用款。')
  if (s.monthly>0&&t.emergency<s.monthly*s.emergencyMonths) observations.push(`应急储备距设定目标差 ${money(s.monthly*s.emergencyMonths-t.emergency)}。有闲余时可先补足。`)
  if (s.due>t.short+t.daily) observations.push(`录入的近期用款超出日常现金与短期储蓄 ${money(s.due-t.short-t.daily)}。优先核对日期及资金来源。`)
  if (t.assets&&s.targetInvest!=null&&t.invest/t.assets*100>s.targetInvest) observations.push(`投资占资产 ${ratio(t.invest,t.assets)}%，高于自设 ${s.targetInvest}%。可先评估新增资金用途和减仓成本。`)
  if (debts[0]?.apr!=null&&debts[0].apr>=s.highApr) observations.push(`「${debts[0].name}」的填报年化 ${debts[0].apr}% 达到成本阈值。比较提前还款费用及现金缺口。`)
  if (debts.some(a=>a.apr==null||a.minimum==null)) observations.push('部分负债缺少年化或最低还款金额，暂无法完整比较借款成本。')
  if (t.invest && ex.covered<t.invest) observations.push('持仓覆盖不完整。类别与单一持仓占比按投资余额给出已录入部分的下限。')
  if (ex.stale.length) observations.push(`以下持仓已滞后或合计超出对应账户余额：${ex.stale.join('、')}。更新估值后纳入分析。`)
  if (biggest && ex.total && biggest.value/ex.total>=.3) observations.push(`「${biggest.name}」至少占投资 ${ratio(biggest.value,ex.total)}%。可核对单一标的及底层资产重叠。`)
  if (market && ex.total && market[1]/ex.total>=.5) observations.push(`「${market[0]}」至少占投资 ${ratio(market[1],ex.total)}%。可评估同类市场或汇率风险。`)
  if (s.risk==='unknown') observations.push('风险偏好待补齐。')
  return `<div class="cols even">${section('流动性与成本',row('日常现金与短期储蓄',money(t.daily+t.short))+row('应急覆盖',reserve)+row('投资占总资产',t.assets?`${ratio(t.invest,t.assets)}%`:'暂无')+debts.map(a=>row(a.name,a.apr==null?'待录入年化':`${a.apr}%`,`待偿 ${money(a.balance)} · 最低还款 ${money(a.minimum)}`)).join(''),quiet('编辑财务参数','profile'))}<div class="stack">${section('配置与风险',`<p class="small">持仓覆盖 ${money(ex.covered)} / ${money(t.invest)}。根据当前可用估值计算。</p>${ex.categories.map(([name,v])=>row(name,`${ratio(v,ex.total)}%`,money(v))).join('')}${biggest?row('最大已录入单一持仓',`${ratio(biggest.value,ex.total)}%`,biggest.name):''}<div class="space">${observations.map(notice).join('')||'<p class="small">按已填参数未触发额外提醒，可定期复核。</p>'}</div>`)}${section('个人投资策略',`<p class="allocate-note">${esc(s.strategy)||'可以记录关注的品类、仓位上限和复盘规则。'}</p>`,quiet('修改','profile'))}</div></div>`
}

function confirmedPlans() {
  return state.plans.slice().reverse().map(p=>{
    const included=p.includedAmount??(p.included?p.amount:0)
    const parts=receiptDetails(p)
    return `<details><summary>${esc(p.date)} · ${esc(receiptTitle(p))} · ${money(p.amount)}</summary>${parts?`<p class="small">${esc(parts)}</p>`:''}<p class="small">生成时日常现金已含 ${money(included)}${p.strategyId?` · ${esc(strategies[p.strategyId]?.name??'')}`:''}${p.reference?` · ${esc(p.reference)}`:''}</p>${keys.filter(k=>p.items[k].amount).map(k=>row(planItems[k],money(p.items[k].amount),p.items[k].why)).join('')}${p.warnings.map(notice).join('')}<div class="wrap">${quiet('核对收款标识','receipt-reference',p.id)}</div></details>`
  }).join('')
}

function savedAdvice(kind) {
  return state.notes.filter(n=>(n.kind??'analysis')===kind).slice().reverse().map(n=>{
    const status=n.completedAt?'已复盘':n.reviewOn?`复盘 ${n.reviewOn}`:''
    return `<details><summary class="break">${esc(n.title)}${status?` <span class="small">${esc(status)}</span>`:''}</summary><p class="allocate-note">${esc(n.text)}</p><div class="wrap">${quiet('编辑','note-edit',n.id)}${n.kind==='plan'&&!n.completedAt?quiet('标为已复盘','complete-note',n.id):''}</div></details>`
  }).join('')
}

function assistant() {
  const tabs=[['income','收入分配'],['bills','账单收件箱'],['risk','配置与风险'],['gpt','GPT 协作']]
  let content
  if(tab==='bills')content=activity.billsPage()
  else if (tab==='risk') content=analysis()
  else if (tab==='gpt') content=`<div class="cols even">${section('生成分析材料','<p class="muted">一键整理账本。预览后复制到 ChatGPT Go，或交给你选择的工具。</p><div class="space">'+btn('生成分析材料','brief',{cls:'',glyph:'spark'})+'</div>')}<div class="stack">${section('财富计划',savedAdvice('plan')||'<p class="small">记录已确认的计划，可加一个复盘日期。</p>',quiet('保存计划','note-plan'))}${section('分析结论',savedAdvice('analysis')||'<p class="small">把值得保留的分析粘贴回来，方便之后查阅。</p>',quiet('保存建议','note'))}</div></div>`
  else {
    const s=state.settings, t=totals(state.accounts)
    const plans=confirmedPlans()
    content=`<div class="cols even"><div class="stack">${section('分配这笔收入','<p class="muted">录入工资、奖金或其他收入，根据现有资金和支出缺口生成金额。确认后保存计划。</p><div class="space">'+btn('输入本次收入','income',{cls:'',glyph:'plus'})+'</div>')}${section('已确认方案',plans||'<p class="small">保存的方案会显示在这里。</p>')}</div>${section('分配依据',row('日常现金',state.accounts.length?money(t.daily):'待录入')+row('每月必要生活费',money(spendingProjection(state)?.estimate??s.monthly),spendingProjection(state)?'来自已完整核对的三个月账单':'财务参数中的手工值')+row('近期用款',money(s.due))+row('应急储备目标',`${s.emergencyMonths} 个月`)+row('风险偏好',risks[s.risk]),quiet('编辑参数','profile'))}</div>`
  }
  return heading('财富助手','本地规则、财务参数与 GPT 协作')+`<div class="subbar" role="group" aria-label="财富助手功能">${tabs.map(([key,label])=>`<button type="button" class="button secondary" aria-pressed="${tab===key}" data-action="assistant-tab" data-id="${key}">${label}</button>`).join('')}</div>`+content
}

function render() {
  $('#demo-banner').hidden=!saved
  updateTheme()
  $('#navigation').innerHTML=Object.entries(routes).map(([key,[label,glyph]])=>`<a href="#${key}" ${key===page?'aria-current="page"':''}>${icon(glyph)}${label}</a>`).join('')
  const error=readError&&!saved?`<div class="space">${notice(readError)}</div>`:''
  view.innerHTML=error+({home,accounts,goals,assistant}[page])()
  for (const el of view.querySelectorAll('[data-width]')) el.style.flexGrow=el.dataset.width
  requestAnimationFrame(chart)
}

function navigate(focus=false) {
  const next=location.hash.slice(1)
  page=Object.hasOwn(routes,next)?next:'home'
  render()
  if(focus){scrollTo(0,0);view.querySelector('h1')?.focus({preventScroll:true})}
  if(page==='goals'&&goalToOpen){
    const panel=$(`[data-goal-panel="${CSS.escape(goalToOpen)}"]`,view)
    goalToOpen=null
    if(panel){const tasks=$('details',panel);if(tasks)tasks.open=true;panel.scrollIntoView({block:'center'});panel.focus({preventScroll:true})}
  }
}

const input=(name,label,value='',options={})=>`<label class="field">${label}<input name="${name}" type="${options.type??'text'}" value="${esc(value)}" ${options.decimal?'inputmode="decimal" autocomplete="off"':''} ${options.required?'required':''} ${options.max?`maxlength="${options.max}"`:''} ${options.readonly?'readonly':''}>${options.hint?`<small>${options.hint}</small>`:''}</label>`
const amount=(name,label,value,options={})=>input(name,label,yuan(value),{decimal:true,max:17,...options})
const select=(name,label,options,value)=>`<label class="field">${label}<select name="${name}">${Object.entries(options).map(([k,v])=>`<option value="${esc(k)}" ${value===k?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`
const area=(name,label,value='',max=4000,cls='')=>`<label class="field">${label}<textarea name="${name}" maxlength="${max}" class="${cls}">${esc(value)}</textarea></label>`
const grid=(...parts)=>`<div class="fields two">${parts.join('')}</div>`
const named=(value,label)=>{ const v=value?.trim(); if(!v) throw Error(`请填写${label}。`); return v }
const optionAccounts=(predicate=()=>true)=>Object.fromEntries(state.accounts.filter(predicate).map(a=>[a.id,a.name]))
function percent(value,max=100,optional=true) {
  if (!value.trim()&&optional) return null
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())||Number(value)>max) throw Error(`请输入 0 至 ${max} 之间的百分比，最多两位小数。`)
  return Number(value)
}
function modal(title,body,save=null,label='保存') {
  const status=$('#status')
  if(status.parentElement===dlg)document.body.append(status)
  dlg.innerHTML=`<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2><button type="button" class="quiet" data-action="close" aria-label="关闭">${icon('x')}</button></div><div class="body">${save?`<form class="fields">${body}<p class="form-error" role="alert" id="form-error"></p><div class="form-actions"><button type="submit" class="button wide">${esc(label)}</button></div></form>`:body}</div>`
  if (!dlg.open) dlg.showModal()
  if(!status.hidden)dlg.append(status)
  dlg.scrollTop=0
  if (save) $('form',dlg).onsubmit=async event=>{
    event.preventDefault()
    const form=event.currentTarget, error=$('#form-error',form), button=$('button[type=submit]',form)
    button.disabled=true;error.textContent=''
    try { await save(Object.fromEntries(new FormData(form)),form) }
    catch(e) { error.textContent=e.message; error.scrollIntoView({block:'nearest'}) }
    finally {button.disabled=false}
  }
}
const close=()=>{if(dlg.open)dlg.close()}
const finished=()=>close()

function accountForm(id) {
  const a=state.accounts.find(a=>a.id===id)
  const selected=a?.kind??(id==='new-invest'?'invest':'daily')
  const basic=`${input('name','账户名称',a?.name,{max:80,required:true,hint:'例如工资卡、证券账户、车贷'})}${a?`<p class="small">${kinds[a.kind]} · 当前余额 ${money(a.balance)}</p>`:grid(select('kind','资金用途',kinds,selected),amount('balance','当前余额（元）',null,{required:true}))}`
  const debt=`<div id="debt-fields" ${selected==='debt'?'':'hidden'}>${grid(input('apr','借款年化成本（%）',a?.apr??'',{decimal:true,max:7}),amount('minimum','最低月还款（元）',a?.minimum))}<small>可留空待补；明确为零时填写 0。</small></div>`
  const series=select('instrument','账户种类（选填）',instruments,a?.instrument??'other')
  modal(a?'编辑账户':'添加账户',basic+debt+`<details class="form-chunk" ${a?.instrument&&a.instrument!=='other'?'open':''}><summary>账户种类</summary>${series}</details>`+(a?`<div class="wrap space">${btn(tracked(a)?'更新账户现金':'更新此账户余额','balance-one',{id:a.id})}${a.kind==='invest'&&!tracked(a)?quiet('用持仓计算余额','portfolio-enable',a.id):''}</div>`:''),async f=>{
    const name=named(f.name,'账户名称'), kind=a?.kind??f.kind
    const apr=kind==='debt'?percent(f.apr,300):null
    const minimum=kind==='debt'?cents(f.minimum,{optional:true}):null
    const instrument=kind==='debt'?'debt':f.instrument
    const at=time(), balance=a?.balance??cents(f.balance)
    await commit(next=>{
      if (a) Object.assign(next.accounts.find(x=>x.id===id),{name,apr,minimum,instrument})
      else {
        const old=[...next.accounts]
        next.accounts.push({id:uid(),name,kind,balance,apr,minimum,instrument,balanceAt:at})
        snapshot(next,old,{},at)
      }
    },a?'账户已更新':'账户和期初快照已保存',{award:true})
    finished()
  })
  if (!a) $('[name=kind]',dlg).onchange=e=>{$('#debt-fields',dlg).hidden=e.target.value!=='debt'}
}

function flowFields(account,suffix='',change) {
  if(account.kind==='debt')return ''
  const investment=invested(account)
  const choices=investment?{unknown:'待核对',flow:'已核对净转入转出',market:'仅市值变化／分红留在账户'}:{unknown:'待核对',income:'已确认收入',expense:'已确认支出',flow:'其他已核对资金流'}
  const type=change?.flowKind==='income'||change?.flowKind==='expense'?change.flowKind:change?.type??'unknown'
  const value=['income','expense'].includes(type)?Math.abs(change.flow):change?.flow
  const name=`type${suffix}`
  return `<div class="fields attribution">${select(name,'已核对的资金变动',choices,type)}<div data-flow="${esc(suffix)}" ${['unknown','market'].includes(type)?'hidden':''}>${amount(`flow${suffix}`,'发生金额（元）',value,{hint:investment?'净转入填正数，净转出填负数。转到现金账户的分红也计入净转出。':'收入或支出填正数。其他资金流转入填正数、转出填负数。'})}</div></div>`
}

function readFlow(form,suffix='',account) {
  const choice=form[`type${suffix}`]??'unknown'
  if(choice==='market'||choice==='unknown')return {type:choice}
  const flow=cents(form[`flow${suffix}`],{signed:choice==='flow'})
  if(!flow)throw Error('有资金变动时，请填写非零金额。')
  if(choice==='income'||choice==='expense') return {type:'flow',flow:choice==='expense'?-flow:flow,flowKind:choice}
  return {type:'flow',flow,...(invested(account)?{flowKind:'principal'}:{})}
}

function bindFlow(suffix) {
  const type=$(`[name="type${suffix}"]`,dlg)
  if(type)type.onchange=()=>{ $(`[data-flow="${suffix}"]`,dlg).hidden=['unknown','market'].includes(type.value) }
}

function balances(id) {
  const list=id?state.accounts.filter(a=>a.id===id):state.accounts
  if (!list.length) {accountForm();return}
  const fields=list.map((a,i)=>`<div class="balance-row"><h3 class="break">${esc(a.name)} <small>${kinds[a.kind]}</small></h3>${amount(`balance_${i}`,tracked(a)?'未投资现金（元）':'当前余额（元）',portfolioCashLimit(a),{required:true})}${tracked(a)?'<p class="small">持仓市值另行合计。</p>':''}${a.kind!=='debt'?`<details><summary>${invested(a)?'标记本金和盈亏':'标记收入或支出'}（选填）</summary>${flowFields(a,`_${i}`)}</details>`:''}</div>`).join('')
  modal(id?'更新余额':'批量更新余额',`<p class="small">直接改余额即可。已核对的资金变动可以展开标记，也可以之后补。</p>${quiet('改用截图更新资产','read-assets')}${fields}${list.length>1?'<label class="check"><input type="checkbox" name="allChecked">我也核对过表内其余余额</label>':''}`,async f=>{
    const changes=list.map((a,i)=>{
      const balance=cents(f[`balance_${i}`]), attribution=readFlow(f,`_${i}`,a)
      return {id:a.id,balance,attribution,changed:balance!==portfolioCashLimit(a)||Boolean(attribution.flow)}
    })
    const changed=changes.some(c=>c.changed)
    const confirmed=Boolean(id||f.allChecked)
    if (!changed&&!confirmed) {close();toast('余额与资金流未发生变化');return}
    const at=time()
    await commit(next=>{
      const before=structuredClone(next.accounts)
      const reasons=Object.create(null)
      for (const c of changes) {
        const account=next.accounts.find(a=>a.id===c.id)
        if(confirmed||c.changed)account.reviewedAt=at
        if(tracked(account))setPortfolioCash(next,account.id,c.balance,at)
        else {
          if(account.balance!==c.balance)account.balanceAt=at
          account.balance=c.balance
        }
        if(c.changed)reasons[c.id]=c.attribution
      }
      snapshot(next,before,reasons,at)
    },changed?'余额与历史快照已保存':'余额已核对',{award:changed})
    finished()
  },'保存余额')
  list.forEach((a,i)=>bindFlow(`_${i}`))
}

function transfer() {
  const sources=optionAccounts(a=>a.kind!=='debt'), destinations=optionAccounts()
  if (!Object.keys(sources).length) {toast('先添加一个资金账户');return}
  const source=Object.keys(sources)[0], dest=Object.keys(destinations).find(k=>k!==source)
  modal('记录账户间转账',`<p class="small">记录已经实际完成的转账或还款。两端余额会一起调整，涉及投资时会记录资金流。</p>${grid(select('from','转出账户',sources,source),select('to','转入／还款账户',destinations,dest))}${amount('amount','实际到账或偿还本金（元）',null,{required:true,hint:'利息或手续费请另外核对余额。'})}`,async f=>{
    const count=cents(f.amount)
    if (!count||f.from===f.to) throw Error('请选择不同的账户并填写大于零的金额。')
    const at=time()
    await commit(next=>{
      const before=structuredClone(next.accounts)
      const from=next.accounts.find(a=>a.id===f.from), to=next.accounts.find(a=>a.id===f.to)
      if(count>portfolioCashLimit(from) || (to.kind==='debt'&&count>to.balance)) throw Error('转出金额超过可用余额或待偿本金。')
      const applied=to.kind==='debt'?-count:count
      for(const [account,delta] of [[from,-count],[to,applied]]){
        if(tracked(account))setPortfolioCash(next,account.id,account.portfolioCash+delta,at)
        else {account.balance+=delta;account.balanceAt=at}
      }
      from.reviewedAt=at;to.reviewedAt=at
      const transferId=uid()
      snapshot(next,before,{[from.id]:{type:'flow',flow:-count,flowKind:'transfer',transferId},[to.id]:{type:'flow',flow:applied,flowKind:'transfer',transferId}},at)
    },'两端余额已更新',{award:true})
    finished()
  },'确认记录')
}

function history() {
  const list=state.snapshots.slice(-historyLimit).reverse()
  const summary=cashFlowSummary(list)
  const snapshotTotal=list.length?`<div class="inset"><h3>最近 ${list.length} 次记录</h3><p class="small">已标记收入 ${money(summary.income)} · 支出 ${money(summary.expense)}</p><p class="small">账户间转账 ${summary.transferCount} 笔 · ${summary.unclassifiedCount+summary.legacyCount} 条待核对</p></div>`:''
  const html=list.map((x,i)=>{
    const p=performance([x])
    return `<details ${i===0?'open':''}><summary><time>${dateTime(x.at)}</time> · 净资产 ${money(x.totals.net)}</summary><div class="changes">${x.changes.map((c,j)=>{
      const extra=['income','expense'].includes(c.flowKind)&&c.delta!==c.flow?` · 剩余 ${signedMoney(c.delta-c.flow)} 待核对`:''
      const detail=`${changeLabel(c)}${c.flow!=null&&c.type==='flow'?` · 净流动 ${signedMoney(c.flow)}`:''}${c.gain!=null?` · 投资盈亏 ${signedMoney(c.gain)}`:''}${extra}`
      return row(c.name,signedMoney(c.delta),detail)+(c.kind!=='debt'&&c.type!=='opening'&&c.flowKind!=='transfer'?`<div class="wrap end">${quiet('核对归因','reconcile',`${state.snapshots.length-1-i}/${j}`)}</div>`:'')
    }).join('')}<details><summary>该时点全部余额</summary>${x.balances.map(a=>row(a.name,money(a.balance),kinds[a.kind])).join('')}</details>${p.unknown?`<p class="small warn">${p.unknown} 笔投资变动未归因。</p>`:''}</div></details>`
  }).join('')
  modal('余额与收益历史',`${snapshotTotal}<div class="history">${html||'<p class="muted">添加账户后开始保存历史。</p>'}</div>${state.snapshots.length>historyLimit?btn('显示更多','history-more'):''}`)
}

function reconcile(id) {
  const [i,j]=id.split('/').map(Number)
  const shot=state.snapshots[i], change=shot?.changes[j]
  if(!change||change.kind==='debt'||change.type==='opening'||change.flowKind==='transfer')return
  modal('核对历史变动',`${row(change.name,signedMoney(change.delta),dateTime(shot.at))}${flowFields(change,'',change)}<p class="small">这次核对会更新资金或收益分类，余额沿用原快照。</p>`,async f=>{
    const revised=attributeFlow(change,readFlow(f,'',change))
    await commit(next=>{next.snapshots[i].changes[j]=revised},'历史归因已保存')
    history()
  })
  bindFlow('')
}

function goalForm(id,preset) {
  const goal=state.goals.find(g=>g.id===id)
  const currentKind=goal?.kind??'net'
  const available={...goalKinds}
  if(!state.accounts.length && currentKind!=='account') delete available.account
  const tasks=goal?.tasks.map(x=>x.name).join('\n')??''
  const contextual=`<div id="goal-target">${amount('target','目标金额（元）',goal?.target??preset)}</div><div id="goal-account">${select('account','绑定账户',optionAccounts(a=>a.kind!=='debt'),goal?.accountId)}</div><div id="goal-current">${amount('current','已完成金额（元）',goal?.current??0)}</div><div id="goal-tasks">${area('tasks','任务，每行一项',tasks,4000)}</div><div id="goal-debt">${notice(`当前全部负债 ${money(totals(state.accounts).debt)}。创建时用该金额作为还款进度基准。`)}</div>`
  modal(goal?'编辑目标':'新建目标',`${input('name','目标名称',goal?.name??(preset?`净资产达到 ${yuan(preset/10000)} 万元`:''),{required:true,max:80})}${grid(select('kind','进度来源',goal?{[currentKind]:goalKinds[currentKind]}:available,currentKind),select('term','目标期限',terms,goal?.term??'short'))}${contextual}${grid(input('due','期望完成日期',goal?.due,{type:'date'}),`<div id="goal-monthly">${amount('monthly','每月预计推进（元）',goal?.monthly,{hint:'选填，用来推算预计达成日期。'})}</div>`)}<label class="check"><input type="checkbox" name="priority" ${goal?.priority?'checked':''}>标为优先目标</label>${goal?.achievement?notice('首次达成记录已保存在成就中。'):''}`,async f=>{
    const kind=f.kind
    const taskNames=kind==='tasks'?f.tasks.split('\n').map(s=>s.trim()).filter(Boolean):[]
    if(kind==='tasks' && (!taskNames.length||taskNames.length>60||taskNames.some(x=>x.length>120)||new Set(taskNames).size!==taskNames.length)) throw Error('请填写 1 至 60 个不同的任务，每项最多 120 字。')
    const target=kind==='tasks'?1:kind==='debt'?(goal?.target??totals(state.accounts).debt):cents(f.target)
    if (!target) throw Error(kind==='debt'?'建立还款目标前请先录入当前负债。':'目标金额需要大于零。')
    if (kind==='account'&&!f.account) throw Error('请先添加可绑定的资产账户。')
    const data={id:goal?.id??uid(),name:named(f.name,'目标名称'),kind,term:f.term,target,current:kind==='manual'?cents(f.current):0,monthly:kind==='tasks'?null:cents(f.monthly,{optional:true}),due:f.due||null,priority:!!f.priority,accountId:kind==='account'?f.account:null,tasks:taskNames.map(name=>goal?.tasks.find(t=>t.name===name)??{id:uid(),name,done:false}),achievement:goal?.achievement??null}
    await commit(next=>{
      if(data.priority) for (const g of next.goals) g.priority=false
      if(goal) next.goals[next.goals.findIndex(g=>g.id===id)]=data
      else next.goals.push(data)
    },'目标已保存',{award:true})
    finished()
    if(page==='home')location.hash='goals'
  })
  const change=()=>{
    const kind=$('[name=kind]',dlg).value
    for(const [key,show] of Object.entries({target:!['debt','tasks'].includes(kind),account:kind==='account',current:kind==='manual',tasks:kind==='tasks',debt:kind==='debt',monthly:kind!=='tasks'})) $(`#goal-${key}`,dlg).hidden=!show
  }
  $('[name=kind]',dlg).onchange=change
  change()
}

function profile() {
  const s=state.settings
  modal('财务参数',`${grid(amount('monthly','每月必要生活费（元）',s.monthly,{hint:'含日常固定和基础生活费，不含借款还款。'}),amount('due','未来 90 天额外用款（元）',s.due,{hint:'填已知大额用款，避开月度生活费和最低还款。'}))}${grid(input('emergencyMonths','应急储备（月）',s.emergencyMonths,{decimal:true,required:true,max:2}),input('highApr','高成本借款阈值（%）',s.highApr,{decimal:true,required:true,max:6}))}${grid(select('risk','风险偏好',risks,s.risk),input('targetInvest','目标投资配置（%）',s.targetInvest,{decimal:true,max:6,hint:'按资产总额计算，可留空。'}))}${area('strategy','投资策略（选填）',s.strategy,4000)}<p class="small">生活费和近期用款可以留空待补，确认没有时填写 0。</p>`,async f=>{
    const emergencyMonths=Number(f.emergencyMonths)
    if(!/^\d{1,2}$/.test(f.emergencyMonths)||emergencyMonths<1||emergencyMonths>24) throw Error('应急储备月数应为 1 至 24 的整数。')
    const update={monthly:cents(f.monthly,{optional:true}),due:cents(f.due,{optional:true}),emergencyMonths,highApr:percent(f.highApr,100,false),risk:f.risk,targetInvest:percent(f.targetInvest),strategy:f.strategy.trim()}
    await commit(next=>Object.assign(next.settings,update),'财务参数已保存')
    finished()
  })
}

function incomeForm(previous) {
  const p=previous??{}
  const type=p.kind?receiptType(p):'salary'
  const partial=p.includedAmount>0&&p.includedAmount<p.amount
  const parts=['salary','backpay','bonus','other']
  modal('输入本次收入',`${grid(select('kind','收入来源',receiptLabels,type),input('date','到账或预计日期',p.date??today(),{type:'date',required:true}))}<div id="receipt-total">${amount('amount','收入金额（元）',p.amount,{required:true})}</div><div id="receipt-parts" class="form-chunk" hidden><p class="small">按实际到账拆分，未包含的项目留空。</p><div class="fields two">${parts.map(k=>amount(k,receiptLabels[k]+'（元）',p.components?.[k])).join('')}</div></div>${select('included','日常现金余额已包含这笔收入？',{'':'请选择',yes:'全部已包含',no:'尚未包含',part:'只包含一部分'},partial?'part':p.included===undefined?'':p.included?'yes':'no')}<div id="included-part" hidden>${amount('includedAmount','已包含金额（元）',p.includedAmount)}</div><details class="form-chunk" ${p.reference?'open':''}><summary>添加收款标识（选填）</summary>${input('reference','收款标识',p.reference,{max:80,hint:'同日同额有多笔，分别填写不同标识。'})}</details><p class="small">确认后保存分配计划。资产账户按实际余额更新。</p>`,f=>{
    const components=f.kind==='mixed'?Object.fromEntries(parts.map(k=>[k,cents(f[k],{optional:true})??0])):{[f.kind]:cents(f.amount)}
    const amount=sum(Object.values(components))
    if (!amount||!f.included) throw Error('请输入大于零的金额，并确认账户余额已包含多少。')
    if(f.kind==='mixed'&&Object.values(components).filter(x=>x>0).length<2) throw Error('合并到账请填写至少两类金额；单一收入可直接选对应来源。')
    const includedAmount=f.included==='part'?cents(f.includedAmount):f.included==='yes'?amount:0
    if(f.included==='part'&&(includedAmount<=0||includedAmount>=amount)) throw Error('部分入账金额应大于零且小于本次总收入。')
    const kind=f.kind==='salary'?'salary':f.kind==='other'?'other':'bonus'
    const income={kind,date:f.date,amount,included:includedAmount>0,includedAmount,components,reference:f.reference.trim()}
    if (duplicateReceipt(state.plans,income)) throw Error('找到了同一笔收入的已确认方案。请在已确认方案里核对收款标识。')
    const estimate=spendingProjection(state)
    const planningState=estimate?{...state,settings:{...state.settings,monthly:estimate.estimate}}:state
    const options=allocationOptions(planningState,income)
    draft={income,options,selected:options[0].id,revision:state.rev}
    proposal()
  },'生成分配方案')
  const showParts=()=>{
    const mixed=$('[name=kind]',dlg).value==='mixed'
    $('#receipt-parts',dlg).hidden=!mixed
    $('#receipt-total',dlg).hidden=mixed
    $('[name=amount]',dlg).required=!mixed
  }
  const showPartial=()=>{ $('#included-part',dlg).hidden=$('[name=included]',dlg).value!=='part' }
  $('[name=kind]',dlg).onchange=showParts
  $('[name=included]',dlg).onchange=showPartial
  showParts();showPartial()
}

function proposal() {
  const p=draft
  if(!p)return
  const option=p.options.find(o=>o.id===p.selected)
  if(!option)return
  const itemRows=keys.map(k=>{
    const value=p.edits?.[option.id]?.[k]??option.items[k].amount
    return {shown:value>0||k==='hold',html:`<div class="proposal-row">${amount(k,planItems[k],value,{required:true})}<p class="small">${esc(option.items[k].why||'可按实际用途调整。')}</p></div>`}
  })
  const zeroItems=itemRows.filter(x=>!x.shown).map(x=>x.html).join('')
  const descriptions=itemRows.filter(x=>x.shown).map(x=>x.html).join('')+(zeroItems?`<details class="form-chunk"><summary>调整其余项目</summary>${zeroItems}</details>`:'')
  const existing=sum(keys.filter(k=>k!=='hold').map(k=>option.existing?.[k]??0))
  const existingNote=existing||option.shortUsed?`<details class="form-chunk"><summary>已备资金如何抵扣</summary><p class="small">已录日常现金抵扣 ${money(existing)}，短期储蓄抵扣近期用款 ${money(option.shortUsed??0)}。请核对这些余额能否用于相应用途。</p></details>`:''
  const choices=p.options.length>1?`<div class="choice-group" role="group" aria-label="可选分配方案">${p.options.map(o=>`<button type="button" data-action="select-proposal" data-id="${esc(o.id)}" aria-pressed="${o.id===option.id}">${esc(o.name)}</button>`).join('')}</div>`:''
  const warnings=option.warnings.length?`<details class="form-chunk" open><summary>需要核对的事项</summary>${option.warnings.map(notice).join('')}</details>`:''
  modal('核对分配方案',`<div class="inset"><strong>${money(p.income.amount)}</strong> · ${esc(receiptTitle(p.income))}<p class="small" id="plan-total" aria-live="polite"></p></div>${choices}<p class="small">${esc(option.description)}</p>${descriptions}${existingNote}${warnings}<div class="wrap">${btn('修改收入信息','edit-income')}</div>`,async f=>{
    if (state.rev!==p.revision) throw Error('账本已变化，请修改收入信息后重新生成方案。')
    const items=Object.fromEntries(keys.map(k=>[k,{amount:cents(f[k]),why:option.items[k].why}]))
    validateAllocation(items,p.income.amount,option.unavailable)
    if(option.requiresReceiptReview&&items.hold.amount!==p.income.amount)throw Error('余额历史已有同日同额收入。请先修改入账信息，再分配这笔金额。')
    const warnings=[...option.warnings]
    if(items.invest.amount>option.items.invest.amount) warnings.push('你上调了投资金额。执行前请核对现金缓冲、还款、风险偏好和投资配置。')
    for(const k of keys) if(items[k].amount!==option.items[k].amount) items[k].why='由你手动调整。'
    await commit(next=>{
      if (duplicateReceipt(next.plans,p.income)) throw Error('该收入方案已经保存。')
      next.plans.push({...p.income,id:uid(),items,warnings,unavailable:option.unavailable,at:time(),strategyId:option.id})
    },'分配方案已确认，账户余额以实际到账记录为准')
    draft=null;finished()
  },'确认并保存方案')
  const form=$('form',dlg)
  const update=()=>{
    try {
      const allocated=sum(keys.map(k=>cents(form.elements[k].value)))
      const delta=p.income.amount-allocated
      $('#plan-total',dlg).textContent=delta===0?`合计 ${money(allocated)} · 金额一致`:`合计 ${money(allocated)} · ${delta>0?'待分配':'超出'} ${money(Math.abs(delta))}`
    } catch {$('#plan-total',dlg).textContent='请核对各项金额。'}
  }
  form.addEventListener('input',update);update()
}

function editReceiptReference(id) {
  const plan=state.plans.find(p=>p.id===id)
  if(!plan)return
  modal('核对收款标识',`${row(receiptTitle(plan),money(plan.amount),plan.date)}${input('reference','收款标识',plan.reference,{max:80,hint:'同日同额的不同收入，请给每笔单独的标识。'})}`,async f=>{
    const reference=f.reference.trim()
    await commit(next=>{
      if(duplicateReceipt(next.plans.filter(p=>p.id!==id),{...plan,reference}))throw Error('收款标识或收入已存在，请核对后再保存。')
      next.plans.find(p=>p.id===id).reference=reference
    },'收款标识已保存')
    finished()
  })
}

function selectProposal(id) {
  if(!draft||id===draft.selected||!draft.options.some(o=>o.id===id))return
  const form=$('form',dlg), previous=draft.selected
  draft.edits??={}
  const edits={}
  for(const k of keys){try {edits[k]=cents(form.elements[k].value)} catch { /* Redraw an invalid amount from its baseline. */ }}
  draft.edits[previous]=edits
  draft.selected=id
  proposal()
  $(`[data-action="select-proposal"][data-id="${id}"]`,dlg)?.focus()
}

function holdingForm(id) {
  const h=state.holdings.find(h=>h.id===id)
  if(h?.position)return manualQuoteForm(id)
  const accounts=optionAccounts(a=>a.kind==='invest')
  modal(h?'更新持仓估值':'添加持仓',`${select('account','投资账户',accounts,h?.accountId)}${grid(input('name','持仓名称',h?.name,{max:80,required:true}),input('category','持仓类别',h?.category,{max:60,required:true,hint:'例如红利权益、海外权益、债券'}))}${amount('value','当前手工估值（元）',h?.value,{required:true})}<p class="small">估值用于配置分析。卖空持仓时可把估值更新为 0。</p>`,async f=>{
    const entry={id:h?.id??uid(),accountId:f.account,name:named(f.name,'持仓名称'),category:named(f.category,'持仓类别'),value:cents(f.value),at:time()}
    await commit(next=>{
      const before=structuredClone(next.accounts)
      if(h) next.holdings[next.holdings.findIndex(x=>x.id===h.id)]=entry
      else next.holdings.push(entry)
      const affected=next.accounts.filter(a=>tracked(a)&&(a.id===entry.accountId||a.id===h?.accountId))
      for(const a of affected)setPortfolioCash(next,a.id,a.portfolioCash,entry.at)
      if(affected.some(a=>before.find(x=>x.id===a.id).balance!==a.balance))snapshot(next,before,{},entry.at)
    },'持仓估值已保存')
    finished()
  })
}

function portfolioSetup(id) {
  const a=state.accounts.find(a=>a.id===id&&invested(a))
  if(!a||tracked(a))return
  const holdings=state.holdings.filter(h=>h.accountId===id)
  modal('用持仓计算余额',`${row('原手填账户总额',money(a.balance))}${row('已登记持仓市值',money(sum(holdings.map(h=>h.value??0))))}${amount('cash','实际未投资现金（元）',null,{required:true})}<p class="small">先录全此账户的资产。保存后，余额由上面的持仓市值加实际现金计算。资金已用于持仓的部分无需再填。</p>`,async f=>{
    const at=time()
    await commit(next=>{
      const before=structuredClone(next.accounts)
      const balance=setPortfolioCash(next,id,cents(f.cash),at)
      if(balance!==a.balance)snapshot(next,before,{},at)
    },'账户已按持仓和现金计价',{award:true})
    finished()
  })
}

let searchSelections=[]
function securitySearch(legacyId, initial='') {
  if(!state.accounts.some(invested)){accountForm('new-invest');return}
  const token=++searchToken
  searchSelections=[]
  modal('添加证券或基金',`${input('query','证券代码或基金名称',initial,{max:80,required:true})}<p class="small">按公开证券资料搜索。自动估值时仅查询证券代码，份额、成本和交易留在本机。</p><div id="security-results" class="stack" aria-live="polite"></div><div>${quiet('直接输入代码','security-code',legacyId)}</div>`,async f=>{
    const result=$('#security-results',dlg)
    result.textContent='正在查找公开产品资料…'
    function showResults(found){
      if(token!==searchToken||!dlg.open||result!==$('#security-results',dlg))return
      searchSelections=found.items
      const matched=found.items.map(({name,security},i)=>`<div class="row"><div><strong>${esc(name)}</strong><p class="small">${esc(security.code)} · ${esc(securityMarkets[security.market])} · ${esc(securityKinds[security.kind])}</p></div>${quiet('选用','security-result',`${i}/${legacyId??''}`)}</div>`)
      const groups=[['stock','A 股'],['etf','场内 ETF'],['fund','场外公募'],['qdii','QDII']]
      result.innerHTML=groups.map(([kind,label])=>{
        const list=matched.filter((_,i)=>found.items[i].security.kind===kind)
        return list.length?`<h3>${label}</h3>${list.join('')}`:''
      }).join('')+`<p class="small">${esc(found.note||(found.items.length?'':'没有匹配结果。可按代码和类别手工添加。'))}</p>`
    }
    const found=await lookupSecurities(f.query,{onProgress:showResults})
    showResults(found)
  },'搜索')
}

function pickSecurity(key) {
  const [index,id]=key.split('/')
  const result=searchSelections[Number(index)]
  if(result)positionForm(result,id)
}

function securityCodeForm(legacyId) {
  const legacy=state.holdings.find(h=>h.id===legacyId)
  modal('按代码添加',`${grid(input('code','六位证券代码','',{required:true,max:6}),select('kind','品种',securityKinds,'stock'))}${select('market','场内市场',{sh:securityMarkets.sh,sz:securityMarkets.sz,bj:securityMarkets.bj},'sh')}${input('name','名称',legacy?.name,{max:80,required:true})}<p class="small">请按对账单选对类别和份额。场外基金按净值计价。</p>`,async f=>{
    const security=derivedSecurity(f.code,f.kind,f.market)
    if(!security)throw Error('请输入六位公开证券代码。')
    positionForm({security,name:named(f.name,'名称'),requiresCurrencyConfirmation:security.market==='fund'},legacyId)
  },'继续')
  const type=$('[name=kind]',dlg)
  type.onchange=()=>{$('[name=market]',dlg).parentElement.hidden=['fund','qdii'].includes(type.value)}
}

function positionForm(entry,legacyId,editing=null) {
  ++searchToken
  const {security,name}=entry
  const legacy=editing??state.holdings.find(h=>h.id===legacyId&&!h.position)
  const startQuantity=editing?.position.quantity??null
  const startUnit=editing?impliedUnitCost(editing.position.cost,startQuantity):null
  const options=optionAccounts(a=>invested(a)&&(!legacy||a.id===legacy.accountId))
  let quote=entry.quote??editing?.position.quote??null
  const confirmation=security.market==='fund'&&!editing?'<label class="check"><input type="checkbox" name="cny" required>我持有的是人民币份额</label>':''
  modal(editing?'编辑持仓':'录入持仓',`${row(name,security.code,`${securityMarkets[security.market]} · ${securityKinds[security.kind]}`)}${select('account','投资账户',options,legacy?.accountId)}${editing||entry.unverified?input('positionName','证券名称',name,{max:80,required:true}):''}${input('quantity',security.kind==='stock'?'目前持有股数':'目前持有份额',formatUnits(startQuantity),{decimal:true,required:true,max:24})}${grid(select('costMode','按单位还是总额录入',{unit:'每股／每份成本',total:'总成本'},'unit'),input('cost','单位成本（元）',formatUnits(startUnit),{decimal:true,required:true,max:24}))}<div id="cost-preview" class="inset" role="status">填写份额后预览成本和盈亏。</div><label class="check" id="cost-review" hidden><input type="checkbox" name="confirmCost">我核对过成本口径</label><p id="quote-preview" class="small" role="status">${esc(quote?quoteDescription(quote):'正在尝试获取最近有效估值…')}</p><details><summary>手工输入初始价格</summary>${input('price',security.market==='fund'?'手工单位净值（元）':'手工每单位价格（元）','',{decimal:true,max:24})}${input('quoteDate','手工价格日期',today(),{type:'date'})}</details>${confirmation}<div id="switch-account"><label class="check"><input type="checkbox" name="track">用持仓计算这个账户的总额</label><div id="tracked-cash" hidden>${amount('cash','实际未投资现金（元）',null)}<p class="small">确认已录入此账户的持仓。保存后账户总额采用已录持仓市值和实际现金。</p></div><p class="small">保持原方式时，持仓估值只用于分析，净资产沿用手填账户总额。</p></div>`,async f=>{
    const at=time()
    const units=parseUnits(f.quantity,{positive:!editing})
    const rawCost=f.costMode==='unit'?parseUnits(f.cost):cents(f.cost)
    const manual=parseUnits(f.price,{positive:true,optional:true})
    if(manual===null&&!quote&&(f.track||tracked(state.accounts.find(a=>a.id===f.account))))throw Error('暂无可用报价，请展开手工价格，先填写初始估值。')
    const first=manual===null?quote:{kind:'manual',price:manual,date:f.quoteDate,at:null,source:'本机手工录入'}
    const calculated=positionCost(f.costMode,rawCost,units,first?.price)
    const retained=editing&&f.costMode==='unit'&&units===startQuantity&&rawCost===startUnit
    const cost=retained?editing.position.cost:calculated.cost
    if(calculated.suspicious&&!f.confirmCost)throw Error('成本与当前市值差异较大，请核对单位与总额。')
    await commit(next=>{
      const before=structuredClone(next.accounts)
      const savedQuote=first?.kind==='adjusted'?next.holdings.find(h=>h.id===editing?.id)?.position.quote:first
      putPosition(next,{id:legacy?.id??uid(),accountId:f.account,name:f.positionName===undefined?name:named(f.positionName,'证券名称'),category:legacy?.category??securityKinds[security.kind],security,quantity:units,cost,quote:savedQuote},at)
      if(f.track&&!tracked(next.accounts.find(a=>a.id===f.account)))setPortfolioCash(next,f.account,cents(f.cash),at)
      if(next.accounts.some((a,i)=>a.balance!==before[i].balance))snapshot(next,before,{},at)
    },'持仓已保存',{award:true})
    finished()
  })
  const form=$('form',dlg), preview=$('#quote-preview',dlg), choose=form.elements.account
  function accountChanged(){
    const managed=tracked(state.accounts.find(a=>a.id===choose.value))
    $('#switch-account',form).hidden=managed
    if(managed)form.elements.track.checked=false
    $('#tracked-cash',form).hidden=!form.elements.track.checked
    form.elements.cash.required=form.elements.track.checked
  }
  const unitField=form.elements.cost, mode=form.elements.costMode
  function previewCost(){
    const box=$('#cost-preview',form), review=$('#cost-review',form)
    review.hidden=true
    try{
      const units=parseUnits(form.elements.quantity.value)
      const raw=mode.value==='unit'?parseUnits(unitField.value):cents(unitField.value)
      const manual=parseUnits(form.elements.price.value,{positive:true,optional:true})
      const values=positionCost(mode.value,raw,units,manual??quote?.price)
      box.innerHTML=row('总成本',money(values.cost))+row('预览市值',money(values.market))+row('浮动盈亏',values.profit===null?'待补':signedMoney(values.profit))
      if(values.suspicious){review.hidden=false;box.insertAdjacentHTML('beforeend','<p class="small">成本与市值差异较大，请核对是单位成本还是总成本。</p>')}
    }catch{box.textContent='填写有效的份额、成本与报价后预览。'}
  }
  mode.onchange=()=>{
    unitField.parentElement.firstChild.nodeValue=mode.value==='unit'?'单位成本（元）':'总成本（元）'
    unitField.value=mode.value==='unit'?formatUnits(startUnit):editing?String(editing.position.cost/100):''
    form.elements.confirmCost.checked=false
    previewCost()
  }
  for(const field of [unitField,form.elements.quantity,form.elements.price])field.oninput=()=>{
    form.elements.confirmCost.checked=false;previewCost()
  }
  previewCost()
  choose.onchange=accountChanged
  form.elements.track.onchange=accountChanged
  accountChanged()
  if(!quote)void loadSecurityQuote(security).then(result=>{
    if(!dlg.open||$('form',dlg)!==form)return
    quote=result?.quote??null
    preview.textContent=quote?quoteDescription(quote):'暂无可用报价。可手工输入初始价格，稍后再刷新。'
    previewCost()
  },()=>{
    if(dlg.open&&$('form',dlg)===form)preview.textContent='行情暂不可用，可手工输入初始价格。'
  })
}

function manualQuoteForm(id) {
  const h=state.holdings.find(h=>h.id===id&&h.position)
  if(!h)return
  const p=h.position
  modal('手工记录价格',`${row(h.name,p.security.code,quoteDescription(p.quote))}${grid(input('price',p.security.market==='fund'?'手工单位净值（元）':'手工每单位价格（元）',formatUnits(p.quote?.price),{decimal:true,required:true,max:24}),input('date','价格日期',today(),{type:'date',required:true}))}<p class="small">手工值会单独标注。更新的有效公开行情到达后可继续自动估值。</p>`,async f=>{
    const at=time()
    await commit(next=>{
      const before=structuredClone(next.accounts)
      setManualQuote(next,id,{kind:'manual',price:parseUnits(f.price,{positive:true}),date:f.date,at:null,source:'本机手工录入'},at)
      if(next.accounts.some((a,i)=>a.balance!==before[i].balance))snapshot(next,before,{},at)
    },'手工估值已保存',{award:true})
    finished()
  })
}

function fundPending(id){
  const h=state.holdings.find(h=>h.id===id&&h.position?.security.market==='fund')
  if(!h)return
  const bills=state.activity.bills.filter(b=>b.kind==='investment'&&b.direction==='out'&&b.status!=='ignored'&&!state.activity.pendingFunds.some(p=>p.linkedBill===b.id))
  modal('记录待确认基金',`${row(h.name,'确认后再计入份额')}${select('kind','申购方式',{buy:'买入',sip:'定投'},'sip')}${grid(amount('amount','实际申购金额（元）',null,{required:true}),input('placed','扣款日期',today(),{type:'date',required:true}))}${select('bill','关联投资账单（选填）',Object.fromEntries([['','暂不关联'],...bills.slice(-25).map(b=>[b.id,localBillDay(b.at)+' · '+money(b.amount)])]),'')}<p class="small">先记待确认事项。份额和账户余额在实际确认时核对。</p>`,async f=>{
    const value=cents(f.amount)
    if(!value||f.placed>today())throw Error('请核对扣款日期与金额。')
    await commit(next=>{
      if(f.bill){
        const bill=next.activity.bills.find(b=>b.id===f.bill)
        if(bill?.amount!==value||bill.direction!=='out'||bill.kind!=='investment'||next.activity.pendingFunds.some(p=>p.linkedBill===f.bill))throw Error('投资账单金额不符或已关联。')
      }
      next.activity.pendingFunds.push({id:uid(),holdingId:id,amount:value,kind:f.kind,placed:f.placed,done:null,linkedBill:f.bill||null})
    },'已记录待确认基金')
    close()
  })
}

function confirmPendingFund(id){
  const p=state.activity.pendingFunds.find(p=>p.id===id&&!p.done)
  const h=state.holdings.find(h=>h.id===p?.holdingId)
  if(!h)return
  modal('确认基金份额',`${row(h.name,money(p.amount),'已记录实际申购金额')}${grid(input('date','实际确认日',today(),{type:'date',required:true}),input('units','实际到账份额','',{decimal:true,required:true,max:24}))}<label class="check"><input type="checkbox" name="included" checked>扣款已反映在账户现金或其他账户余额中</label>`,async f=>{
    const at=time()
    if(f.date<p.placed)throw Error('确认日须在扣款日或之后。')
    await commit(next=>{
      const item=next.activity.pendingFunds.find(p=>p.id===id&&!p.done)
      if(!item)throw Error('这笔申购已经确认。')
      const before=structuredClone(next.accounts)
      recordPositionTrade(next,{id:uid(),holdingId:item.holdingId,date:f.date,kind:item.kind,quantity:parseUnits(f.units,{positive:true}),amount:item.amount,note:'确认基金申购实际到账份额',updateCash:!f.included},at)
      item.done=f.date
      if(next.accounts.some((a,i)=>a.balance!==before[i].balance))snapshot(next,before,f.included?{}:{[h.accountId]:{type:'market'}},at)
    },'已录入实际确认份额',{award:true})
    close()
  })
}

function positionTradeForm(id) {
  const h=state.holdings.find(h=>h.id===id&&h.position)
  if(!h)return
  const a=state.accounts.find(a=>a.id===h.accountId)
  modal('记录持仓变动',`${row(h.name,`${formatUnits(h.position.quantity)} 份／股`)}${grid(select('kind','变动类型',positionTradeKinds,'buy'),input('date','确认日期',today(),{type:'date',required:true}))}<div id="trade-units">${input('quantity','成交份额或股数','',{decimal:true,max:24})}</div><div id="trade-amount">${amount('amount','实际扣款（元）',null)}</div>${area('note','备注（可选）','',1000)}<p class="small" id="trade-explain"></p>`,async f=>{
    const at=time()
    const kind=f.kind
    await commit(next=>{
      const before=structuredClone(next.accounts)
      recordPositionTrade(next,{id:uid(),holdingId:id,kind,date:f.date,quantity:kind==='dividend'?null:parseUnits(f.quantity,{positive:true}),amount:kind==='split'?null:cents(f.amount),note:f.note},at)
      if(next.accounts.some((a,i)=>a.balance!==before[i].balance))snapshot(next,before,{[h.accountId]:{type:'market'}},at)
    },'持仓变动已保存',{award:true})
    finished()
  })
  const form=$('form',dlg), messages={buy:'实际扣款（含费用）',sip:'定投实际扣款（含费用）',sell:'实际到账（扣除费用）',dividend:'实际留在本账户的现金分红'}
  function updateTradeFields(){
    const kind=form.elements.kind.value
    const units=form.elements.quantity, amountField=form.elements.amount
    $('#trade-units',form).hidden=kind==='dividend'
    $('#trade-amount',form).hidden=kind==='split'
    units.required=kind!=='dividend'; amountField.required=kind!=='split'
    units.parentElement.firstChild.nodeValue=kind==='split'?'折算后的总份额或股数':'成交份额或股数'
    amountField.parentElement.firstChild.nodeValue=messages[kind]??'发生金额（元）'
    $('#trade-explain',form).textContent=kind==='split'?'按确认后的份额录入。折算时沿用最近的总估值，等新口径行情。':tracked(a)?'请记录已确认变动，账户现金会随交易结果调整。':'手填账户总额保留。变动仅更新持仓明细。'
  }
  form.elements.kind.onchange=updateTradeFields
  updateTradeFields()
}

function quoteStatus(text,announce=false){
  quoteNotice=text
  for(const viewStatus of view.querySelectorAll('[data-market-status]'))viewStatus.textContent=text
  if(announce)toast(text)
}

async function applyPendingQuotes(){
  if(!pendingQuotes)return
  if(dlg.open)return
  if(busy||actionsInFlight){clearTimeout(quoteTimer);quoteTimer=setTimeout(applyPendingQuotes,1200);return}
  const {rows,failed,announce}=pendingQuotes
  pendingQuotes=null
  if(saved||readError)return
  let accepted=0
  try {
    const at=time()
    await commit(next=>{
      const before=structuredClone(next.accounts)
      const status=applyMarketQuotes(next,rows,at)
      accepted=status.accepted
      if(!accepted)return false
      if(status.changed.length)snapshot(next,before,Object.fromEntries(status.changed.map(id=>[id,{type:'market'}])),at)
    },'',{award:true})
    const detail=failed?` 有 ${failed} 只暂缺有效数据，沿用之前的估值。`:''
    quoteStatus(`${accepted?'行情已更新。':'估值无需更新。'}${detail}`,announce)
    if(page==='accounts')render()
  } catch {
    quoteStatus('本次行情未保存，请重开积流后重试。已有估值保留。',announce)
  }
}

async function refreshQuotes(announce=false){
  if(saved||readError||quoteJob)return
  if(navigator.onLine===false){if(state.holdings.some(h=>h.position?.quantity))quoteStatus('目前离线，沿用最近有效估值。',announce);return}
  const list=[...new Map(state.holdings.filter(h=>h.position?.quantity).map(h=>[securityId(h.position.security),h.position.security])).values()]
  if(!list.length){if(announce)quoteStatus('添加有持有份额的证券或基金后可刷新。',true);return}
  if(!announce&&Date.now()-lastQuoteAttempt<15*60*1000)return
  if(announce&&Date.now()-lastQuoteAttempt<8000){toast('刚检查过行情，请稍后再试。');return}
  lastQuoteAttempt=Date.now()
  quoteStatus('正在检查公开行情…',announce)
  quoteJob=(async()=>{
    const rows=[], notes=new Map()
    for(let i=0;i<list.length;i+=3){
      await Promise.all(list.slice(i,i+3).map(async security=>{
        try {
          const row=await loadSecurityQuote(security)
          if(row){rows.push(row);if(quoteIsOld(row.quote,security))notes.set(securityId(security),'供应方暂未更新日期')}
          else notes.set(securityId(security),'暂无可用行情，沿用最近估值')
        } catch {notes.set(securityId(security),'获取失败，沿用最近估值')}
      }))
    }
    quoteResults=notes
    pendingQuotes={rows,failed:list.length-rows.length,announce}
    await applyPendingQuotes()
  })()
  try{await quoteJob}finally{quoteJob=null}
}

function foregroundQuotes(){
  if(document.visibilityState==='visible')void refreshQuotes()
}

function recordForm() {
  modal('添加投资记录',`${grid(select('account','投资账户',optionAccounts(a=>a.kind==='invest')),select('kind','记录类型',Object.fromEntries(Object.entries(recordKinds).filter(([kind])=>['buy','sell','dividend','fee','note'].includes(kind))),'buy'))}${grid(input('date','日期',today(),{type:'date',required:true}),amount('amount','发生金额（元）',null))}${area('note','备注','',1000)}<p class="small">此处是投资活动日志。资金流和盈亏在更新账户余额时核对。</p>`,async f=>{
    await commit(next=>next.records.push({id:uid(),accountId:f.account,kind:f.kind,date:f.date,amount:cents(f.amount,{optional:true}),note:f.note.trim()}),'投资记录已保存')
    finished()
  })
}

function brief(options={}) {
  const estimate=spendingProjection(state)
  const text=makeBrief(state,options.question,options.aliases??true,!!options.detailed)+'\n\n生活支出｜'+
    (estimate?`三个月完整账单显示，必要生活费约 ${money(estimate.estimate)} 元／月，月消费约 ${money(estimate.range[0])} 至 ${money(estimate.range[1])}。可用于应急储备和后续目标测算。`:'完整覆盖的已分类月份不足，沿用手工开支参数，不据此预测。')+
    ' 本年已确认税后现金分红 '+money(dividendTotals(state).year)+'。'
  modal('预览与复制',`${area('brief','可编辑后复制',text,Math.max(1000000,text.length),'brief')}<p class="small tiny-gap">复制前请检查金额、日期和自由填写的文字。</p><div class="wrap space">${btn('复制分析材料','copy-brief',{cls:''})}${quiet('调整问题或范围','brief-options')}</div>`)
}

function briefOptions() {
  modal('调整分析材料',`${area('question','希望分析的问题','',1500)}<label class="check"><input type="checkbox" name="aliases" checked>隐藏账户、持仓和目标名称</label><label class="check"><input type="checkbox" name="detailed">加入更多历史及持仓明细</label><p class="small">日期、金额、类别和手写策略可能仍包含敏感信息。</p>`,f=>brief({question:f.question.trim(),aliases:!!f.aliases,detailed:!!f.detailed}),'刷新预览')
}

function noteForm(kind='analysis',id) {
  const n=state.notes.find(note=>note.id===id)
  const label=kind==='plan'?'财富计划':'分析建议'
  const review=kind==='plan'?input('reviewOn','计划复盘日期（选填）',n?.reviewOn,{type:'date'}):''
  modal(n?`编辑${label}`:`保存${label}`,`${input('title','标题',n?.title,{max:100,required:true})}${area('text','内容',n?.text,12000)}${review}`,async f=>{
    const entry={id:n?.id??uid(),at:n?.at??time(),title:named(f.title,'标题'),text:named(f.text,'内容'),kind,reviewOn:f.reviewOn||null,completedAt:n?.completedAt??null}
    await commit(next=>{
      if(n)next.notes[next.notes.findIndex(note=>note.id===id)]=entry
      else next.notes.push(entry)
    },`${label}已保存在本机`)
    finished()
  })
}

function download(data,type,name) {
  const url=URL.createObjectURL(new Blob([data],{type}))
  const anchor=document.createElement('a')
  anchor.href=url;anchor.download=name
  document.body.append(anchor);anchor.click();anchor.remove()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}

function csv() {
  if(saved) {toast('演示数据只用于本次试用');return}
  const quote=v=>{const s=String(v??'');return `"${(/^[\s\uFEFF]*[=+@-]/.test(s)&&typeof v==='string'?"'":'')+s.replaceAll('"','""')}"`}
  const rows=[['类型','快照时间','账户名称','类别','余额（元）','变动（元）','归因','净流入（元）','投资盈亏（元）']]
  for(const a of state.accounts) rows.push(['当前余额','',a.name,kinds[a.kind],a.balance/100,'','','',''])
  for (const shot of state.snapshots) {
    for(const a of shot.balances) rows.push(['历史余额',shot.at,a.name,kinds[a.kind],a.balance/100,'','','',''])
    for(const c of shot.changes) rows.push(['历史变动',shot.at,c.name,kinds[c.kind],'',c.delta/100,changeLabel(c),c.flow==null?'':c.flow/100,c.gain==null?'':c.gain/100])
  }
  download('\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8',`积流资产历史-${today()}.csv`)
  toast('CSV 已生成，请在下载位置查看')
}

async function backup(mode) {
  if(saved) {toast('请先退出演示');return}
  if(readError) throw Error('账本当前无法读取。')
  const at=time()
  download(encode({...state,lastBackup:at},at),'application/json',`积流完整备份-${today()}.json`)
  if(mode==='before-restore') {toast('备份已生成，请确认文件已保存');return}
  pendingBackupAt=at
  await settings()
}

async function confirmBackup() {
  if(!pendingBackupAt||saved)return
  const at=pendingBackupAt
  await commit(next=>{next.lastBackup=at},'已记录此次备份')
  pendingBackupAt=null
  await settings()
}

async function settings() {
  let persistence='浏览器未授予持久存储'
  try {if(await navigator.storage?.persisted?.())persistence='浏览器已授予持久存储'} catch { /* Optional API */ }
  const old=!state.lastBackup||Date.now()-Date.parse(state.lastBackup)>14*86400000
  const confirmation=pendingBackupAt&&!saved?`<div class="notice"><p>请在「文件」或下载位置核对备份文件。保存成功后，再标记此次备份。</p><div class="tiny-gap">${quiet('已保存备份','confirm-backup')}</div></div>`:''
  modal('设置与备份',`<div class="fields">${select('theme','外观',{auto:'跟随系统',light:'浅色',dark:'深色'},state.settings.theme)}<div class="inset"><h3>本机账本</h3><p class="small" id="settings-offline">${esc(offline)}</p><p class="small">${persistence} · 最近备份 ${state.lastBackup?dateTime(state.lastBackup):'暂无'}</p></div>${notice(old?'重要更新和换设备前，请导出完整备份。':'清除站点数据或换设备后，可从完整备份恢复。')}<div class="wrap">${btn('导出完整备份','backup',{cls:''})}${btn('从备份恢复','restore')}${btn('导出资产 CSV','csv')}${navigator.storage?.persist?btn('申请持久存储','persist'):''}</div>${confirmation}<p class="small">JSON 包含全部财务数据，请妥善保存。CSV 用来查看资产历史。</p><div class="muted-action"><p class="small" id="update-label">${esc(versionText())}</p>${quiet('检查更新','check-update')}${!saved?quiet('体验演示','demo'):''}</div></div>`)
  $('[name=theme]',dlg).onchange=async event=>{
    try {await commit(next=>{next.settings.theme=event.target.value},'外观已更新')}
    catch(e){toast(e.message);event.target.value=state.settings.theme}
  }
}

async function restoreFile(file) {
  if(!file)return
  if(!db)throw Error('浏览器本地数据库不可写。')
  if(file.size>BACKUP_MAX_BYTES)throw Error('备份文件超出 64 MB。')
  const expected=readError?await readStoreRevision(db):state.rev
  const data=decode(await file.text())
  modal('核对备份并恢复',`<p>${esc(file.name)}</p>${row('账户',`${data.accounts.length} 个`)}${row('快照',`${data.snapshots.length} 条`)}${row('目标',`${data.goals.length} 个`)}${row('收入方案',`${data.plans.length} 条`)}${notice('恢复会覆盖本机当前账本。需要保留现有账本时，请先导出一份完整备份。')}${!readError?`<div>${btn('先导出当前账本','backup',{id:'before-restore'})}</div>`:''}<label class="check"><input type="checkbox" name="replace" required>我确认用此备份覆盖本机账本</label>`,async ()=>{
    if(busy)throw Error('正在保存，请稍候。')
    busy=true
    try {
      const next={...data,rev:(expected??0)+1}
      await writeStore(db,next,expected)
      state=next; readError=''; historyLimit=20; draft=null; pendingBackupAt=null
      finished();render();toast('完整账本已恢复')
    } finally {busy=false;reconsiderUpdate()}
  },'确认覆盖并恢复')
}

const reader=assetReader({current:()=>state,modal,close,commit,esc,notice,select,input,area,grid,btn,toast})
const activity=activityViews({current:()=>state,modal,close,commit,render,esc,row,section,btn,quiet,amount,input,select,area,grid,heading,notice,toast})

const actions={
  ...activity.actions, 'read-assets':reader.start,'undo-assets':reader.undoLast,
  'open-bills':()=>{tab='bills';if(page==='assistant')render();else location.hash='assistant'},
  'position-edit':id=>{const h=state.holdings.find(h=>h.id===id&&h.position);if(h)positionForm({security:h.position.security,name:h.name},id,h)},
  'fund-pending':fundPending,'fund-confirm':confirmPendingFund,
  close, settings, account:accountForm, balances:()=>balances(), 'balance-one':balances, transfer,
  history:()=>{historyLimit=20;history()}, 'history-more':()=>{historyLimit+=20;history()}, reconcile,
  goal:goalForm, preset:id=>goalForm('',Number(id)*100),
  profile, income:()=>incomeForm(), 'edit-income':()=>incomeForm(draft?.income), 'select-proposal':selectProposal,'receipt-reference':editReceiptReference,
  holding:holdingForm, 'security-add':securitySearch,'security-result':pickSecurity,'security-code':securityCodeForm,
  'quote-manual':manualQuoteForm,'position-trade':positionTradeForm,'portfolio-enable':portfolioSetup,
  'quote-refresh':()=>{void refreshQuotes(true)}, record:recordForm, brief:()=>brief(),'brief-options':briefOptions,note:()=>noteForm(), 'note-plan':()=>noteForm('plan'),
  'note-edit':id=>noteForm(state.notes.find(n=>n.id===id)?.kind??'analysis',id),
  'review-note':id=>noteForm('plan',id),
  'complete-note':id=>commit(next=>{next.notes.find(n=>n.id===id).completedAt=time()},'财富计划已标为完成复盘'),
  'open-goal':id=>{goalToOpen=id;if(page==='goals')navigate();else location.hash='goals'},
  'check-update':async()=>toast(await checkForUpdate()),csv, backup, 'confirm-backup':confirmBackup,
  'assistant-tab':id=>{tab=id;render();$(`[data-action=assistant-tab][data-id=${id}]`,view)?.focus()},
  'copy-brief':async()=>{
    const el=$('[name=brief]',dlg)
    try {await navigator.clipboard.writeText(el.value);toast('分析材料已复制')}
    catch {el.focus();el.select();if(document.execCommand?.('copy'))toast('分析材料已复制');else toast('已选中文本，请在菜单中点复制')}
  },
  persist:async()=>{ const granted=await navigator.storage?.persist?.();await settings();toast(granted?'已获得持久存储权限':'浏览器暂未授予，请保留备份') },
  restore:()=>{if(saved){toast('请先退出演示');return}$('#restore-file').click()},
  demo:()=>{if(saved)return;saved=state;state=demo();draft=null;tab='income';close();location.hash='home';navigate()},
  'exit-demo':()=>{if(!saved)return;state=saved;saved=null;draft=null;tab='income';close();location.hash='home';navigate();toast('已回到自己的账本')}
}

document.addEventListener('click',async event=>{
  const target=event.target.closest('[data-action]')
  if(!target||!Object.hasOwn(actions,target.dataset.action))return
  if(busy && target.dataset.action!=='close')return
  actionsInFlight++
  try {await actions[target.dataset.action](target.dataset.id)} catch(e){toast(e.message)}
  finally {actionsInFlight--;reconsiderUpdate()}
})
view.addEventListener('change',async event=>{
  const el=event.target
  if(el.name==='holdingsType'||el.name==='holdingsOrder'){
    if(el.name==='holdingsType')holdingsFilter=el.value
    else holdingsSort=el.value
    render();view.querySelector(`[name="${el.name}"]`)?.focus()
    return
  }
  if(!el.dataset.task)return
  const selected=el.checked
  try {
    await commit(next=>{next.goals.find(g=>g.id===el.dataset.goal).tasks.find(t=>t.id===el.dataset.task).done=selected},'任务进度已保存',{award:true})
    const control=$(`[data-task="${CSS.escape(el.dataset.task)}"]`,view)
    const disclosure=control?.closest('details')
    if(disclosure)disclosure.open=true
    control?.focus({preventScroll:true})
  } catch(e) {el.checked=!selected;toast(e.message)}
})
$('#restore-file').onchange=async event=>{
  const file=event.target.files[0];event.target.value=''
  actionsInFlight++
  try { await restoreFile(file) } catch(e) {toast(e.message)}
  finally {actionsInFlight--;reconsiderUpdate()}
}
for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML=icon(el.dataset.icon)
window.addEventListener('hashchange',()=>navigate(true))
window.addEventListener('resize',chart)
dlg.addEventListener('close',()=>{
  const el=$('#status')
  if(el.parentElement===dlg)document.body.append(el)
  reconsiderUpdate()
})
matchMedia('(prefers-color-scheme:dark)').addEventListener?.('change',updateTheme)

try {db=await openStore();state=await readStore(db)}
catch(error){readError=`本地账本暂时无法读取。${error.message||'请检查浏览器存储权限。'}`}
navigate()
startOffline(info=>{
  offline=info.label
  updateLabel=info.updateLabel
  appVersion=info.version
  const status=$('#offline-status span:last-child'), settingsStatus=$('#settings-offline',dlg), settingsUpdate=$('#update-label',dlg)
  if(status)status.textContent=`${offline} · 本机数据`
  if(settingsStatus)settingsStatus.textContent=offline
  if(settingsUpdate)settingsUpdate.textContent=versionText()
},()=>{
  if(busy||actionsInFlight||dlg.open||saved)return null
  busy=true
  return ()=>{busy=false}
})

document.addEventListener('visibilitychange',foregroundQuotes)
window.addEventListener('online',()=>{lastQuoteAttempt=0;foregroundQuotes()})
window.addEventListener('offline',foregroundQuotes)
dlg.addEventListener('close',()=>{void applyPendingQuotes()})
foregroundQuotes()
