import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const source = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8')
const data = s => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64')
const compile = (p, imports = {}) => {
  let code = ts.transpileModule(source(p), {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
  for (const [name, url] of Object.entries(imports)) code = code.replaceAll("'"+name+"'", "'"+url+"'").replaceAll('"'+name+'"', '"'+url+'"')
  return data(code)
}
const policyURL = compile('src/services/servicePolicy.ts')
const policy = await import(policyURL)
const onlineURL = compile('src/services/onlineServices.ts', {'./servicePolicy.ts':policyURL})
const online = await import(onlineURL)

test('public services are unavailable by default; endpoint validation rejects old services and embedded credentials', () => {
  assert.equal(online.ACCOUNT_SERVICE_URL, '')
  assert.equal(online.TRIAL_SERVICE_URL, '')
  assert.equal(online.AMBIENT_SERVICE_URL, '')
  for (const url of ['', 'https://sync.jiangshu.ai', 'https://lightread-ai.jiangshu.ai/v1', 'https://u:p@sync.example.test', 'http://sync.example.test', 'https://sync.example.test?token=x', 'https://sync.example.test#x']) assert.equal(policy.serviceUrl(url), '', url)
  assert.equal(policy.serviceUrl('https://sync.example.test/v1/'), 'https://sync.example.test/v1')
  assert.equal(policy.serviceUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787')
  assert.throws(() => policy.assertIndependentService('https://lightread-assets.jiangshu.ai/ambient/v1/a.ogg'))
  assert.doesNotThrow(() => policy.assertIndependentService('https://api.example.test/v1'))
})

test('new storage and native identity agree; build tools have no inherited signing defaults', () => {
  const c=JSON.parse(source('src-tauri/tauri.conf.json'))
  assert.equal(c.identifier, 'com.bexori.bookisland')
  assert.equal(c.bundle.publisher, 'Bexori')
  assert.match(source('src-tauri/android/MainActivity.kt'), /^package com.bexori.bookisland/m)
  assert.match(source('src/storage/tauri.ts'), /sqlite:bookisland.db/)
  assert.doesNotMatch(source('src/storage/tauri.ts'), /lightread.db/)
  assert.match(source('src/storage/dexie.ts'), /super\('bookisland'\)/)
  assert.match(source('src/stores/settings.ts'), /STORAGE_KEY = 'bookisland-settings'/)
  assert.doesNotMatch(source('scripts/build-ios.mjs'), /3HNKBKJ59V|\|\| 'LightRead App Store'/)
  assert.match(source('scripts/build-android.mjs'), /BOOKISLAND_ANDROID_KEYSTORE/)
  assert.doesNotMatch(source('scripts/build-android.mjs'), /\.config\/lightread/)
})

test('account login cannot call a missing or original service and ignores old local credentials', async t => {
  const previous=globalThis.localStorage, map=new Map([['lightread-account',JSON.stringify({token:'old-secret',account:{id:'old',email:'old@example.test',createdAt:1}})]])
  globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  t.after(()=>{globalThis.localStorage=previous;delete globalThis.__bookislandIdentityCalls})
  globalThis.__bookislandIdentityCalls=[]
  const m=await import(compile('src/services/account.ts',{
    'vue':data('export const reactive=x=>x'), './onlineServices.ts':onlineURL,'./servicePolicy.ts':policyURL,
    '../i18n/index.ts':data('export const t=k=>k'),
    './sync/accountRemote.ts':data('export const accountRequest=async(base,req)=>{globalThis.__bookislandIdentityCalls.push(base);return null};export const isAccountUnauthorized=()=>false'),
    './sync/shared.ts':data('export const deviceName=()=>"test";export const waitForSync=async()=>{}')
  }))
  assert.equal(m.accountState.token,'')
  assert.equal(m.isLoggedIn(),false)
  await assert.rejects(m.requestLoginCode('me@example.test'),/services.unavailable/)
  map.set('bookisland-sync-api','https://sync.jiangshu.ai')
  assert.equal(m.accountApiBase(),'')
  await assert.rejects(m.requestLoginCode('me@example.test'))
  assert.deepEqual(globalThis.__bookislandIdentityCalls,[])
  map.set('bookisland-sync-api','https://sync.example.test')
  await m.requestLoginCode('me@example.test')
  assert.deepEqual(globalThis.__bookislandIdentityCalls,['https://sync.example.test'])
})

test('network boundary rejects original hosting before any fetch and still allows user endpoints', async t => {
  const oldFetch=globalThis.fetch,calls=[]
  globalThis.fetch=async url=>{calls.push(url);return new Response('ok')}
  t.after(()=>{globalThis.fetch=oldFetch})
  const net=await import(compile('src/services/net.ts',{
    './servicePolicy.ts':policyURL,'../storage/types':data('export const isTauri=()=>false'),
    '../stores/settings':data('export const useSettings=()=>({corsProxy:"",httpProxy:""})'),
    './account':data('export const accountApiBase=()=>""'), './webdavProviders':data('export const webdavRelayUrl=()=>null'),
    '../i18n':data('export const t=k=>k'), './remoteUserAgent':data('export const BROWSER_USER_AGENT="test";export const remoteUserAgent=()=>"test"')
  }))
  await assert.rejects(net.fetchRemote('https://sync.jiangshu.ai/v1/ping'))
  assert.deepEqual(calls,[])
  await net.fetchRemote('https://api.example.test/v1')
  assert.deepEqual(calls,['https://api.example.test/v1'])
})

test('recording packs cannot download while hosting is unconfigured', async () => {
  const manifestURL=compile('src/services/ambient/manifest.ts')
  const pack=await import(compile('src/services/ambient/pack.ts', {'../onlineServices.ts':onlineURL,'../servicePolicy.ts':policyURL,'./manifest.ts':manifestURL}))
  assert.equal(pack.getManifest().items.length,0)
  assert.equal(await pack.refreshManifest(),false)
})


test('user-configured AI still works without public AI and sends no shared-service device ID', async t => {
  const state={aiProvider:'custom',aiBaseUrl:'',aiModel:'',aiApiKey:''},calls=[]
  globalThis.__bookislandAiTest={state,calls}
  t.after(()=>delete globalThis.__bookislandAiTest)
  const ai=await import(compile('src/services/ai.ts',{
    './onlineServices.ts':onlineURL,
    './net':data('export const fetchRemote=async(url,auth,init)=>{globalThis.__bookislandAiTest.calls.push({url,init});return Response.json({choices:[{message:{content:"works"}}]})}'),
    '../stores/settings':data('export const useSettings=()=>globalThis.__bookislandAiTest.state'),
    '../i18n':data('export const t=k=>k'),
    './localChatCore':data('export const LOCAL_AI_PROVIDER="local";export const LOCAL_AI_BASE_URL="local:"'),
    './localLlm':data('export const LOCAL_CHAT_NOT_READY="not-ready";export const localLlm={loaded:true};export const localChatModel=()=>null;export const refreshLocalLlm=async()=>{};export async function* localChat(){}')
  }))
  assert.equal(ai.AI_PROVIDERS.some(p=>p.id==='trial'),false)
  assert.equal(ai.aiConfigured(),false)
  await assert.rejects(async()=>{for await(const x of ai.chatStream([])) void x},/services.aiRequired/)
  Object.assign(state,{aiBaseUrl:'https://ai.example.test/v1',aiModel:'my-model',aiApiKey:'synthetic-test-key'})
  assert.equal(ai.aiConfigured(),true)
  let result='';for await(const chunk of ai.chatStream([{role:'user',content:'sample'}]))result+=chunk
  assert.equal(result,'works');assert.equal(calls.length,1)
  assert.equal(calls[0].url,'https://ai.example.test/v1/chat/completions')
  assert.equal(calls[0].init.headers['x-device-id'],undefined)
})

test('WebDAV has no public relay when no independent account service is configured',async()=>{
  const m=await import(compile('src/services/webdavProviders.ts'))
  assert.equal(m.webdavRelayUrl('https://dav.jianguoyun.com/dav/', ''),null)
})
