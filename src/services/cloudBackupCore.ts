/** Cloud snapshot protocol; no storage, UI or service credentials. */
export const BACKUP_ROOT = 'BookIsland/backups/v1/'
export const DEVICE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export const SNAPSHOT_ID = /^\d{13}-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
export interface Snapshot {
  format: 'org.bookisland.cloud-backup'; version: 1; id: string; deviceId: string; deviceName: string
  createdAt: number; verifiedAt: number; file: string; bytes: number; sha256: string
  books: number; omitted: number; excludedPrivate: number
}
export type CloudBackupCode = 'auth'|'space'|'network'|'timeout'|'integrity'|'http'|'config'|'cancelled'|'local'
export class CloudBackupError extends Error {
  readonly code: CloudBackupCode
  readonly status: number
  constructor(code: CloudBackupCode, status = 0) { super(code);this.code=code;this.status=status }
}
export function backupPreferences(raw: unknown) {
  const r=(raw && typeof raw==='object' ? raw : {}) as Record<string,unknown>
  return {enabled:r.enabled===true,intervalHours:[1,6,12,24].includes(Number(r.intervalHours))?Number(r.intervalHours):24,keep:Number.isInteger(r.keep)&&Number(r.keep)>=1&&Number(r.keep)<=20?Number(r.keep):3}
}
export function shouldBackUp(now: number, lastSuccess: number, retryAt: number, hours: number): boolean {
  return Number.isFinite(now) && now>=retryAt && (!lastSuccess || now-lastSuccess>=hours*3600000)
}
export function parseSnapshot(raw: unknown, device: string, id: string): Snapshot | null {
  if(!DEVICE_ID.test(device)||!SNAPSHOT_ID.test(id)||!raw||typeof raw!=='object')return null
  const r=raw as Record<string,unknown>
  if(r.format!=='org.bookisland.cloud-backup'||r.version!==1||r.deviceId!==device||r.id!==id||r.file!==id+'.okf.zip')return null
  if(typeof r.sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.sha256)||!Number.isSafeInteger(r.bytes)||Number(r.bytes)<=0)return null
  if(r.createdAt!==Number(id.slice(0,13))||typeof r.verifiedAt!=='number'||!Number.isFinite(r.verifiedAt)||r.verifiedAt<Number(r.createdAt))return null
  if(![r.books,r.omitted,r.excludedPrivate].every(v=>Number.isSafeInteger(v)&&Number(v)>=0))return null
  return {format:'org.bookisland.cloud-backup',version:1,id,deviceId:device,deviceName:typeof r.deviceName==='string'?r.deviceName.slice(0,100):device,
    createdAt:Number(r.createdAt),verifiedAt:r.verifiedAt,file:id+'.okf.zip',bytes:Number(r.bytes),sha256:r.sha256,books:Number(r.books),omitted:Number(r.omitted),excludedPrivate:Number(r.excludedPrivate)}
}
export function oldSnapshots(items: Snapshot[], device: string, newest: string, keep: number): Snapshot[] {
  const count=backupPreferences({keep}).keep
  const own=items.filter(s=>s.deviceId===device&&s.id!==newest).sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id))
  return own.slice(Math.max(0,count-1))
}
const xmlText=(s:string)=>s.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi,v=>{
  const named:Record<string,string>={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'"}
  if(named[v])return named[v]
  const n=v[2].toLowerCase()==='x'?parseInt(v.slice(3,-1),16):Number(v.slice(2,-1))
  return Number.isInteger(n)&&n>=0&&n<=0x10ffff?String.fromCodePoint(n):v
})
/** Only direct files under the requested collection; server hrefs never become arbitrary request URLs. */
export function directFiles(xml: string, directory: string): string[] {
  const base=new URL(directory.endsWith('/')?directory:directory+'/'),out=new Set<string>()
  for(const m of xml.matchAll(/<(?:[\w.-]+:)?href(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?href\s*>/gi)) {
    try {
      const u=new URL(xmlText(m[1].trim()),base)
      if(u.origin!==base.origin||u.search||u.hash)continue
      const root=decodeURIComponent(base.pathname),path=decodeURIComponent(u.pathname)
      if(!path.startsWith(root))continue
      const name=path.slice(root.length)
      if(name&&!/[\\/]/.test(name)&&name!=='.'&&name!=='..')out.add(name)
    }catch{}
  }
  return [...out]
}
export async function sha256Blob(blob: Blob): Promise<string> {
  const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
}

export function createDueBackupRunner(deps:{now():number;enabled():boolean;hours():number;lastSuccess():number;retryAt():number;busy():boolean;run():Promise<unknown>}) {
  let running=false
  return async()=>{
    if(running||!deps.enabled()||deps.busy()||!shouldBackUp(deps.now(),deps.lastSuccess(),deps.retryAt(),deps.hours()))return false
    running=true
    try{await deps.run();return true}finally{running=false}
  }
}

/** Legacy profiles stay independent; new profiles follow the connected WebDAV drive. */
export function backupUsesSync(raw: { useSync?: unknown; url?: unknown }) {
  return typeof raw.useSync === 'boolean' ? raw.useSync : !(typeof raw.url === 'string' && raw.url.trim())
}
export function resolveBackupConnection(settings: {
  cloudBackup: { connectionId?: string; useSync?: unknown; url: string; user: string; pass: string; provider: string }
  backupConnections?: DriveConnection[]
  webdavUrl: string; webdavUser: string; webdavPass: string; webdavProvider: string
}) {
  const c = backupUsesSync(settings.cloudBackup)
    ? { url: settings.webdavUrl, user: settings.webdavUser, pass: settings.webdavPass, provider: settings.webdavProvider }
    : settings.cloudBackup.connectionId ? settings.backupConnections?.find(item=>item.id===settings.cloudBackup.connectionId) ?? {url:'',user:'',pass:'',provider:'other'} : settings.cloudBackup
  return { url: c.url.trim(), user: c.user.trim(), pass: c.pass, provider: c.provider }
}

export interface DriveConnection { id: string; name: string; url: string; user: string; pass: string; provider: string }
const connectionKey=(c:{url:string;user:string;pass:string})=>JSON.stringify([c.url.trim().replace(/\/+$/,''),c.user.trim(),c.pass])
/** Per-device migration. Never changes the effective destination or deletes remote files. */
export function migrateBackupConnections<T extends {cloudBackup:{connectionId?:string;useSync?:boolean;url:string;user:string;pass:string;provider:string};backupConnections?:DriveConnection[];webdavUrl:string;webdavUser:string;webdavPass:string}>(settings:T) {
 const connections:DriveConnection[]=[], aliases=new Map<string,string>()
 for(const item of settings.backupConnections??[]){
  if(!item||typeof item.id!=='string'||!item.id||!['url','user','pass','provider'].every(key=>typeof item[key as keyof DriveConnection]==='string'))continue
  const existing=connections.find(c=>connectionKey(c)===connectionKey(item));if(existing){aliases.set(item.id,existing.id);continue}
  if(connections.some(c=>c.id===item.id))continue
  connections.push({...item,name:typeof item.name==='string'?item.name:'WebDAV'})
 }
 const backup={...settings.cloudBackup}
 if(backup.connectionId)backup.connectionId=aliases.get(backup.connectionId)??backup.connectionId
 if(!backupUsesSync(backup)&&!backup.connectionId&&backup.url.trim()){
  const main={url:settings.webdavUrl,user:settings.webdavUser,pass:settings.webdavPass}
  if(main.url.trim()&&connectionKey(main)===connectionKey(backup)){backup.useSync=true}
  else {let item=connections.find(c=>connectionKey(c)===connectionKey(backup));if(!item){let id='legacy-backup';while(connections.some(c=>c.id===id))id+='-1';item={id,name:'WebDAV',url:backup.url,user:backup.user,pass:backup.pass,provider:backup.provider};connections.push(item)}backup.connectionId=item.id}
 }
 // Inline legacy fields remain empty compatibility placeholders; credentials live in one connection record.
 if(backupUsesSync(backup)||backup.connectionId){backup.url='';backup.user='';backup.pass='';backup.provider='other'}
 return {backupConnections:connections,cloudBackup:backup}
}
export function saveBackupConnection(settings:{backupConnections:DriveConnection[]},input:Omit<DriveConnection,'id'>,editingId?:string) {
 const duplicate=settings.backupConnections.find(c=>c.id!==editingId&&connectionKey(c)===connectionKey(input))
 if(duplicate)return duplicate.id
 const id=editingId||crypto.randomUUID(),record={...input,id,url:input.url.trim(),user:input.user.trim()}
 const at=settings.backupConnections.findIndex(c=>c.id===id)
 if(at<0)settings.backupConnections.push(record);else settings.backupConnections[at]=record
 return id
}
