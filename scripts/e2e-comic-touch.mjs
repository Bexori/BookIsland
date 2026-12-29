import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import fs from 'node:fs'
delete process.env.TAURI_ENV_PLATFORM;process.env.BOOKISLAND_UI='mobile'
const server=await createServer({server:{host:'127.0.0.1',port:5199,strictPort:true}});let browser
const results=[]
try{await server.listen();browser=await chromium.launch({channel:'msedge'});
const seed=await browser.newPage();await seed.goto('http://127.0.0.1:5199');const png=Buffer.from(await seed.evaluate(async()=>{const c=document.createElement('canvas');c.width=430;c.height=670;return Array.from(new Uint8Array(await (await new Promise(r=>c.toBlob(r))).arrayBuffer()))}));await seed.close()
const cbz=Buffer.from(zipSync(Object.fromEntries(['1','2','3','4','5','6','10'].map(n=>[n+'.png',png]))))
const entries={mimetype:strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">fxl-audit</dc:identifier><dc:title>Fixed comic</dc:title><dc:language>zh</dc:language><meta property="rendition:layout">pre-paginated</meta></metadata><manifest><item id="img" href="img.png" media-type="image/png"/>'+Array.from({length:8},(_,i)=>'<item id="p'+i+'" href="p'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+Array.from({length:8},(_,i)=>'<itemref idref="p'+i+'"/>').join('')+'</spine></package>'),'img.png':png};for(let i=0;i<8;i++)entries['p'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="viewport" content="width=430,height=670"/></head><body style="margin:0"><img src="img.png"/></body></html>')
const samples=[{name:'MOBI',file:process.argv[2]},{name:'CBZ',file:{name:'sequence.cbz',mimeType:'application/zip',buffer:cbz}},{name:'fixed EPUB',file:{name:'fixed.epub',mimeType:'application/epub+zip',buffer:Buffer.from(zipSync(entries))}}].filter(sample=>sample.file)
for(const sample of samples){const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'});await page.goto('http://127.0.0.1:5199/#/library');await page.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');const s=useSettings();s.setReaderPreference('flow','paginated');s.setReaderPreference('pageTurn','smooth')});await page.locator('input[type=file][multiple]').setInputFiles(sample.file);await page.locator('.book-card').first().click();await page.locator('[data-reader-content][aria-busy="false"]').waitFor({timeout:30000});
await page.evaluate(async()=>{const v=document.querySelector('foliate-view');window.sectionUrls=await Promise.all(v.book.sections.slice(0,10).map(s=>s.load()))});
const read=()=>page.evaluate(()=>{const v=document.querySelector('foliate-view'),r=v.renderer;return {reported:r.index,visible:r.getContents().filter(({doc})=>doc.images.length&&doc.defaultView.frameElement.getBoundingClientRect().width>0).map(({doc})=>window.sectionUrls.indexOf(doc.defaultView.frameElement.src)),curl:!!r.pageCurlEnabled}})
const sequence=[await read()];for(let i=0;i<5;i++){await page.evaluate(async()=>await document.querySelector('foliate-view').next());sequence.push(await read())}
for(let i=0;i<sequence.length;i++){assert.equal(sequence[i].reported,i,sample.name+' reported sequence');assert.deepEqual(sequence[i].visible,[i],sample.name+' visible sequence')}
await page.evaluate(async()=>{const v=document.querySelector('foliate-view');await v.goTo(0);await Promise.all([v.next(),v.next(),v.next()])});assert.equal((await read()).reported,3,'rapid navigation must remain ordered');
const controls={};for(const mode of ['smooth','curl']){await page.evaluate(async mode=>{const {useSettings}=await import('/src/stores/settings.ts');useSettings().setReaderPreference('pageTurn',mode);await document.querySelector('foliate-view').goTo(0)},mode);await page.waitForTimeout(500);const before=await read();await page.mouse.click(365,410);await page.waitForTimeout(600);controls[mode]={before,after:await read()}}
if(sample.name==='CBZ')assert.deepEqual(await page.evaluate(()=>document.querySelector('foliate-view').book.sections.map(s=>s.id)),['1.png','2.png','3.png','4.png','5.png','6.png','10.png']);for(const value of Object.values(controls)){assert.equal(value.after.reported,1,'one tap one page');assert.deepEqual(value.after.visible,[1])}
const touchProbes=[];
for(const preference of ['smooth','curl','scrolled']){
await page.evaluate(async preference=>{const {useSettings}=await import('/src/stores/settings.ts');const settings=useSettings();settings.setReaderPreference('flow',preference==='scrolled'?'scrolled':'paginated');settings.setReaderPreference('pageTurn',preference==='curl'?'curl':'smooth')},preference);await page.waitForTimeout(400)
const touchProbe={};
for(const [name,x]of [['left',100],['center',195],['right',290]]){await page.evaluate(async()=>await document.querySelector('foliate-view').goTo(4));await page.waitForTimeout(400);const before=await read();await page.touchscreen.tap(x,410);await page.waitForTimeout(750);touchProbe[name]={before,after:await read()}}
await page.evaluate(async()=>await document.querySelector('foliate-view').goTo(4));await page.waitForTimeout(400);const session=await page.context().newCDPSession(page);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:300,y:410,id:1}]});for(const x of [260,210,160,110,70])await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:410,id:1}]});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(750);touchProbe.swipeLeft=await read();
assert.equal(touchProbe.left.after.reported,3,'left tap previous page')
assert.equal(touchProbe.center.after.reported,4,'center tap must not turn')
assert.equal(touchProbe.right.after.reported,5,'right tap exactly one next page')
assert.equal(touchProbe.swipeLeft.reported,5,'left swipe exactly one next page')
await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:70,y:410,id:1}]});for(const x of [110,160,210,260,300])await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:410,id:1}]});await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(750);assert.equal((await read()).reported,4,'right swipe previous page')
touchProbes.push({preference,...touchProbe})
}
console.log('PASS touch regions, no synthetic duplicate, swipe both ways: '+sample.name);

results.push({touchProbes,format:sample.name,sequence,controls,sectionOrder:await page.evaluate(()=>document.querySelector('foliate-view').book.sections.slice(0,8).map(s=>s.id))});await page.close()}
fs.mkdirSync('src-tauri/target/ui-review',{recursive:true});fs.writeFileSync('src-tauri/target/ui-review/comic-touch.json',JSON.stringify(results,null,2));console.log('PASS comic sequence, recorded page, natural image ordering, rapid turns, smooth/curl preference fallback: '+results.map(r=>r.format).join(', '))
}finally{await browser?.close();await server.close()}
