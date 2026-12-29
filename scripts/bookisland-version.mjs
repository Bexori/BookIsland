import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function versionParts(value) {
  assert.match(value, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'Use a numeric X.Y.Z version without leading zeros')
  const parts = value.split('.').map(Number)
  assert.ok(parts.every(Number.isSafeInteger), 'Version is too large')
  return parts
}
function newer(next, previous) {
  const a = versionParts(next), b = versionParts(previous)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
/** Validate every input before writing any version file. */
export function planVersion(root, platform, version, androidCode) {
  versionParts(version)
  assert.ok(['desktop', 'app'].includes(platform), 'Platform must be desktop or app')
  const files = new Map()
  const load = p => { if (!files.has(p)) files.set(p, readFileSync(resolve(root, p), 'utf8')); return files.get(p) }
  const json = p => JSON.parse(load(p))
  const changes = new Map()
  const jsonVersion = p => changes.set(p, load(p).replace(/("version"\s*:\s*")[^"]+"/, '$1' + version + '"'))
  if (platform === 'desktop') {
    assert.equal(androidCode, undefined, '--android-code applies only to app releases')
    const pkg = json('package.json'), lock = json('package-lock.json'), conf = json('src-tauri/tauri.conf.json')
    const toml = load('src-tauri/Cargo.toml'), cargoLock = load('src-tauri/Cargo.lock')
    const block = cargoLock.match(/\[\[package\]\]\r?\nname = "bookisland"\r?\nversion = "([^"]+)"/)
    const rust = toml.match(/^version = "([^"]+)"/m)
    assert.ok(block && rust, 'Cannot find Rust package version')
    for (const current of [lock.version, lock.packages?.['']?.version, conf.version, block[1], rust[1]]) assert.equal(current, pkg.version, 'Desktop versions are inconsistent; resolve before bumping')
    assert.ok(newer(version, pkg.version), 'New desktop version must increase')
    for (const p of ['package.json', 'src-tauri/tauri.conf.json']) jsonVersion(p)
    const updatedLock = JSON.parse(load('package-lock.json'))
    updatedLock.version = version; updatedLock.packages[''].version = version
    changes.set('package-lock.json', JSON.stringify(updatedLock, null, 2) + '\n')
    changes.set('src-tauri/Cargo.toml', toml.replace(/^(version = ")[^"]+"/m, '$1' + version + '"'))
    changes.set('src-tauri/Cargo.lock', cargoLock.replace(/(\[\[package\]\]\r?\nname = "bookisland"\r?\nversion = ")[^"]+"/, '$1' + version + '"'))
  } else {
    const android = json('src-tauri/tauri.android.conf.json'), ios = json('src-tauri/tauri.ios.conf.json')
    assert.ok(newer(version, android.version) && newer(version, ios.version), 'New app version must increase for Android and iOS')
    const config = json('src-tauri/tauri.conf.json'), previous = config.bundle?.android?.versionCode
    assert.ok(Number.isSafeInteger(previous), 'Explicit previous Android versionCode is required')
    const code = androidCode === undefined ? previous + 1 : Number(androidCode)
    assert.ok(Number.isSafeInteger(code) && code > previous && code <= 2100000000, 'Android versionCode must increase and remain valid')
    for (const p of ['src-tauri/tauri.android.conf.json', 'src-tauri/tauri.ios.conf.json']) jsonVersion(p)
    changes.set('src-tauri/tauri.conf.json', load('src-tauri/tauri.conf.json').replace(/("versionCode"\s*:\s*)\d+/, '$1' + code))
  }
  return changes
}
export function applyVersion(root, changes) {
  for (const [p, contents] of changes) writeFileSync(resolve(root, p), contents)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), platform = args.shift(), version = args.shift()
    let dryRun = false, code
    while (args.length) {
      const arg = args.shift()
      if (arg === '--dry-run') dryRun = true
      else if (arg === '--android-code') { code = args.shift(); assert.ok(code, '--android-code needs a value') }
      else throw Error('Unknown argument: ' + arg)
    }
    const changes = planVersion(process.cwd(), platform, version, code)
    if (!dryRun) applyVersion(process.cwd(), changes)
    console.log((dryRun ? 'Dry run: ' : 'Updated: ') + [...changes.keys()].join(', '))
    console.log('Release tag: ' + (platform === 'desktop' ? 'v' : 'app-v') + version)
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
