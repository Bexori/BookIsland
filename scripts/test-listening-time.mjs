import test from 'node:test'
import assert from 'node:assert/strict'
import {createListeningMeter,formatListeningElapsed} from '../src/services/listeningMeter.ts'
import {createReadingLog,createMemoryReadingLogStore} from '../src/services/readingLog.ts'
import {createMemorySyncStore} from '../src/services/sync/baseline.ts'
import {runSync} from '../src/services/sync/engine.ts'
import {createFakeDav,createFakeStorage,tr} from './sync-test-fakes.mjs'
test('counts measured audio only, retains fractions, and never counts paused or buffering wall time',async()=>{
 const entries=[];const meter=createListeningMeter(async(seconds,at)=>entries.push({seconds,at}),1000)
 meter.sample(.4,2000);await meter.flush();assert.equal(entries.length,0)
 meter.sample(.8,3000);await meter.flush();assert.equal(entries[0].seconds,1)
 meter.sample(0,63000);await meter.flush();assert.equal(entries.length,1)
 meter.sample(10,73000);await meter.flush();assert.equal(entries[1].seconds,10);assert.equal(meter.total,11.2)
 assert.equal(formatListeningElapsed(3661.9),'01:01:01')
})
test('cross-midnight audio is credited to each local day',async()=>{
 const start=new Date(2026,11,14,23,59,55).getTime(),rows=[]
 const meter=createListeningMeter(async(seconds,at)=>rows.push({seconds,day:new Date(at).getDate()}),start)
 meter.sample(10,start+10000);await meter.flush();assert.deepEqual(rows,[{seconds:5,day:14},{seconds:5,day:15}])
})
test('a failed save remains retryable; overlapping flushes do not double credit',async()=>{
 let fail=true,total=0,release;const meter=createListeningMeter(async seconds=>{if(fail)throw Error('quota');await new Promise(r=>release=r);total+=seconds},1000)
 meter.sample(5,6000);await assert.rejects(meter.flush());fail=false
 const a=meter.flush(),b=meter.flush();assert.equal(a,b);release();await a;assert.equal(total,5)
 await meter.flush();assert.equal(total,5)
})
test('listening and reading sync independently, repeated multi-device sync is idempotent',async()=>{
 const dav=createFakeDav();let now=1700000000000
 async function device(id){const storage=createFakeStorage();await storage.init();const store=createMemorySyncStore(id);return {storage,store,reading:createReadingLog({store:createMemoryReadingLogStore(),sync:store,listBooks:()=>storage.listBooks()}),listening:createReadingLog({store:createMemoryReadingLogStore(),sync:store,listBooks:()=>storage.listBooks()})}}
 const a=await device('a'),b=await device('b')
 const id=await a.storage.addBook({title:'Book',author:'A',format:'txt',fileName:'book.txt',tags:[],addedAt:1},new Blob(['same content']))
 await a.reading.recordReading({id,title:'Book'},20,now);await a.listening.recordReading({id,title:'Book'},60,now)
 const sync=d=>runSync({storage:d.storage,store:d.store,remote:dav.remote(),syncFiles:true,readingLog:d.reading,listeningLog:d.listening,t:tr,now:()=>++now})
 await sync(a);await sync(b)
 const bid=(await b.storage.listBooks())[0].id
 await b.listening.recordReading({id:bid,title:'Book'},15,now)
 for(let i=0;i<3;i++){await sync(b);await sync(a)}
 for(const d of [a,b]){assert.equal(Object.values(await d.reading.loadDaily()).reduce((s,v)=>s+v.seconds,0),20);assert.equal(Object.values(await d.listening.loadDaily()).reduce((s,v)=>s+v.seconds,0),75)}
})
