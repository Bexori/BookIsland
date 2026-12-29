import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {createHash} from 'node:crypto'
import {chromium} from 'playwright'
import {unzipSync,zipSync,strFromU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const port=4231,base='http://127.0.0.1:'+port,temp=await mkdtemp(join(tmpdir(),'bookisland-wifi-e2e-'))
const native=spawn(resolve('src-tauri/target/wifi-native-tests/debug/wifi-fixture'+(process.platform==='win32'?'.exe':'')),[join(temp,'receiver')],{stdio:['pipe','pipe','inherit'],windowsHide:true})
const pending=new Map();let seq=0;let firstResolve;const ready=new Promise(r=>firstResolve=r)
createInterface({input:native.stdout}).on('line',line=>{const data=JSON.parse(line);if(data.request===0)firstResolve(data.result);else {pending.get(data.request)?.(data.result);pending.delete(data.request)}})
const command=(cmd,args={})=>new Promise(resolve=>{const request=++seq;pending.set(request,resolve);native.stdin.write(JSON.stringify({cmd,request,...args})+'\n')})
const config=await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Native startup timeout')),15000))])
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const vite=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:'mobile'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser,worker,working=false,workerError
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 const app=await browser.newPage({viewport:{width:390,height:844}}),pc=await browser.newPage({viewport:{width:1100,height:850}}),errors=[]
 app.on('pageerror',e=>errors.push(e.message));pc.on('pageerror',e=>errors.push(e.message))
 await app.goto(base+'/#/library',{waitUntil:'networkidle'})
 await pc.goto('http://127.0.0.1:'+config.port)
 await pc.getByLabel('临时配对码').fill(config.code==='000000'?'111111':'000000');await pc.getByRole('button',{name:'连接',exact:true}).click();await pc.getByText('配对码不正确',{exact:true}).waitFor()
 await pc.getByLabel('临时配对码').fill(config.code);await pc.getByRole('button',{name:'连接',exact:true}).click();await pc.locator('#transfer').waitFor()
 worker=setInterval(async()=>{if(working)return;working=true;try{for(const claim of await command('claim')){
  const bytes=await readFile(claim.path);assert.equal(createHash('sha256').update(bytes).digest('hex'),claim.sha256)
  const result=await app.evaluate(async({bytes,name})=>{const {importFile}=await import('/src/services/importer.ts');const {useLibrary}=await import('/src/stores/library.ts');const result=await importFile(new File([Uint8Array.from(bytes)],name));await useLibrary().refresh();return result},{bytes:Array.from(bytes),name:claim.name})
  await command('finish',{id:claim.id,status:result.ok?(result.duplicate?'duplicate':'done'):'failed',message:result.error??''})
 }}catch(error){workerError=error}finally{working=false}},100)
 const content=Buffer.from('第一章 海边的灯塔\n'+('这是验证局域网传书、文本解析和重复文件处理的小说正文。'.repeat(80)))
 await pc.locator('#files').setInputFiles([{name:'book-one.txt',mimeType:'text/plain',buffer:content},{name:'renamed-copy.txt',mimeType:'text/plain',buffer:content},{name:'book-two.txt',mimeType:'text/plain',buffer:Buffer.from('另一本文本。'.repeat(200))}])
 await pc.waitForFunction(()=>document.querySelectorAll('#jobs .status').length===3&&Array.from(document.querySelectorAll('#jobs .status')).every(s=>/已加入书架|重复书籍/.test(s.textContent)),{},{timeout:60000})
 if(workerError)throw workerError
 assert.equal(await app.locator('.book-card').count(),2)
 assert.equal(await pc.getByText('已加入书架',{exact:true}).count(),2);assert.equal(await pc.getByText('重复书籍，已跳过',{exact:true}).count(),1)
 await pc.locator('#files').setInputFiles({name:'bad.exe',mimeType:'application/octet-stream',buffer:Buffer.from('not a book')})
 await pc.getByText('不支持的书籍格式或文件名',{exact:true}).waitFor()
 mkdirSync('src-tauri/target/ui-review',{recursive:true});await pc.screenshot({path:'src-tauri/target/ui-review/wifi-upload-desktop.png'})
 clearInterval(worker);while(working)await new Promise(r=>setTimeout(r,20))
 await app.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts'),{listeningLog}=await import('/src/services/listeningLog.ts');const books=await(await getStorage()).listBooks();await listeningLog.recordReading(books[0],125);await listeningLog.recordReading(books[1],65)})
 await app.goto(base+'/#/stats',{waitUntil:'networkidle'});await app.getByRole('button',{name:'听书',exact:true}).click();await app.locator('[data-listening-stats]').waitFor();await app.getByText('book-one',{exact:true}).waitFor();await app.screenshot({path:'src-tauri/target/ui-review/listening-stats-mobile.png'})
 const archive=await app.evaluate(async()=>{const {exportBackup}=await import('/src/services/backup.ts');return Array.from(new Uint8Array(await(await exportBackup()).arrayBuffer()))})
 const entries=unzipSync(Uint8Array.from(archive));assert.ok(entries['listening-log.json']);entries['listening-log.json'][0]^=1;const damaged=Array.from(zipSync(entries))
 const privateArchive=await app.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts'),{exportBackup}=await import('/src/services/backup.ts');const storage=await getStorage(),books=await storage.listBooks();await storage.updateBook(books[0].id,{noSync:true});return Array.from(new Uint8Array(await(await exportBackup(undefined,{excludePrivate:true})).arrayBuffer()))})
 const privateRows=JSON.parse(strFromU8(unzipSync(Uint8Array.from(privateArchive))['listening-log.json'])).rows;assert.equal(privateRows.reduce((s,r)=>s+r.seconds,0),65)
 const context=await browser.newContext({viewport:{width:390,height:844}}),dest=await context.newPage();await dest.goto(base+'/#/library',{waitUntil:'networkidle'})
 assert.equal(await dest.evaluate(async bytes=>{const {prepareBackup}=await import('/src/services/backup.ts'),{getStorage}=await import('/src/storage/index.ts');let rejected=false;try{await prepareBackup(new File([Uint8Array.from(bytes)],'broken.zip'))}catch{rejected=true}return rejected&&(await(await getStorage()).listBooks()).length===0},damaged),true)
 const restored=await dest.evaluate(async bytes=>{const {prepareBackup}=await import('/src/services/backup.ts'),{listeningLog}=await import('/src/services/listeningLog.ts'),{getStorage}=await import('/src/storage/index.ts');const restore=async()=>{const result=await(await prepareBackup(new File([Uint8Array.from(bytes)],'backup.zip'))).restore({applySettings:false});if(result.warnings.length)throw Error(result.warnings.join(';'))};await restore();await restore();const daily=await listeningLog.loadDaily(),books=await(await getStorage()).listBooks();return {seconds:Object.values(daily).reduce((s,d)=>s+d.seconds,0),linked:Object.values(daily).flatMap(d=>d.books).every(b=>books.some(book=>book.id===b.bookId)),count:books.length} },archive)
 assert.deepEqual(restored,{seconds:190,linked:true,count:2})
 const receiver=await browser.newPage({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36'})
 receiver.on('pageerror',e=>errors.push(e.message))
 await receiver.goto(base+'/#/stats',{waitUntil:'networkidle'})
 await receiver.evaluate(async()=>{
  const {getStorage}=await import('/src/storage/index.ts');await getStorage()
  const {mockIPC,mockWindows}=await import('/node_modules/@tauri-apps/api/mocks.js')
  window.receiverCalls=[];window.receiverWakes=[]
  mockIPC((cmd,args)=>{window.receiverCalls.push(cmd);if(cmd==='wifi_transfer_start')return {sessionId:'ui-session',addresses:['http://192.168.1.8:8090'],code:'123456',maxFileBytes:512*1024*1024,expiresMinutes:30};if(cmd==='wifi_transfer_poll'||cmd==='wifi_transfer_claim')return [];return null})
  mockWindows('main')
  window.BookIslandInsets={wifiInfo:()=>JSON.stringify({addresses:['192.168.1.8'],freeBytes:1024*1024*1024}),setKeepScreenOn:on=>window.receiverWakes.push(on)}
  location.hash='#/library'
 })
 await receiver.locator('.add-fab').click();await receiver.getByRole('button',{name:/Wi-Fi 传书/}).click()
 await receiver.getByRole('button',{name:'开启接收',exact:true}).click();await receiver.getByText('123456',{exact:true}).waitFor()
 await receiver.waitForTimeout(300)
 assert.equal(await receiver.locator('[data-wifi-transfer]').evaluate(el=>getComputedStyle(el).paddingLeft),'20px')
 await receiver.screenshot({path:'src-tauri/target/ui-review/wifi-receiver-mobile.png'})
 await receiver.getByRole('button',{name:'关闭传书',exact:true}).click();await receiver.getByRole('button',{name:'确认',exact:true}).click();await receiver.locator('[data-wifi-transfer]').waitFor({state:'detached'})
 assert.deepEqual(await receiver.evaluate(()=>window.receiverWakes),[true,false]);assert.ok((await receiver.evaluate(()=>window.receiverCalls)).includes('wifi_transfer_cleanup'))
 assert.deepEqual(errors,[])
 await command('stop');await command('cleanup');await assert.rejects(fetch('http://127.0.0.1:'+config.port,{signal:AbortSignal.timeout(1000)}))
 console.log('Passed: real native receiver + browser pairing/upload/results, actual book import and content dedup, unsupported file rejection, listening stats UI, listening-only backup and repeated restore with book ID remapping, shutdown cleanup.')
}finally{
 clearInterval(worker);while(working)await new Promise(r=>setTimeout(r,20));await browser?.close();native.stdin.end();
 try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(vite.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-vite.pid,'SIGTERM')}catch{}
 await new Promise(r=>native.exitCode!==null?r():native.once('exit',r));await rm(temp,{recursive:true,force:true})
}
