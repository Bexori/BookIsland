import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs'
import { resolve, join, dirname, basename } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
const root=fileURLToPath(new URL('../',import.meta.url))
const installer=join(root,'src-tauri/installer')
const source=readFileSync(join(installer,'installer.nsi'),'utf8')
const helper=readFileSync(join(installer,'upgrade-compat.nsh'),'utf8')
const provenance=JSON.parse(readFileSync(join(installer,'upstream.json'),'utf8'))
const oldUninstall=['      ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""','      ReadRegStr $R1 SHCTX "${UNINSTKEY}" "UninstallString"','      ${IfThen} $UpdateMode = 1 ${|} StrCpy $R1 "$R1 /UPDATE" ${|} ; append /UPDATE','      ${IfThen} $PassiveMode = 1 ${|} StrCpy $R1 "$R1 /P" ${|} ; append /P','      StrCpy $R1 "$R1 _?=$4" ; append uninstall directory',"      ExecWait '$R1' $0"].join('\n')
const oldRestore=['Function RestorePreviousInstallLocation','  ReadRegStr $4 SHCTX "${MANUPRODUCTKEY}" ""','  StrCmp $4 "" +2 0','    StrCpy $INSTDIR $4','FunctionEnd'].join('\n')
const newRestore=['Function RestorePreviousInstallLocation','  Call BookIslandResolveExistingInstallation','  Pop $4','  StrCmp $4 "" +2 0','    StrCpy $INSTDIR $4','FunctionEnd'].join('\n')
test('custom template isolates application identity and safely upgrades its own installs',()=>{
  const restored=source.replace('; Based on Tauri CLI 2.11.4; see README.md and LICENSE-MIT in this directory.\n','').replace('\n!insertmacro BOOKISLAND_UPGRADE_FUNCTIONS\n','').replace('      Call BookIslandUninstallPrevious',oldUninstall).replace(newRestore,oldRestore)
  const original=restored.replace('Uninstall\\${BUNDLEID}', 'Uninstall\\${PRODUCTNAME}').replace('!define MANUPRODUCTKEY "${MANUKEY}\\${BUNDLEID}"', '!define MANUPRODUCTKEY "${MANUKEY}\\${PRODUCTNAME}"').replace('StrCpy $INSTDIR "$LOCALAPPDATA\\Programs\\${PRODUCTNAME}"', 'StrCpy $INSTDIR "$LOCALAPPDATA\\${PRODUCTNAME}"')
  const upstream=original.replaceAll('"${BUNDLEID}.{{ext}}"','"{{or association.name ext}}"')
  assert.doesNotMatch(helper,/yzfly|LEGACY_PRODUCT_KEY/)
  assert.equal(createHash('sha256').update(upstream).digest('hex'),provenance.sha256)
  const pkg=JSON.parse(readFileSync(join(root,'package.json'),'utf8'))
  assert.equal(pkg.devDependencies['@tauri-apps/cli'],provenance.cliVersion)
  const c=JSON.parse(readFileSync(join(root,'src-tauri/tauri.conf.json'),'utf8'))
  assert.equal(c.bundle.windows.nsis.template,'installer/installer.nsi')
  assert.equal(c.bundle.windows.nsis.installerHooks,'installer/upgrade-compat.nsh')
  assert.equal(c.identifier,'com.bexori.bookisland')
  assert.doesNotMatch(helper,/WriteReg|DeleteReg|RMDir|APPDATA|LOCALAPPDATA/)
  assert.match(helper,/\/UPDATE \/P _\?=\$1/)
})

const win=process.platform==='win32'
function compiler(){
  const candidates=[process.env.MAKENSIS,join(process.env.LOCALAPPDATA||'', 'tauri/NSIS/makensis.exe'),join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','NSIS/makensis.exe')].filter(Boolean)
  const found=candidates.find(p=>existsSync(p))
  assert.ok(found,'NSIS compiler required: set MAKENSIS or install NSIS')
  return found
}
const q=value=>String.fromCharCode(34)+value.replaceAll('$',()=> '$$').replaceAll(String.fromCharCode(34),String.fromCharCode(36,92,34))+String.fromCharCode(34)
test('Windows runtime: old directories, first install, stale records and real uninstaller arguments', {skip:!win},t=>{
  const parent=resolve(root,'src-tauri/target/installer-tests')
  const dir=join(parent,randomUUID()),legacy=join(dir,'旧版 安装 space'),current=join(dir,'new-default'),fresh=join(dir,'fresh-default'),missing=join(dir,'does-not-exist')
  mkdirSync(legacy,{recursive:true});mkdirSync(current,{recursive:true})
  writeFileSync(join(legacy,'bookisland.exe'),'old program fixture');writeFileSync(join(current,'bookisland.exe'),'new fixture must remain')
  writeFileSync(join(legacy,'userdata.txt'),'retain user data');writeFileSync(join(legacy,'fail.flag'),'fail first')
  const maker=join(dir,'make-uninstaller.exe'),makerNsi=join(dir,'make-uninstaller.nsi'),harness=join(dir,'harness.exe'),harnessNsi=join(dir,'harness.nsi'),report=join(dir,'results.txt')
  const registry='Software\\BookIslandInstallerTests\\'+randomUUID()
  const nsis=compiler()
  const compile=file=>execFileSync(nsis,['/V2',file],{cwd:dir,encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']})
  writeFileSync(makerNsi,'\ufeff'+[
    'Unicode true','RequestExecutionLevel user','SilentInstall silent','SilentUnInstall silent','OutFile '+q(maker),'!include "FileFunc.nsh"','!include "LogicLib.nsh"','Section',
    'WriteUninstaller '+q(join(legacy,'uninstall.exe')),'SectionEnd','Section "Uninstall"',
    '${GetOptions} $CMDLINE "/UPDATE" $1','IfErrors missing_update','IfFileExists "$INSTDIR\\fail.flag" failure',
    'FileOpen $0 "$INSTDIR\\uninstall-observed.txt" w','FileWriteUTF16LE $0 "$INSTDIR"','FileClose $0',
    'Delete "$INSTDIR\\bookisland.exe"','SetErrorLevel 0','Goto done','failure:','SetErrorLevel 7','Goto done','missing_update:','SetErrorLevel 81','done:','SectionEnd'
  ].join('\n'))
  compile(makerNsi);execFileSync(maker,[],{timeout:15000,stdio:['ignore','pipe','pipe']})
  const lines=['Unicode true','RequestExecutionLevel user','SilentInstall silent','OutFile '+q(harness),'!include "LogicLib.nsh"','!include "FileFunc.nsh"',
    '!define MAINBINARYNAME "bookisland"','!define UNINSTKEY '+q(registry+'\\Uninstall\\BookIsland'),'!define MANUPRODUCTKEY '+q(registry+'\\Bexori\\BookIsland'),'!define BOOKISLAND_LEGACY_PRODUCT_KEY '+q(registry+'\\yzfly\\BookIsland'),
    '!include '+q(join(installer,'upgrade-compat.nsh')),'!insertmacro BOOKISLAND_UPGRADE_FUNCTIONS',newRestore,'Section',
    'SetShellVarContext current','${GetOptions} $CMDLINE "/CLEANUP" $0','IfErrors run_cases','Goto cleanup','run_cases:',
    'FileOpen $9 '+q(report)+' w']
  const expectations=[]
  function setup(values){lines.push('DeleteRegKey HKCU '+q(registry));for(const [key,value]of Object.entries(values)){
    const [scope,name]=key.split(':');const target=scope==='uninstall'?registry+'\\Uninstall\\BookIsland':registry+'\\'+(scope==='legacy'?'yzfly':'Bexori')+'\\BookIsland';lines.push('WriteRegStr HKCU '+q(target)+' '+q(name||'')+' '+q(value))
  }}
  function selection(label,values,expected){setup(values);lines.push('StrCpy $INSTDIR '+q(fresh),'Call RestorePreviousInstallLocation','FileWriteUTF16LE $9 "'+label+'=$INSTDIR$\\r$\\n"');expectations.push(label+'='+expected)}
  selection('registered-command',{'uninstall:UninstallString':'"'+join(legacy,'uninstall.exe')+'" /S','uninstall:InstallLocation':'"'+current+'"','legacy:':current,'current:':current},legacy)
  selection('registered-location',{'uninstall:InstallLocation':'"'+legacy+'\\"','legacy:':current,'current:':current},legacy)
  selection('old-publisher-ignored',{'legacy:':legacy,'current:':current},current)
  selection('old-publisher-only-ignored',{'legacy:':legacy},fresh)
  selection('current-fallback',{'current:':current},current)
  selection('first-install',{},fresh)
  selection('stale-records',{'uninstall:UninstallString':'"'+join(missing,'uninstall.exe')+'"','uninstall:InstallLocation':missing,'legacy:':missing,'current:':missing},fresh)
  selection('unquoted-command',{'uninstall:UninstallString':join(legacy,'uninstall.exe'),'current:':current},legacy)
  setup({'uninstall:UninstallString':'"'+join(legacy,'uninstall.exe')+'"','current:':current})
  lines.push('Call RestorePreviousInstallLocation','Call BookIslandUninstallPrevious','FileWriteUTF16LE $9 "failure-exit=$0$\\r$\\n"','Delete '+q(join(legacy,'fail.flag')),'Call BookIslandUninstallPrevious','FileWriteUTF16LE $9 "success-exit=$0$\\r$\\n"','FileClose $9','cleanup:','DeleteRegKey HKCU '+q(registry),'SectionEnd')
  writeFileSync(harnessNsi,'\ufeff'+lines.join('\n'));compile(harnessNsi)
  t.after(()=>{
    if(existsSync(harness))execFileSync(harness,['/CLEANUP'],{timeout:15000,stdio:['ignore','pipe','pipe']})
    assert.equal(dirname(dir),parent);assert.match(basename(dir),/^[a-f0-9-]+$/)
    rmSync(dir,{recursive:true,force:true})
  })
  execFileSync(harness,[],{timeout:30000,stdio:['ignore','pipe','pipe']})
  const results=readFileSync(report,'utf16le').trim().split(/\r?\n/)
  assert.deepEqual(results,[...expectations,'failure-exit=7','success-exit=0'])
  assert.equal(readFileSync(join(legacy,'uninstall-observed.txt'),'utf16le'),legacy)
  assert.equal(readFileSync(join(legacy,'userdata.txt'),'utf8'),'retain user data')
  assert.ok(!existsSync(join(legacy,'bookisland.exe')))
  assert.equal(readFileSync(join(current,'bookisland.exe'),'utf8'),'new fixture must remain')
})
