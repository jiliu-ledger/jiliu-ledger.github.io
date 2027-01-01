import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {access,mkdir,mkdtemp,readdir,readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import path from 'node:path'
import {StringDecoder} from 'node:string_decoder'
import {fileURLToPath} from 'node:url'

const project=fileURLToPath(new URL('../',import.meta.url))
const scratch=path.resolve(process.argv[2]??'upgrade-qa')
const baselinePath=process.argv[3]
const legacy=path.resolve(baselinePath??path.join(project,'..','积流V1.0','app'))
const edge=process.env.JILIU_EDGE??'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const base=process.env.JILIU_SCOPE??'/jiliu/'
assert.match(base,/^\/(?:[a-z0-9_-]+\/)*$/i)
const textTypes={'.gz':'application/gzip','.txt':'text/plain','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json'}
async function assets(directory) {
  return new Map(await Promise.all((await readdir(directory)).map(async name=>[name,await readFile(path.join(directory,name))])))
}

const digest=value=>createHash('sha256').update(value).digest('hex')
const assignment='self.JILIU_RELEASE='

function readRelease(bundle) {
  const manifest=bundle.get('shell-release.js')?.toString().split(assignment)
  assert.equal(manifest?.length,2,'Expected a generated offline release manifest.')
  const release=JSON.parse(manifest[1])
  assert.match(release.version,/^\d+\.\d+\.\d+$/)
  return release
}

function previousFixtureVersion(version) {
  const [major,minor,patch]=version.split('.').map(Number)
  if(patch>0)return `${major}.${minor}.${patch-1}`
  if(minor>0)return `${major}.${minor-1}.0`
  return `${Math.max(0,major-1)}.0.0`
}

function nextPatchVersion(version) {
  const [major,minor,patch]=version.split('.').map(Number)
  return `${major}.${minor}.${patch+1}`
}

function simulateRelease(source,version,probe) {
  const bundle=new Map(source)
  const release=readRelease(source)
  release.version=version
  if(probe) {
    const original=source.get('index.html').toString()
    const marked=original.replace(/<body(?=[\s>])/i,`<body data-upgrade-probe="${probe}"`)
    assert.notEqual(marked,original)
    bundle.set('index.html',Buffer.from(marked))
    release.files['index.html']=digest(bundle.get('index.html'))
    release.fingerprint=digest(JSON.stringify({worker:digest(bundle.get('sw.js')),files:release.files})).slice(0,20)
  }
  bundle.set('shell-release.js',Buffer.from(`${assignment}${JSON.stringify(release)}\n`))
  return bundle
}

const checkedOut=await assets(path.join(project,'app'))
const checkedOutRelease=readRelease(checkedOut)
const fixture=()=>simulateRelease(checkedOut,previousFixtureVersion(checkedOutRelease.version),'previous-fixture')
let old
if(baselinePath==='--fixture')old=fixture()
else {
  try {await access(legacy);old=await assets(legacy)}
  catch(error){if(baselinePath||error.code!=='ENOENT')throw error;old=fixture()}
}
const previousRelease=readRelease(old)
const unchanged=previousRelease.version===checkedOutRelease.version&&
  previousRelease.fingerprint===checkedOutRelease.fingerprint
// Workflow-only changes still exercise the exact published old app. Give an unchanged
// candidate a synthetic new version so the browser has an update to install.
const current=unchanged?simulateRelease(checkedOut,nextPatchVersion(checkedOutRelease.version)):checkedOut
const currentRelease=readRelease(current)
const nextVersion=nextPatchVersion(currentRelease.version)
const rollbackVersion=nextPatchVersion(nextVersion)
const corrupt=new Map(current)
corrupt.set('style.css',Buffer.concat([current.get('style.css'),Buffer.from('\n/* deliberate corruption */')]))
const next=simulateRelease(current,nextVersion,'next')
const rollback=simulateRelease(current,rollbackVersion)
const withdrawn=new Map(next)
withdrawn.delete('ui.mjs')

await mkdir(scratch,{recursive:true})
const profile=await mkdtemp(path.join(scratch,'edge-upgrade-'))
let served=old, port=0, server
async function beginServing() {
  server=createServer((request,response)=>{
    const pathname=new URL(request.url,'http://localhost').pathname
    const name=pathname===base?'index.html':pathname.startsWith(base)?pathname.slice(base.length):''
    const data=served.get(name)
    response.writeHead(data?200:404,{'Content-Type':textTypes[path.extname(name)]??'text/plain','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Connection':'close'})
    response.end(data)
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})
  port=server.address().port
}

async function stopServing() {
  if(!server?.listening)return
  await new Promise((resolve,reject)=>{server.close(error=>error?reject(error):resolve());server.closeAllConnections()})
}

await beginServing()
const origin=`http://127.0.0.1:${port}${base}`
const browserArgs=[`--user-data-dir=${profile}`,'--remote-debugging-pipe','--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--no-proxy-server']
// A Windows Edge compatibility relaunch loses the DevTools pipe inherited from Node.
if(process.platform==='win32')browserArgs.push('--edge-skip-compat-layer-relaunch')
browserArgs.push('about:blank')
const browser=spawn(edge,browserArgs,{windowsHide:true,stdio:['ignore','ignore','pipe','pipe','pipe']})
const pending=new Map(), decoder=new StringDecoder('utf8')
let id=0, buffer='', browserError=''
browser.stderr.on('data',chunk=>{browserError=(browserError+chunk.toString()).slice(-1500)})
browser.stdio[4].on('data',chunk=>{
  buffer+=decoder.write(chunk)
  let end
  while((end=buffer.indexOf('\0'))>=0){
    const message=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1)
    const handlers=pending.get(message.id)
    if(!handlers)continue
    pending.delete(message.id);clearTimeout(handlers.timer)
    if(message.error)handlers.reject(Error(message.error.message));else handlers.resolve(message.result)
  }
})

function send(method,params={},sessionId) {
  return new Promise((resolve,reject)=>{
    const call=++id
    const timer=setTimeout(()=>{pending.delete(call);reject(Error(`${method} timed out. ${browserError}`))},16000)
    pending.set(call,{resolve,reject,timer})
    browser.stdio[3].write(JSON.stringify({id:call,method,params,sessionId})+'\0')
  })
}

async function tab(extension='') {
  const {targetId}=await send('Target.createTarget',{url:'about:blank'})
  const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  await send('Page.enable',{},sessionId)
  const {errorText}=await send('Page.navigate',{url:origin+extension},sessionId)
  if(errorText)throw Error(errorText)
  return {targetId,sessionId}
}

async function evaluate(tab,expression) {
  const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},tab.sessionId)
  if(exceptionDetails)throw Error(exceptionDetails.exception?.description??exceptionDetails.text)
  return result.value
}

const close=tab=>send('Target.closeTarget',{targetId:tab.targetId})
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,description) {
  for(let i=0;i<120;i++){
    try {if(await fn())return} catch(error) {if(!/context|navigator is not defined/i.test(error.message))throw error}
    await sleep(100)
  }
  throw Error(`Timed out waiting for ${description}`)
}

const updateProbe=`(async()=>{
  const reg=await navigator.serviceWorker.getRegistration()
  if(reg.waiting)return 'installed'
  return new Promise((resolve,reject)=>{
    const finish=()=>{
      const worker=reg.installing
      if(!worker && reg.waiting){resolve('installed');return}
      if(!worker)return
      const check=()=>{if(['installed','redundant'].includes(worker.state))resolve(worker.state)}
      worker.addEventListener('statechange',check);check()
    }
    reg.addEventListener('updatefound',finish,{once:true})
    reg.update().then(finish,reject)
    setTimeout(()=>resolve('no worker'),10000)
  })
})()`
const controller="Boolean(navigator.serviceWorker.controller)"
const fromLedger=`(async()=>{
  const store=await import('./store.mjs'), db=await store.openStore()
  try { return await store.readStore(db) } finally {db.close()}
})()`
const rawLedger=`(async()=>{
  const store=await import('./store.mjs'), db=await store.openStore()
  try {
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('journal','readonly').objectStore('journal').get('state')
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(request.error)
    })
  } finally {db.close()}
})()`
const waiting='(async()=>Boolean((await navigator.serviceWorker.getRegistration())?.waiting))()'
const currentPage=version=>`(async()=>{
  const worker=navigator.serviceWorker.controller
  if(!worker)return false
  return new Promise(resolve=>{
    const channel=new MessageChannel()
    const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value)}
    const timer=setTimeout(()=>finish(false),1000)
    channel.port1.onmessage=e=>finish(e.data?.ready===true&&e.data.version===${JSON.stringify(version)})
    worker.postMessage({type:'JILIU_OFFLINE_STATUS'},[channel.port2])
  })
})()`
const front=tab=>send('Page.bringToFront',{},tab.sessionId)
const online=`window.dispatchEvent(new Event('online'))`
const cached=`document.querySelector('#offline-status')?.textContent.includes('已准备离线使用')`
const cacheSuffix=release=>`:${release.version}:${release.fingerprint}`

try {
  const first=await tab('#home')
  await until(()=>evaluate(first,currentPage(previousRelease.version)),'previous worker and offline shell')
  await evaluate(first,`(async()=>{
    const model=await import('./model.mjs'), store=await import('./store.mjs')
    const db=await store.openStore(), ledger=model.empty()
    const at=model.time()
    ledger.accounts.push(
      {id:'upgrade-fixture',name:'虚构旧账户',kind:'daily',balance:432100,apr:null,minimum:null,balanceAt:at},
      {id:'upgrade-investment',name:'虚构旧投资账户',kind:'invest',balance:75000,apr:null,minimum:null,balanceAt:at}
    )
    ledger.holdings.push({id:'upgrade-holding',accountId:'upgrade-investment',name:'虚构旧持仓',category:'测试基金',value:65000,at})
    ledger.goals.push({id:'upgrade-goal',name:'虚构旧目标',kind:'net',term:'short',target:100000,current:0,monthly:null,due:null,
      priority:false,accountId:null,tasks:[],achievement:null})
    ledger.settings.theme='dark';ledger.settings.strategy='原有虚构配置'
    model.snapshot(ledger,[],{},model.time());model.awardGoals(ledger,model.time());ledger.rev++
    await store.writeStore(db,ledger,0);db.close()
  })()`)
  const original=await evaluate(first,rawLedger)
  assert.deepEqual(await evaluate(first,fromLedger),original)
  if(previousRelease.version==='1.0.2')assert.equal(original.version,3,'Published V1.0.2 must create a schema 3 ledger.')
  assert.equal(original.rev,1)
  assert.deepEqual(original.accounts.map(a=>a.balance),[432100,75000])
  assert.deepEqual(original.snapshots.map(s=>s.totals.net),[507100])
  assert.equal(original.goals[0].achievement.name,'虚构旧目标')
  assert.equal(original.settings.theme,'dark')
  assert.equal(original.settings.strategy,'原有虚构配置')
  served=corrupt
  assert.equal(await evaluate(first,updateProbe),'redundant')
  const previousCaches=await evaluate(first,'caches.keys()')
  assert.equal(previousCaches.length,1)
  assert.ok(previousCaches[0].endsWith(cacheSuffix(previousRelease)))
  assert.deepEqual(await evaluate(first,fromLedger),original)

  const second=await tab('index.html#accounts')
  await until(()=>evaluate(second,controller),'second open legacy page')
  served=current
  await send('Page.reload',{ignoreCache:false},first.sessionId)
  await until(()=>evaluate(first,waiting),`legacy reload to stage the full ${currentRelease.version} bundle automatically`)
  await close(first)
  await stopServing()
  await close(second)
  await sleep(500)
  const upgraded=await tab('index.html#home')
  await until(()=>evaluate(upgraded,currentPage(currentRelease.version)),`${currentRelease.version} offline startup after prior windows close`)
  await until(()=>evaluate(upgraded,cached),'candidate offline UI ready')
  const installed=await evaluate(upgraded,'caches.keys()')
  assert.equal(installed.length,1)
  assert.ok(installed[0].endsWith(cacheSuffix(currentRelease)))
  const schema=await evaluate(upgraded,`import('./model.mjs').then(model=>model.VERSION)`)
  if(previousRelease.version==='1.1.0')assert.equal(original.version,4,'V1.1 production stores schema 4.')
  if(checkedOutRelease.version==='1.2.0')assert.equal(schema,5,'V1.2.0 must read schema 5.')
  const migrationFields=await evaluate(upgraded,`import('./model.mjs').then(model=>model.empty().activity??null)`)
  const migrated={...original,version:schema,...(migrationFields===null?{}:{activity:original.activity??migrationFields})}
  assert.deepEqual(await evaluate(upgraded,fromLedger),migrated,'Migration must retain the entire prior ledger.')
  assert.deepEqual(await evaluate(upgraded,rawLedger),original,'Opening the upgrade must not write the migrated schema.')

  await beginServing()
  served=withdrawn
  assert.equal(await evaluate(upgraded,updateProbe),'redundant','missing assets retain the working release')
  assert.deepEqual(await evaluate(upgraded,'caches.keys()'),installed)
  await front(upgraded)
  await evaluate(upgraded,`document.querySelector('[data-action=balances]').click()`)
  await until(()=>evaluate(upgraded,`Boolean(document.querySelector('dialog[open] [name=balance_0]'))`),'balance editor')
  await evaluate(upgraded,`document.querySelector('[name=balance_0]').value='4567'`)
  served=next
  await evaluate(upgraded,online)
  await until(()=>evaluate(upgraded,waiting),'online event to stage the new release without manual update')
  assert.equal(await evaluate(upgraded,'document.body.dataset.upgradeProbe'),undefined)
  assert.equal(await evaluate(upgraded,`document.querySelector('dialog[open] [name=balance_0]').value`),'4567')
  assert.deepEqual(await evaluate(upgraded,fromLedger),migrated)
  assert.deepEqual(await evaluate(upgraded,rawLedger),original,'Staging an update and editing an unsaved field must not write the schema.')

  const parallel=await tab('#goals')
  await until(()=>evaluate(parallel,currentPage(currentRelease.version)),'second app window ready')
  await front(upgraded)
  await evaluate(upgraded,`document.querySelector('dialog[open] button[type=submit]').click()`)
  await until(async()=>(await evaluate(upgraded,rawLedger)).rev===original.rev+1,'pending edit commits before update')
  const changed=await evaluate(upgraded,rawLedger)
  assert.equal(changed.version,schema,'First save must persist the supported schema.')
  assert.deepEqual(changed.accounts.map(a=>a.balance),[456700,75000])
  const {balance, balanceAt, reviewedAt, ...editedAccount}=changed.accounts[0]
  const {balance:oldBalance, balanceAt:oldBalanceAt, reviewedAt:oldReviewedAt, ...originalAccount}=original.accounts[0]
  assert.deepEqual(editedAccount,originalAccount)
  assert.deepEqual(changed.accounts[1],original.accounts[1])
  assert.deepEqual(changed.snapshots[0],original.snapshots[0])
  assert.deepEqual(changed.snapshots.map(s=>s.totals.net),[507100,531700])
  assert.deepEqual(changed.settings,original.settings)
  assert.deepEqual(changed.goals,original.goals)
  assert.deepEqual(changed.holdings,original.holdings)
  await sleep(700)
  assert.equal(await evaluate(upgraded,'document.body.dataset.upgradeProbe'),undefined)
  assert.ok(await evaluate(upgraded,waiting))
  assert.ok(await evaluate(parallel,currentPage(currentRelease.version)))
  await close(parallel)
  await front(upgraded)
  await until(()=>evaluate(upgraded,"document.body?.dataset.upgradeProbe==='next'"),'automatic reload in the single remaining idle app window')
  await until(()=>evaluate(upgraded,cached),'new release reports complete cache')
  assert.ok(await evaluate(upgraded,currentPage(nextVersion)))
  assert.deepEqual(await evaluate(upgraded,fromLedger),changed)
  assert.deepEqual(await evaluate(upgraded,rawLedger),changed)

  // Give rollback genuine portfolio records written through the candidate's accounting API.
  await evaluate(upgraded,`(async()=>{
    const model=await import('./model.mjs'), store=await import('./store.mjs'), portfolio=await import('./portfolio.mjs')
    const db=await store.openStore()
    try {
      const ledger=await store.readStore(db), expected=ledger.rev, at=model.time()
      const holding=ledger.holdings[0]
      portfolio.putPosition(ledger,{...holding,security:{market:'fund',code:'000001',kind:'fund',currency:'CNY'},
        quantity:portfolio.parseUnits('20'),cost:64000,
        quote:{kind:'manual',price:portfolio.parseUnits('32.5'),date:at.slice(0,10),at:null,source:'升级测试虚构净值'}},at)
      portfolio.setPortfolioCash(ledger,'upgrade-investment',10000,at)
      if (ledger.activity) {
        const bills=await import('./bills.mjs')
        const row=bills.createManualBill({direction:'out',kind:'expense',date:model.today(),amount:'25.26',merchant:'虚构离线账单'})
        ledger.activity.bills.push(row)
        ledger.activity.coverage.push({id:'synthetic-coverage',name:'虚构覆盖目标',target:10000,hit:null})
      }
      ledger.rev++
      await store.writeStore(db,ledger,expected)
    } finally {db.close()}
  })()`)
  const withPortfolio=await evaluate(upgraded,rawLedger)
  assert.equal(withPortfolio.version,schema)
  assert.equal(withPortfolio.accounts[1].portfolioCash,10000)
  assert.equal(withPortfolio.holdings[0].position.quantity,20000000)
  assert.equal(withPortfolio.holdings[0].value,65000)
  assert.deepEqual(withPortfolio.snapshots,changed.snapshots)
  assert.deepEqual(withPortfolio.settings,changed.settings)
  if(withPortfolio.activity)assert.equal(withPortfolio.activity.bills.find(b=>b.merchant==='虚构离线账单')?.amount,2526)

  served=rollback
  await evaluate(upgraded,online)
  await until(async()=>await evaluate(upgraded,`document.body?.dataset.upgradeProbe===undefined`)&&await evaluate(upgraded,currentPage(rollbackVersion)),'rollback on the same entry under a newer version')
  await until(()=>evaluate(upgraded,cached),'rolled-back shell ready')
  assert.equal(await evaluate(upgraded,'document.body.dataset.upgradeProbe'),undefined)
  assert.deepEqual(await evaluate(upgraded,fromLedger),withPortfolio)
  assert.deepEqual(await evaluate(upgraded,rawLedger),withPortfolio)
  assert.equal((await evaluate(upgraded,'caches.keys()')).length,1)
  await stopServing()
  await send('Page.reload',{ignoreCache:false},upgraded.sessionId)
  await until(()=>evaluate(upgraded,cached),'offline relaunch after rollback')
  assert.deepEqual(await evaluate(upgraded,fromLedger),withPortfolio)
  assert.deepEqual(await evaluate(upgraded,rawLedger),withPortfolio)
  await close(upgraded)
  const candidate=unchanged?' (simulated version, published assets)':''
  console.log(`PASS (${base}, ${previousRelease.version} → ${currentRelease.version}${candidate} → ${nextVersion} → ${rollbackVersion} rollback): corrupt and incomplete releases rejected, raw schema ${original.version} preserved until first save, schema ${schema} and portfolio retained through automatic update, rollback, and offline relaunch.`)
} finally {
  browser.kill()
  await stopServing()
}
