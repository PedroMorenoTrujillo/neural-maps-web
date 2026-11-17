import type {MapDrawTarget} from '@neural-maps/core';

export interface MapExportLayerSettings {
  readonly position?:'overlay'|'geometry'|'screen'|'foreground';
  /** Geometry fragments use this view's local pixel coordinates. Unknown or removed views are skipped. */
  readonly viewId?:string;
  /** Anchor a geometry fragment to this exact original drawing slot. */
  readonly target?:MapDrawTarget;
  readonly placement?:'before'|'after';
  /** Hide this original vector area layer only when a geometry replacement is actually exported. */
  readonly replaceAreaLayer?:string;
}
function identity(value:unknown):asserts value is string {if(typeof value!=='string'||!value||value.length>2048)throw new TypeError('Expected a bounded map identity.');}
function plain(value:unknown):asserts value is Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||(Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null))throw new TypeError('Expected plain export metadata.');const keys=Reflect.ownKeys(value);if(keys.length>8)throw new TypeError('Export metadata exceeds its field budget.');for(const key of keys)if(typeof key!=='string'||!('value' in Object.getOwnPropertyDescriptor(value,key)!))throw new TypeError('Export metadata accessors and symbol keys are not supported.');}
/** Encode UTF-16 code units, including lone surrogates, without placing source IDs in comments. */
function encoded(value:string):string {let result='';for(let index=0;index<value.length;index++)result+=value.charCodeAt(index).toString(16).padStart(4,'0');return result;}
function targetCopy(value:unknown):MapDrawTarget {
  plain(value);const kind=value.kind,layered=kind==='raster'||kind==='area'||kind==='tile'||kind==='route'||kind==='point';
  if(!layered&&kind!=='source'&&kind!=='labels'&&kind!=='markers')throw new TypeError('Expected a supported map drawing target.');
  if(Object.getOwnPropertyNames(value).some(key=>key!=='kind'&&!(layered&&key==='layerId'))||!Object.hasOwn(value,'kind'))throw new TypeError('Unexpected map drawing target metadata.');
  if(layered){identity(value.layerId);return Object.freeze({kind,layerId:value.layerId});}return Object.freeze({kind});
}
export function mapViewExportMarker(viewId:string,position:'geometry'|'screen'|'foreground'='geometry'):string {
  identity(viewId);if(position!=='geometry'&&position!=='screen'&&position!=='foreground')throw new TypeError('Expected a geometry or screen export phase.');
  return '<!--neural-map-view-'+(position==='geometry'?'':position+'-')+'export-'+encoded(viewId)+'-->';
}
export function mapSlotExportMarker(viewId:string,target:MapDrawTarget,placement:'before'|'after'='after'):string {
  identity(viewId);const owned=targetCopy(target);if(placement!=='before'&&placement!=='after')throw new TypeError('Expected a before or after slot placement.');
  return '<!--neural-map-slot-export-'+encoded(viewId)+'-'+encoded(JSON.stringify([owned.kind,'layerId'in owned?owned.layerId:null]))+'-'+placement+'-->';
}
export function normalizeExportLayerSettings(settings:MapExportLayerSettings={}):Readonly<{position:'overlay'|'geometry'|'screen'|'foreground';viewId:string;target:MapDrawTarget|undefined;placement:'before'|'after';replaceAreaLayer:string|undefined}>{
  plain(settings);if(Object.getOwnPropertyNames(settings).some(key=>!['position','viewId','target','placement','replaceAreaLayer'].includes(key)))throw new TypeError('Unexpected export layer settings.');
  const position=settings.position??'overlay',viewId=settings.viewId??'main';if(position!=='overlay'&&position!=='geometry'&&position!=='screen'&&position!=='foreground')throw new TypeError('Expected an overlay, geometry or screen export position.');identity(viewId);
  const replaceAreaLayer=settings.replaceAreaLayer;if(replaceAreaLayer!==undefined){identity(replaceAreaLayer);if(position!=='geometry')throw new TypeError('An area replacement requires a geometry position.');}
  const target=settings.target===undefined?(replaceAreaLayer===undefined?undefined:Object.freeze({kind:'area' as const,layerId:replaceAreaLayer})):targetCopy(settings.target),placement=settings.placement??'after';
  if(placement!=='before'&&placement!=='after')throw new TypeError('Expected a before or after slot placement.');
  if(target!==undefined&&position!=='geometry'||settings.placement!==undefined&&target===undefined)throw new TypeError('A slot placement requires a target and geometry position.');
  if(replaceAreaLayer!==undefined&&(target?.kind!=='area'||target.layerId!==replaceAreaLayer))throw new TypeError('An area replacement must target that same original area layer.');
  return Object.freeze({position,viewId,target,placement,replaceAreaLayer});
}
