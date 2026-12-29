const VERTEX = `attribute vec2 a_uv;
uniform float u_progress,u_direction,u_origin,u_mode,u_aspect;
varying vec2 v_uv; varying float v_front,v_bend;
void main(){
 v_uv=a_uv;float x=u_direction>0.0?a_uv.x:1.0-a_uv.x;
 float radius=0.11+0.02*sin(3.14159265*u_progress);
 float crease=1.0-u_progress*(1.0+3.14159265*radius)+(a_uv.y-u_origin)*0.08*sin(3.14159265*u_progress);
 float distance=max(0.0,x-crease),angle=min(3.14159265,distance/radius);
 float curled=distance>0.0?crease+radius*sin(angle)-max(0.0,distance-3.14159265*radius):x;
 float depth=radius*(1.0-cos(angle));v_front=cos(angle);v_bend=sin(angle);
 float px=u_mode<0.5?a_uv.x:(u_direction>0.0?curled:1.0-curled);
 gl_Position=vec4(px*2.0-1.0,1.0-a_uv.y*2.0,u_mode<0.5?0.9:0.5-depth,1.0);
}`;
const FRAGMENT = `precision highp float;
uniform sampler2D u_texture;uniform vec3 u_paper;
uniform float u_mode,u_progress,u_direction,u_origin;
varying vec2 v_uv;varying float v_front,v_bend;
void main(){
 vec3 color=texture2D(u_texture,v_uv).rgb;
 float radius=0.11+0.02*sin(3.14159265*u_progress);
 float crease=1.0-u_progress*(1.0+3.14159265*radius)+(v_uv.y-u_origin)*0.08*sin(3.14159265*u_progress);
 if(u_mode<0.5){float x=u_direction>0.0?v_uv.x:1.0-v_uv.x;float shadow=0.22*exp(-pow((x-crease)/0.10,2.0))*sin(3.14159265*u_progress);color*=1.0-shadow;}
 else{
  if(v_front<0.0){float grain=fract(sin(dot(v_uv,vec2(127.1,311.7)))*43758.5453);color=u_paper*(0.94+grain*0.012);}
  color*=1.0-0.18*abs(v_bend);
  color+=vec3(0.055)*pow(max(0.0,abs(v_bend)),10.0);
 }
 gl_FragColor=vec4(color,1.0);
}`;
export class CurlRenderer {
 readonly canvas=document.createElement('canvas')
 private gl:WebGLRenderingContext
 private program:WebGLProgram
 private buffer:WebGLBuffer
 private textures:WebGLTexture[]=[]
 private count=0
 constructor(mount:ShadowRoot){
  const gl=this.canvas.getContext('webgl',{alpha:false,antialias:true,preserveDrawingBuffer:true})
  if(!gl)throw Error('WebGL unavailable')
  this.gl=gl
  const shader=(type:number,source:string)=>{const s=gl.createShader(type)!;gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s)||'Shader compilation failed');return s}
  this.program=gl.createProgram()!;const vert=shader(gl.VERTEX_SHADER,VERTEX),frag=shader(gl.FRAGMENT_SHADER,FRAGMENT)
  gl.attachShader(this.program,vert);gl.attachShader(this.program,frag);gl.linkProgram(this.program);gl.deleteShader(vert);gl.deleteShader(frag)
  if(!gl.getProgramParameter(this.program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(this.program)||'Page curl shader link failed')
  this.buffer=gl.createBuffer()!;const vertices:number[]=[]
  for(let y=0;y<8;y++)for(let x=0;x<96;x++){const a=x/96,b=(x+1)/96,c=y/8,d=(y+1)/8;vertices.push(a,c,b,c,a,d,a,d,b,c,b,d)}
  this.count=vertices.length/2;gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW)
  this.canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;z-index:100;pointer-events:none;display:none;'
  this.canvas.setAttribute('aria-hidden','true');mount.append(this.canvas)
 }
 setPages(front:HTMLCanvasElement,under:HTMLCanvasElement){
  const gl=this.gl;for(const t of this.textures)gl.deleteTexture(t);this.textures=[]
  this.canvas.width=front.width;this.canvas.height=front.height;gl.viewport(0,0,front.width,front.height)
  for(const page of [under,front]){const t=gl.createTexture()!;this.textures.push(t);gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,page)}
  gl.useProgram(this.program);const pixel=front.getContext('2d')!.getImageData(0,0,1,1).data;gl.uniform3f(gl.getUniformLocation(this.program,'u_paper'),pixel[0]/255,pixel[1]/255,pixel[2]/255)
  this.canvas.style.display='block'
 }
 draw(progress:number,direction:number,origin:number){
  const gl=this.gl;gl.useProgram(this.program);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);const attr=gl.getAttribLocation(this.program,'a_uv');gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0)
  gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.clearColor(0.97,0.95,0.9,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
  gl.uniform1f(gl.getUniformLocation(this.program,'u_progress'),progress);gl.uniform1f(gl.getUniformLocation(this.program,'u_direction'),direction);gl.uniform1f(gl.getUniformLocation(this.program,'u_origin'),origin)
  for(let i=0;i<2;i++){gl.uniform1f(gl.getUniformLocation(this.program,'u_mode'),i);gl.bindTexture(gl.TEXTURE_2D,this.textures[i]);gl.drawArrays(gl.TRIANGLES,0,this.count)}
 }
 hide(){this.canvas.style.display='none'}
 destroy(){const gl=this.gl;for(const t of this.textures)gl.deleteTexture(t);gl.deleteBuffer(this.buffer);gl.deleteProgram(this.program);gl.getExtension('WEBGL_lose_context')?.loseContext();this.canvas.remove()}
}
