import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { SITE_URL, SITE_PRIVACY_URL, SITE_MANUAL_URL, SITE_DOWNLOAD_SECTION, siteUrlForRepoPath } from '../src/services/siteLinks.ts'
test('project links and documentation use the personal repository', () => {
  assert.equal(SITE_URL, 'https://github.com/Bexori/BookIsland')
  assert.equal(SITE_DOWNLOAD_SECTION, SITE_URL + '/releases')
  assert.equal(siteUrlForRepoPath('docs/manual/README.md'), SITE_MANUAL_URL)
  assert.equal(siteUrlForRepoPath('README.md#download'), SITE_URL + '/blob/main/README.md#download')
  assert.equal(siteUrlForRepoPath('docs/ambient-sources.md#sources'), SITE_URL + '/blob/main/docs/ambient-sources.md#sources')
})
test('privacy points to this fork and exists locally', () => {
  assert.equal(siteUrlForRepoPath('docs/privacy.md'), SITE_PRIVACY_URL)
  assert.ok(existsSync(new URL('../docs/bookisland-privacy.md', import.meta.url)))
})
test('documentation paths cannot escape the repository', () => {
  for (const p of ['../secret', 'https://evil.example/file', 'docs/../secret']) assert.throws(() => siteUrlForRepoPath(p))
})
