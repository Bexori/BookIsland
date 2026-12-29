// Synthetic Kindle-template regression; optionally validate a user-owned book via --file <path>.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
const fileAt=process.argv.indexOf('--file'),file=fileAt<0?null:process.argv[fileAt+1]
const mobile=process.env.BOOKISLAND_UI==='mobile'
if(mobile)delete process.env.TAURI_ENV_PLATFORM
const server=await createServer({server:{host:'127.0.0.1',port:5198,strictPort:true}})
let browser
try {
 await server.listen();browser=await chromium.launch({channel:'msedge'})
 const page=await browser.newPage({viewport:{width:1140,height:800},locale:'zh-CN'})
 const errors=[];page.on('pageerror',e=>{if(!e.message.includes('ResizeObserver loop'))errors.push(e.message)})
 await page.goto('http://127.0.0.1:5198/#/library')
 const scope=await page.evaluate(async()=>{
  const {fitFixedMobiPage}=await import('/src/services/fixedMobiPage.ts')
  const doc=new DOMParser().parseFromString('<html><head></head><body><div class="fs"><div><img class="singlePage"/><img class="twoPage"/><div class="target-mag-parent"><div class="target-mag"><img class="singlePage"/></div></div></div></div></body></html>','text/html')
  const unaffected=fitFixedMobiPage(doc,'epub')===0&&doc.querySelectorAll('[data-bookisland-fixed-page]').length===0
  const first=fitFixedMobiPage(doc,'mobi'),again=fitFixedMobiPage(doc,'mobi')
  return {unaffected,first,again,styles:doc.querySelectorAll('#bookisland-fixed-mobi-page').length,marked:doc.querySelectorAll('[data-bookisland-fixed-page]').length}
 })
 assert.deepEqual(scope,{unaffected:true,first:1,again:1,styles:1,marked:1})
 if(file){
  await page.locator('input[type=file][multiple]').setInputFiles(file)
  await page.locator('.book-card').first().click()
  await page.locator('[data-reader-content][aria-busy="false"]').waitFor({timeout:30000})
  const actual=await page.evaluate(()=>{const el=document.querySelector('.reader');return {fixed:document.querySelector('foliate-view').isFixedLayout,component:el?.__vueParentComponent?.type?.__file}})
  assert.equal(actual.fixed,true);assert.equal(actual.component.includes('/mobile/'),mobile)
 } else await page.evaluate(async()=>{
  await import('/node_modules/foliate-js/view.js')
  const {fitFixedMobiPage}=await import('/src/services/fixedMobiPage.ts')
  const root=document.createElement('div');root.style='position:fixed;inset:0;background:white;z-index:999';document.body.append(root)
  const view=document.createElement('foliate-view');view.style='display:block;width:100%;height:100%';root.append(view)
  const c=document.createElement('canvas');c.width=430;c.height=671;const ctx=c.getContext('2d');ctx.fillStyle='#faf3cf';ctx.fillRect(0,0,430,671);ctx.strokeStyle='#222';ctx.lineWidth=12;ctx.strokeRect(6,6,418,659);ctx.font='bold 48px sans-serif';ctx.fillStyle='#222';ctx.fillText('LEFT',16,65);ctx.fillText('RIGHT',230,630)
  const src=c.toDataURL(),urls=[]
  const html='<html><head><style>body{margin:0}div.fs{height:1448px;width:1072px;position:relative;text-align:center}div.fs div{position:absolute;width:100%;height:100%;text-align:center}img.singlePage{position:absolute;width:auto;height:100%;margin:auto}</style></head><body><div class="fs"><div><img class="singlePage" width="430" height="671" src="'+src+'"/></div></div></body></html>'
  for(let i=0;i<6;i++)urls.push(URL.createObjectURL(new Blob([html],{type:'text/html'})))
  view.addEventListener('load',e=>fitFixedMobiPage(e.detail.doc,'mobi'))
  await view.open({metadata:{title:'Fixed Kindle comic'},rendition:{layout:'pre-paginated',viewport:{width:1072,height:1448}},sections:urls.map((url,i)=>({id:String(i),size:100,load:async()=>url})),destroy(){urls.forEach(url=>URL.revokeObjectURL(url))}})
  await view.init({})
 })
 const verify=async()=>{
  await page.waitForFunction(()=>{const v=document.querySelector('foliate-view');return v?.renderer?.getContents().some(({doc})=>Array.from(doc.images).some(i=>i.complete&&i.naturalWidth))})
  const pages=await page.evaluate(()=>document.querySelector('foliate-view').renderer.getContents().flatMap(({doc})=>{
   const frame=doc.defaultView.frameElement;if(!frame?.getBoundingClientRect().width)return []
   return Array.from(doc.querySelectorAll('img[data-bookisland-fixed-page]'),img=>{
    const rect=img.getBoundingClientRect(),page=img.closest('.fs').getBoundingClientRect(),css=doc.defaultView.getComputedStyle(img)
    return {left:rect.left-page.left,top:rect.top-page.top,width:rect.width,height:rect.height,pageWidth:page.width,pageHeight:page.height,fit:css.objectFit,loaded:img.complete&&img.naturalWidth>0}
   })
  }))
  assert.ok(pages.length>0)
  for(const p of pages){assert.equal(p.loaded,true);assert.equal(p.fit,'contain');assert.ok(p.left>=-1&&p.top>=-1&&p.left+p.width<=p.pageWidth+1&&p.top+p.height<=p.pageHeight+1,JSON.stringify(p))}
  return pages.length
 }
 await verify();await page.evaluate(async()=>await document.querySelector('foliate-view').next())
 assert.equal(await verify(),mobile&&file?1:2,'landscape spread must retain two complete pages')
 await mkdir('src-tauri/target/ui-review',{recursive:true})
 await page.screenshot({path:'src-tauri/target/ui-review/fixed-mobi-'+(file?'original':'fixture')+'-'+(mobile?'mobile':'desktop')+'.png'})
 for(let i=0;i<4;i++){await page.evaluate(async()=>await document.querySelector('foliate-view').next());await verify()}
 for(let i=0;i<3;i++){await page.evaluate(async()=>await document.querySelector('foliate-view').prev());await verify()}
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(300);assert.equal(await verify(),1,'portrait shows one complete page')
 await page.evaluate(async()=>await document.querySelector('foliate-view').next());await verify()
 await page.screenshot({path:'src-tauri/target/ui-review/fixed-mobi-'+(file?'original':'fixture')+'-portrait-'+(mobile?'mobile':'desktop')+'.png'})
 await page.setViewportSize({width:1140,height:800});await page.waitForTimeout(300);assert.equal(await verify(),mobile&&file?1:2)
 assert.deepEqual(errors,[])
 console.log('PASS '+(file?'user-provided MOBI':'synthetic Kindle template')+': scoped adaptation, full-page containment, two-page landscape, one-page portrait, next/previous and resize; '+(mobile?'mobile':'desktop')+' UI')
}finally{await browser?.close();await server.close()}
