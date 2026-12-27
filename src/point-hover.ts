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
  let keyboard=false;

  function clear(){
    group?.remove();
    activeFrame=undefined;
    active=undefined;
  }
  function update(frame:MapFrame,item:MapItemContext|undefined,focus=false){
    if(!item?.layerId){clear();return;}
    const tile=item.kind==='tile',appearance=getFrameMapAppearance(frame);
    // Bracket navigation also works on Canvas/WebGL, where there is no SVG target to focus.
    const style=focus?{stroke:appearance.accentColor,strokeWidth:3}:tile?appearance.tileHover:appearance.pointHover;
    if(!style||(!tile&&item.kind!=='point'&&item.kind!=='bubble'&&item.kind!=='cluster')){clear();return;}
    const view=getMapViewTargets(root,item.viewId);
    const geometry=view?.foreground?.querySelector('[data-map-overlay-geometry]');
    if(!view||!geometry){clear();return;}
    if(keyboard===focus&&activeFrame===frame&&active?.id===item.id&&active.layerId===item.layerId&&active.viewId===item.viewId&&active.kind===item.kind&&group?.parentNode===geometry)return;
    // Tile contexts already carry camera-transformed geometry in the main view.
    // Points in an inset need the original local glyph rather than root pixels.
    const outline=tile
      ? {tag:'path',attributes:{d:item.tile.path,'fill-rule':'evenodd'}}
      : pointGeometry(view.frame,item.layerId,item.id,item.kind,focus?0:appearance.pointHover!.padding);
    if(!outline){clear();return;}
    group??=root.ownerDocument.createElementNS(ns,'g');
    let shape=group.firstElementChild;
    if(shape?.localName!==outline.tag){
      shape=root.ownerDocument.createElementNS(ns,outline.tag);
      group.replaceChildren(shape);
    }
    // A transformed vector point and a tile can both reuse this path node.
    if(tile)shape.removeAttribute('transform');
    for(const [key,value] of Object.entries(outline.attributes))shape.setAttribute(key,value);
    keyboard=focus;
    if(focus)shape.setAttribute('stroke-dasharray','5 3');
    else shape.removeAttribute('stroke-dasharray');
    shape.setAttribute('fill','none');
    shape.setAttribute('stroke',style.stroke);
    shape.setAttribute('stroke-width',String(style.strokeWidth));
    shape.setAttribute('stroke-linejoin','round');
    shape.setAttribute('vector-effect','non-scaling-stroke');
    group.setAttribute('aria-hidden','true');
    group.setAttribute('pointer-events','none');
    const kind=tile?'tile':'point',previous=tile?'point':'tile';
    for(const suffix of ['', '-layer', '-view'])group.removeAttribute('data-'+previous+'-hover'+suffix);
    group.setAttribute('data-'+kind+'-hover',item.id);
    group.setAttribute('data-'+kind+'-hover-layer',item.layerId);
    group.setAttribute('data-'+kind+'-hover-view',item.viewId);
    // Keep annotations and selection above transient hover.
    if(group.parentNode!==geometry)geometry.prepend(group);
    activeFrame=frame;
    active=item;
  }
  return {clear,update,repaint(frame:MapFrame){if(activeFrame!==frame)clear();else update(frame,active,keyboard);}};
}

function pointGeometry(frame:MapFrame,layerId:string,id:string,kind:MapItemContext['kind'],padding:number){
  const point=getMapPoint(frame,layerId,id,'main');
  return point&&point.radius>0&&(point.count>1)===(kind==='cluster')?pointOutline(point,padding):undefined;
}
