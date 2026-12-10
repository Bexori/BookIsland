import assert from 'node:assert/strict'
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { digest, verifyAssets, windowsAssetName } from './verify-release-assets.mjs'
try {
  const { values } = parseArgs({ options: { tag: { type: 'string' }, file: { type: 'string' }, out: { type: 'string' } } })
  assert.ok(values.tag && values.file, '--tag and --file are required')
  const name = windowsAssetName(values.tag), source = resolve(values.file)
  assert.equal(basename(source), name, 'Installer filename must match the release version')
  const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()
  assert.equal(git(['status', '--porcelain']), '', 'Commit source changes before preparing a release')
  const head = git(['rev-parse', 'HEAD'])
  assert.equal(git(['rev-list', '-n', '1', values.tag]), head, 'Release tag must point to HEAD')
  execFileSync(process.execPath, ['scripts/check-release.mjs', '--tag', values.tag], { stdio: 'inherit' })
  const out = resolve(values.out || 'src-tauri/target/release-assets/' + values.tag)
  mkdirSync(out, { recursive: true })
  const bytes = readFileSync(source), hash = digest(bytes), destination = resolve(out, name)
  if (existsSync(destination)) assert.equal(digest(readFileSync(destination)), hash, 'Output already contains a different installer')
  else copyFileSync(source, destination, constants.COPYFILE_EXCL)
  const manifest = { tag: values.tag, platform: 'windows-x64', sourceCommit: head, file: name, sha256: hash }
  writeFileSync(resolve(out, 'RELEASE-MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(resolve(out, 'SHA256SUMS'), [name, 'RELEASE-MANIFEST.json'].map(n => digest(readFileSync(resolve(out, n))) + '  ' + n).join('\n') + '\n')
  console.log(JSON.stringify({ directory: out, ...verifyAssets(out, values.tag, head) }))
} catch (error) { console.error(error.message); process.exitCode = 1 }
