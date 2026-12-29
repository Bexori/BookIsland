import { reactive, watch } from 'vue'
import { useSettings } from '../stores/settings'
import { getStorage } from '../storage'
import { acquireBackupActivity, backupActivity } from './backupActivity.ts'
import { createBackupArtifact, nativeBackupDownloader, prepareDownloadedBackup } from './cloudBackupArtifacts.ts'
import { createCloudBackupRemote, type DownloadedBackup } from './cloudBackupRemote.ts'
import { resolveBackupConnection, backupPreferences, CloudBackupError, createDueBackupRunner, DEVICE_ID, sha256Blob, type CloudBackupCode, type Snapshot } from './cloudBackupCore.ts'
import { deviceName, waitForSync } from './sync/shared.ts'
import { t } from '../i18n'
const STATE_KEY='bookisland-cloud-backup-state',DEVICE_KEY='bookisland-cloud-backup-device'
type Status={lastSuccessAt:number;lastAttemptAt:number;retryAt:number;failures:number;lastError:CloudBackupCode|'';cleanupWarning:boolean}
const empty=():Status=>({lastSuccessAt:0,lastAttemptAt:0,retryAt:0,failures:0,lastError:'',cleanupWarning:false})
export const cloudBackupState=reactive({...empty(),running:false,phase:'' as ''|'preparing'|'uploading'|'verifying'|'pruning',progress:'',notice:'' as ''|'targetChanged'|'busy',scope:''})
let scopePromise:Promise<string>=Promise.resolve(''),active:AbortController|undefined,activeAuto=false,started=false,epoch=0
export function cloudBackupConnection(){return resolveBackupConnection(useSettings())}
const cfg=cloudBackupConnection
export function cloudBackupConfigured(){try{const c=cfg();return !!c.url&&!!c.user&&!!c.pass}catch{return false}}
export function cloudBackupDeviceId(){let id='';try{id=localStorage.getItem(DEVICE_KEY)??''}catch{}if(!DEVICE_ID.test(id)){id=crypto.randomUUID();localStorage.setItem(DEVICE_KEY,id)}return id}
function saved(scope:string):Status {
  try {const raw=JSON.parse(localStorage.getItem(STATE_KEY)??'{}')[scope]??{};return {...empty(),lastSuccessAt:Number(raw.lastSuccessAt)||0,lastAttemptAt:Number(raw.lastAttemptAt)||0,retryAt:Number(raw.retryAt)||0,failures:Number(raw.failures)||0,lastError:['auth','space','network','timeout','integrity','http','config','local'].includes(raw.lastError)?raw.lastError:'',cleanupWarning:raw.cleanupWarning===true}}catch{return empty()}
}
function persist(scope:string,value:Status){try{const all=JSON.parse(localStorage.getItem(STATE_KEY)??'{}');all[scope]=value;localStorage.setItem(STATE_KEY,JSON.stringify(all))}catch{/* Current backup remains valid; scheduler state is best-effort local metadata. */}}
async function activateScope(){const c=cfg(),own=++epoch,key=c.url?await sha256Blob(new Blob([c.url.replace(/\/+$/,'')+'\n'+c.user])):'';if(own===epoch&&cloudBackupState.scope!==key){cloudBackupState.scope=key;Object.assign(cloudBackupState,key?saved(key):empty())}return key}
function remote(c=cfg()){return createCloudBackupRemote(c,{download:nativeBackupDownloader(c)})}
export function cloudBackupErrorText(error:unknown){const e=error instanceof CloudBackupError?error:new CloudBackupError('network');return t('cloudBackup.err.'+e.code,{status:e.status})}
function display(scope:string,value:Status){persist(scope,value);if(cloudBackupState.scope===scope)Object.assign(cloudBackupState,value)}
export async function runCloudBackup(automatic=false):Promise<boolean> {
  const execute=async()=>{
    const release=acquireBackupActivity('cloud');if(!release){cloudBackupState.notice='busy';return false}
    let artifact:Awaited<ReturnType<typeof createBackupArtifact>>|undefined
    const controller=new AbortController();active=controller;activeAuto=automatic
    cloudBackupState.running=true;cloudBackupState.phase='preparing';cloudBackupState.progress='';cloudBackupState.notice=''
    let scope=''
    try{
      scope=await activateScope();if(!cloudBackupConfigured())throw new CloudBackupError('config')
      const c=cfg(),preferences=backupPreferences(useSettings().cloudBackup),previous=saved(scope)
      display(scope,{...previous,lastAttemptAt:Date.now()})
      await waitForSync();controller.signal.throwIfAborted()
      const books=await(await getStorage()).listBooks(),eligible=books.filter(b=>!b.noSync)
      artifact=await createBackupArtifact(message=>{cloudBackupState.progress=message})
      controller.signal.throwIfAborted()
      const got=await remote(c).publish(artifact,{id:cloudBackupDeviceId(),name:deviceName()},{books:eligible.filter(b=>!b.cloudHash).length,omitted:eligible.filter(b=>!!b.cloudHash).length,excludedPrivate:books.length-eligible.length},preferences.keep,controller.signal,phase=>{cloudBackupState.phase=phase;cloudBackupState.progress=''})
      display(scope,{lastSuccessAt:got.record.verifiedAt,lastAttemptAt:got.record.createdAt,retryAt:0,failures:0,lastError:'',cleanupWarning:got.warnings.length>0})
      return true
    }catch(e){
      if(controller.signal.aborted||e instanceof CloudBackupError&&e.code==='cancelled')return false
      const previous=saved(scope),error=e instanceof CloudBackupError?e:new CloudBackupError(cloudBackupState.phase==='preparing'?'local':'network'),failures=previous.failures+1
      if(scope)display(scope,{...previous,lastAttemptAt:Date.now(),retryAt:Date.now()+Math.min(3600000,300000*2**Math.min(failures-1,4)),failures,lastError:error.code})
      return false
    }finally{await artifact?.dispose().catch(()=>{});if(active===controller){active=undefined;activeAuto=false};cloudBackupState.running=false;cloudBackupState.phase='';cloudBackupState.progress='';release()}
  }
  if(cloudBackupState.running)return false
  if(typeof navigator!=='undefined'&&navigator.locks)return navigator.locks.request('bookisland-cloud-backup',{ifAvailable:true},lock=>{if(!lock){cloudBackupState.notice='busy';return false}return execute()})
  return execute()
}
export async function loadCloudBackupHistory(signal?:AbortSignal){return remote().list(signal)}
export async function prepareCloudBackupRestore(record:Snapshot,signal?:AbortSignal,onProgress?:(message:string)=>void){
  let downloaded:DownloadedBackup|undefined
  try{downloaded=await remote().download(record,signal);if(signal?.aborted)throw new CloudBackupError('cancelled');const prepared=await prepareDownloadedBackup(downloaded,onProgress);return {prepared,dispose:downloaded.dispose}}
  catch(e){await downloaded?.dispose().catch(()=>{});throw e}
}
export function startCloudBackupScheduler(){
  if(started)return;started=true
  const s=useSettings()
  const runner=createDueBackupRunner({now:Date.now,enabled:()=>backupPreferences(s.cloudBackup).enabled&&cloudBackupConfigured(),hours:()=>backupPreferences(s.cloudBackup).intervalHours,lastSuccess:()=>cloudBackupState.lastSuccessAt,retryAt:()=>cloudBackupState.retryAt,busy:()=>!!backupActivity.kind||cloudBackupState.running||typeof navigator!=='undefined'&&navigator.onLine===false,run:()=>runCloudBackup(true)})
  const tick=()=>{void scopePromise.then(()=>runner()).catch(()=>{})}
  watch(()=>{const c=cfg();return [c.url,c.user,c.pass,s.cloudBackup.useSync] as const},(value,previous)=>{
    if(previous&&value.some((v,i)=>v!==previous[i])){active?.abort();if(s.cloudBackup.enabled){s.cloudBackup.enabled=false;cloudBackupState.notice='targetChanged'}}
    scopePromise=activateScope();void scopePromise.catch(()=>{})
  },{immediate:true})
  watch(()=>s.cloudBackup.enabled,enabled=>{if(!enabled&&activeAuto)active?.abort();if(enabled){cloudBackupState.notice='';setTimeout(tick,1000)}})
  setInterval(tick,60000)
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')tick()})
  window.addEventListener('online',tick)
  setTimeout(tick,1000)
}
