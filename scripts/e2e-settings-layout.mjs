import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright'
import {commandFor} from './run-command.mjs'
const port=4227,base='http://127.0.0.1:'+port,cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort']),server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'});let browser
try{
 for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,channel:'msedge'});const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/#/settings',{waitUntil:'networkidle'})
 async function selected(id){await page.locator('.settings-nav [data-section="'+id+'"]').click();await page.waitForFunction(id=>document.querySelector('.settings-nav .active')?.getAttribute('data-section')===id,id);assert.equal(await page.locator('.settings > .section:visible').count(),1);assert.equal(await page.locator('.settings > .section:visible').getAttribute('id'),'settings-'+id)}
 for(const id of ['general','features','reading','ai','network','about','sync'])await selected(id)
 const buttons=await page.locator('.settings-nav button').evaluateAll(els=>els.map(el=>({id:el.dataset.section,controls:el.getAttribute('aria-controls')})));assert.ok(buttons.every(b=>b.controls==='settings-'+b.id))

 await selected('features')
 const papers=page.getByRole('switch',{name:'论文工作区',exact:true}),initial=await papers.isChecked(),help=page.getByRole('button',{name:'论文工作区',exact:true})
 await help.hover();await page.getByRole('tooltip').waitFor();assert.match(await page.getByRole('tooltip').innerText(),/PDF/)
 await help.click();assert.equal(await papers.isChecked(),initial);await page.keyboard.press('Escape');assert.equal(await page.getByRole('tooltip').count(),0)
 await page.locator('#settings-features .row-title').first().click({position:{x:4,y:10}});assert.equal(await papers.isChecked(),!initial);await papers.click();assert.equal(await papers.isChecked(),initial)
 await page.keyboard.press('Tab');await help.focus();await page.getByRole('tooltip').waitFor();await page.keyboard.press('Tab');assert.equal(await page.getByRole('tooltip').count(),0)
 await selected('network');await page.locator('#settings-network input').first().fill('custom.example.test')
 await selected('general');await selected('network');assert.equal(await page.locator('#settings-network input').first().inputValue(),'custom.example.test')
 await page.setViewportSize({width:1280,height:520});await selected('sync');await page.locator('#data-tab-backup').click();await page.locator('.main').evaluate(el=>el.scrollTo({top:el.scrollHeight}));await page.waitForTimeout(100)
 const sticky=await page.locator('.settings-nav').boundingBox(),scroll=await page.locator('.main').evaluate(el=>({top:el.getBoundingClientRect().top,height:el.clientHeight,total:el.scrollHeight,scrollTop:el.scrollTop}));assert.ok(scroll.total>scroll.height,'long category should scroll');assert.ok(sticky.y>=scroll.top&&sticky.y<=scroll.top+22,JSON.stringify({sticky,scroll}))
 await selected('general');assert.equal(await page.locator('.main').evaluate(el=>el.scrollTop),0)
 await page.goBack();assert.equal(await page.locator('.settings-nav .active').getAttribute('data-section'),'sync')
 await page.goForward();assert.equal(await page.locator('.settings-nav .active').getAttribute('data-section'),'general')
 // URL changes and reload both select one content panel, with the legacy ?page= alias retained.
 await page.goto(base+'/#/settings?section=data');await page.locator('#settings-data').waitFor();assert.equal(await page.locator('.settings > .section:visible').count(),1)
 await page.reload();await page.locator('#settings-data').waitFor();assert.equal(await page.locator('.settings-nav .active').getAttribute('data-section'),'sync')
 await page.goto(base+'/#/settings?page=network');await page.locator('#settings-network').waitFor();assert.equal(await page.locator('.settings > .section:visible').count(),1)
 await page.goto(base+'/#/settings?section=unknown');await page.locator('#settings-sync').waitFor()
 for(const width of [1280,972,760]){await page.setViewportSize({width,height:900});await selected('general');const menu=await page.locator('.settings-nav').boundingBox(),panel=await page.locator('#settings-general').boundingBox();assert.ok(menu.x+menu.width<=panel.x);assert.ok(Math.abs(menu.y-panel.y)<2);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false)}
 await page.setViewportSize({width:1100,height:820});await selected('general');await fs.mkdir('src-tauri/target/ui-review',{recursive:true});await page.mouse.move(1050,50);await page.waitForTimeout(350);await page.screenshot({path:'src-tauri/target/ui-review/settings-split-light.png'})
 await page.getByRole('button',{name:'深色',exact:true}).click();await page.mouse.move(1050,50);await page.waitForTimeout(350);await page.screenshot({path:'src-tauri/target/ui-review/settings-split-dark.png'})

 // One data category, mutually exclusive tab panels, form preservation and keyboard/history navigation.
 await selected('sync');assert.equal(await page.locator('.settings-nav [data-section="data"]').count(),0)
 for(const tab of ['sync','backup','storage']){await page.locator('#data-tab-'+tab).click();await page.waitForFunction(tab=>document.querySelector('#data-tab-'+tab)?.getAttribute('aria-selected')==='true',tab);assert.equal(await page.locator('#settings-sync > [role="tabpanel"]:visible').count(),1)}
 await page.locator('#data-tab-backup').click();await page.locator('[data-backup-destination]').selectOption('cloud')
 await page.locator('#data-tab-sync').click();await page.locator('#data-tab-backup').click();assert.equal(await page.locator('[data-backup-destination]').inputValue(),'cloud')
 await page.locator('#data-tab-backup').focus();await page.keyboard.press('ArrowRight');await page.locator('#settings-data:visible').waitFor()
 await page.reload();assert.equal(await page.locator('#data-tab-storage').getAttribute('aria-selected'),'true')
 await page.locator('#data-tab-backup').click();await page.goBack();await page.locator('#settings-data:visible').waitFor();await page.goForward();await page.locator('#data-panel-backup:visible').waitFor()
 await page.setViewportSize({width:1100,height:820});await page.mouse.move(1050,50);await page.screenshot({path:'src-tauri/target/ui-review/data-management-backup-dark.png'})
 for(const width of [972,760]){await page.setViewportSize({width,height:900});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false)}
 // Compact desktop windows retain desktop categories rather than switching to mobile settings.
 await page.setViewportSize({width:600,height:800});await page.goto(base+'/#/settings?page=general');await page.locator('#settings-general').waitFor();assert.equal(await page.locator('.settings-nav').count(),1);assert.equal(await page.locator('.settings > .section:visible').count(),1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false)
 assert.deepEqual(errors,[]);console.log('Settings layout passed: single category, left/right layout at 1280/972/760px, sticky navigation, form preservation, URL/reload/back/forward, legacy links, compact window and light/dark screenshots.')
}finally{await browser?.close();try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
