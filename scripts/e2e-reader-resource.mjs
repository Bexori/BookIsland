import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const port=4224,base='http://127.0.0.1:'+port,mobile=process.argv.includes('--mobile'),actual=process.env.BOOKISLAND_READER_FIXTURE
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
const epub=zipSync({
 mimetype:strToU8('application/epub+zip'),
 'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
 'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">resource-test</dc:identifier><dc:title>Stylesheet resource regression</dc:title><dc:language>zh</dc:language></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="style" href="style.css" media-type="text/css"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
 'a.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>A</title><link rel="stylesheet" href="style.css"/></head><body><p id="sample">RESOURCE-TEST 第一章测试正文。</p></body></html>'),
 'b.xhtml':strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>B</title><link rel="stylesheet" href="style.css"/></head><body><p>RESOURCE-TEST 第二章测试正文。</p></body></html>'),
 'style.css':strToU8('@import "style.css"; p { font-size:32px; width:50vw; page-break-after:always; }'),
})
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 async function run(file){
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1200,height:900}}),page=await context.newPage(),errors=[]
  page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|Permissions policy violation/.test(m.text()))errors.push(m.text())})
  try{
   await page.goto(base+'/#/library',{waitUntil:'networkidle'})
   await page.locator('input[type=file][multiple]').setInputFiles(file)
   const card=page.locator('.book-card').first();await card.waitFor();await card.click()
   try{await page.waitForFunction(()=>document.querySelector('foliate-view')?.renderer?.getContents?.().some(c=>c.doc?.body?.textContent?.trim()),{},{timeout:20000})}
   catch(e){throw Error('Reader did not display content: '+errors.join('\n'),{cause:e})}
   assert.deepEqual(errors,[])
   assert.equal(await page.evaluate(()=>document.querySelector('foliate-view').renderer.getContents().some(c=>c.doc.body.textContent.trim().length>0)),true)
   // Navigate to a second section and back using the same rendering path.
   await page.evaluate(async()=>{const v=document.querySelector('foliate-view');if(v.book.sections.length>1){await v.renderer.goTo({index:1,anchor:0});await v.renderer.goTo({index:0,anchor:0})}})
   assert.deepEqual(errors,[])
   console.log((mobile?'Mobile':'Desktop')+' reader resource passed: '+(typeof file==='string'?'local EPUB (read-only)':'synthetic circular CSS EPUB'))
  }finally{await context.close()}
 }
 // A genuine section error must stay actionable and the same renderer must remain retryable.
 const check=await browser.newPage({viewport:{width:1000,height:800}})
 await check.goto(base+'/#/library',{waitUntil:'networkidle'})
 const failed=await check.evaluate(async bytes=>{
  const {makeFoliateBook}=await import('/src/services/foliateBook.ts')
  const book=await makeFoliateBook(new File([Uint8Array.from(bytes)],'retry.epub'))
  const view=document.createElement('foliate-view');view.style.cssText='display:block;width:900px;height:600px';document.body.append(view);await view.open(book)
  const original=book.sections[0].load;book.sections[0].load=async()=>{throw Error('synthetic section failure')}
  let message='';try{await view.renderer.goTo({index:0,anchor:0})}catch(e){message=e.message}
  book.sections[0].load=original;await view.renderer.goTo({index:0,anchor:0})
  const recovered=view.renderer.getContents().some(c=>c.doc?.body?.textContent?.includes('RESOURCE-TEST'));view.close();view.remove();return {message,recovered}
 },Array.from(epub))
 assert.deepEqual(failed,{message:'synthetic section failure',recovered:true});await check.close()
 console.log('Section failure preserves original error and permits retry.')
 await run({name:'stylesheet-regression.epub',mimeType:'application/epub+zip',buffer:Buffer.from(epub)})
 if(actual)await run(actual)
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
