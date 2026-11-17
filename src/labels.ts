import {layoutLabels,getVisiblePointAt} from '@neural-maps/core';
import type {LabelCandidate,MapFrame,MapResult,XY} from '@neural-maps/core';
import type {MapItemContext,MapItemKind,MapLabel,MapLabelOptions,MapLabelRule,MapLabelScene,MapOptions} from './types.js';
import {regionItem,pointItem,routeItem,tileItem,markerItem,routeAnchor} from './items.js';
import {getFrameMapAppearance} from './appearance.js';
import type {ResolvedMapAppearance} from './appearance.js';
const kinds:readonly MapItemKind[]=['region','area','tile','point','bubble','cluster','route','marker'];
const invalid=(message:string,path='options.labels'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_LABEL_OPTIONS',message,path}});
const finite=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v);
const cache=new WeakMap<MapFrame,{labels:MapOptions['labels'];show:boolean|undefined;viewId:string;appearance:ResolvedMapAppearance;result:MapResult<MapLabelScene>}[]>();
export function validateLabels(options:MapOptions):MapResult<true>{
  const config=options.labels;if(options.showLabels!==undefined&&typeof options.showLabels!=='boolean')return invalid('Expected a boolean.','options.showLabels');if(config===undefined)return {status:'ok',value:true};if(!config||typeof config!=='object')return invalid('Expected label options.');
  for(const [key,value] of Object.entries(config.kinds??{}))if(!kinds.includes(key as MapItemKind))return invalid('Unknown label kind: '+key);
  for(const value of [config,...Object.values(config.kinds??{}),...Object.values(config.layers??{})]){
    if(typeof value==='boolean')continue;if(!value||typeof value!=='object')return invalid('Expected a label rule or a boolean.');const r=value as MapLabelRule;
    if(r.enabled!==undefined&&typeof r.enabled!=='boolean'||r.fontSize!==undefined&&(!finite(r.fontSize)||r.fontSize<1||r.fontSize>256)||r.lineHeight!==undefined&&(!finite(r.lineHeight)||r.lineHeight<1||r.lineHeight>512)||r.haloWidth!==undefined&&(!finite(r.haloWidth)||r.haloWidth<0||r.haloWidth>32)||r.offset!==undefined&&(!r.offset||!finite(r.offset.x)||!finite(r.offset.y))||r.distance!==undefined&&(!finite(r.distance)||r.distance<0||r.distance>10000)||r.priority!==undefined&&typeof r.priority!=='function'&&!finite(r.priority)||r.formatter!==undefined&&typeof r.formatter!=='function')return invalid('Invalid label style, formatter or positioning.');
    for(const key of ['color','haloColor','fontFamily'] as const)if(r[key]!==undefined&&(typeof r[key]!=='string'||r[key]!.length>256))return invalid('Invalid label text style.');
    if(r.positions!==undefined&&(!Array.isArray(r.positions)||!r.positions.length||r.positions.length>5||r.positions.some((p:string)=>!['center','above','below','left','right'].includes(p))))return invalid('Invalid label positions.');
  }
  for(const [key,max] of [['maxCandidates',100000],['maxLabels',10000]] as const){const v=config[key];if(v!==undefined&&(!Number.isInteger(v)||v<0||v>max))return invalid('Invalid label budget.');}
  if(config.padding!==undefined&&(!finite(config.padding)||config.padding<0||config.padding>100))return invalid('Invalid collision padding.');
  for(const flag of ['allowOverlap','allowOutside'] as const)if(config[flag]!==undefined&&typeof config[flag]!=='boolean')return invalid('Expected a boolean.');
  if(config.measureText!==undefined&&typeof config.measureText!=='function')return invalid('Expected a measurement function.');return {status:'ok',value:true};
}
/** Plans one view at a time, with a bounded number of point objects and labels. */
export function getMapLabels(frame:MapFrame,options:MapOptions={},viewId='main'):MapResult<MapLabelScene>{
  let appearance:ResolvedMapAppearance;try{appearance=getFrameMapAppearance(frame,options);}catch(error){return invalid(error instanceof Error?error.message:'Invalid map appearance.','options.appearance');}
  const entries=cache.get(frame)??[],prior=entries.find(entry=>entry.labels===options.labels&&entry.show===options.showLabels&&entry.viewId===viewId&&entry.appearance===appearance);if(prior)return prior.result;
  const checked=validateLabels(options);if(checked.status==='invalid')return checked;
  const config=options.labels??{},enabled=config.enabled??(options.showLabels??options.labels!==undefined),rules=new Map<string,MapLabelRule|undefined>(),candidates:LabelCandidate[]=[],contexts:MapItemContext[]=[],styles:MapLabelRule[]=[],limit=config.maxCandidates??10000;let scanned=0,capped=false;
  function rule(kind:MapItemKind,layerId?:string):MapLabelRule|undefined {
    const key=JSON.stringify([kind,layerId]);if(rules.has(key))return rules.get(key);const own=config.kinds?.[kind],layer=layerId===undefined?undefined:config.layers?.[layerId],r={...config,...(typeof own==='object'?own:{}),...(typeof layer==='object'?layer:{})},on=typeof layer==='boolean'?layer:typeof layer==='object'&&layer.enabled!==undefined?layer.enabled:typeof own==='boolean'?own:typeof own==='object'?own.enabled??true:kind==='region'||kind==='tile';const result=on?r:undefined;rules.set(key,result);return result;
  }
  function add(context:MapItemContext,anchor:XY|undefined,priority=0,distance=4){
    const style=rule(context.kind,context.layerId);if(!style||!anchor||anchor.x<0||anchor.y<0||anchor.x>frame.width||anchor.y>frame.height)return;
    if(scanned>=limit){capped=true;return;}scanned++;
    const text=style.formatter?style.formatter(context):context.name;if(text===null||text===false)return;if(typeof text!=='string')throw Error('Label formatter must return text, null or false.');
    const rank=typeof style.priority==='function'?style.priority(context):style.priority??priority;if(!finite(rank))throw Error('Label priority must be finite.');
    candidates.push({id:JSON.stringify([context.kind,context.layerId,context.id]),text,anchor,fontSize:style.fontSize??10,lineHeight:style.lineHeight,offset:style.offset,positions:style.positions??(context.kind==='marker'||context.kind==='point'||context.kind==='bubble'||context.kind==='cluster'?['above','below','right','left']:['center']),distance:style.distance??distance,priority:rank});contexts.push(context);styles.push(style);
  }
  if(enabled)try{
    const t=frame.viewTransform,pixel=(p:XY)=>({x:p.x*t.scale+t.offsetX,y:p.y*t.scale+t.offsetY});
    if(rule('region'))for(const f of frame.baseFeatures){if(capped)break;add(regionItem(f,viewId),f.anchor?pixel(f.anchor):undefined,f.bounds?Math.sqrt(Math.max(0,(f.bounds.right-f.bounds.left)*(f.bounds.bottom-f.bounds.top)))*t.scale:0);}
    for(const layer of frame.areaLayers){if(!rule('area',layer.id))continue;for(const f of layer.features){if(capped)break;add(regionItem(f,viewId,layer.id),f.anchor?pixel(f.anchor):undefined,200);}}
    for(const layer of frame.tileLayers){if(!rule('tile',layer.id))continue;for(const tile of layer.points){if(capped)break;add(tileItem(tile,viewId),pixel(tile),300);}}
    for(const layer of frame.pointLayers){if(!rule('point',layer.id)&&!rule('bubble',layer.id)&&!rule('cluster',layer.id))continue;for(let i=0;i<layer.drawCount;i++){if(scanned>=limit){capped=true;break;}const p=getVisiblePointAt(layer,i)!;if(p.radius>0)add(pointItem(p,layer.type,viewId),p,1000+p.radius+(p.count>1?1000:0),p.radius+4);}}
    for(const layer of frame.routeLayers){if(!rule('route',layer.id))continue;for(const route of layer.routes){if(capped)break;if(route.width>0)add(routeItem(route,viewId),routeAnchor(route),100);}}
    if(rule('marker'))for(const marker of frame.markers){if(capped)break;add(markerItem(marker,viewId),marker,1500,10);}
  }catch(error){return invalid(error instanceof Error?error.message:'Label formatter failed.');}
  const result=layoutLabels(candidates,{width:frame.width,height:frame.height,maxLabels:config.maxLabels,padding:config.padding,allowOverlap:config.allowOverlap,allowOutside:config.allowOutside,measureText:config.measureText});if(result.status==='invalid')return result;
  const labels:readonly MapLabel[]=Object.freeze(result.value.labels.map(label=>{const style=styles[label.index]!;return Object.freeze({...label,context:contexts[label.index]!,color:style.color??appearance.textColor,haloColor:style.haloColor??appearance.surface,haloWidth:style.haloWidth??2.8,fontFamily:style.fontFamily??appearance.fontFamily});}));
  const planned:MapResult<MapLabelScene>={status:'ok',value:Object.freeze({...result.value,labels,candidateLimitReached:capped})};entries.push({labels:options.labels,show:options.showLabels,viewId,appearance,result:planned});if(entries.length>4)entries.shift();cache.set(frame,entries);return planned;
}
