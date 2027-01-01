import assert from 'node:assert/strict'
import {crc32,deflateRawSync} from 'node:zlib'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { publicFiles } from '../tools/stage-pages.mjs'

const staged = process.argv[2]
if (!staged) throw new Error('Usage: node tests/pages-browser.mjs <staged-directory>')
const packageDirectory = process.env.JILIU_PLAYWRIGHT_PACKAGE ||
  join(process.env.JILIU_PLAYWRIGHT_ROOT || '.github/playwright', 'node_modules', 'playwright-core')
const playwright = await import(pathToFileURL(join(resolve(packageDirectory), 'index.mjs')))
const engines = process.env.JILIU_TEST_BROWSER ? [process.env.JILIU_TEST_BROWSER] : ['chromium', 'webkit']
const scope = process.env.JILIU_PAGES_PREFIX || '/'
if (!/^(?:\/[a-z\d-]+)*\/$/.test(scope)) throw new Error('Invalid JILIU_PAGES_PREFIX.')
const mime = { '.gz':'application/gzip', '.txt':'text/plain', '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' }
const files = new Map(await Promise.all(publicFiles.map(async name => [name, await readFile(join(staged, name))])))

function openStaticSite() {
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://127.0.0.1')
    const name = pathname === scope ? 'index.html' : pathname.startsWith(scope) ? pathname.slice(scope.length) : ''
    if (request.method !== 'GET' || !files.has(name)) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { 'Content-Type': mime[extname(name)], 'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff', 'Content-Length': files.get(name).length })
    response.end(files.get(name))
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve({
      server, origin: `http://127.0.0.1:${server.address().port}`
    }))
  })
}

const visible = (page, text) => page.getByText(text, { exact: true }).first().waitFor({ state: 'visible' })
const disableServer = server => new Promise(resolve => {
  server.close(resolve)
  server.closeAllConnections()
})

function sheetFixture(){
  const xml='<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><workbookPr date1904="0"/></workbook>'
  const sheet='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+
    '<row><c r="A1" t="inlineStr"><is><t>交易时间</t></is></c><c r="B1" t="inlineStr"><is><t>支出</t></is></c><c r="C1" t="inlineStr"><is><t>摘要</t></is></c></row>'+
    '<row><c r="A2"><v>46360.5</v></c><c r="B2"><v>21.5</v></c><c r="C2" t="inlineStr"><is><t>餐饮消费</t></is></c></row>'+
    '</sheetData></worksheet>'
  const locals=[], central=[]
  let offset=0
  for(const [name,text] of [['xl/workbook.xml',xml],['xl/worksheets/sheet1.xml',sheet]]){
    const nameBytes=Buffer.from(name), body=Buffer.from(text), zip=deflateRawSync(body), crc=crc32(body)
    const header=Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(8,8)
    header.writeUInt32LE(crc,14);header.writeUInt32LE(zip.length,18);header.writeUInt32LE(body.length,22);header.writeUInt16LE(nameBytes.length,26)
    const dir=Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(20,4);dir.writeUInt16LE(20,6);dir.writeUInt16LE(8,10)
    dir.writeUInt32LE(crc,16);dir.writeUInt32LE(zip.length,20);dir.writeUInt32LE(body.length,24);dir.writeUInt16LE(nameBytes.length,28);dir.writeUInt32LE(offset,42)
    locals.push(header,nameBytes,zip);central.push(dir,nameBytes)
    offset+=header.length+nameBytes.length+zip.length
  }
  const catalog=Buffer.concat(central), end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(2,8);end.writeUInt16LE(2,10);end.writeUInt32LE(catalog.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...locals,catalog,end])
}

for (const name of engines) {
  if (!['chromium', 'webkit'].includes(name)) throw new Error(`Unsupported test browser ${name}.`)
  const executablePath = name === 'chromium' ? process.env.JILIU_CHROMIUM_EXECUTABLE : undefined
  const browser = await playwright[name].launch({ executablePath })
  const { server, origin } = await openStaticSite()
  const url = `${origin}${scope}`
  try {
    // The browser profile is ephemeral. Only these invented values are ever used.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: false })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const requests = []
    const errors = []
    context.on('request',request=>requests.push({url:request.url(),method:request.method(),body:request.postData(),
      cookie:request.headers().cookie,referer:request.headers().referer}))
    page.on('pageerror', error => errors.push(error.message))

    await page.goto(url)
    await page.getByText('已准备离线使用', { exact: false }).first().waitFor({ state: 'visible' })
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller))
    const manifestUrl = new URL(await page.locator('link[rel=manifest]').getAttribute('href'), url)
    const manifest = JSON.parse(files.get(manifestUrl.pathname.slice(scope.length)).toString('utf8'))
    assert.equal(new URL(manifest.scope, manifestUrl).href, url)
    assert.equal(new URL(manifest.id, manifestUrl).href, url)
    assert.equal(new URL(manifest.start_url, manifestUrl).href, `${url}index.html`)
    assert.equal(manifest.display, 'standalone')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

    await page.bringToFront()
    const addAccount = page.locator('main [data-action=account]')
    const dialog = page.locator('dialog[open]')
    await page.evaluate(()=>{
      window.checkedClicks=[]
      document.addEventListener('click',event=>window.checkedClicks.push(event.target?.outerHTML?.slice(0,180)),true)
    })
    await addAccount.click()
    try { await dialog.waitFor({ timeout: 1800 }) }
    catch {
      await addAccount.press('Enter')
      await dialog.waitFor({timeout:1800}).catch(async cause=>{
        const observed=await page.evaluate(()=>({state:document.readyState, status:document.querySelector('#status').textContent,
          visible:document.visibilityState,dlg:document.querySelector('dialog').outerHTML.slice(0,300),clicks:window.checkedClicks}))
        throw Error('First dialog not visible in '+name+': '+JSON.stringify({observed,errors}),{cause})
      })
    }
    await dialog.locator('[name=name]').fill('虚构发布测试账户')
    await dialog.locator('[name=balance]').fill('12345')
    await dialog.locator('[type=submit]').click()
    await dialog.waitFor({ state: 'hidden' })
    await visible(page, '¥12,345')

    await page.locator('header [data-action=settings]').click()
    await dialog.getByRole('button', { name: '导出完整备份' }).click()
    await dialog.getByRole('button', { name: '已保存备份' }).waitFor()
    await dialog.getByText(/最近备份 暂无/).waitFor()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await visible(page, '给这台设备的账本留一份完整备份。')

    // Use a fixed public symbol and synthetic prices. The approved origin may
    // receive only that symbol and non-private filters, never portfolio values.
    const historyPath='/api/public/stock_cn_a_history'
    let quoted=1.2
    const now=Date.now()+8*60*60*1000
    const navDate=new Date(now-86400000).toISOString().slice(0,10)
    let publicRequests=0
    function checkMarketRequest({url,method,body,cookie,referer}){
      const endpoint=new URL(url)
      assert.equal(endpoint.pathname,historyPath)
      assert.equal(method,'GET')
      assert.equal(body,null)
      assert.equal(cookie,undefined)
      assert.equal(referer,undefined)
      assert.deepEqual([...endpoint.searchParams.keys()].sort(),['adjustment','end_date','frequency','start_date','symbol','timeout'])
      assert.equal(endpoint.searchParams.get('symbol'),'600900.SH')
      assert.equal(endpoint.searchParams.get('adjustment'),'none')
      publicRequests++
    }
    if(name==='chromium'){
      await context.route('https://quantsource.cc/api/public/**',async route=>{
        const request=route.request()
        checkMarketRequest({url:request.url(),method:request.method(),body:request.postData(),
          cookie:request.headers().cookie,referer:request.headers().referer})
        await route.fulfill({json:{data:[{symbol:'600900.SH',name:'虚构验收证券',trade_date:navDate,close:quoted}],
          meta:{interface:'stock_cn_a_history',api_version:'2',data_status:'complete',row_count:1,
            units:{close:'CNY'},timezone:'Asia/Shanghai'}},headers:{'access-control-allow-origin':'*'}})
      })
    } else {
      // WebKit network routing does not see unmatched cross-origin requests
      // from an installed worker client. Mock only the approved GET boundary.
      await page.evaluate(({historyPath,navDate})=>{
        const original=window.fetch
        const fixture=window.jiliuTestQuote={price:1.2,calls:[]}
        window.fetch=function(input,init){
          const url=new URL(input,location.href)
          if(url.origin!=='https://quantsource.cc'||url.pathname!==historyPath)return original.apply(this,arguments)
          fixture.calls.push({url:url.href,method:init?.method,body:init?.body??null,
            credentials:init?.credentials,referrerPolicy:init?.referrerPolicy,headerNames:Object.keys(init?.headers??{})})
          return Promise.resolve(new Response(JSON.stringify({
            data:[{symbol:'600900.SH',name:'虚构验收证券',trade_date:navDate,close:fixture.price}],
            meta:{interface:'stock_cn_a_history',api_version:'2',data_status:'complete',row_count:1,units:{close:'CNY'},timezone:'Asia/Shanghai'}
          }),{headers:{'content-type':'application/json'}}))
        }
      },{historyPath,navDate})
    }
    await page.locator('nav a[href="#accounts"]').click()
    await page.getByRole('button',{name:'添加账户',exact:true}).click()
    await dialog.locator('[name=name]').fill('虚构验收投资账户')
    await dialog.locator('[name=kind]').selectOption('invest')
    await dialog.locator('[name=balance]').fill('120')
    await dialog.locator('[type=submit]').click()
    await dialog.waitFor({state:'hidden'})
    await page.getByRole('button',{name:'添加证券或基金'}).click()
    await dialog.getByRole('button',{name:'直接输入代码'}).click()
    await dialog.locator('[name=code]').fill('600900')
    await dialog.locator('[name=name]').fill('虚构验收证券')
    await dialog.getByRole('button',{name:'继续',exact:true}).click()
    try { await page.getByText(/最近未复权收盘价/).waitFor({timeout:18000}) }
    catch (error) {
      const detail=await dialog.locator('#quote-preview').textContent()
      throw Error('Market preview missing in '+name+', requests='+publicRequests+', preview='+detail,{cause:error})
    }
    await dialog.locator('[name=quantity]').fill('100')
    await dialog.locator('[name=costMode]').selectOption('total')
    await dialog.locator('[name=cost]').fill('80')
    await dialog.locator('[name=track]').check()
    await dialog.locator('[name=cash]').fill('0')
    await dialog.locator('[type=submit]').click()
    await dialog.waitFor({state:'hidden'})
    await visible(page,'虚构验收证券')
    await page.locator('.holding-card').getByText(/持仓盈亏.*40/).waitFor()
    await page.locator('nav a[href="#home"]').click()
    await visible(page,'¥12,465')

    quoted=1.5
    if(name==='webkit')await page.evaluate(value=>{window.jiliuTestQuote.price=value},quoted)
    await page.getByRole('button',{name:'刷新行情',exact:true}).click()
    await visible(page,'¥12,495')
    const stored=await page.evaluate(async()=>{
      const storage=await import('./store.mjs')
      const db=await storage.openStore()
      try {return await storage.readStore(db)}finally{db.close()}
    })
    assert.equal(stored.accounts.find(a=>a.name==='虚构验收投资账户').balance,15000)
    assert.equal(stored.snapshots.length,3)
    assert.equal(stored.snapshots.at(-1).changes[0].type,'market')
    assert.equal(stored.snapshots.at(-1).changes[0].gain,3000)
    const rejectedEndpoint='https://quantsource.cc/api/public/not-approved'
    const blocked=await page.evaluate(async endpoint=>{
      const violation=new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),3000)
        document.addEventListener('securitypolicyviolation',event=>{
          if(event.effectiveDirective!=='connect-src'||!event.blockedURI.startsWith('https://quantsource.cc'))return
          clearTimeout(timer);resolve(true)
        },{once:true})
      })
      try{await fetch(endpoint);return false}
      catch{return violation}
    },rejectedEndpoint)
    assert.ok(blocked,'The intentional test GET must be rejected by CSP.')
    if(name==='webkit'){
      for(const call of await page.evaluate(()=>window.jiliuTestQuote.calls)){
        assert.equal(call.credentials,'omit')
        assert.equal(call.referrerPolicy,'no-referrer')
        assert.deepEqual(call.headerNames,['Accept'])
        checkMarketRequest(call)
      }
    }
    assert.equal(publicRequests,2)

    await page.setViewportSize({width:320,height:844})
    await page.locator('nav a[href="#accounts"]').click()
    const amountLayout=await page.locator('.holding-value .cash-figure').first().evaluate(e=>({
      whiteSpace:getComputedStyle(e).whiteSpace,
      scrollWidth:e.scrollWidth,
      clientWidth:e.clientWidth
    }))
    assert.equal(amountLayout.whiteSpace,'normal')
    assert.ok(amountLayout.scrollWidth<=amountLayout.clientWidth+1,
      'Holding value must remain readable without horizontal clipping on a 320px screen.')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    await page.setViewportSize({width:390,height:844})
    await page.locator('.holding-card').first().getByRole('button',{name:'编辑',exact:true}).click()
    assert.equal(await dialog.locator('[name=costMode]').inputValue(),'unit')
    await dialog.locator('#cost-preview').getByText('总成本', {exact:true}).waitFor()
    await dialog.getByRole('button',{name:'关闭',exact:true}).click()

    await page.locator('nav a[href="#assistant"]').click()
    await page.getByRole('button',{name:'账单收件箱',exact:true}).click()
    await page.getByRole('button',{name:'导入账单',exact:true}).click()
    const captured=new Date().toISOString()
    const log=`JILIU1|ccb|${captured}|账户支出人民币69.90元\nJILIU1|alipay|${captured}|亲情卡消费69.90元`
    await dialog.locator('[name=files]').setInputFiles([
      {name:'capture.txt',mimeType:'text/plain',buffer:Buffer.from(log)},
      {name:'statement.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:sheetFixture()}
    ])
    await dialog.getByRole('button',{name:'预览账单',exact:true}).click()
    await dialog.getByText(/可新增 3 笔，重复 0 笔，疑似同笔 1 笔/).waitFor()
    await dialog.getByRole('button',{name:'放入收件箱',exact:true}).click()
    await dialog.waitFor({state:'hidden'})
    await page.locator('main').getByText(/3 笔待核对/).waitFor()
    await page.getByRole('button',{name:'批量确认无疑似重复的账单',exact:true}).click()
    await dialog.getByRole('button',{name:'确认账单',exact:true}).click()
    await page.locator('main').getByText(/2 笔待核对/).waitFor()
    await page.locator('nav a[href="#home"]').click()
    await visible(page,'¥12,495')
    await page.locator('nav a[href="#accounts"]').click()
    await page.getByRole('button',{name:'分红日历',exact:true}).click()
    await dialog.getByRole('heading',{name:'分红与生活覆盖'}).waitFor()
    await dialog.getByRole('button',{name:'关闭',exact:true}).click()

    // Turning the file server off proves a real offline launch rather than reload
    // from HTTP cache. A new page exercises the same manifest entry point.
    await disableServer(server)
    await page.close()
    const offline = await context.newPage()
    // Also expose the offline signal to the app, so the browser exercises
    // the cached-price path and does not contact a real market service.
    await offline.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false}))
    offline.on('pageerror', error => errors.push(error.message))
    await offline.goto(`${url}index.html#home`)
    await visible(offline, '¥12,495')
    await offline.locator('main [data-action=balances]').click()
    const update = offline.locator('dialog[open]')
    await update.locator('[name=balance_0]').fill('12346')
    await update.locator('[type=submit]').click()
    await update.waitFor({ state: 'hidden' })
    await offline.reload()
    await visible(offline, '¥12,496')

    // Check the actual raw logs against the offline shell, including missing time.
    const rawLogs=[
      {name:'积流建行账单.txt',mimeType:'text/plain',buffer:Buffer.from('储蓄账户11月17日16时28分支出人民币7.05元。\n')},
      {name:'积流微信账单.txt',mimeType:'text/plain',buffer:Buffer.from('支付成功 7.05元\n')}
    ]
    const quick=async()=>{
      const picker=offline.waitForEvent('filechooser')
      await offline.locator('[data-action=bill-quick]').click()
      await (await picker).setFiles(rawLogs)
    }
    await quick()
    await update.locator('[name=stamp0]').fill('2026-11-17T16:28')
    await update.locator('[type=submit]').click()
    await update.getByText(/可新增 2 笔/).waitFor()
    await update.getByText(/16:28.*建设银行/).first().waitFor()
    await update.locator('[type=submit]').click()
    await update.waitFor({state:'hidden'})
    await quick()
    await update.getByText(/可新增 0 笔，重复 2 笔/).waitFor()
    await update.locator('[type=submit]').click()
    await update.waitFor({state:'hidden'})
    await offline.locator('nav a[href="#accounts"]').click()
    await offline.locator('[data-action=read-assets]').click()
    if(process.env.JILIU_OCR_CJK_TEST==='1'){
      const png=await offline.evaluate(()=>{
        const canvas=document.createElement('canvas')
        canvas.width=1080;canvas.height=400
        const ctx=canvas.getContext('2d')
        ctx.fillStyle='white';ctx.fillRect(0,0,1080,400)
        ctx.fillStyle='#222';ctx.font='44px "Noto Sans CJK SC"'
        ctx.fillText('建设银行',50,100)
        ctx.fillText('账户余额  1,234.56 元',50,205)
        return canvas.toDataURL().split(',')[1]
      })
      await update.locator('[name=screens]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
    }else{
      await update.locator('summary').click()
      await update.locator('[name=pasted]').fill('建设银行\n账户余额 1,234.56 元')
    }
    await update.locator('[type=submit]').click()
    await update.locator('[name=account0]').waitFor({timeout:30000})
    assert.equal(await update.locator('[name=amount0]').inputValue(),'1234.56')
    await update.locator('[name=account0]').selectOption({label:'虚构发布测试账户'})
    await update.locator('[name=use0]').check()
    await update.locator('[type=submit]').click()
    await update.getByText(/更新.*1,234.56/).waitFor()
    await update.locator('[type=checkbox]').check()
    await update.locator('[type=submit]').click()
    await update.waitFor({state:'hidden'})
    await offline.locator('[data-action=undo-assets]').click()
    await update.locator('[type=submit]').click()
    await update.waitFor({state:'hidden'})
    await offline.locator('nav a[href="#home"]').click()
    await offline.reload()
    await visible(offline,'¥12,496')

    assert.deepEqual(errors, [])
    const fallbackEndpoint='https://api.ashareapi.com/v1/quote?code=sh600900'
    const unexpected=requests.filter(item=>{
      const requested=new URL(item.url)
      const staticFile=requested.origin===origin
      const approvedQuote=requested.origin==='https://quantsource.cc'&&requested.pathname===historyPath||
        item.url===fallbackEndpoint
      return item.method!=='GET'||!staticFile&&item.url!==rejectedEndpoint&&
        (!approvedQuote||item.body!==null||item.cookie!==undefined||item.referer!==undefined)
    })
    assert.deepEqual(unexpected,[], 'Only same-origin static assets and approved market GETs were allowed.')
    await context.close()
    console.log(`PASS ${name} under ${scope}: verified PWA scope, narrow layout, public quote GET privacy, automatic valuation, offline persisted edits.`)
  } finally {
    if (server.listening) await disableServer(server)
    await browser.close()
  }
}
