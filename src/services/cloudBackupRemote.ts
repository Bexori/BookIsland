import { defaultHttp, uploadTimeoutMs, type HttpFn, type HttpRequest, type WebdavConfig } from './sync/webdavRemote.ts'
import { isUpstreamService } from './servicePolicy.ts'
import { BACKUP_ROOT, DEVICE_ID, SNAPSHOT_ID, CloudBackupError, directFiles, oldSnapshots, parseSnapshot, sha256Blob, type Snapshot } from './cloudBackupCore.ts'
import type { LocalFileRef } from '../storage/types'
export interface BackupArtifact { body: Blob | LocalFileRef; size: number; sha256: string; dispose(): Promise<void> }
export interface DownloadedBackup { bytes: number; sha256: string; file?: File; path?: string; dispose(): Promise<void> }
export interface CloudRemoteOptions {
  http?: HttpFn
  download?: (url:string,signal?:AbortSignal)=>Promise<DownloadedBackup>
  timeoutMs?: number
  now?: ()=>number
  uuid?: ()=>string
}
const PROP='<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>'
export function createCloudBackupRemote(config: WebdavConfig, options: CloudRemoteOptions = {}) {
  let u:URL
  try {u=new URL(config.url)} catch {throw new CloudBackupError('config')}
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||isUpstreamService(u.href))throw new CloudBackupError('config')
  const cfg={...config,url:u.href.replace(/\/+$/,'')},http=options.http??defaultHttp(cfg),root=cfg.url+'/'+BACKUP_ROOT
  const now=options.now??Date.now,uuid=options.uuid??(()=>crypto.randomUUID())
  function check(signal?:AbortSignal){if(signal?.aborted)throw new CloudBackupError('cancelled')}
  async function request(url:string,req:HttpRequest,read:'text'|'blob'|'none'='none',allow:number[]=[],signal?:AbortSignal,timeout=options.timeoutMs??60000) {
    check(signal)
    const ctrl=new AbortController(),abort=()=>ctrl.abort();signal?.addEventListener('abort',abort,{once:true})
    let timer:ReturnType<typeof setTimeout>|undefined
    const work=(async()=>{
      const res=await http(url,{...req,signal:ctrl.signal});check(signal)
      if((res.status<200||res.status>=300)&&!allow.includes(res.status))throw new CloudBackupError(res.status===401||res.status===403?'auth':res.status===413||res.status===507||res.status===429?'space':'http',res.status)
      const text=read==='text'&&res.status<300?await res.text():''
      const blob=read==='blob'&&res.status<300?await res.blob():undefined
      check(signal);return {status:res.status,text,blob}
    })()
    const deadline=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{ctrl.abort();reject(new CloudBackupError('timeout'))},timeout)})
    try{return await Promise.race([work,deadline])}catch(e){if(e instanceof CloudBackupError)throw e;check(signal);const code=(e as {code?:string})?.code;throw new CloudBackupError(code==='timeout'?'timeout':code==='file'?'local':'network')}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort)}
  }
  const dir=(device:string)=>{if(!DEVICE_ID.test(device))throw new CloudBackupError('integrity');return root+device+'/'}
  async function files(url:string,signal?:AbortSignal){const r=await request(url,{method:'PROPFIND',headers:{depth:'1','content-type':'application/xml'},body:PROP},'text',[404,409],signal);return r.status===404||r.status===409?[]:directFiles(r.text,url)}
  async function readManifest(device:string,id:string,signal?:AbortSignal) {
    if(!SNAPSHOT_ID.test(id))throw new CloudBackupError('integrity')
    const r=await request(dir(device)+id+'.json',{method:'GET'},'text',[],signal)
    try{if(r.text.length>65536)throw Error();const record=parseSnapshot(JSON.parse(r.text),device,id);if(!record)throw Error();return record}catch{throw new CloudBackupError('integrity')}
  }
  async function listDevice(device:string,signal?:AbortSignal) {
    const items:Snapshot[]=[],warnings:string[]=[]
    for(const name of await files(dir(device),signal)) {
      const id=name.endsWith('.json')?name.slice(0,-5):'';if(!SNAPSHOT_ID.test(id))continue
      try{items.push(await readManifest(device,id,signal))}catch(e){if(e instanceof CloudBackupError&&(e.code==='auth'||e.code==='cancelled'))throw e;warnings.push('unreadable')}
    }
    return {items:items.sort((a,b)=>b.createdAt-a.createdAt),warnings}
  }
  async function download(record:Snapshot,signal?:AbortSignal):Promise<DownloadedBackup> {
    const validated=parseSnapshot(record,record.deviceId,record.id);if(!validated)throw new CloudBackupError('integrity')
    const url=dir(record.deviceId)+record.file
    let downloaded:DownloadedBackup
    if(options.download)downloaded=await options.download(url,signal)
    else{
      const r=await request(url,{method:'GET'},'blob',[],signal,30*60000),blob=r.blob!
      downloaded={bytes:blob.size,sha256:await sha256Blob(blob),file:new File([blob],record.file,{type:'application/zip'}),dispose:async()=>{}}
    }
    try{check(signal);if(downloaded.bytes!==record.bytes||downloaded.sha256!==record.sha256)throw new CloudBackupError('integrity');return downloaded}
    catch(e){await downloaded.dispose().catch(()=>{});throw e}
  }
  return {
    async list(signal?:AbortSignal){
      const all:Snapshot[]=[],warnings:string[]=[]
      for(const name of await files(root,signal)){
        const device=name.endsWith('.device.json')?name.slice(0,-12):''
        if(!DEVICE_ID.test(device))continue
        const got=await listDevice(device,signal);all.push(...got.items);warnings.push(...got.warnings)
      }
      return {items:all.sort((a,b)=>b.createdAt-a.createdAt),warnings}
    },
    download,
    async publish(artifact:BackupArtifact,device:{id:string;name:string},summary:{books:number;omitted:number;excludedPrivate:number},keep:number,signal?:AbortSignal,onPhase?:(phase:'uploading'|'verifying'|'pruning')=>void){
      if(!DEVICE_ID.test(device.id)||!Number.isSafeInteger(artifact.size)||artifact.size<=0||!/^[a-f0-9]{64}$/.test(artifact.sha256))throw new CloudBackupError('config')
      const createdAt=now(),id=String(createdAt).padStart(13,'0')+'-'+uuid()
      if(!SNAPSHOT_ID.test(id))throw new CloudBackupError('config')
      const archiveUrl=dir(device.id)+id+'.okf.zip',manifestUrl=dir(device.id)+id+'.json'
      let zipStarted=false,manifestStarted=false,committed=false
      const uncertain = (e:unknown) => e instanceof CloudBackupError && ['network','timeout'].includes(e.code)
      const record:Snapshot={format:'org.bookisland.cloud-backup',version:1,id,deviceId:device.id,deviceName:device.name.slice(0,100),createdAt,verifiedAt:createdAt,file:id+'.okf.zip',bytes:artifact.size,sha256:artifact.sha256,...summary}
      try {
        for(const part of ['BookIsland/','BookIsland/backups/',BACKUP_ROOT,BACKUP_ROOT+device.id+'/'])await request(cfg.url+'/'+part,{method:'MKCOL'},'none',[405],signal)
        await request(root+device.id+'.device.json',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({deviceId:device.id,name:device.name.slice(0,100)})},'none',[],signal)
        onPhase?.('uploading')
        try {
          await request(archiveUrl,{method:'PUT',headers:{'content-type':'application/zip','if-none-match':'*'},body:artifact.body},'none',[],signal,uploadTimeoutMs(artifact.size)+15000)
          zipStarted=true
        } catch(error) {
          if (!uncertain(error) || signal?.aborted) throw error
          // A lost response is not proof of a failed PUT. Adopt only verified bytes;
          // unconfirmed ownership never authorizes deletion (including UUID collisions).
          try { const recovered=await download(record,signal);await recovered.dispose() } catch { throw error }
        }
        onPhase?.('verifying');const checked=await download(record,signal);await checked.dispose()
        record.verifiedAt=Math.max(createdAt,now());check(signal)
        try {
          await request(manifestUrl,{method:'PUT',headers:{'content-type':'application/json','if-none-match':'*'},body:JSON.stringify(record)},'none',[],signal)
          manifestStarted=true
        } catch(error) {
          if (signal?.aborted) { zipStarted=false;throw error }
          if (!uncertain(error)) throw error
          try {
            const recovered=await readManifest(device.id,id,signal)
            if(JSON.stringify(recovered)!==JSON.stringify(parseSnapshot(record,device.id,id)))throw error
            const checked=await download(recovered,signal);await checked.dispose()
            committed=true
            // No pruning on an uncertain response: keep historical copies intact.
            return {record:recovered,warnings:['reconciled']}
          } catch {
            // The manifest might exist despite a failed response. Do not remove its
            // archive until ownership and publication state can be established.
            zipStarted=false
            throw error
          }
        }
        const reread=await readManifest(device.id,id,signal)
        if(JSON.stringify(reread)!==JSON.stringify(parseSnapshot(record,device.id,id)))throw new CloudBackupError('integrity')
        committed=true
        const warnings:string[]=[];onPhase?.('pruning')
        try {
          const got=await listDevice(device.id,signal);warnings.push(...got.warnings)
          for(const old of oldSnapshots(got.items,device.id,id,keep)){
            try{check(signal);await request(dir(device.id)+old.id+'.json',{method:'DELETE'},'none',[404],signal);await request(dir(device.id)+old.file,{method:'DELETE'},'none',[404],signal)}catch{warnings.push('cleanup');break}
          }
        }catch{warnings.push('cleanup')}
        return {record,warnings}
      } catch(e) {
        if(!committed){
          // Best effort only for objects from this attempt; older copies are never touched.
          if(manifestStarted)try { await request(manifestUrl,{method:'DELETE'},'none',[404]) } catch { zipStarted=false }
          if(zipStarted)await request(archiveUrl,{method:'DELETE'},'none',[404]).catch(()=>{})
        }
        throw e
      }
    },
  }
}
