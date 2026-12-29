import { listeningLog } from './listeningLog'
import { createListeningMeter } from './listeningMeter'
import { effectScope, reactive, watch, type EffectScope } from 'vue'
import { ListenPlayer } from './listenPlayer'
import { openListenBook, type ListenBookSource, type SpokenPosition } from './listenBookSource'
import { listenMediaBridge } from './listenMediaBridge'
import { registerListenPlayer, publishListenSession, clearListenSession, registerPendingListenRequest } from './listenSession'
import { saveListenBookmark, type CursorPos } from './readAloud'
import { useSettings } from '../stores/settings'
import { cloudSignature } from './cloudTts'
import { resetEdgeFailure } from './tts'
import { localVoiceReady } from './localLlm'
import { mediaKeyCommand } from './listenMediaKeys'
import { toast } from './toast'
import { t } from '../i18n'

export type SleepMode = 0 | 15 | 30 | 60 | 'chapter'
export const listening = reactive({
  sessionSeconds: 0, bookId: '', pendingBookId: '', localTooSlow: false, state: 'stopped' as 'stopped' | 'playing' | 'paused', buffering: false,
  position: null as SpokenPosition | null, sleepMode: 0 as SleepMode, sleepAt: 0, sleepFading: false,
  end: '' as 'finished' | 'error' | '', endVersion: 0, sleepPauseVersion: 0, endedBookId: '',
})
type Session = {
  lastMeterFlush?: number; meter: ReturnType<typeof createListeningMeter>; meterTimer?: ReturnType<typeof setInterval>;
  id: string; source: ListenBookSource; player: ListenPlayer; scope: EffectScope
  media: ReturnType<typeof listenMediaBridge>; disposed: boolean; restart: boolean
  sleepTimer?: ReturnType<typeof setTimeout>; restartTimer?: ReturnType<typeof setTimeout>
  sleepChapter?: string; sentenceStop: boolean; jump: number; settingsKey: string; stutters: number
}
let active: Session | null = null
let intent = 0

function signature() {
  const s = useSettings()
  return JSON.stringify([s.ttsEngine, s.ttsRate, s.edgeVoice, s.localVoiceId, s.qwenVoice, localVoiceReady(), s.ttsVoice,
    cloudSignature(s), s.zhConvert, s.sapiVoice, s.minimaxApiKey, s.doubaoApiKey, s.doubaoAppId, s.mimoApiKey, s.customTtsApiKey])
}
function sync(session: Session) {
  if (active !== session || session.disposed) return
  const state = listening.state === 'stopped' ? 'stopped' : listening.buffering && listening.state === 'playing' ? 'buffering' : listening.state
  publishListenSession(session.id, session.source.meta.title, state, { toggle: () => listening.state === 'playing' ? pauseListening() : resumeListening(), stop: stopListening })
  session.media.update({ state: listening.state, title: listening.position?.chapter || session.source.meta.title,
    artist: session.source.meta.author ?? '', album: session.source.meta.title, chapter: listening.position?.chapter ?? '' })
}
function sampleTime(session: Session, flush = false) {
  session.meter.sample(session.player.takeListeningSeconds(), Date.now())
  if (session === active || !active) listening.sessionSeconds = session.meter.total
  if (flush || Date.now() - (session.lastMeterFlush ?? 0) >= 15000) {
    session.lastMeterFlush = Date.now()
    void session.meter.flush().catch(error => console.warn('[listening time]', error))
  }
}
function release(session: Session) {
  if (session.disposed) return
  sampleTime(session, true)
  clearInterval(session.meterTimer)

  session.disposed = true
  clearTimeout(session.sleepTimer); clearTimeout(session.restartTimer)
  session.scope.stop(); session.media.close(); session.player.dispose(); session.source.close()
}
export function stopListening() {
  intent++
  const previous = active
  active = null
  if (previous) { release(previous); clearListenSession(previous.id) }
  Object.assign(listening, { bookId: '', pendingBookId: '', localTooSlow: false, state: 'stopped', buffering: false, position: null, sleepMode: 0, sleepAt: 0, sleepFading: false })
}
function end(session: Session, reason: 'finished' | 'stopped' | 'error') {
  if (session !== active || reason === 'stopped') return
  listening.end = reason; listening.endedBookId = session.id; listening.endVersion++
  toast(t(reason === 'finished' ? 'tts.bookFinished' : 'tts.error'), reason === 'finished' ? 'success' : 'error')
  stopListening()
}
function savePosition(session: Session, position: SpokenPosition) {
  listening.position = position
  saveListenBookmark(session.id, { cfi: position.cfi, chapter: position.chapter, snippet: position.text.slice(0, 28), at: Date.now() })
}
function sentenceStarted(session: Session, key: string) {
  if (session !== active) return
  const position = session.source.position(key)
  if (!position) return
  const stopAtChapter = listening.sleepMode === 'chapter' && session.sleepChapter !== undefined && session.sleepChapter !== position.chapterId
  savePosition(session, position)
  if (listening.sleepMode === 'chapter' && session.sleepChapter === undefined) session.sleepChapter = position.chapterId
  if (stopAtChapter || session.sentenceStop) {
    pauseListening(); session.restart = true; setListeningSleep(0); sleepNotice(session)
  } else if (listening.sleepAt && !listening.sleepFading && Date.now() >= listening.sleepAt - 3000) void expireSleep(session)
  sync(session)
}
export async function playListening(bookId: string, index: number, pos: CursorPos | null) {
  const request = ++intent
  let session = active?.id === bookId ? active : null
  if (!session) {
    listening.pendingBookId = bookId
    const clearPending = registerPendingListenRequest(bookId, () => { if (request === intent) { intent++; listening.pendingBookId = '' } })
    let source: ListenBookSource
    try { source = await openListenBook(bookId) } catch (error) {
      if (request === intent) { listening.pendingBookId = ''; toast(t('tts.error'), 'error') }
      console.error(error); return
    } finally { clearPending() }
    if (request !== intent) { source.close(); return }
    const pendingSleep = listening.bookId === bookId ? listening.sleepMode : 0
    stopListening()
    // stopListening invalidates old work; this request now owns the loaded source.
    intent++
    const scope = effectScope(true)
    const media = listenMediaBridge(action => {
      if (action === 'stop') stopListening()
      else if (action === 'play' || action === 'pause') {
        const command = mediaKeyCommand(action, listening.state)
        if (command === 'pause') pauseListening()
        else if (command === 'resume') resumeListening()
      } else void skipListening(action.startsWith('seek') ? 'sentence' : 'paragraph', action === 'nexttrack' || action === 'seekforward' ? 1 : -1)
    }, () => { if (active === created) sampleTime(created) })
    const created = { id: bookId, source, scope, media, disposed: false, restart: false, sentenceStop: false, jump: 0, settingsKey: signature(), stutters: 0 } as Session
    created.player = new ListenPlayer({
      canUseSystemSpeech: () => typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined',
      onSentenceStart: key => sentenceStarted(created, key),
      onBuffering: waiting => { if (active === created) {
        listening.buffering = waiting
        if (waiting && listening.position && useSettings().ttsEngine === 'local' && ++created.stutters === 2) {
          listening.localTooSlow = true; toast(t('tts.localSlow'), 'info', 5000)
        }
        sync(created)
      } },
      onEnd: reason => end(created, reason),
    })
    created.meter = createListeningMeter((seconds, at) => listeningLog.recordReading({id: bookId, title: source.meta.title, kind: source.meta.kind}, seconds, at))
    let beats = 0
    created.meterTimer = setInterval(() => sampleTime(created, ++beats % 15 === 0), 1000)
    listening.sessionSeconds = 0
    session = active = created
    registerListenPlayer(bookId, { dispose: () => release(created) })
    Object.assign(listening, { bookId, state: 'playing', buffering: false, position: null, end: '' })
    scope.run(() => watch(signature, key => {
      if (active !== created || key === created.settingsKey) return

      created.settingsKey = key
      created.stutters = 0; listening.localTooSlow = false
      resetEdgeFailure()
      clearTimeout(created.restartTimer)
      if (listening.state === 'paused') { created.restart = true; return }
      created.player.invalidate()
      created.restartTimer = setTimeout(() => restartListening(), 400)
    }))
    if (pendingSleep) setListeningSleep(pendingSleep)
  }
  resetEdgeFailure()
  clearTimeout(session.restartTimer)
  listening.pendingBookId = ''
  listening.state = 'playing'
  session.restart = false; session.sentenceStop = false; session.sleepChapter = undefined; session.jump++
  // Retain no component callbacks or reader-created feed.
  session.player.play(session.source.feed(index, pos))
  sync(session)
}
export function pauseListening() {
  if (!active || listening.state !== 'playing') return
  active.jump++
  active.player.pause(); sampleTime(active, true); listening.state = 'paused'; sync(active)
}
export function resumeListening() {
  if (!active || listening.state !== 'paused') return
  listening.state = 'playing'
  if (active.restart) { active.restart = false; restartListening() } else active.player.resume()
  sync(active)
}
export function restartListening() {
  const session = active, position = listening.position
  if (!session || !position) return
  if (listening.state === 'paused') { session.restart = true; return }
  session.player.play(session.source.feed(position.index, position.pos)); sync(session)
}
export async function skipListening(kind: 'sentence' | 'paragraph', dir: 1 | -1) {
  const session = active, position = listening.position
  if (!session || !position) return
  const jump = ++session.jump
  try {
    const target = await session.source.move(position.key, kind, dir)
    if (session !== active || jump !== session.jump || !target) return
    savePosition(session, target); session.sleepChapter = undefined
    listening.state = 'playing'; session.restart = false
    session.player.play(session.source.feed(target.index, target.pos)); sync(session)
  } catch (error) { if (session === active) { console.error(error); toast(t('tts.error'), 'error') } }
}
export function setListeningSleep(mode: SleepMode, bookId = active?.id ?? '') {
  if (active && active.id !== bookId) return
  if (!active) listening.bookId = bookId
  listening.sleepMode = mode; listening.sleepAt = 0; listening.sleepFading = false
  if (!active) return
  clearTimeout(active.sleepTimer)
  active.sentenceStop = false; active.sleepChapter = listening.position?.chapterId
  if (typeof mode === 'number' && mode > 0) {
    listening.sleepAt = Date.now() + mode * 60000
    const session = active
    session.sleepTimer = setTimeout(() => void expireSleep(session), mode * 60000 - 3000)
  }
}
function sleepNotice(session: Session) {
  listening.sleepPauseVersion++
  toast(t('tts.sleepDone'), 'info', 8000, { label: t('tts.sleepMore'), run: () => { if (active === session) { resumeListening(); setListeningSleep(15) } } })
}
async function expireSleep(session: Session) {
  if (session !== active || listening.sleepFading || listening.state !== 'playing') return
  setListeningSleep(0); listening.sleepFading = true
  const result = await session.player.fadeOut(3)
  if (session !== active) return
  listening.sleepFading = false
  if (result === 'done') { listening.state = 'paused'; session.restart = true; sync(session); sleepNotice(session) }
  else if (result === 'unsupported') {
    session.sentenceStop = true
    session.sleepTimer = setTimeout(() => { if (session === active && session.sentenceStop) { pauseListening(); session.restart = true; setListeningSleep(0); sleepNotice(session) } }, 20000)
  }
}
/** Application shutdown, independent of reader routing. */
const shutdownListening = () => stopListening()
if (typeof window !== 'undefined') window.addEventListener('pagehide', shutdownListening)
if (import.meta.hot) import.meta.hot.dispose(() => {
  window.removeEventListener('pagehide', shutdownListening)
  stopListening()
})
