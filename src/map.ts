import {createPointHover} from './point-hover.js';
import {createMapItemAppearance} from './item-appearance-dom.js';
import {withStableItemPaint} from './item-appearance.js';
import {colorClassVisibilityOptions,validateHiddenColorClassOption} from './color-class-visibility.js';
import {createProjection,fitFeatureCamera,zoomCamera,withMapCamera,getMapFeature,hitTestPoint,hitTestRoute,hitTestArea,getAreaFeature,hitTestTile,getTilePoint,fitMapBounds,cameraForView,getClusterBounds,getVisiblePointAt,getMapView,mapInsetAt,insetForCoordinate,mapViewPixel,withInsetCamera,getMapPoint,getMapRoute,pixelToSourceCoordinate,pixelToProjected} from '@neural-maps/core';
import type {MapCamera,MapFrame,MapResult,PreparedMap,PlannedPoint,PlannedRoute,AreaHit,TilePoint,Position,XY} from '@neural-maps/core';
import {escapeXml,exportMapCsv,exportPointsCsv,planWebMap,planWebMapUpdate,validateWebMapOptions,serializeMapSvg,serializePoints,serializeLabels,serializeRoutes,serializeAreas,exportAreasCsv,serializeTiles,exportTilesCsv,exportRoutesCsv,cameraMatrix,svgNamespace} from './svg.js';
import type {MapController,MapOptions,MapSnapshot} from './types.js';
import {rasterRenderer} from './raster.js';
import {exportMapImage} from './image-export.js';
import {insetRenderer} from './insets.js';
import {snapshotOptions} from './snapshot.js';
import {pointSurface} from './point-surface.js';
import {pointGpuPool} from './point-gpu-pool.js';
import type {PointBatchBoundaries} from './layer-compositor.js';
import {planMapSurfaces} from './layer-compositor.js';
import {createViewTargetRegistry,mapViewGestureGeometry,mapTargetKey,mapSlotPixelTransform,getMapViewTargets} from './view-registry.js';
import {SvgBuilder,MapRenderError} from './svg-budget.js';
import {createDrawingPreparer} from './drawing-transaction.js';
import {orderedMap} from './ordered-map.js';
import type {DrawingCandidate} from './drawing-transaction.js';
import {pointImageExportReady} from './point-image-svg.js';
import {imageDiagnostic} from './point-image-source.js';
import type {PointImageResources} from './point-image-types.js';
import {snapshotPointBitmaps} from './point-bitmap-export.js';
import {registerBitmapExportSource} from './bitmap-export-source.js';
import {planMapPatterns,paintPatternDefinitions,getFramePatternFill,getFrameMapPatterns} from './patterns.js';
import {getFrameMapAppearance,planMapAppearance,applyMapAppearance,paintMapFrameAppearance,resolveRegionStyle,applyRegionStyle,mapCreditItems} from './appearance.js';
import {mapViewExportMarker,mapSlotExportMarker,normalizeExportLayerSettings} from './export-markers.js';
import {planMapLabels,prepareMapLabelOptions} from './labels.js';
import {mapLayerLabel} from './layer-labels.js';
import type {MapExportLayerSettings} from './export-markers.js';
import type {MapRegionGeometry,MapRegionState} from './appearance.js';
import {mapGestures} from './gestures.js';
import {getColorLegends,colorLegendPageOptions} from './color-legends.js';
import {renderColorLegendsSvg} from './color-legend-svg.js';
import {colorLegendRenderer} from './color-legend-dom.js';
import {paintBubbleLegends} from './bubble-legend-dom.js';
import {renderBubbleLegendsSvg} from './bubble-legend-svg.js';
import {getMapAnnotations} from './annotations.js';
import {paintAnnotationOverlay} from './annotation-overlay.js';
import {mapTooltip} from './tooltip.js';
import {regionItem,pointItem,routeItem,tileItem,markerItem,routeAnchor,originalItemContext} from './items.js';
import type {MapItemContext,MapItemReference} from './types.js';
import {createMapEvents} from './events.js';
import {paintMapNavigation,resolveMapNavigation} from './navigation.js';
import {mapInteractionRule,queryInteractionItems,interactionCursor} from './interaction.js';
import type {MapInteractionTarget} from './interaction.js';
const invalid=(message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:{code:'MAP_UNAVAILABLE',message,path:'host'}});
/** Owns the Web drawing surfaces. Geographic calculation stays in Core. */
export function createMap(host:HTMLElement,initialData:PreparedMap,initialOptions:MapOptions={}):MapResult<MapController>{
  const document=host?.ownerDocument,window=document?.defaultView;if(!document||!window)return invalid('A connected HTML host is required.');
  let data=initialData,options=initialOptions,frame:MapFrame,selected:string|null=options.selectedId??null,destroyed=false,revision=0;let selectedArea:MapOptions['selectedArea']=options.selectedArea??null,paintedArea:MapOptions['selectedArea'];const areaElements=new Map<string,SVGElement[]>();
  const labelOptions=validateWebMapOptions(options);if(labelOptions.status==='invalid')return labelOptions;const ownLabels=prepareMapLabelOptions(options.labels);if(ownLabels.status==='invalid')return ownLabels;try{options=snapshotOptions({...options,labels:ownLabels.value});}catch{return invalid('Unable to snapshot map options.');}const first=planWebMap(data,options,Math.max(64,host.clientWidth||800));if(first.status==='invalid')return first;frame=first.value;selectedArea=options.selectedArea??null;
  const surfacePlan=(next:MapFrame,nextOptions:MapOptions)=>planMapSurfaces(next,nextOptions.pointRenderer,nextOptions.canvasThreshold??2000,(window.devicePixelRatio||1)*(host.clientWidth||next.width)/next.width);
  const firstSurfaces=surfacePlan(frame,options);if(firstSurfaces.status==='invalid')return firstSurfaces;
  const events=createMapEvents(()=>options,()=>frame);
  let exportRevision=0;
  const exportLayers=new Map<string,Readonly<{serialize:(frame:MapFrame,namespace:string)=>MapResult<string>;settings:ReturnType<typeof normalizeExportLayerSettings>}>>();
  function pointBoundaries(extra?:ReturnType<typeof normalizeExportLayerSettings>):ReadonlyMap<string,PointBatchBoundaries>{const result=new Map<string,{before:Set<string>;after:Set<string>}>();for(const settings of [...exportLayers.values()].map(entry=>entry.settings).concat(extra?[extra]:[])){if(settings.position!=='geometry'||settings.target?.kind!=='point')continue;let view=result.get(settings.viewId);if(!view){view={before:new Set(),after:new Set()};result.set(settings.viewId,view);}view[settings.placement].add(settings.target.layerId);}return result;}
  const root=document.createElement('div');root.className='nm-map';root.style.cssText='position:relative;width:100%;max-width:100%;min-width:0;box-sizing:border-box;isolation:isolate';
  const drawing=document.createElement('div');drawing.className='nm-map-surface';drawing.tabIndex=0;drawing.setAttribute('role','group');drawing.setAttribute('aria-label','Mapa interactivo. Arrastra para mover y pellizca con dos dedos para ampliar. Flechas: recorrer regiones. Enter: seleccionar. Más y menos: zoom. Cero: restablecer.');drawing.style.cssText='position:relative;width:100%;max-width:100%;min-width:0;box-sizing:border-box;overflow:hidden;contain:paint;border-radius:12px;outline-offset:3px;user-select:none;-webkit-user-select:none';
  const tooltip=document.createElement('div');tooltip.setAttribute('role','tooltip');tooltip.style.cssText='position:absolute;display:none;pointer-events:none;background:#0f172a;color:white;padding:9px 12px;border-radius:8px;font:12px/1.5 Inter,system-ui;z-index:3;max-width:240px;box-shadow:0 6px 24px #0f172a22';
  const live=document.createElement('div');live.setAttribute('aria-live','polite');live.style.cssText='position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
  const controls=document.createElement('div');controls.className='nm-map-controls';controls.style.cssText='position:absolute;right:14px;bottom:14px;display:flex;gap:4px;z-index:2';
  const legend=document.createElement('div');legend.className='nm-map-legend';legend.setAttribute('role','group');legend.setAttribute('aria-label','Capas del mapa');legend.style.cssText='position:absolute;z-index:4;max-width:230px;max-height:45%;overflow:auto;padding:8px 10px;border:1px solid var(--neu-border,#dbe2ed);border-radius:6px;background:var(--neu-surface,#fff);color:var(--neu-text,#1b365e);font:12px/1.6 system-ui,sans-serif';
  const colorLegend=document.createElement('div');colorLegend.className='nm-color-legends';colorLegend.setAttribute('role','group');colorLegend.setAttribute('aria-label','Escalas de color');const colorLegends=colorLegendRenderer();
  const bubbleLegend=document.createElement('div');bubbleLegend.className='nm-bubble-legends';bubbleLegend.setAttribute('role','group');bubbleLegend.setAttribute('aria-label','Escalas de tamaño');
  const viewport=document.createElement('div');viewport.style.cssText='position:relative';const credits=document.createElement('div');credits.className='nm-raster-credits';credits.setAttribute('aria-label','Atribución de los fondos');credits.style.cssText='font:10px/1.6 system-ui,sans-serif;color:var(--neu-text-muted,#475569);padding:4px 8px;overflow-wrap:anywhere;max-height:64px;overflow:auto';viewport.append(drawing,tooltip,live,controls,legend,colorLegend,bubbleLegend);root.append(viewport,credits);host.append(root);
  const listeners:Array<()=>void>=[];const destroyListeners=new Set<()=>void>();const snapshotInsetCameras=new WeakMap<MapFrame,NonNullable<MapSnapshot['insetCameras']>>();
  let gestures:ReturnType<typeof mapGestures>|undefined;const insetGestures=new Map<string,{node:HTMLElement;gesture:ReturnType<typeof mapGestures>}>();const namespace=svgNamespace();tooltip.id=namespace+'-tooltip';let insight:ReturnType<typeof mapTooltip>|undefined;let insetSuppressedUntil=0,lastPointerTouch=false;
  function listen(target:EventTarget,type:string,fn:EventListener,settings?:AddEventListenerOptions){target.addEventListener(type,fn,settings);listeners.push(()=>target.removeEventListener(type,fn,settings));}
  const number=(n:number|null)=>n===null?'Sin datos':options.formatValue?.(n)??new Intl.NumberFormat('es',{maximumFractionDigits:2}).format(n);
  let legendSignature='',creditSignature='';
  let paintQueued=false;function invalidatePointSurface(){if(destroyed||paintQueued)return;paintQueued=true;queueMicrotask(()=>{paintQueued=false;if(!destroyed)paint();});}
  function rendererFallback(diagnostic:import('@neural-maps/core').MapDiagnostic,viewId:string){queueMicrotask(()=>{if(!destroyed)try{options.onPointRendererFallback?.(diagnostic,viewId);}catch{/* Renderer observers cannot interrupt painting. */}});}
  const viewTargets=createViewTargetRegistry(root),pointPool=pointGpuPool(document,invalidatePointSurface);
  const pointsSurface=pointSurface(document,invalidatePointSurface,diagnostic=>rendererFallback(diagnostic,'main'),pointPool);
  const raster=rasterRenderer(),insetSurfaces=insetRenderer(document,window,invalidatePointSurface,rendererFallback,viewTargets,pointPool),annotationOverlay=document.createElementNS('http://www.w3.org/2000/svg','svg');annotationOverlay.setAttribute('data-map-annotation-overlay','');annotationOverlay.setAttribute('aria-label','Anotaciones del mapa');annotationOverlay.style.cssText='position:absolute;inset:0;width:100%;height:100%;max-width:none;overflow:hidden;pointer-events:none';
  const orderedSurfaces=orderedMap(document,pointPool,invalidatePointSurface,rendererFallback,viewTargets);
  let paintedFrame:MapFrame|undefined,renderer='svg';
  const itemPaint=createMapItemAppearance(root,invalidatePointSurface);
  const prepareDrawing=createDrawingPreparer({prepareItemAppearance:itemPaint.prepare,boundaries:pointBoundaries,custom:orderedSurfaces,points:pointsSurface,insets:insetSurfaces,pool:pointPool,namespace,ratio:next=>(window.devicePixelRatio||1)*(host.clientWidth||next.width)/next.width,previous:()=>({frame:orderedSurfaces.active?undefined:paintedFrame,renderer}),revision:()=>revision,alive:()=>!destroyed});
  let observedImages:PointImageResources|undefined,removeImages=()=>{};
  function synchronizeImages(){if(observedImages===options.pointImages)return;removeImages();observedImages=options.pointImages;removeImages=observedImages?.subscribe(()=>invalidatePointSurface())??(()=>{});}

  let hoveredItem:MapItemContext|undefined;
  const pointHover=createPointHover(root);
  const cursorLease=interactionCursor(drawing);let cursorActive=false,cursorTarget:MapInteractionTarget|undefined,cursorFallback:'pointer'|'grab'='grab';
  function paintCursor(){if(!cursorActive&&options.interaction?.cursor===undefined)return;const rule=mapInteractionRule(options.interaction,cursorTarget);cursorLease.set(rule.tracking?rule.cursor??cursorFallback:mapInteractionRule(options.interaction).cursor??'grab');}
  function setCursor(target:MapInteractionTarget|undefined,fallback:'pointer'|'grab'){cursorActive=true;cursorTarget=target?{kind:target.kind,...(target.layerId===undefined?{}:{layerId:target.layerId})}:undefined;cursorFallback=fallback;paintCursor();}

  function paint(prepared?:DrawingCandidate):MapResult<void>{
    const planned=prepared?{status:'ok' as const,value:prepared}:prepareDrawing(frame,options,selected,selectedArea);if(planned.status==='invalid'){drawing.setAttribute('data-map-render-error',planned.diagnostic.code);rendererFallback(planned.diagnostic,'main');return planned;}const candidate=planned.value;if(candidate.frame!==frame){candidate.discard();return {status:'invalid',diagnostic:{code:'MAP_RENDER_STALE',message:'Drawing candidate belongs to another frame.',path:'render'}};}candidate.commit();synchronizeImages();drawing.removeAttribute('data-map-render-error');const allocated={value:candidate.plan};
    const hoverPolicyReset=!!hoveredItem&&!mapInteractionRule(options.interaction,hoveredItem).hover;if(hoverPolicyReset)hoveredItem=undefined;paintCursor();
    const appearance=getFrameMapAppearance(frame,options),appearanceChanged=!paintedFrame||getFrameMapAppearance(paintedFrame)!==appearance;applyMapAppearance(root,drawing,tooltip,controls,appearance);
    const sameFrame=paintedFrame===frame,patternRegistry=getFrameMapPatterns(frame),patternsChanged=!!paintedFrame&&(getFrameMapPatterns(paintedFrame)!==patternRegistry||!sameFrame&&!!patternRegistry.resolve);
    gestures?.synchronize(frame);for(const [id,entry] of insetGestures){const next=frame.insets.find(view=>view.id===id),before=paintedFrame?.insets.find(view=>view.id===id);if(next&&before&&JSON.stringify(next.bounds)===JSON.stringify(before.bounds))entry.gesture.synchronize(next.frame);else entry.gesture.cancel();}drawing.style.touchAction=options.touchInteraction==='page'?'auto':'none';
    if(candidate.custom){
      drawing.innerHTML='<div data-map-stage="" style="position:relative;width:100%;overflow:hidden;border-radius:inherit;clip-path:inset(0 round var(--nm-map-radius,12px))">'+candidate.custom.backdrop+'</div>';const stage=drawing.querySelector<HTMLElement>('[data-map-stage]')!,svg=stage.querySelector<SVGSVGElement>('svg')!;svg.style.cssText='display:block;width:100%;max-width:100%;height:auto;overflow:hidden';stage.append(annotationOverlay);const border=appearance.borderWidth?`<rect data-map-border="" x="${appearance.borderWidth/2}" y="${appearance.borderWidth/2}" width="${Math.max(0,frame.width-appearance.borderWidth)}" height="${Math.max(0,frame.height-appearance.borderWidth)}" rx="${Math.max(0,appearance.borderRadius-appearance.borderWidth/2)}" fill="none" stroke="${appearance.borderColor}" stroke-width="${appearance.borderWidth}" pointer-events="none"/>`:'';paintAnnotationOverlay(annotationOverlay,frame,frame,options,'main',border);candidate.custom.commit(stage,svg,annotationOverlay);pointsSurface.clearAccepted();insetSurfaces.clear();raster.clear();renderer=orderedSurfaces.renderer;drawing.setAttribute('data-point-renderer',renderer);if(orderedSurfaces.diagnostic)drawing.setAttribute('data-point-renderer-fallback',orderedSurfaces.diagnostic.code);else drawing.removeAttribute('data-point-renderer-fallback');syncInsetGestures();
    }else{
      if(orderedSurfaces.active)orderedSurfaces.clear();
    const samePointFrame=sameFrame||!!(paintedFrame&&frame.pointLayers===paintedFrame.pointLayers&&frame.viewTransform===paintedFrame.viewTransform&&frame.insets.length===paintedFrame.insets.length&&frame.insets.every((view,i)=>view.bounds===paintedFrame!.insets[i]?.bounds&&view.field===paintedFrame!.insets[i]?.field&&view.shape===paintedFrame!.insets[i]?.shape));
    const nextRenderer=pointsSurface.paint(frame,options.pointRenderer,options.canvasThreshold??2000,allocated.value.views[0]!.ratio,'main',samePointFrame&&!patternsChanged&&!appearanceChanged,undefined,options.pointImages);
    const useCanvas=nextRenderer!=='svg',rendererChanged=renderer!==nextRenderer;
    renderer=nextRenderer;drawing.setAttribute('data-point-renderer',renderer);if(pointsSurface.diagnostic)drawing.setAttribute('data-point-renderer-fallback',pointsSurface.diagnostic.code);else drawing.removeAttribute('data-point-renderer-fallback');
    if(candidate.markup.full!==undefined||!paintedFrame||paintedFrame.layout!==frame.layout){
      drawing.innerHTML='<div data-map-stage="" style="position:relative;width:100%;overflow:hidden;border-radius:inherit;clip-path:inset(0 round var(--nm-map-radius,12px))">'+(candidate.markup.full??serializeMapSvg(frame,{...options,showLegend:false,colorLegend:false,bubbleLegend:false,annotationLayers:[]},selected,!useCanvas,selectedArea,namespace,false))+'</div>';
      const svg=drawing.querySelector('svg')!;svg.style.cssText='display:block;width:100%;max-width:100%;height:auto;overflow:hidden';
    }else{
      const svg=drawing.querySelector('svg')!;svg.setAttribute('aria-label',options.title??'Mapa');svg.querySelector('title')!.textContent=options.title??'Neural Maps';svg.querySelector('desc')!.textContent=options.description??frame.source.attribution;
      drawing.querySelector('[data-map-camera]')!.setAttribute('transform',cameraMatrix(frame));
      if(candidate.markup.points!==undefined||!samePointFrame||rendererChanged||patternsChanged||appearanceChanged)drawing.querySelector('[data-map-points]')!.innerHTML=(candidate.markup.points??serializePoints(frame,!useCanvas,options,namespace+'-view-0','main',undefined,namespace));
      if(appearanceChanged||patternsChanged||paintedFrame.areaLayers.length!==frame.areaLayers.length||frame.areaLayers.some((layer,i)=>layer!==paintedFrame!.areaLayers[i]))drawing.querySelector('[data-map-areas]')!.innerHTML=(candidate.markup.areas??serializeAreas(frame,options,selectedArea,namespace+'-view-0','main'));
      if(candidate.markup.tiles!==undefined||patternsChanged||paintedFrame.tileLayers.length!==frame.tileLayers.length||frame.tileLayers.some((layer,i)=>layer!==paintedFrame!.tileLayers[i]))drawing.querySelector('[data-map-tiles]')!.innerHTML=(candidate.markup.tiles??serializeTiles(frame,options,namespace+'-view-0','main'));
      if(candidate.markup.routes!==undefined||patternsChanged||!paintedFrame||frame.routeLayers!==paintedFrame.routeLayers)drawing.querySelector('[data-map-routes]')!.innerHTML=(candidate.markup.routes??serializeRoutes(frame,options,namespace+'-view-0','main'));
      if(!sameFrame)drawing.querySelector('[data-map-labels]')!.innerHTML=(candidate.markup.labels??serializeLabels(frame,options));
    }
    if(candidate.markup.images!==undefined){const svg=drawing.querySelector<SVGSVGElement>('svg')!;svg.querySelector('[data-point-image-definitions]')?.remove();if(candidate.markup.images){const holder=document.createElementNS('http://www.w3.org/2000/svg','g');holder.innerHTML=candidate.markup.images;svg.insertBefore(holder.firstElementChild!,svg.firstElementChild);}}
    paintMapFrameAppearance(drawing.querySelector('svg')!,frame,appearance,true);
    const patternDefinitions=paintPatternDefinitions(drawing.querySelector('svg')!,frame,namespace+'-view-0');if(patternDefinitions.status==='invalid')throw Error(patternDefinitions.diagnostic.message);
    const stage=drawing.querySelector<HTMLElement>('[data-map-stage]')!;pointsSurface.attach(stage,stage.querySelector('[data-map-annotation-overlay]')??stage.querySelector('[data-inset-surfaces]'));if(annotationOverlay.parentElement!==stage)stage.insertBefore(annotationOverlay,stage.querySelector('[data-inset-surfaces]'));paintAnnotationOverlay(annotationOverlay,frame,frame,options,'main',appearance.borderWidth?`<rect data-map-border="" x="${appearance.borderWidth/2}" y="${appearance.borderWidth/2}" width="${Math.max(0,frame.width-appearance.borderWidth)}" height="${Math.max(0,frame.height-appearance.borderWidth)}" rx="${Math.max(0,appearance.borderRadius-appearance.borderWidth/2)}" fill="none" stroke="${appearance.borderColor}" stroke-width="${appearance.borderWidth}" pointer-events="none"/>`:'');insetSurfaces.update(stage,frame,options,selected,selectedArea,namespace,allocated.value);raster.update(drawing.querySelector('[data-map-raster]')!,frame,options);viewTargets.set('main',frame,drawing,[drawing.querySelector<SVGSVGElement>('svg')!],pointsSurface.canvas?[pointsSurface.canvas]:[],annotationOverlay,pointsSurface.output?[pointsSurface.output]:[]);viewTargets.retain(new Set(['main',...frame.insets.map(view=>view.id)]));syncInsetGestures();

    }
    const liveSvg=drawing.querySelector('[data-map-stage] > svg[data-neural-map]');
    if(liveSvg?.getAttribute('role')==='img')liveSvg.setAttribute('role','group');
    drawing.querySelector('[data-map-raster-credits]')!.setAttribute('display','none');const creditItems=mapCreditItems(frame,appearance);credits.hidden=!creditItems.length;const creditKey=JSON.stringify(creditItems);if(creditKey!==creditSignature){credits.replaceChildren();for(const item of creditItems){const node=document.createElement(item.href?'a':'span');node.textContent=item.text;if(item.href){node.setAttribute('href',item.href);node.setAttribute('target','_blank');node.setAttribute('rel','noopener noreferrer');}node.style.color='inherit';node.style.marginRight='8px';credits.append(node);}creditSignature=creditKey;}
    if(candidate.custom||!paintedFrame||paintedFrame.layout!==frame.layout||paintedFrame.areaLayers.length!==frame.areaLayers.length||frame.areaLayers.some((layer,i)=>layer!==paintedFrame!.areaLayers[i])||frame.insets!==paintedFrame.insets||patternsChanged||appearanceChanged){
      areaElements.clear();for(const element of drawing.querySelectorAll<SVGElement>('[data-area]')){const layerId=element.closest('[data-area-layer]')!.getAttribute('data-area-layer')!,id=element.getAttribute('data-area')!,key=JSON.stringify([layerId,id]),nodes=areaElements.get(key)??[];nodes.push(element);areaElements.set(key,nodes);}
    }
    paintRegionNodes(hoverPolicyReset||appearanceChanged||!!hoveredItem&&(appearance.hasHoverStates||appearance.hasInactiveStates));paintedArea=selectedArea;pointHover.repaint(frame);itemPaint.sync(frame,options,selected,selectedArea);
    legend.hidden=!options.showLegend||!frame.layers.length;legend.style.left=options.legendPosition==='top-right'?'auto':'14px';legend.style.right=options.legendPosition==='top-right'?'14px':'auto';legend.style.top=options.legendPosition==='top-right'?'14px':'auto';legend.style.bottom=options.legendPosition==='top-right'?'auto':'14px';
    const signature=JSON.stringify(frame.layers.map(l=>[l.id,mapLayerLabel(options,l.id,l.name),l.visible,l.color]));
    if(signature!==legendSignature){const focused=(document.activeElement as Element|null)?.getAttribute?.('data-layer-toggle');legend.innerHTML=frame.layers.map(layer=>`<label style="display:flex;gap:7px;align-items:center;overflow-wrap:anywhere"><input type="checkbox" data-layer-toggle="${escapeXml(layer.id)}"${layer.visible?' checked':''}/><span aria-hidden="true" style="flex:none;width:9px;height:9px;border-radius:2px;background:${layer.color}"></span><span>${escapeXml(mapLayerLabel(options,layer.id,layer.name))}</span></label>`).join('');legendSignature=signature;if(focused)for(const input of legend.querySelectorAll<HTMLInputElement>('[data-layer-toggle]'))if(input.getAttribute('data-layer-toggle')===focused)input.focus();}
    colorLegends.update(colorLegend,frame,options,namespace);paintBubbleLegends(bubbleLegend,frame,options);paintedFrame=frame;gestures?.repaint();for(const entry of insetGestures.values())entry.gesture.repaint();paintMapNavigation(controls,options.navigation,options.showControls!==false,frame.width,frame.height);drawing.setAttribute('aria-busy','false');events.emit({type:'render'});if(hoverPolicyReset&&!destroyed&&!hoveredItem)callInteraction(()=>options.onHover?.(undefined));return {status:'ok',value:undefined};
  }
  function paintRegionNodes(includeAreas=false){
    const sceneViews=[{id:'main',frame},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame}))],views=new Map(sceneViews.map((view,index)=>[view.id,{frame:view.frame,namespace:namespace+'-view-'+index,features:new Map(view.frame.baseFeatures.map(feature=>[feature.id,feature]))}]));
    const nodes=new Set<SVGElement>(drawing.querySelectorAll<SVGElement>('[data-feature]'));if(includeAreas)for(const node of drawing.querySelectorAll<SVGElement>('[data-area]'))nodes.add(node);else for(const selection of [paintedArea,selectedArea])if(selection)for(const node of areaElements.get(JSON.stringify([selection.layerId,selection.featureId]))??[])nodes.add(node);
    for(const node of nodes){
      const viewId=node.closest('[data-map-inset]')?.getAttribute('data-map-inset')??'main',view=views.get(viewId);if(!view)continue;const areaId=node.getAttribute('data-area'),layerId=areaId===null?undefined:node.closest('[data-area-layer]')?.getAttribute('data-area-layer')??undefined,feature=areaId===null?view.features.get(node.getAttribute('data-feature')!):layerId?getAreaFeature(view.frame,layerId,areaId)?.feature:undefined;if(!feature)continue;
      const appearance=getFrameMapAppearance(view.frame,options),kind=areaId===null?'region':'area',active=areaId===null?selected===feature.id:selectedArea?.layerId===layerId&&selectedArea?.featureId===feature.id,hoverAllowed=mapInteractionRule(options.interaction,{kind,layerId}).hover,hovered=hoverAllowed&&hoveredItem?.kind===kind&&hoveredItem.id===feature.id&&hoveredItem.viewId===viewId&&hoveredItem.layerId===layerId,state:MapRegionState=active?'selected':hovered?'hover':hoverAllowed&&hoveredItem&&(appearance.hasInactiveStates)?'inactive':'normal',geometry=(node.getAttribute('data-region-geometry')??(node.tagName.toLowerCase()==='circle'?'point':node.getAttribute('fill')==='none'?'line':'area')) as MapRegionGeometry,layer=layerId?view.frame.areaLayers.find(layer=>layer.id===layerId):undefined,style=resolveRegionStyle(feature,appearance,state,geometry,layer?{stroke:geometry==='line'?feature.color:geometry==='point'?'none':layer.style.stroke,strokeWidth:geometry==='point'?0:layer.style.strokeWidth,dash:layer.style.dash}:undefined,layerId),item={kind,id:feature.id,name:feature.name,value:feature.value,layerId,viewId} as const;
      const patternNamespace=node.closest('[data-map-pattern-namespace]')?.getAttribute('data-map-pattern-namespace')??view.namespace;const plannedFill=style.fill==='none'?{status:'ok' as const,value:'none'}:getFramePatternFill(view.frame,item,patternNamespace,style.fill),plannedStroke=geometry==='line'&&style.stroke!=='none'?getFramePatternFill(view.frame,item,patternNamespace,style.stroke):{status:'ok' as const,value:style.stroke};if(plannedFill.status==='invalid')throw Error(plannedFill.diagnostic.message);if(plannedStroke.status==='invalid')throw Error(plannedStroke.diagnostic.message);applyRegionStyle(node,style,geometry,plannedFill.value,plannedStroke.value);if(options.itemAppearance?.inactiveOpacity!==undefined)node.style.setProperty('--nm-item-base-opacity',String(style.opacity));
      const title=node.querySelector('title');if(title)title.textContent=feature.name+' · '+number(feature.value);
    }
  }
  function callInteraction<T>(callback:()=>T,fallback?:T):T|undefined{try{return callback();}catch(cause){try{options.onEventError?.(Object.freeze({code:'EVENT_LISTENER_FAILED' as const,message:'A map interaction callback failed.',cause}));}catch{/* Error observers cannot interrupt user input. */}return fallback;}}
  function updateHover(item:MapItemContext|undefined){if(item&&!mapInteractionRule(options.interaction,item).hover)item=undefined;colorLegends.showIndicator(item);pointHover.update(frame,item);itemPaint.setHover(item);const key=(value:MapItemContext|undefined)=>value?JSON.stringify([value.kind,value.layerId,value.id,value.viewId,value.availability,value.sourceValue,value.aggregate,value.value]):'';if(key(item)===key(hoveredItem))return;hoveredItem=item;const appearance=getFrameMapAppearance(frame,options);if(appearance.hasHoverStates||appearance.hasInactiveStates)paintRegionNodes(true);callInteraction(()=>options.onHover?.(item));}
  const selector=(view:NonNullable<MapOptions['insets']>[number])=>JSON.stringify([view.featureIds?[...view.featureIds].sort():null,view.geoBounds??null,'geoPolygon'in view?view.geoPolygon:null]);
  let selectors=new Map((options.insets??[]).map(view=>[view.id,selector(view)]));
  function withLocalInsetCameras(nextData:PreparedMap,nextOptions:MapOptions):MapOptions{if(nextData!==data||!nextOptions.insets?.length)return nextOptions;return {...nextOptions,insets:nextOptions.insets.map(view=>{if(view.camera!==undefined)return view;const previous=frame.insets.find(inset=>inset.id===view.id);if(!previous||selectors.get(view.id)!==selector(view))return view;let same=false;try{same=createProjection(view.projection??nextOptions.projection??'equalEarth').key===previous.frame.projectionModel.key;}catch{return view;}return same?{...view,camera:constrainCamera(previous.frame.camera,view.zoomLimits??nextOptions.zoomLimits??[.5,64])}:view;})};}
  function commit(nextData:PreparedMap,nextOptions:MapOptions,planningOptions:MapOptions=nextOptions,retainView=false):MapResult<MapFrame>{if(destroyed)return invalid('Map was destroyed.');const previousFrame=frame,previousData=data,previousOptions=options,originRevision=revision;const checkedLabels=validateWebMapOptions(planningOptions);if(checkedLabels.status==='invalid')return checkedLabels;const ownLabels=prepareMapLabelOptions(nextOptions.labels),ownPlanning=planningOptions===nextOptions?ownLabels:prepareMapLabelOptions(planningOptions.labels);if(ownLabels.status==='invalid')return ownLabels;if(ownPlanning.status==='invalid')return ownPlanning;let accepted:MapOptions,planning:MapOptions;try{accepted=snapshotOptions({...nextOptions,labels:ownLabels.value});if(planningOptions===nextOptions)planning=accepted;else{const input={...planningOptions,labels:ownPlanning.value} as Record<string,unknown>;for(const key of Object.keys(nextOptions))if(input[key]===(nextOptions as Record<string,unknown>)[key])input[key]=(accepted as Record<string,unknown>)[key];planning=snapshotOptions(input as MapOptions);}}catch{return invalid('Unable to snapshot map options.');}const width=Math.max(64,host.clientWidth||800);
    const next=retainView
      ?planWebMapUpdate(nextData,planning,width,{
        main:planning.camera===undefined?previousFrame:undefined,
        insets:new Map(previousFrame.insets.filter(inset=>planning.insets?.some(view=>view.id===inset.id&&view.camera===undefined&&selectors.get(view.id)===selector(view))).map(inset=>[inset.id,inset.frame])),
      })
      :planWebMap(nextData,withLocalInsetCameras(nextData,planning),width);if(next.status==='invalid')return next;const allocated=surfacePlan(next.value,planning);if(allocated.status==='invalid')return allocated;const retainSelection=nextData===data||retainView&&previousData.coordinateSpace===nextData.coordinateSpace;
    const nextSelected=planningOptions.selectedId!==undefined?planningOptions.selectedId:retainSelection?selected:null;
    const nextSelectedArea=planningOptions.selectedArea!==undefined?planningOptions.selectedArea:retainSelection?selectedArea:null;
    const drawingPlan=prepareDrawing(next.value,planning,nextSelected,nextSelectedArea);if(drawingPlan.status==='invalid')return drawingPlan;if(destroyed||revision!==originRevision){drawingPlan.value.discard();return invalid('Map changed during label planning.');}revision++;if(nextData!==data){hoveredItem=undefined;itemPaint.setHover(undefined);cursorIndex=-1;pointCursor=-1;if(planningOptions.selectedId===undefined)selected=nextSelected;if(planningOptions.selectedArea===undefined)selectedArea=nextSelectedArea;}if(nextData!==data||previousOptions.interaction!==undefined&&accepted.interaction===undefined){cursorLease.release();cursorActive=false;cursorTarget=undefined;}if(previousOptions.interaction!==accepted.interaction){pointCursor=-1;cursorIndex=-1;}data=nextData;options=accepted;selectors=new Map((options.insets??[]).map(view=>[view.id,selector(view)]));frame=next.value;if(planningOptions.selectedArea!==undefined)selectedArea=options.selectedArea!==undefined?options.selectedArea:planningOptions.selectedArea===null?null:Object.freeze({...planningOptions.selectedArea});else if(selectedArea&&!getAreaFeature(frame,selectedArea.layerId,selectedArea.featureId))selectedArea=null;if(planningOptions.selectedId!==undefined)selected=planningOptions.selectedId;else if(selected&&!getMapFeature(frame,selected))selected=null;insight?.hide();const changed:('map'|'measurements'|'points'|'areas'|'tiles'|'routes'|'markers'|'raster')[]=[];if(previousData!==data)changed.push('map');for(const [key,label] of [['data','measurements'],['pointLayers','points'],['areaLayers','areas'],['tileLayers','tiles'],['routeLayers','routes'],['markers','markers'],['rasterLayers','raster']] as const)if(previousOptions[key]!==options[key])changed.push(label);if(changed.length)events.emit({type:'data',sourceChanged:previousData!==data,changed:Object.freeze(changed)});if(previousFrame.camera.zoom!==frame.camera.zoom||previousFrame.camera.panX!==frame.camera.panX||previousFrame.camera.panY!==frame.camera.panY)events.emit({type:'camera',viewId:'main',camera:frame.camera,applied:true});for(const inset of frame.insets){const prior=previousFrame.insets.find(view=>view.id===inset.id);if(prior&&(prior.frame.camera.zoom!==inset.frame.camera.zoom||prior.frame.camera.panX!==inset.frame.camera.panX||prior.frame.camera.panY!==inset.frame.camera.panY))events.emit({type:'camera',viewId:inset.id,camera:inset.frame.camera,applied:true});}if(previousFrame.width!==frame.width||previousFrame.height!==frame.height)events.emit({type:'resize',previous:Object.freeze({width:previousFrame.width,height:previousFrame.height}),size:Object.freeze({width:frame.width,height:frame.height})});paint(drawingPlan.value);
    const priorHidden=new Set(previousOptions.hiddenLayers??[]);
    const hidden=options.hiddenLayers??[];
    if(priorHidden.size!==new Set(hidden).size||hidden.some(id=>!priorHidden.has(id))){
      events.emit({type:'visibility',hiddenLayers:Object.freeze([...hidden])});
    }
    return {status:'ok',value:frame};
  }
  // Maintain an internal camera independently of whether an application controls it.
  let localCamera:MapCamera=frame.camera;
  function view(camera:MapCamera):MapResult<MapFrame>{return events.batch(()=>{if(destroyed)return invalid('Map was destroyed.');if(camera===undefined||camera===null)return invalid('Expected a camera.');const originRevision=revision,next=withMapCamera(frame,camera);if(next.status==='invalid')return next;const allocated=surfacePlan(next.value,options);if(allocated.status==='invalid')return allocated;const patterns=planMapPatterns(next.value,options.patterns);if(patterns.status==='invalid')return patterns;const appearance=planMapAppearance(next.value,options);if(appearance.status==='invalid')return appearance;const labels=planMapLabels(next.value,options);if(labels.status==='invalid')return labels;if(destroyed||revision!==originRevision)return invalid('Map changed during label planning.');const drawingPlan=prepareDrawing(next.value,options,selected,selectedArea);if(drawingPlan.status==='invalid')return drawingPlan;if(destroyed||revision!==originRevision){drawingPlan.value.discard();return invalid('Map changed during drawing preparation.');}if(options.camera===undefined){revision++;localCamera=next.value.camera;frame=next.value;insight?.hide();paint(drawingPlan.value);}else drawingPlan.value.discard();events.emit({type:'camera',viewId:'main',camera:Object.freeze({...camera}),applied:options.camera===undefined});options.onCameraChange?.(camera);return next;});}
  function refresh(){events.batch(()=>{
    if(options.preserveViewOnUpdate)updateMap(data,options);
    else commit(data,options,{...options,camera:options.camera??localCamera});
  });}
  function select(id:string|null,viewId?:string,user=false){return events.batch(()=>{if(destroyed||id!==null&&!getMapFeature(frame,id,viewId))return;const feature=id===null?undefined:getMapFeature(frame,id,viewId);revision++;if(options.selectedId===undefined)selected=id;const origin=data,callbackFrame=frame;callInteraction(()=>options.onSelect?.(feature));if(destroyed||frame!==callbackFrame||data!==origin||user&&!mapInteractionRule(options.interaction,id===null?undefined:{kind:'region'}).selection)return;live.textContent=feature?.name??'Selección borrada';paint();if(feature)insight?.show(regionItem(feature,viewId??feature.viewId??'main'),feature.anchor);else insight?.hide();events.emit({type:'selection',item:feature?regionItem(feature,viewId??feature.viewId??'main'):undefined,applied:options.selectedId===undefined});});}
  function selectArea(layerId:string,id:string|null,viewId?:string,user=false){return events.batch(()=>{if(destroyed)return;const hit=id===null?undefined:getAreaFeature(frame,layerId,id,viewId);if(id!==null&&!hit)return;revision++;if(options.selectedArea===undefined)selectedArea=hit?{layerId,featureId:hit.feature.id}:null;const origin=data,callbackFrame=frame;callInteraction(()=>options.onAreaSelect?.(hit));if(destroyed||frame!==callbackFrame||data!==origin||user&&!mapInteractionRule(options.interaction,{kind:'area',layerId}).selection)return;live.textContent=hit?.feature.name??'Selección borrada';paint();if(hit)insight?.show(regionItem(hit.feature,hit.viewId??'main',hit.layerId),hit.feature.anchor);else insight?.hide();events.emit({type:'selection',item:hit?regionItem(hit.feature,hit.viewId??'main',hit.layerId):undefined,applied:options.selectedArea===undefined});});}
  function viewInset(id:string,camera:MapCamera):MapResult<MapFrame>{return events.batch(()=>{if(destroyed)return invalid('Map was destroyed.');const originRevision=revision,result=withInsetCamera(frame,id,camera);if(result.status==='invalid')return result;const allocated=surfacePlan(result.value,options);if(allocated.status==='invalid')return allocated;const controlled=options.insets?.find(view=>view.id===id)?.camera!==undefined,patterns=planMapPatterns(result.value,options.patterns);if(patterns.status==='invalid')return patterns;const appearance=planMapAppearance(result.value,options);if(appearance.status==='invalid')return appearance;const labels=planMapLabels(result.value,options);if(labels.status==='invalid')return labels;if(destroyed||revision!==originRevision)return invalid('Map changed during label planning.');const drawingPlan=prepareDrawing(result.value,options,selected,selectedArea);if(drawingPlan.status==='invalid')return drawingPlan;if(destroyed||revision!==originRevision){drawingPlan.value.discard();return invalid('Map changed during drawing preparation.');}if(!controlled){revision++;frame=result.value;insight?.hide();paint(drawingPlan.value);}else drawingPlan.value.discard();events.emit({type:'camera',viewId:id,camera:Object.freeze({...camera}),applied:!controlled});options.onInsetCameraChange?.(id,camera);return result;});}
  function zoom(factor:number,anchor?:XY,viewId='main'){const current=getMapView(frame,viewId);if(!current)return;if(viewId==='main'){view(zoomCamera(frame,factor,anchor));return;}const inset=frame.insets.find(view=>view.id===viewId)!,scale=(inset.bounds.right-inset.bounds.left)/current.width,point=anchor?{x:(anchor.x-inset.bounds.left)/scale,y:(anchor.y-inset.bounds.top)/scale}:undefined;viewInset(viewId,zoomCamera(current,factor,point));}
  function reset(viewId='main'){const current=getMapView(frame,viewId);if(!current)return;if(viewId==='main')view(homeCamera());else viewInset(viewId,homeCamera(current.cameraLimits));}
  function setInsetView(id:string,center:Position,zoom?:number):MapResult<MapCamera>{const current=getMapView(frame,id);if(!current||id==='main')return invalid('Inset does not exist.');const result=cameraForView(current,center,zoom);if(result.status==='ok'){const changed=viewInset(id,result.value);if(changed.status==='invalid')return changed;}return result;}
  function focus(id:string,viewId?:string,user=false){const context=viewId??(getMapFeature(frame,id,'main')?.bounds?'main':frame.insets.find(view=>getMapFeature(view.frame,id)?.bounds)?.id??'main'),current=getMapView(frame,context);if(!current)return;const camera=fitFeatureCamera(current,id);if(camera){if(context==='main')view(camera);else viewInset(context,camera);}select(id,context,user);}

  const homeCamera=(limits:readonly [number,number]=frame.cameraLimits):MapCamera=>({zoom:Math.max(limits[0],Math.min(limits[1],1)),panX:0,panY:0});
  const constrainCamera=(camera:MapCamera,limits:readonly [number,number]):MapCamera=>{const zoom=Math.max(limits[0],Math.min(limits[1],camera.zoom)),ratio=zoom/camera.zoom;return {zoom,panX:camera.panX*ratio,panY:camera.panY*ratio};};
  const icons=[['Acercar','+'],['Alejar','−'],['Restablecer vista','↺']] as const;
  for(const [i,[label,symbol]] of icons.entries()){const button=document.createElement('button');button.type='button';button.setAttribute('aria-label',label);button.title=label;button.textContent=symbol;button.style.cssText='width:44px;height:44px;border:1px solid #dbe2ed;background:white;color:#334155;border-radius:7px;font-size:20px;cursor:pointer;box-shadow:0 2px 6px #0f172a08';listen(button,'click',()=>{const settings=resolveMapNavigation(options.navigation);if(settings.status==='ok'){const factor=settings.value.zoomFactor;i===2?view(homeCamera()):zoom(i===0?factor:1/factor);}});controls.append(button);}
  const drawingBounds=()=>{const b=drawing.querySelector('svg')!.getBoundingClientRect();return b.width>0&&b.height>0?b:drawing.getBoundingClientRect();};
  insight=mapTooltip(tooltip,viewport,()=>frame,()=>options,drawingBounds,number,()=>!destroyed);
  const local=(event:{clientX:number;clientY:number})=>{const b=drawingBounds();return {x:(event.clientX-b.left)*frame.width/(b.width||frame.width),y:(event.clientY-b.top)*frame.height/(b.height||frame.height)};};
  const domView=(event:Event)=>(event.target as Element)?.closest?.('[data-map-inset]')?.getAttribute('data-map-inset')??'main';
  const eventView=(event:Event)=>{const e=event as MouseEvent;if(Number.isFinite(e.clientX)&&Number.isFinite(e.clientY)){const p=local(e);return mapInsetAt(frame,p.x,p.y)?.id??'main';}return domView(event);};
  function syncInsetGestures(){const nodes=new Map([...drawing.querySelectorAll<HTMLElement>('[data-map-inset]')].map(node=>[node.getAttribute('data-map-inset')!,node]));for(const [id,entry] of insetGestures)if(nodes.get(id)!==entry.node){entry.gesture.destroy();if(entry.gesture.consumeClick())insetSuppressedUntil=Date.now()+650;insetGestures.delete(id);}for(const [id,node] of nodes)if(!insetGestures.has(id)){const initial=frame.insets.find(view=>view.id===id)!.frame;const gesture=mapGestures(node,()=>({frame:frame.insets.find(view=>view.id===id)?.frame??initial,touchEnabled:options.touchInteraction!=='page'}),camera=>viewInset(id,camera),()=>{pointHover.clear();itemPaint.setHover(undefined);colorLegends.clearIndicator();insight?.hide();},()=>true,()=>viewTargets.get(id)?.canvases??[],undefined,()=>mapViewGestureGeometry(viewTargets.get(id)));insetGestures.set(id,{node,gesture});}}
  const consumedClick=()=>!!(Date.now()<insetSuppressedUntil||gestures?.consumeClick()||[...insetGestures.values()].some(entry=>entry.gesture.consumeClick()));
  const activeGesture=()=>!!(gestures?.active()||[...insetGestures.values()].some(entry=>entry.gesture.active()));
  const featureTarget=(event:Event)=>{const target=event.target as Element;return target?.closest?.('[data-feature]')?.getAttribute('data-feature');};
  let cursorIndex=-1,pointCursor=-1,pointCursorView='main';
  const pointTarget=(event:Event):PlannedPoint|undefined=>{
    const target=(event.target as Element).closest?.('[data-point]');
    if(target)return getMapPoint(frame,target.getAttribute('data-layer')!,target.getAttribute('data-point')!,domView(event));
    const e=event as MouseEvent;if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;
    const p=local(e);return hitTestPoint(frame,p.x,p.y);
  };
  const routeTarget=(event:Event):PlannedRoute|undefined=>{const target=(event.target as Element).closest?.('[data-route]');if(target)return getMapRoute(frame,target.getAttribute('data-layer')!,target.getAttribute('data-route')!,domView(event));const e=event as MouseEvent;if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;const p=local(e);return hitTestRoute(frame,p.x,p.y);};
  const areaTarget=(event:Event):AreaHit|undefined=>{const target=(event.target as Element).closest?.('[data-area]');if(target){const layerId=target.closest('[data-area-layer]')?.getAttribute('data-area-layer');return layerId?getAreaFeature(frame,layerId,target.getAttribute('data-area')!,domView(event)):undefined;}const e=event as MouseEvent;if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;const p=local(e);return hitTestArea(frame,p.x,p.y);};
  const tileTarget=(event:Event):TilePoint|undefined=>{const target=(event.target as Element).closest?.('[data-tile]');if(target){const layerId=target.closest('[data-tile-layer]')?.getAttribute('data-tile-layer');return layerId?getTilePoint(frame,layerId,target.getAttribute('data-tile')!):undefined;}const e=event as MouseEvent;if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;const p=local(e);return hitTestTile(frame,p.x,p.y);};
  function activateTile(layerId:string,id:string,user=false){if(destroyed)return;const tile=getTilePoint(frame,layerId,id);if(tile){const origin=data,callbackFrame=frame;callInteraction(()=>options.onTileSelect?.(tile));if(destroyed||frame!==callbackFrame||data!==origin||user&&!mapInteractionRule(options.interaction,{kind:'tile',layerId}).selection)return;live.textContent=tile.name+' · '+number(tile.value);events.emit({type:'selection',item:tileItem(tile),applied:false});}}
  function activatePoint(point:PlannedPoint){
    const origin=data;live.textContent=point.name+(point.value===null?'':' · '+number(point.value));
    if(point.count>1){const callbackFrame=frame,allowed=callInteraction(()=>options.onClusterSelect?.(point),false);if(destroyed||frame!==callbackFrame||!mapInteractionRule(options.interaction,{kind:'cluster',layerId:point.layerId}).selection)return;if(allowed!==false&&options.clusterZoom!==false){const current=getMapView(frame,point.viewId)??frame,bounds=getClusterBounds(current,point.layerId,point.id),camera=bounds?fitMapBounds(current,bounds,{padding:Math.min(40,current.width/3,current.height/3)}):undefined;if(camera?.status==='ok'){if(point.viewId)viewInset(point.viewId,camera.value);else view(camera.value);}else zoom(2,{x:point.x,y:point.y},point.viewId);}}else{const callbackFrame=frame;callInteraction(()=>options.onPointSelect?.(point));if(destroyed||frame!==callbackFrame)return;}if(destroyed||data!==origin||!mapInteractionRule(options.interaction,{kind:point.count>1?'cluster':'point',layerId:point.layerId}).selection)return;events.emit({type:'selection',item:pointItem(point,getMapView(frame,point.viewId)?.pointLayers.find(layer=>layer.id===point.layerId)?.type,point.viewId??'main',options),applied:false});
  }
  const itemAnchor=(context:MapItemContext):XY|undefined=>context.kind==='point'||context.kind==='bubble'||context.kind==='cluster'?context.point:context.kind==='route'?routeAnchor(context.route):context.kind==='tile'?context.tile:context.kind==='marker'?context.marker:'feature'in context?context.feature.anchor:undefined;
  function inspectRaw(event:Event):{context:MapItemContext;anchor:XY|undefined}|undefined {
    if(options.interaction?.tracking===false)return;
    const pointer=event as MouseEvent;if(event.type!=='keydown'&&Number.isFinite(pointer.clientX)&&Number.isFinite(pointer.clientY)&&!(pointer.detail===0&&pointer.clientX===0&&pointer.clientY===0)){const pixel=local(pointer),result=queryInteractionItems(frame,pixel.x,pixel.y,{maxItems:1},options.interaction,'tracking'),raw=result.status==='ok'?result.value.items[0]:undefined;if(!raw)return;const context=originalItemContext(raw,options);return {context,anchor:itemAnchor(context)};}
    const point=pointTarget(event);if(point){const type=getMapView(frame,point.viewId)?.pointLayers.find(layer=>layer.id===point.layerId)?.type??'point';return {context:pointItem(point,type,point.viewId??'main',options),anchor:point};}
    const route=routeTarget(event);if(route)return {context:routeItem(route,route.viewId??'main',options),anchor:routeAnchor(route)};
    const tile=tileTarget(event);if(tile)return {context:tileItem(tile),anchor:tile};
    const area=areaTarget(event);if(area)return {context:regionItem(area.feature,area.viewId??'main',area.layerId),anchor:area.feature.anchor};
    const viewId=domView(event),markerId=(event.target as Element).closest?.('[data-marker]')?.getAttribute('data-marker'),marker=markerId?getMapView(frame,viewId)?.markers.find(item=>item.id===markerId):undefined;
    if(marker){const placed=Object.freeze({...marker,...mapViewPixel(frame,viewId,marker)});return {context:markerItem(placed,viewId),anchor:placed};}
    const id=featureTarget(event),feature=id?getMapFeature(frame,id,viewId):undefined;return feature?{context:regionItem(feature,viewId),anchor:feature.anchor}:undefined;
  }
  function inspect(event:Event,original=inspectRaw(event),passThrough=false):{context:MapItemContext;anchor:XY|undefined}|undefined {
    if(options.interaction?.tracking===false)return;
    if(!original&&!passThrough||original&&mapInteractionRule(options.interaction,original.context).tracking)return original;
    const e=event as MouseEvent;if(!Number.isFinite(e.clientX)||!Number.isFinite(e.clientY))return;const p=local(e),result=queryInteractionItems(frame,p.x,p.y,{maxItems:2},options.interaction,'tracking');if(result.status==='invalid')return;
    const raw=result.value.items[0];if(!raw)return;const context=originalItemContext(raw,options);return {context,anchor:itemAnchor(context)};
  }
  function activateItem(context:MapItemContext){
    if(destroyed||!mapInteractionRule(options.interaction,context).selection)return;
    if(context.kind==='point'||context.kind==='bubble'||context.kind==='cluster')activatePoint(context.point);
    else if(context.kind==='route'){const origin=data,callbackFrame=frame;callInteraction(()=>options.onRouteSelect?.(context.route));if(destroyed||frame!==callbackFrame||data!==origin||!mapInteractionRule(options.interaction,context).selection)return;events.emit({type:'selection',item:context,applied:false});live.textContent=context.name;}
    else if(context.kind==='tile')activateTile(context.layerId!,context.id,true);
    else if(context.kind==='area')selectArea(context.layerId!,context.id,context.viewId,true);
    else if(context.kind==='marker'){const origin=data,callbackFrame=frame;callInteraction(()=>options.onMarkerSelect?.(context.id));if(destroyed||frame!==callbackFrame||data!==origin||!mapInteractionRule(options.interaction,context).selection)return;events.emit({type:'selection',item:context,applied:false});}
    else select(context.id,context.viewId,true);
  }
  function resolveItem(reference:MapItemReference,viewId:string):MapItemContext|undefined{
    const current=getMapView(frame,viewId);
    if(!current)return;
    const {kind,id}=reference;
    if(kind==='region'){
      const feature=getMapFeature(frame,id,viewId);
      return feature?.bounds?regionItem(feature,viewId):undefined;
    }
    if(kind==='marker'){
      const marker=current.markers.find(marker=>marker.id===id);
      return marker?markerItem(Object.freeze({...marker,...mapViewPixel(frame,viewId,marker)}),viewId):undefined;
    }
    if(!('layerId' in reference))return;
    const {layerId}=reference;
    if(kind==='area'){
      const hit=getAreaFeature(frame,layerId,id,viewId);
      return hit?.feature.bounds?regionItem(hit.feature,viewId,layerId):undefined;
    }
    if(kind==='tile'){
      const tile=viewId==='main'?getTilePoint(frame,layerId,id):undefined;
      return tile?tileItem(tile,viewId):undefined;
    }
    if(kind==='route'){
      const route=getMapRoute(frame,layerId,id,viewId);
      return route&&(route.lines.length||route.curves.length)?routeItem(route,viewId,options):undefined;
    }
    if(kind==='point'||kind==='bubble'||kind==='cluster'){
      const layer=current.pointLayers.find(source=>source.id===layerId);
      if(!layer)return;
      const point=getMapPoint(frame,layerId,id,viewId);
      if(!point||point.radius<=0)return;
      const item=pointItem(point,layer.type,viewId,options);
      return item.kind===kind?item:undefined;
    }
  }
  function activateReference(reference:MapItemReference):MapResult<MapItemContext>{
    if(destroyed)return invalid('Map was destroyed.');
    if(!reference||typeof reference!=='object'||typeof reference.id!=='string'){
      return invalid('Expected an original entity reference.');
    }
    const views=reference.viewId===undefined?['main',...frame.insets.map(view=>view.id)]:[reference.viewId];
    for(const view of views){
      const item=resolveItem(reference,view);
      if(!item)continue;
      if(!mapInteractionRule(options.interaction,item).selection)return invalid('Entity activation is disabled.');
      activateItem(item);
      return {status:'ok',value:item};
    }
    return invalid('Entity is not part of the current visible scene.');
  }
  function emitPointer(event:Event,action:'move'|'activate'|'leave',item?:MapItemContext){
    if(!events.interested('pointer'))return;
    const input=event as PointerEvent;
    const synthetic=action==='activate'&&input.detail===0&&input.clientX===0&&input.clientY===0;
    const valid=action!=='leave'&&!synthetic&&Number.isFinite(input.clientX)&&Number.isFinite(input.clientY);
    const pixel=valid?Object.freeze(local(input)):undefined;
    const viewId=pixel?(mapInsetAt(frame,pixel.x,pixel.y)?.id??'main'):domView(event);
    const sourceCoordinate=pixel?pixelToSourceCoordinate(frame,pixel.x,pixel.y,viewId):undefined;
    const projected=pixel?pixelToProjected(frame,pixel.x,pixel.y,viewId):undefined;
    const original=sourceCoordinate?Object.freeze([...sourceCoordinate]) as Position:undefined;
    events.emit({
      type:'pointer',action,viewId,pixel,sourceCoordinate:original,
      coordinate:frame.coordinateSpace==='geographic'?original:undefined,
      projected:projected?Object.freeze([...projected]) as Position:undefined,
      item,pointerType:input.pointerType||'mouse',
    });
  }
  const annotationTarget=(event:Event)=>{const node=(event.target as Element)?.closest?.('[data-annotation]');if(!node)return;const scene=getMapAnnotations(frame,options);return scene.status==='ok'?scene.value.items.find(item=>item.id===node.getAttribute('data-annotation')&&item.layerId===node.getAttribute('data-annotation-layer')&&item.viewId===node.getAttribute('data-annotation-view')):undefined;};
  listen(drawing,'click',event=>{
    if(consumedClick())return;const annotation=annotationTarget(event);if(annotation&&mapInteractionRule(options.interaction,{kind:'annotation',layerId:annotation.layerId}).tracking){if(mapInteractionRule(options.interaction,{kind:'annotation',layerId:annotation.layerId}).selection){callInteraction(()=>options.onAnnotationSelect?.(annotation));live.textContent=annotation.name;}insight?.hide();return;}const original=inspectRaw(event),detail=inspect(event,original,!!annotation),origin=frame,originData=data;
    updateHover(detail?.context);if(destroyed||frame!==origin)return;emitPointer(event,'activate',detail?.context);if(destroyed||frame!==origin)return;if(detail){const context=detail.context;activateItem(context);if(destroyed||frame!==origin||data!==originData)return;
      if((options.tooltip?.touch!==false||!(lastPointerTouch||(event as PointerEvent).pointerType==='touch'))&&context.kind!=='cluster')insight?.show(context,detail.anchor,undefined,event.target as Element,Number.isFinite((event as MouseEvent).clientX)&&Number.isFinite((event as MouseEvent).clientY)?local(event as MouseEvent):undefined);else insight?.hide();
    }else{if(!original&&!annotation&&mapInteractionRule(options.interaction).selection)select(null,undefined,true);insight?.hide();}
  });
  listen(drawing,'dblclick',event=>{if(consumedClick())return;const settings=resolveMapNavigation(options.navigation);if(settings.status==='invalid'||settings.value.doubleClick===false)return;const e=event as MouseEvent;e.preventDefault();const id=featureTarget(e),viewId=eventView(event);if(id&&settings.value.doubleClick==='feature'&&mapInteractionRule(options.interaction,{kind:'region'}).selection)focus(id,viewId,true);else zoom(2,local(e),viewId);});
  listen(drawing,'pointermove',event=>{const e=event as PointerEvent;if(activeGesture()||e.pointerType==='touch')return;const annotation=annotationTarget(event);if(annotation&&mapInteractionRule(options.interaction,{kind:'annotation',layerId:annotation.layerId}).tracking){updateHover(undefined);setCursor({kind:'annotation',layerId:annotation.layerId},options.onAnnotationSelect&&mapInteractionRule(options.interaction,{kind:'annotation',layerId:annotation.layerId}).selection?'pointer':'grab');insight?.hide();return;}const detail=inspect(event,undefined,!!annotation),origin=frame;updateHover(detail?.context);if(destroyed||frame!==origin)return;emitPointer(event,'move',detail?.context);if(destroyed||frame!==origin)return;setCursor(detail?.context,detail?'pointer':'grab');if(detail||options.tooltip?.shared)insight?.hover(detail?.context,detail?.anchor,{x:e.clientX,y:e.clientY},event.target as Element,local(e));else insight?.leave(undefined,true);});
  listen(drawing,'focusin',event=>{if(annotationTarget(event)){pointHover.clear();itemPaint.setHover(undefined);pointCursor=-1;insight?.hide();return;}const detail=inspect(event),origin=frame;updateHover(detail?.context);if(!destroyed&&frame===origin&&detail)insight?.show(detail.context,detail.anchor,undefined,event.target as Element);});
  listen(drawing,'focusout',()=>{updateHover(undefined);insight?.hide();});
  listen(tooltip,'pointerenter',()=>insight?.contact(true));
  listen(tooltip,'pointerleave',event=>{const target=(event as PointerEvent).relatedTarget as Node|null;insight?.contact(false,!!target&&typeof target.nodeType==='number'&&viewport.contains(target));});
  listen(drawing,'pointerleave',event=>{updateHover(undefined);if((event as PointerEvent).pointerType==='touch')insight?.hide();else insight?.leave((event as PointerEvent).relatedTarget);if(cursorActive)setCursor(undefined,'grab');emitPointer(event,'leave');});
  listen(drawing,'pointerdown',event=>{insetSuppressedUntil=0;lastPointerTouch=(event as PointerEvent).pointerType==='touch';});
  gestures=mapGestures(drawing,()=>({frame,touchEnabled:options.touchInteraction!=='page'}),view,()=>{pointHover.clear();itemPaint.setHover(undefined);colorLegends.clearIndicator();insight?.hide();},event=>domView(event)==='main',()=>viewTargets.get('main')?.canvases??[],drawingBounds,()=>mapViewGestureGeometry(viewTargets.get('main')));
  listen(drawing,'wheel',event=>{const e=event as WheelEvent;if(options.wheel===false||options.wheel!=='always'&&!e.ctrlKey&&!e.metaKey)return;const settings=resolveMapNavigation(options.navigation);if(settings.status==='invalid'||!Number.isFinite(e.deltaY)||!e.deltaY)return;e.preventDefault();const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?frame.height:1),factor=Math.exp(Math.max(-Math.log(8),Math.min(Math.log(8),-delta*settings.value.wheelSensitivity)));zoom(factor,local(e),eventView(event));},{passive:false});
  const pointAtCursor=(index:number,viewId=pointCursorView):PlannedPoint|undefined=>{const current=getMapView(frame,viewId);if(!current)return;for(const layer of current.pointLayers){if(!mapInteractionRule(options.interaction,{kind:layer.type,layerId:layer.id}).tracking)continue;if(index<layer.drawCount){const p=getVisiblePointAt(layer,index);if(!p||viewId==='main')return p;const inset=frame.insets.find(view=>view.id===viewId)!,scale=(inset.bounds.right-inset.bounds.left)/current.width;return Object.freeze({...p,...mapViewPixel(frame,viewId,p),viewId,radius:p.radius*scale,strokeWidth:p.strokeWidth*scale});}index-=layer.drawCount;}return;};
  listen(drawing,'keydown',event=>{const e=event as KeyboardEvent,viewId=domView(event),current=getMapView(frame,viewId)??frame;const annotation=annotationTarget(event);if(annotation&&(e.key==='Enter'||e.key===' ')){e.preventDefault();if(mapInteractionRule(options.interaction,{kind:'annotation',layerId:annotation.layerId}).selection){callInteraction(()=>options.onAnnotationSelect?.(annotation));live.textContent=annotation.name;}return;}
    if(e.key==='['||e.key===']'){e.preventDefault();const count=current.pointLayers.reduce((sum,layer)=>sum+(mapInteractionRule(options.interaction,{kind:layer.type,layerId:layer.id}).tracking?layer.drawCount:0),0);if(count){cursorIndex=-1;if(pointCursorView!==viewId){pointCursor=-1;pointCursorView=viewId;}pointCursor=pointCursor<0?(e.key===']'?0:count-1):(pointCursor+(e.key===']'?1:-1)+count)%count;const p=pointAtCursor(pointCursor)!,item=pointItem(p,current.pointLayers.find(layer=>layer.id===p.layerId)?.type,viewId,options);const origin=frame;updateHover(item);if(destroyed||frame!==origin)return;live.textContent=p.name+' · '+number(p.value);insight?.show(item,p,undefined,drawing);}return;}
    if(e.key==='Enter'&&pointCursor>=0){const p=pointAtCursor(pointCursor);if(p){e.preventDefault();activateItem(pointItem(p,current.pointLayers.find(layer=>layer.id===p.layerId)?.type,viewId,options));return;}}
    if(e.key==='Enter'||e.key===' '){const detail=inspect(event);if(detail){e.preventDefault();activateItem(detail.context);return;}if(inspectRaw(event)){e.preventDefault();return;}}
    const settings=resolveMapNavigation(options.navigation);if(settings.status==='invalid')return;const navigation=settings.value;
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)&&(navigation.keyboardPan==='always'||navigation.keyboardPan==='shift'&&e.shiftKey)){e.preventDefault();const step=navigation.panStep,camera={...current.camera,panX:current.camera.panX+(e.key==='ArrowLeft'?step:e.key==='ArrowRight'?-step:0),panY:current.camera.panY+(e.key==='ArrowUp'?step:e.key==='ArrowDown'?-step:0)};if(viewId==='main')view(camera);else viewInset(viewId,camera);return;}
    if(e.key==='+'||e.key==='='){e.preventDefault();zoom(navigation.zoomFactor,undefined,viewId);}else if(e.key==='-'){e.preventDefault();zoom(1/navigation.zoomFactor,undefined,viewId);}else if(e.key==='0'){e.preventDefault();reset(viewId);}else if(e.key==='Escape'){pointHover.clear();itemPaint.setHover(undefined);colorLegends.clearIndicator();if(mapInteractionRule(options.interaction).selection)select(null,undefined,true);insight?.hide();}else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)){e.preventDefault();pointCursor=-1;if(!mapInteractionRule(options.interaction,{kind:'region'}).selection)return;const count=current.baseFeatures.length;if(!count)return;cursorIndex=e.key==='Home'?0:e.key==='End'?count-1:(cursorIndex+(e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:1)+count)%count;select(current.baseFeatures[cursorIndex]!.id,viewId,true);}else if(e.key==='Enter'&&cursorIndex>=0&&mapInteractionRule(options.interaction,{kind:'region'}).selection)select(current.baseFeatures[cursorIndex]!.id,viewId,true);
  });
  listen(legend,'change',event=>{const input=event.target as HTMLInputElement,id=input.getAttribute('data-layer-toggle');if(id)controller.setLayerVisibility(id,input.checked);});
  listen(colorLegend,'click',event=>{const target=(event.target as Element).closest?.<HTMLButtonElement>('[data-color-class]');if(target&&!target.disabled){changeColorClass(target.getAttribute('data-color-legend-id')!,Number(target.getAttribute('data-color-class')),target.getAttribute('aria-pressed')!=='true',true);return;}const button=(event.target as Element).closest?.<HTMLButtonElement>('[data-color-page]');if(button&&!button.disabled){const id=button.getAttribute('data-color-legend-id')!;controller.setColorLegendPage(id,Number(button.getAttribute('data-color-page')));}});
  const Observer=window.ResizeObserver;const observer=Observer?new Observer(()=>{if(!destroyed)refresh();}):undefined;observer?.observe(host);
  function exportDrawing(mode:'vector'|'bitmap'):string{
      const imageResources=options.pointImages;let ready:ReturnType<typeof pointImageExportReady>;try{ready=pointImageExportReady(frame,imageResources,options);}catch(error){const diagnostic=imageDiagnostic(error);throw new MapRenderError(diagnostic.code,diagnostic.message,diagnostic.path);}if(ready.status==='invalid')throw new MapRenderError(ready.diagnostic.code,ready.diagnostic.message,ready.diagnostic.path);const imageRevision=ready.value.revision;
      const checkImageRevision=()=>{if(options.pointImages!==imageResources||(imageResources?.getState().revision??0)!==imageRevision)throw new MapRenderError('POINT_IMAGE_STORE_CHANGED','Image resources changed during map export.','pointImages');};
      const exportOwners=exportRevision,exportFrame=frame,exportSelected=selected,exportArea=selectedArea,namespace=svgNamespace(),views=new Map([['main',exportFrame] as const,...exportFrame.insets.map(view=>[view.id,view.frame] as const)]),targets=new Map([...views].map(([id,view])=>[id,new Set(view.stack.map(entry=>mapTargetKey(entry.target)))])),fragments=new Map<string,string[]>(),replaced=new Set<string>();let total=0,index=0;
      const add=(marker:string,value:string)=>{const previous=fragments.get(marker);if(previous)previous.push(value);else fragments.set(marker,[value]);};
      const omission=new Map<string,ReadonlySet<string>>();
      if(mode==='bitmap'){
        for(const [id]of views){const outputs=getMapViewTargets(root,id)?.pointOutputs??[];omission.set(id,new Set(outputs.flatMap(output=>output.layerIds)));for(const entry of exportLayers.values()){const settings=entry.settings;if(settings.viewId!==id||settings.target?.kind!=='point')continue;const output=outputs.find(output=>output.layerIds.includes(settings.target!.kind==='point'?settings.target!.layerId:''));if(output){const position=output.layerIds.indexOf(settings.target.layerId),edge=settings.placement==='before'?0:output.layerIds.length-1;if(position!==edge)throw new MapRenderError('POINT_BITMAP_SLOT_UNSUPPORTED','A relative point-layer export requires a separate accepted point batch.','exportSvg');}}}
        const captured=snapshotPointBitmaps(root,exportFrame,{stableItemStates:true,isCurrent:()=>{checkImageRevision();return !destroyed&&frame===exportFrame&&selected===exportSelected&&selectedArea===exportArea&&exportOwners===exportRevision;}});if(captured.status==='invalid')throw new MapRenderError(captured.diagnostic.code,captured.diagnostic.message,captured.diagnostic.path);for(const fragment of captured.value)add(mapSlotExportMarker(fragment.viewId,fragment.target,fragment.placement),fragment.svg);
      }
      let svg=withStableItemPaint(exportFrame,()=>serializeMapSvg(exportFrame,options,selected,true,selectedArea,namespace,true,mode==='bitmap'?omission:undefined));
      for(const entry of [...exportLayers.values()]){
        const settings=entry.settings,view=views.get(settings.viewId);if(settings.position!=='overlay'&&!view||settings.target&&!targets.get(settings.viewId)?.has(mapTargetKey(settings.target)))continue;
        if(settings.position==='geometry'&&settings.replaceAreaLayer!==undefined&&!view!.areaLayers.some(layer=>layer.id===settings.replaceAreaLayer))continue;
        const result=entry.serialize(exportFrame,namespace+'-extension-'+index++);checkImageRevision();if(destroyed||frame!==exportFrame||selected!==exportSelected||selectedArea!==exportArea||exportOwners!==exportRevision)throw new MapRenderError('MAP_EXPORT_MUTATED','Map changed during export.','exportSvg');
        if(!result||result.status!=='ok'||typeof result.value!=='string')throw new MapRenderError(result&&result.status==='invalid'?result.diagnostic.code:'INVALID_EXPORT_FRAGMENT',result&&result.status==='invalid'?result.diagnostic.message:'Invalid map export layer result.','exportSvg');
        total+=result.value.length;if(total>32_000_000)throw new MapRenderError('SVG_EXPORT_BUDGET','Map export extensions exceed the character budget.','exportSvg');if(!result.value)continue;
        if(settings.position==='geometry'){
          if(settings.target){const transform=mapSlotPixelTransform(view!,settings.target),fragment=transform?'<g transform="'+transform+'">'+result.value+'</g>':result.value;add(mapSlotExportMarker(settings.viewId,settings.target,settings.placement),fragment);}else add(mapViewExportMarker(settings.viewId),result.value);
          if(settings.replaceAreaLayer!==undefined)replaced.add(JSON.stringify([escapeXml(settings.replaceAreaLayer),escapeXml(settings.viewId)]));
        }else if(settings.position==='screen'||settings.position==='foreground')add(mapViewExportMarker(settings.viewId,settings.position),result.value);else add('<!--neural-map-export-layers-->',result.value);
      }
      checkImageRevision();
      if(destroyed||frame!==exportFrame||selected!==exportSelected||selectedArea!==exportArea||exportOwners!==exportRevision)throw new MapRenderError('MAP_EXPORT_MUTATED','Map changed during export.','exportSvg');
      if(replaced.size)svg=svg.replace(/<g data-area-layer="([^"]*)" data-area-view="([^"]*)"/g,(match,layer:string,view:string)=>replaced.has(JSON.stringify([layer,view]))?match+' display="none"':match);
      const output=new SvgBuilder(),markers=/<!--neural-map-(?:view-(?:(?:screen|foreground)-)?export-[0-9a-f]+|slot-export-[0-9a-f]+-[0-9a-f]+-(?:before|after)|export-layers)-->/g;let cursor=0;
      for(const match of svg.matchAll(markers)){output.append(svg.slice(cursor,match.index));for(const fragment of fragments.get(match[0])??[])output.append(fragment);cursor=match.index!+match[0].length;}output.append(svg.slice(cursor));return output.finish();
  }
  function changeColorClass(legendId:string,classIndex:number,visible:boolean,proposal=false):MapResult<MapFrame>{
    if(destroyed)return invalid('Map was destroyed.');const origin=frame,accepted=options,scene=getColorLegends(frame,options);if(scene.status==='invalid')return scene;
    if(destroyed||frame!==origin||options!==accepted)return invalid('Map changed while resolving its color legend.');
    const panel=scene.value.panels.find(panel=>panel.id===legendId);if(!panel||!Number.isInteger(classIndex)||classIndex<0||classIndex>=panel.classCount||typeof visible!=='boolean')return invalid('Expected an existing class legend, class index and boolean visibility.');
    if(visible===!panel.hiddenClasses.includes(classIndex))return {status:'ok',value:frame};
    const state=colorClassVisibilityOptions(options,panel,classIndex,visible),notify=options.onColorClassVisibilityChange;
    if(proposal&&panel.classToggle==='controlled'){const event=Object.freeze({legendId,context:panel.context,classIndex,visible,...state,applied:false});callInteraction(()=>notify?.(event));return {status:'ok',value:frame};}
    const result=controller.updateOptions({hiddenColorClasses:state.hiddenClasses});if(result.status==='ok'&&!destroyed){const event=Object.freeze({legendId,context:panel.context,classIndex,visible,...state,applied:true});callInteraction(()=>notify?.(event));live.textContent=(visible?'Clase mostrada: ':'Clase oculta: ')+panel.title+' · '+(classIndex+1);}return result;
  }
  function compatibleProjection(nextData:PreparedMap,next:MapOptions):boolean{
    if(nextData!==data)return false;
    const projection=next.projection??(nextData.coordinateSpace==='planar'?'planar':'equalEarth');
    try{return createProjection(projection).key===frame.projectionModel.key;}
    catch{return false;}
  }
  function updateMap(nextData:PreparedMap,nextOptions:MapOptions):MapResult<MapFrame>{
    const limits=nextOptions.zoomLimits??[.5,64];
    const local=compatibleProjection(nextData,nextOptions)?constrainCamera(localCamera,limits):homeCamera(limits);
    const retain=nextOptions.preserveViewOnUpdate===true;
    const camera=nextOptions.camera??(retain?undefined:local);
    const result=commit(nextData,nextOptions,{...nextOptions,camera},retain);
    if(result.status==='ok')localCamera=retain&&camera===undefined?result.value.camera:local;
    return result;
  }
  const controller:MapController={
    registerExportLayer(id,serialize,settings){if(destroyed)throw Error('Map was destroyed.');if(typeof id!=='string'||!id||id.length>256||typeof serialize!=='function'||exportLayers.has(id))throw new TypeError('Export layer IDs must be unique and callbacks must be functions.');if(exportLayers.size>=128)throw Error('Map export layer budget exceeded.');const owned=normalizeExportLayerSettings(settings);let candidate:DrawingCandidate|undefined;if(owned.position==='geometry'&&owned.target?.kind==='point'){const prepared=prepareDrawing(frame,options,selected,selectedArea,pointBoundaries(owned));if(prepared.status==='invalid')throw new MapRenderError(prepared.diagnostic.code,prepared.diagnostic.message,prepared.diagnostic.path);candidate=prepared.value;if(exportLayers.has(id)){candidate.discard();throw new MapRenderError('MAP_EXPORT_MUTATED','Export registration changed during preparation.','exportSvg');}}exportLayers.set(id,Object.freeze({serialize,settings:owned}));exportRevision++;revision++;if(candidate)paint(candidate);let removed=false;return ()=>{if(!removed){removed=true;if(exportLayers.delete(id)){exportRevision++;revision++;}}};},
    subscribe:(listener,settings)=>events.subscribe(listener,settings),
    getElement:()=>root,hideTooltip:()=>insight?.hide(),
    setColorClassVisibility:(id,index,visible)=>changeColorClass(id,index,visible),
    setColorLegendPage(id,page){if(destroyed)return invalid('Map was destroyed.');const scene=getColorLegends(frame,options);if(scene.status==='invalid')return scene;const panel=scene.value.panels.find(panel=>panel.id===id);if(!panel||!Number.isInteger(page)||page<0||page>=panel.pageCount)return invalid('Expected an existing color legend and valid page.');if(page===panel.page)return {status:'ok',value:frame};const result=controller.updateOptions({colorLegend:colorLegendPageOptions(options,panel,page)});if(result.status==='ok')options.onColorLegendPageChange?.(panel.context,page);return result;},
    exportBubbleLegendSvg(){const result=renderBubbleLegendsSvg(frame,options);if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;},
    exportAnnotationsJson:()=>JSON.stringify({schema:'neural-map-annotations-export/1',layers:options.annotationLayers??[]},null,2),
    exportColorLegendSvg(){const result=renderColorLegendsSvg(frame,options);if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;},
    update(next,nextOptions=options){return updateMap(next,nextOptions);},
    updateOptions(next){const hidden=validateHiddenColorClassOption(next);return hidden.status==='invalid'?hidden:updateMap(data,{...options,...next});},
    isDestroyed:()=>destroyed,getData:()=>data,onDestroy(listener){if(destroyed){listener();return ()=>{};}destroyListeners.add(listener);return ()=>{destroyListeners.delete(listener);};},captureState(){let insetCameras=snapshotInsetCameras.get(frame);if(!insetCameras){insetCameras=Object.freeze(frame.insets.map(view=>Object.freeze({id:view.id,camera:view.frame.camera})));snapshotInsetCameras.set(frame,insetCameras);}return Object.freeze({data,options,camera:frame.camera,selectedId:selected,selectedArea:selectedArea===null||selectedArea===undefined?selectedArea:Object.freeze({...selectedArea}),insetCameras});},restoreState(snapshot){if(destroyed)return invalid('Map was destroyed.');if(!snapshot||snapshot.selectedId!==null&&typeof snapshot.selectedId!=='string')return invalid('Invalid map snapshot.');const result=commit(snapshot.data,snapshot.options,{...snapshot.options,insets:snapshot.options.insets?.map(view=>({...view,camera:snapshot.insetCameras?.find(entry=>entry.id===view.id)?.camera??view.camera})),camera:snapshot.camera,selectedId:snapshot.selectedId,selectedArea:snapshot.selectedArea});if(result.status==='ok')localCamera=frame.camera;return result;},getFrame:()=>frame,setCamera:view,setLayerVisibility(id,visible){if(destroyed)return invalid('Map was destroyed.');if(typeof visible!=='boolean'||!frame.layers.some(l=>l.id===id))return invalid('Expected an existing layer ID and a boolean visibility.');const hidden=new Set(options.hiddenLayers??[]);if(visible)hidden.delete(id);else hidden.add(id);const result=controller.updateOptions({hiddenLayers:[...hidden]});if(result.status==='ok'){options.onLayerVisibilityChange?.(Object.freeze([...hidden]));live.textContent=(visible?'Capa mostrada: ':'Capa oculta: ')+(frame.layers.find(l=>l.id===id)?.name??id);}return result;},select,selectArea,activateTile,activateItem:activateReference,setInsetCamera:viewInset,setInsetView,setView(center,zoom){const inset=insetForCoordinate(frame,center);if(inset)return setInsetView(inset,center,zoom);const result=cameraForView(frame,center,zoom);if(result.status==='ok'){const changed=view(result.value);if(changed?.status==='invalid')return changed;}return result;},fitBounds(bounds,settings){const result=fitMapBounds(frame,bounds,settings);if(result.status==='ok'){const changed=view(result.value);if(changed?.status==='invalid')return changed;}return result;},focus,zoomBy:(factor,viewId)=>zoom(factor,undefined,viewId),resetView:reset,
    exportSvg:()=>exportDrawing('vector'),exportCsv:()=>exportMapCsv(frame),exportPointsCsv:()=>exportPointsCsv(options),exportAreasCsv:()=>exportAreasCsv(options),exportTilesCsv:()=>exportTilesCsv(options),exportRoutesCsv:()=>exportRoutesCsv(options),
    async exportPng(){const result=await exportMapImage(controller,{type:'image/png',scale:2});if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;},
    destroy(){if(destroyed)return;revision++;destroyed=true;removeImages();removeBitmapExport();observedImages=undefined;cursorLease.release();cursorActive=false;cursorTarget=undefined;colorLegends.destroy();pointHover.clear();itemPaint.destroy();insight?.destroy();raster.clear();insetSurfaces.clear();gestures?.destroy();for(const entry of insetGestures.values())entry.gesture.destroy();insetGestures.clear();observer?.disconnect();for(const remove of listeners)remove();pointsSurface.dispose();orderedSurfaces.dispose();pointPool.dispose();viewTargets.clear();paintedFrame=undefined;root.remove();const failures:unknown[]=[];for(const listener of destroyListeners)try{listener();}catch(error){failures.push(error);}destroyListeners.clear();exportLayers.clear();events.emit({type:'destroy'});if(failures.length)throw new AggregateError(failures,'Map destruction callback failed.');}
  };
  const removeBitmapExport=registerBitmapExportSource(controller,()=>exportDrawing('bitmap'));
  const batchMethods=<K extends keyof MapController>(...keys:K[])=>{for(const key of keys){const original=controller[key] as (...args:unknown[])=>unknown;(controller as unknown as Record<K,unknown>)[key]=(...args:unknown[])=>events.batch(()=>original(...args));}};
  batchMethods('update','updateOptions','restoreState','setLayerVisibility','setColorClassVisibility','setColorLegendPage','select','selectArea','activateTile','activateItem','setCamera','setInsetCamera','setInsetView','setView','fitBounds','focus','zoomBy','resetView');
  const originalDestroy=controller.destroy;controller.destroy=()=>{try{events.batch(()=>originalDestroy());}finally{events.close();}};
  try{const painted=events.batch(()=>{const rendered=paint();if(rendered.status==='ok')events.emit({type:'load'});return rendered;});if(painted.status==='invalid'){controller.destroy();return painted;}return {status:'ok',value:controller};}catch(error){controller.destroy();return {status:'invalid',diagnostic:error instanceof MapRenderError?error.diagnostic:{code:'MAP_RENDER_FAILED',message:error instanceof Error?error.message:'Unable to render map.',path:'render'}};}
}

export type {MapController,MapItemReference,MapOptions,MapSnapshot} from './types.js';
export type {PreparedMap,MapResult} from '@neural-maps/core';
