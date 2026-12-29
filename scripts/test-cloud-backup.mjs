import test from 'node:test'
import assert from 'node:assert/strict'
import {createCloudBackupRemote} from '../src/services/cloudBackupRemote.ts'
import {BACKUP_ROOT,migrateBackupConnections,saveBackupConnection,backupUsesSync,resolveBackupConnection,backupPreferences,createDueBackupRunner,directFiles,parseSnapshot,sha256Blob,oldSnapshots} from '../src/services/cloudBackupCore.ts'
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',BASE='https://dav.example.test/root'
const summary={books:2,omitted:1,excludedPrivate:1}
const makeResponse=(status,body='')=>({status,text:async()=>typeof body==='string'?body:await body.text(),blob:async()=>body instanceof Blob?body:new Blob([body])})
function server(){
 const files=new Map(),dirs=new Set(),calls=[],fault={zipStatus:0,manifestStatus:0,deleteStatus:0,zipResponseLost:false,manifestResponseLost:false,corrupt:false,manifestCorrupt:false}
 const http=async(url,req)=>{
  calls.push({url,method:req.method,body:req.body})
  if(req.method==='MKCOL'){const old=dirs.has(url);dirs.add(url);return makeResponse(old?405:201)}
  if(req.method==='PROPFIND'){
   const names=[...files.keys()].filter(p=>p.startsWith(url)&&!p.slice(url.length).includes('/'))
   return makeResponse(207,'<d:multistatus xmlns:d="DAV:">'+names.map(p=>'<d:response><d:href>'+new URL(p).pathname+'</d:href></d:response>').join('')+'</d:multistatus>')
  }
  if(req.method==='PUT'){
   const status=url.endsWith('.okf.zip')?fault.zipStatus:url.endsWith('.json')&&!url.endsWith('.device.json')?fault.manifestStatus:0
   if(status)return makeResponse(status)
   if(req.headers?.['if-none-match']==='*'&&files.has(url))return makeResponse(412)
   files.set(url,typeof req.body==='string'?req.body:req.body)
   if(url.endsWith('.okf.zip')&&fault.zipResponseLost)throw Error('lost ZIP response after write')
   if(url.endsWith('.json')&&!url.endsWith('.device.json')&&fault.manifestResponseLost)throw Error('lost manifest response after write')
   if(url.endsWith('.json')&&!url.endsWith('.device.json'))fault.cancelManifest?.abort()
   return makeResponse(201)
  }
  if(req.method==='GET'){
   if(!files.has(url))return makeResponse(404)
   if(url.endsWith('.okf.zip')&&fault.corrupt)return makeResponse(200,new Blob(['corrupt']))
   if(url.endsWith('.json')&&!url.endsWith('.device.json')&&fault.manifestCorrupt)return makeResponse(200,'{}')
   return makeResponse(200,files.get(url))
  }
  if(req.method==='DELETE'){if(fault.deleteStatus)return makeResponse(fault.deleteStatus);files.delete(url);return makeResponse(204)}
  throw Error(req.method)
 }
 let time=1800000000000,seq=1
 const remote=extra=>createCloudBackupRemote({url:BASE,user:'test',pass:'synthetic'},{http,now:()=>time++,uuid:()=>String(seq++).padStart(8,'0')+'-0000-4000-8000-000000000000',...extra})
 return {files,calls,fault,remote}
}
async function artifact(){const body=new Blob(['test archive bytes']);return {body,size:body.size,sha256:await sha256Blob(body),dispose:async()=>{}}}
const device=id=>({id,name:'Test device'})
const copyKeys=s=>[...s.files.keys()].filter(p=>!p.endsWith('.device.json')).sort()

test('auto-backup preferences are opt-in and malformed retention/intervals fall back safely',()=>{
 assert.deepEqual(backupPreferences(null),{enabled:false,intervalHours:24,keep:3})
 assert.deepEqual(backupPreferences({enabled:'yes',keep:-1,intervalHours:0}),{enabled:false,intervalHours:24,keep:3})
 assert.deepEqual(backupPreferences({enabled:true,keep:5,intervalHours:6}),{enabled:true,intervalHours:6,keep:5})
})
test('listing only accepts direct children of the requested WebDAV collection',()=>{
 const root=BASE+'/'+BACKUP_ROOT
 const xml='<d:href>'+root+A+'.device.json</d:href><href>https://evil.test/'+A+'.device.json</href><href>'+root+'../evil.json</href><href>'+root+'nested/evil.json</href><href>'+root+'encoded%2Fchild.json</href>'
 assert.deepEqual(directFiles(xml,root),[A+'.device.json'])
})
test('publish verifies bytes and manifest before pruning only this device; history spans devices',async()=>{
 const s=server(),r=s.remote(),a=await artifact()
 const foreign=await r.publish(a,device(B),summary,2)
 const one=await r.publish(a,device(A),summary,2),two=await r.publish(a,device(A),summary,2),three=await r.publish(a,device(A),summary,2)
 const history=await r.list();assert.equal(history.items.length,3)
 assert.ok(s.files.has(BASE+'/'+BACKUP_ROOT+B+'/'+foreign.record.file))
 assert.ok(!s.files.has(BASE+'/'+BACKUP_ROOT+A+'/'+one.record.file))
 assert.ok(s.files.has(BASE+'/'+BACKUP_ROOT+A+'/'+two.record.file));assert.ok(s.files.has(BASE+'/'+BACKUP_ROOT+A+'/'+three.record.file))
 const firstDelete=s.calls.findIndex(c=>c.method==='DELETE'),verifyBefore=s.calls.slice(0,firstDelete).some(c=>c.method==='GET'&&c.url.endsWith(three.record.file))
 assert.equal(verifyBefore,true);assert.ok(s.calls.filter(c=>c.method==='DELETE').every(c=>c.url.startsWith(BASE+'/'+BACKUP_ROOT+A+'/')))
})
test('corrupt read-back fails without pruning older snapshots',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,1);const before=copyKeys(s)
 s.fault.corrupt=true;await assert.rejects(r.publish(a,device(A),summary,1),e=>e.code==='integrity')
 assert.deepEqual(copyKeys(s),before)
})
test('upload quota failure preserves all existing copies',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,2);const before=copyKeys(s)
 s.fault.zipStatus=507;await assert.rejects(r.publish(a,device(A),summary,1),e=>e.code==='space');assert.deepEqual(copyKeys(s),before)
})
test('If-None-Match collision never deletes the pre-existing archive or manifest',async()=>{
 const s=server(),r=s.remote({now:()=>1800000000000,uuid:()=>A}),a=await artifact();await r.publish(a,device(A),summary,1);const before=copyKeys(s),deletes=s.calls.filter(c=>c.method==='DELETE').length
 await assert.rejects(r.publish(a,device(A),summary,1),e=>e.code==='http'&&e.status===412)
 assert.deepEqual(copyKeys(s),before);assert.equal(s.calls.filter(c=>c.method==='DELETE').length,deletes)
})
test('failed manifest commit cleans only the new uncommitted upload',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,2);const before=copyKeys(s)
 s.fault.manifestStatus=507;await assert.rejects(r.publish(a,device(A),summary,1));assert.deepEqual(copyKeys(s),before)
})
test('pruning failure still reports a verified new backup and retains old copies',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,2);s.fault.deleteStatus=403
 const got=await r.publish(a,device(A),summary,1);assert.ok(got.warnings.length);assert.equal((await r.list()).items.length,2)
})
test('a forged file path is rejected before any download request',async()=>{
 const s=server(),r=s.remote(),got=await r.publish(await artifact(),device(A),summary,2),count=s.calls.length
 await assert.rejects(r.download({...got.record,file:'../private.txt'}),e=>e.code==='integrity');assert.equal(s.calls.length,count)
 assert.equal(parseSnapshot({...got.record,deviceId:B},A,got.record.id),null)
})
test('restore always verifies size and digest even for a previously published record',async()=>{
 const s=server(),r=s.remote(),got=await r.publish(await artifact(),device(A),summary,2)
 const downloaded=await r.download(got.record);assert.ok(downloaded.file);s.fault.corrupt=true
 await assert.rejects(r.download(got.record),e=>e.code==='integrity')
})
test('native verification adapter disposes its temporary download and receives the scoped archive URL',async()=>{
 const s=server(),a=await artifact(),urls=[];let disposed=0
 const r=s.remote({download:async url=>{urls.push(url);return {bytes:a.size,sha256:a.sha256,path:'synthetic-temp.zip',dispose:async()=>{disposed++}}}})
 const got=await r.publish(a,device(A),summary,3)
 assert.deepEqual(urls,[BASE+'/'+BACKUP_ROOT+A+'/'+got.record.file]);assert.equal(disposed,1)
})
test('aborting before manifest publication preserves old backups',async()=>{
 const s=server(),a=await artifact();await s.remote().publish(a,device(A),summary,3);const before=copyKeys(s),ctrl=new AbortController()
 const r=s.remote({uuid:()=>B,download:async()=>{ctrl.abort();return {bytes:a.size,sha256:a.sha256,dispose:async()=>{}}}})
 await assert.rejects(r.publish(a,device(A),summary,1,ctrl.signal),e=>e.code==='cancelled');assert.deepEqual(copyKeys(s),before)
})
test('metadata deadline reports timeout without unbounded wait',async()=>{
 const r=createCloudBackupRemote({url:BASE,user:'u',pass:'synthetic'},{http:async()=>new Promise(()=>{}),timeoutMs:5})
 await assert.rejects(r.list(),e=>e.code==='timeout')
})
test('scheduler is disabled by default, serializes attempts, honors interval and retry backoff',async()=>{
 let now=1000,enabled=false,busy=false,last=0,retry=0,calls=0,release
 const tick=createDueBackupRunner({now:()=>now,enabled:()=>enabled,hours:()=>1,lastSuccess:()=>last,retryAt:()=>retry,busy:()=>busy,run:async()=>{calls++;await new Promise(r=>release=r);last=now}})
 assert.equal(await tick(),false);enabled=true;const first=tick();assert.equal(calls,1);assert.equal(await tick(),false);release();await first
 assert.equal(await tick(),false);now+=3600000;busy=true;assert.equal(await tick(),false);busy=false;retry=now+1000;assert.equal(await tick(),false);now=retry
 const second=tick();release();await second;assert.equal(calls,2)
})

test('DAV numeric XML entities are decoded before checking collection boundaries',()=>{
 assert.deepEqual(directFiles('<d:href>/root/BookIsland/backups/v1/&#97;.json</d:href><d:href>/root/BookIsland/backups/v1/&#x2e;&#x2e;/secret</d:href>',BASE+'/'+BACKUP_ROOT),['a.json'])
})
test('authentication errors and malformed targets are reported without exposing credentials',async()=>{
 for(const status of [401,403]){
  const r=createCloudBackupRemote({url:BASE,user:'u',pass:'synthetic'},{http:async()=>({status,text:async()=>'',blob:async()=>new Blob()})})
  await assert.rejects(r.list(),e=>e.code==='auth'&&e.status===status&&!e.message.includes('synthetic'))
 }
 for(const url of ['file:///private','https://user:secret@example.test/','https://example.test/?token=secret'])assert.throws(()=>createCloudBackupRemote({url,user:'u',pass:'synthetic'}),e=>e.code==='config')
})

test('new backup profiles follow the connected drive; existing independent destinations remain independent',()=>{
 assert.equal(backupUsesSync({}),true)
 assert.equal(backupUsesSync({url:'https://old.example.test/'}),false)
 assert.equal(backupUsesSync({url:'https://old.example.test/',useSync:true}),true)
 const settings={webdavUrl:' https://sync.example.test/ ',webdavUser:' reader ',webdavPass:'sync-secret',webdavProvider:'other',cloudBackup:{url:'https://old.example.test/',user:'old',pass:'old-secret',provider:'other'}}
 assert.equal(resolveBackupConnection(settings).url,'https://old.example.test/')
 settings.cloudBackup.useSync=true
 assert.deepEqual(resolveBackupConnection(settings),{url:'https://sync.example.test/',user:'reader',pass:'sync-secret',provider:'other'})
 settings.webdavPass='new-secret';assert.equal(resolveBackupConnection(settings).pass,'new-secret')
 settings.webdavUrl='';assert.equal(resolveBackupConnection(settings).url,'')
 settings.cloudBackup.useSync=false;assert.equal(resolveBackupConnection(settings).url,'https://old.example.test/')
})

test('connection migration preserves independent target and credentials, merges identical records and never falls back from a missing reference',()=>{
 const state={webdavUrl:'https://main.example/',webdavUser:'main',webdavPass:'main-secret',webdavProvider:'other',backupConnections:[],cloudBackup:{useSync:false,enabled:true,url:'https://archive.example/',user:'archive',pass:'archive-secret',provider:'other'}}
 const migrated=migrateBackupConnections(state),next={...state,...migrated}
 assert.equal(next.cloudBackup.enabled,true);assert.equal(next.cloudBackup.pass,'');assert.equal(next.backupConnections.length,1)
 assert.equal(resolveBackupConnection(next).pass,'archive-secret');assert.equal(resolveBackupConnection(next).url,'https://archive.example/')
 assert.deepEqual(migrateBackupConnections(next),migrated)
 next.backupConnections.push({...next.backupConnections[0],id:'duplicate'})
 next.cloudBackup.connectionId='duplicate';const dedup={...next,...migrateBackupConnections(next)};assert.equal(dedup.backupConnections.length,1);assert.equal(resolveBackupConnection(dedup).url,'https://archive.example/')
 dedup.backupConnections=[];assert.equal(resolveBackupConnection(dedup).url,'')
 const same={...state,cloudBackup:{...state.cloudBackup,url:state.webdavUrl,user:state.webdavUser,pass:state.webdavPass}}
 const unified=migrateBackupConnections(same);assert.equal(unified.cloudBackup.useSync,true);assert.equal(unified.backupConnections.length,0)
 const profiles={backupConnections:[]};const input={name:'Backup',url:'https://archive.example/',user:'a',pass:'secret',provider:'other'}
 assert.equal(saveBackupConnection(profiles,input),saveBackupConnection(profiles,{...input,url:'https://archive.example'}));assert.equal(profiles.backupConnections.length,1)
})

test('lost ZIP response is reconciled using verified bytes before publishing',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,3)
 s.fault.zipResponseLost=true
 const result=await r.publish(a,device(A),summary,3)
 assert.equal((await r.list()).items.length,2)
 const downloaded=await r.download(result.record);assert.equal(downloaded.sha256,a.sha256)
 assert.equal(copyKeys(s).length,4)
})
test('lost manifest response adopts a complete verified snapshot without pruning history',async()=>{
 const s=server(),r=s.remote(),a=await artifact();await r.publish(a,device(A),summary,3)
 s.fault.manifestResponseLost=true
 const result=await r.publish(a,device(A),summary,1)
 assert.equal((await r.list()).items.length,2)
 const downloaded=await r.download(result.record);assert.equal(downloaded.sha256,a.sha256)
 assert.equal(s.calls.filter(c=>c.method==='DELETE').length,0)
})
test('failed manifest removal cannot delete the archive referenced by it',async()=>{
 const s=server(),r=s.remote(),a=await artifact();s.fault.manifestCorrupt=true;s.fault.deleteStatus=503
 await assert.rejects(r.publish(a,device(A),summary,3))
 assert.equal(copyKeys(s).filter(k=>k.endsWith('.okf.zip')).length,1)
 assert.equal(copyKeys(s).filter(k=>k.endsWith('.json')).length,1)
})

test('cancellation after manifest write keeps the referenced archive intact',async()=>{
 const s=server(),r=s.remote(),a=await artifact(),ctrl=new AbortController();s.fault.cancelManifest=ctrl
 await assert.rejects(r.publish(a,device(A),summary,3,ctrl.signal),e=>e.code==='cancelled')
 assert.equal(copyKeys(s).filter(k=>k.endsWith('.okf.zip')).length,1)
 assert.equal(copyKeys(s).filter(k=>k.endsWith('.json')).length,1)
 const history=await r.list();assert.equal(history.items.length,1)
 await r.download(history.items[0])
})
