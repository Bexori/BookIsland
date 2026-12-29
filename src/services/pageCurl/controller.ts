import {CurlRenderer} from './renderer.ts'
import {CURL_DURATION,curlProgress,shouldCompleteCurl,type CurlDirection} from './core.ts'
type Pages={front:HTMLCanvasElement;under:HTMLCanvasElement}
type Options={enabled():boolean;boundary(dir:CurlDirection):boolean;capture(dir:CurlDirection):Promise<Pages>;commit(dir:CurlDirection):Promise<unknown>}
type Contact={x:number;y:number;at:number;lastX:number;lastAt:number;velocity:number;dir:CurlDirection;moving:boolean;mouse:boolean}
export class PageCurlController {
 supported=true
 private renderer?:CurlRenderer
 private host:HTMLElement
 private mount:ShadowRoot
 private options:Options
 private hostAbort=new AbortController()
 private docAbort?:AbortController
 private cache=new Map<CurlDirection,Promise<Pages>>()
 private serial=0
 private timer:ReturnType<typeof setTimeout>|undefined
 private contact?:Contact
 private width=0
 private height=0
 private progress=0
 private direction:CurlDirection=1
 private origin=0.5
 private busy=false
 private destroyed=false
 private phase='idle'
 private lastError=''
 private current?:Promise<void>
 private frame=0
 private stopAnimation?:()=>void
 private suppressClickUntil=0
 private report={frames:0,duration:0,fps:0,maxFrame:0,completed:false}
 constructor(host:HTMLElement,mount:ShadowRoot,options:Options){this.host=host;this.mount=mount;this.options=options;this.bind(host,this.hostAbort.signal);document.addEventListener('visibilitychange',()=>{if(document.hidden)this.cancel()},{signal:this.hostAbort.signal})}
 get state(){return {error:this.lastError,phase:this.phase,progress:this.progress,direction:this.direction,ready:[...this.cache.keys()],...this.report}}
 get canvas(){return this.renderer?.canvas}
 get active(){return this.busy}
 bindDocument(doc:Document){this.docAbort?.abort();this.docAbort=new AbortController();this.bind(doc,this.docAbort.signal)}
 private bind(target:HTMLElement|Document,signal:AbortSignal){
  const point=(x:number,y:number)=>{const doc=target instanceof Document?target:null,frame=doc?.defaultView?.frameElement?.getBoundingClientRect();return frame?{x:x+frame.left,y:y+frame.top}:{x,y}}
  const start=(x:number,y:number,at:number,mouse:boolean,event:Event)=>{
   ;({x,y}=point(x,y))
   if(!this.options.enabled()||this.busy||this.destroyed)return
   const el=event.target as Element;if(el?.closest?.('a,button,input,textarea,select,[contenteditable="true"]'))return
   const selection=(el?.ownerDocument??document).getSelection();if(selection&&!selection.isCollapsed)return
   const box=this.host.getBoundingClientRect();if(mouse&&x>box.left+box.width*.22&&x<box.right-box.width*.22)return
   if(mouse)event.preventDefault()
   this.contact={x,y,at,lastX:x,lastAt:at,velocity:0,dir:1,moving:false,mouse}
  }
  const move=(x:number,y:number,at:number,event:Event)=>{
   ;({x,y}=point(x,y))
   const c=this.contact;if(!c||!this.options.enabled())return
   const dx=c.x-x,dy=c.y-y
   if(!c.moving){
    if(at-c.at>450||Math.abs(dy)>Math.abs(dx)*1.3&&Math.abs(dy)>10){this.contact=undefined;return}
    if(Math.abs(dx)<8||Math.abs(dx)<Math.abs(dy)*1.2)return
    const doc=(event.target as Node)?.ownerDocument??document,selection=doc.getSelection()
    if(selection&&!selection.isCollapsed){this.contact=undefined;return}
    c.moving=true;c.dir=dx>0?1:-1;this.direction=c.dir;this.progress=0;this.origin=Math.max(0,Math.min(1,(c.y-this.host.getBoundingClientRect().top)/this.host.clientHeight));this.busy=true;this.phase='preparing';this.host.dispatchEvent(new CustomEvent('page-curl-start'))
    this.current=this.show(c.dir).catch(error=>{this.fail(error)})
   }
   event.preventDefault();event.stopImmediatePropagation()
   const dt=at-c.lastAt;if(dt>0)c.velocity=(c.lastX-x)*c.dir/dt;c.lastX=x;c.lastAt=at
   this.progress=curlProgress(c.x,x,this.host.clientWidth,c.dir)
   this.draw()
  }
  const end=(at:number,event:Event,cancelled=false)=>{
   const c=this.contact;this.contact=undefined;if(!c?.moving)return
   event.preventDefault();event.stopImmediatePropagation();this.suppressClickUntil=performance.now()+500
   const complete=!cancelled&&shouldCompleteCurl(this.progress,at-c.lastAt<100?c.velocity:0,this.options.boundary(c.dir))
   void (async()=>{await this.current;if(this.destroyed||!this.busy)return;await this.finish(complete,cancelled?180:complete?CURL_DURATION:220)})().catch(error=>this.fail(error))
  }
  target.addEventListener('click',e=>{if(performance.now()<this.suppressClickUntil){e.preventDefault();e.stopImmediatePropagation()}},{capture:true,signal})
  target.addEventListener('touchstart',event=>{const e=event as TouchEvent,t=e.changedTouches[0];if(e.touches.length===1&&t)start(t.clientX,t.clientY,e.timeStamp,false,e);else this.contact=undefined},{capture:true,passive:true,signal})
  target.addEventListener('touchmove',event=>{const e=event as TouchEvent,t=e.changedTouches[0];if(t)move(t.clientX,t.clientY,e.timeStamp,e)},{capture:true,passive:false,signal})
  target.addEventListener('touchend',e=>end(e.timeStamp,e),{capture:true,passive:false,signal})
  target.addEventListener('touchcancel',e=>end(e.timeStamp,e,true),{capture:true,passive:false,signal})
  target.addEventListener('pointerdown',event=>{const e=event as PointerEvent;if(e.pointerType==='mouse'&&e.button===0)start(e.clientX,e.clientY,e.timeStamp,true,e)},{capture:true,signal})
  target.addEventListener('pointermove',event=>{const e=event as PointerEvent;if(this.contact?.mouse)move(e.clientX,e.clientY,e.timeStamp,e)},{capture:true,signal})
  target.addEventListener('pointerup',event=>{if(this.contact?.mouse)end(event.timeStamp,event)},{capture:true,signal})
  target.addEventListener('pointercancel',event=>{if(this.contact?.mouse)end(event.timeStamp,event,true)},{capture:true,signal})
 }
 private pages(dir:CurlDirection){let p=this.cache.get(dir);if(!p){p=this.options.capture(dir);this.cache.set(dir,p);p.catch(()=>{if(this.cache.get(dir)===p)this.cache.delete(dir)})}return p}
 resize(){const w=this.host.clientWidth,h=this.host.clientHeight;if(w!==this.width||h!==this.height){this.width=w;this.height=h;this.cancel()}this.invalidate()}
 invalidate(){
  if(this.destroyed||this.busy)return
  this.serial++;this.cache.clear();clearTimeout(this.timer)
  if(this.options.enabled())this.timer=setTimeout(()=>{if(!this.busy&&!this.destroyed){void this.pages(1).catch(()=>{});void this.pages(-1).catch(()=>{})}},100)
 }
 private async show(dir:CurlDirection){
  const serial=this.serial,pages=await this.pages(dir)
  if(this.destroyed||serial!==this.serial||!this.busy)return
  if(!this.renderer){this.renderer=new CurlRenderer(this.mount);this.renderer.canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();if(!this.destroyed)this.fail(Error('WebGL context lost'))},{signal:this.hostAbort.signal})}
  this.renderer.setPages(pages.front,pages.under);this.phase='drag';this.draw()
 }
 private draw(){if(this.phase==='preparing'||!this.renderer)return;const boundary=this.options.boundary(this.direction);this.renderer.draw(boundary?Math.min(.075,this.progress*.15):this.progress,this.direction,this.origin)}
 async turn(dir:CurlDirection){
  if(this.busy||this.destroyed)return false
  this.host.dispatchEvent(new CustomEvent('page-curl-start'))
  this.busy=true;this.direction=dir;this.origin=.82;this.progress=0;this.phase='preparing'
  try{await this.show(dir);if(this.phase==='preparing'){this.reset();return false}await this.finish(!this.options.boundary(dir),this.options.boundary(dir)?180:CURL_DURATION);return true}
  catch(error){this.fail(error);return false}
 }
 private async finish(complete:boolean,duration:number){
  const generation=++this.serial
  this.phase='settling';const from=this.progress,to=complete?1:0,boundary=this.options.boundary(this.direction),started=performance.now(),samples:number[]=[]
  if(boundary&&from===0)this.progress=.35
  const initial = boundary && from === 0 ? .35 : from
  await new Promise<void>(resolve=>{this.stopAnimation=resolve;const step=(now:number)=>{if(this.destroyed||generation!==this.serial){resolve();return}samples.push(now);const t=Math.max(0,Math.min(1,(now-started)/duration)),e=1-Math.pow(1-t,3);this.progress=initial+(to-initial)*e;this.draw();if(t<1)this.frame=requestAnimationFrame(step);else resolve()};this.frame=requestAnimationFrame(step)})
  this.stopAnimation=undefined;if(this.destroyed||generation!==this.serial)return
  const visualDuration=performance.now()-started,intervals=samples.slice(1).map((n,i)=>n-samples[i]);this.report={completed:complete,frames:samples.length,duration:visualDuration,fps:intervals.length?1000*intervals.length/intervals.reduce((a,b)=>a+b,0):0,maxFrame:Math.max(0,...intervals)}
  if(!this.destroyed&&complete){this.phase='committing';this.host.dispatchEvent(new CustomEvent('page-curl-commit'));await this.options.commit(this.direction);await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))}
  if(this.destroyed)return
  this.host.dispatchEvent(new CustomEvent('page-curl-end',{detail:{...this.report,boundary}}));this.reset();this.invalidate()
 }
 private reset(){this.renderer?.hide();this.busy=false;this.phase='idle';this.progress=0;this.contact=undefined}
 private fail(error?:unknown){this.cancel();this.lastError=error instanceof Error?error.message:String(error??'Page curl unavailable');this.supported=false;this.reset();this.host.dispatchEvent(new CustomEvent('page-curl-unavailable'))}
 cancel(){this.contact=undefined;if(!this.busy)return;this.serial++;cancelAnimationFrame(this.frame);this.stopAnimation?.();this.stopAnimation=undefined;this.renderer?.hide();this.busy=false;this.phase='idle';this.progress=0}
 destroy(){this.destroyed=true;this.serial++;clearTimeout(this.timer);cancelAnimationFrame(this.frame);this.stopAnimation?.();this.stopAnimation=undefined;this.hostAbort.abort();this.docAbort?.abort();this.renderer?.destroy();this.cache.clear()}
}
