import assert from 'node:assert/strict'
import { test } from 'node:test'
import { captureCloudProfile, applyCloudProfile } from '../src/services/cloudTtsProfiles.ts'
import { restoreReader } from '../src/services/restoreReader.ts'
import { registerListenPlayer, publishListenSession, clearListenSession, listenSession } from '../src/services/listenSession.ts'

test('API profile captures only the selected provider and applies without erasing other providers', () => {
  const settings = { cloudTtsProvider: 'mimo', mimoApiKey: 'mimo-secret', mimoVoice: '冰糖', minimaxApiKey: 'other-secret', httpProxy: 'private-proxy' }
  const config = captureCloudProfile(settings)
  assert.deepEqual(config, { cloudTtsProvider: 'mimo', mimoApiKey: 'mimo-secret', mimoVoice: '冰糖' })
  const next = { cloudTtsProvider: 'minimax', minimaxApiKey: 'keep' }
  applyCloudProfile(next, { id: 'a', name: 'MiMo', config })
  assert.equal(next.mimoApiKey, 'mimo-secret')
  assert.equal(next.minimaxApiKey, 'keep')
  applyCloudProfile(next, { config: { cloudTtsProvider: '__proto__' } })
  assert.equal(next.cloudTtsProvider, 'mimo')
})

test('replacing a session stops/disposes its owner; stale old callbacks cannot overwrite or clear new state', () => {
  let disposedA = 0, disposedB = 0, stoppedA = 0
  registerListenPlayer('a', { dispose() { disposedA++ } })
  publishListenSession('a', 'A', 'playing', { toggle() {}, stop() { stoppedA++ } })
  registerListenPlayer('b', { dispose() { disposedB++ } })
  publishListenSession('b', 'B', 'paused', { toggle() {}, stop() {} })
  publishListenSession('a', 'stale', 'playing', { toggle() {}, stop() {} })
  clearListenSession('a')
  assert.equal(stoppedA, 1)
  assert.equal(disposedA, 1)
  assert.equal(disposedB, 0)
  assert.equal(listenSession.bookId, 'b')
  assert.equal(listenSession.state, 'paused')
  clearListenSession('b')
  clearListenSession('b')
  assert.equal(disposedB, 1)
  assert.equal(listenSession.state, 'stopped')
})

test('restoration evaluates precise CFI on the rendered document and falls back to saved fraction', async () => {
  const doc = {}, calls = []
  const view = {
    book: { sections: [{}, {}] },
    resolveNavigation(target) { return typeof target === 'string'
      ? { index: 0, anchor: actual => { assert.equal(actual, doc); throw new Error('stale CFI') } }
      : { index: 1, anchor: .4 } },
    renderer: { async goTo(target) { calls.push(target.anchor(doc)) } },
    async goToFraction(value) { calls.push(value) },
  }
  await restoreReader(view, 'epubcfi(stale)', .65)
  assert.deepEqual(calls, [0, .65])
})
