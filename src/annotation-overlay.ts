import {replaceMapContent} from './render-fragment.js';
import type {MapFrame} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {getMapAnnotations} from './annotations.js';
import {serializeAnnotations} from './annotation-svg.js';
const states=new WeakMap<SVGSVGElement,{frame:MapFrame;root:MapFrame;options:MapOptions;border:string}>();
/** One vector surface above point Canvas, matching the export's point→annotation order. */
export function paintAnnotationOverlay(svg:SVGSVGElement,frame:MapFrame,root:MapFrame,options:MapOptions,viewId='main',border=''){
  const before=states.get(svg);if(before?.frame===frame&&before.root===root&&before.options===options&&before.border===border)return;
  const geometryMarkup=serializeAnnotations(root,options,viewId),screenMarkup=serializeAnnotations(root,options,viewId,'screen');
  let geometry=svg.querySelector<SVGGElement>('[data-map-overlay-geometry]'),screen=svg.querySelector<SVGGElement>('[data-map-screen-annotations]');if(!geometry){geometry=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');geometry.setAttribute('data-map-overlay-geometry','');const content=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');content.setAttribute('data-map-annotations','');geometry.append(content);svg.append(geometry);}if(!screen){screen=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');screen.setAttribute('data-map-screen-annotations','');const content=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');content.setAttribute('data-map-screen-content','');screen.append(content);svg.append(screen);}replaceMapContent(geometry.querySelector('[data-map-annotations]')!,geometryMarkup);replaceMapContent(screen.querySelector('[data-map-screen-content]')!,screenMarkup);let boundary=svg.querySelector<SVGGElement>('[data-map-foreground-border]');if(!boundary){boundary=svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');boundary.setAttribute('data-map-foreground-border','');svg.append(boundary);}replaceMapContent(boundary,border);svg.setAttribute('viewBox',`0 0 ${frame.width} ${frame.height}`);svg.setAttribute('role','group');
  const scene=getMapAnnotations(root,options),visible=scene.status==='ok'&&scene.value.items.some(item=>item.viewId===viewId);if(visible)svg.removeAttribute('aria-hidden');else svg.setAttribute('aria-hidden','true');states.set(svg,{frame,root,options,border});
}
