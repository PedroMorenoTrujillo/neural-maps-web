import type {MapController} from './types.js';
const sources=new WeakMap<MapController,()=>string>();
/** Internal image/print source; public vector SVG export retains its explicit vector budget. */
export function registerBitmapExportSource(map:MapController,source:()=>string):()=>void{sources.set(map,source);return ()=>{if(sources.get(map)===source)sources.delete(map);};}
export function bitmapExportSvg(map:MapController):string{return sources.get(map)?.()??map.exportSvg();}
