import assert from 'node:assert/strict'
import {test,afterEach} from 'node:test'
import {registerHooks} from 'node:module'
const state={calls:[],claims:[],result:{ok:true},importGate:null,closed:false,finishFail:false,wakes:[]}
globalThis.__wifiTest=state
globalThis.window={BookIslandInsets:{wifiInfo:()=>JSON.stringify({addresses:['192.168.1.8'],freeBytes:123456789})}}
const stub=code=>'data:text/javascript,'+encodeURIComponent(code)
state.invoke=async(cmd,args)=>{
 state.calls.push({cmd,args})
 if(cmd==='wifi_transfer_start'){state.closed=false;return {sessionId:'session',addresses:['http://192.168.1.8:8090'],code:'123456',maxFileBytes:512*1024*1024,expiresMinutes:30}}
 if(cmd==='wifi_transfer_claim')return state.claims.splice(0,1)
 if(cmd==='wifi_transfer_poll'){if(state.closed)throw Error('closed');return []}
 if(cmd==='wifi_transfer_finish'){if(state.finishFail){state.finishFail=false;throw Error('lost acknowledgement')}return true}
 if(cmd==='wifi_transfer_stop'){state.closed=true;return true}
 if(cmd==='wifi_transfer_cleanup')return true
 throw Error(cmd)
}
const modules={
 '@tauri-apps/api/core':stub('export const invoke=(...args)=>globalThis.__wifiTest.invoke(...args)'),
 './importer':stub('export async function importNativeFile(file){globalThis.__wifiTest.imported=file;if(globalThis.__wifiTest.importGate)await globalThis.__wifiTest.importGate;return globalThis.__wifiTest.result}'),
 '../stores/library':stub('export const useLibrary=()=>({refresh:async()=>{globalThis.__wifiTest.refreshed=true}})'),
 './systemBars':stub('export const setKeepScreenOn=async on=>globalThis.__wifiTest.wakes.push(on)'),
}
registerHooks({resolve(specifier,context,next){if(context.parentURL?.endsWith('/src/services/wifiTransfer.ts')&&modules[specifier])return {url:modules[specifier],shortCircuit:true};return next(specifier,context)}})
const {startWifiTransfer,stopWifiTransfer,wifiTransfer}=await import('../src/services/wifiTransfer.ts')
const wait=async condition=>{for(let i=0;i<100;i++){if(condition())return;await new Promise(r=>setTimeout(r,5))}throw Error('timeout')}
afterEach(async()=>{state.importGate=null;await stopWifiTransfer();state.calls=[];state.claims=[];state.wakes=[];state.imported=null;state.finishFail=false;state.result={ok:true}})
test('receiver verifies checksum through native import and acknowledges duplicate without changing existing books',async()=>{
 state.claims=[{id:'one',name:'book.epub',path:'temporary-file',sha256:'expected-sha'}];state.result={ok:true,duplicate:true}
 await startWifiTransfer();await wait(()=>state.calls.some(c=>c.cmd==='wifi_transfer_finish'))
 assert.equal(state.imported.expectedSha256,'expected-sha');assert.equal(state.calls.find(c=>c.cmd==='wifi_transfer_finish').args.status,'duplicate');assert.equal(state.refreshed,true)
 await stopWifiTransfer();assert.deepEqual(state.wakes,[true,false]);assert.equal(wifiTransfer.info,null)
})
test('stop closes the listener first, waits for the active import, then cleans temporary files',async()=>{
 let release;state.importGate=new Promise(r=>release=r);state.claims=[{id:'two',name:'book.txt',path:'temporary-file',sha256:'hash'}]
 await startWifiTransfer();await wait(()=>state.imported?.name==='book.txt')
 const stopping=stopWifiTransfer();await wait(()=>state.closed);assert.equal(state.calls.some(c=>c.cmd==='wifi_transfer_cleanup'),false)
 release();await stopping
 const cmds=state.calls.map(c=>c.cmd);assert.ok(cmds.indexOf('wifi_transfer_stop')<cmds.indexOf('wifi_transfer_finish'));assert.ok(cmds.indexOf('wifi_transfer_finish')<cmds.indexOf('wifi_transfer_cleanup'))
})
test('failed acknowledgement is retried before cleanup instead of importing the book twice',async()=>{
 state.finishFail=true;state.claims=[{id:'three',name:'book.pdf',path:'temporary-file',sha256:'hash'}]
 await startWifiTransfer();await wait(()=>!!wifiTransfer.error);await stopWifiTransfer()
 assert.equal(state.calls.filter(c=>c.cmd==='wifi_transfer_claim').length,1);assert.equal(state.calls.filter(c=>c.cmd==='wifi_transfer_finish').length,2);assert.equal(wifiTransfer.info,null)
})
