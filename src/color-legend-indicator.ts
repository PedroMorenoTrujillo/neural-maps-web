import {createColorScaleSampler,getAreaLayerCategories,getAreaLayerCategoryIndex,getMapView,getPreparedRouteAvailability} from '@neural-maps/core';
import type {ColorScale,ColorScaleSampler,MapFrame} from '@neural-maps/core';
import type {MapColorLegendPanel,MapColorLegendScene,MapItemContext,MapOptions} from './types.js';
const svgNS='http://www.w3.org/2000/svg';
/** Pointer feedback only: no camera, source, frame or export state is changed. */
export function colorLegendIndicator(){
 let container:HTMLElement|undefined,frame:MapFrame|undefined,options:MapOptions|undefined,scene:MapColorLegendScene|undefined,active:SVGGElement|undefined,activeId:string|undefined,lastKey:string|undefined;
 const samplers=new Map<string,ColorScaleSampler>();
 function clear(){lastKey=undefined;if(active){active.style.display='none';active.removeAttribute('data-color-value');active.removeAttribute('data-color-category');active.removeAttribute('data-color-class');active.removeAttribute('data-color-view');}}
 function reset(){active?.remove();active=undefined;activeId=undefined;lastKey=undefined;samplers.clear();}
 return {clear,destroy(){reset();container=undefined;frame=undefined;options=undefined;scene=undefined;},bind(next:HTMLElement,current:MapFrame,settings:MapOptions,model:MapColorLegendScene){
  if(container!==next||frame!==current||options!==settings||scene!==model)reset();container=next;frame=current;options=settings;scene=model;
 },show(item:MapItemContext|undefined){
  if(!item||!container||!frame||!options||!scene||item.kind==='cluster'||item.kind==='marker'){clear();return;}
  const view=getMapView(frame,item.viewId);if(!view){clear();return;}
  const kind=item.kind==='region'?'map':item.kind,panel=scene.panels.find(panel=>panel.indicator&&(panel.context.axis?
   (kind==='map'?panel.context.axis.regions:item.layerId!==undefined&&panel.context.axis.layers.includes(item.layerId)):
   panel.context.kind===kind&&panel.context.layerId===item.layerId));
  if(!panel){clear();return;}
  let value:number|null|undefined,category:string|undefined;
  if(item.kind==='point'||item.kind==='bubble'){
   if(item.point.count!==1){clear();return;}const layer=view.pointLayers.find(layer=>layer.id===item.layerId);if(!layer?.colorScale){clear();return;}value=layer.colorKey==='colorValue'?item.point.colorValue:item.point.value;
  }else if(item.kind==='route'){
   const layer=view.routeLayers.find(layer=>layer.id===item.layerId);if(!layer?.colorScale){clear();return;}const source=options.routeLayers?.find(source=>source.id===layer.id),availability=source?getPreparedRouteAvailability(source,item.route.id):item.availability;value=layer.colorKey==='colorValue'?item.route.colorValue:availability==='absent'?undefined:availability==='null'?null:item.route.value;
  }else if(item.kind==='area'){
   const layer=options.areaLayers?.find(source=>source.id===item.layerId);
   const categories=layer&&getAreaLayerCategories(layer);
   if(layer&&categories){
    value=getAreaLayerCategoryIndex(layer,item.id);
    if(value!==undefined)category=categories.categories[value]?.value;
   }else value=item.feature.availability==='absent'?undefined:item.feature.value;
  }else if(item.kind==='region')value=item.feature.availability==='absent'?undefined:item.feature.value;
  else if(item.kind==='tile')value=item.tile.value;else{clear();return;}
  if(value===null||value===undefined){clear();return;}
  let sampler=samplers.get(panel.id);
  if(!sampler){const d=panel.description,scale:ColorScale=d.kind==='classes'?{type:d.type,classes:d.classes.map(entry=>({from:entry.from,to:entry.to,color:entry.color,name:entry.name}))}:{type:d.type,stops:d.stops},made=createColorScaleSampler(scale,d.domain??[]);if(made.status==='invalid'){clear();return;}sampler=made.value;samplers.set(panel.id,sampler);}
  const sampled=sampler.sample(value);if(sampled.status==='invalid'||sampled.value.availability!=='value'){clear();return;}
  const sample=sampled.value,row=sample.classIndex===undefined?undefined:panel.classRows.find(row=>row.index===sample.classIndex);
  if(sample.kind==='classes'&&(!row||!row.visible)||sample.kind==='gradient'&&(!panel.gradient||sample.offset===undefined)){clear();return;}
  const target=[...container.querySelectorAll<SVGGElement>('[data-color-legend]')].find(node=>node.getAttribute('data-color-legend')===panel.id);if(!target){clear();return;}
  const key=JSON.stringify([panel.id,item.viewId,value,sample.classIndex,sample.offset]);if(key===lastKey&&active?.parentNode===target&&active.style.display!=='none')return;
  if(activeId!==panel.id||active?.parentNode!==target){active?.remove();active=undefined;activeId=undefined;const node=container.ownerDocument.createElementNS(svgNS,'g');node.setAttribute('data-color-indicator','');node.setAttribute('data-color-legend-id',panel.id);node.setAttribute('aria-hidden','true');node.setAttribute('pointer-events','none');target.append(node);active=node;activeId=panel.id;}
  lastKey=key;const node=active!;node.replaceChildren();node.style.display='';if(category===undefined){node.removeAttribute('data-color-category');node.setAttribute('data-color-value',String(value));}else{node.removeAttribute('data-color-value');node.setAttribute('data-color-category',category);}node.setAttribute('data-color-view',item.viewId);if(sample.classIndex!==undefined)node.setAttribute('data-color-class',String(sample.classIndex));else node.removeAttribute('data-color-class');
  let reduced=true;try{const media=container.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)');reduced=media?.matches??true;}catch{/* A host without media queries uses direct feedback. */}
  node.style.transition=reduced?'none':'transform 100ms ease-out';
  if(row){node.style.transform=`translate(${row.x-3}px,${row.y}px)`;const rect=container.ownerDocument.createElementNS(svgNS,'rect');rect.setAttribute('width',String(row.width+6));rect.setAttribute('height',String(row.height));rect.setAttribute('rx','3');rect.setAttribute('fill','none');rect.setAttribute('stroke',scene.textColor);rect.setAttribute('stroke-width','1.5');node.append(rect);}
  else{const gradient=panel.gradient!,horizontal=gradient.orientation==='horizontal',x=horizontal?gradient.x+sample.offset!*gradient.width:gradient.x,y=horizontal?gradient.y:gradient.y+(1-sample.offset!)*gradient.height;node.style.transform=`translate(${x}px,${y}px)`;const path=container.ownerDocument.createElementNS(svgNS,'path');path.setAttribute('d',horizontal?`M0,-4L0,${gradient.height+4}M-3,-5L3,-5L0,-1Z`:`M-4,0L${gradient.width+4},0M-5,-3L-5,3L-1,0Z`);path.setAttribute('stroke',scene.textColor);path.setAttribute('stroke-width','1.5');path.setAttribute('fill',scene.textColor);node.append(path);}
 }};
}
