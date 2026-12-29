import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { resolve, dirname, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { parseDocument } from 'yaml'
import { planVersion, applyVersion } from './bookisland-version.mjs'
import { verifyAssets, windowsAssetName, digest } from './verify-release-assets.mjs'
const files=['package.json','package-lock.json','src-tauri/Cargo.toml','src-tauri/Cargo.lock','src-tauri/tauri.conf.json','src-tauri/tauri.android.conf.json','src-tauri/tauri.ios.conf.json']
function fixture(t) {
  const root=mkdtempSync(resolve(tmpdir(),'bookisland-release-test-'))
  for(const p of files) {
    mkdirSync(dirname(resolve(root,p)),{recursive:true})
    copyFileSync(new URL('../'+p,import.meta.url),resolve(root,p))
  }
  for(const p of files.filter(p=>p.endsWith('.json'))) {
    const filename=resolve(root,p),data=JSON.parse(readFileSync(filename,'utf8'))
    data.version='0.1.0'
    if(p==='package-lock.json')data.packages[''].version='0.1.0'
    writeFileSync(filename,JSON.stringify(data,null,2))
  }
  const toml=resolve(root,'src-tauri/Cargo.toml')
  writeFileSync(toml,readFileSync(toml,'utf8').replace(/^version = "[^"]+"/m,'version = "0.1.0"'))
  const lock=resolve(root,'src-tauri/Cargo.lock')
  writeFileSync(lock,readFileSync(lock,'utf8').replace(/(name = "bookisland"\r?\nversion = )"[^"]+"/,'$1"0.1.0"'))
  t.after(()=>{
    assert.equal(dirname(root),resolve(tmpdir()))
    assert.ok(basename(root).startsWith('bookisland-release-test-'))
    rmSync(root,{recursive:true,force:true})
  })
  return root
}
const json=(root,p)=>JSON.parse(readFileSync(resolve(root,p),'utf8'))
const snapshots=root=>files.map(p=>digest(readFileSync(resolve(root,p))))
test('desktop bump synchronizes all six versions without changing app identity or dependencies',t=>{const root=fixture(t),before=json(root,'package-lock.json'),id=json(root,'src-tauri/tauri.conf.json').identifier;applyVersion(root,planVersion(root,'desktop','0.1.1'));assert.equal(json(root,'package.json').version,'0.1.1');assert.equal(json(root,'package-lock.json').packages[''].version,'0.1.1');assert.equal(json(root,'src-tauri/tauri.conf.json').version,'0.1.1');assert.match(readFileSync(resolve(root,'src-tauri/Cargo.toml'),'utf8'),/^version = "0.1.1"$/m);assert.match(readFileSync(resolve(root,'src-tauri/Cargo.lock'),'utf8'),/name = "bookisland"\r?\nversion = "0.1.1"/);assert.equal(json(root,'src-tauri/tauri.conf.json').identifier,id);assert.equal(json(root,'src-tauri/tauri.android.conf.json').version,'0.1.0');assert.deepEqual(json(root,'package-lock.json').packages['node_modules/vue'],before.packages['node_modules/vue'])})
test('app bump increments internal Android code while preserving desktop version',t=>{const root=fixture(t),old=json(root,'src-tauri/tauri.conf.json');applyVersion(root,planVersion(root,'app','0.1.1'));assert.equal(json(root,'src-tauri/tauri.android.conf.json').version,'0.1.1');assert.equal(json(root,'src-tauri/tauri.ios.conf.json').version,'0.1.1');assert.equal(json(root,'src-tauri/tauri.conf.json').bundle.android.versionCode,old.bundle.android.versionCode+1);assert.equal(json(root,'package.json').version,'0.1.0');assert.equal(json(root,'src-tauri/tauri.conf.json').version,old.version)})
test('invalid, non-increasing, or inconsistent versions fail without writes',t=>{const root=fixture(t),before=snapshots(root);for(const v of ['0.1.0','0.0.9','01.2.3','0.2.0-beta'])assert.throws(()=>planVersion(root,'desktop',v));assert.throws(()=>planVersion(root,'app','0.1.1','1'));assert.deepEqual(snapshots(root),before);const p=resolve(root,'src-tauri/tauri.conf.json'),config=json(root,'src-tauri/tauri.conf.json');config.version='0.0.1';writeFileSync(p,JSON.stringify(config));const changed=snapshots(root);assert.throws(()=>planVersion(root,'desktop','0.1.1'));assert.deepEqual(snapshots(root),changed)})
test('CLI dry-run does not modify files',t=>{const root=fixture(t),before=snapshots(root);execFileSync(process.execPath,[fileURLToPath(new URL('./bookisland-version.mjs',import.meta.url)),'desktop','0.1.1','--dry-run'],{cwd:root});assert.deepEqual(snapshots(root),before)})
function assets(t,manifest=false){const dir=fixture(t);const out=resolve(dir,'assets');mkdirSync(out);const name=windowsAssetName('v0.1.1');writeFileSync(resolve(out,name),'installer fixture');if(manifest)writeFileSync(resolve(out,'RELEASE-MANIFEST.json'),JSON.stringify({tag:'v0.1.1',platform:'windows-x64',sourceCommit:'abc',file:name,sha256:digest(readFileSync(resolve(out,name)))}));writeFileSync(resolve(out,'SHA256SUMS'),readdirSync(out).map(n=>digest(readFileSync(resolve(out,n)))+'  '+n).join('\n')+'\n');return{out,name}}
test('existing two-file releases and new source manifests both verify',t=>{assert.equal(verifyAssets(assets(t).out,'v0.1.1').files.length,2);const {out}=assets(t,true);assert.equal(verifyAssets(out,'v0.1.1','abc').files.length,3);assert.throws(()=>verifyAssets(out,'v0.1.1','wrong'))})
test('tampering, uncovered assets, duplicate checksums and unsafe paths fail',t=>{const a=assets(t);writeFileSync(resolve(a.out,a.name),'tampered');assert.throws(()=>verifyAssets(a.out,'v0.1.1'));const b=assets(t);writeFileSync(resolve(b.out,'secret.txt'),'x');assert.throws(()=>verifyAssets(b.out,'v0.1.1'));const c=assets(t);const original=readFileSync(resolve(c.out,'SHA256SUMS'),'utf8');writeFileSync(resolve(c.out,'SHA256SUMS'),original+original);assert.throws(()=>verifyAssets(c.out,'v0.1.1'));writeFileSync(resolve(c.out,'SHA256SUMS'),'0'.repeat(64)+'  ../escape');assert.throws(()=>verifyAssets(c.out,'v0.1.1'))})
test('active workflows are valid YAML and do not auto-build on push or issues',()=>{for(const p of readdirSync(new URL('../.github/workflows/',import.meta.url))){const doc=parseDocument(readFileSync(new URL('../.github/workflows/'+p,import.meta.url),'utf8'));assert.deepEqual(doc.errors,[],p);const y=doc.toJS();assert.ok(y.on);assert.ok(!y.on.push&&!y.on.issues&&!y.on.schedule,p);for(const trigger of Object.keys(y.on))assert.ok(['workflow_dispatch','workflow_call','pull_request'].includes(trigger),p);assert.doesNotMatch(String(doc),/jiangshuMac|GITCODE_TOKEN|gitcode.com/);}})
test('publication requires an existing verified draft and explicit publish input',()=>{const y=parseDocument(readFileSync(new URL('../.github/workflows/release.yml',import.meta.url),'utf8')).toJS();assert.equal(y.on.workflow_dispatch.inputs.publish.default,false);const steps=y.jobs.verify.steps;const publication=steps.find(s=>s.name==='Publish only when explicitly selected');assert.equal(publication.if,'inputs.publish');const verification=steps.find(s=>s.run?.includes('verify-release-assets.mjs'));assert.ok(verification.run.includes('isDraft'));assert.ok(verification.run.includes('--source-commit'));assert.ok(steps.indexOf(verification)<steps.indexOf(publication));assert.ok(!JSON.stringify(y).includes('tauri -- build'))})

test('prepare command records a clean tagged source and rejects later dirty changes',t=>{
  const root=fixture(t)
  mkdirSync(resolve(root,'scripts'),{recursive:true})
  for(const name of ['check-release.mjs','apk-layout.mjs'])copyFileSync(new URL('./'+name,import.meta.url),resolve(root,'scripts',name))
  writeFileSync(resolve(root,'.gitignore'),'src-tauri/target/\n')
  const git=args=>execFileSync('git',['-c','user.name=ReleaseTest','-c','user.email=release-test@example.invalid','-c','commit.gpgsign=false',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  git(['init']);git(['add','.']);git(['commit','-m','Fixture']);git(['tag','v0.1.0'])
  const binary=resolve(root,'src-tauri/target/BookIsland_0.1.0_x64-setup.exe')
  mkdirSync(dirname(binary),{recursive:true});writeFileSync(binary,'installer fixture')
  const script=fileURLToPath(new URL('./prepare-release.mjs',import.meta.url))
  execFileSync(process.execPath,[script,'--tag','v0.1.0','--file',binary],{cwd:root,stdio:['ignore','pipe','pipe']})
  const out=resolve(root,'src-tauri/target/release-assets/v0.1.0')
  assert.equal(verifyAssets(out,'v0.1.0',git(['rev-parse','HEAD'])).files.length,3)
  const before=readFileSync(resolve(out,'RELEASE-MANIFEST.json'),'utf8')
  writeFileSync(resolve(root,'uncommitted.txt'),'changed')
  assert.throws(()=>execFileSync(process.execPath,[script,'--tag','v0.1.0','--file',binary],{cwd:root,stdio:['ignore','pipe','pipe']}))
  assert.equal(readFileSync(resolve(out,'RELEASE-MANIFEST.json'),'utf8'),before)
})
