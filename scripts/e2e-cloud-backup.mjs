import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {unzipSync,strFromU8} from 'fflate'
import {commandFor} from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=mobile?4222:4221,base='http://127.0.0.1:'+port
const files=new Map(),folders=new Set(['/dav/']),requests=[];let fault=''
const dav=createServer(async(req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Access-Control-Allow-Methods','OPTIONS,PROPFIND,MKCOL,GET,PUT,DELETE');res.setHeader('Access-Control-Allow-Headers','Authorization,Depth,Content-Type,If-None-Match')
 if(req.method==='OPTIONS'){res.writeHead(204).end();return}
 const path=new URL(req.url,'http://test').pathname;requests.push({method:req.method,path})
 if(req.headers.authorization!=='Basic '+Buffer.from('tester:synthetic-password').toString('base64')){res.writeHead(401).end();return}
 if(req.method==='PROPFIND'){
  if(!folders.has(path)){res.writeHead(404).end();return}
  const children=[path,...[...folders,...files.keys()].filter(p=>p!==path&&p.startsWith(path)&&!p.slice(path.length).replace(/\/$/,'').includes('/'))]
  res.writeHead(207,{'Content-Type':'application/xml'}).end('<d:multistatus xmlns:d="DAV:">'+children.map(p=>'<d:response><d:href>'+p+'</d:href><d:propstat><d:prop><d:resourcetype>'+(folders.has(p)?'<d:collection/>':'')+'</d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>').join('')+'</d:multistatus>');return
 }
 if(req.method==='MKCOL'){if(folders.has(path))res.writeHead(405).end();else{folders.add(path);res.writeHead(201).end()}return}
 if(req.method==='PUT'){
  const chunks=[];for await(const b of req)chunks.push(b)
  if(fault==='space'&&path.endsWith('.zip')){res.writeHead(507).end();return}
  if(req.headers['if-none-match']==='*'&&files.has(path)){res.writeHead(412).end();return}
  files.set(path,Buffer.concat(chunks));res.writeHead(201).end();return
 }
 if(req.method==='GET'){const b=files.get(path);if(!b){res.writeHead(404).end();return}res.writeHead(200).end(fault==='corrupt'&&path.endsWith('.zip')?Buffer.from('broken archive'):b);return}
 if(req.method==='DELETE'){const exists=files.delete(path);res.writeHead(exists?204:404).end();return}
 res.writeHead(405).end()
})
await new Promise(r=>dav.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+dav.address().port+'/dav/'
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite startup timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:process.env.BOOKISLAND_TEST_BROWSER||'msedge'})
 async function fresh(independent=true){const c=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1200,height:900}}),p=await c.newPage();await p.goto(base+'/#/settings?page='+(mobile?'data':'sync&dataTab=backup'),{waitUntil:'networkidle'});await p.locator('[data-cloud-shared]').waitFor();await p.locator('[data-backup-destination]').selectOption('cloud');assert.equal(await p.locator('[data-cloud-url]').count(),0);if(independent){await p.locator('[data-cloud-target]').selectOption('false');await p.locator('[data-cloud-url]').waitFor()}return p}
 async function wait(page,predicate,arg){const deadline=Date.now()+30000;while(Date.now()<deadline){if(await page.evaluate(predicate,arg))return;await page.waitForTimeout(100)}throw Error('Cloud backup condition timed out')}
 const p=await fresh()
 assert.equal(requests.filter(r=>r.method==='PUT').length,0)
 await p.evaluate(async()=>{
  const {getStorage}=await import('/src/storage/index.ts'),{useSettings}=await import('/src/stores/settings.ts'),{saveListenBookmark}=await import('/src/services/readAloud.ts'),{recordReading}=await import('/src/services/readingLog.ts')
  const storage=await getStorage();useSettings().aiApiKey='synthetic-api-secret'
  for(const privateBook of [false,true]){const id=await storage.addBook({title:privateBook?'PRIVATE TITLE':'Public book',author:'Test',format:'txt',fileName:privateBook?'private.txt':'public.txt',tags:[],addedAt:1,noSync:privateBook,location:'cfi-test',lastReadAt:1000},new Blob([privateBook?'PRIVATE BODY':'public content']))
   await storage.addAnnotation({bookId:id,kind:'highlight',cfi:'cfi-test',text:privateBook?'PRIVATE NOTE':'public note',color:'yellow',createdAt:10})
   if(privateBook){
    const {createDexieSyncStore}=await import('/src/services/sync/baseline.ts'),{importReadingLogRows}=await import('/src/services/readingLog.ts')
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('PRIVATE BODY'))),b=>b.toString(16).padStart(2,'0')).join(''),cached='a'.repeat(64)
    await createDexieSyncStore().setHash(id,cached)
    await importReadingLogRows([cached,actual].map(hash=>({key:'synthetic-device|2026-12-10|h:'+hash,device:'synthetic-device',day:'2026-12-10',hash,title:'PRIVATE HASH HISTORY',kind:'book',seconds:10,updatedAt:1000})))
   }
   saveListenBookmark(id,{cfi:'cfi-test',chapter:'Chapter',snippet:privateBook?'PRIVATE SNIPPET':'public snippet',at:1000});await recordReading({id,title:privateBook?'PRIVATE TITLE':'Public book'},30,Date.UTC(2026,11,10,12))
  }
 })
 async function configure(page){await page.locator('[data-cloud-provider]').selectOption('other');await page.locator('[data-cloud-url]').fill(url);await page.locator('[data-cloud-user]').fill('tester');await page.locator('[data-cloud-password]').fill('synthetic-password');if(!mobile){await page.locator('[data-drive-check]').click();await page.locator('[data-cloud-save]:not([disabled])').waitFor()}await page.locator('[data-cloud-save]').click();await page.locator('[data-cloud-run]').waitFor({state:'visible'});await wait(page,async()=>{const {useSettings}=await import('/src/stores/settings.ts');return !!useSettings().cloudBackup.connectionId})}
 await configure(p)

 // The unified local-file path uses the same archive/preview workflow without uploading credentials.
 await p.locator('[data-backup-destination]').selectOption('local')
 const [download]=await Promise.all([p.waitForEvent('download'),p.locator('[data-backup-create]').click()])
 const localPath=await download.path(),localBytes=await(await import('node:fs/promises')).readFile(localPath)
 const localEntries=unzipSync(localBytes)
 assert.ok(localEntries['bookisland-migration.json'])
 for(const entry of Object.values(localEntries))assert.equal(strFromU8(entry).includes('synthetic-password'),false)
 const localTarget=await fresh(false)
 await localTarget.locator('[data-restore-source]').selectOption('file')
 const [chooser]=await Promise.all([localTarget.waitForEvent('filechooser'),localTarget.getByRole('button',{name:'导入迁移包',exact:true}).click()])
 await chooser.setFiles(localPath)
 await localTarget.locator('[data-migration-confirm]').waitFor()
 assert.equal(await localTarget.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length}),0)
 await localTarget.locator('[data-migration-confirm]').click();await localTarget.locator('[data-migration-close]').waitFor()
 assert.equal(await localTarget.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length}),2)
 await localTarget.locator('[data-migration-close]').click()
 await p.locator('[data-backup-destination]').selectOption('cloud')
 assert.deepEqual(await p.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');const s=useSettings();return [s.webdavUrl,s.webdavSyncAuto]}),['',false])
 await p.evaluate(async()=>{const {listenSession}=await import('/src/services/listenSession.ts');window.syntheticStops=0;listenSession.controls={stop:()=>{window.syntheticStops++}}})
 const status=()=>p.evaluate(async()=>({... (await import('/src/services/cloudBackup.ts')).cloudBackupState}))
 const settled=page=>wait(page,async()=>{const {cloudBackupState:s}=await import('/src/services/cloudBackup.ts');return !s.running&&s.lastSuccessAt>0&&!s.lastError})
 if(!mobile)await p.locator('.pc-schedule summary').click()
 await p.locator('[data-cloud-keep]').selectOption('1');await p.locator('[data-cloud-enable]').check();await settled(p)
 const manifests=()=>[...files].filter(([path])=>path.endsWith('.json')&&!path.endsWith('.device.json')).map(([path,b])=>({path,...JSON.parse(b)}))
 let records=manifests();assert.equal(records.length,1);assert.equal(records[0].books,1);assert.equal(records[0].excludedPrivate,1)
 assert.equal(await p.evaluate(()=>window.syntheticStops),0)
 assert.equal(await p.evaluate(async()=>{const {acquireBackupActivity}=await import('/src/services/backupActivity.ts'),{runCloudBackup}=await import('/src/services/cloudBackup.ts');const release=acquireBackupActivity('local');try{return await runCloudBackup(false)}finally{release?.()}}),false)
 const device=records[0].deviceId,entries=unzipSync(files.get(records[0].path.replace(/\.json$/,'.okf.zip')))
 for(const b of Object.values(entries)){const text=strFromU8(b);for(const secret of ['PRIVATE TITLE','PRIVATE BODY','PRIVATE NOTE','PRIVATE SNIPPET','PRIVATE HASH HISTORY','synthetic-api-secret','synthetic-password'])assert.equal(text.includes(secret),false,secret)}
 const migration=JSON.parse(strFromU8(entries['bookisland-migration.json']));assert.equal(Object.keys(migration.listening).length,1)
 // Reopening/online catches up an overdue backup; retention only starts after verification.
 const previous=(await status()).lastSuccessAt
 await p.evaluate(async()=>{const {cloudBackupState:s}=await import('/src/services/cloudBackup.ts');s.lastSuccessAt=Date.now()-25*3600000;window.dispatchEvent(new Event('online'))})
 await wait(p,async previous=>{const {cloudBackupState:s}=await import('/src/services/cloudBackup.ts');return !s.running&&s.lastSuccessAt>previous},previous)
 assert.equal(manifests().length,1)
 // Separate browser storage represents a second device with its own retention namespace.
 const other=await fresh();await configure(other);await other.locator('[data-cloud-run]').click();await settled(other)
 assert.equal(manifests().length,2);assert.equal(new Set(manifests().map(r=>r.deviceId)).size,2)
 await p.locator('[data-cloud-run]').click();await settled(p);assert.equal(manifests().length,2)
 // Restore is explicit and preview/cancel is read-only.
 const target=await fresh();await configure(target);await target.locator('[data-restore-source]').selectOption('cloud');await target.locator('[data-cloud-history]').click();await target.locator('[data-cloud-item]').first().waitFor()
 const row=target.locator('[data-cloud-item]').filter({hasText:device.slice(0,8)})
 const count=()=>target.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length})
 await row.locator('[data-cloud-restore]').click();await target.locator('[data-migration-confirm]').waitFor();assert.equal(await count(),0)
 await target.locator('[data-migration-dialog]').getByRole('button',{name:'取消',exact:true}).click();assert.equal(await count(),0)
 await row.locator('[data-cloud-restore]').click();await target.locator('[data-migration-confirm]').click();await target.locator('[data-migration-close]').waitFor();assert.equal(await count(),1)
 assert.deepEqual(await target.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');const s=useSettings();return [s.aiApiKey,s.cloudBackup.enabled]}),['',false])
 await target.locator('[data-migration-close]').click()
 // Failures retain both devices' last verified snapshots and suppress automatic retry until due.
 const good=(await status()).lastSuccessAt,oldPaths=manifests().map(r=>r.path).sort()
 fault='corrupt';await p.locator('[data-cloud-run]').click();await wait(p,async()=>{const {cloudBackupState:s}=await import('/src/services/cloudBackup.ts');return !s.running&&s.lastError==='integrity'})
 assert.equal((await status()).lastSuccessAt,good);assert.deepEqual(manifests().map(r=>r.path).sort(),oldPaths)
 fault='space';await p.locator('[data-cloud-run]').click();await wait(p,async()=>{const {cloudBackupState:s}=await import('/src/services/cloudBackup.ts');return !s.running&&s.lastError==='space'})
 assert.ok((await status()).retryAt>Date.now());const before=requests.filter(r=>r.method==='PUT').length
 await p.evaluate(()=>window.dispatchEvent(new Event('online')));await p.waitForTimeout(300);assert.equal(requests.filter(r=>r.method==='PUT').length,before)
 fault='';await p.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');const s=useSettings();s.backupConnections.find(c=>c.id===s.cloudBackup.connectionId).pass='changed-password'})
 await wait(p,async()=>{const {useSettings}=await import('/src/stores/settings.ts');return !useSettings().cloudBackup.enabled})
 assert.equal(requests.filter(r=>r.method==='PUT').length,before)

 // Shared mode references the main connection, never creates a second credential copy.
 const shared=await fresh(false)
 await shared.evaluate(async url=>{
  const {useSettings}=await import('/src/stores/settings.ts'),{getStorage}=await import('/src/storage/index.ts');const st=useSettings()
  st.webdavSyncAuto=false;st.webdavUrl=url;st.webdavUser='tester';st.webdavPass='synthetic-password'
  await(await getStorage()).addBook({title:'Shared connection',author:'Test',format:'txt',fileName:'shared.txt',tags:[],addedAt:1},new Blob(['shared drive content']))
 },url)
 await shared.locator('[data-cloud-run]:not([disabled])').waitFor()
 assert.equal(await shared.locator('[data-cloud-url]').count(),0)
 assert.equal(await shared.evaluate(async()=>{const{useSettings}=await import('/src/stores/settings.ts');return useSettings().cloudBackup.pass}), '')
 await shared.locator('[data-cloud-run]').click();await settled(shared)
 const sharedDevice=await shared.evaluate(()=>localStorage.getItem('bookisland-cloud-backup-device'))
 assert.ok(manifests().some(r=>r.deviceId===sharedDevice))
 await shared.locator('[data-cloud-enable]').check()
 await shared.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts');useSettings().webdavPass='replacement-secret'})
 await wait(shared,async()=>{const {useSettings}=await import('/src/stores/settings.ts'),{cloudBackupState}=await import('/src/services/cloudBackup.ts');return !useSettings().cloudBackup.enabled&&cloudBackupState.notice==='targetChanged'})
 // Old persisted independent profiles retain their destination on reload.
 await other.evaluate(url=>{const saved=JSON.parse(localStorage.getItem('bookisland-settings'));saved.backupConnections=[];delete saved.cloudBackup.connectionId;delete saved.cloudBackup.useSync;Object.assign(saved.cloudBackup,{enabled:false,url,user:'tester',pass:'synthetic-password',provider:'other'});localStorage.setItem('bookisland-settings',JSON.stringify(saved))},url)
 await other.reload();await other.locator('[data-cloud-target]').waitFor()
 assert.equal(await other.locator('[data-cloud-target]').inputValue(),'false')
 assert.equal(await other.locator('[data-cloud-shared]').count(),0)

 assert.deepEqual(await other.evaluate(async()=>{const {useSettings}=await import('/src/stores/settings.ts'),{cloudBackupConnection}=await import('/src/services/cloudBackup.ts');const st=useSettings();return [st.cloudBackup.pass,st.backupConnections.length,cloudBackupConnection().pass]}),['',1,'synthetic-password'])
 // Removing a local connection never deletes snapshots or silently selects the main drive.
 const beforeDelete=requests.filter(r=>r.method==='DELETE').length,retained=manifests().map(r=>r.path).sort()
 await other.locator('[data-drive-manage]').click()
 await other.locator('[data-drive-manager]').getByRole('button',{name:'删除',exact:true}).click();await other.locator('.confirm-accept').click()
 await wait(other,async()=>{const {useSettings}=await import('/src/stores/settings.ts');return useSettings().backupConnections.length===0})
 assert.equal(requests.filter(r=>r.method==='DELETE').length,beforeDelete);assert.deepEqual(manifests().map(r=>r.path).sort(),retained)
 assert.equal(await other.evaluate(async()=>{const {cloudBackupConfigured}=await import('/src/services/cloudBackup.ts');return cloudBackupConfigured()}),false)

 if(!mobile){
  const main=await fresh(false)
  await main.goto(base+'/#/settings?section=sync',{waitUntil:'networkidle'})
  await main.locator('.dav-provider').last().click()
  await main.locator('#dav-address').fill(url);await main.locator('#dav-user').fill('tester');await main.locator('#dav-pass').fill('synthetic-password')
  await main.locator('.dav-connect').click();await main.locator('.webdav-block .conn-card').waitFor()
  assert.deepEqual(await main.evaluate(async()=>{const{useSettings}=await import('/src/stores/settings.ts'),{syncState}=await import('/src/services/sync/index.ts');return [useSettings().webdavSyncAuto,syncState.running,syncState.lastResult]}),[false,false,null])
 }
 console.log((mobile?'Mobile':'Desktop')+' cloud backup passed: unified local export/import, connection-only save, safe removal, shared connection without duplicate credentials, independent profile reload, target-change pause, opt-in, automatic catch-up, private-data exclusion, retention, device isolation, history, restore preview/cancel/confirm, corruption/quota failure protection, backoff and target-change disable.')
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}await new Promise(r=>dav.close(r))}
