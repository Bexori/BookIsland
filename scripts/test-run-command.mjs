import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join, dirname } from 'node:path'
import { commandFor } from './run-command.mjs'
test('Windows npm and npx run the CLI through Node, preserving paths and argument boundaries', () => {
  const env = { npm_execpath: join('tools with spaces', 'npm', 'bin', 'npm-cli.js') }
  const args=['run','test:reader-feedback']
  const npm=commandFor('npm',args,env,'win32')
  assert.equal(npm.file,process.execPath)
  assert.deepEqual(npm.args,[env.npm_execpath,...args])
  assert.equal(commandFor('npx',['tauri','android','build'],env,'win32').args[0],join(dirname(env.npm_execpath),'npx-cli.js'))
})
test('Windows Gradle invokes its Java wrapper directly with the configured JDK', () => {
  const result=commandFor(join('project with spaces','gradlew'),['-q','-p','project with spaces',':app:clean'],{JAVA_HOME:'JDK with spaces'},'win32')
  assert.equal(result.file,join('JDK with spaces','bin','java.exe'))
  assert.ok(result.args.includes(join('project with spaces','gradle','wrapper','gradle-wrapper.jar')))
  assert.deepEqual(result.args.slice(-4),['-q','-p','project with spaces',':app:clean'])
  assert.throws(()=>commandFor('gradlew',[],{},'win32'),/JAVA_HOME/)
})
test('Unix commands and ordinary executables retain their existing invocation', () => {
  assert.deepEqual(commandFor('npm',['run','build'],{},'linux'),{file:'npm',args:['run','build']})
  assert.deepEqual(commandFor('node',['script.mjs'],{},'win32'),{file:'node',args:['script.mjs']})
})
