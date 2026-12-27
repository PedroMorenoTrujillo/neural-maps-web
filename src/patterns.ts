import {visitPointLayer,isPreparedPointImage} from '@neural-maps/core';
import type {MapFrame,MapResult} from '@neural-maps/core';
import type {MapItemKind} from './types.js';
import {escapeXml as escape} from './xml.js';
export type MapPatternKind='dots'|'stripes'|'crosshatch'|'grid'|'image';
export interface MapPatternImage {
  readonly width:number;
  readonly height:number;
  /** Row-major pixels as six-digit RGB colors or null for transparent pixels. */
  readonly pixels:readonly (string|null)[];
}
export interface MapPatternDefinition {
  readonly id:string;readonly kind:MapPatternKind;readonly foreground?:string;
  /** Required for image patterns. Images are repeated as a bounded tile. */
  readonly image?:MapPatternImage;
  /** Null leaves the space between marks transparent; default is white. */
  readonly background?:string|null;readonly size?:number;readonly strokeWidth?:number;readonly rotation?:number;
}
export type PatternPrimitive=Readonly<{kind:'rect';x:number;y:number;width:number;height:number;fill:string}>
  |Readonly<{kind:'circle';x:number;y:number;radius:number;fill:string}>
  |Readonly<{kind:'line';x1:number;y1:number;x2:number;y2:number;stroke:string;strokeWidth:number}>;
export interface PreparedMapPattern {
  readonly id:string;readonly kind:MapPatternKind;readonly foreground:string;readonly background:string|null;
  readonly size:number;readonly strokeWidth:number;readonly rotation:number;readonly primitives:readonly PatternPrimitive[];
}
/** Minimal source context also available to the streamed Canvas renderer. */
export interface MapPatternContext {
  readonly kind:MapItemKind;readonly id:string;readonly layerId?:string;readonly viewId?:string;
  readonly value:number|null;readonly name?:string;
}
export interface MapPatternAssignment {
  readonly patternId:string|null;readonly kind?:MapItemKind;readonly layerId?:string;readonly id?:string;readonly viewId?:string;
}
export interface MapPatternOptions {
  readonly definitions:readonly MapPatternDefinition[];readonly assignments?:readonly MapPatternAssignment[];
  /** Undefined continues to first-match assignments; null explicitly uses the original color. */
  readonly resolve?:(context:MapPatternContext)=>string|null|undefined;
  readonly enabled?:boolean;readonly maxPatterns?:number;readonly maxTilePixels?:number;
  /** Callback results are captured once per visible item before a scene is committed. */
  readonly maxResolvedItems?:number;
}
export interface PreparedMapPatterns {
  readonly schema:'neural-map-patterns/1';readonly enabled:boolean;
  readonly definitions:readonly PreparedMapPattern[];readonly assignments:readonly MapPatternAssignment[];
  readonly resolve:MapPatternOptions['resolve'];readonly tilePixels:number;readonly maxResolvedItems:number;
}
export interface PatternSvgDefinition {readonly id:string;readonly sourceId:string;readonly size:number;readonly rotation:number;readonly primitives:readonly PatternPrimitive[];}
export type PatternCanvasSurface=HTMLCanvasElement|OffscreenCanvas;
/** Return a fresh, exclusively owned drawing surface. No factory runs until its pattern is requested. */
export type PatternCanvasFactory=(width:number,height:number)=>PatternCanvasSurface;
export interface MapPatternOrigin {readonly x:number;readonly y:number;}
export interface MapCanvasPatterns {
  /** Origin matches a translated SVG glyph; omitted origin resets to the view origin. */
  get(patternId:string,origin?:MapPatternOrigin):MapResult<CanvasPattern>;
  fill(context:MapPatternContext,fallbackColor:string,origin?:MapPatternOrigin):MapResult<string|CanvasPattern>;
  destroy():void;
}
interface RuleEntry {readonly index:number;readonly patternId:string|null;}
interface State {readonly definitions:ReadonlyMap<string,PreparedMapPattern>;readonly rules:ReadonlyMap<string,RuleEntry>;readonly masks:readonly number[];}
const states=new WeakMap<PreparedMapPatterns,State>();
const compiledInputs=new WeakMap<object,{readonly key:string;readonly registry:PreparedMapPatterns}>();
const kinds:readonly MapItemKind[]=['region','area','tile','point','bubble','cluster','route','marker'];
const motifKinds:readonly MapPatternKind[]=['dots','stripes','crosshatch','grid','image'];
class PatternError extends Error {constructor(readonly code:string,message:string,readonly path:string){super(message);}}
const fail=(code:string,message:string,path:string):never=>{throw new PatternError(code,message,path);};
const invalid=(error:unknown):MapResult<never>=>({status:'invalid',diagnostic:error instanceof PatternError?{code:error.code,message:error.message,path:error.path}:{code:'INVALID_PATTERN',message:'Unable to prepare or render map patterns.',path:'patterns'}});
function attempt<T>(work:()=>T):MapResult<T>{try{return {status:'ok',value:work()};}catch(error){return invalid(error);}}
function record(value:unknown,path:string):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))return fail('INVALID_PATTERN_OBJECT','Expected a plain object.',path);
  const copied:Record<string,unknown>=Object.create(null);for(const key of Object.keys(value)){const field=Object.getOwnPropertyDescriptor(value,key)!;if(!('value' in field))return fail('PATTERN_ACCESSOR_UNSUPPORTED','Accessors are not supported in pattern options.',path+'.'+key);copied[key]=field.value;}return copied;
}
function array(value:unknown,path:string,max:number):unknown[]{if(!Array.isArray(value)||value.length>max)return fail('PATTERN_BUDGET_EXCEEDED','Expected a bounded pattern array.',path);for(let i=0;i<value.length;i++){const item=Object.getOwnPropertyDescriptor(value,String(i));if(!item||!('value' in item))return fail('INVALID_PATTERN_ARRAY','Sparse arrays and accessors are not supported.',path);}return value;}
function number(value:unknown,fallback:number,min:number,max:number,path:string,integer=false):number{const n=value===undefined?fallback:value;if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max||integer&&!Number.isInteger(n))return fail('INVALID_PATTERN_NUMBER','Pattern option outside its supported range.',path);return n;}
function color(value:unknown,path:string):string{if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))return fail('INVALID_PATTERN_COLOR','Pattern colors must use six-digit HEX.',path);return value.toLowerCase();}
function text(value:unknown,path:string):string{if(typeof value!=='string'||!value.trim()||value.length>2048)return fail('INVALID_PATTERN_SELECTOR','Expected a nonempty source identity of at most 2048 characters.',path);return value;}
function id(value:unknown,path:string):string{if(typeof value!=='string'||!/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/.test(value))return fail('INVALID_PATTERN_ID','Pattern IDs must begin with a letter or underscore and use at most 64 letters, digits, dots, underscores or hyphens.',path);return value;}
function svgId(namespace:string,patternId:string):string{if(typeof namespace!=='string'||!/^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/.test(namespace))return fail('INVALID_PATTERN_NAMESPACE','Expected a bounded SVG namespace identifier.','patterns.namespace');return 'nm-pattern-'+namespace.length+'-'+namespace+'-'+patternId;}
const freezePrimitive=(primitive:PatternPrimitive):PatternPrimitive=>Object.freeze(primitive);
function primitives(kind:MapPatternKind,size:number,width:number,foreground:string,background:string|null):readonly PatternPrimitive[]{
  const items:PatternPrimitive[]=background===null?[]:[{kind:'rect',x:0,y:0,width:size,height:size,fill:background}];
  if(kind==='dots')items.push({kind:'circle',x:size/2,y:size/2,radius:width,fill:foreground});
  else if(kind==='stripes')items.push({kind:'line',x1:size/2,y1:0,x2:size/2,y2:size,stroke:foreground,strokeWidth:width});
  else if(kind==='crosshatch')items.push({kind:'line',x1:0,y1:0,x2:size,y2:size,stroke:foreground,strokeWidth:width},{kind:'line',x1:0,y1:size,x2:size,y2:0,stroke:foreground,strokeWidth:width});
  else items.push({kind:'line',x1:size/2,y1:0,x2:size/2,y2:size,stroke:foreground,strokeWidth:width},{kind:'line',x1:0,y1:size/2,x2:size,y2:size/2,stroke:foreground,strokeWidth:width});
  return Object.freeze(items.map(freezePrimitive));
}
function imagePrimitives(input:unknown,size:number,background:string|null,path:string):readonly PatternPrimitive[]{
  const image=record(input,path);
  const width=number(image.width,0,1,32,path+'.width',true);
  const height=number(image.height,0,1,32,path+'.height',true);
  const pixels=array(image.pixels,path+'.pixels',width*height);
  if(pixels.length!==width*height)return fail('INVALID_PATTERN_IMAGE','The image needs exactly width × height pixels.',path+'.pixels');
  const colors=pixels.map((pixel,index)=>pixel===null?null:color(pixel,path+'.pixels['+index+']'));
  const stepX=size/width,stepY=size/height;
  const items:PatternPrimitive[]=background===null?[]:[{kind:'rect',x:0,y:0,width:size,height:size,fill:background}];
  for(let y=0;y<height;y++){
    let from=0;
    while(from<width){
      const fill=colors[y*width+from]!;
      let next=from+1;
      while(next<width&&colors[y*width+next]===fill)next++;
      if(fill!==null)items.push({kind:'rect',x:from*stepX,y:y*stepY,width:(next-from)*stepX,height:stepY,fill});
      from=next;
    }
  }
  return Object.freeze(items.map(freezePrimitive));
}
const ruleKey=(kind:MapItemKind|undefined,layerId:string|undefined,itemId:string|undefined,viewId:string|undefined)=>JSON.stringify([kind??null,layerId??null,itemId??null,viewId??null]);
const empty:PreparedMapPatterns=Object.freeze({schema:'neural-map-patterns/1',enabled:false,definitions:Object.freeze([]),assignments:Object.freeze([]),resolve:undefined,tilePixels:0,maxResolvedItems:0});states.set(empty,{definitions:new Map(),rules:new Map(),masks:Object.freeze([])});
export const isPreparedMapPatterns=(value:unknown):value is PreparedMapPatterns=>!!value&&typeof value==='object'&&states.has(value as PreparedMapPatterns);
/** Compile and copy only recognized fields. No caller definitions, arrays, metadata or callbacks are frozen. */
export function prepareMapPatterns(options:MapPatternOptions|PreparedMapPatterns|false|undefined):MapResult<PreparedMapPatterns>{return attempt(()=>{
  if(options===false||options===undefined)return empty;if(isPreparedMapPatterns(options))return options;
  const config=record(options,'patterns'),maxResolvedItems=number(config.maxResolvedItems,200000,1,2000000,'patterns.maxResolvedItems',true),maxPatterns=number(config.maxPatterns,32,1,128,'patterns.maxPatterns',true),maxTilePixels=number(config.maxTilePixels,262144,4,2097152,'patterns.maxTilePixels',true);
  if(config.enabled!==undefined&&typeof config.enabled!=='boolean')return fail('INVALID_PATTERN_ENABLED','Expected a boolean enabled flag.','patterns.enabled');if(config.resolve!==undefined&&typeof config.resolve!=='function')return fail('INVALID_PATTERN_RESOLVER','Expected a pattern resolver function.','patterns.resolve');
  const definitions=new Map<string,PreparedMapPattern>();let tilePixels=0;
  for(const [index,raw] of array(config.definitions,'patterns.definitions',maxPatterns).entries()){
    const path='patterns.definitions['+index+']',value=record(raw,path),patternId=id(value.id,path+'.id');if(definitions.has(patternId))return fail('DUPLICATE_PATTERN_ID','Pattern IDs must be unique.',path+'.id');if(!motifKinds.includes(value.kind as MapPatternKind))return fail('INVALID_PATTERN_KIND','Unsupported pattern motif.',path+'.kind');
    const kind=value.kind as MapPatternKind,size=number(value.size,8,2,128,path+'.size',true),strokeWidth=number(value.strokeWidth,kind==='dots'?1.5:1,.25,size/2,path+'.strokeWidth'),angle=number(value.rotation,0,-360,360,path+'.rotation'),rotation=(angle%360+360)%360,foreground=color(kind==='image'?(value.foreground??'#000000'):value.foreground,path+'.foreground'),background=value.background===null||kind==='image'&&value.background===undefined?null:color(value.background??'#ffffff',path+'.background');
    tilePixels+=size*size;if(tilePixels>maxTilePixels)return fail('PATTERN_PIXEL_BUDGET_EXCEEDED','Pattern tiles exceed the configured pixel budget.','patterns.definitions');
    definitions.set(patternId,Object.freeze({id:patternId,kind,foreground,background,size,strokeWidth,rotation,primitives:kind==='image'?imagePrimitives(value.image,size,background,path+'.image'):primitives(kind,size,strokeWidth,foreground,background)}));
  }
  const assignments:MapPatternAssignment[]=[],rules=new Map<string,RuleEntry>(),masks=new Set<number>();
  for(const [index,raw] of array(config.assignments??[],'patterns.assignments',10000).entries()){
    const path='patterns.assignments['+index+']',value=record(raw,path),patternId=value.patternId===null?null:id(value.patternId,path+'.patternId');if(patternId!==null&&!definitions.has(patternId))return fail('UNKNOWN_PATTERN','Assignment references an unregistered pattern.',path+'.patternId');if(value.kind!==undefined&&!kinds.includes(value.kind as MapItemKind))return fail('INVALID_PATTERN_SELECTOR','Unsupported map item kind.',path+'.kind');
    const rule:MapPatternAssignment=Object.freeze({patternId,...(value.kind===undefined?{}:{kind:value.kind as MapItemKind}),...(value.layerId===undefined?{}:{layerId:text(value.layerId,path+'.layerId')}),...(value.id===undefined?{}:{id:text(value.id,path+'.id')}),...(value.viewId===undefined?{}:{viewId:text(value.viewId,path+'.viewId')})});
    assignments.push(rule);masks.add((rule.kind===undefined?0:1)|(rule.layerId===undefined?0:2)|(rule.id===undefined?0:4)|(rule.viewId===undefined?0:8));const key=ruleKey(rule.kind,rule.layerId,rule.id,rule.viewId);if(!rules.has(key))rules.set(key,{index,patternId});
  }
  const key=JSON.stringify([config.enabled!==false,maxResolvedItems,[...definitions.values()].map(pattern=>[pattern.id,pattern.kind,pattern.foreground,pattern.background,pattern.size,pattern.strokeWidth,pattern.rotation,pattern.kind==='image'?pattern.primitives:null]),assignments.map(rule=>[rule.patternId,rule.kind,rule.layerId,rule.id,rule.viewId])]),prior=compiledInputs.get(options);if(prior?.key===key&&prior.registry.resolve===config.resolve)return prior.registry;
  const registry:PreparedMapPatterns=Object.freeze({schema:'neural-map-patterns/1',enabled:config.enabled!==false,definitions:Object.freeze([...definitions.values()]),assignments:Object.freeze(assignments),resolve:config.resolve as MapPatternOptions['resolve'],tilePixels,maxResolvedItems});states.set(registry,{definitions,rules,masks:Object.freeze([...masks])});compiledInputs.set(options,{key,registry});return registry;
});}
function stateOf(registry:PreparedMapPatterns):State{const state=registry&&states.get(registry);if(!state)return fail('UNPREPARED_PATTERNS','Call prepareMapPatterns first.','patterns');return state;}
function validateContext(context:MapPatternContext):void{if(!context||!kinds.includes(context.kind)||typeof context.id!=='string'||!context.id||context.id.length>2048||context.value!==null&&(typeof context.value!=='number'||!Number.isFinite(context.value)))return fail('INVALID_PATTERN_CONTEXT','Expected a finite original map item context.','patterns.context');for(const key of ['layerId','viewId','name'] as const)if(context[key]!==undefined&&(typeof context[key]!=='string'||!context[key]||context[key]!.length>2048))return fail('INVALID_PATTERN_CONTEXT','Invalid map item context identity.','patterns.context.'+key);}
function resolve(registry:PreparedMapPatterns,state:State,context:MapPatternContext):PreparedMapPattern|undefined{
  if(!registry.enabled)return;validateContext(context);let chosen:string|null|undefined;
  if(registry.resolve){try{chosen=registry.resolve(Object.freeze({kind:context.kind,id:context.id,value:context.value,...(context.layerId===undefined?{}:{layerId:context.layerId}),viewId:context.viewId??'main',...(context.name===undefined?{}:{name:context.name})}));}catch{return fail('PATTERN_RESOLVER_FAILED','The pattern resolver failed.','patterns.resolve');}if(chosen!==undefined&&chosen!==null&&typeof chosen!=='string')return fail('INVALID_PATTERN_RESOLUTION','A pattern resolver must return a registered ID, null or undefined.','patterns.resolve');}
  if(chosen===undefined){let first:RuleEntry|undefined;for(const mask of state.masks){const entry=state.rules.get(ruleKey(mask&1?context.kind:undefined,mask&2?context.layerId:undefined,mask&4?context.id:undefined,mask&8?context.viewId??'main':undefined));if(entry&&(!first||entry.index<first.index))first=entry;}chosen=first?.patternId;}
  if(chosen===undefined||chosen===null)return;const pattern=state.definitions.get(chosen);if(!pattern)return fail('UNKNOWN_PATTERN','The resolver referenced an unregistered pattern.','patterns.resolve');return pattern;
}
export function resolveMapPattern(registry:PreparedMapPatterns,context:MapPatternContext):MapResult<PreparedMapPattern|undefined>{return attempt(()=>resolve(registry,stateOf(registry),context));}
function fallback(value:string):string{if(value==='none')return value;color(value,'patterns.fallbackColor');return value;}
export function getPatternFill(registry:PreparedMapPatterns,context:MapPatternContext,namespace:string,fallbackColor:string):MapResult<string>{return attempt(()=>{const plain=fallback(fallbackColor),pattern=resolve(registry,stateOf(registry),context);return pattern?'url(#'+svgId(namespace,pattern.id)+')':plain;});}
/** Angular and other adapters can bind these exact, safe primitives without innerHTML. */
export function getPatternDefinitions(registry:PreparedMapPatterns,namespace:string):MapResult<readonly PatternSvgDefinition[]>{return attempt(()=>{stateOf(registry);svgId(namespace,'check');return Object.freeze((registry.enabled?registry.definitions:[]).map(pattern=>Object.freeze({id:svgId(namespace,pattern.id),sourceId:pattern.id,size:pattern.size,rotation:pattern.rotation,primitives:pattern.primitives})));});}
export function serializePatternDefinitions(registry:PreparedMapPatterns,namespace:string):MapResult<string>{
  const result=getPatternDefinitions(registry,namespace);if(result.status==='invalid')return result;
  return {status:'ok',value:result.value.length?'<defs data-neural-patterns="">'+result.value.map(pattern=>`<pattern id="${escape(pattern.id)}" patternUnits="userSpaceOnUse" width="${pattern.size}" height="${pattern.size}" patternTransform="rotate(${pattern.rotation})" overflow="hidden">`+pattern.primitives.map(primitive=>primitive.kind==='rect'?`<rect x="${primitive.x}" y="${primitive.y}" width="${primitive.width}" height="${primitive.height}" fill="${primitive.fill}"/>`:primitive.kind==='circle'?`<circle cx="${primitive.x}" cy="${primitive.y}" r="${primitive.radius}" fill="${primitive.fill}"/>`:`<line x1="${primitive.x1}" y1="${primitive.y1}" x2="${primitive.x2}" y2="${primitive.y2}" stroke="${primitive.stroke}" stroke-width="${primitive.strokeWidth}" stroke-linecap="butt"/>`).join('')+'</pattern>').join('')+'</defs>':''};
}
/** Lazy, disposable Canvas owner. Motifs and rotations match SVG; no DOM globals are required. */
export function createMapCanvasPatterns(registry:PreparedMapPatterns,context:CanvasRenderingContext2D,createCanvas:PatternCanvasFactory):MapResult<MapCanvasPatterns>{return attempt(()=>{
  const state=stateOf(registry);if(!context||typeof context.createPattern!=='function'||typeof createCanvas!=='function')return fail('INVALID_PATTERN_CANVAS','Expected a 2D drawing context and canvas factory.','patterns.canvas');
  const cache=new Map<string,CanvasPattern>(),origins=new Map<string,MapPatternOrigin>(),surfaces:PatternCanvasSurface[]=[];let destroyed=false;
  function create(patternId:string):CanvasPattern{
    if(destroyed)return fail('PATTERN_CANVAS_DESTROYED','Pattern canvas owner was destroyed.','patterns.canvas');const cached=cache.get(patternId);if(cached)return cached;const pattern=state.definitions.get(patternId);if(!registry.enabled||!pattern)return fail('UNKNOWN_PATTERN','Expected an enabled, registered pattern.','patterns.canvas.patternId');
    let surface:PatternCanvasSurface|undefined;try{
      surface=createCanvas(pattern.size,pattern.size);if(!surface||typeof surface.getContext!=='function')return fail('INVALID_PATTERN_CANVAS','The factory must return a fresh drawing surface.','patterns.canvas');surface.width=pattern.size;surface.height=pattern.size;const tile=surface.getContext('2d') as CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D|null;if(!tile)return fail('PATTERN_CANVAS_UNAVAILABLE','Pattern tile context is unavailable.','patterns.canvas');tile.setTransform(1,0,0,1,0,0);tile.clearRect(0,0,pattern.size,pattern.size);tile.lineCap='butt';tile.lineJoin='miter';
      for(const primitive of pattern.primitives){if(primitive.kind==='rect'){tile.fillStyle=primitive.fill;tile.fillRect(primitive.x,primitive.y,primitive.width,primitive.height);}else if(primitive.kind==='circle'){tile.fillStyle=primitive.fill;tile.beginPath();tile.arc(primitive.x,primitive.y,primitive.radius,0,Math.PI*2);tile.fill();}else{tile.strokeStyle=primitive.stroke;tile.lineWidth=primitive.strokeWidth;tile.beginPath();tile.moveTo(primitive.x1,primitive.y1);tile.lineTo(primitive.x2,primitive.y2);tile.stroke();}}
      const result=context.createPattern(surface,'repeat');if(!result)return fail('PATTERN_CANVAS_UNAVAILABLE','Unable to create a repeating canvas pattern.','patterns.canvas');
      if(pattern.rotation){if(typeof result.setTransform!=='function')return fail('PATTERN_ROTATION_UNAVAILABLE','This canvas cannot rotate fill patterns.','patterns.canvas');const angle=pattern.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);result.setTransform({a:c,b:s,c:-s,d:c,e:0,f:0});}
      cache.set(patternId,result);origins.set(patternId,{x:0,y:0});surfaces.push(surface);return result;
    }catch(error){if(surface){surface.width=0;surface.height=0;}throw error;}
  }
  function get(patternId:string,origin?:MapPatternOrigin):CanvasPattern{
    const x=origin?.x??0,y=origin?.y??0;if(typeof x!=='number'||typeof y!=='number'||!Number.isFinite(x)||!Number.isFinite(y))return fail('INVALID_PATTERN_ORIGIN','Expected a finite glyph origin.','patterns.canvas.origin');
    const result=create(patternId),previous=origins.get(patternId)!;if(previous.x!==x||previous.y!==y){if(typeof result.setTransform!=='function')return fail('PATTERN_TRANSFORM_UNAVAILABLE','This canvas cannot position fill patterns.','patterns.canvas');const pattern=state.definitions.get(patternId)!,angle=pattern.rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);result.setTransform({a:c,b:s,c:-s,d:c,e:x,f:y});origins.set(patternId,{x,y});}return result;
  }
  return Object.freeze({get:(patternId:string,origin?:MapPatternOrigin)=>attempt(()=>get(patternId,origin)),fill:(item:MapPatternContext,fallbackColor:string,origin?:MapPatternOrigin)=>attempt(()=>{if(destroyed)return fail('PATTERN_CANVAS_DESTROYED','Pattern canvas owner was destroyed.','patterns.canvas');const plain=fallback(fallbackColor),pattern=resolve(registry,state,item);return pattern?get(pattern.id,origin):plain;}),destroy(){if(destroyed)return;destroyed=true;cache.clear();origins.clear();for(const surface of surfaces){surface.width=0;surface.height=0;}surfaces.length=0;}});
});}

interface FramePatterns {readonly registry:PreparedMapPatterns;readonly bindings:ReadonlyMap<string,string|null>|undefined;}
const framePatterns=new WeakMap<MapFrame,FramePatterns>();
const itemKey=(item:MapPatternContext)=>JSON.stringify([item.kind,item.layerId??null,item.id,item.viewId??'main']);
/** Preflight callbacks through streamed metadata, without materializing every PlannedPoint. */
export function planMapPatterns(frame:MapFrame,options:MapPatternOptions|PreparedMapPatterns|false|undefined):MapResult<PreparedMapPatterns>{return attempt(()=>{
  const prepared=prepareMapPatterns(options);if(prepared.status==='invalid')throw new PatternError(prepared.diagnostic.code,prepared.diagnostic.message,prepared.diagnostic.path);const registry=prepared.value,state=stateOf(registry),pending:Array<readonly [MapFrame,FramePatterns]>=[];let count=0;
  for(const view of [{id:'main',frame},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame}))]){
    const bindings=registry.enabled&&registry.resolve?new Map<string,string|null>():undefined;
    if(bindings){
      function capture(item:MapPatternContext){const key=itemKey(item);if(bindings!.has(key))return;if(++count>registry.maxResolvedItems)return fail('PATTERN_ITEM_BUDGET_EXCEEDED','Visible callback items exceed the configured pattern budget.','patterns.maxResolvedItems');const pattern=resolve(registry,state,item);bindings!.set(key,pattern?.id??null);}
      for(const feature of view.frame.baseFeatures)if(feature.path||feature.linePath||feature.points.length)capture({kind:'region',id:feature.id,name:feature.name,value:feature.value,viewId:view.id});
      for(const layer of view.frame.areaLayers)for(const feature of layer.features)if(feature.path||feature.linePath||feature.points.length)capture({kind:'area',layerId:layer.id,id:feature.id,name:feature.name,value:feature.value,viewId:view.id});
      for(const layer of view.frame.tileLayers)for(const point of layer.points)capture({kind:'tile',layerId:layer.id,id:point.id,name:point.name,value:point.value,viewId:view.id});
      for(const layer of view.frame.routeLayers)for(const route of layer.routes)if(route.width>0)capture({kind:'route',layerId:layer.id,id:route.id,name:route.name,value:route.value,viewId:view.id});
      for(const marker of view.frame.markers)capture({kind:'marker',id:marker.id,name:marker.name,value:marker.value??null,viewId:view.id});
      for(const layer of view.frame.pointLayers)visitPointLayer(layer,(_x,_y,radius,_color,_opacity,_stroke,_width,members,_symbol,_rotation,id,name,value)=>{if(radius>0&&!isPreparedPointImage(_symbol))capture({kind:members>1?'cluster':layer.type,layerId:layer.id,id:id!,name,value:value??null,viewId:view.id});});
    }
    pending.push([view.frame,{registry,bindings}]);
  }
  for(const [view,planned] of pending)framePatterns.set(view,planned);return registry;
});}
export function getFrameMapPatterns(frame:MapFrame):PreparedMapPatterns{return framePatterns.get(frame)?.registry??empty;}
export function getFramePatternRevision(frame:MapFrame):unknown{const planned=framePatterns.get(frame);return planned?.registry.resolve?planned:planned?.registry??empty;}
/** Reuse preflighted callback results so painting/export cannot re-run mutable user code. */
function readFramePattern(frame:MapFrame,item:MapPatternContext):PreparedMapPattern|undefined{
  const planned=framePatterns.get(frame);if(!planned||!planned.registry.enabled)return;const state=stateOf(planned.registry);if(planned.bindings){const key=itemKey(item);if(!planned.bindings.has(key))return fail('UNPLANNED_PATTERN_ITEM','The item was not included in pattern preflight.','patterns.context');const chosen=planned.bindings.get(key);return chosen===null?undefined:state.definitions.get(chosen!);}return resolve(planned.registry,state,item);
}
export function getFramePattern(frame:MapFrame,item:MapPatternContext):MapResult<PreparedMapPattern|undefined>{return attempt(()=>readFramePattern(frame,item));}
export function getFramePatternFill(frame:MapFrame,item:MapPatternContext,namespace:string,fallbackColor:string):MapResult<string>{return attempt(()=>{
  const pattern=readFramePattern(frame,item);
  return pattern?'url(#'+svgId(namespace,pattern.id)+')':fallback(fallbackColor);
});}

const paintedDefinitions=new WeakMap<SVGSVGElement,{readonly registry:PreparedMapPatterns;readonly namespace:string}>();
/** Replace only this view's owned defs; coastline and point nodes retain their identities. */
export function paintPatternDefinitions(svg:SVGSVGElement,frame:MapFrame,namespace:string):MapResult<true>{return attempt(()=>{
  const registry=getFrameMapPatterns(frame),previous=paintedDefinitions.get(svg);if(previous?.registry===registry&&previous.namespace===namespace)return true;
  const planned=getPatternDefinitions(registry,namespace);if(planned.status==='invalid')throw new PatternError(planned.diagnostic.code,planned.diagnostic.message,planned.diagnostic.path);
  const geometry=svg.querySelector('[data-map-geometry]');if(!geometry)return fail('PATTERN_GEOMETRY_UNAVAILABLE','Expected the owned SVG geometry group.','patterns.svg');
  const existing=[...geometry.children].find(child=>child.hasAttribute('data-neural-patterns'));
  if(!planned.value.length){existing?.remove();paintedDefinitions.set(svg,{registry,namespace});return true;}
  const document=svg.ownerDocument,ns='http://www.w3.org/2000/svg',defs=document.createElementNS(ns,'defs');defs.setAttribute('data-neural-patterns','');
  for(const definition of planned.value){
    const pattern=document.createElementNS(ns,'pattern');for(const [key,value] of Object.entries({id:definition.id,patternUnits:'userSpaceOnUse',width:definition.size,height:definition.size,patternTransform:'rotate('+definition.rotation+')',overflow:'hidden'}))pattern.setAttribute(key,String(value));
    for(const primitive of definition.primitives){const node=document.createElementNS(ns,primitive.kind);const attrs=primitive.kind==='rect'?{x:primitive.x,y:primitive.y,width:primitive.width,height:primitive.height,fill:primitive.fill}:primitive.kind==='circle'?{cx:primitive.x,cy:primitive.y,r:primitive.radius,fill:primitive.fill}:{x1:primitive.x1,y1:primitive.y1,x2:primitive.x2,y2:primitive.y2,stroke:primitive.stroke,'stroke-width':primitive.strokeWidth,'stroke-linecap':'butt'};for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));pattern.append(node);}defs.append(pattern);
  }
  if(existing)existing.replaceWith(defs);else geometry.insertBefore(defs,geometry.firstChild);paintedDefinitions.set(svg,{registry,namespace});return true;
});}
