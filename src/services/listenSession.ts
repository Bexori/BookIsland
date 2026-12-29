import { reactive } from 'vue'

export type ListenSessionState = 'stopped' | 'playing' | 'paused' | 'buffering'
type Controls = { toggle: () => void; stop: () => void }
let pending: { bookId: string; cancel: () => void } | null = null

export function registerPendingListenRequest(bookId: string, cancel: () => void) {
  const request = { bookId, cancel }
  pending = request
  return () => { if (pending === request) pending = null }
}

let owner: { bookId: string; player: { dispose(): void } } | null = null

/** Only one book owns the audio device. A late callback from an old reader cannot replace it. */
export function registerListenPlayer(bookId: string, player: { dispose(): void }) {
  if (owner && owner.player !== player) {
    const previous = owner
    listenSession.controls?.stop()
    previous.player.dispose()
  }
  owner = { bookId, player }
}

export const listenSession = reactive({
  bookId: '',
  title: '',
  state: 'stopped' as ListenSessionState,
  controls: null as Controls | null,
})

export function publishListenSession(bookId: string, title: string, state: ListenSessionState, controls: Controls) {
  if (owner && owner.bookId !== bookId) return
  listenSession.bookId = bookId
  listenSession.title = title
  listenSession.state = state
  listenSession.controls = state === 'stopped' ? null : controls
}

export function clearListenSession(bookId: string) {
  if (owner?.bookId === bookId) { const player = owner.player; owner = null; player.dispose() }
  if (listenSession.bookId !== bookId) return
  listenSession.bookId = ''
  listenSession.title = ''
  listenSession.state = 'stopped'
  listenSession.controls = null
}

export function stopListenSessionForBook(bookId: string) {
  if (pending?.bookId === bookId) { const request = pending; pending = null; request.cancel() }
  if (listenSession.bookId === bookId) listenSession.controls?.stop()
}

/** Cancel both pending starts and active playback before an explicit data restore. */
export function stopAllListenSessions() {
  if (pending) { const request=pending; pending=null; request.cancel() }
  listenSession.controls?.stop()
}
