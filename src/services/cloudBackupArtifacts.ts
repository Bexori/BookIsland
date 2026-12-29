import { getStorage, isTauri } from '../storage'
import { exportBackup, exportBackupToFile, prepareBackup, prepareBackupFromFile, type PreparedBackup } from './backup'
import { sha256Blob, CloudBackupError } from './cloudBackupCore.ts'
import { type WebdavConfig } from './sync/webdavRemote.ts'
import type { BackupArtifact, DownloadedBackup } from './cloudBackupRemote.ts'
export async function createBackupArtifact(onProgress?:(message:string)=>void):Promise<BackupArtifact> {
  if(!isTauri()) {const blob=await exportBackup(onProgress,{excludePrivate:true});return {body:blob,size:blob.size,sha256:await sha256Blob(blob),dispose:async()=>{}}}
  const storage=await getStorage()
  if(!storage.stageBookFile)throw new CloudBackupError('config')
  const staged=await storage.stageBookFile('cloud-backup-'+crypto.randomUUID()),{appDataDir,join}=await import('@tauri-apps/api/path'),{invoke}=await import('@tauri-apps/api/core')
  try {
    const dest=await join(staged.root||await appDataDir(),staged.rel)
    await exportBackupToFile(dest,onProgress,{excludePrivate:true})
    const [digest]=await invoke<Array<{size:number;sha256:string}>>('library_files_describe',{root:staged.root,rels:[staged.rel]})
    return {body:staged,size:digest.size,sha256:digest.sha256,dispose:()=>storage.discardStaged!(staged)}
  }catch(e){await storage.discardStaged?.(staged).catch(()=>{});throw e}
}
export function nativeBackupDownloader(cfg:WebdavConfig) {
  if(!isTauri())return undefined
  return async(url:string,signal?:AbortSignal):Promise<DownloadedBackup>=>{
    const storage=await getStorage();if(!storage.stageBookFile)throw new CloudBackupError('config')
    const staged=await storage.stageBookFile('cloud-verify-'+crypto.randomUUID())
    try {
      const {nativeDownload}=await import('./nativeUpload'),{authHeader,REMOTE_USER_AGENT}=await import('./net'),{appDataDir,join}=await import('@tauri-apps/api/path')
      if(signal?.aborted)throw new CloudBackupError('cancelled')
      const res=await nativeDownload(url,{'user-agent':REMOTE_USER_AGENT,...authHeader({username:cfg.user,password:cfg.pass})},staged)
      if(res.status===401||res.status===403)throw new CloudBackupError('auth',res.status)
      if(res.status!==200)throw new CloudBackupError('http',res.status)
      if(signal?.aborted)throw new CloudBackupError('cancelled')
      return {bytes:res.size,sha256:res.sha256,path:await join(staged.root||await appDataDir(),staged.rel),dispose:()=>storage.discardStaged!(staged)}
    }catch(e){
      await storage.discardStaged?.(staged).catch(()=>{})
      if(e instanceof CloudBackupError)throw e
      if(signal?.aborted)throw new CloudBackupError('cancelled')
      const code=(e as {code?:string})?.code
      throw new CloudBackupError(code==='timeout'?'timeout':code==='file'?'local':'network')
    }
  }
}
export async function prepareDownloadedBackup(downloaded:DownloadedBackup,onProgress?:(message:string)=>void):Promise<PreparedBackup> {
  if(downloaded.path)return prepareBackupFromFile(downloaded.path,onProgress)
  if(downloaded.file)return prepareBackup(downloaded.file,onProgress)
  throw new CloudBackupError('integrity')
}
