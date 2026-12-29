/** Rasterize the laid-out viewport without serializing HTML, fetching fonts or executing book scripts. */
export function capturePage(doc: Document, host: HTMLElement, offsetX = 0, marginals: HTMLElement[] = [], visibleRange?: Range): HTMLCanvasElement {
  const box=host.getBoundingClientRect(),frame=doc.defaultView?.frameElement as HTMLElement|null
  if(!frame||!doc.body||box.width<1||box.height<1)throw Error('Page is not laid out')
  const frameBox=frame.getBoundingClientRect(),left=frameBox.left-box.left-offsetX,top=frameBox.top-box.top
  const ratio=Math.min(2,window.devicePixelRatio||1),canvas=doc.createElement('canvas')
  canvas.width=Math.ceil(box.width*ratio);canvas.height=Math.ceil(box.height*ratio)
  const ctx=canvas.getContext('2d')!;ctx.scale(ratio,ratio)
  let shell:Element|null=host
  while(shell&&!shell.matches('.reader')){const root=shell.getRootNode();shell=shell.parentElement??(root instanceof ShadowRoot?root.host:null)}
  const paper=doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue('--theme-bg-color').trim()||(shell?getComputedStyle(shell).backgroundColor:'')
  ctx.fillStyle=paper&&paper!=='rgba(0, 0, 0, 0)'?paper:'#f7f1e5';ctx.fillRect(0,0,box.width,box.height)
  const visible=(r:DOMRect)=>r.width>0&&r.height>0&&r.right+left>0&&r.left+left<box.width&&r.bottom+top>0&&r.top+top<box.height
  ctx.save();ctx.beginPath();ctx.rect(Math.max(0,left),Math.max(0,top),Math.min(box.width,frameBox.width),Math.min(box.height-top,frameBox.height));ctx.clip()
  for(const image of Array.from(doc.images)){
    const r=image.getBoundingClientRect();if(!image.complete||!image.naturalWidth||!visible(r))continue
    try{ctx.drawImage(image,r.left+left,r.top+top,r.width,r.height)}catch{/* Broken illustration remains absent, as in the source page. */}
  }
  const walker=doc.createTreeWalker(doc.body,NodeFilter.SHOW_TEXT),range=doc.createRange(),scope=visibleRange?.cloneRange()
  if(scope?.endContainer.nodeType===Node.ELEMENT_NODE&&scope.endContainer!==doc.body)scope.setEndAfter(scope.endContainer)
  let first:Node|null=null
  if(scope){walker.currentNode=scope.startContainer;first=scope.startContainer.nodeType===Node.TEXT_NODE?scope.startContainer:walker.nextNode()}
  else first=walker.nextNode()
  for(let node:Node|null=first;node;node=walker.nextNode()){
    if(scope&&scope.comparePoint(node,0)>0)break
    const parent=node.parentElement,text=node.textContent??''
    if(!parent||!text.trim()||parent.closest('script,style,noscript,rt,rp'))continue
    const style=doc.defaultView!.getComputedStyle(parent)
    if(style.display==='none'||style.visibility==='hidden'||Number(style.opacity)===0)continue
    range.selectNodeContents(node);if(!Array.from(range.getClientRects()).some(visible))continue
    ctx.font=style.fontStyle+' '+style.fontWeight+' '+style.fontSize+' '+style.fontFamily
    ctx.fillStyle=style.color;ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.globalAlpha=Number(style.opacity)||1
    const size=parseFloat(style.fontSize),descent=ctx.measureText('Mg国').fontBoundingBoxDescent||size*0.2
    // Long single-paragraph chapters are tested in blocks, not one layout query per offscreen character.
    const begin=scope&&node===scope.startContainer?Math.max(0,Math.floor(scope.startOffset/128)*128):0
    const end=scope&&node===scope.endContainer?Math.min(text.length,Math.ceil((scope.endOffset+1)/128)*128):text.length
    for(let block=begin;block<end;block+=128){
      range.setStart(node,block);range.setEnd(node,Math.min(text.length,block+128))
      if(!Array.from(range.getClientRects()).some(visible))continue
      for(let i=block;i<Math.min(text.length,block+128);i++){
        const code=text.codePointAt(i)!,count=code>65535?2:1
        range.setStart(node,i);range.setEnd(node,Math.min(text.length,i+count))
        const r=range.getBoundingClientRect(),char=String.fromCodePoint(code);i+=count-1
        if(!visible(r)||!char.trim())continue
        ctx.fillText(style.textTransform==='uppercase'?char.toUpperCase():style.textTransform==='lowercase'?char.toLowerCase():char,r.left+left,r.bottom+top-descent)
      }
    }
  }
  ctx.restore();ctx.globalAlpha=1
  for(const el of marginals){const r=el.getBoundingClientRect(),style=getComputedStyle(el);if(!el.textContent||r.width<1)continue
    ctx.font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily;ctx.fillStyle=style.color;ctx.textBaseline='middle'
    ctx.fillText(el.textContent,r.left-box.left,r.top-box.top+r.height/2,r.width)
  }
  return canvas
}
