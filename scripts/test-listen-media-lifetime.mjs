import assert from 'node:assert/strict'
import {test} from 'node:test'
import {registerHooks} from 'node:module'
const stub=code=>'data:text/javascript,'+encodeURIComponent(code)
const original=Object.getOwnPropertyDescriptor(globalThis,'navigator')
Object.defineProperty(globalThis,'navigator',{value:{mediaSession:{setActionHandler(){}}},configurable:true})
registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/src/services/listenMediaBridge.ts')){
 if(specifier==='./audioQueue')return {url:stub('export const pumpListenTimers=()=>{}'),shortCircuit:true}
 if(specifier==='./systemMediaControls')return {url:stub('export const nativeMediaControls=()=>false;export const syncMediaControls=async()=>{};export const onMediaControlsButton=async()=>()=>{}'),shortCircuit:true}
}return next(specifier,context)}})
const {listenMediaBridge}=await import('../src/services/listenMediaBridge.ts')
test('closing the media bridge releases its background callback and stale pumps cannot retain a session',()=>{
 let samples=0;const bridge=listenMediaBridge(()=>{},()=>samples++),pump=globalThis.__bookislandListenPump
 pump();assert.equal(samples,1);bridge.close();assert.equal(globalThis.__bookislandListenPump,undefined)
 pump();assert.equal(samples,1);bridge.close()
 if(original)Object.defineProperty(globalThis,'navigator',original);else delete globalThis.navigator
})
