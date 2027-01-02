import test from 'node:test'
import assert from 'node:assert/strict'
import {empty,snapshot} from '../app/model.mjs'
import {validate,decode,encode} from '../app/store.mjs'
import {addBills,noticeSource,parseNotice,parseRawLog} from '../app/bills.mjs'
import {listSpending} from '../app/activity.mjs'
import {candidates,planAssets} from '../app/recognition.mjs'

const at='2026-03-10T04:05:00.000Z'
const raw='您尾号0000的储蓄账户12月28日17时42分支出人民币8.03元。点击查看>>'
const bank={source:noticeSource('积流建行账单.txt','bank'),anchor:'2026-01-02'}
const wx={...bank,source:noticeSource('积流微信账单.txt','bank')}
function fixture(){
  const state=empty()
  state.accounts=['建行0000','银河证券','华宝证券','测试基金'].map((name,i)=>({
    name,id:'a'+i,kind:i?'invest':'daily',balance:1000,apr:null,minimum:null,balanceAt:at,...(i&&i<3?{portfolioCash:1000}:{})
  }))
  snapshot(state,[],{},at)
  return state
}
test('原文解析跨年，追加导入，验证码和失败通知，正文不落盘',async()=>{
  const s=fixture(),log=raw+'\n验证码 112233 支付成功12.34元\n支付失败退款10元'
  const a=await parseRawLog(log,bank)
  assert.equal(a.skipped,2)
  const b=a.rows[0]
  assert.deepEqual([b.at,b.amount,b.source,b.kind,b.direction],['2025-12-28T09:42:00.000Z',803,'ccb','unknown','out'])
  assert.equal(addBills(s.activity,a.rows).added,1)
  const c=await parseRawLog(log+'\n1月1日8时30分基金申购人民币17.20元',bank)
  assert.equal(c.rows[1].kind,'investment')
  assert.equal(addBills(s.activity,c.rows).added,1)
  assert.equal(addBills(s.activity,(await parseRawLog(log,bank)).rows).added,0)
  assert.equal(s.accounts[0].balance,1000)
  assert.equal(listSpending(s,'2025-12').total,0)
  assert.doesNotMatch(encode(s,at),/储蓄账户|验证码|点击查看/)
  validate(s)
})
test('不同来源保留同额记录，提示疑似同笔，旧手粘贴仍可核对',async()=>{
  const s=fixture()
  const first=await parseNotice(raw,{source:'bank',captured:'2025-12-28T11:10:00Z'})
  addBills(s.activity,[first])
  assert.equal(addBills(s.activity,(await parseRawLog(raw,bank)).rows).suspect,1)
  const other=await parseRawLog('12月28日17时43分 微信支付成功8.03元\n12月28日20时43分 微信支付成功8.03元',wx)
  assert.equal(other.rows[0].source,'wechat')
  assert.deepEqual(addBills(s.activity,other.rows),{suspect:1,added:2,duplicates:0})
  validate(s)
})
test('缺日期不冒充采集时间，重复正文按出现次数区分',async()=>{
  const msg='微信支付成功 16.20元'
  const a=await parseRawLog(msg+'\n'+msg,wx)
  assert.equal(a.rows.length,0)
  assert.equal(a.missing.length,2)
  assert.notEqual(a.missing[0].signature,a.missing[1].signature)
  assert.equal((await parseRawLog(msg,wx)).missing[0].signature,a.missing[0].signature)
  assert.equal((await parseRawLog('2月30日8时10分支出10元',bank)).rows.length,0)
})
const sheet='银河证券\n总资产 9999.99\n资金余额 32.50\n名称 持仓 可用 成本价 现价\n示例股 200 100 6.125 7.50\n600123'
test('截图表格区分持有和可用、总额和现金，更新后备份往返',()=>{
  const state=fixture(),rows=candidates(sheet,state)
  assert.deepEqual(rows.map(r=>r.type),['total','cash','position'])
  const {next}=planAssets(state,[...candidates('建设银行 尾号0000\n账户余额 1,234.56元',state),...rows.slice(1)],at)
  assert.equal(next.accounts[0].balance,123456)
  assert.equal(next.accounts[1].balance,153250)
  assert.equal(next.holdings[0].position.cost,122500)
  assert.equal(next.holdings[0].position.quantity,200000000)
  assert.equal(next.snapshots.length,2)
  assert.equal(state.holdings.length,0)
  assert.equal(next.activity.bills.length,0)
  validate(next)
  assert.deepEqual(decode(encode(next,at)).holdings,next.holdings)
  assert.throws(()=>planAssets(next,rows.slice(1),at),/无需重复/)
  assert.throws(()=>planAssets(state,[{...rows[0],account:'a1'}],at),/持仓计价/)
})
test('不同券商同一代码独立，冲突、估值不符、缺失字段均不破坏原资产',()=>{
  const s=fixture(),r=candidates(sheet,s).at(-1)
  const {next}=planAssets(s,[r,{...r,account:'a2'}],at)
  assert.equal(next.holdings.length,2)
  assert.throws(()=>planAssets(next,[{...r,price:'2'},{...r,unit:'6'}],at),/重复/)
  assert.throws(()=>planAssets(next,[{...r,quantity:'400',unit:''}],at),/成本/)
  assert.throws(()=>planAssets(next,[{...r,value:'99'}],at),/市值/)
  assert.throws(()=>planAssets(next,[{...r,cost:'100'}],at),/成本/)
  const updated=planAssets(next,[{...r,unit:'0.12'}],at)
  assert.ok(updated.warnings.length>0)
  assert.deepEqual(updated.next.holdings[1],next.holdings[1])
  assert.equal(next.holdings[0].position.cost,122500)
  validate(updated.next)
})
test('基金精度、银行卡匹配、遮挡和币种限制',()=>{
  const s=fixture()
  const fund=candidates('测试基金\n基金代码 000111 名称 示例基金\n持有份额 123.12 单位成本 2.2 单位净值 2.4',s)[0]
  const {next}=planAssets(s,[fund],at)
  assert.equal(next.holdings[0].position.cost,27086)
  assert.equal(next.accounts[3].balance,1000)
  assert.equal(candidates('建设银行 尾号8888 余额 99.10',s)[0].account,'')
  for(const t of ['账户余额 ****','账户余额 1.2万元','账户余额 2.2 美元','信用卡可用余额 123.45'])assert.equal(candidates(t,s).length,0)
  validate(next)
})
test('不把未说明口径的成本当作总成本，已有持仓可按完整名称找到',()=>{
  const s=fixture()
  const r=candidates('银河证券\n模拟证券 600123\n持股数量 200\n持仓成本 5.10\n现价 6.00',s)[0]
  assert.equal(r.ambiguous,'5.10')
  assert.equal(r.cost,'')
  assert.throws(()=>planAssets(s,[r],at),/成本/)
  const {next}=planAssets(s,[{...r,unit:'5.10'}],at)
  const after=candidates('银河证券\n模拟证券\n持股数量 150 可用数量 50\n成本价 5.15 现价 5.88',next)[0]
  assert.equal(after.code,'600123')
  assert.equal(after.quantity,'150')
})

test('多卡总览有信用卡页签，只读取相应尾号的实际余额',()=>{
  const s=fixture()
  const rows=candidates('账户总览\n银行卡\n储蓄卡 信用卡\n建设银行 (0000)\n可用余额(元) 详情\n12;,345.67\n其他 (8888)\n可用余额(元)\n点击查询',s)
  assert.equal(rows.length,1)
  assert.equal(rows[0].account,'a0')
  assert.equal(rows[0].amount,'12345.67')
  assert.equal(candidates('截图更新资产\n未识别到余额或持仓\n账户余额 99.98',s).length,0)
})
test('列表与深色基金卡片仅采集市值，跨图重复拦截，确认中保留提示',()=>{
  const s=fixture()
  const list=candidates('我的持有\n名称 金额/昨日收益 持有收益/率\n示例海外指数 1.222.34 -22.03\n(QDII)A +0.99 -2.33%\n测试债券 201.10 12.32',s)
  const dark=candidates('持仓基金\n示例海外指数发起 (QDII) A\n单位净值 1.0123\n资产市值 日收益 持仓收益/率\n1,221.12 1.03 0.44\n示例海外指数发起 (QDII) I\n交易确认中\n单位净值 1.23\n资产市值 日收益 持仓收益/率\n211.33 -- --',s)
  assert.equal(dark.length,2)
  assert.equal(dark[1].pending,true)
  assert.equal(list.length,2)
  for(const x of [...list,...dark])x.account='a1'
  assert.throws(()=>planAssets(s,[list[0],dark[0]],at),/同名/)
  const {next}=planAssets(s,list,at)
  assert.equal(next.accounts[1].balance,143344)
  const updated=planAssets(next,dark,at).next
  assert.equal(updated.holdings.length,3)
  assert.equal(updated.holdings[0].value,122112)
  validate(updated)
})
test('市值快照保留原代码、数量、成本，重复导入不增仓',()=>{
  const s=fixture()
  const {next}=planAssets(s,[candidates(sheet,s).at(-1)],at)
  const entry={type:'fund',name:'示例股',account:'a1',amount:'1520.11'}
  const updated=planAssets(next,[entry],at).next
  assert.equal(updated.holdings.length,1)
  assert.equal(updated.holdings[0].position.quantity,200000000)
  assert.equal(updated.holdings[0].position.cost,122500)
  assert.equal(updated.accounts[1].balance,153011)
  validate(updated)
  assert.throws(()=>planAssets(updated,[entry],at),/无需重复/)
})

test('全屏中文 OCR 列间引号与缺失成本',()=>{
 const s=fixture()
 assert.equal(candidates('支付宝基金\n名称 金额/昨日收益 持有收益/率\n虚构债券”345.12 ”+2.32',s)[0].amount,'345.12')
 const p=candidates('证券账户\n模拟证券 600123\n现价 9.53',s)[0]
 assert.deepEqual([p.quantity,p.unit,p.cost,p.price],['','','','9.53'])
})
