import assert from 'node:assert/strict'
import { test, afterEach } from 'node:test'
import { registerHooks } from 'node:module'
import { reactive, nextTick } from 'vue'
const players = [], sources = [], media = [], marks = [], opens = new Map()
const settings = reactive({ ttsEngine: 'cloud', ttsRate: 1 })
globalThis.__sessionTest = { players, sources, media, marks, settings, opens }
const stub = code => 'data:text/javascript,' + encodeURIComponent(code)
const modules = {
  './listenPlayer': stub(`const e=globalThis.__sessionTest;
    export class ListenPlayer {
      constructor(cb) { this.cb=cb; this.plays=[]; this.disposed=0; this.paused=0; e.players.push(this) }
      play(feed) { this.plays.push(feed) } pause() { this.paused++ } resume() { this.resumed=true }
      invalidate() { this.invalidated=true } dispose() { this.disposed++ }
      takeListeningSeconds() { return 0 }
      async fadeOut() { return 'done' }
    }`),
  './listenBookSource': stub("export const openListenBook=id=>globalThis.__sessionTest.opens.get(id)()"),
  './listenMediaBridge': stub(`export function listenMediaBridge(command) {
    const item={command, closed:0, updates:[], update(info){ this.updates.push(info) }, close(){ this.closed++ }};
    globalThis.__sessionTest.media.push(item); return item;
  }`),
  '../stores/settings': stub("export const useSettings=()=>globalThis.__sessionTest.settings"),
  './readAloud': stub("export const saveListenBookmark=(id,mark)=>globalThis.__sessionTest.marks.push({id,mark})"),
  './cloudTts': stub("export const cloudSignature=()=>''"),
  './tts': stub("export const resetEdgeFailure=()=>{}"),
  './localLlm': stub("export const localVoiceReady=()=>false"),
  './toast': stub("export const toast=()=>{}"),
  '../i18n': stub("export const t=key=>key"),
}
const hook = registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/src/services/listening.ts')) {
    if (modules[specifier]) return { url:modules[specifier], shortCircuit:true }
    if (specifier.startsWith('./')) return next(specifier+'.ts',context)
  }
  return next(specifier, context)
}})
const runtime = await import('../src/services/listening.ts')
const { listening, playListening, stopListening, pauseListening, resumeListening, skipListening, setListeningSleep } = runtime
const { listenSession, stopListenSessionForBook } = await import('../src/services/listenSession.ts')
const deferred = () => { let resolve; const promise = new Promise(r=>{resolve=r}); return {promise,resolve} }
function source(id) {
  const record = (key, chapterId='one') => ({ key, index:Number(key.split(':')[0]), pos:{block:0,sentence:0}, cfi:'epubcfi('+key+')', text:'正文', chapter:chapterId, chapterId, fraction:.3 })
  const item = { id, closed:0, meta:{title:id}, records:new Map(),
    feed(index,pos){return {index,pos}}, position(key){return this.records.get(key)},
    async move(){return record('1:0:0')}, close(){this.closed++},
    sentence(key,chapter='one'){const p=record(key,chapter); this.records.set(key,p); players.at(-1).cb.onSentenceStart(key); return p},
  }
  sources.push(item); opens.set(id,()=>Promise.resolve(item)); return item
}
afterEach(() => { stopListening(); opens.clear() })
test('stop cancels an unfinished book load and destroys its late result', async () => {
  const a=source('a'), gate=deferred()
  opens.set('a',()=>gate.promise)
  const pending=playListening('a',0,null)
  stopListening(); gate.resolve(a); await pending
  assert.equal(a.closed,1)
  assert.equal(listening.state,'stopped')
})
test('latest book request wins; replacing it disposes audio, book, media and effects once', async () => {
  const a=source('a'); await playListening('a',0,null)
  const old=players.at(-1), oldMedia=media.at(-1)
  const b=source('b'), gate=deferred(); opens.set('b',()=>gate.promise)
  const pending=playListening('b',0,null)
  const c=source('c'); await playListening('c',0,null)
  gate.resolve(b); await pending
  assert.equal(listening.bookId,'c'); assert.equal(b.closed,1)
  assert.equal(a.closed,1); assert.equal(old.disposed,1); assert.equal(oldMedia.closed,1)
  old.cb.onSentenceStart('0:9:9'); old.cb.onEnd('finished'); old.cb.onBuffering(true)
  assert.equal(listening.bookId,'c'); assert.equal(listening.buffering,false)
  stopListening(); stopListening()
  assert.equal(c.closed,1); assert.equal(players.at(-1).disposed,1)
})
test('sentence bookmarks and chapter timer work without any mounted reader', async () => {
  const a=source('a'); await playListening('a',0,null)
  a.sentence('0:0:0')
  assert.equal(marks.at(-1).id,'a')
  assert.equal(marks.at(-1).mark.cfi,'epubcfi(0:0:0)')
  setListeningSleep('chapter')
  a.sentence('1:0:0','two')
  assert.equal(listening.state,'paused')
  assert.equal(listening.position.index,1)
  assert.equal(listening.sleepMode,0)
  resumeListening()
  assert.equal(players.at(-1).plays.at(-1).index,1)
  assert.equal(listening.state,'playing')
  listenSession.controls.stop()
  assert.equal(listening.state,'stopped')
})
test('settings changed while paused restart the current sentence on resume outside the reader', async () => {
  const a=source('a'); await playListening('a',0,null); a.sentence('0:0:0')
  pauseListening(); settings.ttsRate=1.5; await nextTick()
  const player=players.at(-1), before=player.plays.length
  resumeListening()
  assert.equal(player.plays.length,before+1)
  assert.equal(player.plays.at(-1).index,0)
})
test('an obsolete asynchronous skip cannot move or restart the next book', async () => {
  const a=source('a'); await playListening('a',0,null); a.sentence('0:0:0')
  const gate=deferred(); a.move=()=>gate.promise
  const pending=skipListening('sentence',1)
  const b=source('b'); await playListening('b',0,null)
  const player=players.at(-1)
  gate.resolve({key:'1:0:0',index:1,pos:{block:0,sentence:0}})
  await pending
  assert.equal(listening.bookId,'b'); assert.equal(player.plays.length,1)
  stopListenSessionForBook('b')
  assert.equal(listening.state,'stopped'); assert.equal(b.closed,1)
})
test('deleting a book while it opens cancels the pending session', async () => {
  const a=source('pending-delete'), gate=deferred()
  opens.set('pending-delete',()=>gate.promise)
  const pending=playListening('pending-delete',0,null)
  stopListenSessionForBook('pending-delete')
  gate.resolve(a); await pending
  assert.equal(a.closed,1)
  assert.equal(listening.pendingBookId,'')
  assert.equal(listening.state,'stopped')
})
test('media pause toggles back to resume without mounting a reader', async () => {
  const a=source('media'); await playListening('media',0,null); a.sentence('0:0:0')
  const controls=media.at(-1)
  controls.command('pause'); assert.equal(listening.state,'paused')
  controls.command('pause'); assert.equal(listening.state,'playing')
  controls.command('play'); assert.equal(listening.state,'playing')
})
test.after(() => hook.deregister())
