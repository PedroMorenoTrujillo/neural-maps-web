import type {MapFrame} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {getMapAnnotations} from './annotations.js';
import {serializeAnnotations} from './annotation-svg.js';
const states=new WeakMap<SVGSVGElement,{frame:MapFrame;root:MapFrame;options:MapOptions;border:string}>();
/** One vector surface above point Canvas, matching the export's point→annotation order. */
export function paintAnnotationOverlay(svg:SVGSVGElement,frame:MapFrame,root:MapFrame,options:MapOptions,viewId='main',border=''){
  const before=states.get(svg);if(before?.frame===frame&&before.root===root&&before.options===options&&before.border===border)return;
  const holder=svg.ownerDocument.createElement('div');holder.innerHTML='<svg xmlns="http://www.w3.org/2000/svg"><g data-map-overlay-geometry=""><g data-map-annotations="">'+serializeAnnotations(root,options,viewId)+'</g></g><g data-map-screen-annotations="">'+serializeAnnotations(root,options,viewId,'screen')+'</g>'+border+'</svg>';svg.replaceChildren(...holder.firstElementChild!.childNodes);svg.setAttribute('viewBox',`0 0 ${frame.width} ${frame.height}`);svg.setAttribute('role','group');
  const scene=getMapAnnotations(root,options),visible=scene.status==='ok'&&scene.value.items.some(item=>item.viewId===viewId);if(visible)svg.removeAttribute('aria-hidden');else svg.setAttribute('aria-hidden','true');states.set(svg,{frame,root,options,border});
}
