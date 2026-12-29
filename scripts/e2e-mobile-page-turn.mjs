import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const port=4229,base='http://127.0.0.1:'+port
const files={mimetype:strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">restore-paint</dc:identifier><dc:title>恢复显示回归</dc:title><dc:language>zh</dc:language></metadata><manifest>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')}
for(const i of [0,1,2])files['c'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Section '+i+'</title></head><body>'+Array.from({length:50},(_,n)=>'<p id="p'+n+'">SECTION-'+i+' PARAGRAPH-'+n+' '+('用于验证打开图书时的初始排版与阅读位置恢复。'.repeat(15))+'</p>').join('')+'</body></html>')


const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort']),server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:'mobile'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge',args:['--enable-unsafe-swiftshader']});const context=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto(base+'/#/library',{waitUntil:'networkidle'})
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts'),s=useSettings();s.setReaderPreference('flow','paginated');s.setReaderPreference('pageTurn','smooth');s.setReaderPreference('maxColumnCount',1);s.oneHandTurn=true})
 await page.locator('input[type=file][multiple]').setInputFiles({name:'horizontal-paging.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(files))});await page.locator('.book-card').first().click();await page.locator('[data-reader-content][aria-busy="false"][aria-hidden="false"]').waitFor()
 const cdp=await context.newCDPSession(page),read=()=>page.evaluate(()=>{const r=document.querySelector('foliate-view').renderer,vm=document.querySelector('.reader').__vueParentComponent.setupState;return{page:r.page,index:r.getContents()[0]?.index,position:r.containerPosition,bars:vm.barsVisible,horizontal:r.hasAttribute('horizontal-turn'),curl:r.pageCurlEnabled}})
 async function touch(type,x,y){await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y,radiusX:1,radiusY:1}]})}
 async function tap(x,y){await touch('touchStart',x,y);await page.waitForTimeout(40);await touch('touchEnd');await page.waitForTimeout(450)}
 async function swipe(x1,y1,x2,y2,cancel=false){await touch('touchStart',x1,y1);for(let i=1;i<=9;i++){await touch('touchMove',x1+(x2-x1)*i/9,y1+(y2-y1)*i/9);await page.waitForTimeout(22)}await touch(cancel?'touchCancel':'touchEnd');await page.waitForTimeout(480)}
 assert.equal((await read()).horizontal,true);assert.equal((await read()).curl,false)
 const first=await read();await tap(292,300);assert.equal((await read()).page,first.page+1);await tap(79,300);assert.equal((await read()).page,first.page)
 const center=await read();await tap(187,300);assert.equal((await read()).page,center.page);assert.notEqual((await read()).bars,center.bars);await tap(187,300);assert.equal((await read()).bars,center.bars)
 // Top/bottom central taps are menu taps, not the old portrait page zones.
 await tap(187,150);assert.equal((await read()).page,first.page);await tap(187,650);assert.equal((await read()).page,first.page)
 await swipe(315,450,105,450);assert.equal((await read()).page,first.page+1);await swipe(105,450,315,450);assert.equal((await read()).page,first.page)
 await tap(292,300);const middle=await read();assert.equal(middle.page,first.page+1)
 await swipe(187,620,187,250);assert.equal((await read()).page,middle.page);assert.ok(Math.abs((await read()).position-middle.position)<1)
 await swipe(187,250,187,620);assert.equal((await read()).page,middle.page)
 await swipe(160,620,215,250);assert.equal((await read()).page,middle.page)
 await swipe(315,450,220,450,true);assert.equal((await read()).page,middle.page);assert.ok(Math.abs((await read()).position-middle.position)<1)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.goTo({index:0,anchor:1})});await swipe(315,450,105,450);assert.equal((await read()).index,1);await swipe(105,450,315,450);assert.equal((await read()).index,0)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.goTo({index:0,anchor:0})});const start=await read();await swipe(105,450,315,450);assert.equal((await read()).page,start.page);assert.equal((await read()).index,0)
 await page.evaluate(async()=>{await document.querySelector('foliate-view').renderer.goTo({index:2,anchor:1})});const end=await read();await swipe(315,450,105,450);assert.equal((await read()).page,end.page);assert.equal((await read()).index,2)
 await page.evaluate(()=>{document.querySelector('.reader').__vueParentComponent.setupState.settingsOpen=true});await page.getByRole('tab',{name:'页面',exact:true}).click();assert.equal(await page.getByRole('switch',{name:'单手翻页',exact:true}).count(),0)
 await page.locator('.tp-flows').getByRole('button',{name:'按章滚动',exact:true}).click();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.scrolled);assert.equal((await read()).horizontal,false);assert.equal(await page.getByRole('switch',{name:'单手翻页',exact:true}).getAttribute('aria-checked'),'true')
 await page.locator('.tp-flows').getByRole('button',{name:'仿真翻页',exact:true}).click();await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.pageCurlEnabled);assert.equal((await read()).horizontal,false)
 assert.deepEqual(errors,[]);console.log('Mobile ordinary paging passed: left/right thirds, centre menus, ignored legacy one-hand preference, horizontal swipes only, vertical/diagonal no-turn, cancellation, chapters and boundaries; scrolling and curl retain their own rules.')
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
