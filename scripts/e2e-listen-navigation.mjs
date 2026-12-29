import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { zipSync, strToU8 } from 'fflate'
const mobile = process.env.E2E_MOBILE === '1'
const base = process.env.E2E_BASE ?? 'http://127.0.0.1:5187'
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined })
const page = await browser.newPage(mobile ? { viewport:{width:390,height:844},hasTouch:true,isMobile:true } : { viewport:{width:1280,height:860} })
const errors=[]
page.on('pageerror',e=>errors.push(e.message))
const files = {
  mimetype: strToU8('application/epub+zip'),
  'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
  'book.opf': strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">independent-listening</dc:identifier><dc:title>独立听书回归</dc:title><dc:language>zh</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>'),
  'nav.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>'+[0,1,2].map(i=>'<li><a href="c'+i+'.xhtml">第'+(i+1)+'章</a></li>').join('')+'</ol></nav></body></html>'),
}
for(const i of [0,1,2]) files['c'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml" lang="zh"><head><title>第'+(i+1)+'章</title></head><body><p>第'+(i+1)+'章的正文正在朗读。</p>'+ (i===2?'<p>后续的正文保持播放，测试页面可以随时关闭和重新打开。</p>'.repeat(30):'')+'</body></html>')
try {
  await page.goto(base+'/#/library')
  await page.setInputFiles('input[type=file][multiple]', {name:'独立听书回归.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(files))})
  await page.locator('.book-card').first().click()
  await page.waitForFunction(()=>document.querySelector('foliate-view')?.renderer?.getContents?.().some(c=>c.doc?.body?.textContent.length>5))
  await page.evaluate(async()=>{
    window.__readerPath=location.hash
    window.__oldView=document.querySelector('foliate-view')
    window.__oldVm=document.querySelector('.reader').__vueParentComponent
    window.__bookId=location.hash.split('/').at(-1)
    const {mockIPC,mockWindows}=await import('/node_modules/@tauri-apps/api/mocks.js')
    const rate=8000, pcm=new Int16Array(rate*2).map((_,i)=>Math.round(Math.sin(i/3)*8000))
    const h=new DataView(new ArrayBuffer(44))
    const tag=(at,s)=>[...s].forEach((c,i)=>h.setUint8(at+i,c.charCodeAt(0)))
    tag(0,'RIFF'); h.setUint32(4,36+pcm.byteLength,true); tag(8,'WAVEfmt ')
    h.setUint32(16,16,true); h.setUint16(20,1,true); h.setUint16(22,1,true)
    h.setUint32(24,rate,true); h.setUint32(28,rate*2,true); h.setUint16(32,2,true); h.setUint16(34,16,true)
    tag(36,'data'); h.setUint32(40,pcm.byteLength,true)
    const wav=await new Blob([h,pcm]).arrayBuffer()
    window.__cloudCalls=0
    mockWindows('main'); mockIPC(async(cmd)=>{if(cmd==='cloud_tts_synthesize'){window.__cloudCalls++;return wav.slice(0)}return null})
  })
  await page.getByRole('button',{name:'听书',exact:false}).first().click()
  if(mobile) await page.getByRole('button',{name:/音色|声音/}).first().click().catch(()=>{})
  await page.getByRole('button',{name:'API',exact:true}).click()
  await page.locator('.tts-api-settings > summary').click()
  await page.locator('.cloud-tts input[type=password]').fill('test-only')
  if(mobile) await page.keyboard.press('Escape')
  await page.locator('.tts-play').first().click()
  await page.waitForFunction(()=>window.__oldVm.setupState.currentListenKey.startsWith('0:'))
  await page.evaluate(()=>window.__oldVm.setupState.setSleep('chapter'))
  await page.evaluate(()=>{location.hash='#/library'})
  await page.locator('.global-listen').waitFor()
  await page.waitForFunction(()=>!document.querySelector('foliate-view'))
  assert.equal(await page.evaluate(()=>window.__oldView.isConnected),false)
  assert.equal(await page.evaluate(()=>window.__oldVm.isUnmounted),true,'Vue reader is destroyed')
  await page.locator('.global-listen').getByRole('button',{name:'继续',exact:true}).waitFor({timeout:20000})
  const paused=await page.evaluate(()=>JSON.parse(localStorage.getItem('bookisland-tts-pos:'+window.__bookId)))
  assert.ok(paused.cfi); assert.equal(paused.chapter,'第2章')
  await page.locator('.global-listen').getByRole('button',{name:'继续',exact:true}).click()
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('bookisland-tts-pos:'+window.__bookId))?.chapter==='第3章',null,{timeout:20000})
  await page.locator('.global-listen .lc-main').click()
  await page.waitForFunction(()=>document.querySelector('foliate-view')?.renderer?.getContents?.().some(c=>c.index===2&&c.doc?.body?.textContent.includes('第3章')))
  assert.equal(await page.evaluate(()=>document.querySelector('foliate-view')===window.__oldView),false)
  await page.waitForFunction(()=>{
    const vm=document.querySelector('.reader').__vueParentComponent.setupState
    return vm.currentListenKey.startsWith('2:')&&vm.listenRange(vm.currentListenKey)?.startContainer.ownerDocument?.body?.textContent.includes('第3章')
  })
  // Reopening another book is browsing; the active session must remain owned by the original book.
  await page.evaluate(()=>{location.hash='#/library'})
  await page.setInputFiles('input[type=file][multiple]',{name:'另一册回归.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 新书\n\n'+'这是另外一本书，用于检查独立浏览不会停止听书。'.repeat(100))})
  await page.locator('.book-card').filter({hasText:'另一册回归'}).click()
  await page.waitForFunction(()=>document.querySelector('foliate-view')?.renderer?.getContents?.().some(c=>c.doc?.body?.textContent.includes('另外一本书')))
  assert.equal(await page.evaluate(()=>document.querySelector('.reader').__vueParentComponent.setupState.ttsState),'stopped')
  await page.evaluate(()=>{location.hash='#/library'})
  await page.locator('.global-listen').getByRole('button',{name:'停止',exact:true}).click()
  await page.locator('.global-listen').waitFor({state:'hidden'})
  const listeningSeconds=await page.evaluate(async()=>{const {listeningLog}=await import('/src/services/listeningLog.ts');return (await listeningLog.list()).reduce((sum,row)=>sum+row.seconds,0)})
  assert.ok(listeningSeconds>0,'actual playback must be credited after the reader was destroyed and reopened')
  assert.deepEqual(errors,[])
  console.log('independent-listening '+(mobile?'mobile':'desktop')+': reader destroyed; chapter timer and cross-chapter playback continued; fresh reader restored precise sentence; browsing another book preserved session; stopped cleanly')
} catch(error) {
  console.error(await page.evaluate(()=>({hash:location.hash,body:document.body.innerText.slice(-1200),state:window.__listening})))
  console.error(errors); throw error
} finally {await browser.close()}
