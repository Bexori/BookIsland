import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {test,beforeEach,after} from 'node:test'
import {createHash} from 'node:crypto'
globalThis.__APP_VERSION__='2.13.0'
globalThis.__APP_ARCH__='x86_64'
const urls=[new URL('../src/services/updater.ts',import.meta.url).href,new URL('../src/mobile/services/updater.ts',import.meta.url).href]
const calls=[],storage=new Map()
let fetcher
globalThis.__personalUpdateFetch=(...args)=>{calls.push(args[0]);return fetcher(...args)}
const hook=registerHooks({resolve(s,c,next){
 if(urls.includes(c.parentURL)){
  let code
  if(s.includes('storage/types'))code='export const isTauri=()=>true'
  else if(s.endsWith('/net'))code='export const fetchRemote=(...args)=>globalThis.__personalUpdateFetch(...args);export const remoteProxy=()=>""'
  else if(s.includes('i18n'))code='export const t=k=>k'
  else if(s.endsWith('/toast'))code='export const toast=()=>{}'
  else if(s.includes('iosShell'))code='export const isIosApp=()=>false'
  if(code)return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(code)}
 }
 return next(s,c)
}})
const updaters=await Promise.all(urls.map(u=>import(u)))
after(()=>hook.deregister())
const base='https://github.com/Bexori/BookIsland/releases'
const old='https://github.com/yzfly/LightRead/releases'
const mirror='https://gitcode.com/langgpt/LightRead/releases'
beforeEach(()=>{
 calls.length=0;storage.clear()
 fetcher=async()=>new Response('[]',{status:404})
 globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}
 Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}})
 globalThis.document=Object.assign(new EventTarget(),{visibilityState:'visible'})
 globalThis.window=new EventTarget()
 delete globalThis.BookIslandUpdater
})
for(const [index,u]of updaters.entries()){
 const label=index?'Android':'desktop'
 const tag=index?'app-v2.14.0':'v2.14.0'
 const name=index?'BookIsland_app-v2.14.0_android_arm64.apk':'BookIsland_2.14.0_x64-setup.exe'
 const ownAsset={name,browser_download_url:base+'/download/'+tag+'/'+name,size:100}
 const release={tag_name:tag,html_url:old+'/tag/v99.0.0',assets:[ownAsset,{name:'SHA256SUMS',browser_download_url:base+'/download/'+tag+'/SHA256SUMS',size:100}]}
 test(label+': no published release returns no update without contacting upstream',async()=>{
  const info=await u.checkUpdate(true)
  assert.equal(info.hasUpdate,false);assert.deepEqual(info.assets,[])
  assert.ok(calls.length>0);assert.ok(calls.every(x=>x.startsWith('https://api.github.com/repos/Bexori/BookIsland/')))
 })
 test(label+': valid personal release is offered with a personal page URL',async()=>{
  fetcher=async()=>new Response(JSON.stringify(index?[release]:release))
  const info=await u.checkUpdate(true)
  assert.equal(info.hasUpdate,true);assert.equal(info.version,'2.14.0')
  assert.equal(info.pageUrl,base+'/tag/'+tag)
  assert.ok(info.assets.every(a=>a.url.startsWith(base+'/download/')))
 })
 test(label+': old metadata and mirror preference never reappear',async()=>{
  storage.set(index?'bookisland-mobile-update-check':'bookisland-update-check',JSON.stringify({at:Date.now(),info:{version:'99.0.0',hasUpdate:true,pageUrl:old,assets:[]}}))
  storage.set('bookisland-update-source',JSON.stringify({at:Date.now(),source:'gitcode'}))
  const info=await u.checkUpdate()
  assert.equal(info.hasUpdate,false);assert.equal(u.githubUnreachable(),false)
  assert.equal(u.mirrorLinkFor(base),null);assert.equal(u.parseMirrorReleases([release]),null)
 })
 test(label+': failed personal requests never fall back to an upstream mirror',async()=>{
  fetcher=async()=>{throw new Error('offline')}
  await assert.rejects(u.checkUpdate(true),/offline/)
  assert.equal(calls.length,2)
  assert.ok(calls.every(x=>x.includes('/Bexori/BookIsland/')))
 })
 test(label+': old author and mirror download links are rejected before network access',async()=>{
  for(const foreign of [old,mirror,'https://example.com/releases']){
   const url=foreign+'/download/v2.14.0/file.apk'
   assert.equal(u.parseReleaseDownloadUrl(url),null)
   assert.throws(()=>u.downloadPlan(url))
   await assert.rejects(u.downloadVerified(url,()=>{}))
   await assert.rejects(u.openDownload(url))
  }
  assert.equal(calls.length,0)
  assert.ok(u.downloadPlan(ownAsset.browser_download_url).every(s=>s.source==='github'&&s.url===ownAsset.browser_download_url))
 })
 test(label+': foreign assets in otherwise personal metadata cannot trigger an update',async()=>{
  const bad={...release,assets:release.assets.map(a=>({...a,browser_download_url:a.browser_download_url.replace(base,old)}))}
  fetcher=async()=>new Response(JSON.stringify(index?[bad]:bad))
  assert.equal((await u.checkUpdate(true)).hasUpdate,false)
 })
 test(label+': old pending APK installation is not resumed',async()=>{
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:'Android 14'}})
  let installed=0
  globalThis.BookIslandUpdater={canInstall:()=>true,install:()=>{installed++;return 'ok'},openInstallPermission(){}}
  storage.set('bookisland-update-pending-install',JSON.stringify({path:'old-author.apk',at:Date.now()}))
  const stop=await u.resumePendingInstall();await new Promise(r=>setImmediate(r));if(stop)stop()
  assert.equal(installed,0)
 })
 test(label+': personal installers require a checksum manifest',async()=>{
  fetcher=async()=>new Response('missing',{status:404})
  await assert.rejects(u.downloadVerified(ownAsset.browser_download_url,()=>{}))
 })
 test(label+': checksum download uses only the personal repository',async()=>{
  const bytes=new TextEncoder().encode('personal installer')
  const hash=createHash('sha256').update(bytes).digest('hex')
  fetcher=async url=>url.endsWith('SHA256SUMS')?new Response(hash+'  '+name+'\n'):new Response(bytes)
  assert.deepEqual(await u.downloadVerified(ownAsset.browser_download_url,()=>{}),bytes)
  assert.ok(calls.every(x=>x.startsWith(base+'/download/')))
 })
}
