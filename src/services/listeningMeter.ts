import { localDay } from './readingLog.ts'
/** Feed real audio elapsed seconds, not JS timer ticks or synthesized text duration. */
export function createListeningMeter(credit: (seconds: number, at: number) => Promise<void>, now = Date.now()) {
 let last=now,total=0,busy:Promise<void>|null=null
 const pending=new Map<string,{seconds:number;at:number}>()
 function add(seconds:number,at:number){const day=localDay(at),row=pending.get(day)??{seconds:0,at};row.seconds+=seconds;pending.set(day,row)}
 return {
  get total(){return total},
  sample(seconds:number,at:number){
   if(!Number.isFinite(seconds)||seconds<0)return
   total+=seconds
   // Split an interval across local calendar boundaries. Wall time only allocates measured audio time.
   const start=last,end=Math.max(start,at);let cursor=start
   while(cursor<end){const d=new Date(cursor);d.setHours(24,0,0,0);const next=Math.min(end,d.getTime());add(seconds*(next-cursor)/(end-start),cursor);cursor=next}
   if(end===start&&seconds)add(seconds,at)
   last=at
  },
  flush():Promise<void>{
   if(busy)return busy
   busy=(async()=>{for(const [day,row]of pending){const seconds=Math.floor(row.seconds+1e-8);if(seconds<1)continue;await credit(seconds,row.at);row.seconds-=seconds;if(row.seconds<1e-8)pending.delete(day)}})().finally(()=>{busy=null})
   return busy
  },
 }
}

export function formatListeningElapsed(seconds:number):string {const s=Math.max(0,Math.floor(seconds));return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')}
