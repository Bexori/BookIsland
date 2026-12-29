import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {unzipSync,zipSync,strFromU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=mobile?4212:4211,base='http://127.0.0.1:'+port
const temp=await mkdtemp(join(tmpdir(),'bookisland-migration-'))
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser
try {
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Test server startup timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,...(process.env.BOOKISLAND_TEST_BROWSER?{channel:process.env.BOOKISLAND_TEST_BROWSER}:{})})
 const context=()=>browser.newContext({viewport:mobile?{width:390,height:844}:{width:1200,height:900}})
 const source=await context(),page=await source.newPage();await page.goto(base+'/#/settings',{waitUntil:'networkidle'})
 const bytes=await page.evaluate(async()=>{
   const {getStorage}=await import('/src/storage/index.ts'),{useSettings}=await import('/src/stores/settings.ts'),{saveListenBookmark}=await import('/src/services/readAloud.ts'),{exportBackup}=await import('/src/services/backup.ts')
   const storage=await getStorage(),settings=useSettings()
   settings.reader.fontSize=27;settings.reader.fontWeight=600;settings.reader.paragraphSpacing=1.2;settings.ttsRate=1.6;settings.aiApiKey='synthetic-excluded-key';settings.webdavPass='synthetic-excluded-password';settings.libraryRoot='C:/synthetic-local-path';settings.ttsEngine='sapi'
   for(const [author,body]of [['one','first content'],['two','second content']]) {
     const id=await storage.addBook({title:'Same title',author,format:'txt',fileName:'same.txt',tags:[],addedAt:1,noSync:author==='one',readingStatus:'finished',lastReadAt:1000,location:'incoming-'+author,progress:0.4,readingSeconds:30},new Blob([body],{type:'text/plain'}))
     await storage.addAnnotation({bookId:id,kind:'highlight',cfi:'cfi-'+author,text:'note '+author,note:'saved',color:'yellow',createdAt:10})
     saveListenBookmark(id,{cfi:'listen-'+author,chapter:'Chapter',snippet:'sample',at:1000})
     const {recordReading}=await import('/src/services/readingLog.ts');await recordReading({id,title:'Same title'},30,Date.UTC(2026,11,10,12))
   }
   await storage.addBookPlaceholder({title:'Cloud omitted',author:'',format:'epub',fileName:'cloud.epub',tags:[],addedAt:1,cloudHash:'f'.repeat(64)})
   await storage.addSource({title:'Private catalog',url:'https://user:synthetic-url-password@example.test/opds?token=synthetic-url-token&q=books',kind:'opds',builtin:false,addedAt:1,username:'synthetic-user',password:'synthetic-source-password'})
   return Array.from(new Uint8Array(await(await exportBackup()).arrayBuffer()))
 })
 const entries=unzipSync(Uint8Array.from(bytes)),state=JSON.parse(strFromU8(entries['bookisland-migration.json']))
 assert.equal(state.omittedBooks.length,1);assert.equal(Object.keys(state.listening).length,2);assert.equal(state.settings['reader.fontSize'],27)
 for(const raw of Object.values(entries)) {
   const text=strFromU8(raw)
   for(const secret of ['synthetic-excluded-key','synthetic-excluded-password','synthetic-url-password','synthetic-url-token','synthetic-source-password','synthetic-user','C:/synthetic-local-path'])assert.equal(text.includes(secret),false,secret)
 }
 const path=join(temp,'migration.okf.zip');await writeFile(path,Uint8Array.from(bytes))
 // Preview and cancellation never add books.
 const target=await context(),dest=await target.newPage();await dest.goto(base+'/#/settings',{waitUntil:'networkidle'})
 await dest.setInputFiles('input[accept=".okf.zip,.lightread,.zip"]',path)
 await dest.locator('[data-migration-confirm]').waitFor()
 assert.equal(await dest.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length}),0)
 await dest.locator('[data-migration-dialog]').getByRole('button',{name:'取消',exact:true}).click()
 assert.equal(await dest.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length}),0)
 // Real UI import accepts two different files even though both names match.
 await dest.setInputFiles('input[accept=".okf.zip,.lightread,.zip"]',path);await dest.locator('[data-migration-confirm]').click();await dest.locator('[data-migration-close]').waitFor()
 assert.ok(await dest.getByRole('heading',{name:'迁移完成',exact:true}).count());await dest.locator('[data-migration-close]').click()
 const snapshot=()=>dest.evaluate(async()=>{
   const {getStorage}=await import('/src/storage/index.ts'),{useSettings}=await import('/src/stores/settings.ts'),{loadListenBookmark}=await import('/src/services/readAloud.ts'),{listReadingLog}=await import('/src/services/readingLog.ts')
   const storage=await getStorage(),books=await storage.listBooks()
   return {readingSeconds:(await listReadingLog()).reduce((s,r)=>s+r.seconds,0),books:await Promise.all(books.map(async b=>({id:b.id,author:b.author,noSync:b.noSync,readingStatus:b.readingStatus,location:b.location,listen:loadListenBookmark(b.id)?.cfi,notes:(await storage.listAnnotations(b.id)).length}))),fontSize:useSettings().readerPrefs.fontSize,fontWeight:useSettings().readerPrefs.fontWeight,paragraphSpacing:useSettings().readerPrefs.paragraphSpacing,rate:useSettings().ttsRate,apiKey:useSettings().aiApiKey}
 })
 const first=await snapshot();assert.equal(first.books.length,2);assert.equal(first.readingSeconds,60);assert.equal(first.books.find(b=>b.author==='one').noSync,true);assert.equal(first.fontSize,27);assert.equal(first.fontWeight,600);assert.equal(first.paragraphSpacing,1.2);assert.ok(first.books.every(b=>b.readingStatus==='finished'));assert.equal(first.rate,1.6);assert.equal(first.apiKey,'');assert.ok(first.books.every(b=>b.listen==='listen-'+b.author&&b.notes===1))
 // Rename a book locally: the file hash still identifies it. Keep-local preserves both positions.
 await dest.evaluate(async()=>{
   const {getStorage}=await import('/src/storage/index.ts'),{saveListenBookmark}=await import('/src/services/readAloud.ts')
   const storage=await getStorage(),book=(await storage.listBooks()).find(b=>b.author==='one')
   await storage.updateBook(book.id,{title:'Renamed locally',fileName:'renamed.txt',location:'local-one',lastReadAt:500,progress:0.8})
   saveListenBookmark(book.id,{cfi:'local-listen',chapter:'Local',snippet:'local',at:500})
 })
 const restore=policy=>dest.evaluate(async({bytes,policy})=>{
   const {prepareBackup}=await import('/src/services/backup.ts'),prepared=await prepareBackup(new File([Uint8Array.from(bytes)],'test.zip'))
   const preview=prepared.preview,result=await prepared.restore({progressPolicy:policy,applySettings:false})
   return {preview,result}
 },{bytes,policy})
 const kept=await restore('keep-local');assert.equal(kept.preview.newBooks,0);assert.equal(kept.preview.duplicates,2);assert.equal(kept.result.books,0)
 assert.equal((await snapshot()).books.find(b=>b.author==='one').location,'local-one')
 assert.equal((await snapshot()).books.find(b=>b.author==='one').listen,'local-listen')
 await restore('newest');assert.equal((await snapshot()).books.find(b=>b.author==='one').location,'incoming-one');assert.equal((await snapshot()).books.find(b=>b.author==='one').listen,'listen-one')
 await dest.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');const s=await getStorage(),b=(await s.listBooks()).find(b=>b.author==='one');const {useLibrary}=await import('/src/stores/library.ts');await useLibrary().saveProgress(b.id,'future-local',.9)})
 await restore('use-backup');assert.equal((await snapshot()).books.find(b=>b.author==='one').location,'incoming-one')
 assert.equal(await dest.evaluate(async()=>{const {useLibrary}=await import('/src/stores/library.ts');const library=useLibrary();await library.refresh();return library.books.find(b=>b.author==='one').location}),'incoming-one','explicit backup choice must survive the library progress cache')
 assert.ok((await snapshot()).books.every(b=>b.notes===1));assert.equal((await snapshot()).readingSeconds,60)
 // Corrupted portable metadata must be rejected before writing anything.
 const broken={...entries,'bookisland-migration.json':new Uint8Array(entries['bookisland-migration.json'])};broken['bookisland-migration.json'][0]^=1
 const brokenBytes=Array.from(zipSync(broken,{level:0})),fresh=await context(),freshPage=await fresh.newPage();await freshPage.goto(base+'/#/settings',{waitUntil:'networkidle'})
 assert.equal(await freshPage.evaluate(async bytes=>{const {prepareBackup}=await import('/src/services/backup.ts'),{getStorage}=await import('/src/storage/index.ts');let rejected=false;try{await prepareBackup(new File([Uint8Array.from(bytes)],'broken.zip'))}catch{rejected=true}return rejected&&(await(await getStorage()).listBooks()).length===0},brokenBytes),true)
 // An interrupted per-book write is reported and retry fills only the missing file.
 const partial=await freshPage.evaluate(async bytes=>{
   const {prepareBackup}=await import('/src/services/backup.ts'),{getStorage}=await import('/src/storage/index.ts'),storage=await getStorage(),add=storage.addBook.bind(storage)
   storage.addBook=async(meta,...args)=>{if(meta.author==='two')throw Error('synthetic disk failure');return add(meta,...args)}
   let result;try{result=await(await prepareBackup(new File([Uint8Array.from(bytes)],'test.zip'))).restore()}finally{storage.addBook=add}
   const retry=await(await prepareBackup(new File([Uint8Array.from(bytes)],'test.zip'))).restore()
   const {listReadingLog}=await import('/src/services/readingLog.ts');return {failed:result.failedBooks.length,first:result.books,retry:retry.books,total:(await storage.listBooks()).length,seconds:(await listReadingLog()).reduce((s,r)=>s+r.seconds,0)}
 },bytes)
 assert.deepEqual(partial,{failed:1,first:1,retry:1,total:2,seconds:60})
 await fresh.close();await target.close();await source.close()
 console.log((mobile?'Mobile':'Desktop')+' migration passed: preview/cancel, private data exclusion, same-name different files, hash deduplication, progress choices, listening ID remapping, settings, corruption and partial-failure retry.')
} finally {
 await browser?.close()
 try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}
 await rm(temp,{recursive:true,force:true})
}
