import type {MapDrawTarget,MapFrame} from '@neural-maps/core';
import type {PointImageResources} from './point-image-types.js';
import type {MapItemPaintScene} from './item-appearance.js';
export interface MapPointOutput {readonly canvas:HTMLCanvasElement;readonly frame:MapFrame;readonly layerIds:readonly string[];readonly renderer:'canvas'|'webgl';readonly imageResources:PointImageResources|undefined;readonly imageRevision:number;readonly generation:number;readonly itemPaintScene?:MapItemPaintScene;readonly pixelRatio?:number;}


export interface MapViewTargets {
 readonly id:string;readonly frame:MapFrame;readonly host:HTMLElement|SVGSVGElement;
 readonly svg:readonly SVGSVGElement[];readonly geometry:readonly SVGElement[];
 readonly canvases:readonly HTMLCanvasElement[];readonly pointOutputs:readonly MapPointOutput[];readonly foreground:SVGSVGElement|undefined;
 readonly slots:ReadonlyMap<string,SVGElement>;
}
const registries=new WeakMap<HTMLElement,Map<string,MapViewTargets>>();
export const mapTargetKey=(target:MapDrawTarget)=>JSON.stringify([target.kind,'layerId'in target?target.layerId:null]);
/** Internal owned DOM targets. Optional owners use original view/layer identities, never the first SVG on a page. */
export function getMapViewTargets(root:HTMLElement,viewId='main'):MapViewTargets|undefined{return registries.get(root)?.get(viewId);}
export function getMapSlotTarget(root:HTMLElement,viewId:string,target:MapDrawTarget):SVGElement|undefined{return getMapViewTargets(root,viewId)?.slots.get(mapTargetKey(target));}
export function createViewTargetRegistry(root:HTMLElement){
 const views=new Map<string,MapViewTargets>();registries.set(root,views);
 return {
  set(id:string,frame:MapFrame,host:HTMLElement|SVGSVGElement,svgs:readonly SVGSVGElement[],canvases:readonly HTMLCanvasElement[]=[],foreground?:SVGSVGElement,pointOutputs:readonly MapPointOutput[]=[]){
   const slots=new Map<string,SVGElement>(),geometry:SVGElement[]=[];
   for(const svg of svgs){for(const group of svg.querySelectorAll<SVGElement>('[data-map-geometry]'))geometry.push(group);for(const node of svg.querySelectorAll<SVGElement>('[data-map-slot-kind]')){const kind=node.getAttribute('data-map-slot-kind')!,layerId=node.getAttribute('data-map-slot-layer'),target=(layerId===null?{kind}:{kind,layerId}) as MapDrawTarget;slots.set(mapTargetKey(target),node);}}
   views.set(id,Object.freeze({id,frame,host,svg:Object.freeze([...svgs]),geometry:Object.freeze(geometry),canvases:Object.freeze([...canvases]),pointOutputs:Object.freeze([...pointOutputs]),foreground,slots}));
  },
  retain(ids:ReadonlySet<string>){for(const id of views.keys())if(!ids.has(id))views.delete(id);},
  get:(id='main')=>views.get(id),
  clear(){views.clear();if(registries.get(root)===views)registries.delete(root);}
 };
}
/** Original native content only; an owner's replacement appended to its slot is never hidden with it. */
export function getMapSlotContentTarget(root:HTMLElement,viewId:string,target:MapDrawTarget):SVGElement|undefined{
 const slot=getMapSlotTarget(root,viewId,target);return slot?(target.kind==='area'?slot.querySelector<SVGElement>('[data-area-layer]')??undefined:slot.querySelector<SVGElement>('[data-map-slot-content]')??slot):undefined;
}
/** Owner fragments use local view pixels. Base-layout slots require the inverse committed camera. */
export function mapSlotPixelTransform(frame:MapFrame,target:MapDrawTarget):string|undefined{
 if(target.kind!=='source'&&target.kind!=='area'&&target.kind!=='tile')return;const t=frame.viewTransform;return `matrix(${1/t.scale} 0 0 ${1/t.scale} ${-t.offsetX/t.scale} ${-t.offsetY/t.scale})`;
}

export function mapViewGestureGeometry(view:MapViewTargets|undefined):readonly SVGElement[]{const overlay=view?.foreground?.querySelector<SVGElement>('[data-map-overlay-geometry]');return view?[...view.geometry,...(overlay?[overlay]:[])]:[];}
