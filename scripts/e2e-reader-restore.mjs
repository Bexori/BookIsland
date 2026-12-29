import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4225,base='http://127.0.0.1:'+port
const files={mimetype:strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">restore-paint</dc:identifier><dc:title>恢复显示回归</dc:title><dc:language>zh</dc:language></metadata><manifest>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')}
for(const i of [0,1,2])files['c'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Section '+i+'</title></head><body>'+Array.from({length:50},(_,n)=>'<p id="p'+n+'">SECTION-'+i+' PARAGRAPH-'+n+' '+('用于验证打开图书时的初始排版与阅读位置恢复。'.repeat(15))+'</p>').join('')+'</body></html>')
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1200,height:900}}),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.addInitScript(()=>{window.paintSamples=[];const sample=()=>{const el=document.querySelector('[data-reader-content]'),v=document.querySelector('foliate-view');if(el&&v){const css=getComputedStyle(el);window.paintSamples.push({visible:css.visibility!=='hidden'&&css.display!=='none',loading:el.getAttribute('aria-busy')==='true',width:el.getBoundingClientRect().width,index:v.renderer?.getContents?.()[0]?.index})}requestAnimationFrame(sample)};requestAnimationFrame(sample)})
 await page.goto(base+'/#/library',{waitUntil:'networkidle'})
 await page.locator('input[type=file][multiple]').setInputFiles({name:'restore.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(files))})
 const ready=()=>page.locator('[data-reader-content][aria-busy="false"][aria-hidden="false"]').waitFor()
 const open=async()=>{await page.locator('.book-card').first().click();await ready();await page.waitForTimeout(100)}
 const home=async()=>{await page.evaluate(()=>{location.hash='#/library'});await page.locator('.book-card').first().waitFor();await page.waitForFunction(()=>!document.querySelector('foliate-view'))}
 await open()
 const saved=await page.evaluate(async()=>{
  const v=document.querySelector('foliate-view'),id=location.hash.split('/').at(-1)
  await v.renderer.goTo({index:2,anchor:doc=>{const r=doc.createRange();r.selectNodeContents(doc.querySelector('#p25'));return r}})
  const doc=v.renderer.getContents().find(c=>c.index===2).doc,r=doc.createRange();r.selectNodeContents(doc.querySelector('#p25'));r.collapse(true)
  const cfi=v.getCFI(2,r);window.restoreId=id;window.restoreCfi=cfi;return {id,cfi}
 })
 await home()
 // Artificially hold initialization after page one has been laid out: every frame must stay masked.
 await page.evaluate(()=>{const proto=customElements.get('foliate-view').prototype,init=proto.init;proto.init=async function(...args){if(window.failNextOpen){window.failNextOpen=false;throw Error('synthetic open failure')}const result=await init.apply(this,args);await new Promise(r=>setTimeout(r,350));return result}})
 async function seed(cfi){await page.evaluate(async({id,cfi})=>{const {getStorage}=await import('/src/storage/index.ts');await(await getStorage()).updateBook(id,{location:cfi,progress:0.85,lastReadAt:Date.now()});window.paintSamples=[]},{id:saved.id,cfi})}
 function verify(samples,index){assert.ok(samples.some(s=>s.loading&&s.width>0),'hidden content must retain layout width');assert.ok(samples.some(s=>!s.visible&&s.index===0),'initial page exists but must be hidden');assert.equal(samples.some(s=>s.visible&&s.loading),false,'loading document was exposed');const visible=samples.filter(s=>s.visible&&s.index!==undefined);assert.ok(visible.length);assert.ok(visible.every(s=>s.index===index),JSON.stringify(visible.slice(0,4)))}
 await seed(saved.cfi);await open();verify(await page.evaluate(()=>window.paintSamples),2)
 await home();await seed('epubcfi(/6/6!/4/99998/1:999999)');await open();verify(await page.evaluate(()=>window.paintSamples),2)
 await home();await seed(saved.cfi)
 // A paused session on the middle chapter overrides the reading bookmark before reveal.
 await page.evaluate(async id=>{const {listening}=await import('/src/services/listening.ts');Object.assign(listening,{bookId:id,state:'paused',position:{key:'1:0:0',text:'SECTION-1',chapter:'Section 1',cfi:''}})},saved.id)
 await open();verify(await page.evaluate(()=>window.paintSamples),1)
 await home();await page.evaluate(async()=>{const {stopListening}=await import('/src/services/listening.ts');stopListening();window.failNextOpen=true;window.paintSamples=[]})
 await page.locator('.book-card').first().click();await page.getByText('synthetic open failure',{exact:true}).waitFor()
 assert.equal(await page.locator('[data-reader-content]').evaluate(el=>getComputedStyle(el).visibility),'hidden')
 await home();await open();assert.equal(await page.locator('[data-reader-content]').getAttribute('aria-busy'),'false')
 assert.deepEqual(errors,[])
 console.log((mobile?'Mobile':'Desktop')+' reader restore passed: no visible first-page frames, hidden content retains dimensions, CFI and progress fallback, listening position before reveal, failure exits loading, reopen retry.')
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
