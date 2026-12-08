import test from 'node:test'
import assert from 'node:assert/strict'
import {empty} from '../app/model.mjs'
import {migrate,decode,encode} from '../app/store.mjs'
import {addBills,parseBillRows,parseNotice,parseNoticeFile,readDelimited,shortcutPattern} from '../app/bills.mjs'
import {checkActivity,dividendTotals,impliedUnitCost,listSpending,positionCost,spendingProjection,unlockCoverage} from '../app/activity.mjs'
import {parseUnits,putPosition,recordPositionTrade,setPortfolioCash} from '../app/portfolio.mjs'
import {fetchDividendNotices,fetchPublicMarketQuote,searchPublicMarket} from '../app/market.mjs'
const at='2026-12-08T05:30:00.000Z'
const security={code:'600900',market:'sh',kind:'stock',currency:'CNY'}
const stock={id:'stock',accountId:'broker',name:'虚构股票',category:'权益',security,quantity:parseUnits('300'),cost:839010,
  quote:{kind:'price',price:parseUnits('31.15'),date:'2026-12-08',at:null,source:'虚构报价'}}
function portfolio(){
  const s=empty()
  s.accounts.push({id:'broker',name:'虚构券商',kind:'invest',balance:0,balanceAt:null,apr:null,minimum:null})
  putPosition(s,stock,at)
  setPortfolioCash(s,'broker',5000,at)
  return s
}
test('长江电力示例按单位成本精确换算，极端总成本预警，旧成本不隐式改变',()=>{
  assert.deepEqual(positionCost('unit',parseUnits('27.967'),parseUnits('300'),parseUnits('31.15')),
    {cost:839010,market:934500,profit:95490,suspicious:false})
  assert.equal(positionCost('total',2797,parseUnits('300'),parseUnits('31.15')).suspicious,true)
  assert.equal(positionCost('unit',0,parseUnits('1')).cost,0)
  assert.equal(impliedUnitCost(839010,parseUnits('300')),parseUnits('27.967'))
  const s=portfolio(), old={...s,version:4};delete old.activity
  const migrated=migrate(old), {activity,...remaining}=migrated
  assert.deepEqual(remaining,{...old,version:5})
  assert.deepEqual(activity,empty().activity)
  assert.equal(migrated.accounts[0].balance,939500)
})
test('支付与银行通知分辨用途，亲情卡同笔进待核对，账户余额不变',async()=>{
  const s=portfolio(), balance=s.accounts[0].balance
  const file=`JILIU1|ccb|${at}|动账提醒 账户支出人民币10.00元 2026-12-08 13:30:00
JILIU1|alipay|${at}|基金定投成功 支出10.00元 预计确认日期另外查询
JILIU1|alipay|${at}|交易提醒 你有一笔69.90元的支出
JILIU1|alipay|${at}|亲情卡消费 69.90元 支出`
  const batch=await parseNoticeFile(file)
  assert.equal(batch.skipped,0)
  assert.deepEqual(batch.rows.map(x=>x.kind),['unknown','investment','expense','expense'])
  assert.deepEqual(addBills(s.activity,batch.rows),{added:4,duplicates:0,suspect:2})
  assert.ok(s.activity.bills.every(b=>b.candidate))
  assert.equal(addBills(s.activity,(await parseNoticeFile(file)).rows).duplicates,4)
  assert.equal(listSpending(s,'2026-12').total,0)
  assert.equal(s.accounts[0].balance,balance)
  assert.equal(await parseNotice('验证码 123456，人民币30元支出',{source:'sms',captured:at}),null)
  const quiet=await parseNotice('账户尾号9689523支出人民币10元，账户余额10000元',{source:'abc',captured:at})
  assert.equal(quiet?.amount,1000)
  assert.equal(quiet?.merchant,'')
  assert.ok(!JSON.stringify(s.activity).includes('验证码'))
  assert.doesNotThrow(()=>checkActivity(s))
})
test('官方明细兼容 BOM、账单说明、Excel 日期和不同交易号的同额消费',async()=>{
  const raw='\uFEFF支付宝交易明细\r\n交易时间,收入/支出,金额(元),交易分类,交易对方,交易订单号,交易状态\r\n2026-12-08 13:18:52,支出,10.30,餐饮,虚构商户,ORDER0001,交易成功\r\n2026-12-08 13:18:52,支出,10.30,餐饮,虚构商户,ORDER0002,交易成功\r\n2026-12-08 13:20:00,收入,3.00,退款,虚构商户,ORDER0003,已退款'
  const rows=readDelimited(raw)
  const {rows:entries}=await parseBillRows(rows,'alipay')
  const s=empty()
  assert.equal(entries.length,3)
  const result=addBills(s.activity,entries)
  assert.equal(result.suspect,0)
  for(const row of s.activity.bills){row.status='confirmed';row.category='餐饮'}
  assert.equal(listSpending(s,'2026-12').total,1760)
  assert.equal(addBills(s.activity,(await parseBillRows(rows,'alipay')).rows).duplicates,3)
  const sheet=await parseBillRows([['交易时间','支出','摘要'],[46360.5,12.5,'消费']],'bank')
  assert.equal(sheet.rows[0].amount,1250)
  assert.equal(sheet.rows[0].precision,'second')
  assert.ok(!entries.some(x=>JSON.stringify(x).includes('ORDER000')))
})
test('三个月完整覆盖才计算必要开支，账单不足时不给精确预测',async()=>{
  const s=empty()
  const raw=[['交易时间','支出','摘要'],['2026-09-12 12:00',150,'餐饮'],['2026-10-12 12:00',190,'餐饮'],['2026-11-12 12:00',210,'餐饮']]
  addBills(s.activity,(await parseBillRows(raw,'bank')).rows)
  assert.equal(spendingProjection(s,'2026-12-08'),null)
  s.activity.completeMonths=['2026-09','2026-10','2026-11']
  for(const row of s.activity.bills){row.status='confirmed';row.category='餐饮'}
  assert.equal(spendingProjection(s,'2026-12-08').estimate,20000)
  s.activity.bills[0].status='pending'
  assert.equal(spendingProjection(s,'2026-12-08'),null)
})
test('现金分红、已公告和再投入分开统计，税费与重复交易链接不扩大收益',()=>{
  const s=portfolio()
  recordPositionTrade(s,{id:'cash-record',holdingId:'stock',kind:'dividend',date:'2026-12-08',quantity:null,amount:900,note:''},at)
  s.activity.dividends.push(
    {id:'d1',holdingId:'stock',status:'cash',pay:'2026-12-08',ex:null,gross:1000,tax:100,units:null,link:'cash-record',evidence:''},
    {id:'d2',holdingId:'stock',status:'announced',pay:'2026-12-28',ex:'2026-12-25',gross:2000,tax:0,units:null,link:null,evidence:'示例'},
    {id:'d3',holdingId:'stock',status:'reinvest',pay:'2026-11-01',ex:null,gross:500,tax:50,units:parseUnits('2'),link:null,evidence:''})
  s.activity.coverage.push({id:'phone',name:'话费',target:750,hit:null},{id:'oil',name:'油费',target:1200,hit:null})
  unlockCoverage(s,at)
  const d=dividendTotals(s,'2026-12-08')
  assert.equal(d.month,900);assert.equal(d.year,900);assert.equal(d.reinvested,450)
  assert.equal(s.activity.coverage[0].hit.target,750);assert.equal(s.activity.coverage[1].hit,null)
  assert.deepEqual(decode(encode(s,at)),s)
  const before=s.accounts[0].portfolioCash
  recordPositionTrade(s,{id:'sip-confirm',holdingId:'stock',kind:'sip',date:'2026-12-08',quantity:parseUnits('1'),amount:440,note:'扣款已计入',updateCash:false},at)
  assert.equal(s.accounts[0].portfolioCash,before)
})
test('ETF 目录和价格相互独立，备用源只接纳带日期的最新成交快照',async()=>{
  for(const query of ['515450','红利低波']){
    const r=await searchPublicMarket(query,{fetcher:async()=>{throw Error('offline')}})
    assert.equal(r[0].security.code,'515450')
  }
  const etf={market:'sh',code:'515450',kind:'etf',currency:'CNY'}
  const r=await fetchPublicMarketQuote(etf,{now:at,fetcher:async()=>new Response('',{status:502}),backup:async (url,options)=>{
    assert.equal(url.href,'https://api.ashareapi.com/v1/quote?code=sh515450')
    assert.equal(options.credentials,'omit')
    assert.ok(!options.body)
    return Response.json({ok:true,endpoint:'quote',data:[{date:'2026-12-08',last:'1.52'}]})
  }})
  assert.equal(r.quote.price,parseUnits('1.52'))
  assert.match(r.quote.source,/快照/)
  await assert.rejects(()=>fetchPublicMarketQuote(etf,{now:at,fetcher:async()=>new Response('',{status:502}),backup:async()=>Response.json({ok:true,endpoint:'quote',stale:true,data:[{date:'2026-12-08',last:'1.52'}]})}))
  const dates=await fetchDividendNotices(security,{fetcher:async()=>Response.json({
    meta:{interface:'stock_cn_history_dividend_detail',api_version:'2',data_status:'complete',row_count:1},
    data:[{progress:'实施',announcement_date:'2026-12-01',ex_rights_ex_dividend_date:'2026-12-07',equity_registration_date:'2026-12-06',dividend:5.3}]} )})
  assert.deepEqual(dates,[{notice:'2026-12-01',ex:'2026-12-07',register:'2026-12-06'}])
})

test('快捷指令筛选保留记账字段，去除余额和敏感信息',async()=>{
  const captured='2026-12-08T10:24:00+08:00'
  const pattern=new RegExp(shortcutPattern,'gu')
  const notices=[
    ['ccb','尾号3589账户支出人民币69.90元，2026年12月8日 10:24:00，可用余额人民币5000元。','unknown',6990],
    ['alipay','你有一笔69.90元的支出。商户：虚构便利店；订单号2012345678。','expense',6990],
    ['alipay','已从银行卡扣款10元，10元基金定投成功，预计12月9日确认。','investment',1000]
  ]
  for(const [source,body,kind,amount] of notices){
    const snippet=(body.match(pattern)??[]).join('\n')
    assert.doesNotMatch(snippet,/3589|5000|2012345678|可用余额/)
    const capture=await parseNotice(snippet,{source,captured})
    assert.equal(capture?.amount,amount)
    assert.equal(capture?.kind,kind)
    if(kind==='expense')assert.equal(capture?.merchant,'虚构便利店')
  }
})
