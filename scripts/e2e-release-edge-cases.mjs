import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {chromium} from 'playwright'
import {zipSync} from 'fflate'
import fs from 'node:fs'
delete process.env.TAURI_ENV_PLATFORM;process.env.BOOKISLAND_UI='mobile'
const server=await createServer({server:{host:'127.0.0.1',port:5202,strictPort:true}});let browser
try{await server.listen();browser=await chromium.launch({channel:'msedge'});const page=await browser.newPage({viewport:{width:390,height:844}});await page.goto('http://127.0.0.1:5202/#/library')
const report=await page.evaluate(async()=>{
 const {ListenBookSource}=await import('/src/services/listenBookSource.ts')
 const docs=['<p>First paragraph.</p><p>Middle paragraph.</p><p>Last paragraph.</p>','<p>Next chapter.</p>'].map(s=>new DOMParser().parseFromString(s,'text/html'))
 const source=new ListenBookSource({sections:docs.map((doc,i)=>({id:String(i),size:100,createDocument:async()=>doc}))},{id:'synthetic',title:'Synthetic'})
 await source.init();const previous=await source.move('1:0:0','paragraph',-1);source.close()
 const {makeFoliateBook}=await import('/src/services/foliateBook.ts');await makeFoliateBook(new File([new Uint8Array([1])],'invalid.mobi')).catch(()=>{})
 const root=document.createElement('div');root.style='position:fixed;inset:0;background:white';document.body.append(root)
 const urls=[0,1,2].map(i=>URL.createObjectURL(new Blob(['<html><body>PAGE '+i+'</body></html>'],{type:'text/html'})))
 const make=async(sections)=>{const v=document.createElement('foliate-view');v.style='display:block;width:100%;height:100%';root.append(v);await v.open({metadata:{title:'Synthetic'},rendition:{layout:'pre-paginated',spread:'none',viewport:{width:430,height:670}},sections});await v.init({});return v}
 let fail=true;const sections=urls.map((url,i)=>({id:String(i),size:100,load:async()=>{if(i===1&&fail){fail=false;throw Error('temporary chapter read failure')}return url}}));const v=await make(sections)
 try{await v.next()}catch{}
 const failure={reported:v.renderer.index,visible:v.renderer.getContents().map(c=>c.index)}
 await v.goTo(1);const retry={reported:v.renderer.index,visible:v.renderer.getContents().map(c=>c.index)};v.close();v.remove()
 const v2=await make(urls.map((url,i)=>({id:String(i),size:100,linear:i===1?'no':'yes',load:async()=>url})));await v2.next();const nonLinearVisited={index:v2.renderer.index,linear:v2.book.sections[v2.renderer.index].linear};v2.close();v2.remove();root.remove();urls.forEach(u=>URL.revokeObjectURL(u))
 return {previousParagraph:{expected:'Last paragraph.',actual:previous?.text},fixedLoadFailure:failure,fixedRetry:retry,nonLinearVisited}
})
const png=Buffer.from(await page.evaluate(async()=>{const c=document.createElement('canvas');c.width=10;c.height=10;return Array.from(new Uint8Array(await(await new Promise(r=>c.toBlob(r))).arrayBuffer()))}));const zip=Buffer.from(zipSync({'1.png':png,'2.png':png,'__MACOSX/._1.png':new Uint8Array([0,5,22,7,0,2,0,0])}));await page.exposeFunction('fixtureZip',()=>Array.from(zip));report.macMetadata=await page.evaluate(async()=>{const {makeFoliateBook}=await import('/src/services/foliateBook.ts');const book=await makeFoliateBook(new File([new Uint8Array(await window.fixtureZip())],'synthetic.cbz'));const ids=book.sections.map(s=>s.id);const legacyIndex=book.resolveCFI('epubcfi(/6/4)').index;const legacyPage=book.sections[legacyIndex].id;book.destroy();return {expectedPages:2,actualPages:ids.length,ids,legacyPage}})
assert.equal(report.previousParagraph.actual,report.previousParagraph.expected)
assert.deepEqual(report.fixedLoadFailure,{reported:0,visible:[0]})
assert.deepEqual(report.fixedRetry,{reported:1,visible:[1]})
assert.equal(report.nonLinearVisited.index,2)
assert.equal(report.macMetadata.actualPages,2)
assert.equal(report.macMetadata.legacyPage,'2.png')
fs.mkdirSync('src-tauri/target/ui-review',{recursive:true});fs.writeFileSync('src-tauri/target/ui-review/release-edge-cases.json',JSON.stringify(report,null,2));console.log('PASS cross-chapter paragraph, failed page rollback/retry, non-linear skip, Mac metadata filtering')
}finally{await browser?.close();await server.close()}
