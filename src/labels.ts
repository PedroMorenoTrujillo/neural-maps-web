import {layoutLabels,getVisiblePointAt} from '@neural-maps/core';
import type {LabelCandidate,LabelRichText,PlacedLabel,MapFrame,MapResult,XY} from '@neural-maps/core';
import type {MapItemContext,MapItemKind,MapLabel,MapLabelOptions,MapLabelRule,MapLabelScene,MapLabelOverride,MapOptions} from './types.js';
import {regionItem,pointItem,routeItem,tileItem,markerItem,routeAnchor} from './items.js';
import {getFrameMapAppearance} from './appearance.js';
import type {ResolvedMapAppearance} from './appearance.js';
import {isOwnedSnapshot} from './snapshot.js';
import {formatLabel,labelColors} from './label-presentation.js';
import {routeLabelGuide,routeLabelPath} from './route-label.js';
import type {RouteLabelGuide} from './route-label.js';
const kinds:readonly MapItemKind[]=['region','area','tile','point','bubble','cluster','route','marker'];
const invalid=(message:string,path='options.labels'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_LABEL_OPTIONS',message,path}});
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const cache=new WeakMap<MapFrame,{labels:MapOptions['labels'];show:boolean|undefined;viewId:string;appearance:ResolvedMapAppearance;view:ViewContext;result:MapResult<MapLabelScene>}[]>();
const prepared=new WeakSet<object>(),preparedInputs=new WeakMap<object,MapLabelOptions>();
const styleFields=['enabled','fontSize','lineHeight','color','haloColor','haloWidth','fontFamily','fontWeight','fontStyle','positions','offset','distance','priority','formatter','format','contrast','showWithoutGlyph','rotation','align','verticalAlign','connector','routePath'] as const;
const overrideFields=[...styleFields,'text'] as const;
const variantFields=[...overrideFields,'id'] as const;
const configFields=[...styleFields,'kinds','layers','maxCandidates','maxLabels','padding','allowOverlap','allowOutside','measureText','units','resolve','maxVisits','maxComparisons','maxTextCharacters','maxTextRuns'] as const;
const accepted=new WeakMap<MapFrame,Map<string,MapResult<MapLabelScene>>>();
interface ViewContext {readonly scale:number;readonly x:number;readonly y:number;readonly shape?:'rectangle'|'ellipse'|'polygon';readonly field?:readonly XY[];readonly occluders?:readonly LabelField[];}
interface LabelField {readonly x:number;readonly y:number;readonly width:number;readonly height:number;readonly shape?:'rectangle'|'ellipse'|'polygon';readonly field?:readonly XY[];}
const views=new WeakMap<MapFrame,Map<string,ViewContext>>();
const hex=(v:unknown)=>typeof v==='string'&&/^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i.test(v);
function record(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw Error('Expected plain label options.');return value as Record<string,unknown>;}
function fields(value:unknown,names:readonly string[]):Record<string,unknown>{const input=record(value),out:Record<string,unknown>=Object.create(null);for(const name of names){const d=Object.getOwnPropertyDescriptor(input,name);if(d){if(!('value'in d))throw Error('Label accessors are not supported.');out[name]=d.value;}}return out;}
function list(value:unknown,max:number):unknown[]{if(!Array.isArray(value)||value.length>max)throw Error('Label list exceeds its budget.');const output:unknown[]=[];for(let i=0;i<value.length;i++){const d=Object.getOwnPropertyDescriptor(value,String(i));if(!d||!('value'in d))throw Error('Expected dense label lists without accessors.');output.push(d.value);}return output;}
function copyRule(value:unknown,root=false):MapLabelOptions{
 const out=fields(value,root?configFields:styleFields);if(out.offset!==undefined)out.offset=Object.freeze(fields(out.offset,['x','y']));if(out.positions!==undefined)out.positions=Object.freeze(list(out.positions,5));if(out.connector!==undefined&&out.connector!==false){const connector=fields(out.connector,['gap','minLength','stroke','strokeWidth','dash']);if(connector.dash!==undefined)connector.dash=Object.freeze(list(connector.dash,16));out.connector=Object.freeze(connector);}
 if(out.routePath!==undefined&&typeof out.routePath!=='boolean')out.routePath=Object.freeze(fields(out.routePath,['startOffset','offset','keepUpright']));
 for(const key of['kinds','layers'])if(out[key]!==undefined){const input=record(out[key]),entries=Object.keys(input);if(entries.length>10000)throw Error('Label rules exceed their budget.');const own:Record<string,unknown>=Object.create(null);for(const id of entries){if(!id||id.length>2048)throw Error('Invalid label rule identity.');const d=Object.getOwnPropertyDescriptor(input,id)!;if(!('value'in d))throw Error('Label rule accessors are not supported.');own[id]=typeof d.value==='boolean'?d.value:copyRule(d.value);}out[key]=Object.freeze(own);}
 return Object.freeze(out) as MapLabelOptions;
}
function sameConfig(a:unknown,b:unknown):boolean{if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;const left=Object.keys(a),right=Object.keys(b);return left.length===right.length&&left.every(key=>Object.hasOwn(b,key)&&sameConfig((a as Record<string,unknown>)[key],(b as Record<string,unknown>)[key]));}
const defaultLabelOptions:MapLabelOptions=Object.freeze(Object.create(null));
const emptyLabelScene:MapResult<MapLabelScene>=Object.freeze({status:'ok',value:Object.freeze({
 labels:Object.freeze([]),candidateCount:0,rejectedCount:0,limitReached:false,candidateLimitReached:false
})});
function configOf(value:MapOptions['labels']):MapResult<MapLabelOptions>{
 if(value===undefined||value===defaultLabelOptions)return {status:'ok',value:defaultLabelOptions};
 if(value&&prepared.has(value))return{status:'ok',value};if(value&&isOwnedSnapshot(value)){const prior=preparedInputs.get(value);if(prior)return{status:'ok',value:prior};}
 try{const config=copyRule(value??{},true),checked=checkLabels(config);if(checked.status==='invalid')return checked;prepared.add(config);if(value&&isOwnedSnapshot(value))preparedInputs.set(value,config);return{status:'ok',value:config};}catch(error){return invalid(error instanceof Error?error.message:'Invalid label options.');}
}
export function prepareMapLabelOptions(value:MapOptions['labels']):MapResult<MapLabelOptions|undefined>{return value===undefined?{status:'ok',value:undefined}:configOf(value);}
export function validateLabels(options:MapOptions):MapResult<true>{if(options.showLabels!==undefined&&typeof options.showLabels!=='boolean')return invalid('Expected a boolean.','options.showLabels');const result=configOf(options.labels);return result.status==='invalid'?result:{status:'ok',value:true};}
function checkLabels(config:MapLabelOptions):MapResult<true>{
 for(const key of Object.keys(config.kinds??{}))if(!kinds.includes(key as MapItemKind))return invalid('Unknown label kind: '+key);
 for(const value of[config,...Object.values(config.kinds??{}),...Object.values(config.layers??{})]){
  if(typeof value==='boolean')continue;const r=value as MapLabelRule;
  if(r.enabled!==undefined&&typeof r.enabled!=='boolean'||r.fontSize!==undefined&&(!finite(r.fontSize)||r.fontSize<1||r.fontSize>256)||r.lineHeight!==undefined&&(!finite(r.lineHeight)||r.lineHeight<1||r.lineHeight>512)||r.haloWidth!==undefined&&(!finite(r.haloWidth)||r.haloWidth<0||r.haloWidth>32)||r.offset!==undefined&&(!finite(r.offset.x)||!finite(r.offset.y)||Math.abs(r.offset.x)>1e6||Math.abs(r.offset.y)>1e6)||r.distance!==undefined&&(!finite(r.distance)||r.distance<0||r.distance>10000)||r.priority!==undefined&&typeof r.priority!=='function'&&!finite(r.priority)||r.formatter!==undefined&&typeof r.formatter!=='function'||r.rotation!==undefined&&!finite(r.rotation)||r.align!==undefined&&!['left','center','right'].includes(r.align)||r.verticalAlign!==undefined&&!['top','middle','bottom'].includes(r.verticalAlign)||r.fontWeight!==undefined&&!['normal','bold'].includes(r.fontWeight)||r.fontStyle!==undefined&&!['normal','italic'].includes(r.fontStyle))return invalid('Invalid label style, formatter or positioning.');
  if(r.format!==undefined&&r.format!==false&&(typeof r.format!=='string'||r.format.length>4096))return invalid('Expected a label format up to 4096 characters or false.');
  if(r.contrast!==undefined&&r.contrast!=='auto')return invalid('Expected automatic label contrast.');
  if(r.showWithoutGlyph!==undefined&&typeof r.showWithoutGlyph!=='boolean')return invalid('Expected a boolean for text-only point labels.');
  for(const key of['color','haloColor']as const)if(r[key]!==undefined&&!hex(r[key]))return invalid('Label colors must be hexadecimal.');if(r.fontFamily!==undefined&&(typeof r.fontFamily!=='string'||r.fontFamily.length>256||/[\u0000-\u001f\u007f]/.test(r.fontFamily)))return invalid('Invalid label font family.');
  if(r.positions!==undefined&&(!r.positions.length||r.positions.some(p=>!['center','above','below','left','right'].includes(p))))return invalid('Invalid label positions.');
  if(r.connector){const c=r.connector;if(c.stroke!==undefined&&!hex(c.stroke)||c.strokeWidth!==undefined&&(!finite(c.strokeWidth)||c.strokeWidth<0||c.strokeWidth>32)||[c.gap,c.minLength].some(v=>v!==undefined&&(!finite(v)||v<0||v>10000))||c.dash?.some(v=>!finite(v)||v<0||v>100))return invalid('Invalid label connector.');}
  if(typeof r.routePath==='object'){
    const {startOffset,offset,keepUpright}=r.routePath;
    if(startOffset!==undefined&&(!finite(startOffset)||startOffset<0||startOffset>100)||offset!==undefined&&(!finite(offset)||Math.abs(offset)>256)||keepUpright!==undefined&&typeof keepUpright!=='boolean')return invalid('Invalid route label path positioning.');
  }
 }
 for(const[key,max]of[['maxCandidates',100000],['maxLabels',10000],['maxVisits',100000000],['maxComparisons',10000000],['maxTextCharacters',4000000],['maxTextRuns',200000]]as const){const value=config[key];if(value!==undefined&&(!Number.isInteger(value)||value<0||value>max))return invalid('Invalid label budget.');}
 if(config.padding!==undefined&&(!finite(config.padding)||config.padding<0||config.padding>100))return invalid('Invalid collision padding.');for(const flag of['allowOverlap','allowOutside']as const)if(config[flag]!==undefined&&typeof config[flag]!=='boolean')return invalid('Expected a boolean.');if(config.measureText!==undefined&&typeof config.measureText!=='function'||config.resolve!==undefined&&typeof config.resolve!=='function'||config.units!==undefined&&!['view','root'].includes(config.units))return invalid('Invalid label metric, entity resolver or units.');return{status:'ok',value:true};
}
function content(value:unknown):Readonly<{text:string;richText?:LabelRichText}>|undefined{
 if(value===null||value===false)return;if(typeof value==='string')return{text:value};const root=fields(value,['lines']),lines=list(root.lines,32).map(line=>{const own=fields(line,['runs']);return Object.freeze({runs:Object.freeze(list(own.runs,64).map(run=>Object.freeze(fields(run,['text','fontSize','color','fontFamily','fontWeight','fontStyle']))))});});const richText=Object.freeze({lines:Object.freeze(lines)}) as unknown as LabelRichText;return{text:richText.lines.map(line=>line.runs.map(run=>run.text).join('')).join('\n'),richText};
}
function pointInField(point:XY,field:LabelField):boolean{const x=point.x-field.x,y=point.y-field.y;if(x<0||y<0||x>field.width||y>field.height)return false;if(field.shape==='ellipse')return((x-field.width/2)/(field.width/2))**2+((y-field.height/2)/(field.height/2))**2<=1+1e-12;if(field.shape!=='polygon'||!field.field)return true;let inside=false;const ring=field.field;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i]!,b=ring[j]!,cross=(x-a.x)*(b.y-a.y)-(y-a.y)*(b.x-a.x);if(cross===0&&x>=Math.min(a.x,b.x)&&x<=Math.max(a.x,b.x)&&y>=Math.min(a.y,b.y)&&y<=Math.max(a.y,b.y))return true;if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside;}return inside;}
/** Atomically bind all owning views before a controller accepts the root frame. */
export function planMapLabels(root:MapFrame,options:MapOptions):MapResult<true>{
 const normalized=configOf(options.labels);if(normalized.status==='invalid')return normalized;const own={...options,labels:normalized.value,showLabels:options.showLabels??options.labels!==undefined},plans:{frame:MapFrame;id:string;view:ViewContext;result:MapResult<MapLabelScene>}[]=[];
 const fields:readonly LabelField[]=root.insets.map(inset=>({x:inset.bounds.left,y:inset.bounds.top,width:inset.bounds.right-inset.bounds.left,height:inset.bounds.bottom-inset.bounds.top,shape:inset.shape,field:inset.field?.map(p=>({x:p.x*(inset.bounds.right-inset.bounds.left)/inset.frame.width,y:p.y*(inset.bounds.bottom-inset.bounds.top)/inset.frame.height}))}));
 for(const entry of[{id:'main',frame:root,view:{scale:1,x:0,y:0,occluders:fields}as ViewContext},...root.insets.map((inset,index)=>({id:inset.id,frame:inset.frame,view:{scale:(inset.bounds.right-inset.bounds.left)/inset.frame.width,x:inset.bounds.left,y:inset.bounds.top,shape:inset.shape,field:inset.field,occluders:fields.slice(index+1)}as ViewContext}))]){const result=calculateLabels(entry.frame,own,entry.id,entry.view);if(result.status==='invalid')return result;plans.push({...entry,result});}
 for(const plan of plans){let labels=accepted.get(plan.frame);if(!labels){labels=new Map();accepted.set(plan.frame,labels);}labels.set(plan.id,plan.result);let context=views.get(plan.frame);if(!context){context=new Map();views.set(plan.frame,context);}context.set(plan.id,plan.view);}return{status:'ok',value:true};
}
export function getMapLabels(frame:MapFrame,options?:MapOptions,viewId='main'):MapResult<MapLabelScene>{
 const bound=accepted.get(frame)?.get(viewId);if(options===undefined&&bound)return bound;return calculateLabels(frame,options??{},viewId,views.get(frame)?.get(viewId)??{scale:1,x:0,y:0});
}
function scalePlaced(label:PlacedLabel,scale:number):PlacedLabel{
 const point=(p:XY)=>Object.freeze({x:p.x*scale,y:p.y*scale});return Object.freeze({...label,x:label.x*scale,y:label.y*scale,fontSize:label.fontSize*scale,lineHeight:label.lineHeight*scale,bounds:Object.freeze({left:label.bounds.left*scale,right:label.bounds.right*scale,top:label.bounds.top*scale,bottom:label.bounds.bottom*scale}),...(label.corners?{corners:Object.freeze(label.corners.map(point))}:{}),...(label.sourceAnchor?{sourceAnchor:point(label.sourceAnchor)}:{}),...(label.connectorLine?{connectorLine:Object.freeze(label.connectorLine.map(point))}:{}),...(label.renderedLines?{renderedLines:Object.freeze(label.renderedLines.map(line=>Object.freeze({width:line.width*scale,height:line.height*scale,runs:Object.freeze(line.runs.map(run=>Object.freeze({...run,...point(run),fontSize:run.fontSize*scale,width:run.width*scale})))})))}:{})});
}
/** Plans one view at a time, with a bounded number of point objects and labels. */
function calculateLabels(frame:MapFrame,options:MapOptions,viewId:string,view:ViewContext):MapResult<MapLabelScene>{
  let appearance:ResolvedMapAppearance;try{appearance=getFrameMapAppearance(frame,options);}catch(error){return invalid(error instanceof Error?error.message:'Invalid map appearance.','options.appearance');}
  const normalized=configOf(options.labels);if(normalized.status==='invalid')return normalized;const config=normalized.value,show=config.enabled??(options.showLabels??options.labels!==undefined),entries=cache.get(frame)??[],prior=entries.find(entry=>sameConfig(entry.labels,config)&&sameConfig(entry.view,view)&&entry.show===show&&entry.viewId===viewId&&entry.appearance===appearance);if(prior)return prior.result;
  if(!show&&config===defaultLabelOptions)return emptyLabelScene;
  const enabled=show,rules=new Map<string,MapLabelRule|undefined>(),candidates:LabelCandidate[]=[],contexts:MapItemContext[]=[],styles:MapLabelRule[]=[],limit=config.maxCandidates??10000;let scanned=0,capped=false,variantIds:Map<number,string>|undefined,routeGuides:Map<number,{guide:RouteLabelGuide;offset:number}>|undefined;
  const labelField={x:0,y:0,width:frame.width,height:frame.height,shape:view.shape,field:view.field};
  function visible(anchor:XY):boolean {
    return pointInField(anchor,labelField)&&!view.occluders?.some(field=>pointInField({x:anchor.x*view.scale+view.x,y:anchor.y*view.scale+view.y},field));
  }
  function rule(kind:MapItemKind,layerId?:string):MapLabelRule|undefined {
    const key=JSON.stringify([kind,layerId]);if(rules.has(key))return rules.get(key);const own=config.kinds?.[kind],layer=layerId===undefined?undefined:config.layers?.[layerId],r={...config,...(typeof own==='object'?own:{}),...(typeof layer==='object'?layer:{})},on=typeof layer==='boolean'?layer:typeof layer==='object'&&layer.enabled!==undefined?layer.enabled:typeof own==='boolean'?own:typeof own==='object'?own.enabled??true:kind==='region'||kind==='tile';const result=on?r:undefined;rules.set(key,result);return result;
  }
  function appendLabel(context:MapItemContext,anchor:XY,style:MapLabelRule,priority:number,distance:number,override?:Record<string,unknown>,variantId?:string){
    if(override){
      if(override.formatter!==undefined||typeof override.priority==='function')throw Error('Entity label rules cannot introduce nested callbacks.');
      const own=copyRule(override),checked=checkLabels(own);
      if(checked.status==='invalid')throw Error(checked.diagnostic.message);
      style={...style,...own};if(style.enabled===false)return;
    }
    if(candidates.length>=limit){capped=true;return;}
    const settings=typeof style.routePath==='object'?style.routePath:undefined;
    const guide=style.routePath&&context.kind==='route'?routeLabelGuide(context.route,frame.width,frame.height,settings?.startOffset??50,settings?.keepUpright!==false):undefined;
    if(context.kind==='route'&&!visible(guide?.anchor??anchor))return;
    const labelContent=override&&Object.hasOwn(override,'text')?override.text:typeof style.format==='string'?formatLabel(style.format,context):style.formatter?style.formatter(context):context.name;
    const formatted=content(labelContent);if(!formatted)return;const text=formatted.text;
    const rank=typeof style.priority==='function'?style.priority(context):style.priority??priority;if(!finite(rank))throw Error('Label priority must be finite.');
    const along=guide&&!/[\r\n]/.test(text)?guide:undefined;
    if(context.kind==='route'&&!along&&!visible(anchor))return;
    const offset=(settings?.offset??-4)/(config.units==='root'?view.scale:1);
    const angle=(along?.angle??0)*Math.PI/180;
    const at=along?{x:along.anchor.x-Math.sin(angle)*offset,y:along.anchor.y+Math.cos(angle)*offset}:anchor;
    const identity:ReadonlyArray<string|undefined>=variantId===undefined?[context.kind,context.layerId,context.id]:[context.kind,context.layerId,context.id,variantId];
    if(variantId!==undefined)(variantIds??=new Map()).set(candidates.length,variantId);
    if(along)(routeGuides??=new Map()).set(candidates.length,{guide:along,offset});
    candidates.push({id:JSON.stringify(identity),text,richText:formatted.richText,rotation:along?.angle??style.rotation,align:along?'center':style.align,verticalAlign:along?'middle':style.verticalAlign,fontFamily:style.fontFamily??appearance.fontFamily,fontWeight:style.fontWeight,fontStyle:style.fontStyle,connector:along?undefined:style.connector||undefined,anchor:at,fontSize:style.fontSize??10,lineHeight:style.lineHeight,offset:along?undefined:style.offset,positions:along?['center']:style.positions??(context.kind==='marker'||context.kind==='point'||context.kind==='bubble'||context.kind==='cluster'?['above','below','right','left']:['center']),distance:style.distance??distance,priority:rank});contexts.push(context);styles.push(style);
  }
  function add(context:MapItemContext,anchor:XY|undefined,priority=0,distance=4){
    const style=rule(context.kind,context.layerId);if(!style||!anchor)return;
    if(!(context.kind==='route'&&(style.routePath||config.resolve))&&!visible(anchor))return;
    if(scanned>=limit||candidates.length>=limit){capped=true;return;}scanned++;
    const resolved=config.resolve?.(Object.freeze({...context,anchor:Object.freeze({...anchor}),rootAnchor:Object.freeze({x:anchor.x*view.scale+view.x,y:anchor.y*view.scale+view.y}),sourceViewId:viewId}));
    if(resolved===false)return;
    if(!Array.isArray(resolved)){
      appendLabel(context,anchor,style,priority,distance,resolved===undefined?undefined:fields(resolved,overrideFields));
      return;
    }
    const ids=new Set<string>();
    for(const entry of list(resolved,16)){
      const variant=fields(entry,variantFields),id=variant.id;
      if(typeof id!=='string'||!id.trim()||id.length>128||/[\u0000-\u001f\u007f]/.test(id)||ids.has(id))throw Error('Label variant IDs must be unique, nonempty text up to 128 characters.');
      ids.add(id);
      appendLabel(context,anchor,style,priority,distance,variant,id);
    }
  }
  if(enabled)try{
    const t=frame.viewTransform,pixel=(p:XY)=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY});
    if(rule('region'))for(const f of frame.baseFeatures){if(capped)break;add(regionItem(f,viewId),f.anchor?pixel(f.anchor):undefined,f.bounds?Math.sqrt(Math.max(0,(f.bounds.right-f.bounds.left)*(f.bounds.bottom-f.bounds.top)))*t.scale:0);}
    for(const layer of frame.areaLayers){if(!rule('area',layer.id))continue;for(const f of layer.features){if(capped)break;add(regionItem(f,viewId,layer.id),f.anchor?pixel(f.anchor):undefined,200);}}
    for(const layer of frame.tileLayers){if(!rule('tile',layer.id))continue;for(const tile of layer.points){if(capped)break;add(tileItem(tile,viewId),pixel(tile),300);}}
    for(const layer of frame.pointLayers){
      const pointRule=rule(layer.type,layer.id);
      if(!pointRule&&!rule('cluster',layer.id))continue;
      for(let i=0;i<layer.drawCount;i++){
        if(scanned>=limit){capped=true;break;}
        const p=getVisiblePointAt(layer,i)!;
        const textOnly=layer.type==='point'&&p.count===1&&pointRule?.showWithoutGlyph===true;
        if(p.radius>0||textOnly)add(pointItem(p,layer.type,viewId,options),p,1000+p.radius+(p.count>1?1000:0),p.radius+4);
      }
    }
    for(const layer of frame.routeLayers){if(!rule('route',layer.id))continue;for(const route of layer.routes){if(capped)break;if(route.width>0)add(routeItem(route,viewId,options),routeAnchor(route),100);}}
    if(rule('marker'))for(const marker of frame.markers){if(capped)break;add(markerItem(marker,viewId),marker,1500,10);}
  }catch(error){return invalid(error instanceof Error?error.message:'Label formatter failed.');}
  const metricScale=config.units==='root'?view.scale:1,layoutCandidates=metricScale===1?candidates:candidates.map((candidate,index)=>({...candidate,anchor:{x:candidate.anchor.x*metricScale,y:candidate.anchor.y*metricScale},distance:styles[index]!.distance??(contexts[index]!.kind==='point'||contexts[index]!.kind==='bubble'||contexts[index]!.kind==='cluster'?(contexts[index]! as Extract<MapItemContext,{kind:'point'|'bubble'|'cluster'}>).point.radius*metricScale+4:candidate.distance)}));
  const result=layoutLabels(layoutCandidates,{width:frame.width*metricScale,height:frame.height*metricScale,...(view.shape==='ellipse'?{clip:{type:'ellipse' as const,bounds:{left:0,top:0,right:frame.width*metricScale,bottom:frame.height*metricScale}}}:view.shape==='polygon'&&view.field?{clip:{type:'polygon' as const,points:view.field.map(p=>({x:p.x*metricScale,y:p.y*metricScale}))}}:{}),maxLabels:config.maxLabels,padding:config.padding,allowOverlap:config.allowOverlap,allowOutside:config.allowOutside,maxVisits:config.maxVisits,maxComparisons:config.maxComparisons,maxTextCharacters:config.maxTextCharacters,maxTextRuns:config.maxTextRuns,measureText:config.measureText});if(result.status==='invalid')return result;
  const labels:readonly MapLabel[]=Object.freeze(result.value.labels.map(placed=>{
    const label=metricScale===1?placed:scalePlaced(placed,1/metricScale),style=styles[label.index]!,labelId=variantIds?.get(label.index);
    const route=routeGuides?.get(label.index),width=label.renderedLines?.[0]?.width;
    const routePath=route&&width!==undefined&&width<=route.guide.availableWidth
      ?Object.freeze({path:routeLabelPath(route.guide.points),startOffset:route.guide.startOffset,offset:route.offset})
      :undefined;
    return Object.freeze({...label,context:contexts[label.index]!,...(labelId===undefined?{}:{labelId}),...(routePath?{routePath}:{}),...labelColors(contexts[label.index]!,style,appearance),haloWidth:(style.haloWidth??2.8)/metricScale,fontFamily:style.fontFamily??appearance.fontFamily,...(style.fontWeight?{fontWeight:style.fontWeight}:{}),...(style.fontStyle?{fontStyle:style.fontStyle}:{}),...(style.connector?{connectorStyle:Object.freeze({stroke:style.connector.stroke??style.color??appearance.textColor,strokeWidth:(style.connector.strokeWidth??1)/metricScale,dash:Object.freeze((style.connector.dash??[]).map(value=>value/metricScale))})}:{}),...(config.units==='root'||config.resolve||label.rotation!==undefined?{rootAnchor:Object.freeze({x:candidates[label.index]!.anchor.x*view.scale+view.x,y:candidates[label.index]!.anchor.y*view.scale+view.y}),sourceViewId:viewId}:{})});
  }));
  const planned:MapResult<MapLabelScene>={status:'ok',value:Object.freeze({...result.value,labels,candidateLimitReached:capped})};entries.push({labels:config,view,show,viewId,appearance,result:planned});if(entries.length>4)entries.shift();cache.set(frame,entries);return planned;
}
