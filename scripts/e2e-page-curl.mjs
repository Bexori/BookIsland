import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4228,base='http://127.0.0.1:'+port
const files={mimetype:strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">restore-paint</dc:identifier><dc:title>恢复显示回归</dc:title><dc:language>zh</dc:language></metadata><manifest>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')}
for(const i of [0,1,2])files['c'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Section '+i+'</title></head><body>'+Array.from({length:50},(_,n)=>'<p id="p'+n+'">SECTION-'+i+' PARAGRAPH-'+n+' '+('用于验证打开图书时的初始排版与阅读位置恢复。'.repeat(15))+'</p>').join('')+'</body></html>')

const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort']),server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--enable-unsafe-swiftshader']});const context=await browser.newContext({viewport:mobile?{width:375,height:812}:{width:1000,height:820},isMobile:mobile,hasTouch:true,deviceScaleFactor:1.5}),page=await context.newPage(),errors=[]
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'&&!/Failed to load resource|Permissions policy/.test(m.text()))errors.push(m.text())})
 await page.goto(base+'/#/library',{waitUntil:'networkidle'})
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts'),s=useSettings();s.setReaderPreference('pageTurn','curl');s.setReaderPreference('flow','paginated');s.setReaderPreference('maxColumnCount',1)})
 await page.locator('input[type=file][multiple]').setInputFiles({name:'page-curl.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(files))});await page.locator('.book-card').first().click();await page.locator('[data-reader-content][aria-busy="false"][aria-hidden="false"]').waitFor();
 const read=()=>page.evaluate(()=>{const r=document.querySelector('foliate-view').renderer;return{enabled:r.pageCurlEnabled,page:r.page,pages:r.pages,index:r.getContents()[0]?.index,state:r.pageCurlState}})
 if(!mobile){
  assert.equal((await read()).enabled,false)
  const before=await read();await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.next()});assert.equal((await read()).page,before.page+1)
  await page.evaluate(()=>{document.querySelector('.reader').__vueParentComponent.setupState.settingsOpen=true});await page.locator('.tp-flows').waitFor()
  assert.equal(await page.locator('.tp-flows').getByRole('button',{name:'仿真翻页',exact:true}).count(),0)
  assert.equal(await page.locator('.tp-flows').getByRole('button',{name:'翻页',exact:true}).getAttribute('aria-pressed'),'true')
  await page.locator('.tp-flows').getByRole('button',{name:'连续滚动',exact:true}).click();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.scrolled)
  await page.locator('.tp-flows').getByRole('button',{name:'翻页',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('foliate-view').renderer.scrolled)
  const preference=await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');return useSettings().readerPrefs.pageTurn});assert.equal(preference,'curl','desktop browsing must not erase the mobile preference')
  assert.deepEqual(errors,[]);console.log('Desktop curl removed: saved curl preference uses ordinary pagination; no curl control; mode switches work; mobile preference retained.');process.exitCode=0
 }else{
 console.log('Initial curl',await read());assert.equal((await read()).enabled,true);await page.waitForTimeout(250)
 await page.evaluate(async()=>{const {capturePage}=await import('/src/services/pageCurl/snapshot.ts');const r=document.querySelector('foliate-view').renderer;window.expectedNext=capturePage(r.getContents()[0].doc,r,r.size)})
 const first=await read();await page.evaluate(()=>{const r=document.querySelector('foliate-view').renderer;window.curlReports=[];r.addEventListener('page-curl-end',e=>window.curlReports.push(e.detail));window.curlTask=r.next()})
 try{await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='settling',null,{timeout:6000})}catch(e){console.log('Failed curl state',await read(),'errors:',errors);throw e}await page.waitForTimeout(100)
 await fs.mkdir('src-tauri/target/ui-review',{recursive:true});await page.screenshot({path:'src-tauri/target/ui-review/page-curl-'+(mobile?'mobile':'desktop')+'.png'})
 await page.evaluate(()=>window.curlTask);const next=await read();console.log('Click result',next);assert.equal(next.page,first.page+1);assert.equal(next.state.completed,true);const mismatch=await page.evaluate(async()=>{const {capturePage}=await import('/src/services/pageCurl/snapshot.ts'),r=document.querySelector('foliate-view').renderer,a=window.expectedNext.getContext('2d').getImageData(0,0,window.expectedNext.width,window.expectedNext.height).data,c=capturePage(r.getContents()[0].doc,r),b=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let different=0;for(let i=0;i<a.length;i++)if(Math.abs(a[i]-b[i])>20)different++;return different/a.length});assert.ok(mismatch<.05,'pre-rendered neighbour mismatch '+mismatch);assert.ok(next.state.duration>=250&&next.state.duration<450);assert.equal(await page.evaluate(()=>document.querySelector('foliate-view').renderer.pageCurlCanvas.getContext('webgl').getError()),0)
 await page.evaluate(async()=>{const r=document.querySelector('foliate-view').renderer;await r.prev()});assert.equal((await read()).page,first.page)
 // Chapter boundaries use a hidden preview rather than moving the live document during preparation.
 await page.evaluate(async()=>{const r=document.querySelector('foliate-view').renderer;await r.goTo({index:0,anchor:1})});await page.waitForTimeout(250)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.next()});assert.equal((await read()).index,1)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.prev()});assert.equal((await read()).index,0)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.goTo({index:0,anchor:0})});await page.waitForTimeout(200);const boundary=await read();await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.prev()});assert.equal((await read()).page,boundary.page);assert.equal((await read()).state.completed,false)
 // Real touch input exercises the capture listeners inside the book iframe.
 const cdp=await context.newCDPSession(page)
 const box=await page.evaluate(()=>{const b=document.querySelector('foliate-view').renderer.getBoundingClientRect();return{x:b.x,y:b.y,w:b.width,h:b.height}})
 async function touch(type,x,y){await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y,radiusX:1,radiusY:1}]})}
 async function drag(distance,hold=150){const x=box.x+box.w*.9,y=box.y+box.h*.55;await touch('touchStart',x,y);for(let i=1;i<=8;i++){await touch('touchMove',x-distance*i/8,y);await page.waitForTimeout(24)}await page.waitForTimeout(hold)}
 await page.waitForTimeout(200);const beforeDrag=await read()
 await drag(box.w*.22);assert.equal((await read()).state.phase,'drag');assert.equal((await read()).page,beforeDrag.page);assert.ok((await read()).state.progress>.15)
 await touch('touchEnd');await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle');assert.equal((await read()).page,beforeDrag.page)
 await page.waitForTimeout(180);await drag(box.w*.49,20);assert.equal((await read()).state.phase,'drag');assert.equal((await read()).page,beforeDrag.page)
 await page.screenshot({path:'src-tauri/target/ui-review/page-curl-drag-'+(mobile?'mobile':'desktop')+'.png'})
 // The folded back is paper-only; black next-page text must not show through it.
 const back=await page.evaluate(()=>{const c=document.querySelector('foliate-view').renderer.pageCurlCanvas,g=c.getContext('webgl'),p=new Uint8Array(4);let dark=0,total=0;for(let y=.32;y<.62;y+=.02)for(let x=.10;x<.16;x+=.01){g.readPixels(Math.floor(c.width*x),Math.floor(c.height*(1-y)),1,1,g.RGBA,g.UNSIGNED_BYTE,p);if(p[0]+p[1]+p[2]<280)dark++;total++}return {dark,total}});assert.equal(back.dark,0)
 await touch('touchEnd');await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle');assert.equal((await read()).page,beforeDrag.page+1)
 await page.waitForTimeout(180);const fast=await read(),x=box.x+box.w*.9,y=box.y+box.h*.55;await touch('touchStart',x,y);await touch('touchMove',x-12,y);await page.waitForTimeout(8);await touch('touchMove',x-45,y);await touch('touchEnd');await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle');assert.equal((await read()).page,fast.page+1)
 await page.evaluate(async()=>{const r=document.querySelector('foliate-view').renderer;await r.goTo({index:2,anchor:1})});await page.waitForTimeout(200);const last=await read();await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.next()});assert.equal((await read()).page,last.page);assert.equal((await read()).index,last.index)
 // The curl mode uses left/right thirds even on portrait phones with one-hand preference enabled.
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.goTo({index:0,anchor:0})});await page.waitForTimeout(550)
 const tapStart=await read(),tapX=box.x+box.w*.78,tapY=box.y+box.h*.50
 await touch('touchStart',tapX,tapY);await page.waitForTimeout(40);await touch('touchEnd');await page.waitForFunction(p=>document.querySelector('foliate-view').renderer.page>p,tapStart.page);await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle')
 await touch('touchStart',box.x+box.w*.21,tapY);await touch('touchEnd');await page.waitForFunction(p=>document.querySelector('foliate-view').renderer.page===p,tapStart.page)
 await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle')
 if(!mobile){const mouseStart=await read(),mx=box.x+box.w*.96,my=box.y+box.h*.30;await page.mouse.move(mx,my);await page.mouse.down();await page.mouse.move(mx-box.w*.48,my,{steps:12});assert.equal((await read()).state.phase,'drag');await page.mouse.up();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlState.phase==='idle');assert.equal((await read()).page,mouseStart.page+1)}
 // The mode is exposed through the real typography panel and survives switching back.
 await page.evaluate(()=>{document.querySelector('.reader').__vueParentComponent.setupState.settingsOpen=true})
 if(mobile)await page.getByRole('tab',{name:'页面',exact:true}).click()
 await page.locator('.tp-flows').getByRole('button',{name:'翻页',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('foliate-view').renderer.pageCurlEnabled)
 await page.locator('.tp-flows').getByRole('button',{name:'连续滚动',exact:true}).click();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.scrolled)
 await page.locator('.tp-flows').getByRole('button',{name:'仿真翻页',exact:true}).click();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlEnabled)
 assert.equal(await page.locator('.tp-flows').getByRole('button',{name:'仿真翻页',exact:true}).getAttribute('aria-pressed'),'true')
 await page.evaluate(()=>{document.querySelector('.reader').__vueParentComponent.setupState.settingsOpen=false})
 // Font and night-mode changes re-render the page while retaining a working curl mode.
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts'),s=useSettings();s.setReaderPreference('fontSize',24);s.setReaderPreference('theme','dark')});await page.waitForTimeout(700)
 const nightStart=await read();await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.next()});assert.equal((await read()).page,nightStart.page+1)
 const night=await page.evaluate(()=>{const c=document.querySelector('foliate-view').renderer.pageCurlCanvas,g=c.getContext('webgl'),p=new Uint8Array(4);g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,p);return p[0]+p[1]+p[2]});assert.ok(night<300,'night-mode paper must stay dark')
 // Leaving the reader releases the GPU surface and all animation listeners.
 await page.evaluate(()=>{window.oldCurlCanvas=document.querySelector('foliate-view').renderer.pageCurlCanvas;location.hash='#/library'})
 await page.waitForFunction(()=>!document.querySelector('foliate-view'));assert.equal(await page.evaluate(()=>window.oldCurlCanvas.isConnected),false)
 const reports=await page.evaluate(()=>window.curlReports);await fs.writeFile('src-tauri/target/ui-review/page-curl-'+(mobile?'mobile':'desktop')+'-metrics.json',JSON.stringify(reports,null,2));console.log('Animation metrics:',reports.length,'turns; mean',Math.round(reports.reduce((s,r)=>s+r.fps,0)/reports.length),'fps');assert.deepEqual(errors,[]);console.log((mobile?'Mobile':'Desktop')+' page curl: click, 300ms bend, drag tracking/cancel/commit, velocity, paper-only backside, chapters and both boundaries passed.')
 // An unavailable GPU must retain a working original page turn and show the fallback notice.
 const fallback=await browser.newContext({viewport:{width:375,height:812}})
 await fallback.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl'?null:original.call(this,type,...args)}})
 const fp=await fallback.newPage();await fp.goto(base+'/#/library',{waitUntil:'networkidle'})
 await fp.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts'),s=useSettings();s.setReaderPreference('pageTurn','curl');s.setReaderPreference('flow','paginated')})
 await fp.locator('input[type=file][multiple]').setInputFiles({name:'fallback.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(files))});await fp.locator('.book-card').first().click();await fp.locator('[data-reader-content][aria-busy="false"][aria-hidden="false"]').waitFor()
 const fg=await fp.evaluate(async()=>{const r=document.querySelector('foliate-view').renderer,before=r.page;await r.next();return {before,after:r.page,enabled:r.pageCurlEnabled,error:r.pageCurlState.error}});assert.equal(fg.after,fg.before+1);assert.equal(fg.enabled,false);assert.ok(fg.error.includes('WebGL'));await fallback.close();console.log('WebGL unavailable: normal page turn retained.')

}
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
