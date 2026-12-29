import { pumpListenTimers } from './audioQueue'
import { nativeMediaControls, onMediaControlsButton, syncMediaControls, type MediaControlsAction } from './systemMediaControls'

type Info = { state: 'playing' | 'paused' | 'stopped'; title: string; artist: string; album: string; chapter: string }
const actions = ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward'] as const

/** System and Android media ownership follows the audio session, never a reader page. */
export function listenMediaBridge(command: (action: MediaControlsAction | 'seekbackward' | 'seekforward') => void, onPump?: () => void) {
  let closed = false
  const dispatch: typeof command = action => { if (!closed) command(action) }
  const stopNative = nativeMediaControls() ? onMediaControlsButton(dispatch).catch(() => () => {}) : null
  const host = globalThis as any
  const androidKey = (key: string) => dispatch(key === 'next' ? 'nexttrack' : key === 'prev' ? 'previoustrack' : key as MediaControlsAction)
  host.__bookislandMediaKey = androidKey
  const pump = () => { if (!closed) { pumpListenTimers(); onPump?.() } }
  host.__bookislandListenPump = pump
  const ms = navigator.mediaSession
  for (const action of actions) { try { ms?.setActionHandler(action, () => dispatch(action)) } catch { /* unsupported */ } }
  function update(info: Info) {
    if (closed) return
    void syncMediaControls(info)
    try {
      host.BookIslandListen?.setState(info.state, info.album, info.chapter)
      if (ms) {
        ms.playbackState = info.state === 'stopped' ? 'none' : info.state
        if (typeof MediaMetadata !== 'undefined') ms.metadata = info.state === 'stopped' ? null : new MediaMetadata(info)
      }
    } catch { /* missing native bridge */ }
  }
  return {
    update,
    close() {
      if (closed) return
      update({ state: 'stopped', title: '', artist: '', album: '', chapter: '' })
      closed = true
      void stopNative?.then(stop => stop())
      if (host.__bookislandListenPump === pump) delete host.__bookislandListenPump
      if (host.__bookislandMediaKey === androidKey) delete host.__bookislandMediaKey
      for (const action of actions) { try { ms?.setActionHandler(action, null) } catch { /* unsupported */ } }
    },
  }
}
