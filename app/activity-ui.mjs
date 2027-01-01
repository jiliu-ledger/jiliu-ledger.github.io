import {cents,money,signedMoney,today,time,uid,snapshot} from './model.mjs'
import {formatUnits,parseUnits,recordPositionTrade,tracked} from './portfolio.mjs'
import {addBills,billDirections,billSources,billTypes,createManualBill,csvText,localBillDay,normalizeText,parseBillRows,noticeSource,parseRawLog,parseNoticeFile,readDelimited,shortcutPattern} from './bills.mjs'
import {fetchDividendNotices} from './market.mjs'
import {excelSheets} from './xlsx-bills.mjs'
import {dividendStatus,dividendTotals,listSpending,pastMonths,referenceTotals,spendingProjection,unlockCoverage} from './activity.mjs'

export function activityViews({current,modal,close,commit,render,esc,row,section,btn,quiet,amount,input,select,area,grid,heading,notice,toast}){
  let billLimit=20
  const s=()=>current()
  const categories=(optional=false)=>Object.fromEntries([...(optional?[['','未分类']]:[]),...s().activity.categories.map(c=>[c.name,c.name])])
  const pending=()=>s().activity.bills.filter(b=>b.status==='pending')
  const validChoice=(set,k)=>Object.hasOwn(set,k)
  const write=async (mutate,message)=>{await commit(mutate,message);close()}
  const prettyTime=b=>b.precision==='day'?localBillDay(b.at):new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(b.at))+(b.precision==='captured'?' · 按采集时间':'')
  const billLine=b=>row(b.merchant||billTypes[b.kind],b.direction==='out'?money(b.amount):signedMoney(b.amount),[prettyTime(b),billSources[b.source],billTypes[b.kind],b.category,b.candidate&&'疑似同笔'].filter(Boolean).join(' · '))
  const billList=bills=>bills.map(b=>`<article class="ledger-entry">${billLine(b)}<div class="wrap end">${quiet('核对','bill-edit',b.id)}</div></article>`).join('')

  function billsPage(){
    const period=today().slice(0,7), data=listSpending(s(),period)
    const review=pending().sort((a,b)=>b.at.localeCompare(a.at))
    const received=s().activity.bills.filter(b=>b.status==='confirmed').sort((a,b)=>b.at.localeCompare(a.at))
    const forecast=spendingProjection(s())
    const progress=data.groups.filter(([,a])=>a!==0).slice(0,12).map(([name,value])=>{
      const budget=s().activity.categories.find(c=>c.name===name)?.budget
      const share=data.total>0&&value>0?Math.round(100*value/data.total)+'%':''
      return row(name,money(value),[share,budget?`预算 ${money(budget)} · ${Math.round(100*value/budget)}%`:''].filter(Boolean).join(' · '))
    }).join('')
    const past=pastMonths(today(),4).reverse().map(m=>row(m+' 已确认消费',money(listSpending(s(),m).total))).join('')
    return `<div class="cols"><div class="stack">${section('账单收件箱',`<div class="wrap">${btn('导入账单','bill-import',{cls:''})}${quiet('快速补录','bill-add')}${quiet('通知采集设置','bill-shortcut')}</div><p class="small">${review.length} 笔待核对。账单用于消费分析，资产余额按账户实际余额更新。</p>${review.some(b=>!b.candidate&&b.kind!=='unknown')?quiet('批量确认无疑似重复的账单','bill-batch'):''}${billList(review.slice(0,billLimit))||'<p class="small">当前没有待核对账单。</p>'}${review.length>billLimit?quiet('显示更多','bill-more'):''}`)}${section('已确认记录',(billList(received.slice(0,billLimit))||'<p class="small">已确认的账单显示在这里。</p>')+(received.length>billLimit?quiet('显示更多已确认记录','bill-more'):''))}</div><div class="stack">${section('本月已确认消费',`<p class="big cash-figure">${money(data.total)}</p>${progress||'<p class="small">确认账单后查看分类和预算。</p>'}`,quiet('分类与预算','bill-category'))}${section('最近月份',past)}${section('支出估算',forecast?`<p class="small">月必要生活费约 ${money(forecast.estimate)}。完整月份消费约 ${money(forecast.range[0])} 至 ${money(forecast.range[1])}。</p>`:'<p class="small">最近三个已结束月份核对完整并分类后，才用账单估算必要支出。</p>',quiet('确认月份完整','bill-coverage'))}</div></div>`
  }

  async function fromFile(file,source,captured,anchor){
    if(!file.size||file.size>8*1024*1024)throw Error('请选择不超过 8 MB 的账单文件。')
    const lower=file.name.toLowerCase(), bytes=await file.arrayBuffer()
    if(lower.endsWith('.xlsx')){
      const sheets=await excelSheets(bytes)
      let skipped=0
      const rows=[]
      for(const sheet of sheets){
        if(!sheet.length)continue
        try{const result=await parseBillRows(sheet,source);rows.push(...result.rows);skipped+=result.skipped}
        catch(error){if(!error.message.startsWith('找不到'))throw error}
      }
      if(!rows.length)throw Error('工作簿中未找到可识别的账单。')
      return {rows,skipped}
    }
    if(lower.endsWith('.xls'))throw Error('旧版 .xls 文件请从 Excel 另存为 .xlsx 或 CSV。')
    const text=csvText(bytes)
    const preamble=text.split(/\r?\n/).slice(0,12).join(' ')+file.name
    const detected=/微信支付.*账单|微信支付.*流水/.test(preamble)?'wechat':/支付宝.*账单|支付宝.*交易记录/.test(preamble)?'alipay':source
    if(text.trimStart().startsWith('JILIU1|'))return parseNoticeFile(text)
    if(lower.endsWith('.txt')&&!/(?:日期|时间).*[,\t].*(?:金额|支出)|金额.*[,\t].*(?:日期|时间)/.test(preamble)){
      return parseRawLog(text,{source:noticeSource(file.name,detected),anchor,captured})
    }
    return parseBillRows(readDelimited(text),detected)
  }

  function importBills(quick=false){
    modal('导入本机账单',`${select('source','账单来源',billSources,'bank')}<label class="field">选择账单文件<input type="file" name="files" accept=".txt,.csv,.tsv,.xlsx,.xls" multiple></label><p class="small">可同时选建行、微信两份 TXT，每笔正文另起一行。继续追加到原文件，避免清空后相同正文被当成旧记录。也支持 CSV、XLSX。</p><details><summary>粘贴通知或从截图提取的文字</summary>${area('text','交易文字','',60000)}</details><details><summary>跨年或缺少时间？</summary>${input('anchor','无年份记录截止日',today(),{type:'date'})}<p class="small">按不晚于截止日的最近年份推算。多年记录请按年拆分。缺日期的交易可在下一步逐笔补充。</p></details>`,async (f,form)=>{
      const active=()=>form.isConnected&&form.closest('dialog')?.open
      const sources=[...form.elements.files.files]
      if(sources.length>12)throw Error('每次可选择 12 个账单文件。')
      const rows=[],missing=[],warnings=[]
      let skipped=0,inferred=0
      const collect=batch=>{
        rows.push(...batch.rows)
        skipped+=batch.skipped
        inferred+=batch.inferred||0
        missing.push(...(batch.missing||[]))
        if(rows.length+missing.length>10000)throw Error('每批最多一万条记录。')
      }
      for(const file of sources){
        let batch
        try{batch=await fromFile(file,f.source,null,f.anchor||today())}
        catch(err){warnings.push(err.message);continue}
        collect(batch)
      }
      if(f.text.trim())collect(f.text.trim().startsWith('JILIU1|')?await parseNoticeFile(f.text):await parseRawLog(f.text,{source:f.source,anchor:f.anchor||today()}))
      if(!active())return
      const prior=new Set(s().activity.bills.map(b=>b.signature))
      const undated=missing.filter(b=>!prior.has(b.signature))
      const summary=()=>warnings.map(w=>notice(w)).join('')+(inferred?notice('有 '+inferred+' 笔年份按截止日推算，请核对跨年记录。'):'')
      if(undated.length){
        if(undated.length>200)throw Error('缺日期记录过多，请分批或改用官方账单。')
        modal('补充交易时间',summary()+'<p class="small">以下通知没有完整日期。请核对实际时间，留空将跳过该笔。不会用导入时刻代替。</p>'+undated.map((b,i)=>input('stamp'+i,esc(billSources[b.source]+' · '+billDirections[b.direction]+' '+money(b.amount)+' '+b.merchant),'',{type:'datetime-local'})).join(''),async fields=>{
          const dated=[]
          undated.forEach((b,i)=>{
            const when=fields['stamp'+i]
            if(when)dated.push({...b,at:new Date(when+'+08:00').toISOString(),precision:'minute'})
          })
          showPreview([...rows,...dated],skipped+undated.length-dated.length)
        },'预览账单')
        return
      }
      showPreview(rows,skipped)
      function showPreview(rows,skipped){
        if(!rows.length && !missing.length)throw Error(warnings.join(' ')||'未识别到有效交易，请检查文件或正文。')
        if(!rows.length&&undated.length)throw Error('请至少填写一笔交易的时间。')
        const preview=structuredClone(s().activity), copy=structuredClone(rows)
        const result=addBills(preview,copy)
        const added=preview.bills.slice(s().activity.bills.length)
        const safe=added.filter(b=>!b.candidate&&b.kind!=='unknown'&&b.precision!=='captured')
        const quickConfirm=safe.length?`<label class="check"><input type="checkbox" name="confirmKnown">同时确认 ${safe.length} 笔类型明确、时间明确且无疑似重复的账单，稍后再分类</label>`:''
        const safeIds=new Set(safe.map(b=>b.id))
        modal('核对导入结果',summary()+`<p>可新增 ${result.added} 笔，重复 ${result.duplicates+missing.length-undated.length} 笔，疑似同笔 ${result.suspect} 笔，无法识别 ${skipped} 笔。</p>${added.slice(0,12).map(billLine).join('')}${added.length>12?'<p class="small">这里只预览前 12 笔，全部可在收件箱核对。</p>':''}${quickConfirm}`,async fields=>{
          if(!result.added){close();return}
          let saved
          let confirmed=0
          await commit(next=>{
            saved=addBills(next.activity,structuredClone(rows))
            if(!saved.added)return false
            if(fields.confirmKnown)for(const b of next.activity.bills){
              if(safeIds.has(b.id)&&!b.candidate&&b.status==='pending'){b.status='confirmed';confirmed++}
            }
          },'导入结果已保存')
          close()
          toast(`已确认 ${confirmed} 笔 · 新增待核对 ${saved.added-confirmed} 笔`)
        },result.added?'放入收件箱':'完成')
      }
    },'预览账单')
    if(quick){
      const form=modalForm()
      form.elements.files.onchange=()=>{if(form.elements.files.files.length)form.requestSubmit()}
      form.elements.files.click()
    }
  }

  function billForm(id){
    const original=s().activity.bills.find(b=>b.id===id)
    const paired=original?.candidate?s().activity.bills.find(b=>b.id===original.candidate):null
    modal(original?'核对账单':'快速补录',`${paired?notice(`疑似同笔 · ${billSources[paired.source]} ${money(paired.amount)} · ${prettyTime(paired)}`):''}${original?billLine(original):''}${grid(select('direction','资金方向',billDirections,original?.direction??'out'),select('kind','交易类型',billTypes,original?.kind??'expense'))}${grid(input('date','交易日期',original?localBillDay(original.at):today(),{type:'date',required:true}),amount('amount','金额（元）',original?.amount,{required:true}))}${original?input('clock','实际时间（选填）',original.precision==='day'?'':new Date(Date.parse(original.at)+28800000).toISOString().slice(11,16),{type:'time'}):''}${input('merchant','商户（选填）',original?.merchant,{max:60})}${select('category','消费分类',categories(true),original?.category??'')}${paired?'<p class="small">确认保留会把这笔当作独立交易。若是同笔，请点下方忽略。</p>':''}${original?quiet('标为重复或忽略','bill-ignore',id):''}`,async f=>{
      const entry=createManualBill(f)
      if(entry.kind==='unknown')throw Error('请先为账单选择明确的交易类型。')
      if(entry.kind==='expense'&&entry.direction!=='out'||entry.kind==='refund'&&entry.direction!=='in')throw Error('请核对消费或退款的收支方向。')
      await write(next=>{
        const a=next.activity
        const keepCategory=['expense','refund'].includes(entry.kind)?f.category||null:null
        if(original){
          const saved=a.bills.find(b=>b.id===id)
          const clock=new Date(Date.parse(saved.at)+28800000).toISOString().slice(11,16)
          const effective=f.clock&&(f.clock!==clock||f.date!==localBillDay(saved.at)||saved.precision==='day')?
            {at:new Date(f.date+'T'+f.clock+':00+08:00').toISOString(),precision:'minute'}:
            f.date===localBillDay(saved.at)?{at:saved.at,precision:saved.precision}:{at:entry.at,precision:entry.precision}
          Object.assign(saved,effective,{direction:entry.direction,kind:entry.kind,amount:entry.amount,merchant:entry.merchant,category:keepCategory,status:'confirmed',candidate:null})
        }else a.bills.push({...entry,category:keepCategory,status:'confirmed'})
        if(keepCategory&&entry.merchant){
          const merchant=normalizeText(entry.merchant)
          const known=a.rules.find(r=>r.merchant===merchant)
          if(known)known.category=keepCategory;else a.rules.push({merchant,category:keepCategory})
          for(const b of a.bills)if(b.status==='pending'&&!b.candidate&&!b.category&&['expense','refund'].includes(b.kind)&&normalizeText(b.merchant)===merchant)b.category=keepCategory
        }
      },'账单已确认')
    },paired?'确认是独立交易':'确认账单')
  }
  async function ignoreBill(id){
    await write(next=>{const item=next.activity.bills.find(b=>b.id===id);if(item)item.status='ignored';for(const b of next.activity.bills)if(b.candidate===id)b.candidate=null},'已忽略该条账单')
  }
  function confirmBatch(){
    const eligible=pending().filter(b=>!b.candidate&&b.kind!=='unknown')
    if(!eligible.length)return
    modal('批量确认账单',`<p>将确认 ${eligible.length} 笔已识别记录。未分类的消费仍可补分类。</p><p class="small">疑似同笔和类型待判断的账单继续等待核对。</p>`,()=>write(next=>{
      for(const item of next.activity.bills)if(item.status==='pending'&&!item.candidate&&item.kind!=='unknown')item.status='confirmed'
    },'批量确认完成'),'确认账单')
  }
  function categoryForm(){
    const choices=categories(true)
    choices['']='新建类别'
    modal('分类与预算',`${select('pick','选择类别',choices,'')}${input('name','新类别名称','',{max:60})}${amount('budget','每月预算（元，可留空）',null)}<label class="check"><input type="checkbox" name="essential">计入必要生活费</label>`,async f=>{
      const name=f.pick||normalizeText(f.name)
      const budget=cents(f.budget,{optional:true})
      if(!name||name.length>60)throw Error('请填写类别。')
      await write(next=>{
        const item=next.activity.categories.find(c=>c.name===name)
        if(item)Object.assign(item,{budget:budget||null,essential:!!f.essential})
        else next.activity.categories.push({name,budget:budget||null,essential:!!f.essential})
      },'分类设置已保存')
    })
    const form=modalForm()
    if(form)form.elements.pick.onchange=()=>{
      const selected=s().activity.categories.find(c=>c.name===form.elements.pick.value)
      form.elements.name.parentElement.hidden=!!selected
      form.elements.budget.value=selected?.budget==null?'':String(selected.budget/100)
      form.elements.essential.checked=!!selected?.essential
    }
  }
  const modalForm=()=>document.querySelector('dialog[open] form')
  function monthForm(){
    const months=pastMonths(today(),12), completed=s().activity.completeMonths
    modal('确认消费月份',`<p class="small">检查微信、支付宝和主要银行流水，确认已补齐整个自然月。账单估算只采用完整月份。</p>${months.map(m=>`<label class="check"><input type="checkbox" name="month_${m}" ${completed.includes(m)?'checked':''}>${m}</label>`).join('')}`,
      f=>write(next=>{next.activity.completeMonths=[...next.activity.completeMonths.filter(m=>!months.includes(m)),...months.filter(m=>f['month_'+m])]},'月份覆盖已保存'))
  }
  function shortcutGuide(){
    modal('iPhone 通知采集',`<p>已有「积流建行账单.txt」和「积流微信账单.txt」可直接多选导入。每行一笔，缺时间的会提示补充。积流不会后台读取文件。原始通知可能含隐私，请妥善保管。</p><details><summary>可选 · 自动附加时间和精简正文</summary><p>建行和微信继续使用各自独立的通知自动化。两者都只把筛选后的交易文字追加到「我的 iPhone」上的文件；打开积流后再批量导入。</p><ol class="shortcut-steps"><li><b>保留两条来源触发器。</b>建行选择「动账提醒」，来源设 ccb。微信选择微信 App 的交易提醒，来源设 wechat。匹配正文后排除验证码、余额和账号信息。</li><li><b>每条单独添加「当前日期」与「格式化日期」</b>，输出用 ISO 8601。把下方同来源模板里的日期和匹配结果占位处换成快捷指令变量。</li><li><b>每条单独追加到本机文件。</b>「追加到文件」分别选「我的 iPhone/积流账单/建行.txt」和「我的 iPhone/积流账单/微信.txt」，关闭「询问存储位置」。模板末尾留一个换行。文件都可在积流一次选择导入。</li></ol>${area('capture-rule','匹配文本规则',shortcutPattern,2000)}<div class="wrap">${quiet('复制匹配规则','bill-copy','capture-rule')}</div><div class="shortcut-template"><h3>建设银行模板</h3>${area('capture-layout-ccb','来源 ccb','JILIU1|ccb|〔格式化后的当前日期〕|〔建行匹配结果〕',500)}<div class="wrap">${quiet('复制建行模板','bill-copy','capture-layout-ccb')}</div></div><div class="shortcut-template"><h3>微信模板</h3>${area('capture-layout-wechat','来源 wechat','JILIU1|wechat|〔格式化后的当前日期〕|〔微信匹配结果〕',500)}<div class="wrap">${quiet('复制微信模板','bill-copy','capture-layout-wechat')}</div></div><p class="small">每条记录只保留时间、金额、方向、来源及可识别商户。疑似重复项会在导入后并列待核对。锁屏静默追加与微信真实触发仍需在 iPhone 首次验证。</p></details>`)
  }

  const holdings=()=>Object.fromEntries(s().holdings.filter(h=>h.position).map(h=>[h.id,h.name+' '+h.position.security.code]))
  function dividendPanel(){
    const d=dividendTotals(s()), ref=referenceTotals(s()), year=today().slice(0,4)
    const upcoming=s().activity.dividends.filter(x=>x.status==='announced'||x.status==='review').sort((a,b)=>a.pay.localeCompare(b.pay))
    const display=x=>{
      const h=s().holdings.find(h=>h.id===x.holdingId)
      return row(h?.name??'已登记持仓',x.gross===null?'金额待确认':money(x.gross-x.tax),
        `${x.pay} · ${dividendStatus[x.status]}${x.ex?' · 除息 '+x.ex:''}`)
    }
    const cover=s().activity.coverage.map(g=>{
      const pct=Math.min(100,Math.floor(d.year/g.target*100))
      const annual=ref.amount===null?'参考待补':`参考覆盖 ${Math.round(ref.amount/g.target*100)}%`
      return `<article class="ledger-entry">${row(g.name,`${Math.round(d.year/g.target*100)}%`,`${year} 年实际覆盖 · ${annual} · 剩 ${money(Math.max(0,g.target-d.year))}`)}<progress class="goal-bar ${g.hit?'covered':''}" value="${pct}" max="100" aria-label="${esc(g.name)}覆盖进度"></progress>${g.hit?`<p class="small positive">已点亮 · ${g.hit.year} 年达到 ${money(g.hit.target)}</p>`:''}<div class="wrap end">${quiet('编辑目标','cover-edit',g.id)}</div></article>`
    }).join('')
    const paid=s().activity.dividends.filter(x=>['cash','reinvest'].includes(x.status)).sort((a,b)=>b.pay.localeCompare(a.pay))
    const linked=new Set(paid.map(x=>x.link).filter(Boolean))
    const past=s().records.filter(r=>r.trade?.holdingId&&r.kind==='dividend'&&!linked.has(r.id)).map(r=>({holdingId:r.trade.holdingId,day:r.date,amount:r.amount}))
    const timeline=upcoming.map(x=>`<article class="ledger-entry">${display(x)}${quiet(x.pay<today()?'核对到账':'查看或确认','dividend-edit',x.id)}</article>`).join('')
    modal('分红与生活覆盖',`<div class="metrics cash-metrics"><div><small>本月到账</small><strong>${money(d.month)}</strong></div><div><small>本年到账</small><strong>${money(d.year)}</strong></div><div><small>累计到账</small><strong>${money(d.lifetime)}</strong></div></div><p class="small">红利再投 ${money(d.reinvested)} 单独统计。${ref.amount===null?'参考年度分红待补。':`参考年度分红 ${money(ref.amount)} · 覆盖 ${ref.covered}/${ref.total} 只持仓。`}</p><div class="wrap">${quiet('录入分红','dividend-add')}${quiet('添加生活目标','cover-edit')}</div><h3>分红日历 · 待到账</h3>${timeline||'<p class="small">暂无待到账分红。</p>'}<h3>历史分红</h3>${paid.slice(0,30).map(display).join('')}${past.slice(0,20).map(x=>row(s().holdings.find(h=>h.id===x.holdingId)?.name??'持仓',money(x.amount),x.day+' · 已记现金分红')).join('')}<h3>生活覆盖</h3><p class="small">每个目标独立比较年度实际到账和参考能力，覆盖比例不能相加作为可用预算。</p>${cover||'<p class="small">可从话费、油费或餐饮开始，填写一年所需金额。</p>'}`)
  }

  function referenceForm(id){
    const h=s().holdings.find(h=>h.id===id&&h.position)
    if(!h)return
    const ref=s().activity.references.find(r=>r.holdingId===id)
    modal('录入参考分红',`${input('annual','每股或每份年度参考分红（元）',formatUnits(ref?.annual),{decimal:true,required:true,max:18})}${input('asOf','参考日期',ref?.asOf??today(),{type:'date',required:true})}${input('evidence','来源说明',ref?.evidence,{max:60,required:true})}<p class="small">可用公告的近 12 个月每份分红合计。参考金额随当前份额变化。</p>`,f=>write(next=>{
      const entry={holdingId:id,annual:parseUnits(f.annual,{positive:true}),asOf:f.asOf,evidence:normalizeText(f.evidence)}
      next.activity.references=next.activity.references.filter(r=>r.holdingId!==id);next.activity.references.push(entry)
    },'参考分红已保存'))
  }
  let noticeChoices=[]
  async function dividendLookup(id){
    const hold=s().holdings.find(h=>h.id===id)
    if(!hold?.position||hold.position.security.kind!=='stock')return
    modal('查询公开分红公告','<p id="div-lookup" class="muted" role="status">正在查找已实施方案…</p>')
    const target=document.querySelector('#div-lookup')
    try {
      const rows=await fetchDividendNotices(hold.position.security)
      if(!target?.isConnected)return
      noticeChoices=rows.map(event=>({...event,holdingId:id}))
      modal('公开分红日期',`<p class="small">数据来自 QuantSource。此处提供公告日、股权登记日和除息日。派息日期与现金金额请按公告及对账单核对。</p>${rows.map((r,i)=>`<div class="ledger-entry">${row('除息 '+r.ex,'','公告 '+r.notice+(r.register?' · 登记 '+r.register:''))}${quiet('补录到日历','dividend-from-public',String(i))}</div>`).join('')||'<p class="small">暂未抓到已实施日期。</p>'}`)
    }catch{if(target?.isConnected)target.textContent='公告源暂不可用，可手动补录。'}
  }
  function dividendForm(id,holding,announcement=null){
    const original=s().activity.dividends.find(d=>d.id===id)
    if(!Object.keys(holdings()).length){toast('请先添加证券或基金持仓');return}
    if(original&&['cash','reinvest'].includes(original.status))return
    modal('录入分红',`${select('holding','持仓',holdings(),original?.holdingId??holding)}${select('status','状态',dividendStatus,original?.status??(announcement?'announced':'review'))}${grid(input('pay','预计或实际派息日',original?.pay??(announcement?'':today()),{type:'date',required:true}),input('ex','除息日（可选）',original?.ex??announcement?.ex??'',{type:'date'}))}${grid(amount('gross','税前金额（元）',original?.gross),amount('tax','实扣税费（元）',0))}${input('units','再投入账份额（可选）','',{decimal:true,max:24})}${input('evidence','公告标题或记录备注（可选）',original?.evidence??(announcement?'QuantSource 转引实施公告 '+announcement.notice:''),{max:160})}<label class="check"><input type="checkbox" name="apply">余额或份额尚未录入，同时更新持仓和现金</label><p class="small">登记日持仓不明可留空金额。已到账才记实际分红，现金到账填实扣税费。已有分红交易请直接看历史，避免重复补记。</p>`,async f=>{
      const status=f.status, actual=['cash','reinvest'].includes(status), at=time()
      const gross=cents(f.gross,{optional:true}), tax=actual?cents(f.tax,{optional:true})??0:0
      const units=status==='reinvest'?parseUnits(f.units,{positive:true}):null
      if(actual&&(gross===null||gross<=tax||f.pay>today()))throw Error('请核对实际到账日期、分红总额和税费。')
      await write(next=>{
        const h=next.holdings.find(h=>h.id===f.holding&&h.position)
        if(!h)throw Error('请选择有效持仓。')
        const before=structuredClone(next.accounts), d={id:original?.id??uid(),holdingId:h.id,status,pay:f.pay,ex:f.ex||null,gross,tax,units,link:null,evidence:f.evidence.trim()}
        if(actual&&next.activity.dividends.some(other=>other.id!==d.id&&['cash','reinvest'].includes(other.status)&&other.holdingId===h.id&&other.pay===d.pay&&other.gross-other.tax===gross-tax))
          throw Error('已有同一持仓、同日同额的分红。请先核对历史。')
        if(actual){
          const legacy=next.records.find(r=>r.kind==='dividend'&&r.trade?.holdingId===h.id&&r.date===d.pay&&r.amount===gross-tax)
          if(legacy){
            if(f.apply||status==='reinvest')throw Error('已有同日同额现金分红记录，避免再次入账。')
            d.link=legacy.id
          }else if(f.apply){
            d.link=uid()
            recordPositionTrade(next,{id:d.link,holdingId:h.id,kind:'dividend',date:d.pay,amount:gross-tax,quantity:null,note:status==='reinvest'?'确认红利再投':'确认税后现金分红'},at)
            if(units)recordPositionTrade(next,{id:uid(),holdingId:h.id,kind:'buy',date:d.pay,amount:gross-tax,quantity:units,note:'红利再投资实际到账份额'},at)
          }
        }
        if(original)next.activity.dividends[next.activity.dividends.findIndex(x=>x.id===original.id)]=d
        else next.activity.dividends.push(d)
        if(next.accounts.some((a,i)=>a.balance!==before[i].balance))snapshot(next,before,{[h.accountId]:{type:'market'}},at)
        unlockCoverage(next,at)
      },'分红记录已保存')
    })
  }
  function coverForm(id){
    const previous=s().activity.coverage.find(g=>g.id===id)
    modal(previous?'编辑生活目标':'添加生活目标',`${input('name','生活支出目标',previous?.name,{max:60,required:true,hint:'例如手机话费、油费或高速通行费。'})}${amount('target','全年目标（元）',previous?.target,{required:true})}`,f=>write(next=>{
      const name=normalizeText(f.name), target=cents(f.target)
      if(!name||!target)throw Error('请填写目标名称和金额。')
      const item=next.activity.coverage.find(g=>g.id===id)
      if(item)Object.assign(item,{name,target});else next.activity.coverage.push({id:uid(),name,target,hit:null})
      unlockCoverage(next,time())
    },'生活目标已保存'))
  }
  return {billsPage, pending, actions:{
    'bill-import':()=>importBills(),'bill-quick':()=>importBills(true),'bill-add':()=>billForm(),'bill-edit':billForm,'bill-ignore':ignoreBill,'bill-batch':confirmBatch,
    'bill-category':categoryForm,'bill-coverage':monthForm,'bill-shortcut':shortcutGuide,'bill-more':()=>{billLimit+=20;render()},
    'bill-copy':async field=>{
      const textarea=document.querySelector(`dialog[open] textarea[name="${CSS.escape(field)}"]`)
      if(!textarea)return
      try {await navigator.clipboard.writeText(textarea.value);toast('已复制')}
      catch {textarea.focus();textarea.select();toast('文本已选中，请点复制')}
    },
    'dividend-panel':dividendPanel,'dividend-lookup':dividendLookup,'dividend-from-public':id=>{const item=noticeChoices[Number(id)];if(item)dividendForm(null,item.holdingId,item)},'dividend-add':h=>dividendForm(null,h),'dividend-edit':dividendForm,'dividend-reference':referenceForm,'cover-edit':coverForm
  }}
}
