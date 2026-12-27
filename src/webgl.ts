import {orderedPointLayers} from './point-layer-order.js';
import {visitPointLayer,pointSymbolVertices,pointSymbols,isPreparedPointImage} from '@neural-maps/core';
import type {MapFrame,MapResult,MapDiagnostic,BuiltinPointSymbol} from '@neural-maps/core';
import {getFrameMapPatterns,getFramePattern} from './patterns.js';
import type {MapPatternContext} from './patterns.js';
import {getItemPaintStyle,getMapItemPaintScene,itemPaintScope} from './item-appearance.js';

export interface WebglPointRendererOptions {
 readonly maxPoints?:number;
 /** Combined retained CPU/GPU instance storage plus glyph uniform payload; default64MiB. */
 readonly maxBufferBytes?:number;readonly maxColorCacheEntries?:number;
 readonly onFallback?:(diagnostic:MapDiagnostic)=>void;readonly onInvalidate?:()=>void;
}
export interface WebglPointRendererState {
 readonly status:'ready'|'lost'|'failed'|'disposed';readonly drawCount:number;readonly capacity:number;
 readonly bufferBytes:number;readonly gpuBufferBytes:number;readonly colorCacheEntries:number;
 readonly resourceGeneration:number;readonly lastDiagnostic:MapDiagnostic|undefined;
}
export interface WebglPointRenderer {paint(frame:MapFrame,pixelRatio?:number,viewId?:string,orderedLayerIds?:readonly string[]):boolean;getState():WebglPointRendererState;dispose():void;}
const STRIDE=32,MAX_VERTICES=12;
const glyphVertices=new Float32Array(pointSymbols.length*MAX_VERTICES*2),glyphSizes=new Int32Array(pointSymbols.length);
for(let shape=0;shape<pointSymbols.length;shape++){const vertices=pointSymbolVertices(pointSymbols[shape]!);glyphSizes[shape]=vertices.length;for(let i=0;i<vertices.length;i++){glyphVertices[(shape*MAX_VERTICES+i)*2]=vertices[i]!.x;glyphVertices[(shape*MAX_VERTICES+i)*2+1]=vertices[i]!.y;}}
const GLYPH_BYTES=glyphVertices.byteLength+glyphSizes.byteLength,owners=new WeakMap<HTMLCanvasElement,WebglPointRenderer>();
const diagnostic=(code:string,message:string):MapDiagnostic=>Object.freeze({code,message,path:'webgl'});
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>Object.freeze({status:'invalid',diagnostic:diagnostic(code,message)});
class PaintFailure extends Error {constructor(readonly code:string,message:string){super(message);}}
const VERTEX=`#version 300 es
precision highp float;
layout(location=0) in vec4 a_positionRadiusStroke;
layout(location=1) in vec2 a_rotationSymbol;
layout(location=2) in vec4 a_fill;
layout(location=3) in vec4 a_stroke;
uniform vec4 u_viewport;
out vec2 v_offset;
flat out vec2 v_rotation;
flat out vec2 v_radiusStroke;
flat out int v_symbol;
flat out vec4 v_fill;
flat out vec4 v_stroke;
void main(){
 vec2 corner=vec2((gl_VertexID&1)==0?-1.0:1.0,(gl_VertexID&2)==0?-1.0:1.0);
 float extent=a_positionRadiusStroke.z+a_positionRadiusStroke.w*0.5+u_viewport.z;
 v_offset=corner*extent;vec2 pixel=a_positionRadiusStroke.xy+v_offset;
 gl_Position=vec4(pixel.x/u_viewport.x*2.0-1.0,1.0-pixel.y/u_viewport.y*2.0,0.0,1.0);
 v_symbol=int(a_rotationSymbol.y+0.5);
 v_rotation=v_symbol==0?vec2(1.0,0.0):vec2(cos(a_rotationSymbol.x),sin(a_rotationSymbol.x));
 v_radiusStroke=a_positionRadiusStroke.zw;v_fill=a_fill;v_stroke=a_stroke;
}`;
const FRAGMENT=`#version 300 es
precision highp float;
precision highp int;
uniform vec2 u_vertices[84];
uniform int u_sizes[7];
in vec2 v_offset;
flat in vec2 v_rotation;
flat in vec2 v_radiusStroke;
flat in int v_symbol;
flat in vec4 v_fill;
flat in vec4 v_stroke;
out vec4 outColor;
float polygonDistance(vec2 q,float radius){
 int count=u_sizes[v_symbol];int base=v_symbol*12;float nearest=1.0e20;bool inside=false;
 for(int i=0;i<12;i++){
  if(i>=count)break;int next=i+1==count?0:i+1;
  vec2 a=u_vertices[base+i]*radius,b=u_vertices[base+next]*radius,edge=b-a;
  float t=clamp(dot(q-a,edge)/max(dot(edge,edge),1.0e-20),0.0,1.0);
  nearest=min(nearest,length(q-(a+edge*t)));
  if((a.y>q.y)!=(b.y>q.y))if(q.x<(b.x-a.x)*(q.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
 }
 return inside?-nearest:nearest;
}
void main(){
 vec2 q=v_symbol==0?v_offset:vec2(v_rotation.x*v_offset.x+v_rotation.y*v_offset.y,-v_rotation.y*v_offset.x+v_rotation.x*v_offset.y);
 float d=v_symbol==0?length(q)-v_radiusStroke.x:polygonDistance(q,v_radiusStroke.x);
 float aa=max(fwidth(d),0.0001),fillCoverage=1.0-smoothstep(-aa,aa,d);
 float strokeCoverage=v_radiusStroke.y>0.0?1.0-smoothstep(v_radiusStroke.y*0.5-aa,v_radiusStroke.y*0.5+aa,abs(d)):0.0;
 float fillAlpha=v_fill.a*fillCoverage,strokeAlpha=strokeCoverage,alpha=strokeAlpha+fillAlpha*(1.0-strokeAlpha);
 if(alpha<=0.0)discard;
 outColor=v_stroke.a*vec4(v_stroke.rgb*strokeAlpha+v_fill.rgb*fillAlpha*(1.0-strokeAlpha),alpha);
}`;
function optionsOwn(value:unknown):Record<string,unknown>|undefined {
 if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return;
 const out:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const d=Object.getOwnPropertyDescriptor(value,key);if(!d||!('value'in d))return;out[key]=d.value;}return out;
}
function integer(value:unknown,fallback:number,min:number,max:number):number|undefined{return value===undefined?fallback:typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max?value:undefined;}

/** Optional dedicated GPU surface. False paint requires a separate Canvas2D/SVG fallback surface. */
export function createWebglPointRenderer(canvas:HTMLCanvasElement,options:WebglPointRendererOptions={}):MapResult<WebglPointRenderer>{
 return createRenderer(canvas,options,true);
}

/** Internal scratch surface with exclusively owned GL state. */
export function createManagedWebglPointRenderer(canvas:HTMLCanvasElement,options:WebglPointRendererOptions):MapResult<WebglPointRenderer>{
 return createRenderer(canvas,options,false);
}

function createRenderer(canvas:HTMLCanvasElement,options:WebglPointRendererOptions,validateEveryDraw:boolean):MapResult<WebglPointRenderer>{
 const o=optionsOwn(options);if(!o)return invalid('INVALID_WEBGL_OPTIONS','Expected plain renderer options without accessors.');
 for(const key of Object.keys(o))if(!['maxPoints','maxBufferBytes','maxColorCacheEntries','onFallback','onInvalidate'].includes(key))return invalid('INVALID_WEBGL_OPTIONS','Unsupported renderer option.');
 const maxPoints=integer(o.maxPoints,1_000_000,1,1_000_000),maxBytes=integer(o.maxBufferBytes,67_108_864,GLYPH_BYTES+STRIDE*2,268_435_456),maxColors=integer(o.maxColorCacheEntries,1024,0,16384);
 if(maxPoints===undefined||maxBytes===undefined||maxColors===undefined||o.onFallback!==undefined&&typeof o.onFallback!=='function'||o.onInvalidate!==undefined&&typeof o.onInvalidate!=='function')return invalid('INVALID_WEBGL_OPTIONS','Budgets must be bounded integers and lifecycle callbacks must be functions.');
 if(!canvas||typeof canvas.getContext!=='function'||typeof canvas.addEventListener!=='function'||typeof canvas.removeEventListener!=='function')return invalid('INVALID_WEBGL_CANVAS','Expected an event-capable dedicated canvas.');
 if(owners.has(canvas))return invalid('WEBGL_CANVAS_OWNED','This canvas already has a live GPU point owner.');
 let context:WebGL2RenderingContext|null;try{context=canvas.getContext('webgl2',{alpha:true,antialias:false,depth:false,stencil:false,premultipliedAlpha:true,preserveDrawingBuffer:false});}catch{return invalid('WEBGL2_UNAVAILABLE','Context creation failed; use a separate fallback surface.');}
 if(!context||typeof context.drawArraysInstanced!=='function'||typeof context.isContextLost!=='function'||typeof context.getShaderPrecisionFormat!=='function')return invalid('WEBGL2_UNAVAILABLE','WebGL2 instancing is unavailable; use a separate fallback surface.');
 const onFallback=o.onFallback,onInvalidate=o.onInvalidate;
 const gl=context,maxCapacity=Math.min(maxPoints,Math.floor((maxBytes-GLYPH_BYTES)/(STRIDE*2))),colors=new Map<string,number>();
 let status:WebglPointRendererState['status']='ready',lastDiagnostic:MapDiagnostic|undefined,drawCount=0,generation=0,capacity=0,gpuCapacity=0;
 let floats:Float32Array|undefined,bytes:Uint8Array|undefined,validated=false;
 let program:WebGLProgram|undefined,vao:WebGLVertexArrayObject|undefined,instances:WebGLBuffer|undefined,viewport:WebGLUniformLocation|undefined,viewportLimit=8192;
 const callback=(fn:unknown,value?:MapDiagnostic)=>{try{if(typeof fn==='function')fn(value);}catch{/* Caller callbacks cannot interrupt cleanup. */}};
 function fallback(code:string,message:string){const next=diagnostic(code,message),changed=lastDiagnostic?.code!==code||lastDiagnostic?.message!==message;lastDiagnostic=next;drawCount=0;if(changed)callback(onFallback,next);return false;}
 function dropGpu(destroy:boolean){if(destroy){try{if(instances)gl.deleteBuffer(instances);if(vao)gl.deleteVertexArray(vao);if(program)gl.deleteProgram(program);}catch{/* Context loss can race disposal. */}}program=vao=instances=viewport=undefined;gpuCapacity=0;validated=false;}
 function initialize():boolean {
  let vertex:WebGLShader|null=null,fragment:WebGLShader|null=null,linked:WebGLProgram|null=null;
  try{
   if(gl.isContextLost())return fallback('WEBGL_CONTEXT_LOST','The GPU context is lost; use a separate fallback surface.');
   const precision=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT);if(!precision||precision.precision<=0||gl.getParameter(gl.MAX_VERTEX_ATTRIBS)<4||gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS)<96)throw new PaintFailure('WEBGL_CAPABILITY_UNSUPPORTED','Required high-precision glyph shaders or vertex attributes are unavailable.');
   viewportLimit=Math.min(8192,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));if(!Number.isFinite(viewportLimit)||viewportLimit<64)throw new PaintFailure('WEBGL_CAPABILITY_UNSUPPORTED','The available GPU surface size is unsupported.');
   const shader=(type:number,source:string)=>{const s=gl.createShader(type);if(!s)throw new PaintFailure('WEBGL_SHADER_ALLOCATION_FAILED','Unable to allocate a glyph shader.');if(type===gl.VERTEX_SHADER)vertex=s;else fragment=s;gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new PaintFailure('WEBGL_SHADER_COMPILE_FAILED','The glyph shader did not compile.');return s;};
   const v=shader(gl.VERTEX_SHADER,VERTEX),f=shader(gl.FRAGMENT_SHADER,FRAGMENT);linked=gl.createProgram();if(!linked)throw new PaintFailure('WEBGL_PROGRAM_ALLOCATION_FAILED','Unable to allocate a glyph program.');gl.attachShader(linked,v);gl.attachShader(linked,f);gl.linkProgram(linked);if(!gl.getProgramParameter(linked,gl.LINK_STATUS))throw new PaintFailure('WEBGL_PROGRAM_LINK_FAILED','The glyph program did not link.');
   program=linked;linked=null;vao=gl.createVertexArray()??undefined;instances=gl.createBuffer()??undefined;if(!vao||!instances)throw new PaintFailure('WEBGL_BUFFER_ALLOCATION_FAILED','Unable to allocate bounded glyph resources.');
   viewport=gl.getUniformLocation(program,'u_viewport')??undefined;const vertices=gl.getUniformLocation(program,'u_vertices[0]'),sizes=gl.getUniformLocation(program,'u_sizes[0]');if(viewport===undefined||vertices===null||sizes===null)throw new PaintFailure('WEBGL_SHADER_UNIFORMS_MISSING','The glyph program lacks required uniforms.');
   gl.useProgram(program);gl.uniform2fv(vertices,glyphVertices);gl.uniform1iv(sizes,glyphSizes);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,instances);
   for(const [index,size,type,normalized,offset] of [[0,4,gl.FLOAT,false,0],[1,2,gl.FLOAT,false,16],[2,4,gl.UNSIGNED_BYTE,true,24],[3,4,gl.UNSIGNED_BYTE,true,28]] as const){gl.enableVertexAttribArray(index);gl.vertexAttribPointer(index,size,type,normalized,STRIDE,offset);gl.vertexAttribDivisor(index,1);}
   gl.bindVertexArray(null);generation++;status='ready';return true;
  }catch(error){if(linked)gl.deleteProgram(linked);dropGpu(!gl.isContextLost());status='failed';return fallback(error instanceof PaintFailure?error.code:'WEBGL_INITIALIZATION_FAILED',error instanceof PaintFailure?error.message:'Unable to initialize the glyph renderer.');}
  finally{if(vertex)gl.deleteShader(vertex);if(fragment)gl.deleteShader(fragment);}
 }
 if(!initialize())return Object.freeze({status:'invalid',diagnostic:lastDiagnostic!});
 function clear(){gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);}
 function lost(event:Event){event.preventDefault();if(status==='disposed')return;status='lost';dropGpu(false);fallback('WEBGL_CONTEXT_LOST','The GPU context is lost; use a separate fallback surface.');}
 function restored(){if(status==='disposed')return;status='ready';lastDiagnostic=undefined;callback(onInvalidate);}
 canvas.addEventListener('webglcontextlost',lost);canvas.addEventListener('webglcontextrestored',restored);
 function reserve(required:number){if(required<=capacity)return;if(required>maxCapacity)throw new PaintFailure('WEBGL_POINT_BUDGET','Visible glyphs exceed the configured instance or combined buffer budget.');const next=Math.min(maxCapacity,Math.max(required,Math.min(256,maxCapacity),capacity*2)),fresh=new ArrayBuffer(next*STRIDE),newBytes=new Uint8Array(fresh);if(bytes)newBytes.set(bytes);floats=new Float32Array(fresh);bytes=newBytes;capacity=next;}
 function rgb(color:string){const cached=colors.get(color);if(cached!==undefined)return cached;if(!/^#[0-9a-f]{6}$/i.test(color))throw new PaintFailure('WEBGL_COLOR_UNSUPPORTED','GPU glyph colors require Core six-digit HEX colors.');const value=parseInt(color.slice(1),16);if(maxColors){if(colors.size>=maxColors)colors.delete(colors.keys().next().value!);colors.set(color,value);}return value;}
 const shapeIndex=new Map<BuiltinPointSymbol,number>(pointSymbols.map((symbol,index)=>[symbol,index]));
 const owner:WebglPointRenderer=Object.freeze({
  paint(frame:MapFrame,pixelRatio=1,viewId='main',orderedLayerIds?:readonly string[]){
   if(status==='disposed')return fallback('WEBGL_RENDERER_DISPOSED','The GPU point owner has been disposed.');if(status==='lost'||gl.isContextLost()){status='lost';dropGpu(false);return fallback('WEBGL_CONTEXT_LOST','The GPU context is lost; use a separate fallback surface.');}if(status==='failed')return false;if(!program&&!initialize())return false;
   try{
    const ordered=orderedPointLayers(frame,orderedLayerIds);if(ordered.status==='invalid')throw new PaintFailure(ordered.diagnostic.code,ordered.diagnostic.message);
    drawCount=0;if(!frame||!Number.isFinite(frame.width)||!Number.isFinite(frame.height)||frame.width<1||frame.height<1||frame.width>10000||frame.height>10000||!Array.isArray(frame.pointLayers)||typeof viewId!=='string'||!viewId)throw new PaintFailure('INVALID_WEBGL_FRAME','Expected a finite planned point-layer view.');
    const requested=Number.isFinite(pixelRatio)&&pixelRatio>0?pixelRatio:1,ratio=Math.min(3,requested,viewportLimit/Math.max(frame.width,frame.height),Math.sqrt(16_777_216/(frame.width*frame.height))),width=Math.max(1,Math.floor(frame.width*ratio)),height=Math.max(1,Math.floor(frame.height*ratio));if(canvas.width!==width){canvas.width=width;validated=false;}if(canvas.height!==height){canvas.height=height;validated=false;}
    gl.viewport(0,0,width,height);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.SCISSOR_TEST);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);clear();const registry=getFrameMapPatterns(frame),patterns=registry.enabled&&(!!registry.resolve||registry.assignments.some(rule=>rule.kind===undefined||rule.kind==='point'||rule.kind==='bubble'||rule.kind==='cluster')); 
    const item:{kind:MapPatternContext['kind'];id:string;name:string|undefined;value:number|null;layerId:string;viewId:string}={kind:'point',id:'',name:undefined,value:null,layerId:'',viewId};let count=0;
    const scene=getMapItemPaintScene(frame);
    for(const layer of ordered.value){
     const pointStyles=itemPaintScope(frame,layer.type,layer.id),clusterStyles=layer.clustered?itemPaintScope(frame,'cluster',layer.id):undefined;
     visitPointLayer(layer,(x,y,radius,color,opacity,stroke,strokeWidth,members,symbol='circle',rotation=0,id,name,value,_colorValue,presentation)=>{
      if(radius<=0)return;
      const kind=members>1?'cluster':layer.type,style=getItemPaintStyle(members>1?clusterStyles:pointStyles,scene,kind,layer.id,id!,viewId,presentation?.className),alpha=style?.opacity??1,scale=style?.radiusScale??1;
      if(alpha===0)return;
      if(isPreparedPointImage(symbol))throw new PaintFailure('WEBGL_IMAGE_SYMBOL_UNSUPPORTED','PNG image symbols require the Canvas2D or SVG renderer.');if(typeof symbol!=='string')throw new PaintFailure('WEBGL_CUSTOM_SYMBOL_UNSUPPORTED','Prepared custom vector symbols require the Canvas2D or SVG renderer.');if(members>1&&presentation?.clusterLabel!==false&&style?.labelColor!=='none')throw new PaintFailure('WEBGL_CLUSTER_TEXT_UNSUPPORTED','Cluster count labels require the Canvas2D or SVG renderer.');
      if(patterns&&style?.fill===undefined){item.kind=kind;item.layerId=layer.id;item.id=id!;item.name=name;item.value=value??null;const resolved=getFramePattern(frame,item);if(resolved.status==='invalid')throw new PaintFailure('WEBGL_PATTERN_RESOLUTION_FAILED','Point pattern capability resolution failed.');if(resolved.value)throw new PaintFailure('WEBGL_POINT_PATTERN_UNSUPPORTED','Assigned point patterns require the Canvas2D or SVG renderer.');}
      radius*=scale;
      color=style?.fill??color;
      opacity=color==='none'?0:style?.fillOpacity??opacity;
      stroke=style?.stroke??stroke;
      strokeWidth=stroke==='none'?0:(style?.strokeWidth??strokeWidth)*scale;
      const glyph=shapeIndex.get(symbol);
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(radius)||!Number.isFinite(strokeWidth)||!Number.isFinite(opacity)||!Number.isFinite(rotation)||opacity<0||opacity>1||strokeWidth<0||glyph===undefined)throw new PaintFailure('INVALID_WEBGL_GLYPH','The streamed glyph metadata is invalid.');reserve(count+1);const f=count*8,b=count*STRIDE,fill=color==='none'?0:rgb(color),outline=stroke==='none'?0:rgb(stroke);floats![f]=x;floats![f+1]=y;floats![f+2]=radius;floats![f+3]=strokeWidth;floats![f+4]=(rotation%360)*Math.PI/180;floats![f+5]=glyph;bytes![b+24]=(fill>>>16)&255;bytes![b+25]=(fill>>>8)&255;bytes![b+26]=fill&255;bytes![b+27]=Math.round(opacity*255);bytes![b+28]=(outline>>>16)&255;bytes![b+29]=(outline>>>8)&255;bytes![b+30]=outline&255;bytes![b+31]=Math.round(alpha*255);count++;
     });
    }
    if(count){gl.useProgram(program!);gl.uniform4f(viewport!,frame.width,frame.height,Math.max(frame.width/width,frame.height/height)*2,0);gl.bindVertexArray(vao!);gl.bindBuffer(gl.ARRAY_BUFFER,instances!);if(gpuCapacity!==capacity){validated=false;gl.bufferData(gl.ARRAY_BUFFER,capacity*STRIDE,gl.DYNAMIC_DRAW);gpuCapacity=capacity;}gl.bufferSubData(gl.ARRAY_BUFFER,0,bytes!,0,count*STRIDE);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,count);gl.bindVertexArray(null);}
    if(gl.isContextLost()){status='lost';dropGpu(false);return fallback('WEBGL_CONTEXT_LOST','The GPU context is lost; use a separate fallback surface.');}
    // A synchronous error query stalls queued GPU work. Revalidate only after changing resources.
    if(validateEveryDraw||!validated){
     if(gl.getError()!==gl.NO_ERROR){
      if(!validated)gpuCapacity=0;
      throw new PaintFailure('WEBGL_DRAW_FAILED','The GPU instance upload or draw failed.');
     }
     validated=true;
    }
    drawCount=count;lastDiagnostic=undefined;return true;
   }catch(error){try{if(!gl.isContextLost())clear();}catch{/* The parent will hide the failed surface. */}return fallback(error instanceof PaintFailure?error.code:'WEBGL_DRAW_FAILED',error instanceof PaintFailure?error.message:'Unable to paint streamed GPU glyphs.');}
  },
  getState:()=>Object.freeze({status,drawCount,capacity,bufferBytes:status==='disposed'?0:capacity*STRIDE+gpuCapacity*STRIDE+GLYPH_BYTES,gpuBufferBytes:gpuCapacity*STRIDE,colorCacheEntries:colors.size,resourceGeneration:generation,lastDiagnostic}),
  dispose(){if(status==='disposed')return;canvas.removeEventListener('webglcontextlost',lost);canvas.removeEventListener('webglcontextrestored',restored);dropGpu(!gl.isContextLost());floats=bytes=undefined;capacity=0;colors.clear();drawCount=0;status='disposed';owners.delete(canvas);canvas.width=0;canvas.height=0;}
 });owners.set(canvas,owner);return Object.freeze({status:'ok',value:owner});
}
