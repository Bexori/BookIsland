import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
const probe=process.argv.includes('--probe')
const mobile=process.env.BOOKISLAND_UI==='mobile'
if(mobile)delete process.env.TAURI_ENV_PLATFORM
const server=await createServer({server:{host:'127.0.0.1',port:5198,strictPort:true}})
let browser
try {
 await server.listen();browser=await chromium.launch({channel:'msedge'})
 const page=await browser.newPage({viewport:{width:1140,height:800}})
 await page.goto('http://127.0.0.1:5198/#/library')
 const bytes=await page.evaluate(async()=>{
  const encoder=new TextEncoder(),pictures=[]
  for(let i=0;i<4;i++){
   const c=document.createElement('canvas');c.width=900;c.height=1200;const ctx=c.getContext('2d')
   ctx.fillStyle=['#fee663','#8cddff','#f8aacb','#a1eda1'][i];ctx.fillRect(0,0,900,1200)
   ctx.strokeStyle='#000';ctx.lineWidth=20;ctx.strokeRect(10,10,880,1180);ctx.font='bold 90px sans-serif';ctx.fillStyle='#000';ctx.fillText('LEFT '+(i+1),25,150);ctx.fillText('RIGHT '+(i+1),450,1100)
   pictures.push(new Uint8Array(await (await new Promise(r=>c.toBlob(r))).arrayBuffer()))
  }
  const html=encoder.encode('<html><head><title>Comic pagination</title></head><body>'+pictures.map((_,i)=>'<p><img recindex="'+(i+1)+'" width="900" height="1200" style="max-width:'+(i===3?240:900)+'px" /></p>').join('')+'</body></html>')
  const title=encoder.encode('MOBI image pagination'),record0=new Uint8Array(248+title.length),h=new DataView(record0.buffer)
  h.setUint16(0,1);h.setUint32(4,html.length);h.setUint16(8,1);h.setUint16(10,4096)
  record0.set(encoder.encode('MOBI'),16);h.setUint32(20,232);h.setUint32(24,2);h.setUint32(28,65001);h.setUint32(32,42);h.setUint32(36,6);h.setUint32(84,248);h.setUint32(88,title.length);h.setUint32(108,2);h.setUint32(244,0xffffffff);record0.set(title,248)
  const records=[record0,html,...pictures],headerSize=78+records.length*8+2
  const out=new Uint8Array(headerSize+records.reduce((n,r)=>n+r.length,0)),pdb=new DataView(out.buffer)
  out.set(encoder.encode('Comic pagination'));out.set(encoder.encode('BOOKMOBI'),60);pdb.setUint16(76,records.length)
  let offset=headerSize;records.forEach((r,i)=>{pdb.setUint32(78+i*8,offset);out.set(r,offset);offset+=r.length})
  return Array.from(out)
 })
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');const s=useSettings();s.language='zh';s.setReaderPreference('flow','paginated');s.setReaderPreference('maxColumnCount',2)})
 await page.locator('input[type=file][multiple]').setInputFiles({name:'comic-pagination.mobi',mimeType:'application/x-mobipocket-ebook',buffer:Buffer.from(bytes)})
 await page.locator('.book-card').first().click()
 await page.locator('[data-reader-content][aria-busy="false"]').waitFor({timeout:20000})
 const component=await page.evaluate(()=>document.querySelector('.reader')?.__vueParentComponent?.type?.__file ?? '')
 assert.equal(component.includes('/mobile/'),mobile,'wrong UI target: '+component)
 console.log('UI',component)
 const measure=()=>page.evaluate(()=>{
  const r=document.querySelector('foliate-view').renderer
  return {columns:r.columnCount,viewWidth:r.size,images:r.getContents().flatMap(({doc})=>Array.from(doc.images,img=>{
   const css=doc.defaultView.getComputedStyle(img),rect=img.getBoundingClientRect(),html=doc.defaultView.getComputedStyle(doc.documentElement)
   return {naturalWidth:img.naturalWidth,width:rect.width,height:rect.height,maxWidth:css.maxWidth,minWidth:css.minWidth,left:rect.left,position:css.position,transform:css.transform,attrs:{width:img.getAttribute('width'),height:img.getAttribute('height')},parents:[img.parentElement,img.parentElement?.parentElement].filter(Boolean).map(p=>({tag:p.tagName,style:p.getAttribute('style'),width:p.getBoundingClientRect().width,position:doc.defaultView.getComputedStyle(p).position,transform:doc.defaultView.getComputedStyle(p).transform})),columnWidth:parseFloat(html.columnWidth),columnGap:parseFloat(html.columnGap)}
  }))}
 })
 await page.waitForFunction(()=>document.querySelector('foliate-view').renderer.getContents().every(({doc})=>Array.from(doc.images).every(i=>i.complete)))
 await mkdir('src-tauri/target/ui-review',{recursive:true});await page.screenshot({path:'src-tauri/target/ui-review/mobi-comic-'+(probe?'before':'after')+'.png'})
 console.log('Wide',JSON.stringify(await measure()))
 if(!probe)for(const image of (await measure()).images)assert.ok(image.width<=image.columnWidth+1,'image exceeds column: '+JSON.stringify(image))
 await page.evaluate(async()=>{await document.querySelector('foliate-view').next()})
 console.log('Next',JSON.stringify(await measure()))
 if(!probe){const images=(await measure()).images;assert.ok(images.slice(0,3).every(i=>i.width<=i.columnWidth+1));assert.ok(images[3].width<=240,'preserve smaller author limit')}
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(500)
 console.log('Phone',JSON.stringify(await measure()))
 if(!probe)for(const image of (await measure()).images)assert.ok(image.width<=image.columnWidth+1,'phone image exceeds column: '+JSON.stringify(image))
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');useSettings().setReaderPreference('maxColumnCount',1)});await page.waitForTimeout(500)
 const single=await measure();console.log('Phone single column',JSON.stringify(single))
 if(!probe){assert.equal(single.columns,1);for(const image of single.images)assert.ok(image.width<=image.columnWidth+1)}
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');useSettings().setReaderPreference('maxColumnCount',2)});
 await page.setViewportSize({width:1140,height:800});await page.waitForTimeout(500)
 const wideAgain=await measure();console.log('Wide again',JSON.stringify(wideAgain))
 if(!probe)assert.ok(wideAgain.images[0].width>300,'image must grow again after narrow viewport')
 await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');useSettings().setReaderPreference('flow','scrolled')});await page.waitForTimeout(500)
 const scrolling=await page.evaluate(()=>document.querySelector('foliate-view').renderer.getContents().flatMap(({doc})=>Array.from(doc.images,img=>({height:img.height,maxHeight:doc.defaultView.getComputedStyle(img).maxHeight}))))
 if(!probe)assert.ok(scrolling.every(i=>i.maxHeight==='none'),'scroll mode must not retain page height limit')
 if(!probe)console.log('PASS generated MOBI: desktop, phone viewport, next page, shrink/grow, smaller author limits, scroll mode')
}finally{await browser?.close();await server.close()}
