import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
const state = globalThis.__settingsTest = { opened: [], copied: [], exports: 0, requests: [], copy: true }
const data = code => 'data:text/javascript,' + encodeURIComponent(code)
const hook = registerHooks({ resolve(specifier, context, next) {
  const parent = context.parentURL || ''
  if (specifier === '@tauri-apps/plugin-opener') return { url: data('export const openUrl=async url=>globalThis.__settingsTest.opened.push(url)'), shortCircuit: true }
  if (parent.endsWith('/feedback.ts')) {
    const stubs = {
      '../i18n': 'export const t=k=>k',
      './diagnostics': 'export const diagnosticsEnv=async()=>({version:"2.13.0",platform:"Windows"});export const exportDiagnostics=async()=>{globalThis.__settingsTest.exports++;return true}',
      './updater': 'export const copyLink=async text=>{globalThis.__settingsTest.copied.push(text);return globalThis.__settingsTest.copy}',
    }
    if (stubs[specifier]) return { url: data(stubs[specifier]), shortCircuit: true }
  }
  if (parent.endsWith('/aboutLinksLoad.ts') && specifier === './net') return {url:data('export const fetchRemote=(...args)=>globalThis.__settingsTest.fetch(...args)'),shortCircuit:true}
  if (parent.endsWith('.ts') && specifier.startsWith('.') && !/\.\w+$/.test(specifier)) return next(new URL(specifier+'.ts',parent).href,context)
  return next(specifier,context)
}})
const { openExternal } = await import('../src/services/externalLinks.ts')
const { sendFeedback, defaultFeedbackContact } = await import('../src/services/feedback.ts')
const { loadPlatformDownloads } = await import('../src/services/aboutLinksLoad.ts')
const { parsePlatformReleases } = await import('../src/services/aboutLinks.ts')
const BASE='https://github.com/Bexori/BookIsland/releases/download/'
const release=(base=BASE)=>({tag_name:'v3.0.0',assets:[{name:'BookIsland_3.0.0_x64-setup.exe',browser_download_url:base+'v3.0.0/BookIsland_3.0.0_x64-setup.exe',size:100},{name:'SHA256SUMS',browser_download_url:base+'v3.0.0/SHA256SUMS',size:20}]})
function reset(){state.opened=[];state.copied=[];state.exports=0;state.requests=[];state.copy=true;globalThis.window={__TAURI_INTERNALS__:{}};const values=new Map();globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};state.fetch=async url=>{state.requests.push(url);return{ok:true,status:200,json:async()=>[release()]}}}

test('ordinary project, Issues and documentation links open independently of updater policy',async()=>{reset();for(const url of ['https://github.com/Bexori/BookIsland','https://github.com/Bexori/BookIsland/issues','https://github.com/Bexori/BookIsland/blob/main/LICENSE'])await openExternal(url);assert.equal(state.opened.length,3)})
test('ordinary link opener rejects script/file URLs and embedded credentials',async()=>{reset();for(const url of ['javascript:alert(1)','file:///C:/secret','data:text/html,x','https://user:pass@example.com'])await assert.rejects(openExternal(url));assert.deepEqual(state.opened,[])})
test('About parser accepts own packages and rejects original-project assets',()=>{assert.equal(parsePlatformReleases([release()],'github','Bexori/BookIsland').length,1);assert.deepEqual(parsePlatformReleases([release('https://github.com/yzfly/LightRead/releases/download/')],'github','Bexori/BookIsland'),[])})
test('About loader requests only personal GitHub and ignores old cache',async()=>{reset();localStorage.setItem('bookisland-about-downloads',JSON.stringify({at:Date.now(),value:{items:[{platform:'ios'}]}}));const result=await loadPlatformDownloads();assert.equal(result.items.length,1);assert.equal(result.items[0].platform,'windows');assert.equal(state.requests.length,1);assert.match(state.requests[0],/repos\/Bexori\/BookIsland\/releases/);assert.ok(result.items.every(i=>i.packages.every(p=>p.url.startsWith(BASE))))})
test('unpublished repository has empty downloads without mirror fallback',async()=>{reset();state.fetch=async url=>{state.requests.push(url);return{ok:false,status:404}};assert.deepEqual((await loadPlatformDownloads()).items,[]);assert.equal(state.requests.length,1)})
test('offline personal downloads do not contact upstream or mirror',async()=>{reset();state.fetch=async url=>{state.requests.push(url);throw Error('offline')};await assert.rejects(loadPlatformDownloads());assert.equal(state.requests.length,1);assert.ok(state.requests.every(url=>url.includes('/Bexori/BookIsland/')))})
test('feedback copies text and opens own Issues without exporting logs by default',async()=>{reset();assert.equal(defaultFeedbackContact(),'');await sendFeedback({kind:'bug',text:'Test issue',contact:'',includeLogs:false});assert.equal(state.copied.length,1);assert.match(state.copied[0],/Test issue/);assert.match(state.copied[0],/2.13.0/);assert.equal(state.exports,0);assert.deepEqual(state.requests,[]);assert.deepEqual(state.opened,['https://github.com/Bexori/BookIsland/issues/new'])})
test('optional logs export locally; failed copy does not open an issue',async()=>{reset();await sendFeedback({kind:'feature',text:'Feature',contact:'',includeLogs:true});assert.equal(state.exports,1);state.copy=false;state.opened=[];await assert.rejects(sendFeedback({kind:'bug',text:'Retry',contact:'',includeLogs:false}));assert.deepEqual(state.opened,[])})
test('personal settings labels exist in all language/platform dictionaries',async()=>{for(const p of ['../src/i18n/zh.ts','../src/i18n/en.ts','../src/mobile/i18n/zh.ts','../src/mobile/i18n/en.ts']){const {default:dict}=await import(p);for(const key of ['common.loading','feedback.copyFailed','settings.downloadsEmpty','settings.projectHome','settings.maintainer','settings.upstream','settings.privacy','settings.privacySummary','settings.manualOrigin','account.serviceNotice','settings.usageStatsLabel','settings.usageStatsNotice'])assert.ok(dict[key],p+': '+key)}})
test('settings UI does not request community data or append upstream TestFlight',()=>{const about=readFileSync(new URL('../src/components/settings/AboutLinks.vue',import.meta.url),'utf8');assert.doesNotMatch(about,/loadCommunity|iosDownload|AUTHOR_WECHAT|MIRROR_RELEASES_URL/);const feedback=readFileSync(new URL('../src/services/feedback.ts',import.meta.url),'utf8');assert.doesNotMatch(feedback,/accountApiBase|fetch\(|authorization|v1\/feedback/)})
