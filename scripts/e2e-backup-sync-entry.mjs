import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { chromium } from 'playwright'
import { commandFor } from './run-command.mjs'
const mobile=process.argv.includes('--mobile'),port=4230,base='http://127.0.0.1:'+port
const cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
let browser
try {
 for(let i=0;i<120;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===119)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,150))}
 browser=await chromium.launch({headless:true,channel:'msedge'})
 for(const language of ['zh','en']){
  const context=await browser.newContext({viewport:mobile?{width:392,height:852}:{width:1280,height:900},isMobile:mobile,hasTouch:mobile})
  await context.addInitScript(language=>localStorage.setItem('bookisland-settings',JSON.stringify({language,features:{transfer:true}})),language)
  const page=await context.newPage(),errors=[],requests=[]
  page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/\/v1\/(auth|me|docs)/.test(r.url()))requests.push(r.url())})
  const title=mobile?(language==='zh'?'备份与同步':'Backup & sync'):(language==='zh'?'数据管理':'Data management')
  const tools=language==='zh'?'导入导出与自动备份':'Import, export & automatic backups'
  const connect=language==='zh'?'去连接网盘':'Connect a drive'
  await page.goto(base+'/#/settings',{waitUntil:'networkidle'})
  if(mobile){await page.getByRole('button',{name:new RegExp(title.replace('&','\&'))}).first().click()}
  await page.locator('#settings-sync:visible').waitFor()
  assert.equal(await page.locator('#settings-sync-heading').innerText(),title)
  assert.equal(await page.locator('.account, .account-block').count(),0)
  assert.doesNotMatch(await page.locator('#settings-sync').innerText(),/登录书屿账号|发送验证码|账号与同步|Sign in to BookIsland|Send code|Account and sync/)
  assert.equal(await page.getByRole('button',{name:language==='zh'?'坚果云':'Jianguoyun',exact:false}).count()>0,true)
  if(mobile){
   await page.getByRole('link',{name:tools,exact:true}).click()
   await page.locator('#settings-data:visible').waitFor()
  } else {
   await page.locator('#data-tab-backup').click()
   await page.locator('#data-panel-backup:visible').waitFor()
   assert.equal(await page.getByRole('link',{name:tools,exact:true}).count(),0)
   assert.equal(await page.locator('#settings-data [data-cloud-backup]').count(),0)
   assert.equal(await page.locator('#settings-data input[type=file]').count(),0)
  }
  assert.ok(await page.getByRole('button',{name:language==='zh'?'导出迁移包':'Export migration package',exact:true}).count()>0)
  assert.ok((await page.locator(mobile?'#settings-data':'#settings-sync').innerText()).includes(language==='zh'?'自动云备份':'Automatic cloud backup'))
  await page.goto(base+'/#/transfer',{waitUntil:'networkidle'})
  await page.getByRole('button',{name:connect,exact:true}).waitFor()
  assert.doesNotMatch(await page.locator('.setup-desc').innerText(),/登录|[Ss]ign in/)
  await page.getByRole('button',{name:connect,exact:true}).click()
  await page.locator('#settings-sync:visible').waitFor()
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[])
  await context.close()
 }
 console.log((mobile?'Mobile':'Desktop')+' backup/sync passed: both languages, no account/login entry or auth requests, WebDAV providers, backup tools, cloud backup and transfer navigation.')
} finally {
 await browser?.close()
 try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}
}
