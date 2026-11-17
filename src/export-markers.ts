export interface MapExportLayerSettings {
  readonly position?:'overlay'|'geometry'|'screen';
  /** Geometry fragments use this view's local pixel coordinates. Unknown or removed views are skipped. */
  readonly viewId?:string;
  /** Hide this original vector area layer only when a geometry replacement is actually exported. */
  readonly replaceAreaLayer?:string;
}
/** Encode UTF-16 code units, including lone surrogates, without placing source IDs in comments. */
export function mapViewExportMarker(viewId:string,position:'geometry'|'screen'='geometry'):string {
  if(typeof viewId!=='string'||!viewId||viewId.length>2048)throw new TypeError('Expected a bounded map view identity.');
  if(position!=='geometry'&&position!=='screen')throw new TypeError('Expected a geometry or screen export phase.');
  let encoded='';for(let index=0;index<viewId.length;index++)encoded+=viewId.charCodeAt(index).toString(16).padStart(4,'0');
  return '<!--neural-map-view-'+(position==='screen'?'screen-':'')+'export-'+encoded+'-->';
}
export function normalizeExportLayerSettings(settings:MapExportLayerSettings={}):Readonly<{position:'overlay'|'geometry'|'screen';viewId:string;replaceAreaLayer:string|undefined}>{
  if(!settings||typeof settings!=='object'||Array.isArray(settings)||(Object.getPrototypeOf(settings)!==Object.prototype&&Object.getPrototypeOf(settings)!==null))throw new TypeError('Expected export layer settings.');
  for(const key of Object.keys(settings))if(!('value' in Object.getOwnPropertyDescriptor(settings,key)!))throw new TypeError('Export layer accessors are not supported.');
  const position=settings.position??'overlay',viewId=settings.viewId??'main';if(position!=='overlay'&&position!=='geometry'&&position!=='screen')throw new TypeError('Expected an overlay, geometry or screen export position.');mapViewExportMarker(viewId);const replaceAreaLayer=settings.replaceAreaLayer;if(replaceAreaLayer!==undefined&&(position!=='geometry'||typeof replaceAreaLayer!=='string'||!replaceAreaLayer||replaceAreaLayer.length>2048))throw new TypeError('An area replacement requires a geometry position and bounded source layer identity.');return Object.freeze({position,viewId,replaceAreaLayer});
}
