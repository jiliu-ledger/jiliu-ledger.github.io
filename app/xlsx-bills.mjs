const MAX_FILE=8*1024*1024
const MAX_ENTRY=12*1024*1024
const utf8=new TextDecoder('utf-8',{fatal:true})
const u16=(v,p)=>v.getUint16(p,true)
const u32=(v,p)=>v.getUint32(p,true)
function openZip(buffer){
  if(buffer.byteLength>MAX_FILE||buffer.byteLength<22)throw Error('请选择不超过 8 MB 的 Excel 文件。')
  const v=new DataView(buffer), entries=new Map()
  let pos=-1
  for(let i=v.byteLength-22;i>=Math.max(0,v.byteLength-65557);i--){
    if(u32(v,i)===0x06054b50&&i+22+u16(v,i+20)===v.byteLength){pos=i;break}
  }
  if(pos<0||u16(v,pos+4)||u16(v,pos+6))throw Error('Excel 文件不完整或需要密码。')
  const n=u16(v,pos+10), end=pos
  let cursor=u32(v,pos+16)
  if(n>200||cursor+u32(v,pos+12)>end)throw Error('Excel 文件结构超出处理范围。')
  for(let i=0;i<n;i++){
    if(cursor+46>end||u32(v,cursor)!==0x02014b50)throw Error('Excel 目录损坏。')
    const nl=u16(v,cursor+28),xl=u16(v,cursor+30),cl=u16(v,cursor+32)
    if(cursor+46+nl+xl+cl>end)throw Error('Excel 目录长度无效。')
    const name=utf8.decode(new Uint8Array(buffer,cursor+46,nl))
    if(entries.has(name))throw Error('Excel 中有重复工作表条目。')
    entries.set(name,{packed:u32(v,cursor+20),size:u32(v,cursor+24),offset:u32(v,cursor+42),flags:u16(v,cursor+8),method:u16(v,cursor+10)})
    cursor+=46+nl+xl+cl
  }
  return {v,entries}
}
async function readPart({v,entries},name){
  const e=entries.get(name)
  if(!e)return null
  if(e.flags&1||e.size>MAX_ENTRY||e.packed>MAX_FILE||e.offset+30>v.byteLength||u32(v,e.offset)!==0x04034b50)throw Error('Excel 条目加密、过大或损坏。')
  const offset=e.offset+30+u16(v,e.offset+26)+u16(v,e.offset+28)
  if(offset+e.packed>v.byteLength)throw Error('Excel 压缩数据不完整。')
  const bytes=new Uint8Array(v.buffer,offset,e.packed)
  if(e.method===0){if(e.size!==bytes.length)throw Error('Excel 条目长度不符。');return utf8.decode(bytes)}
  if(e.method!==8)throw Error('Excel 压缩方式暂不支持，请另存 CSV。')
  let reader
  try{reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()}
  catch{throw Error('当前 iOS 或浏览器无法解压此 Excel，请导出 CSV。')}
  const output=[]
  let size=0
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      size+=value.length
      if(size>e.size||size>MAX_ENTRY)throw Error('Excel 解压长度超过允许范围。')
      output.push(value)
    }
  }finally{await reader.cancel().catch(()=>{})}
  if(size!==e.size)throw Error('Excel 解压长度不符。')
  return utf8.decode(await new Blob(output).arrayBuffer())
}
const els=(node,name)=>Array.from(node.getElementsByTagNameNS('*',name))
function xml(text){
  if(!text)return null
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Excel XML 使用了不支持的声明。')
  const doc=new DOMParser().parseFromString(text,'application/xml')
  if(els(doc,'parsererror').length)throw Error('Excel 工作表 XML 损坏。')
  return doc
}
const compact=(node)=>els(node,'t').map(t=>t.textContent).join('')
function column(cell){
  const head=/^[A-Z]{1,3}/.exec(cell??'')?.[0]
  return head?[...head].reduce((n,x)=>n*26+x.charCodeAt(0)-64,0)-1:0
}
export async function excelSheets(buffer){
  const zip=openZip(buffer)
  const shared=xml(await readPart(zip,'xl/sharedStrings.xml'))
  const strings=shared?els(shared,'si').map(compact):[]
  const names=Array.from(zip.entries.keys()).filter(name=>/^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort()
  if(!names.length||names.length>10||strings.length>100000)throw Error('请选择包含至多十张工作表的常规 XLSX。')
  let totalRows=0
  const sheets=[]
  const excel1904=Boolean(/date1904\s*=\s*["'](?:1|true)["']/.test(await readPart(zip,'xl/workbook.xml')))
  if(excel1904)throw Error('此工作簿使用 1904 日期制，请另存 CSV 后导入。')
  for(const name of names){
    const rows=els(xml(await readPart(zip,name)),'row')
    totalRows+=rows.length
    if(totalRows>10050)throw Error('Excel 超过单次导入行数。')
    sheets.push(rows.map(row=>{
      const cells=[]
      for(const node of els(row,'c')){
        const i=column(node.getAttribute('r'))
        if(i>=100)continue
        const type=node.getAttribute('t'), raw=els(node,'v')[0]?.textContent??''
        const value=type==='inlineStr'?compact(node):type==='s'?strings[Number(raw)]??'':
          type==='e'?'':(!type||type==='n')&&raw&&Number.isFinite(Number(raw))?Number(raw):raw
        cells[i]=value
      }
      return Array.from(cells,value=>value??'')
    }))
  }
  return sheets
}
