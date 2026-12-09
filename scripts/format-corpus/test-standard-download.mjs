import assert from 'node:assert/strict'
import {test} from 'node:test'
import {standardDownloadRedirect} from './standard-download.mjs'
test('follow publisher download landing page without changing the original pinned file',()=>{
const u='https://standardebooks.org/ebooks/book/downloads/book.epub?source=download'
const html='<meta http-equiv="refresh" content="0; url=/ebooks/book/downloads/book.epub?download-token=abc" />'
assert.equal(standardDownloadRedirect(u,html),'https://standardebooks.org/ebooks/book/downloads/book.epub?download-token=abc')
assert.equal(standardDownloadRedirect('https://example.com/book.epub',html),null)
assert.equal(standardDownloadRedirect(u,'<meta http-equiv="refresh" content="0; url=https://other.test/file" />'),null)
assert.equal(standardDownloadRedirect(u,'<meta http-equiv="refresh" content="0; url=/different-file" />'),null)
assert.equal(standardDownloadRedirect(u,'normal book'),null)
})
