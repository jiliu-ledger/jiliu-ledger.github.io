import {cents,MAX,today,uid} from './model.mjs'

export const billSources={ccb:'建设银行',abc:'农业银行',wechat:'微信',alipay:'支付宝',sms:'银行短信',wallet:'Apple Pay',bank:'银行流水',manual:'手工'}
export const billTypes={expense:'消费',income:'收入',investment:'投资',transfer:'转账',refund:'退款',credit:'信用卡还款',debt:'偿债',unknown:'待判断'}
export const billDirections={out:'支出',in:'收入'}
const shortcutAmount=String.raw`(?:(?:人民币|[¥￥]|RMB)\s*\d[\d,]*(?:\.\d{1,2})?\s*元?|\d[\d,]*(?:\.\d{1,2})?\s*元)`
const shortcutKind='账户支出|扣款|支出|支付成功|支付|消费|付款|亲情卡|入账|存入|收入|退回|退款|定投|申购|赎回|转账|转出|收款|还款|信用卡|偿债|还贷|到账'
export const shortcutPattern=[
  String.raw`(?:${shortcutKind})(?:成功)?(?:金额)?\s*(?:为|[:：])?\s*${shortcutAmount}`,
  String.raw`${shortcutAmount}\s*的?\s*(?:基金)?(?:${shortcutKind})`,
  String.raw`(?:20\d{2}[年月/-]\d{1,2}[月/-]\d{1,2}日?)?\s*\d{1,2}:\d{2}(?::\d{2})?`,
  String.raw`(?:商户名称|商户)[ \t]*[:：][ \t]*[\p{L}·（）() -]{1,35}`,
  shortcutKind
].join('|')
export const normalizeText=value=>String(value??'').normalize('NFKC').trim()
const safeMoney=value=>Number.isSafeInteger(value)&&value>0&&value<=MAX
const isSource=source=>Object.hasOwn(billSources,source)
const isDay=iso=>/^\d{4}-\d{2}-\d{2}$/.test(iso)&&Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().slice(0,10)===iso
export const localBillDay=instant=>new Date(Date.parse(instant)+28800000).toISOString().slice(0,10)
function pad(n){return String(n).padStart(2,'0')}
export function readBillTime(value,fallback=null) {
  if(typeof value==='number'&&value>=30000&&value<=90000){
    const serial=new Date(Date.UTC(1899,11,30)+Math.round(value*86400)*1000)
    return {at:new Date(serial.valueOf()-28800000).toISOString(),precision:value%1===0?'day':'second'}
  }
  const text=normalizeText(value).replace(/年|月|[/.]/g,'-').replace(/日/g,' ').replace(/\s+/g,' ')
  const m=/(20\d{2})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(text)
  if(m){
    if(/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(normalizeText(value))){
      const parsed=Date.parse(normalizeText(value))
      return Number.isFinite(parsed)?{at:new Date(parsed).toISOString(),precision:'second'}:null
    }
    const day=`${m[1]}-${pad(m[2])}-${pad(m[3])}`
    const h=Number(m[4]??0), min=Number(m[5]??0), s=Number(m[6]??0)
    if(!isDay(day)||h>=24||min>=60||s>=60)return null
    return {at:new Date(`${day}T${pad(h)}:${pad(min)}:${pad(s)}+08:00`).toISOString(),precision:m[6]?'second':m[5]?'minute':'day'}
  }
  if(fallback&&Number.isFinite(Date.parse(fallback))){
    const t=/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/.exec(text)
    if(t&&Number(t[1])<24&&Number(t[2])<60&&Number(t[3]??0)<60){
      const day=localBillDay(fallback)
      return {at:new Date(`${day}T${pad(t[1])}:${t[2]}:${t[3]??'00'}+08:00`).toISOString(),precision:'captured'}
    }
    return {at:new Date(fallback).toISOString(),precision:'captured'}
  }
  return null
}

export function billKind(text,direction,source) {
  if(/退款|退回|退货|冲正|撤销|冲回/.test(text))return 'refund'
  if(/基金|定投|申购|赎回|理财申购|券商|银证/.test(text))return 'investment'
  if(/信用卡.{0,8}还款|信用卡还款|归还信用卡/.test(text))return 'credit'
  if(/贷款.{0,8}还款|还贷|偿债|归还本金|房贷|车贷/.test(text))return 'debt'
  if(/转账|提现|内部划转|充值|零钱通/.test(text))return 'transfer'
  if(/消费|付款|支付成功|亲情卡|商户|扫码|餐饮|购物/.test(text))return direction==='in'?'income':'expense'
  if(/工资|薪资|奖金|利息入账/.test(text))return 'income'
  if(direction==='out'&&['wechat','alipay','wallet'].includes(source)&&/支出|支付|扣款/.test(text))return 'expense'
  return 'unknown'
}

function cleanedMerchant(value) {
  const text=normalizeText(value)
  if(!text||/[¥￥]|\d{5,}|验证码|密码|手机号|尾号|银行卡|账号|账户|@/.test(text))return ''
  return text.replace(/[\u0000-\u001f]/g,' ').slice(0,60)
}

const getAmount=value=>{
  if(/^(?:\d[\d,]*)(?:\.\d{1,2})?$/.test(value))try{return cents(value.replaceAll(',',''))}catch{}
  return NaN
}
const noticeAmount=/(?:人民币|RMB|[¥￥])\s*(\d[\d,]*(?:\.\d{1,2})?)(?![\d.])|(\d[\d,]*(?:\.\d{1,2})?)\s*元/gi
const directionOf=text=>{
  if(/退款|退回|退货|存入|入账|收入|到账|收款|赎回/.test(text))return 'in'
  if(/支出|扣款|消费|支付|亲情卡|还款|定投|申购|转出|付款/.test(text))return 'out'
  return null
}
const makeBill=(data)=>({...data,id:uid(),status:'pending',category:null,candidate:null})
async function digest(value) {
  return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('').slice(0,32)
}
export async function parseNotice(body,{source, captured=null}={}) {
  if(!isSource(source))return null
  const text=normalizeText(body).slice(0,4096)
  if(!text||/验证码|动态密码|安全码|OTP/i.test(text)||!/[\u4e00-\u9fa5]/.test(text))return null
  const amounts=[...text.matchAll(noticeAmount)].filter(match=>!/余额|可用余额|授信额度|剩余/.test(text.slice(Math.max(0,match.index-9),match.index)))
    .map(match=>getAmount(match[1]??match[2])).filter(safeMoney)
  const unique=[...new Set(amounts)]
  const direction=directionOf(text), period=readBillTime(text,captured)
  if(unique.length!==1||!direction||!period)return null
  const name=/(?:商户名称|商户|收款方)\s*[:：]\s*([^；;\n，,。]+)/.exec(text)?.[1]
  const kind=billKind(text,direction,source)
  const ref=/(?:交易单号|订单号|流水号)\s*[:：]?\s*([a-z0-9_-]{8,64})/i.exec(text)?.[1]
  return makeBill({source,...period,amount:unique[0],direction,kind,merchant:cleanedMerchant(name),
    sub:/亲情卡/.test(text)?'family':'notice',reference:ref?await digest(source+':'+ref):null,
    signature:await digest([source,period.at,unique[0],direction,kind,normalizeText(text)].join('|'))})
}

export async function parseNoticeFile(text) {
  const blocks=String(text).replace(/^\uFEFF/,'').split(/(?:^|\r?\n)JILIU1\|/)
  if(blocks[0].trim())throw Error('快捷指令文件需使用积流模板。也可以导入 CSV、XLSX 或手工补录。')
  if(blocks.length>10001)throw Error('文件记录过多，请分开导入。')
  const rows=[], seen=new Map()
  let skipped=0
  for(const block of blocks.slice(1)){
    const [, source, captured, line]=/^([a-z]+)\|([^|\r\n]+)\|([\s\S]*)/.exec(block)??[]
    const entry=source&&await parseNotice(line,{source,captured})
    if(entry){
      const count=(seen.get(entry.signature)??0)+1
      seen.set(entry.signature,count)
      if(count>1)entry.signature+='-'+count
      rows.push(entry)
    }else skipped++
  }
  return {rows,skipped}
}

export function readDelimited(text) {
  const source=String(text).replace(/^\uFEFF/,'')
  const header=source.split(/\r?\n/).slice(0,60).find(line=>/时间|日期|date|time/i.test(line)&&/金额|money|amount/i.test(line))??source.slice(0,300).split(/\r?\n/)[0]
  const sep=['\t',',',';'].sort((a,b)=>header.split(b).length-header.split(a).length)[0]
  const rows=[]
  let row=[],cell='',quoted=false
  for(let i=0;i<source.length;i++){
    const ch=source[i]
    if(ch==='"'){
      if(quoted&&source[i+1]==='"'){cell+='"';i++}
      else if(quoted||cell==='')quoted=!quoted
      else cell+='"'
    }else if(!quoted&&(ch===sep||ch==='\n'||ch==='\r')){
      row.push(cell);cell=''
      if(ch!==sep){rows.push(row);row=[];if(ch==='\r'&&source[i+1]==='\n')i++}
    }else cell+=ch
    if(rows.length>10050||row.length>100||cell.length>6000)throw Error('账单文件超出单次导入范围。')
  }
  if(quoted)throw Error('账单存在未闭合引号，请重新导出。')
  if(row.length||cell)rows.push([...row,cell])
  return rows
}

const aliasKey=x=>normalizeText(x).toLowerCase().replace(/[\s()（）:：_\-*￥¥]/g,'')
const aliases={
  date:['交易时间','交易日期','记账日期','记账日','交易日期时间','入账时间','入账日期','账单时间','创建时间','交易创建时间','付款时间','时间','日期','datetime','date','time'],
  amount:['金额','金额元','交易金额','交易金额元','发生额','收支金额','人民幣金额','amount','money'],
  paid:['支出','支出金额','借方发生额','借方金额','付款金额','消费金额','支付金额'],
  received:['收入','收入金额','贷方发生额','贷方金额','收款金额'],
  direction:['收支','收支类型','收/支','收入/支出','借贷标志','方向','收支方向','资金流向','direction'],
  category:['交易类型','消费类型','交易分类','账单分类','交易类别','用途','摘要','业务类型','交易说明'],
  merchant:['交易对方','对方名称','商户名称','对手名称','对方户名','商家名称','商户','收款方','merchant'],
  reference:['交易单号','交易订单号','订单号','交易号','流水号','交易流水号','交易单号商户单号','transactionid'],
  status:['当前状态','交易状态','状态','status']
}
function possibleHeader(row){
  const cells=row.map(aliasKey)
  return Object.fromEntries(Object.entries(aliases).map(([key,list])=>[key,cells.findIndex(cell=>list.some(alias=>cell===aliasKey(alias)))]))
}
function numericCell(val){
  const text=normalizeText(val).replace(/^(?:人民币|CNY|RMB|[¥￥])\s*/i,'').replace(/\s*元$/,'').replaceAll(',','')
  if(!/^[+-]?\d+(?:\.\d{1,2})?$/.test(text))return null
  try{return cents(text,{signed:true})}catch{return null}
}
export async function parseBillRows(rows,source='bank'){
  if(!isSource(source))throw Error('请选择账单来源。')
  const position=rows.slice(0,80).findIndex(row=>{
    const h=possibleHeader(row);return h.date>=0&&(h.amount>=0||h.paid>=0||h.received>=0)
  })
  if(position<0)throw Error('找不到交易日期和金额列。请选择完整账单，或重新导出 CSV。')
  const h=possibleHeader(rows[position]), output=[], occurrences=new Map()
  let skipped=0
  for(const row of rows.slice(position+1)){
    if(row.every(cell=>!normalizeText(cell)))continue
    const field=name=>row[h[name]]
    const date=readBillTime(field('date'))
    const status=normalizeText(field('status'))
    if(!date||/关闭|取消|待付款|失败|未支付|处理中|已全额退款/.test(status)){skipped++;continue}
    const signed=numericCell(field('amount')), paid=numericCell(field('paid')), received=numericCell(field('received'))
    if(paid&&received){skipped++;continue}
    const amount=Math.abs(paid||received||signed||0)
    const hint=normalizeText(field('direction'))
    const info=normalizeText(field('category'))
    const direction=paid?'out':received?'in':/收入|收款|贷|转入|^入$|^in$/i.test(hint)?'in':
      /支出|付款|借|转出|^出$|^out$/i.test(hint)||signed<0?'out':directionOf(info)
    if(!direction||!safeMoney(amount)){skipped++;continue}
    const merchant=cleanedMerchant(field('merchant'))
    const kind=billKind(info+' '+hint+' '+merchant,direction,source)
    const token=normalizeText(field('reference'))
    const reference=/^[\w-]{8,120}$/.test(token)?await digest(source+':'+token):null
    const base=[source,date.at,amount,direction,kind,merchant].join('|')
    const nth=(occurrences.get(base)??0)+1
    occurrences.set(base,nth)
    output.push(makeBill({source,...date,amount,direction,kind,merchant,sub:'statement',reference,signature:await digest(base+'|'+nth)}))
  }
  return {rows:output,skipped}
}
export function csvText(bytes){
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch{return new TextDecoder('gb18030').decode(bytes)}
}

export function addBills(activity,rows) {
  const exact=new Set(), signedIds=new Set(), nearby=new Map(), legacy=new Map()
  const isBank=b=>['ccb','abc','sms','bank'].includes(b.source)
  const keyOf=b=>[b.direction,b.amount].join(':')
  function index(row){
    exact.add(row.signature)
    if(row.reference)signedIds.add([row.source,row.direction,row.amount,row.reference].join('|'))
    if(row.status==='ignored')return
    const key=keyOf(row), minute=Math.floor(Date.parse(row.at)/60000)
    if(row.source==='bank'&&row.precision==='captured'&&row.kind==='unknown')legacy.set(key+localBillDay(row.at),row)
    const bucket=nearby.get(key)??new Map(), list=bucket.get(minute)??[]
    list.push(row);bucket.set(minute,list);nearby.set(key,bucket)
  }
  for(const row of activity.bills)index(row)
  let added=0,duplicates=0,suspect=0
  for(const row of rows){
    if(exact.has(row.signature)||row.reference&&signedIds.has([row.source,row.direction,row.amount,row.reference].join('|'))){duplicates++;continue}
    const time=Math.floor(Date.parse(row.at)/60000), bucket=nearby.get(keyOf(row))
    let match
    for(let m=time-5;m<=time+5&&!match;m++){
      match=bucket?.get(m)?.find(old=>{
        if(old.precision==='day'||row.precision==='day')return false
        if(old.source===row.source&&old.reference&&row.reference&&old.reference!==row.reference&&old.sub==='statement'&&row.sub==='statement')return false
        const close=Math.abs(Date.parse(old.at)-Date.parse(row.at))<=180000
        const sameMerchant=Boolean(row.merchant&&normalizeText(row.merchant)===normalizeText(old.merchant))
        const bankPair=isBank(old)!==isBank(row)
        const family=old.source==='alipay'&&row.source==='alipay'&&(old.sub==='family'||row.sub==='family')
        const twoImports=old.source===row.source&&old.sub!==row.sub
        const sameKind=old.kind===row.kind||old.kind==='unknown'||row.kind==='unknown'
        const possiblePurchase=bankPair&&[old.kind,row.kind].includes('investment')&&[old.kind,row.kind].some(k=>['expense','unknown'].includes(k))
        const copies=old.signature===row.signature.split('-')[0]
        return close&&(family||possiblePurchase||copies||sameKind&&(bankPair||sameMerchant||twoImports))
      })
    }
    // Older pasted bank rows may carry an import time. Suggest review, never merge by amount.
    if(!match&&row.source==='ccb')match=legacy.get(keyOf(row)+localBillDay(row.at))
    if(match){row.candidate=match.id;if(match.status==='pending'&&!match.candidate)match.candidate=row.id;suspect++}
    const learned=activity.rules.find(rule=>rule.merchant===normalizeText(row.merchant))
    if(!match&&learned&&['expense','refund'].includes(row.kind))row.category=learned.category
    activity.bills.push(row);index(row);added++
  }
  return {added,duplicates,suspect}
}

export function createManualBill(form){
  const direction=form.direction, kind=form.kind, amount=cents(form.amount)
  const period=readBillTime(form.date)
  if(!period||!safeMoney(amount)||!Object.hasOwn(billDirections,direction)||!Object.hasOwn(billTypes,kind))throw Error('请核对日期、类型和金额。')
  const id=uid()
  return {...makeBill({source:'manual',...period,amount,direction,kind,merchant:cleanedMerchant(form.merchant),
    sub:'manual',reference:null,signature:'manual-'+id}),id}
}
export function billDayNow(){return today()}

// Raw Shortcuts logs are append-only. No notification text enters the ledger.
export function noticeSource(label,fallback){
  if(/建行|建设银行|\bccb\b/i.test(label))return 'ccb'
  if(/微信|wechat/i.test(label))return 'wechat'
  return fallback
}

export async function parseRawLog(text,{source='bank',anchor=today(),captured=null}={}){
  const lines=String(text).replace(/^\uFEFF/,'').split(/\r\n?|\n/).map(normalizeText).filter(Boolean)
  if(lines.length>10000||!isDay(anchor))throw Error('请核对截止日期，每批最多一万行。')
  const rows=[],seen=new Map(),missing=[]
  let skipped=0,inferred=0
  for(const line of lines){
    if(line.length>4096||/验证码|动态密码|安全码|OTP|支付失败|扣款失败|交易失败|未支付|待支付|待付款|待扣款|即将扣|预计扣|拟扣|支付取消|已取消|请勿|\d+\.\d{3,}元/i.test(line)){skipped++;continue}
    const src=source==='bank'?noticeSource(line,source):source
    const date=/(?:^|[^\d])(?:(20\d\d)[年./-])?(\d{1,2})月(\d{1,2})日\s*(?:(\d{1,2})\s*[时:]\s*(\d{1,2})分?(?:[: ]?(\d{1,2})秒)?)?/.exec(line)
    let body=line, guess=false
    if(date){
      const [,year,m,d,h,min,sec]=date
      const suffix=pad(m)+'-'+pad(d)
      const day=(year||Number(anchor.slice(0,4))-Number(suffix>anchor.slice(5)))+'-'+suffix
      if(!isDay(day)||Number(h)>23||Number(min)>59||Number(sec)>59){skipped++;continue}
      body=day+(h?' '+pad(h)+':'+pad(min)+(sec?':'+pad(sec):''):'')+' '+line
      guess=!year
    }
    if(/支付成功|付款成功/.test(body)&&!/(?:人民币|[¥￥]|RMB|元)/i.test(body)){
      body=body.replace(/((?:支付|付款)成功\s*:?\s*)(\d+(?:\.\d{1,2})?)(?=\s|$)/,'$1¥$2')
    }
    const stamp=readBillTime(body)
    if(!stamp&&/(?:20\d{2}[-年/.]\d{1,2}|\d{1,2}月\d{1,2}日)/.test(body)){skipped++;continue}
    const entry=await parseNotice(body,{source:src,captured:captured||anchor+'T00:00:00+08:00'})
    if(!entry){skipped++;continue}
    const key=await digest([src,normalizeText(line)].join('|'))
    const count=(seen.get(key)??0)+1
    seen.set(key,count)
    if(guess)entry.signature='ym-'+key
    if(!stamp){
      // An undated line has a stable identity even when a later import supplies a different time.
      entry.signature='raw-'+key
      if(!captured){missing.push(entry)}
    }
    if(count>1)entry.signature+='-'+count
    if(guess)inferred++
    if(stamp||captured)rows.push(entry)
  }
  return {rows,missing,inferred,skipped}
}
