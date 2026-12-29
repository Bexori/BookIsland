import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdirSync} from 'node:fs'
import {chromium} from 'playwright'
import {zipSync,strToU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4227,base='http://127.0.0.1:'+port
const files={mimetype:strToU8('application/epub+zip'),'META-INF/container.xml':strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),'book.opf':strToU8('<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">restore-paint</dc:identifier><dc:title>恢复显示回归</dc:title><dc:language>zh</dc:language></metadata><manifest>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'</manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>')}
for(const i of [0,1,2])files['c'+i+'.xhtml']=strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Section '+i+'</title></head><body>'+Array.from({length:50},(_,n)=>'<p id="p'+n+'">SECTION-'+i+' PARAGRAPH-'+n+' '+('用于验证打开图书时的初始排版与阅读位置恢复。'.repeat(15))+'</p>').join('')+'</body></html>')
const bytes=Buffer.from(zipSync(files))
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
try {
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1200,height:900}}),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto(base+'/#/library',{waitUntil:'networkidle'})
 await page.locator('input[type=file][multiple]').first().setInputFiles({name:'sample.epub',mimeType:'application/epub+zip',buffer:bytes})
 await page.locator('.book-card').first().waitFor()
 const saved=await page.evaluate(async(bytes)=>{
   const {getStorage}=await import('/src/storage/index.ts'),{importFiles}=await import('/src/services/importer.ts'),{useLibrary}=await import('/src/stores/library.ts')
   const storage=await getStorage(),book=(await storage.listBooks())[0]
   await storage.updateBook(book.id,{location:'epubcfi(/6/6!/4/2/1:0)',progress:.45,lastReadAt:10})
   const result=await importFiles([new File([new Uint8Array(bytes)],'renamed.epub'),new File(['第二本的不同正文。'.repeat(100)],'sample.txt')])
   await useLibrary().refresh()
   return {id:book.id,result,count:(await storage.listBooks()).length}
 },Array.from(bytes))
 assert.equal(saved.result[0].duplicate,true);assert.equal(saved.result[0].bookId,saved.id);assert.equal(saved.count,2)
 const card=page.locator('.book-card').filter({hasText:'恢复显示回归'})
 await card.locator('.meta-more').click();await page.getByRole(mobile?'button':'menuitem',{name:'编辑书籍',exact:true}).click()
 const editor=page.locator('.book-edit')
 await editor.getByLabel('书名',{exact:true}).fill('Edited book')
 await editor.getByLabel('作者',{exact:true}).fill('Test author')
 await editor.getByLabel('阅读状态',{exact:true}).selectOption('finished')
 const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=80;c.height=120;const x=c.getContext('2d');x.fillStyle='#2479c5';x.fillRect(0,0,80,120);return c.toDataURL().split(',')[1]})
 await editor.locator('input[type=file]').setInputFiles({name:'cover.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})
 await editor.locator('img').waitFor();await editor.getByRole('button',{name:'保存',exact:true}).click();await editor.waitFor({state:'detached'})
 await page.reload({waitUntil:'networkidle'});await page.locator('.book-card').filter({hasText:'Edited book'}).waitFor()
 const meta=await page.evaluate(async id=>{const {getStorage}=await import('/src/storage/index.ts');return (await getStorage()).getBook(id)},saved.id)
 assert.equal(meta.author,'Test author');assert.equal(meta.readingStatus,'finished');assert.equal(meta.hasCover,true);assert.equal(meta.progress,.45);assert.equal(meta.location,'epubcfi(/6/6!/4/2/1:0)')
 if(mobile)await page.getByRole('button',{name:'未读',exact:true}).click()
 else {await page.getByRole('button',{name:'阅读状态',exact:true}).click();await page.locator('.app-select-option[data-value=unread]').click()}
 assert.equal(await page.locator('.book-card').count(),1)
 if(mobile)await page.getByRole('button',{name:'全部',exact:true}).click()
 else {await page.getByRole('button',{name:'阅读状态',exact:true}).click();await page.locator('.app-select-option[data-value=all]').click()}
 await page.locator('.book-card').filter({hasText:'Edited book'}).click()
 await page.locator('[data-reader-content][aria-busy=false][aria-hidden=false]').waitFor()
 if(await page.locator('.bar-peek.top').count()) await page.locator('.bar-peek.top').hover()
 await page.getByRole('button',{name:mobile?'排版':'排版设置',exact:true}).click()
 await page.getByRole('button',{name:'字重',exact:true}).click();await page.locator('.app-select-option[data-value="600"]').click()
 await page.getByRole('button',{name:'段距',exact:true}).click();await page.locator('.app-select-option[data-value="1.2"]').click()
 await page.waitForFunction(()=>{
  const v=document.querySelector('foliate-view'),p=v?.renderer?.getContents?.()[0]?.doc?.querySelector('p');if(!p)return false
  const css=p.ownerDocument.defaultView.getComputedStyle(p);return css.fontWeight==='600' && parseFloat(css.marginBlockEnd)>10
 })
 mkdirSync('src-tauri/target/ui-review',{recursive:true})
 await page.screenshot({path:'src-tauri/target/ui-review/required-typography-'+(mobile?'mobile':'desktop')+'.png'})
 assert.deepEqual(errors,[])
 console.log((mobile?'Mobile':'Desktop')+' passed: actual duplicate import, edit title/author/cover/status without losing position, reload persistence, shelf filter, typography applied in book iframe.')
}catch(error){console.error(error);try{console.error('BODY',await (await browser?.contexts()[0]?.pages()[0])?.locator('body').innerText({timeout:1000}));}catch{};throw error}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
