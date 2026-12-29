import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { commandFor } from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4231,base='http://127.0.0.1:'+port
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser
try {
 for(let i=0;i<120;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===119)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'});const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto(base+'/#/settings?section=sync',{waitUntil:'networkidle'})
 await page.getByRole('button',{name:'管理网盘连接',exact:true}).click()
 const dialog=page.locator('.app-modal--desktop.app-modal--medium')
 let box=await dialog.boundingBox();assert.ok(box.width>=680&&box.width<=740)
 assert.equal(await page.locator('[data-drive-manager] input').count(),0)
 await page.locator('[data-drive-new]').click();await page.locator('#pc-connection-form').waitFor()
 const body=await dialog.locator('.app-modal-body').boundingBox(),input=await page.locator('#pc-connection-form input').first().boundingBox();assert.ok(input.x-body.x>=23)
 assert.equal(await page.locator('[data-cloud-save]').isDisabled(),true)
 await page.locator('#pc-connection-form input').first().fill('测试网盘')
 await page.locator('[data-cloud-url]').fill('not-a-valid-url')
 await page.locator('[data-cloud-provider]').focus();await page.keyboard.press('Tab');assert.equal(await page.locator('[data-cloud-url]').evaluate(el=>el===document.activeElement),true)
 await page.locator('[data-drive-check]').click();await page.locator('#pc-connection-form [role=alert]').waitFor();assert.equal(await page.locator('[data-cloud-save]').isDisabled(),true)
 await (await import('node:fs/promises')).mkdir('src-tauri/target/ui-review',{recursive:true})
 await page.screenshot({path:'src-tauri/target/ui-review/pc-settings-connection-edit-light.png'})
 for(const width of [900,640,520]){await page.setViewportSize({width,height:740});box=await dialog.boundingBox();assert.ok(box.x>=20&&box.x+box.width<=width-20);assert.equal(await dialog.evaluate(el=>el.scrollWidth>el.clientWidth+2),false);assert.ok(await dialog.locator('.app-modal-footer').isVisible())}
 await page.keyboard.press('Escape');await page.locator('.confirm-cancel').waitFor();await page.locator('.confirm-cancel').click();assert.ok(await dialog.isVisible())
 await dialog.locator('.app-modal-close').click();await page.locator('.confirm-accept').click();await dialog.waitFor({state:'detached'})
 assert.equal(await page.evaluate(async()=>{const{useSettings}=await import('/src/stores/settings.ts');return useSettings().backupConnections.length}),0)
 assert.deepEqual(errors,[])
 console.log('PC settings dialog passed: separate list/edit, 720px sizing, padded fields, fixed footer, invalid check blocks save, select keyboard traversal, unsaved-change cancel/discard and compact desktop centering.')
} finally {await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
