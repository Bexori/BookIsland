import { pumpListenTimers } from './audioQueue'
import { nativeMediaControls, onMediaControlsButton, syncMediaControls, type MediaControlsAction } from './systemMediaControls'

type Info = { state: 'playing' | 'paused' | 'stopped'; title: string; artist: string; album: string; chapter: string }
const actions = ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward'] as const

/** System and Android media ownership follows the audio session, never a reader page. */
export function listenMediaBridge(command: (action: MediaControlsAction | 'seekbackward' | 'seekforward') => void) {
  let closed = false
  const dispatch: typeof command = action => { if (!closed) command(action) }
  const stopNative = nativeMediaControls() ? onMediaControlsButton(dispatch).catch(() => () => {}) : null
  const host = globalThis as any
  const androidKey = (key: string) => dispatch(key === 'next' ? 'nexttrack' : key === 'prev' ? 'previoustrack' : key as MediaControlsAction)
  host.__lightreadMediaKey = androidKey
  host.__lightreadListenPump = pumpListenTimers
  const ms = navigator.mediaSession
  for (const action of actions) { try { ms?.setActionHandler(action, () => dispatch(action)) } catch { /* unsupported */ } }
  function update(info: Info) {
    if (closed) return
    void syncMediaControls(info)
    try {
      host.LightReadListen?.setState(info.state, info.album, info.chapter)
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
      if (host.__lightreadMediaKey === androidKey) delete host.__lightreadMediaKey
      for (const action of actions) { try { ms?.setActionHandler(action, null) } catch { /* unsupported */ } }
    },
  }
}
