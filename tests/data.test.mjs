import test from 'node:test'
import assert from 'node:assert/strict'
import { VERSION,empty,keys,totals } from '../app/model.mjs'
import { attributeFlow,cashFlowSummary } from '../app/ledger.mjs'
import { decode,encode,migrate,validate } from '../app/store.mjs'

const at='2026-12-03T00:00:00.000Z'
const account=(id,kind,balance,name=id)=>({id,kind,name,balance,apr:null,minimum:null,balanceAt:at})
const balances=list=>list.map(({id,kind,name,balance})=>({id,kind,name,balance}))
const change=(row,delta,attribution)=>attributeFlow({accountId:row.id,name:row.name,kind:row.kind,delta},attribution)
const shot=(list,changes)=>({at,totals:totals(list),balances:balances(list),changes})

// Fixed shape of exports from 0.1.0. The historical name, achievement and unknown gain are intentional.
function legacyBackup() {
  const cash=account('cash','daily',700000,'虚构工资账户'), invest=account('fund','invest',420000,'虚构投资账户')
  const initial=[{...cash,balance:600000,name:'改名前的工资账户'},{...invest,balance:400000}]
  return {
    version:2, rev:19, accounts:[cash,invest], lastBackup:at,
    snapshots:[
      shot(initial,initial.map(row=>change(row,row.balance,{type:'opening'}))),
      shot([cash,invest],[change(cash,100000),change(invest,20000,{type:'flow',flow:30000})])
    ],
    goals:[{id:'g',name:'完成两项任务',kind:'tasks',term:'short',target:1,current:0,monthly:null,due:null,priority:false,accountId:null,
      tasks:[{id:'t1',name:'复核流动性',done:false}],achievement:{at,name:'完成两项任务',kind:'tasks',target:2}}],
    plans:[{id:'p',date:'2026-12-03',kind:'salary',amount:500000,included:true,reference:'工资 12 月',at,unavailable:0,warnings:[],
      items:Object.fromEntries(keys.map(k=>[k,{amount:k==='hold'?500000:0,why:'保留'}]))}],
    holdings:[{id:'h',accountId:'fund',name:'虚构宽基',category:'海外权益',value:400000,at}],
    records:[{id:'r',accountId:'fund',date:'2026-12-03',kind:'note',amount:null,note:'复核持仓集中度'}],
    notes:[{id:'n',at,title:'阶段策略',text:'按月复核必要开支。'}],
    settings:{monthly:320000,due:0,emergencyMonths:3,highApr:8,targetInvest:30,risk:'cautious',strategy:'保留安全现金',theme:'dark'}
  }
}

test('0.1.0 数据迁移保留余额、历史原名、未知归因、计划和永久成就',()=>{
  const old=legacyBackup(), original=structuredClone(old)
  const state=decode(encode(old,at))
  assert.equal(state.version,VERSION)
  assert.deepEqual(old,original)
  const {activity,...migrated}=state
  assert.deepEqual(activity,empty().activity)
  assert.deepEqual({...migrated,version:2},original)
  assert.deepEqual(decode(encode(state,at)),state)
})

test('结构版本 1 只补旧格式缺少的字段，未来版本拒绝导入',()=>{
  const old=legacyBackup()
  old.version=1
  delete old.lastBackup
  delete old.settings.theme
  old.accounts.forEach(a=>delete a.balanceAt)
  const state=migrate(old)
  assert.equal(state.version,VERSION)
  assert.equal(state.lastBackup,null)
  assert.equal(state.settings.theme,'auto')
  assert.equal(state.accounts[0].balanceAt,null)
  assert.throws(()=>decode(encode({...old,version:VERSION+1},at)),/版本/)
})

test('导入检查快照合计、账户连续性、最终余额和重复历史变动',()=>{
  for (const corrupt of [
    s=>{s.snapshots[0].totals.net++},
    s=>{s.snapshots[1].changes[0].delta++},
    s=>{s.snapshots[1].balances.push(s.snapshots[1].balances[0])},
    s=>{s.snapshots[1].changes.push(s.snapshots[1].changes[0])},
    s=>{s.accounts[0].balance++},
    s=>{s.snapshots[0].at='2026-02-30T02:00:00.000Z'}
  ]) {
    const state=migrate(legacyBackup())
    corrupt(state)
    assert.throws(()=>decode(encode(state,at)),/资产历史/)
  }
  assert.throws(()=>decode('{"format":"jiliu-wealth-backup","__proto__":{},"data":{}}'),/JSON/)
})

test('旧账户先于保留的第一张快照时保留原有余额和历史',()=>{
  const state=migrate(legacyBackup())
  state.snapshots.shift()
  assert.deepEqual(validate(state),state)
})

test('可选确认现金流分开统计工资、消费、投资本金、转账和未归因余额',()=>{
  const history=empty()
  const cash=account('cash','daily',10000), invest=account('fund','invest',40000)
  const opening=[{...cash,balance:5000},{...invest,balance:30000}]
  history.snapshots.push(shot(opening,opening.map(row=>change(row,row.balance,{type:'opening'}))))
  history.snapshots.push(shot([cash,invest],[
    change(cash,5000,{type:'flow',flow:7000,flowKind:'income'}),
    change(invest,10000,{type:'flow',flow:13000,flowKind:'principal'})
  ]))
  const mid=[{...cash,balance:8000},{...invest,balance:42000}]
  history.snapshots.push(shot(mid,[
    change(mid[0],-2000,{type:'flow',flow:-2000,flowKind:'transfer',transferId:'pair'}),
    change(mid[1],2000,{type:'flow',flow:2000,flowKind:'transfer',transferId:'pair'})
  ]))
  const end=[{...cash,balance:7200},{...invest,balance:41000}]
  history.snapshots.push(shot(end,[
    change(end[0],-800,{type:'flow',flow:-800,flowKind:'expense'}),
    change(end[1],-1000,{type:'flow',flow:-1000,flowKind:'principal'})
  ]))
  history.accounts=end
  assert.deepEqual(cashFlowSummary(history.snapshots),{income:7000,expense:800,principalIn:13000,principalOut:1000,transferAmount:2000,transferCount:1,unclassifiedNet:-2000,unclassifiedCount:1,legacyCount:0})
  assert.equal(history.snapshots[1].changes[1].gain,-3000)
  assert.equal(history.snapshots[2].changes[1].gain,0)
  assert.deepEqual(decode(encode(history,at)),history)
  const incorrect=structuredClone(history)
  incorrect.snapshots[2].changes[1].transferId='missing-leg'
  assert.throws(()=>validate(incorrect),/资产历史/)
  const wrongSign=structuredClone(history)
  wrongSign.snapshots[3].changes[0].flow=800
  assert.throws(()=>validate(wrongSign),/资产历史/)
  const restored=attributeFlow(history.snapshots[1].changes[0],{type:'unknown'})
  assert.equal(restored.flow,null)
  assert.equal(Object.hasOwn(restored,'flowKind'),false)
  assert.equal(cashFlowSummary(legacyBackup().snapshots).income,0)
  assert.equal(cashFlowSummary(legacyBackup().snapshots).legacyCount,1)
})

test('配对偿还本金不会被当成支出或使净资产下降',()=>{
  const state=empty()
  const cash=account('cash','daily',6000), debt=account('debt','debt',1000)
  const start=[{...cash,balance:10000},{...debt,balance:5000}]
  const transfer={type:'flow',flow:-4000,flowKind:'transfer',transferId:'debt-paydown'}
  state.accounts=[cash,debt]
  state.snapshots=[shot(start,start.map(row=>change(row,row.balance,{type:'opening'}))),shot(state.accounts,state.accounts.map(row=>change(row,-4000,transfer)))]
  assert.equal(state.snapshots[1].totals.net,state.snapshots[0].totals.net)
  assert.equal(cashFlowSummary(state.snapshots).expense,0)
  assert.equal(cashFlowSummary(state.snapshots).transferAmount,4000)
  validate(state)
})

test('新方案和建议元数据完整往返，错误收入拆分和日期拒绝入库',()=>{
  const state=migrate(legacyBackup())
  state.accounts[0].instrument='bank'
  state.accounts[0].reviewedAt=at
  Object.assign(state.notes[0],{kind:'plan',reviewOn:'2027-01-03',completedAt:null})
  Object.assign(state.plans[0],{strategyId:'liquidity',includedAmount:150000,components:{salary:250000,backpay:150000,bonus:100000}})
  assert.deepEqual(decode(encode(state,at)),state)
  state.plans[0].components.bonus++
  assert.throws(()=>validate(state),/收入方案/)
  state.plans[0].components.bonus--
  state.plans[0].unavailable=150001
  assert.throws(()=>validate(state),/收入方案/)
  state.plans[0].unavailable=0
  state.accounts[0].reviewedAt='昨天'
  assert.throws(()=>validate(state),/账户/)
  state.accounts[0].reviewedAt=null
  state.notes[0].reviewOn='2027-02-29'
  assert.throws(()=>validate(state),/建议与计划/)
})

test('Edge IndexedDB 实测原位迁移、跨窗口写入冲突、未来账本保护及损坏记录恢复', {skip:!process.env.JILIU_DATA_BROWSER_DIR,timeout:45000}, async()=>{
  const [{createServer},{readFile,mkdir,mkdtemp},{spawn},path]=await Promise.all([
    import('node:http'),import('node:fs/promises'),import('node:child_process'),import('node:path')
  ])
  const profileRoot=path.resolve(process.env.JILIU_DATA_BROWSER_DIR)
  await mkdir(profileRoot,{recursive:true})
  const profile=await mkdtemp(path.join(profileRoot,'edge-data-'))
  const modules=new Map(await Promise.all(['model.mjs','store.mjs','ledger.mjs','portfolio.mjs','activity.mjs','bills.mjs'].map(async name=>[
    `/${name}`,await readFile(new URL(`../app/${name}`,import.meta.url))
  ])))
  const server=createServer((req,res)=>{
    if (req.url==='/') res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end('<!doctype html><title>积流数据库测试</title>')
    else if (modules.has(req.url)) res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(modules.get(req.url))
    else res.writeHead(404).end()
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  const address=`http://127.0.0.1:${server.address().port}`
  const executable=process.env.JILIU_EDGE??'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  const compatibility=process.platform==='win32'?['--edge-skip-compat-layer-relaunch']:[]
  const browser=spawn(executable,[...compatibility,`--user-data-dir=${profile}`,'--remote-debugging-pipe','--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--no-proxy-server','about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']})
  const requests=new Map()
  let id=0, buffer='', stopped=null
  function stop(error) {
    stopped=error
    for (const item of requests.values()) {clearTimeout(item.timeout);item.reject(error)}
    requests.clear()
  }
  browser.once('error',stop)
  browser.once('exit',()=>stop(Error('Edge 已退出。')))
  browser.stdio[3].on('error',stop)
  browser.stdio[4].setEncoding('utf8').on('data',chunk=>{
    buffer+=chunk
    for (let end=buffer.indexOf('\0');end>=0;end=buffer.indexOf('\0')) {
      const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1)
      const request=requests.get(message.id)
      if (!request) continue
      requests.delete(message.id)
      clearTimeout(request.timeout)
      if (message.error) request.reject(Error(message.error.message))
      else request.resolve(message.result)
    }
  })
  function call(method,params={},sessionId) {
    if (stopped) return Promise.reject(stopped)
    return new Promise((resolve,reject)=>{
      const messageId=++id
      const timeout=setTimeout(()=>{requests.delete(messageId);reject(Error(`Edge 调用超时 ${method}`))},8000)
      requests.set(messageId,{resolve,reject,timeout})
      browser.stdio[3].write(JSON.stringify({id:messageId,method,params,sessionId})+'\0')
    })
  }
  async function evaluate(session,expression) {
    const {result,exceptionDetails}=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},session)
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description??exceptionDetails.text)
    return result.value
  }
  async function tab() {
    const {targetId}=await call('Target.createTarget',{url:'about:blank'})
    const {sessionId}=await call('Target.attachToTarget',{targetId,flatten:true})
    await call('Page.navigate',{url:address+'/'},sessionId)
    for (let i=0;i<40;i++) {
      try {if (await evaluate(sessionId,`location.origin===${JSON.stringify(address)}`)) return sessionId} catch { /* navigation replaces the old execution context */ }
      await new Promise(resolve=>setTimeout(resolve,125))
    }
    throw Error('等待测试窗口打开本机地址。')
  }
  try {
    const left=await tab(), right=await tab()
    const init=`(async()=>{window.store=await import('/store.mjs');window.db=await store.openStore();return (await store.readStore(db)).rev})()`
    assert.deepEqual(await Promise.all([evaluate(left,init),evaluate(right,init)]),[0,0])
    const put=`value=>new Promise((resolve,reject)=>{const t=db.transaction('journal','readwrite');t.objectStore('journal').put(value,'state');t.oncomplete=resolve;t.onabort=()=>reject(t.error)})`
    const raw=`new Promise((resolve,reject)=>{const r=db.transaction('journal','readonly').objectStore('journal').get('state');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})`
    const baseline=legacyBackup()
    await evaluate(left,`(${put})(${JSON.stringify(baseline)})`)
    assert.deepEqual(await evaluate(left,`(async()=>{const s=await store.readStore(db);return {memory:s.version,disk:(await (${raw})).version}})()`),{memory:VERSION,disk:2})
    const read=`(async()=>{window.before=await store.readStore(db);return before.rev})()`
    assert.deepEqual(await Promise.all([evaluate(left,read),evaluate(right,read)]),[19,19])
    const write=value=>`(async()=>{const next=structuredClone(before);next.rev++;next.settings.strategy=${JSON.stringify(value)};try {await store.writeStore(db,next,before.rev);return 'saved'} catch (error) {return error.message}})()`
    const results=await Promise.all([evaluate(left,write('窗口一')),evaluate(right,write('窗口二'))])
    assert.equal(results.filter(x=>x==='saved').length,1)
    assert.equal(results.filter(x=>x.includes('其他窗口')).length,1)
    const winner=await evaluate(left,raw)
    const retained={...baseline,rev:20,version:VERSION,activity:empty().activity,settings:{...baseline.settings,strategy:results[0]==='saved'?'窗口一':'窗口二'}}
    assert.deepEqual(winner,retained)
    const future={...winner,version:VERSION+1,rev:21,futureField:'仅新版读取的虚构内容'}
    await evaluate(left,`(${put})(${JSON.stringify(future)})`)
    await assert.rejects(()=>evaluate(right,'store.readStoreRevision(db)'),/由更新版本的积流创建/)
    await assert.rejects(()=>evaluate(right,`store.writeStore(db,${JSON.stringify({...winner,rev:22})},21)`),/由更新版本的积流创建/)
    assert.deepEqual(await evaluate(left,raw),future)
    await evaluate(left,`(${put})({version:3,rev:'损坏的修订号'})`)
    await assert.rejects(()=>evaluate(right,'store.readStore(db)'),/版本或时间/)
    assert.equal(await evaluate(right,'store.readStoreRevision(db)'),null)
    const restored={...winner,rev:1}
    await evaluate(right,`store.writeStore(db,${JSON.stringify(restored)},null)`)
    assert.deepEqual(await evaluate(left,'store.readStore(db)'),restored)
    const position=await evaluate(right,`(async()=>{
      const model=await import('/model.mjs'), portfolio=await import('/portfolio.mjs')
      const next=await store.readStore(db), prior=structuredClone(next.accounts), at='2026-12-03T00:00:00.000Z'
      portfolio.putPosition(next,{id:'virtual-sec',accountId:'fund',name:'虚构证券',category:'权益',
        security:{code:'609991',market:'sh',kind:'stock',currency:'CNY'},quantity:1000000,cost:3000,
        quote:{kind:'manual',price:50000000,date:'2026-12-03',at:null,source:'虚构估值'}},at)
      portfolio.setPortfolioCash(next,'fund',15000,at)
      model.snapshot(next,prior,{},at)
      next.rev++
      await store.writeStore(db,next,1)
      return next
    })()`)
    assert.equal(position.accounts.find(a=>a.id==='fund').balance,420000)
    assert.equal(position.holdings.find(h=>h.id==='virtual-sec').value,5000)
    assert.deepEqual(await evaluate(left,'store.readStore(db)'),position)
  } finally {
    browser.kill()
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
  }
})
