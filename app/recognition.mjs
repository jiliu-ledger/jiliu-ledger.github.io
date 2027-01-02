import {cents,money,snapshot,time,today,uid} from './model.mjs'
import {tracked,parseUnits,formatUnits,unitValue,putPosition,setPortfolioCash} from './portfolio.mjs'
import {positionCost,impliedUnitCost} from './activity.mjs'
import {marketCnyStockCode} from './market.mjs'

// Only the local worker receives pixels. Return text and confidence, never persist the image.
export async function readScreens(files,progress=()=>{},signal,state={accounts:[],holdings:[]}){
  if(!files.length)return []
  signal?.throwIfAborted()
  if(files.length>10||files.some(f=>f.size>14*1024*1024||!/^image\/(png|jpeg|webp)$/i.test(f.type)))throw Error('一次选择 1 至 10 张 PNG、JPEG 或 WebP 截图，每张不超过 14 MB。')
  progress('加载本机 OCR 模块')
  const {default:ocr}=await import('./ocr-engine.mjs')
  const local=path=>new URL(path,import.meta.url).href
  const results=[]
  let worker,timer,stop
  const cancelled=new Promise((_,reject)=>{stop=reason=>reject(Error(typeof reason==='string'?reason.slice(0,240):'识别中断或超时。'))})
  signal?.addEventListener('abort',stop)
  const limit=promise=>{
    clearTimeout(timer)
    timer=setTimeout(stop,90000)
    return Promise.race([promise,cancelled])
  }
  try{
    progress('初始化中文识别引擎')
    const ready=ocr.createWorker('chi_sim',1,{workerPath:local('ocr-worker.js'),corePath:local('ocr-core.js'),
      langPath:local('./'),workerBlobURL:false,cacheMethod:'none',errorHandler:err=>stop(typeof err==='string'?err:err?.message)})
    try{worker=await limit(ready)}catch(error){ready.then(w=>w.terminate(),()=>{});throw error}
    await limit(worker.setParameters({tessedit_pageseg_mode:'6',preserve_interword_spaces:'1'}))
    for(const file of files){
      signal?.throwIfAborted()
      progress('正在识别第 '+(results.length+1)+' / '+files.length+' 张…')
      const started=performance.now()
      progress('读取图片 '+(results.length+1))
      let bitmap
      try{bitmap=await limit(createImageBitmap(file))}
      catch{
        const url=URL.createObjectURL(file)
        try{
          bitmap=new Image()
          bitmap.src=url
          await limit(bitmap.decode())
        }finally{URL.revokeObjectURL(url)}
      }
      const canvas=document.createElement('canvas')
      const scale=Math.min(1,1100/bitmap.width,2400/bitmap.height)
      canvas.width=Math.round(bitmap.width*scale)
      canvas.height=Math.round(bitmap.height*scale)
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      bitmap.close?.()
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
      const data=pixels.data
      let dark=0
      for(let i=0;i<data.length;i+=160)if(data[i]+data[i+1]+data[i+2]<330)dark++
      if(dark>data.length/320){
        for(let i=0;i<data.length;i+=4)for(let j=0;j<3;j++)data[i+j]=255-data[i+j]
        ctx.putImageData(pixels,0,0)
      }
      progress('中文文字识别 '+(results.length+1))
      const {data:out}=await limit(worker.recognize(canvas,{}, {text:true}))
      let text=out.text,raw=text,confidence=out.confidence
      progress('解析截图字段')
      if(!candidates(text,state).length&&!/美元|港币|港元|美金|USD|HKD|信用卡|截图更新资产/i.test(text)){
        progress('按屏幕位置重读分散的文字和数字')
        await limit(worker.setParameters({tessedit_pageseg_mode:'11'}))
        const {data:retry}=await limit(worker.recognize(canvas,{}, {text:true,blocks:true}))
        await limit(worker.setParameters({tessedit_pageseg_mode:'6'}))
        raw+='\n第二次识别\n'+retry.text
        const aligned=alignRows(retry.blocks)
        for(const alternative of [aligned,retry.text]){
          if(alternative&&candidates(alternative,state).length){
            text=alternative
            confidence=Math.min(80,retry.confidence)
            break
          }
        }
      }
      canvas.width=canvas.height=1
      results.push({text,raw,confidence,ms:Math.round(performance.now()-started)})
    }
    return results
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',stop)
    await worker?.terminate()
  }
}

// Sparse OCR returns separate blocks for columns. Restore the visual row order.
function alignRows(blocks=[]){
  const lines=(blocks||[]).flatMap(b=>b.paragraphs.flatMap(p=>p.lines))
  const rows=[]
  for(const {bbox:b,text} of lines.sort((a,b)=>a.bbox.y0-b.bbox.y0)){
    const mid=(b.y0+b.y1)/2
    let row=rows.at(-1)
    if(!row||Math.abs(row.mid-mid)>Math.min(row.h,b.y1-b.y0)*0.55){
      row={mid,h:b.y1-b.y0,items:[]}
      rows.push(row)
    }
    row.items.push({x:b.x0,text:text.trim()})
  }
  return rows.map(r=>r.items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')).join('\n')
}

const compact=s=>s.normalize('NFKC').replace(/[ \t]+/g,' ').replace(/(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])/g,'').replace(/(?<=\d) *([.,]) *(?=\d)/g,'$1').trim()
const number=String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,6})?(?![.\d,%万亿])`
const clean=s=>s?.replaceAll(',','')||''
const get=(s,key)=>clean(new RegExp('(?:'+key+')\\s*(?:\\(元\\))?\\s*:?\\s*[¥￥]?\\s*('+number+')').exec(s)?.[1])
const institutions=[['建行','建设银行'],['农行','农业银行'],['工商银行','工行'],['中国银行','中行'],['招商银行','招行'],['华宝','华宝证券'],['银河','银河证券'],['零钱通'],['理财通'],['余额宝'],['支付宝'],['微信','零钱']]
function suggest(accounts,text,type,code,holdings){
  let list=accounts.filter(a=>eligible(a,type))
  const digits=/(?:尾号|尾数|\*{2,}|[（(])\s*(\d{4})(?!\d)/.exec(text)?.[1]
  if(digits&&type==='balance')list=list.filter(a=>a.name.includes(digits))
  const aliases=institutions.find(group=>group.some(x=>text.includes(x)))
  if(aliases)list=list.filter(a=>aliases.some(x=>a.name.includes(x)))
  else if(!digits){
    list=list.filter(a=>text.includes(a.name)||code&&holdings.some(h=>h.accountId===a.id&&h.position?.security.code===code))
  }
  return list.length===1?list[0].id:''
}
export function eligible(a,type){
  if(type==='position'||type==='fund')return a.kind==='invest'
  if(type==='cash')return tracked(a)
  if(type==='total')return a.kind==='invest'&&!tracked(a)
  return a.kind!=='debt'&&!tracked(a)
}

const codePattern=/(?<![\d.,])(?:SH|SZ|BJ)?(\d{6})(?![\d.,])/i
const qtyPattern='持有份额|持仓份额|持股[数效]量|持仓数量|股票余额|证券数量|总份额|持股|持仓|份额|数量'
const unitPattern='持仓成本价|单位成本|成本单价|平均成本|成本价|摊薄成本|买入均价'
const pricePattern='最新净值|单位净值|最新价|现价|市价|净值'
const totalPattern='总成本|成本金额|成本总额|持仓总成本'
function tableColumns(line){
  const parts=line.match(/持仓数量|持股数量|持有份额|持仓|持股|数量|份额|市值|可用数量|可用|成本价|成本|现价|最新价|盈亏比例|盈亏|收益率|涨跌幅|单位净值|净值/g)||[]
  const keys=parts.map(s=>/持|数量$|份额/.test(s)&&!s.includes('可用')?'quantity':s.includes('成本')?'unit':s==='市值'?'value':/现价|最新价|净值/.test(s)?'price':'skip')
  return keys.includes('quantity')&&keys.includes('unit')?keys:null
}
function tableRow(line,keys){
  const tokens=line.trim().split(/\s+/)
  const parts=tokens.filter(t=>/^[+\-¥￥]?[\d,.]+%?$/.test(t))
  if(!keys||parts.length!==keys.length)return null
  const obj={}
  keys.forEach((k,i)=>{if(k!=='skip'&&new RegExp('^'+number+'$').test(parts[i]))obj[k]=clean(parts[i])})
  return obj
}

// Recognize rows only inside a known layout. A price, daily gain or return
// must never fill a missing market value.
const figure=String.raw`(?:\d{1,3}(?:[.,;]+\d{3})+|\d+)\.\d{2}`
function readAmount(token){
  const value=token.replace(/[.,;]+(?=\d{3}(?:[.,;]|$))/g,'')
  if(!/^\d+\.\d{2}$/.test(value))return ''
  try{return cents(value)>0?value:''}catch{return ''}
}
function fundName(raw){
  return raw.replace(/(\d)O(?=ETF)/gi,'$10')
    .replace(/\s*\(QD[I1DN]+\)?\s*人?\s*([ACIEB1]?).*$/i,(_,suffix)=>'(QDII)'+(suffix==='1'?'I':suffix.toUpperCase()))
    .split(/\s+(?=[\u3400-\u9fff]{2,4}$)/)[0].replace(/\s+/g,'').trim()
}
export const fundKey=s=>compact(s).toUpperCase().replace(/发起式?|[\s()·-]/g,'')
function layoutRows(lines,state){
  const text=lines.join('\n')
  const rows=[]
  const card=/银行卡|账户总览|储蓄卡|龙卡通/.test(text)&&/可用余额|可用金额/.test(text)
  if(card&&/\(\d{4}\)/.test(text)){
    let tail='',bank=''
    for(const [i,line] of lines.entries()){
      const found=/\((\d{4})\)/.exec(line)
      if(found){
        tail=found[1]
        bank=line.match(/[\u3400-\u9fff]{2,6}银行/)?.[0]||''
      }
      if(!tail||!/可用(?:余额|金额)/.test(line))continue
      const rest=line.split(/可用(?:余额|金额)/).at(-1)
      const next=lines[i+1]||''
      const token=new RegExp('(?:^|[¥￥: )])('+figure+')(?![\\d.%万亿])').exec(rest)?.[1]||
        new RegExp('^[¥￥]?\\s*('+figure+')(?=\\s|元|$)').exec(next)?.[1]
      const amount=token&&!/查询|\*{2}|额度|应还|信用卡/.test(rest)?readAmount(token):''
      if(amount){
        const label=bank+' 尾号'+tail+' · 可用余额'
        rows.push({type:'balance',label,amount,account:suggest(state.accounts,label,'balance','',state.holdings),verify:true})
      }
      tail=''
    }
    return rows
  }
  const header=lines.findIndex((s,i)=>/金额.*昨日|名称.*金额.*持有/.test(lines.slice(i,i+2).join(' '))&&/金额|名称/.test(s))
  const push=(raw,token,pending=false)=>{
    const name=fundName(raw),amount=readAmount(token)
    if(!amount||!/[\u3400-\u9fff]{2}/.test(name)||name.length>50||/市场热点|提示|查看|交易确认|产品推荐|卡号|\d{8}/.test(name))return
    const matches=state.holdings.filter(h=>fundKey(h.name)===fundKey(name))
    rows.push({type:'fund',label:'基金市值',name,amount,pending,account:matches.length===1?matches[0].accountId:''})
  }
  if(header>=0&&/我的持有|持有收益|基金/.test(text)){
    for(let i=header+1;i<lines.length;i++){
      const line=lines[i]
      if(/更多产品|基金市场|去市场/.test(line))break
      const match=new RegExp('^(.{2,60}?)\\s+('+figure+')(?=\\s|$)').exec(line)
      if(!match&&/^[\u3400-\u9fff]{2,24}[ACIEB]?$/.test(line)&&!/收益|金额|名称|昨日|交易|市值|余额/.test(line)){
        const token=/^([\d,]+\.\d{2})(?:\s|$)/.exec(lines[i+1]||'')
        if(token&&/\s+[+\-]/.test(lines[i+1]))push(line,token[1])
      }
      if(!match||/^(定投|金选)|收益|交易|余额/.test(match[1]))continue
      const part=/^((?:\d+ETF联接)?\(QD[IDN1]+\)?[A-Z1]?)/i.exec(lines[i+1]||'')
      push(match[1]+(part?.[1]||''),match[2])
    }
    return rows
  }
  if(/资产市值/.test(text)&&/单位净值/.test(text)&&/持仓基金|持仓收益/.test(text)){
    for(const [i,line] of lines.entries()){
      if(!/^资产市值/.test(line))continue
      const nav=lines[i-1]||''
      if(!/单位净值/.test(nav))continue
      const pending=/确认中|待确认/.test(lines[i-2]||'')
      const token=new RegExp('^[¥￥]?\\s*('+figure+')(?=\\s|$)').exec(lines[i+1]||'')?.[1]
      if(token)push(lines[i-(pending?3:2)]||'',token,pending)
    }
    return rows
  }
  return null
}

export function candidates(text,state){
  if(text.length>60000)throw Error('文字过长，请分批处理。')
  text=text.normalize('NFKC').replace(/[“”‘’|丨]+/g,' ').replace(/([数额值价])\s*[:·]\s*(?=[¥￥\d])/g,'$1 ')
  const lines=text.split(/\r?\n/).map(compact).filter(Boolean)
  const all=lines.join('\n'),result=[]
  if(lines.length>2000)throw Error('识别内容过多，请裁剪后重试。')
  if(/港币|美元|港元|美金|\b(?:USD|HKD)\b/i.test(all))return []
  if(/截图更新资产|识别并核对|未识别到余额或持仓/.test(all))return []
  const layout=layoutRows(text.split(/\r?\n/).map(l=>l.normalize('NFKC').trim().replace(/(ETF[\u3400-\u9fff]{2,12})\s+[\u3400-\u9fff]{2,4}$/i,'$1')).map(compact).filter(Boolean),state)
  if(layout?.length)return layout
  if(layout&&/信用卡|银行卡|我的持有|持仓基金/.test(all))return []
  const add=row=>{
    const account=suggest(state.accounts,all,row.type,row.code,state.holdings)
    result.push({...row,account})
    if(result.length>100)throw Error('单张截图最多支持 100 个项目。')
  }
  const labels='可用金额|可用余额|账户余额|卡内余额|人民币余额|活期余额|资金余额|可用资金|现金余额|资金可用|总资产|资产总额|总金额|零钱通|余额宝|微信零钱|零钱|(?<![总证券股票冻结昨日])余额'
  const pattern=new RegExp('('+labels+')\\s*(?:\\((?:元|人民币|人民币元|CNY)\\))?\\s*:?\\s*(?:人民币)?\\s*[¥￥]?\\s*('+number+')(?!\\s*(?:万|亿|%))','g')
  const broker=/证券|券商|持仓|可用资金|股票|成本价/.test(all)
  for(const m of all.matchAll(pattern)){
    const label=m[1]
    if(/(?:信用卡|可用额度|应还款|授信额度)/.test(all))continue
    const type=/资金|现金余额/.test(label)&&broker?'cash':/总资产|资产总额|总金额/.test(label)&&broker?'total':'balance'
    if(broker&&type==='balance'&&/余额/.test(label))continue
    add({type,label,amount:clean(m[2])})
  }
  let columns=null
  const anchors=[]
  for(const [i,line] of lines.entries()){
    const header=tableColumns(line)
    if(header&&!/\d/.test(line)){columns=header;continue}
    let m=codePattern.exec(line)
    if(!m&&line.length<=140&&/份额|持股|持仓|成本价|单位成本/.test(all)){
      const matches=state.holdings.filter(h=>h.position&&h.name.length>1&&(line===h.name||line.startsWith(h.name+' ')))
      const codes=[...new Set(matches.map(h=>h.position.security.code))]
      if(codes.length===1&&!codePattern.test(lines[i+1]||''))m=['',codes[0]]
    }
    if(!m&&/^(?:股票|证券|基金)?名称\s*:?\s*[\u3400-\u9fff]{2,}/.test(line)&&!codePattern.test(lines[i+1]||'')&&/持股数量|持有份额|成本价/.test(lines.slice(i,i+5).join(' ')))m=['','']
    if(!m||/尾号|卡号|账号|余额|验证码|资产总额|总资产|身份证|手机号码|客户号|资金账号/.test(line))continue
    if(!/代码|股票|基金|份额|持股|持仓|成本价|证券|市值|单位成本/.test(all))continue
    if(m.index&&/(?:数量|份额|价格|金额|成本|市值|持仓|可用)\s*:?\s*$/.test(line.slice(0,m.index)))continue
    const rest=line.replace(m[0],' ').trim()
    const previous=lines[i-1]||''
    const upper=columns&&!rest?tableRow(previous,columns):null
    const tab=upper||tableRow(rest,columns)
    const heading=upper?previous:rest||(/^[\u3400-\u9fffa-zA-Z]{2,18}$/.test(previous)&&!/证券|账户|持仓|基金代码/.test(previous)?previous:'')
    const title=heading.replace(/^(?:证券|股票|基金)?代码\s*:?\s*/,'').match(/^[\u3400-\u9fffa-zA-Z]{2,20}/)?.[0]||''
    anchors.push({i,code:m[1],tab,title})
  }
  for(const [n,{i,code,tab,title}] of anchors.entries()){
    const block=lines.slice(i,anchors[n+1]?.i??lines.length).join('\n')
    const quantity=get(block.replace(/可用(?:数量|份额|持仓)|冻结(?:数量|份额)|可卖数量/g,'可用'),qtyPattern)||tab?.quantity||''
    const unit=get(block,unitPattern)||tab?.unit||''
    const cost=get(block,totalPattern)
    const price=get(block,pricePattern)||tab?.price||''
    const value=get(block,'持仓市值|参考市值|市值|持有金额')||tab?.value||''
    if(!quantity&&!unit&&!cost&&!value&&!price&&!title)continue
    const ambiguous=!cost&&!unit?get(block,'持仓成本|成本'):''
    const name=/(?:证券|基金|股票)?名称\s*:?\s*([\u3400-\u9fffa-zA-Z0-9]+)/.exec(block)?.[1]||title
    const fund=/基金代码|基金份额|单位净值|持有份额|场外基金/.test(block)
    const sec=fund||!code?null:marketCnyStockCode(code)
    add({type:'position',code,name,quantity,unit,cost,price,value,ambiguous,security:sec?sec.market+'-'+sec.kind:fund?'fund-fund':''})
  }
  return result
}

const markets={'sh-stock':'沪市股票','sz-stock':'深市股票','bj-stock':'北交所','sh-etf':'沪市 ETF','sz-etf':'深市 ETF','fund-fund':'场外基金','fund-qdii':'QDII'}
const held=(state,r)=>state.holdings.filter(h=>h.accountId===r.account&&h.position?.security.code===r.code)
const marketId=h=>h.position.security.market+'-'+h.position.security.kind
const displayCost=h=>formatUnits(impliedUnitCost(h.position.cost,h.position.quantity))||'—'
const describe=h=>h?formatUnits(h.position.quantity)+' 股/份 · 单位成本 '+displayCost(h)+' · 总成本 '+money(h.position.cost)+' · 市值 '+(h.value===null?'待估值':money(h.value)):'新增持仓'

// Run on a private clone. Confirmation checks the revision again in the original store.
export function planAssets(state,rows,at=time()){
  if(!rows.length)throw Error('请勾选需要更新的项目。')
  const next=structuredClone(state),seen=new Set(),changes=[],warnings=[]
  for(const r of rows){
    const a=next.accounts.find(a=>a.id===r.account)
    if(!a||!eligible(a,r.type))throw Error('请为勾选项选择对应账户。持仓计价账户只能填未投资现金，手填投资账户使用总额。')
    if(r.type==='fund'){
      const name=r.name.trim(),value=cents(r.amount)
      if(!name||name.length>60||/卡号|验证码|账号|\d{8}/.test(name)||!value)throw Error('请核对基金名称和市值。')
      const k=fundKey(name)
      if(!k||seen.has('fund:'+k))throw Error('同名基金可能重复，请只保留一个来源。确属不同持仓可分批核对。')
      seen.add('fund:'+k)
      const matches=next.holdings.filter(h=>h.accountId===a.id&&fundKey(h.name)===k)
      const old=r.target?next.holdings.find(h=>h.id===r.target&&h.accountId===a.id):matches[0]
      if((r.target&&!old)||matches.length>1||matches.length&&old!==matches[0])throw Error('请核对 '+name+' 的归属账户和已有持仓。')
      if(old&&seen.has('hold:'+old.id))throw Error('同一持仓不能更新两次。')
      if(old)seen.add('hold:'+old.id)
      if(old?.position){
        const sec=old.position.security
        const id=JSON.stringify([a.id,sec.code+'-'+marketId(old)])
        if(seen.has(id)||!old.position.quantity)throw Error('持仓已重复或已清仓，请核对。')
        seen.add(id)
      }
      if(old?.value===value)continue
      const title=old?.name||name
      if(old&&k!==fundKey(title))warnings.push(name+' 将更新至 '+title+'，请核对份额类别。')
      changes.push([a.name+' · '+title,old?money(old.value):'新增手工持仓',money(value)])
      if(old){
        old.value=value;old.at=at
        if(old.position){
          old.position.quote={kind:'adjusted',price:null,date:at.slice(0,10),at:null,source:'截图市值'}
          warnings.push('只更新市值，份额与成本不变。刷新行情会按账本份额重算。')
        }
      }else{
        next.holdings.push({id:uid(),name,accountId:a.id,category:'基金',value,at})
        warnings.push('新增手工持仓，请核对是否与已有持仓重名或重复。')
      }
      if(tracked(a))setPortfolioCash(next,a.id,a.portfolioCash,at)
      else warnings.push(a.name+' 采用手填余额，更新明细不改变总额。')
      continue
    }
    const key=JSON.stringify([a.id,r.type==='position'?r.code+'-'+r.security:'balance'])
    if(seen.has(key))throw Error(a.name+' 有重复项目，请保留其中一项。')
    seen.add(key)
    if(r.type!=='position'){
      const amount=cents(r.amount)
      const cash=r.type==='cash'
      const before=cash?a.portfolioCash:a.balance
      if(before===amount)continue
      if(amount===0||before>0&&(amount>before*5||amount*5<before))warnings.push(a.name+' 余额变化较大，请核对小数点。')
      if(cash)setPortfolioCash(next,a.id,amount,at)
      else {a.balance=amount;a.balanceAt=at}
      a.reviewedAt=at
      changes.push([a.name+(cash?' · 未投资现金':' · 余额'),money(before),money(amount)])
      continue
    }
    if(!Object.hasOwn(markets,r.security)||!/^\d{6}$/.test(r.code))throw Error('请核对证券的市场和六位代码。')
    const [market,kind]=r.security.split('-')
    const security={market,kind,code:r.code,currency:'CNY'}
    const listed=marketCnyStockCode(r.code)
    if(market!=='fund'&&listed&&(market!==listed.market||kind!==listed.kind))throw Error(r.code+' 与市场或品种不一致。')
    const old=held(state,r).find(h=>h.position.security.market===market)
    const name=old?.name||r.name.trim()
    if(old&&r.name&&old.name!==r.name)warnings.push(r.code+' 截图名称与账本不一致，将保留账本名称 '+old.name+'。请核对代码。')
    if(!name||name.length>60||/验证码|账号|卡号|尾号|\d{8}/.test(name))throw Error('请填写简短的证券名称。')
    if(!old&&next.holdings.some(h=>h.accountId===a.id&&h.name===name))throw Error(name+' 已有同名持仓，请核对代码或手工持仓，避免重复。')
    const quantity=!r.quantity&&old?old.position.quantity:parseUnits(r.quantity,{positive:true})
    if(!r.quantity&&old)warnings.push(name+' 未读到数量，保留原数量。')
    if(['stock','etf'].includes(kind)&&quantity%1000000)throw Error(name+' 的股数或场内份额应为整数。')
    const price=parseUnits(r.price,{positive:true,optional:true})
    const unit=parseUnits(r.unit,{optional:true})
    const total=cents(r.cost,{optional:true})
    const calculated=unit==null?null:positionCost('unit',unit,quantity).cost
    if(total!==null&&calculated!==null&&Math.abs(calculated-total)>1)throw Error(name+' 的单位成本与总成本不一致。请清空一项后重试。')
    const cost=total??calculated??(old?.position.quantity===quantity?old.position.cost:null)
    if(cost===null)throw Error(name+' 需提供单位成本或总成本。')
    const value=cents(r.value,{optional:true})
    const quote=price?{kind:'manual',price,date:today(new Date(at)),at:null,source:'截图核对'}:old?.position.quote
    if(!price&&!old?.position.quote)throw Error(name+' 请补充现价或净值。')
    if(!price)warnings.push(name+' 沿用原有价格，请核对估值。')
    if(old&&cost===old.position.cost&&old.position.quantity===quantity&&(!price||price===old.position.quote?.price)&&
       (value===null||value===old.value))continue
    const updated=putPosition(next,{accountId:a.id,id:old?.id??uid(),name,category:old?.category||markets[r.security],security,quantity,cost,quote:price?quote:undefined},at)
    if(value!==null&&Math.abs(updated.value-value)>1)throw Error(name+' 的市值与数量 × 价格不符，请核对。若为报价舍入，可清空参考市值再预览。')
    if(cost===0||updated.value>0&&(cost>updated.value*4||cost*4<updated.value))warnings.push(name+' 成本和市值差异明显，请核对单位。')
    if(old&&old.position.cost!==cost)warnings.push(name+' 将修改已存总成本。')
    if(!tracked(a))warnings.push(a.name+' 使用手填总额，持仓不会另外加到余额。')
    changes.push([a.name+' · '+name+' '+r.code,describe(old),describe(updated)])
  }
  if(!changes.length)throw Error('所选数据与原账本一致，无需重复更新。')
  for(const a of next.accounts.filter(tracked)){
    const old=state.accounts.find(v=>v.id===a.id)
    if(a.balance!==old.balance)changes.push([a.name+' · 现金与持仓合计',money(old.balance),money(a.balance)])
  }
  snapshot(next,state.accounts,{},at)
  return {next,changes,warnings:[...new Set(warnings)]}
}

export function assetReader({current,modal,close,commit,esc,notice,select,input,area,grid}){
  let undo
  const canUndo=()=>undo&&undo.after===current()
  function undoLast(){
    if(!canUndo())throw Error('账本已有其他变化，请重新核对。')
    modal('撤销本次资产更新',notice('将恢复识别前的余额、持仓及相应历史记录。'),async()=>{
      if(!canUndo())throw Error('账本已变化。')
      await commit(next=>Object.assign(next,structuredClone(undo.before)),'已恢复更新前的资产')
      undo=null
      close()
    },'确认撤销')
  }
  function start(){
    if(!current().accounts.some(a=>a.kind!=='debt'))throw Error('请先添加一个资金或投资账户。')
    modal('截图更新资产',`<p class="small">选择银行、钱包或持仓截图，最多 10 张。图片只在本机识别，确认后仅写入账本字段。可直接选人民币账户整屏截图。只核对显示金额的项目。</p>
      <label class="field">选择截图<input type="file" name="screens" accept="image/png,image/jpeg,image/webp" multiple></label>
      <details><summary>也可粘贴截图文字</summary>${area('pasted','多个账户之间用空行隔开','',60000)}</details>
      <div data-diagnostics></div><p class="small" role="status" data-reading>支持带标签的余额、数量、单位成本、总成本、现价及部分持仓表格。缺失的持仓不会被清零。</p>`,async(f,form)=>{
      const files=[...form.elements.screens.files]
      if(!files.length&&!f.pasted.trim())throw Error('请选择图片或粘贴文字。')
      const dialog=form.closest('dialog')
      const controller=new AbortController()
      const cancel=()=>controller.abort()
      dialog.addEventListener('close',cancel,{once:true})
      const label=form.querySelector('[data-reading]')
      const startTime=performance.now()
      const diagnostics=[]
      const panel=()=>'<details><summary>识别诊断 · '+Math.round(performance.now()-startTime)+' 毫秒</summary><p class="small">仅本次查看，原文可能含私人信息。</p>'+diagnostics.map(d=>'<p class="break">'+esc(d.title)+'</p><div class="allocate-note break">'+esc(d.body)+'</div>').join('')+'</details>'
      const show=()=>{form.querySelector('[data-diagnostics]').innerHTML=panel()}
      let docs
      try{docs=await readScreens(files,t=>{label.textContent=t},controller.signal,current())}
      catch(e){diagnostics.push({title:label.textContent+' 未完成',body:e.message});show();throw Error('识图失败，请展开识别诊断。')}
      finally{dialog.removeEventListener('close',cancel)}
      if(!dialog.open||!form.isConnected)return
      for(const text of f.pasted.trim().split(/\n\s*\n/))if(text)docs.push({text})
      if(docs.length>30)throw Error('请分批粘贴。')
      const rows=[],notes=[]
      docs.forEach(({text,confidence,ms,raw},i)=>{
        let found=[]
        try{found=candidates(text,current())}catch(e){diagnostics.push({title:'解析失败',body:e.message})}
        const reason=found.length?'匹配 '+found.length+' 项':!text.trim()?'未提取到文字':/美元|港币|港元|USD|HKD/.test(text)?'存在外币，停止自动匹配':'文字已提取，未匹配到可安全使用的字段'
        diagnostics.push({title:'第 '+(i+1)+' 份 · '+reason+(ms==null?'':' · '+ms+' 毫秒'),body:'OCR 原文\n'+(raw??text)+'\n解析结果\n'+JSON.stringify(found.map(({account,...r})=>r),null,2)})
        if(found.some(r=>r.verify))notes.push('第 '+(i+1)+' 份仅列出有可读余额的卡，请核对尾号后勾选。')
        if(!found.length)notes.push('第 '+(i+1)+' 份未匹配，请查看诊断。')
        for(const row of found){
          const same=held(current(),row)
          if(same.length===1){
            if(!row.security||row.security.startsWith('fund-')&&same[0].position.security.market==='fund')row.security=marketId(same[0])
            if(!row.name)row.name=same[0].name
          }
          rows.push({...row,index:i+1,low:confidence!=null&&confidence<85})
        }
      })
      show()
      if(!rows.length){label.textContent='没有可确认项目。';throw Error('请展开识别诊断查看原因。')}
      if(rows.length>100)throw Error('单次最多核对 100 项，请分批进行。')
      const funds=rows.filter(r=>r.type==='fund')
      for(const r of funds){
        r.conflict=funds.some(x=>x!==r&&fundKey(x.name)===fundKey(r.name))
        r.checked=!r.conflict&&!r.pending&&!r.low
      }
      if(funds.some(r=>r.conflict))notes.push('发现疑似同一基金的不同来源，已取消勾选。请核对后保留一项。')
      if(funds.length)notes.push('只取市值，不把收益当余额。选好每张图对应的账户，核对名称和 A、I 等类别。')
      edit(rows,notes,panel())
    },'识别并核对')
  }
  function edit(rows,notes,diagnosis){
    const base=current()
    const cards=rows.map((r,i)=>{
      const list=base.accounts.filter(a=>eligible(a,r.type))
      const choices=Object.fromEntries([['','请选择账户'],...list.map(a=>[a.id,a.name])])
      if(r.type==='fund'){
        const group=rows.filter(x=>x.type==='fund'&&x.index===r.index)
        const accounts=[...new Set(group.map(x=>x.account).filter(Boolean))]
        const options=Object.fromEntries([['','按名称匹配，否则新增手工持仓'],...base.holdings.map(h=>[h.id,base.accounts.find(a=>a.id===h.accountId)?.name+' · '+h.name])])
        const top=r===group[0]?'<h3>第 '+r.index+' 份 · 基金市值</h3>'+select('group'+r.index,'这张图的投资账户',choices,accounts.length===1?accounts[0]:'')+
          select('mode'+r.index,'更新方式',{detail:'更新持仓明细',sum:'仅用所选合计更新手填余额'},r.mode||'detail'):''
        return top+`<section class="balance-row"><label class="check"><input type="checkbox" name="use${i}" ${r.checked?'checked':''}>${r.conflict?'疑似重复 · ':''}${r.pending?'有交易确认中 · ':''}${esc(r.name)}</label>
          ${input('amount'+i,'市值（元）',r.amount,{decimal:true})}<details><summary>改名或匹配已有持仓</summary>${input('name'+i,'基金名称',r.name)}${select('target'+i,'更新指定持仓',options,r.target||'')}</details></section>`
      }
      const stock=r.type==='position'
      const fields=stock?(r.ambiguous?notice('截图中的成本 '+r.ambiguous+' 未标明单位，请确认后填入下方对应一栏。'):'')+select('security'+i,'市场与品种',{'':'请选择品种',...markets},r.security)+
        grid(input('code'+i,'代码',r.code),input('name'+i,'名称',r.name))+
        grid(...[['quantity','持有股数 / 份额'],['unit','单位成本'],['cost','总成本（元）'],['price','现价 / 净值'],['value','参考市值（校验）']].map(([k,l])=>input(k+i,l,r[k],{decimal:true}))):
        input('amount'+i,r.type==='cash'?'未投资现金（元）':'余额（元）',r.amount,{decimal:true})
      const title=stock?'持仓':r.label
      const checked=r.checked??(!!r.account&&!r.verify&&!r.low&&r.type==='balance'&&Number(r.amount)>0&&rows.filter(x=>x.account===r.account).length===1)
      return `<section class="balance-row"><label class="check"><input type="checkbox" name="use${i}" ${checked?'checked':''} ${list.length?'':'disabled'}>第 ${r.index} 份 · ${esc(title)}${r.low?' · 请仔细核对':''}</label>
        ${list.length?select('account'+i,'对应账户',choices,r.account)+fields:notice(r.type==='total'?'合计不再叠加到持仓计价账户。':r.type==='cash'?'仅持仓计价账户可单独更新现金。':'请先建立相应账户。')}</section>`
    }).join('')
    modal('核对识别结果',`<p class="small">只更新勾选项。核对金额、小数点及账户，隐藏余额和未显示的持仓保持不变。</p>${diagnosis}${notes.map(notice).join('')}${cards}`,async f=>{
      if(current()!==base)throw Error('账本有变化，请重新识别。')
      const edited=rows.map((r,i)=>{
        const out={...r,checked:!!f['use'+i]}
        for(const k of ['account','amount','code','name','security','quantity','unit','cost','price','value'])if(k+i in f)out[k]=f[k+i].trim()
        if(r.type==='fund')Object.assign(out,{account:f['group'+r.index],mode:f['mode'+r.index],target:f['target'+i]})
        return out
      })
      const selected=edited.filter(r=>r.checked), sums=new Map(), keys=new Set()
      const details=selected.filter(r=>{
        if(r.type!=='fund')return true
        const k=fundKey(r.name)
        if(keys.has(k))throw Error('检测到同名基金，请只选一个来源。')
        keys.add(k)
        if(r.mode!=='sum')return true
        const value=cents(r.amount)
        if(!value)throw Error('请核对基金金额。')
        sums.set(r.index,{account:r.account,type:'total',sum:value+(sums.get(r.index)?.sum||0)})
        return false
      })
      for(const total of sums.values())details.push({...total,amount:(total.sum/100).toFixed(2)})
      const {next,changes,warnings}=planAssets(base,details)
      if(selected.some(r=>r.conflict||r.pending))warnings.push('已选疑似重复或交易确认中的基金，请确认来源并核对份额类别。')
      if(sums.size)warnings.push('所选市值之和将替换手填账户全部余额，请确认没有遗漏其他持仓或现金。')
      const list=changes.map(([name,before,after])=>`<section class="balance-row"><h3>${esc(name)}</h3><p class="small">原来　${esc(before)}</p><strong>更新　${esc(after)}</strong></section>`).join('')
      modal('确认资产变动',list+warnings.map(notice).join('')+
        (warnings.length?'<label class="check"><input type="checkbox" required>已核对上述提示</label>':'')+
        '<p class="small">仅更新快照，不生成消费、买卖或收入。下一次修改或离开本页应用前可撤销。</p><button type="button" class="quiet" data-return>返回修改</button>',async()=>{
          if(current()!==base)throw Error('账本已变化，请重新预览。')
          const previous=undo
          undo={before:base,after:null}
          try{
            await commit(draft=>{if(current()!==base)throw Error('账本已变化。');Object.assign(draft,next);undo.after=draft},'已更新资产，可在资产账户撤销',{award:true})
          }catch(err){undo=previous;throw err}
          close()
        },'确认更新')
      document.querySelector('dialog[open] [data-return]').onclick=()=>edit(edited,notes,diagnosis)
    },'预览变动')
  }
  return {canUndo,start,undoLast}
}
