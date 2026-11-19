import {getMapPoint} from '@neural-maps/core';
import type {MapFrame} from '@neural-maps/core';
import {getFrameMapAppearance} from './appearance.js';
import {pointOutline} from './point-outline.js';
import type {MapItemContext} from './types.js';
import {getMapViewTargets} from './view-registry.js';

export function createPointHover(root:HTMLElement){
  const ns='http://www.w3.org/2000/svg';
  let group:SVGGElement|undefined;
  let activeFrame:MapFrame|undefined;
  let active:MapItemContext|undefined;

  function clear(){
    group?.remove();
    activeFrame=undefined;
    active=undefined;
  }
  function update(frame:MapFrame,item:MapItemContext|undefined){
    const style=getFrameMapAppearance(frame).pointHover;
    if(!style||!item||(item.kind!=='point'&&item.kind!=='bubble'&&item.kind!=='cluster')||!item.layerId){clear();return;}
    const view=getMapViewTargets(root,item.viewId);
    const geometry=view?.foreground?.querySelector('[data-map-overlay-geometry]');
    if(!view||!geometry){clear();return;}
    if(activeFrame===frame&&active?.id===item.id&&active.layerId===item.layerId&&active.viewId===item.viewId&&active.kind===item.kind&&group?.parentNode===geometry)return;
    // The interaction context uses root pixels. The overlay uses pixels local to its view.
    const point=getMapPoint(view.frame,item.layerId,item.id,'main');
    if(!point||point.radius<=0||(point.count>1)!==(item.kind==='cluster')){clear();return;}
    const outline=pointOutline(point,style.padding);
    group??=root.ownerDocument.createElementNS(ns,'g');
    let shape=group.firstElementChild;
    if(shape?.localName!==outline.tag){
      shape=root.ownerDocument.createElementNS(ns,outline.tag);
      group.replaceChildren(shape);
    }
    for(const [key,value] of Object.entries(outline.attributes))shape.setAttribute(key,value);
    shape.setAttribute('fill','none');
    shape.setAttribute('stroke',style.stroke);
    shape.setAttribute('stroke-width',String(style.strokeWidth));
    shape.setAttribute('stroke-linejoin','round');
    shape.setAttribute('vector-effect','non-scaling-stroke');
    group.setAttribute('aria-hidden','true');
    group.setAttribute('pointer-events','none');
    group.setAttribute('data-point-hover',item.id);
    group.setAttribute('data-point-hover-layer',item.layerId);
    group.setAttribute('data-point-hover-view',item.viewId);
    // Keep annotations and selection above transient hover.
    if(group.parentNode!==geometry)geometry.prepend(group);
    activeFrame=frame;
    active=item;
  }
  return {clear,update,repaint(frame:MapFrame){if(activeFrame!==frame)clear();else update(frame,active);}};
}
