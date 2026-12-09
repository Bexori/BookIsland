import { reactive } from 'vue'

/** Persistent feedback, shared by the reader and the cross-page player. Never stores raw errors or secrets. */
export const speechStatus = reactive({ fallback: '', errorCode: '', failed: false })
export function resetSpeechStatus() {
  speechStatus.fallback = ''
  speechStatus.errorCode = ''
  speechStatus.failed = false
}
export function reportSpeechFallback(engine: 'local' | 'system', errorCode = '') {
  speechStatus.fallback = engine
  speechStatus.errorCode = errorCode
  speechStatus.failed = true
}
