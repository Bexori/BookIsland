import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
export function windowsAssetName(tag) {
  assert.match(tag, /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Expected desktop tag vX.Y.Z')
  return 'BookIsland_' + tag.slice(1) + '_x64-setup.exe'
}
/** Check the complete published file set, not only files named in the checksum list. */
export function verifyAssets(dir, tag, sourceCommit) {
  const installer = windowsAssetName(tag)
  const entries = readdirSync(dir, { withFileTypes: true })
  assert.ok(entries.every(e => e.isFile() && !e.isSymbolicLink()), 'Only regular files are allowed')
  const names = entries.map(e => e.name).sort()
  const allowed = new Set([installer, 'SHA256SUMS', 'RELEASE-MANIFEST.json'])
  assert.ok(names.includes(installer) && names.includes('SHA256SUMS'), 'Installer and SHA256SUMS are required')
  assert.ok(names.every(n => allowed.has(n)), 'Unexpected release file')
  const hashes = new Map()
  for (const line of readFileSync(resolve(dir, 'SHA256SUMS'), 'utf8').trim().split(/\r?\n/)) {
    const match = line.match(/^([a-f0-9]{64})[ \t]+\*?([^\/\\]+)$/i)
    assert.ok(match && allowed.has(match[2]) && match[2] !== 'SHA256SUMS', 'Invalid checksum entry')
    assert.ok(!hashes.has(match[2]), 'Duplicate checksum entry')
    hashes.set(match[2], match[1].toLowerCase())
  }
  assert.deepEqual([...hashes.keys()].sort(), names.filter(n => n !== 'SHA256SUMS'), 'Checksums must cover every asset')
  for (const [name, expected] of hashes) assert.equal(digest(readFileSync(resolve(dir, name))), expected, 'Checksum mismatch: ' + name)
  const manifestPath = resolve(dir, 'RELEASE-MANIFEST.json')
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert.equal(manifest.tag, tag); assert.equal(manifest.platform, 'windows-x64')
    if (sourceCommit) assert.equal(manifest.sourceCommit, sourceCommit, 'Source revision differs from the release tag')
    assert.equal(manifest.file, installer); assert.equal(manifest.sha256, hashes.get(installer))
  }
  return { tag, files: names }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { tag: { type: 'string' }, dir: { type: 'string' }, 'source-commit': { type: 'string' } } })
    assert.ok(values.dir && values.tag, '--tag and --dir are required')
    console.log(JSON.stringify(verifyAssets(values.dir, values.tag, values['source-commit'])))
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
