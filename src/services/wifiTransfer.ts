import { reactive } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { importNativeFile } from './importer'
import { useLibrary } from '../stores/library'
import { setKeepScreenOn } from './systemBars'
export interface WifiInfo { sessionId:string; addresses:string[]; code:string; maxFileBytes:number; expiresMinutes:number }
export interface WifiJob {id:string;name:string;size:number;status:string;message:string}
interface Claim {id:string;name:string;path:string;sha256:string}
export const wifiTransfer=reactive({info:null as WifiInfo|null,jobs:[] as WifiJob[],error:'',busy:false})
let timer:ReturnType<typeof setInterval>|undefined,work:Promise<void>|null=null,closing=false
const results=new Map<string,{status:string;message:string}>()
function network(){try{return JSON.parse((window as any).BookIslandInsets?.wifiInfo?.()??'{}')}catch{return {}}}
async function acknowledge(sessionId:string){for(const [id,result] of results){await invoke('wifi_transfer_finish',{sessionId,id,...result});results.delete(id)}}
async function poll(){
 const info=wifiTransfer.info;if(!info||closing)return
 await acknowledge(info.sessionId)
 wifiTransfer.jobs=await invoke<WifiJob[]>('wifi_transfer_poll',{sessionId:info.sessionId})
 const current=network().addresses
 if(Array.isArray(current)&&current.length){const port=new URL(info.addresses[0]!).port;info.addresses=current.map((ip:string)=>'http://'+ip+':'+port)}
 const claims=await invoke<Claim[]>('wifi_transfer_claim',{sessionId:info.sessionId})
 for(const claim of claims){
  let status='failed',message=''
  try{const imported=await importNativeFile({name:claim.name,absPath:claim.path,expectedSha256:claim.sha256});if(imported.ok){status=imported.duplicate?'duplicate':'done';await useLibrary().refresh()}else message=imported.error??'Import failed'}catch(error){message=String(error)}
  results.set(claim.id,{status,message});await acknowledge(info.sessionId)
 }
 wifiTransfer.jobs=await invoke<WifiJob[]>('wifi_transfer_poll',{sessionId:info.sessionId})
}
export async function startWifiTransfer(){
 if(wifiTransfer.busy||wifiTransfer.info)return
 wifiTransfer.busy=true;wifiTransfer.error=''
 try{
  const data=network()
  wifiTransfer.info=await invoke<WifiInfo>('wifi_transfer_start',{addresses:data.addresses??[],freeBytes:data.freeBytes??null})
  wifiTransfer.jobs=[];results.clear();await setKeepScreenOn(true)
  const tick=()=>{if(work||closing)return;work=poll().catch(error=>{wifiTransfer.error=String(error)}).finally(()=>{work=null})}
  timer=setInterval(tick,800);tick()
 }catch(error){wifiTransfer.error=String(error)}finally{wifiTransfer.busy=false}
}
export async function stopWifiTransfer(){
 const info=wifiTransfer.info;if(!info)return
 closing=true;clearInterval(timer)
 try{
  await invoke('wifi_transfer_stop',{sessionId:info.sessionId})
  await work
  await acknowledge(info.sessionId)
  await invoke('wifi_transfer_cleanup',{sessionId:info.sessionId})
  wifiTransfer.info=null;results.clear();wifiTransfer.error=''
 }finally{closing=false;await setKeepScreenOn(false)}
}
