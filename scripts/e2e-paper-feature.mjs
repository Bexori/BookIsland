import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { commandFor } from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4230,base='http://127.0.0.1:'+port
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser
try {
 for(let i=0;i<120;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===119)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 const context=await browser.newContext({viewport:mobile?{width:392,height:852}:{width:1280,height:900},isMobile:mobile,hasTouch:mobile})
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
 const papers=()=>page.locator('a[href="#/papers"]:visible')
 await page.goto(base+'/#/settings?section=features&page=features',{waitUntil:'networkidle'})
 const toggle=page.getByRole('switch',{name:/论文工作区/})
 await toggle.waitFor();assert.equal(await toggle.isChecked(),false);assert.equal(await papers().count(),0)
 await toggle.check();await papers().waitFor();await page.waitForTimeout(400);await page.reload();await papers().waitFor();assert.equal(await toggle.isChecked(),true)
 const before=await page.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length})
 await toggle.uncheck();assert.equal(await papers().count(),0);await page.waitForTimeout(400);await page.reload();assert.equal(await toggle.isChecked(),false);assert.equal(await papers().count(),0)
 assert.equal(await page.evaluate(async()=>{const {getStorage}=await import('/src/storage/index.ts');return(await(await getStorage()).listBooks()).length}),before)
 await toggle.check();await papers().first().click();await page.waitForURL('**/#/papers');assert.deepEqual(errors,[])
 // Old installations without this setting preserve their existing visible menu.
 await page.evaluate(()=>localStorage.setItem('bookisland-settings',JSON.stringify({features:{recommendedBooklists:false,transfer:false}})))
 await page.reload();await papers().waitFor()
 console.log((mobile?'Mobile':'Desktop')+' paper toggle passed: fresh default off, live menu visibility, persistence, re-enable, old-install compatibility and no data deletion.')
} finally {await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
