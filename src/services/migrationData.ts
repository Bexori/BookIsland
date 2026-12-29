import type { ReadingLogRow } from './readingLog'
/** Portable data only. Credentials, local paths, engines and transient playback never cross devices. */
export type ProgressPolicy = 'keep-local' | 'use-backup' | 'newest'
export interface PortableBookmark { cfi: string; chapter: string; snippet: string; at: number }
export interface MigrationData {
  format: 'org.bookisland.migration'; version: 1; createdAt: string
  settings: Record<string, unknown>
  listening: Record<string, PortableBookmark>
  omittedBooks: Array<{ title: string; reason: string }>
}
const numeric = (min: number, max: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max
const choice = (...values: unknown[]) => (v: unknown) => values.includes(v)
const boolean = (v: unknown) => typeof v === 'boolean'
const RULES: Record<string, (v: unknown) => boolean> = {
  language: choice('zh','en'), appearance: choice('system','light','dark'),
  dailyGoalMinutes: numeric(0,1440), ttsRate: numeric(0.5,3),
  'reader.fontWeight': v => typeof v === 'number' && [0,400,500,600,700].includes(v), 'reader.paragraphSpacing': v => v === -1 || numeric(0,2)(v),
  'reader.fontSize': numeric(10,96), 'reader.lineHeight': numeric(1,3.5), 'reader.gap': numeric(0,40),
  'reader.theme': choice('auto','light','sepia','green','dark'), 'reader.flow': choice('paginated','scrolled'), 'reader.pageTurn': choice('smooth','curl'),
  'reader.writingMode': choice('original','horizontal'), 'reader.justify': boolean,
  'reader.letterSpacing': numeric(-0.1,1), 'reader.progressDisplay': choice('both','page','percent'),
  'pdf.mode': choice('paged','scroll'), 'pdf.fit': choice('fitH','fitW'), 'pdf.spreadMode': choice('single','facing','book'),
}
export function portableSettings(flat: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(RULES).filter(([key, valid]) => valid(flat[key])).map(([key]) => [key,flat[key]]))
}
export function validBookmark(raw: unknown): raw is PortableBookmark {
  if (!raw || typeof raw !== 'object') return false
  const r=raw as Record<string, unknown>
  return typeof r.cfi==='string' && r.cfi.length>0 && r.cfi.length<4096 && typeof r.chapter==='string' && r.chapter.length<4096
    && typeof r.snippet==='string' && r.snippet.length<4096 && typeof r.at==='number' && Number.isFinite(r.at) && r.at>=0
}
export function parseMigration(raw: unknown): MigrationData {
  if (!raw || typeof raw!=='object') throw new Error('Invalid migration metadata')
  const r=raw as Record<string, unknown>
  if (r.format!=='org.bookisland.migration' || r.version!==1) throw new Error('Unsupported migration metadata version')
  const settings=r.settings && typeof r.settings==='object' && !Array.isArray(r.settings) ? portableSettings(r.settings as Record<string,unknown>) : {}
  const listening: Record<string, PortableBookmark> = Object.create(null)
  if (r.listening && typeof r.listening==='object' && !Array.isArray(r.listening)) for (const [id,mark] of Object.entries(r.listening)) {
    if (!validBookmark(mark)) throw new Error('Invalid listening position')
    listening[id]={cfi:mark.cfi,chapter:mark.chapter,snippet:mark.snippet,at:mark.at}
  }
  const omittedBooks=Array.isArray(r.omittedBooks) ? r.omittedBooks.filter((v):v is {title:string;reason:string}=>!!v && typeof v==='object' && typeof v.title==='string' && typeof v.reason==='string').map(v=>({title:v.title.slice(0,500),reason:v.reason.slice(0,100)})) : []
  return {format:'org.bookisland.migration',version:1,createdAt:typeof r.createdAt==='string'?r.createdAt:'',settings,listening,omittedBooks}
}
export function useIncomingPosition(policy: ProgressPolicy, localAt?: number, incomingAt?: number): boolean {
  return policy==='use-backup' || (policy==='newest' && (incomingAt??0)>(localAt??0))
}
export function publicCatalogUrl(raw: string): string {
  try {
    const u=new URL(raw);if(!['http:','https:'].includes(u.protocol))return '';u.username='';u.password='';u.hash=''
    for (const key of [...u.searchParams.keys()]) if (/token|key|pass|secret|auth|signature|credential/i.test(key)) u.searchParams.delete(key)
    return u.href
  } catch { return '' }
}

export function portableProvenance(raw?: string): string | undefined {
  if(!raw)return undefined
  if(/^https?:/i.test(raw))return publicCatalogUrl(raw)||undefined
  if(/^(?:[A-Za-z]:[\\/]|file:|[\\/])/i.test(raw))return undefined
  return raw
}

/** Merge snapshot counters by device/day/content, including renamed and deduplicated books. */
export function mergeMigrationReadingRows(incoming: ReadingLogRow[], existing: ReadingLogRow[], hashes: Map<string,string>): ReadingLogRow[] {
  const group=(row:ReadingLogRow)=>{
    const hash=row.hash || (row.bookId ? hashes.get(row.bookId) : undefined)
    return hash ? {key:row.device+'|'+row.day+'|h:'+hash,hash} : {key:row.key,hash:undefined}
  }
  const current=new Map<string,{total:number;row:ReadingLogRow}>(),wanted=new Map<string,ReadingLogRow>()
  for(const row of existing){const {key}=group(row),prev=current.get(key);current.set(key,{total:(prev?.total??0)+row.seconds,row:prev?.row??row})}
  for(const row of incoming){const {key,hash}=group(row),prev=wanted.get(key);wanted.set(key,{...row,key,bookId:hash?undefined:row.bookId,hash,seconds:(prev?.seconds??0)+row.seconds})}
  const changes:ReadingLogRow[]=[]
  for(const [key,row]of wanted){const prev=current.get(key);if(!prev){changes.push(row);continue}const delta=row.seconds-prev.total;if(delta>0)changes.push({...prev.row,seconds:prev.row.seconds+delta,updatedAt:Math.max(prev.row.updatedAt,row.updatedAt)})}
  return changes
}
