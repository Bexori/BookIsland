import {spawn,execFileSync} from 'node:child_process'
import {commandFor} from './run-command.mjs'
for(const mobile of [false,true]){
 const port=4232,base='http://127.0.0.1:'+port,cmd=commandFor('npm',['run','dev','--','--host','127.0.0.1','--port',String(port),'--strictPort'])
 const server=spawn(cmd.file,cmd.args,{env:{...process.env,BOOKISLAND_UI:mobile?'mobile':'desktop'},stdio:'ignore',windowsHide:true,detached:process.platform!=='win32'})
 try{
  for(let i=0;i<100;i++){try{if((await fetch(base,{signal:AbortSignal.timeout(500)})).ok)break}catch{}if(i===99)throw Error('Vite timeout');await new Promise(r=>setTimeout(r,100))}
  const child=spawn(process.execPath,['scripts/e2e-listen-navigation.mjs'],{env:{...process.env,E2E_BASE:base,E2E_MOBILE:mobile?'1':'0'},stdio:'inherit',windowsHide:true})
  await new Promise((resolve,reject)=>child.on('exit',code=>code===0?resolve():reject(Error('Listening navigation failed: '+code))))
 }finally{try{if(process.platform==='win32')execFileSync('taskkill',['/PID',String(server.pid),'/T','/F'],{stdio:'ignore',windowsHide:true});else process.kill(-server.pid,'SIGTERM')}catch{}}
}
