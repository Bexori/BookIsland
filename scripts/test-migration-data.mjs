import test from 'node:test'
import assert from 'node:assert/strict'
import {portableSettings,parseMigration,publicCatalogUrl,portableProvenance,useIncomingPosition,mergeMigrationReadingRows} from '../src/services/migrationData.ts'

test('portable settings whitelist excludes credentials, endpoints, paths, engines and malformed values',()=>{
 const input={'reader.fontSize':24,'reader.theme':'sepia',ttsRate:1.5,language:'zh',minimaxApiKey:'synthetic',cloudTtsProfiles:[{apiKey:'synthetic'}],webdavPass:'synthetic',libraryRoot:'C:/private',ttsEngine:'sapi','reader.fontFamily':'custom:/private','reader.gap':999,'reader.lineHeight':NaN,'__proto__.x':true}
 assert.deepEqual(portableSettings(input),{language:'zh',ttsRate:1.5,'reader.fontSize':24,'reader.theme':'sepia'})
})
test('positions follow explicit policy and newer timestamps rather than percentages',()=>{
 assert.equal(useIncomingPosition('keep-local',10,20),false)
 assert.equal(useIncomingPosition('use-backup',20,10),true)
 assert.equal(useIncomingPosition('newest',20,10),false)
 assert.equal(useIncomingPosition('newest',10,20),true)
 assert.equal(useIncomingPosition('newest',20,20),false)
})
test('migration versions and listening positions are validated; unknown settings cannot be applied',()=>{
 const data={format:'org.bookisland.migration',version:1,settings:{language:'en',aiApiKey:'synthetic'},listening:{book:{cfi:'epubcfi(/6/2)',chapter:'Chapter',snippet:'sample',at:20}}}
 assert.deepEqual(parseMigration(data).settings,{language:'en'})
 assert.throws(()=>parseMigration({...data,version:2}))
 assert.throws(()=>parseMigration({...data,listening:{book:{cfi:'x',chapter:'c',snippet:'s',at:-1}}}))
})
test('catalog credentials are stripped while ordinary search parameters remain',()=>{
 assert.equal(publicCatalogUrl('https://user:synthetic@example.test/opds?token=synthetic&q=book&api_key=synthetic'),'https://example.test/opds?q=book')
})

test('device paths and authenticated provenance do not travel with book metadata',()=>{
 assert.equal(portableProvenance('C:/private/book.txt'),undefined)
 assert.equal(portableProvenance('file:///private/book.txt'),undefined)
 assert.equal(portableProvenance('https://user:password@example.test/book?key=secret#token=secret'),'https://example.test/book')
 assert.equal(portableProvenance('Public domain collection'),'Public domain collection')
})

test('reading counter retry and later content matching never double imported time',()=>{
 const row=(id,seconds)=>({key:'device|2026-12-10|id:'+id,device:'device',day:'2026-12-10',bookId:id,title:'book',kind:'book',seconds,updatedAt:1})
 const hashes=new Map([['source','hash'],['target','hash'],['duplicate','hash']])
 const incoming=[row('source',30),row('duplicate',20)],local=[row('target',10)]
 const first=mergeMigrationReadingRows(incoming,local,hashes)
 assert.equal(first.length,1);assert.equal(first[0].key,local[0].key);assert.equal(first[0].seconds,50)
 assert.deepEqual(mergeMigrationReadingRows(incoming,first,hashes),[])
 const orphan=[row('source',30)]
 assert.deepEqual(mergeMigrationReadingRows([row('source',30)],orphan,hashes),[])
})

test('restore stops pending starts as well as active playback',async()=>{
 const {registerPendingListenRequest,listenSession,stopAllListenSessions}=await import('../src/services/listenSession.ts')
 const calls=[]
 registerPendingListenRequest('test',()=>calls.push('cancel'))
 listenSession.controls={toggle(){},stop(){calls.push('stop');listenSession.controls=null}}
 stopAllListenSessions();stopAllListenSessions()
 assert.deepEqual(calls,['cancel','stop'])
})
