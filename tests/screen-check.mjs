import {chromium} from '../.github/playwright/node_modules/playwright-core/index.mjs'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const server=createServer(async(req,res)=>{
 try{
 const name=req.url.slice(1)
 if(!/^[a-z0-9_.-]+$/.test(name))throw Error()
 const bytes=await readFile('app/'+name)
 res.setHeader('Content-Type',name.endsWith('js')?'text/javascript':name.endsWith('html')?'text/html':'application/octet-stream')
 res.end(bytes)
 }catch{res.writeHead(404).end()}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const browser=await chromium.launch({executablePath:process.env.JILIU_CHROMIUM_EXECUTABLE})
try{
const page=await browser.newPage({viewport:{width:390,height:844}})
await page.goto('http://127.0.0.1:'+server.address().port+'/index.html')
const rows=await page.evaluate(async()=>{
 const {readScreens,candidates}=await import('./recognition.mjs')
 const files=[]
 for(const dark of [false,true])for(const lines of [
 ['中国建设银行','账户总览','储蓄卡    信用卡','建设银行 (1234)','可用余额 (元)    详情','12,345.67','转账    明细'],
 ['支付宝基金','我的持有','名称    金额/昨日收益    持有收益/率','示例债券    562.18    +2.32','基金市场'],
 ['南方基金','持仓基金','示例指数基金','单位净值  1.1234','资产市值    日收益    持仓收益/率','825.35    +2.15    +3.45'],
 ['证券账户','我的持仓','模拟证券 600123','持股数量  120','成本价  8.21','现价  9.53','持仓市值  1143.60']
 ]){
 const c=document.createElement('canvas');c.width=1170;c.height=2532
 const g=c.getContext('2d');g.fillStyle=dark?'#161719':'#fafafa';g.fillRect(0,0,c.width,c.height)
 g.fillStyle=dark?'white':'#242424';g.font='44px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
 g.fillText('09:41',60,90)
 lines.forEach((l,i)=>g.fillText(l,54,260+i*138))
 g.fillText('首页       理财       我的',100,2370)
 files.push(new File([await new Promise(r=>c.toBlob(r))],'fixture.png',{type:'image/png'}))
 }
 return (await readScreens(files)).map(d=>[d.text,candidates(d.text,{accounts:[],holdings:[]})])
})
console.log(JSON.stringify(rows.slice(0,4)))
rows.forEach(([,a],i)=>{
 const r=a[0]
 assert.equal(a.length,1)
 if(i%4===3)assert.deepEqual([r.code,r.quantity,r.unit,r.price,r.value],['600123','120','8.21','9.53','1143.60'])
 else assert.equal(r.amount,['12345.67','562.18','825.35'][i%4])
})
console.log('PASS 8 full screenshots')
}finally{await browser.close();server.close()}
