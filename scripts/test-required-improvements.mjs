import test from 'node:test'
import assert from 'node:assert/strict'
import { bookStatus } from '../src/services/bookStatus.ts'
import { createImportQueue, findImportedBook } from '../src/services/importDedup.ts'
import { sha256Blob } from '../src/services/sync/hash.ts'
import { createMemorySyncStore } from '../src/services/sync/baseline.ts'
import { journalProgress, recentProgress, forgetProgressJournal, readProgressJournal, recoverBookProgress, persistProgress } from '../src/services/progressRecovery.ts'
import { restoreReader } from '../src/services/restoreReader.ts'
import { bookMetaFrom } from '../src/services/sync/merge.ts'
import { portableSettings } from '../src/services/migrationData.ts'
const values = new Map()
globalThis.localStorage = { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,String(v)), removeItem: k => values.delete(k) }
test('manual status wins without mutating saved position; auto status derives from real progress', () => {
 const b={location:'saved-cfi',progress:.37,lastReadAt:10}
 assert.equal(bookStatus(b),'reading');assert.equal(bookStatus({...b,readingStatus:'finished'}),'finished')
 assert.equal(bookStatus({...b,readingStatus:'unread'}),'unread');assert.equal(b.location,'saved-cfi');assert.equal(b.progress,.37)
 assert.equal(bookStatus({}),'unread');assert.equal(bookStatus({progress:1}),'finished')
 assert.equal(bookStatus({...b,readingStatus:'auto'}),'reading')
})
test('content dedup recognizes renamed copies, not different files with the same title; hashes are cached', async () => {
 const a=new Blob(['content A']), b=new Blob(['content B']), hashes=createMemorySyncStore('test');let reads=0
 const storage={listBooks:async()=>[{id:'a',title:'same'}],getBookFile:async()=>{reads++;return a}}
 assert.equal((await findImportedBook(storage,hashes,await sha256Blob(a))).id,'a')
 assert.equal(await findImportedBook(storage,hashes,await sha256Blob(b)),undefined);assert.equal(reads,1)
 assert.equal((await findImportedBook({listBooks:async()=>[{id:'cloud',cloudHash:await sha256Blob(b)}]},hashes,await sha256Blob(b))).id,'cloud')
})
test('simultaneous import check+insert is serial and a failure does not poison subsequent imports', async () => {
 const queue=createImportQueue();let count=0
 const insert=()=>queue(async()=>{if(count)return 'duplicate';await new Promise(r=>setTimeout(r,5));count++;return 'new'})
 assert.deepEqual(await Promise.all([insert(),insert()]),['new','duplicate']);assert.equal(count,1)
 await assert.rejects(queue(async()=>{throw Error('disk full')}));assert.equal(await queue(async()=>42),42)
})
test('crash recovery survives a failed disk write, ignores invalid/newer disk positions, and clears only committed updates',async()=>{
 values.clear();let book={id:'book',title:'test',lastReadAt:1,location:'old',progress:.1},fail=true
 const storage={getBook:async()=>({...book}),updateBook:async(id,p)=>{if(fail)throw Error('disk full');Object.assign(book,p)}}
 const first=journalProgress('book','new-cfi',.7);await assert.rejects(persistProgress(storage,'book',first))
 assert.equal(readProgressJournal('book').location,'new-cfi');assert.equal(recoverBookProgress({...book}).progress,.7)
 const second=journalProgress('book','newest-cfi',.8);fail=false
 await Promise.all([persistProgress(storage,'book',first),persistProgress(storage,'book',second)])
 assert.equal(book.location,'newest-cfi');assert.equal(readProgressJournal('book'),null)
 assert.equal(recentProgress('book').location,'newest-cfi');forgetProgressJournal('book');assert.equal(recentProgress('book'),undefined)
 const older=journalProgress('book','stale',.2);book.lastReadAt=older.lastReadAt+10
 await persistProgress(storage,'book',older);assert.equal(book.location,'newest-cfi')
 values.set('bookisland-progress-journal:book',JSON.stringify({location:'bad',progress:NaN,lastReadAt:20}));assert.equal(readProgressJournal('book'),null)
 assert.equal(journalProgress('book','',.5),null);assert.equal(journalProgress('book','x',NaN),null)
})
test('invalid CFI or renderer failure falls back to valid bounded progress',async()=>{
 const calls=[];const view={resolveNavigation:v=>typeof v==='string'?{index:0,anchor:()=>{throw Error('stale node')}}:{index:1,anchor:.4},book:{sections:[{},{}]},renderer:{goTo:async({anchor})=>anchor({})},goToFraction:async f=>calls.push(f)}
 await restoreReader(view,'stale',.6);assert.deepEqual(calls,[.6])
 view.renderer.goTo=async()=>{throw Error('detached document')};await restoreReader(view,'stale',NaN);assert.equal(calls.at(-1),0)
 view.resolveNavigation=()=>{throw Error('bad index')};await restoreReader(view,'stale',9);assert.equal(calls.at(-1),1)
})
test('manual reading status and typography survive sync metadata and migration whitelisting',()=>{
 const meta={title:'T',author:'A',format:'epub',fileName:'t.epub',tags:[],addedAt:1,readingStatus:'finished'}
 assert.equal(bookMetaFrom(meta).readingStatus,'finished');assert.equal(bookMetaFrom({...meta,readingStatus:'auto'}).readingStatus,'auto')
 assert.deepEqual(portableSettings({'reader.fontWeight':600,'reader.paragraphSpacing':1.2}),{'reader.fontWeight':600,'reader.paragraphSpacing':1.2})
 assert.deepEqual(portableSettings({'reader.fontWeight':999,'reader.paragraphSpacing':NaN}),{})
})

test('an unreadable old file or unavailable hash cache does not block other readable imports',async()=>{
 const blob=new Blob(['readable content']), hash=await sha256Blob(blob)
 const cache={getHashes:async()=>{throw Error('cache unavailable')},setHash:async()=>{throw Error('cache unavailable')}}
 const storage={listBooks:async()=>[{id:'missing'},{id:'readable'}],getBookFile:async id=>{if(id==='missing')throw Error('missing old file');return blob}}
 assert.equal((await findImportedBook(storage,cache,hash)).id,'readable')
})
