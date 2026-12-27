import {validateHiddenColorClassOption} from './color-class-visibility.js';
import {validateLayerOrderInput} from './layer-order-input.js';
import {isPointImageResources} from './point-image-resources.js';
import {serializePointImageGlyph} from './point-image-svg.js';
import {cameraForView,getPreparedPointAvailability,getPreparedRouteAvailability,getVisiblePointAt,planMap,pointSymbolPath,isPreparedPointImage,pixelToSourceCoordinate,visitPointLayer,withInsetCamera,withMapCamera} from '@neural-maps/core';
import type {MapFrame,MapResult,PreparedMap,MapRegion,PlannedPoint,MapInsetFrame,MapStackEntry} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {planMapPatterns,getFrameMapPatterns,getFramePatternFill,prepareMapPatterns,getPatternFill,serializePatternDefinitions} from './patterns.js';
import type {MapPatternContext} from './patterns.js';
import {getMapLabels,validateLabels,planMapLabels} from './labels.js';
import {validateTooltip} from './tooltip.js';
import {validateMapInteraction} from './interaction.js';
import {escapeXml} from './xml.js';
import {getMapItemAppearance} from './item-appearance.js';
import {originalRouteAvailability} from './items.js';
export {escapeXml} from './xml.js';
import {getColorLegends,validateColorLegend,mapColorScale} from './color-legends.js';
import {serializeMapColorLegends} from './color-legend-svg.js';
import {getBubbleLegends} from './bubble-legends.js';
import {serializeMapBubbleLegends} from './bubble-legend-svg.js';
import {resolveMapNavigation} from './navigation.js';
import {getMapAnnotations} from './annotations.js';
import {resolveMapAppearance,bindMapAppearance,getFrameMapAppearance,resolveRegionStyle,regionStyleAttributes,mapCreditItems} from './appearance.js';
import {getPlanningMapData} from './measurements.js';
import {mapViewExportMarker,mapSlotExportMarker} from './export-markers.js';
import {validateLayerLabels,mapLayerLabel} from './layer-labels.js';
import {serializeAnnotations} from './annotation-svg.js';
import {isLegacyMapStack} from './layer-compositor.js';
import {SvgBuilder,checkVectorPoints,MapRenderError} from './svg-budget.js';
import {serializeFlowBody} from './flow-body-svg.js';
import {serializePointImageDefinitions,pointImageExportReady} from './point-image-svg.js';
import {imageDiagnostic} from './point-image-source.js';
import {bindMapItemAppearance,bindMapItemPaintScene,validateMapItemAppearance,getMapItemClassNames,nativeMapPaintSelections} from './item-appearance.js';
import {baselineItemPaint,mapItemSvgAttributes,mapItemSvgScene,peripheralItemState,itemOpacityVariable} from './item-appearance-svg.js';
export function validateWebMapOptions(options:MapOptions):ReturnType<typeof resolveMapAppearance>{
  const hidden=validateHiddenColorClassOption(options);if(hidden.status==='invalid')return hidden;
  if(options.preserveViewOnUpdate!==undefined&&typeof options.preserveViewOnUpdate!=='boolean')return {status:'invalid',diagnostic:{code:'INVALID_VIEW_RETENTION',message:'Expected a boolean view retention flag.',path:'options.preserveViewOnUpdate'}};
  if(options.pointImages!==undefined&&!isPointImageResources(options.pointImages))return {status:'invalid',diagnostic:{code:'INVALID_POINT_IMAGE_RESOURCES',message:'pointImages must be an owned image resource store.',path:'options.pointImages'}};
  if('layerOrder'in options){const descriptor=Object.getOwnPropertyDescriptor(options,'layerOrder');if(!descriptor||!('value'in descriptor))return {status:'invalid',diagnostic:{code:'INVALID_LAYER_ORDER',message:'layerOrder must be an own data property.',path:'options.layerOrder'}};}
  const order=validateLayerOrderInput(options.layerOrder);if(order.status==='invalid')return order;
  const layerLabels=validateLayerLabels(options);if(layerLabels.status==='invalid')return layerLabels;
  const appearance=resolveMapAppearance(options);if(appearance.status==='invalid')return appearance;
  const navigation=resolveMapNavigation(options.navigation);if(navigation.status==='invalid')return navigation;
  const colorLegend=validateColorLegend(options);if(colorLegend.status==='invalid')return colorLegend;
  const labelOptions=validateLabels(options);if(labelOptions.status==='invalid')return labelOptions;
  const tooltipOptions=validateTooltip(options);if(tooltipOptions.status==='invalid')return tooltipOptions;
  const interaction=validateMapInteraction(options);if(interaction.status==='invalid')return interaction;
  const itemAppearance=validateMapItemAppearance(options);if(itemAppearance.status==='invalid')return itemAppearance;
  if(options.touchInteraction!==undefined&&!['map','page'].includes(options.touchInteraction))return {status:'invalid',diagnostic:{code:'INVALID_TOUCH_MODE',message:'Touch interaction must be map or page.',path:'options.touchInteraction'}};
  if(options.pointRenderer!==undefined&&!['svg','canvas','webgl','auto'].includes(options.pointRenderer))return {status:'invalid',diagnostic:{code:'INVALID_RENDERER',message:'Expected svg, canvas, webgl or auto.',path:'options.pointRenderer'}};
  if(options.onPointRendererFallback!==undefined&&typeof options.onPointRendererFallback!=='function')return {status:'invalid',diagnostic:{code:'INVALID_RENDERER_CALLBACK',message:'Expected a renderer fallback callback.',path:'options.onPointRendererFallback'}};
  if(options.canvasThreshold!==undefined&&(!Number.isInteger(options.canvasThreshold)||options.canvasThreshold<1))return {status:'invalid',diagnostic:{code:'INVALID_RENDERER_THRESHOLD',message:'Threshold must be a positive integer.',path:'options.canvasThreshold'}};
  return appearance;
}
export function planWebMap(data:PreparedMap,options:MapOptions={},width=800):MapResult<MapFrame>{
  return planWebMapUpdate(data,options,width);
}
function retainedCamera(previous:MapFrame,next:MapFrame):MapFrame['camera']|undefined {
  if(previous.coordinateSpace!==next.coordinateSpace)return;
  const zoom=Math.max(next.cameraLimits[0],Math.min(next.cameraLimits[1],previous.camera.zoom));
  if(previous.layout===next.layout&&zoom===previous.camera.zoom)return previous.camera;
  try {
    const center=pixelToSourceCoordinate(previous,previous.width/2,previous.height/2,'main');
    if(!center||!next.projectionModel.visible(center))return;
    const restored=next.projectionModel.inverse(next.projectionModel.forward(center));
    if(!restored)return;
    const longitudeError=next.coordinateSpace==='geographic'?Math.abs(((restored[0]-center[0]+540)%360)-180):Math.abs(restored[0]-center[0]);
    if(longitudeError>1e-5||Math.abs(restored[1]-center[1])>1e-5)return;
    const planned=cameraForView(next,center,zoom);
    if(planned.status==='invalid')return;
    const {panX,panY}=planned.value;
    if(!Number.isFinite(panX)||!Number.isFinite(panY))return;
    const close=(a:number,b:number)=>Math.abs(a-b)<1e-8;
    if(zoom===previous.camera.zoom&&close(panX,previous.camera.panX)&&close(panY,previous.camera.panY))return previous.camera;
    return planned.value;
  }catch{return;}
}
/** Restore compatible view centers before evaluating presentation callbacks. */
export function planWebMapUpdate(data:PreparedMap,options:MapOptions,width:number,previous?:Readonly<{main?:MapFrame;insets:ReadonlyMap<string,MapFrame>}>):MapResult<MapFrame>{
  const appearance=validateWebMapOptions(options);if(appearance.status==='invalid')return appearance;
  const measurements=getPlanningMapData(options.data);if(measurements.status==='invalid')return measurements;
  let result=planMap(data,{...(options.colorAxes?{colorAxes:options.colorAxes}:{}),regionNames:options.regionNames,layerOrder:options.layerOrder,viewBounds:options.viewBounds,viewGeometry:options.viewGeometry,insets:options.insets?.map(view=>({...view,background:view.background??appearance.value.surface,borderColor:view.borderColor??appearance.value.borderColor})),padding:appearance.value.spacing,regionVisibility:options.regionVisibility,hiddenColorClasses:options.hiddenColorClasses,width:options.width??width,height:options.height??460,projection:options.projection??(data.coordinateSpace==='planar'?'planar':'equalEarth'),...(options.hiddenLayers?{hiddenLayers:options.hiddenLayers}:{}),...(options.zoomLimits?{zoomLimits:options.zoomLimits}:{}),...(options.camera?{camera:options.camera}:{}),...(measurements.value?{data:measurements.value}:{}),...(options.markers?{markers:options.markers}:{}),...(options.rasterLayers?{rasterLayers:options.rasterLayers}:{}),...(options.tileLayers?{tileLayers:options.tileLayers}:{}),...(options.areaLayers?{areaLayers:options.areaLayers}:{}),...(options.pointLayers?{pointLayers:options.pointLayers}:{}),...(options.routeLayers?{routeLayers:options.routeLayers}:{}),...(options.colors?{colors:options.colors}:{}),colorScale:mapColorScale(options)});
  if(result.status==='invalid')return result;
  if(previous?.main){
    const camera=retainedCamera(previous.main,result.value);
    if(camera&&(camera.zoom!==result.value.camera.zoom||camera.panX!==result.value.camera.panX||camera.panY!==result.value.camera.panY)){
      result=withMapCamera(result.value,camera);
      if(result.status==='invalid')return result;
    }
  }
  if(previous?.insets.size)for(const view of result.value.insets){
    const old=previous.insets.get(view.id),camera=old&&retainedCamera(old,view.frame);
    if(camera&&(camera.zoom!==view.frame.camera.zoom||camera.panX!==view.frame.camera.panX||camera.panY!==view.frame.camera.panY)){
      result=withInsetCamera(result.value,view.id,camera);
      if(result.status==='invalid')return result;
    }
  }
  if(options.pointRenderer==='svg')try{checkVectorPoints([result.value,...result.value.insets.map(view=>view.frame)].reduce((count,view)=>count+view.markers.length+view.pointLayers.reduce((n,layer)=>n+layer.drawCount,0),0));}catch(error){if(error instanceof MapRenderError)return {status:'invalid',diagnostic:error.diagnostic};throw error;}bindMapAppearance(result.value,appearance.value);const patterns=planMapPatterns(result.value,options.patterns);if(patterns.status==='invalid')return patterns;const bubbles=getBubbleLegends(result.value,options);if(bubbles.status==='invalid')return bubbles;const annotations=getMapAnnotations(result.value,options);if(annotations.status==='invalid')return annotations;const colorLegends=getColorLegends(result.value,options);if(colorLegends.status==='invalid')return colorLegends;const labels=planMapLabels(result.value,options);if(labels.status==='invalid')return labels;if(options.itemAppearance){bindMapItemAppearance(result.value,options);bindMapItemPaintScene(result.value,nativeMapPaintSelections(result.value,options.selectedId,options.selectedArea),undefined,options);}return result;
}
const e=escapeXml;
export function circlePointMarkup(layer:string,id:string,name:string,value:number|null,transform:string,radius:number,color:string,opacity:number,stroke:string,strokeWidth:number,className?:string):string{
  const title=e(name);
  return `<g data-point="${e(id)}" data-layer="${layer}"${className===undefined?'':` class="${e(className)}"`} role="button" tabindex="0" aria-label="${title}" transform="${transform}"><circle r="${radius}" fill="${color}" fill-opacity="${opacity}" stroke="${stroke}" stroke-width="${strokeWidth}"/><title>${title}${value===null?'':' · '+e(value)}</title></g>`;
}
function boundedFragments<T>(items:readonly T[],serialize:(item:T)=>string):string{const output=new SvgBuilder();for(const item of items)output.append(serialize(item));return output.finish();}
function patternFill(frame:MapFrame|undefined,options:MapOptions,item:MapPatternContext,namespace:string,color:string):string{
  const prepared=frame?undefined:prepareMapPatterns(options.patterns);if(prepared?.status==='invalid')throw Error(prepared.diagnostic.code+': '+prepared.diagnostic.message);
  const result=frame?getFramePatternFill(frame,item,namespace,color):getPatternFill(prepared!.value,item,namespace,color);if(result.status==='invalid')throw Error(result.diagnostic.code+': '+result.diagnostic.message);return result.value;
}
/** Draw filtered countries from the original projection without restoring hit targets or values. */
function serializeClassContext(region:MapRegion,frame:MapFrame,options:MapOptions):string{
  if(!region.path)return '';
  const theme=getFrameMapAppearance(frame,options);
  const style=resolveRegionStyle({id:region.id,color:theme.borderColor},theme,'normal','area');
  const fill=style.fill==='none'?'none':theme.borderColor===style.stroke?theme.background:theme.borderColor;
  const boundary=region.boundaryPath;
  const shape=(d:string,face:string,stroke:string)=>'<path d="'+d+'" '+regionStyleAttributes(style,'area',face,stroke,boundary!==undefined)+' fill-rule="evenodd" vector-effect="non-scaling-stroke"/>';
  return '<g data-region-context="'+e(region.id)+'" pointer-events="none" aria-hidden="true">'+
    shape(region.path,fill,boundary===undefined?style.stroke:'none')+
    (boundary?shape(boundary,'none',style.stroke):'')+'</g>';
}

function serializeSourceRegions(frame:MapFrame,options:MapOptions,selectedId:string|null|undefined,namespace:string,viewId:string):string{
  const output=new SvgBuilder();
  for(let index=0;index<frame.baseFeatures.length;index++){
    const feature=frame.baseFeatures[index]!;
    if(feature.classHidden){
      const region=frame.layout.features[index];
      if(region?.id===feature.id)output.append(serializeClassContext(region,frame,options));
    }else output.append(serializeRegion(feature,options,selectedId,namespace,viewId,frame));
  }
  return output.finish();
}
export function serializeRegion(f:MapRegion,options:MapOptions,selectedId?:string|null,namespace='nm-standalone',viewId='main',frame?:MapFrame):string{
  if(!f.path&&!f.linePath&&!f.points.length)return '';const appearance=frame?getFrameMapAppearance(frame,options):(()=>{const result=resolveMapAppearance(options);if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;})(),value=f.value===null?'Sin datos':options.formatValue?.(f.value)??String(f.value),state=f.id===selectedId?'selected':'normal',context:MapPatternContext={kind:'region',id:f.id,name:f.name,value:f.value,viewId};
  const boundary=f.boundaryPath;
  function attributes(geometry:'area'|'line'|'point',part?:'fill'|'boundary'){const style=resolveRegionStyle(f,appearance,state,geometry),fill=part==='boundary'?'none':style.fill==='none'?'none':patternFill(frame,options,context,namespace,style.fill),stroke=part==='fill'?'none':geometry==='line'&&style.stroke!=='none'?patternFill(frame,options,context,namespace,style.stroke):style.stroke;return regionStyleAttributes(style,geometry,fill,stroke,part==='boundary',itemOpacityVariable(frame,style.opacity))+peripheralItemState(frame,context);}
  return (f.path?`<path data-feature="${e(f.id)}" d="${f.path}" ${boundary!==undefined?'data-region-fill="" ':''}${attributes('area',boundary!==undefined?'fill':undefined)} fill-rule="evenodd" vector-effect="non-scaling-stroke"><title>${e(f.name)} · ${e(value)}</title></path>`:'')+(boundary?`<path data-feature="${e(f.id)}" data-region-boundary="" d="${boundary}" ${attributes('area','boundary')} pointer-events="none" aria-hidden="true" vector-effect="non-scaling-stroke"/>`:'')+(f.linePath?`<path data-feature="${e(f.id)}" d="${f.linePath}" ${attributes('line')} vector-effect="non-scaling-stroke"><title>${e(f.name)}</title></path>`:'')+f.points.map(p=>`<circle data-feature="${e(f.id)}" cx="${p.x}" cy="${p.y}" r="3" ${attributes('point')}><title>${e(f.name)}</title></circle>`).join('');
}
export function serializeLabels(frame:MapFrame,options:MapOptions,viewId='main',namespace=svgNamespace()):string{
  const result=getMapLabels(frame,undefined,viewId);if(result.status==='invalid')throw Error(result.diagnostic.code+': '+result.diagnostic.message);
  return result.value.labels.map(label=>{
    if(label.routePath){
      const guide=namespace+'-label-path-'+label.index,first=label.renderedLines?.[0];
      const text=first?first.runs.map(run=>`<tspan font-size="${run.fontSize}"${run.fontFamily?` font-family="${e(run.fontFamily)}"`:''}${run.fontWeight?` font-weight="${run.fontWeight}"`:''}${run.fontStyle?` font-style="${run.fontStyle}"`:''}${run.color?` fill="${run.color}"`:''}>${e(run.text)}</tspan>`).join(''):e(label.text);
      return `<defs><path data-map-label-guide="" id="${e(guide)}" d="${label.routePath.path}"/></defs><text data-map-label="${e(label.id)}" data-map-route-label="" dy="${label.routePath.offset}" text-anchor="middle" dominant-baseline="middle" fill="${e(label.color)}" stroke="${e(label.haloColor)}" stroke-width="${label.haloWidth}" paint-order="stroke" font-family="${e(label.fontFamily)}" font-size="${label.fontSize}" pointer-events="none"><textPath href="#${e(guide)}" startOffset="${label.routePath.startOffset}%">${text}</textPath></text>`;
    }
    const connector=label.connectorLine&&label.connectorStyle?`<path data-map-label-connector="${e(label.id)}" d="M${label.connectorLine.map(p=>p.x+','+p.y).join('L')}" fill="none" stroke="${label.connectorStyle.stroke}" stroke-width="${label.connectorStyle.strokeWidth}"${label.connectorStyle.dash.length?` stroke-dasharray="${label.connectorStyle.dash.join(' ')}"`:''} pointer-events="none" aria-hidden="true"/>`:'';
    // WebKit resets the baseline on positioned tspans instead of inheriting the text baseline.
    const lines=label.renderedLines?label.renderedLines.flatMap(line=>line.runs.map(run=>`<tspan dominant-baseline="middle" x="${run.x}" y="${run.y}" text-anchor="start" font-size="${run.fontSize}"${run.fontFamily?` font-family="${e(run.fontFamily)}"`:''}${run.fontWeight?` font-weight="${run.fontWeight}"`:''}${run.fontStyle?` font-style="${run.fontStyle}"`:''}${run.color?` fill="${run.color}"`:''}>${e(run.text)}</tspan>`)).join(''):label.lines.map((line,i)=>`<tspan dominant-baseline="middle" x="${label.x}" y="${label.y+(i-(label.lines.length-1)/2)*label.lineHeight}">${e(line)}</tspan>`).join('');
    return connector+`<text data-map-label="${e(label.id)}" x="${label.x}" y="${label.y}" text-anchor="middle" dominant-baseline="middle" fill="${e(label.color)}" stroke="${e(label.haloColor)}" stroke-width="${label.haloWidth}" paint-order="stroke" font-family="${e(label.fontFamily)}" font-size="${label.fontSize}"${label.fontWeight?` font-weight="${label.fontWeight}"`:''}${label.fontStyle?` font-style="${label.fontStyle}"`:''}${label.rotation?` transform="rotate(${label.rotation} ${label.x} ${label.y})"`:''} pointer-events="none">${lines}</text>`;
  }).join('');
}
export function serializePoint(p:PlannedPoint,options:MapOptions={},namespace='nm-standalone',viewId='main',frame?:MapFrame,kind:'point'|'bubble'='point',imageNamespace=namespace):string{
  if(!p.radius)return '';
  if(p.className!==undefined&&(typeof p.className!=='string'||p.className.length>256||!/^(?:[_A-Za-z]|-[_A-Za-z]|--)[-_A-Za-z0-9]*(?: (?:[_A-Za-z]|-[_A-Za-z]|--)[-_A-Za-z0-9]*){0,7}$/.test(p.className)))throw new MapRenderError('INVALID_POINT_CLASS','Expected at most eight bounded semantic class tokens.','point.className');
  const identity={kind:p.count>1?'cluster' as const:kind,id:p.id,layerId:p.layerId,viewId};
  const paint=mapItemSvgAttributes(frame,identity,p.className),className=getMapItemClassNames(frame,identity.kind,p.layerId,p.id,p.className);
  const image=isPreparedPointImage(p.symbol),label=p.clusterLabel,showCount=p.count>1&&label!==false,appearance=!image||showCount?(frame?getFrameMapAppearance(frame,options):(()=>{const result=resolveMapAppearance(options);if(result.status==='invalid')throw Error(result.diagnostic.message);return result.value;})()):undefined;
  let symbol:string;
  if(image)symbol=serializePointImageGlyph(p,options.pointImages,imageNamespace,!!paint);
  else{
    const fill=patternFill(frame,options,{...identity,name:p.name,value:p.value},namespace,p.color);
    const attributes=`fill="${fill}" fill-opacity="${p.opacity}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}"`
      + (paint?' data-map-item-fill="" data-map-item-stroke=""'+baselineItemPaint(fill,p.stroke,p.strokeWidth,p.opacity):'');
    symbol=p.symbol==='circle'?`<circle r="${p.radius}" ${attributes}/>`:`<path data-point-symbol="${typeof p.symbol==='string'?p.symbol:'custom'}"${typeof p.symbol!=='string'&&p.symbol.name!==undefined?` data-point-symbol-name="${e(p.symbol.name)}"`:''} fill-rule="evenodd" stroke-linejoin="round" d="${pointSymbolPath(p.symbol,p.radius,p.rotation)}" ${attributes}/>`;
  }
  const labelColor=(label===false?undefined:label?.color)??appearance?.contrastText;
  const count=showCount?`<text data-map-cluster-count=""${paint?` data-map-item-label="" style="--nm-item-base-label:${labelColor}"`:''} text-anchor="middle" dominant-baseline="middle" fill="${labelColor}" font-family="${e(appearance!.fontFamily)}" font-size="${label?.fontSize??11}"${label?.offset?` x="${label.offset[0]}" y="${label.offset[1]}"`:''} pointer-events="none">${p.count}</text>`:'';
  return `<g data-point="${e(p.id)}" data-layer="${e(p.layerId)}"${paint}${className===undefined?'':` class="${e(className)}"`} role="button" tabindex="0" aria-label="${e(p.name)}" transform="translate(${p.x},${p.y})">${paint?`<g data-map-item-scaled="">${symbol}</g>`:symbol}${count}<title>${e(p.name)}${p.value===null?'':' · '+e(p.value)}</title></g>`;
}
export function serializePoints(frame:MapFrame,includeLayers=true,options:MapOptions={},namespace='nm-standalone',viewId='main',only?:'markers'|number,imageNamespace=namespace,omit?:ReadonlySet<string>):string{
 const output=new SvgBuilder();if(only===undefined||only==='markers')checkVectorPoints(frame.markers.length);if(only===undefined||only==='markers')output.append('<g data-map-slot-kind="markers">'+mapSlotExportMarker(viewId,{kind:'markers'},'before')+boundedFragments(frame.markers,m=>{const fill=patternFill(frame,options,{kind:'marker',id:m.id,name:m.name,value:m.value??null,viewId},namespace,'#007aff');const paint=mapItemSvgAttributes(frame,{kind:'marker',id:m.id,viewId}),className=getMapItemClassNames(frame,'marker',undefined,m.id),outer=paint?' data-map-item-fill=""'+baselineItemPaint(fill,'none',0,.16):'',inner=paint?' data-map-item-fill="" data-map-item-stroke=""'+baselineItemPaint(fill,'white',1.5):'',symbol=`<circle r="7" fill="${fill}" fill-opacity=".16"${outer}/><circle r="3.5" fill="${fill}" stroke="white" stroke-width="1.5"${inner}/>`;return `<g data-marker="${e(m.id)}"${paint}${className?` class="${e(className)}"`:''} tabindex="0" role="button" aria-label="${e(m.name)}" transform="translate(${m.x},${m.y})">${paint?`<g data-map-item-scaled="">${symbol}</g>`:symbol}<title>${e(m.name)}</title></g>`;})+mapSlotExportMarker(viewId,{kind:'markers'})+'</g>');
  if(only!=='markers'){
    const indices=only===undefined?frame.pointLayers.map((_,index)=>index):[only];
    const simple=!getFrameMapPatterns(frame).enabled&&!getMapItemAppearance(frame);
    checkVectorPoints(indices.reduce((count,index)=>count+(includeLayers&&!omit?.has(frame.pointLayers[index]!.id)?frame.pointLayers[index]!.drawCount:0),0));
    for(const index of indices){
      const layer=frame.pointLayers[index]!,layerId=e(layer.id);
      output.append('<g data-map-slot-kind="point" data-map-slot-layer="'+layerId+'">'+mapSlotExportMarker(viewId,{kind:'point',layerId:layer.id},'before'));
      if(includeLayers&&!omit?.has(layer.id)&&!simple){
        for(let position=0;position<layer.drawCount;position++){
          const point=getVisiblePointAt(layer,position);
          if(point)output.append(serializePoint(point,options,namespace,viewId,frame,layer.type,imageNamespace));
        }
      }else if(includeLayers&&!omit?.has(layer.id)){
        let position=0;
        visitPointLayer(layer,(x,y,radius,color,opacity,stroke,strokeWidth,count,symbol,_rotation,id,name,value,_colorValue,presentation)=>{
          const index=position++;
          if(!radius)return;
          if(count===1&&symbol==='circle'){
            output.append(circlePointMarkup(layerId,id!,name!,value??null,`translate(${x},${y})`,radius,color,opacity,stroke,strokeWidth,presentation?.className));
          }else{
            const point=getVisiblePointAt(layer,index)!;
            output.append(serializePoint(point,options,namespace,viewId,frame,layer.type,imageNamespace));
          }
        });
      }
      output.append(mapSlotExportMarker(viewId,{kind:'point',layerId:layer.id})+'</g>');
    }
  }
 return output.finish();
}
export function serializeRoutes(frame:MapFrame,options:MapOptions={},namespace='nm-standalone',viewId='main',only?:number):string{
 const output=new SvgBuilder();
 for(const layerIndex of only===undefined?frame.routeLayers.map((_,index)=>index):[only]){
  const layer=frame.routeLayers[layerIndex]!;
  output.append('<g data-map-slot-kind="route" data-map-slot-layer="'+e(layer.id)+'">'+mapSlotExportMarker(viewId,{kind:'route',layerId:layer.id},'before'));
  for(const [routeIndex,route]of layer.routes.entries()){
   if(route.width<=0||route.opacity<=0||route.body&&!route.body.bounds&&!route.startMarker?.bounds&&!route.endMarker?.bounds)continue;
   const fill=patternFill(frame,options,{kind:'route',id:route.id,name:route.name,value:route.value,layerId:route.layerId,viewId},namespace,route.color);
   const paint=mapItemSvgAttributes(frame,{kind:'route',id:route.id,layerId:route.layerId,viewId}),className=getMapItemClassNames(frame,'route',route.layerId,route.id);
   output.append(`<g data-route="${e(route.id)}" data-layer="${e(route.layerId)}"${paint}${className?` class="${e(className)}"`:''} role="button" tabindex="0" aria-label="${e(route.name)}">`);
   if(route.body)output.append(serializeFlowBody(route.body,route,fill,namespace+'-ribbon-'+layerIndex+'-'+routeIndex,!!paint));
   else output.append(`<path d="${route.path}" fill="none" stroke="${fill}" stroke-width="${route.width}" opacity="${route.opacity}"${paint?' data-map-item-line="" data-map-item-stroke=""'+baselineItemPaint(fill,fill,route.width):''} stroke-linecap="${route.lineCap}" stroke-linejoin="${route.lineJoin}" stroke-miterlimit="${route.miterLimit}"${route.dash.length?` stroke-dasharray="${route.dash.join(' ')}"`:''}${route.dashOffset?` stroke-dashoffset="${route.dashOffset}"`:''}/>`);
   for(const [part,marker]of [['start',route.startMarker],['end',route.endMarker]] as const){
    if(!marker?.bounds)continue;
    const markerFill=marker.inheritFill?fill:e(marker.fill);
    output.append(`<path data-route-marker="${part}" d="${marker.path}" fill="${markerFill}" stroke="${e(marker.stroke)}" stroke-width="${marker.strokeWidth}" opacity="${route.opacity*marker.opacity}"${paint?(marker.inheritFill?' data-map-item-fill=""':'')+' data-map-item-stroke=""'+baselineItemPaint(markerFill,marker.stroke,marker.strokeWidth):''} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" pointer-events="none"/>`);
   }
   const availability=originalRouteAvailability(route,options),titleValue=availability==='absent'||availability==='null'?null:route.value;output.append(`<title>${e(route.name)}${titleValue===null?'':' · '+e(titleValue)}</title></g>`);
  }
  output.append(mapSlotExportMarker(viewId,{kind:'route',layerId:layer.id})+'</g>');
 }
 return output.finish();
}
export function serializeAreas(frame:MapFrame,options:MapOptions,selectedArea:MapOptions['selectedArea']=options.selectedArea,namespace='nm-standalone',viewId='main',only?:number):string{
  const appearance=getFrameMapAppearance(frame,options);
  return boundedFragments(only===undefined?frame.areaLayers:[frame.areaLayers[only]!],layer=>{
    let selectedOutline='';
    const content=`<g data-map-slot-kind="area" data-map-slot-layer="${e(layer.id)}">${mapSlotExportMarker(viewId,{kind:'area',layerId:layer.id},'before')}<g data-area-layer="${e(layer.id)}" data-area-view="${e(viewId)}" opacity="${layer.style.opacity}" stroke="${layer.style.stroke}" stroke-width="${layer.style.strokeWidth}"${layer.style.dash.length?` stroke-dasharray="${layer.style.dash.join(' ')}"`:''}>`+boundedFragments(layer.features,f=>{
      if(!f.path&&!f.linePath&&!f.points.length)return '';const context:MapPatternContext={kind:'area',id:f.id,name:f.name,value:f.value,layerId:layer.id,viewId},selected=selectedArea?.layerId===layer.id&&selectedArea.featureId===f.id,title=`<title>${e(f.name)} · ${e(f.value===null?'Sin datos':options.formatValue?.(f.value)??f.value)}</title>`;
      const boundary=f.boundaryPath;
      function attributes(geometry:'area'|'line'|'point',part?:'fill'|'boundary'){const style=resolveRegionStyle(f,appearance,selected?'selected':'normal',geometry,{stroke:geometry==='line'?f.color:geometry==='point'?'none':layer.style.stroke,strokeWidth:geometry==='line'?layer.style.strokeWidth:geometry==='point'?0:layer.style.strokeWidth,dash:layer.style.dash},layer.id),fill=part==='boundary'?'none':style.fill==='none'?'none':patternFill(frame,options,context,namespace,style.fill),stroke=part==='fill'?'none':geometry==='line'&&style.stroke!=='none'?patternFill(frame,options,context,namespace,style.stroke):style.stroke;
        // Preserve source order for hit testing; only the selected contour goes above neighbours.
        if(selected&&geometry==='area'&&part!=='fill'&&stroke!=='none'&&style.strokeWidth>0){
          const path=boundary??f.path;
          if(path)selectedOutline=`<path data-static-area-outline="" pointer-events="none" aria-hidden="true" d="${path}" fill="none" stroke="${stroke}" stroke-width="${style.strokeWidth}" opacity="${style.opacity}"${style.dash.length?' stroke-dasharray="'+style.dash.join(' ')+'"':''} stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
        }
        return `data-area="${e(f.id)}" `+(part==='boundary'?'pointer-events="none" aria-hidden="true" ':'tabindex="0" role="button" aria-label="'+e(f.name)+'" ')+regionStyleAttributes(style,geometry,fill,stroke,part==='boundary',itemOpacityVariable(frame,style.opacity))+(selected&&geometry==='area'&&selectedOutline?' stroke-opacity="0"':'')+peripheralItemState(frame,context);}
      return (f.path?`<path ${attributes('area',boundary!==undefined?'fill':undefined)} ${boundary!==undefined?'data-region-fill="" ':''}d="${f.path}" fill-rule="evenodd" vector-effect="non-scaling-stroke">${title}</path>`:'')+(boundary?`<path ${attributes('area','boundary')} data-region-boundary="" d="${boundary}" vector-effect="non-scaling-stroke"/>`:'')+(f.linePath?`<path ${attributes('line')} d="${f.linePath}" vector-effect="non-scaling-stroke">${title}</path>`:'')+f.points.map(p=>`<circle ${attributes('point')} cx="${p.x}" cy="${p.y}" r="3">${title}</circle>`).join('');
    });
    return content+selectedOutline+'</g>'+mapSlotExportMarker(viewId,{kind:'area',layerId:layer.id})+'</g>';
  });
}
export function serializeTiles(frame:MapFrame,options:MapOptions,namespace='nm-standalone',viewId='main',only?:number):string{
  return boundedFragments(only===undefined?frame.tileLayers:[frame.tileLayers[only]!],layer=>{
    const slot={kind:'tile' as const,layerId:layer.id};
    const paths=boundedFragments(layer.points,p=>{
      const fill=patternFill(frame,options,{kind:'tile',id:p.id,name:p.name,value:p.value,layerId:layer.id,viewId},namespace,p.color);
      const paint=mapItemSvgAttributes(frame,{...slot,id:p.id,viewId}),className=getMapItemClassNames(frame,'tile',layer.id,p.id),name=e(p.name);
      const value=e(p.availability==='absent'?'Sin valor':p.value===null?'Sin datos':options.formatValue?.(p.value)??p.value);
      const interaction=p.interactive?`role="button" tabindex="0" aria-label="${name}"`:'pointer-events="none" aria-hidden="true"';
      const identity=`data-tile="${e(p.id)}"${className?` class="${e(className)}"`:''} ${interaction}`;
      const title=p.interactive?`<title>${name} · ${value}</title>`:'';
      return paint?`<g ${identity}${paint}><path d="${p.path}" fill="${fill}" vector-effect="non-scaling-stroke" data-map-item-fill="" data-map-item-stroke=""${baselineItemPaint(fill,layer.style.stroke,layer.style.strokeWidth)}/>${title}</g>`:
        `<path ${identity} d="${p.path}" fill="${fill}" vector-effect="non-scaling-stroke">${title}</path>`;
    });
    return `<g data-map-slot-kind="tile" data-map-slot-layer="${e(layer.id)}">${mapSlotExportMarker(viewId,slot,'before')}<g data-tile-layer="${e(layer.id)}" opacity="${layer.style.opacity}" stroke="${layer.style.stroke}" stroke-width="${layer.style.strokeWidth}">${paths}</g>${mapSlotExportMarker(viewId,slot)}</g>`;
  });
}
export function cameraMatrix(frame:MapFrame):string{const t=frame.viewTransform;return `matrix(${t.scale} 0 0 ${t.scale} ${t.offsetX} ${t.offsetY})`;}
export function serializeLayerLegend(frame:MapFrame,options:MapOptions):string{
  if(!options.showLegend||!frame.layers.length)return '';
  const appearance=getFrameMapAppearance(frame,options);
  const rowHeight=19,max=Math.max(1,Math.floor(frame.height*.45/rowHeight)),layers=frame.layers.slice(0,max),width=Math.min(230,frame.width-28),height=12+rowHeight*(layers.length+(layers.length<frame.layers.length?1:0)),x=options.legendPosition==='top-right'?frame.width-width-14:14,y=options.legendPosition==='top-right'?14:frame.height-height-14-(frame.rasterLayers.length?20:0);
  return `<g data-map-legend="" transform="translate(${x},${y})"><rect width="${width}" height="${height}" rx="6" fill="${appearance.surface}" stroke="${appearance.borderColor}"/>`+layers.map((layer,i)=>{const full=mapLayerLabel(options,layer.id,layer.name),chars=Array.from(full),label=chars.length>30?chars.slice(0,29).join('')+'…':full;return `<g opacity="${layer.visible?1:.45}" transform="translate(9,${17+i*rowHeight})"><rect y="-8" width="9" height="9" rx="2" fill="${layer.color}"/><text x="16" font-family="${e(appearance.fontFamily)}" font-size="11" fill="${appearance.textColor}">${e(label)}</text><title>${e(full)}</title></g>`;}).join('')+(layers.length<frame.layers.length?`<text x="9" y="${17+layers.length*rowHeight}" font-family="${e(appearance.fontFamily)}" font-size="10" fill="${appearance.textColor}">+${frame.layers.length-layers.length} capas</text>`:'')+'</g>';
}
export function serializeRaster(frame:MapFrame,only?:number,viewId='main'):string{return boundedFragments(only===undefined?frame.rasterLayers:[frame.rasterLayers[only]!],layer=>`<g data-map-slot-kind="raster" data-map-slot-layer="${e(layer.id)}">${mapSlotExportMarker(viewId,{kind:'raster',layerId:layer.id},'before')}<g data-raster-layer="${e(layer.id)}" opacity="${layer.opacity}">`+boundedFragments(layer.tiles,tile=>`<image data-raster-tile="${e(tile.key)}" href="${e(tile.url)}" crossorigin="anonymous" x="${tile.x}" y="${tile.y}" width="${tile.size}" height="${tile.size}" preserveAspectRatio="none"/>`)+'</g>'+mapSlotExportMarker(viewId,{kind:'raster',layerId:layer.id})+'</g>');}
export function serializeRasterCredits(frame:MapFrame):string{const appearance=getFrameMapAppearance(frame),items=mapCreditItems(frame,appearance);if(!items.length)return '';const full=items.map(item=>item.text).join(' · '),height=appearance.credits.fontSize+10,length=Math.min(Math.max(1,frame.width-16),Array.from(full).length*appearance.credits.fontSize*.56);return `<g data-raster-credits=""><rect x="0" y="${frame.height-height}" width="${frame.width}" height="${height}" fill="${appearance.surface}" fill-opacity=".9"/><text x="8" y="${frame.height-6}" font-family="${e(appearance.fontFamily)}" font-size="${appearance.credits.fontSize}" fill="${appearance.mutedTextColor}" textLength="${length}" lengthAdjust="spacingAndGlyphs">${items.map(item=>item.href?`<a href="${e(item.href)}" target="_blank" rel="noopener noreferrer">${e(item.text)}</a>`:e(item.text)).join(' · ')}<title>${e(full)}</title></text></g>`;}
let svgInstances=0;
export const svgNamespace=()=> 'nm-map-'+(++svgInstances);
export function getMapGlobe(frame:MapFrame,options:MapOptions){
  if(frame.projectionModel.name!=='orthographic')return;
  const {transform,viewTransform}=frame;
  const appearance=getFrameMapAppearance(frame,options);
  // The source slot already applies the camera to its base pixel coordinates.
  return {
    cx:(transform.offsetX-viewTransform.offsetX)/viewTransform.scale,
    cy:(transform.offsetY-viewTransform.offsetY)/viewTransform.scale,
    radius:transform.scale/viewTransform.scale,
    fill:appearance.surface,stroke:appearance.mutedTextColor,strokeWidth:1.25,
  };
}
function serializeGlobe(frame:MapFrame,options:MapOptions):string{
  const globe=getMapGlobe(frame,options);
  if(!globe)return '';
  return `<circle data-map-globe="" cx="${globe.cx}" cy="${globe.cy}" r="${globe.radius}" fill="${globe.fill}" stroke="${globe.stroke}" stroke-width="${globe.strokeWidth}" vector-effect="non-scaling-stroke" pointer-events="none" aria-hidden="true"/>`;
}
export function serializeScene(frame:MapFrame,options:MapOptions,selectedId:string|null|undefined,includePointLayers:boolean,selectedArea:MapOptions['selectedArea'],viewId='main',rootFrame:MapFrame=frame,namespace='nm-standalone',imageNamespace=namespace,omitPoints?:ReadonlySet<string>):string{
  checkVectorPoints(frame.markers.length+(includePointLayers?frame.pointLayers.reduce((count,layer)=>count+(omitPoints?.has(layer.id)?0:layer.drawCount),0):0));
  const definitions=serializePatternDefinitions(getFrameMapPatterns(frame),namespace);if(definitions.status==='invalid')throw Error(definitions.diagnostic.message);
  if(!isLegacyMapStack(frame))return serializeOrderedScene(frame,options,selectedId,includePointLayers,selectedArea,viewId,rootFrame,namespace,definitions.value,imageNamespace,omitPoints);
  return `<g data-map-geometry="">${definitions.value}<g data-map-raster="">${serializeRaster(frame,undefined,viewId)}</g><g data-map-camera="" transform="${cameraMatrix(frame)}"><g data-map-slot-kind="source">${mapSlotExportMarker(viewId,{kind:'source'},'before')}${serializeGlobe(frame,options)}${serializeSourceRegions(frame,options,selectedId,namespace,viewId)}${mapSlotExportMarker(viewId,{kind:'source'})}</g><g data-map-areas="">${serializeAreas(frame,options,selectedArea,namespace,viewId)}</g><g data-map-tiles="">${serializeTiles(frame,options,namespace,viewId)}</g></g>${mapViewExportMarker(viewId)}<g data-map-routes="">${serializeRoutes(frame,options,namespace,viewId)}</g><g data-map-labels="" data-map-slot-kind="labels">${mapSlotExportMarker(viewId,{kind:'labels'},'before')}${serializeLabels(frame,options,viewId,namespace)}${mapSlotExportMarker(viewId,{kind:'labels'})}</g><g data-map-points="">${serializePoints(frame,includePointLayers,options,namespace,viewId,undefined,imageNamespace,omitPoints)}</g><g data-map-annotations="">${serializeAnnotations(rootFrame,options,viewId)}</g>${mapViewExportMarker(viewId,'foreground')}</g><g data-map-screen-annotations="">${serializeAnnotations(rootFrame,options,viewId,'screen')}${mapViewExportMarker(viewId,'screen')}</g>`;
}
/** One actual stack entry, serialized from its authentic frame collections. */
export function serializeMapSlot(frame:MapFrame,entry:MapStackEntry,options:MapOptions,selectedId:string|null|undefined,includePoints:boolean,selectedArea:MapOptions['selectedArea'],viewId:string,namespace:string,imageNamespace=namespace,omitPoints?:ReadonlySet<string>):string{
 const target=entry.target;switch(target.kind){
  case'source':{const output=new SvgBuilder();output.append('<g data-map-slot-kind="source">'+mapSlotExportMarker(viewId,{kind:'source'},'before'));output.append(serializeGlobe(frame,options));output.append(serializeSourceRegions(frame,options,selectedId,namespace,viewId));output.append(mapSlotExportMarker(viewId,{kind:'source'})+'</g>');return output.finish();}
  case'area':return serializeAreas(frame,options,selectedArea,namespace,viewId,entry.index);
  case'tile':return serializeTiles(frame,options,namespace,viewId,entry.index);
  case'route':return serializeRoutes(frame,options,namespace,viewId,entry.index);
  case'raster':return serializeRaster(frame,entry.index,viewId);
  case'labels':return '<g data-map-labels="" data-map-slot-kind="labels">'+mapSlotExportMarker(viewId,{kind:'labels'},'before')+serializeLabels(frame,options,viewId,namespace)+mapSlotExportMarker(viewId,{kind:'labels'})+'</g>';
  case'markers':return serializePoints(frame,false,options,namespace,viewId,'markers',imageNamespace);
  case'point':return serializePoints(frame,includePoints,options,namespace,viewId,entry.index,imageNamespace,omitPoints);
 }
}
function serializeOrderedScene(frame:MapFrame,options:MapOptions,selectedId:string|null|undefined,includePoints:boolean,selectedArea:MapOptions['selectedArea'],viewId:string,root:MapFrame,namespace:string,definitions:string,imageNamespace=namespace,omitPoints?:ReadonlySet<string>):string{
 const output=new SvgBuilder();output.append('<g data-map-geometry="">'+definitions);
 for(const entry of frame.stack){const base=entry.target.kind==='source'||entry.target.kind==='area'||entry.target.kind==='tile';if(base)output.append('<g data-map-camera-slot="" transform="'+cameraMatrix(frame)+'">');output.append(serializeMapSlot(frame,entry,options,selectedId,includePoints,selectedArea,viewId,namespace,imageNamespace,omitPoints));if(base)output.append('</g>');}
 // Legacy geometry extensions retain their documented foreground geometry phase.
 output.append(mapViewExportMarker(viewId)+'<g data-map-annotations="">'+serializeAnnotations(root,options,viewId)+'</g>'+mapViewExportMarker(viewId,'foreground')+'</g><g data-map-screen-annotations="">'+serializeAnnotations(root,options,viewId,'screen')+mapViewExportMarker(viewId,'screen')+'</g>');return output.finish();
}
export function insetField(inset:MapInsetFrame,attributes=''):string{const f=inset.frame;return inset.shape==='ellipse'?`<ellipse cx="${f.width/2}" cy="${f.height/2}" rx="${f.width/2}" ry="${f.height/2}" ${attributes}/>`:inset.shape==='polygon'?`<polygon points="${inset.field.map(p=>p.x+','+p.y).join(' ')}" ${attributes}/>`:`<rect width="${f.width}" height="${f.height}" ${attributes}/>`;}
export function serializeInset(inset:MapInsetFrame,options:MapOptions,selectedId:string|null|undefined,selectedArea:MapOptions['selectedArea'],namespace:string,includePoints=true,rootFrame:MapFrame=inset.frame,imageNamespace=namespace,omitPoints?:ReadonlySet<string>):string{
  const b=inset.bounds,f=inset.frame,patternNamespace=namespace+'-view-'+Math.max(0,rootFrame.insets.findIndex(view=>view.id===inset.id)+1),id=namespace+'-inset-'+Array.from(inset.id).map(c=>c.codePointAt(0)!.toString(16)).join('-');
  return `<svg data-map-inset="${e(inset.id)}" class="nm-inset-surface" style="width:${b.right-b.left}px;height:${b.bottom-b.top}px;max-width:none;overflow:hidden" x="${b.left}" y="${b.top}" width="${b.right-b.left}" height="${b.bottom-b.top}" viewBox="0 0 ${f.width} ${f.height}" overflow="hidden" tabindex="0" role="group" aria-label="${e(inset.name)}"><title>${e(inset.name)}</title><defs><clipPath id="${id}" clipPathUnits="userSpaceOnUse" clip-rule="evenodd">${insetField(inset)}</clipPath></defs><g data-inset-clip="" clip-path="url(#${id})"><rect data-inset-background="" width="${f.width}" height="${f.height}" fill="${inset.background}" pointer-events="all"/>${serializeScene(f,options,selectedId,includePoints,selectedArea,inset.id,rootFrame,patternNamespace,imageNamespace,omitPoints)}</g><g data-inset-border="" pointer-events="none">${insetField(inset,`fill="none" stroke="${inset.borderColor}" stroke-width="${inset.borderWidth}" vector-effect="non-scaling-stroke"`)}</g></svg>`;
}
export function serializeMapSvg(frame:MapFrame,options:MapOptions={},selectedId?:string|null,includePointLayers=true,selectedArea:MapOptions['selectedArea']=options.selectedArea,namespace=svgNamespace(),includeInsets=true,pointBitmaps?:ReadonlyMap<string,ReadonlySet<string>>):string{
  const appearance=getFrameMapAppearance(frame,options),clip=namespace+'-frame-clip',border=appearance.borderWidth,output=new SvgBuilder(),itemPaint=includeInsets?mapItemSvgScene(frame):undefined;
  if(includePointLayers)checkVectorPoints([{id:'main',frame},...(includeInsets?frame.insets:[])].reduce((count,view)=>count+view.frame.markers.length+view.frame.pointLayers.reduce((n,layer)=>n+(pointBitmaps?.get(view.id)?.has(layer.id)?0:layer.drawCount),0),0));
  output.append(`<svg xmlns="http://www.w3.org/2000/svg" width="${frame.width}" height="${frame.height}" viewBox="0 0 ${frame.width} ${frame.height}" role="img" aria-label="${e(options.title??'Mapa')}" data-neural-map="" font-family="${e(appearance.fontFamily)}"${itemPaint?.attributes??''}><title>${e(options.title??'Neural Maps')}</title><desc>${e(options.description??frame.source.attribution)}</desc>${itemPaint?.css??''}`);
  if(options.pointImages)output.append(serializePointImageDefinitions(frame,options.pointImages,namespace,options));
  output.append(`<defs><clipPath id="${clip}"><rect data-map-frame-clip="" width="${frame.width}" height="${frame.height}" rx="${appearance.borderRadius}"/></clipPath></defs><g clip-path="url(#${clip})"><rect data-map-background="" width="${frame.width}" height="${frame.height}" fill="${appearance.background}"/>`);
  output.append(serializeScene(frame,options,selectedId,includePointLayers,selectedArea,'main',frame,namespace+'-view-0',namespace,pointBitmaps?.get('main')));output.append('<g data-map-insets="">');
  if(includeInsets)for(const inset of frame.insets)output.append(serializeInset(inset,options,selectedId,selectedArea,namespace,includePointLayers,frame,namespace,pointBitmaps?.get(inset.id)));
  output.append('</g><!--neural-map-export-layers-->');output.append(serializeLayerLegend(frame,options));output.append(serializeMapColorLegends(frame,options,namespace));output.append(serializeMapBubbleLegends(frame,options,namespace,{resources:options.pointImages,namespace,includeDefinitions:false}));output.append('<g data-map-raster-credits="">'+serializeRasterCredits(frame)+'</g>');
  if(border)output.append(`<rect data-map-border="" x="${border/2}" y="${border/2}" width="${Math.max(0,frame.width-border)}" height="${Math.max(0,frame.height-border)}" rx="${Math.max(0,appearance.borderRadius-border/2)}" fill="none" stroke="${appearance.borderColor}" stroke-width="${border}" pointer-events="none"/>`);output.append('</g></svg>');return output.finish();
}

/** DOM-free SVG serialization; callable without document, window or browser globals. */
export function renderMapSvg(data:PreparedMap,options:MapOptions={}):MapResult<string>{const result=planWebMap(data,options);if(result.status==='invalid')return result;try{const resources=options.pointImages,ready=pointImageExportReady(result.value,resources,options);if(ready.status==='invalid')return ready;const value=serializeMapSvg(result.value,options,options.selectedId);if(options.pointImages!==resources||(resources?.getState().revision??0)!==ready.value.revision)throw new MapRenderError('POINT_IMAGE_STORE_CHANGED','Image resources changed during map export.','pointImages');return {status:'ok',value};}catch(error){return {status:'invalid',diagnostic:error instanceof MapRenderError?error.diagnostic:imageDiagnostic(error,'SVG_RENDER_FAILED')};}}
const cell=(x:unknown)=>{let s=String(x??'');if(typeof x!=='number'&&/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
const csv=(rows:readonly (readonly unknown[])[])=>rows.map(row=>row.map(cell).join(',')).join('\r\n');
export function exportMapCsv(frame:MapFrame):string{return csv([['id','name','value','availability'],...frame.baseFeatures.map(f=>[f.id,f.name,f.value,f.availability])]);}
/** Exports originals, including offscreen members hidden behind clusters. */
export function exportPointsCsv(options:MapOptions):string{
 const layers=options.pointLayers??[],planar=layers.some(layer=>layer.coordinateSpace==='planar'),header=['layer','id','name',...(planar?['x','y']:['longitude','latitude']),'value','availability','source_feature_id','color_value','color_availability',...(planar?['coordinateSpace']:[])];
 return csv([header,...layers.flatMap(layer=>{
  const tail=planar?[layer.coordinateSpace]:[];
  if(layer.regionData){const placed=new Map(layer.points.map(point=>[point.id,point]));return layer.regionData.map(row=>{const id=row.id??row.featureId,point=placed.get(id);return [layer.id,id,point?.name??id,point?.coordinate[0],point?.coordinate[1],row.value,getPreparedPointAvailability(layer,id),row.featureId,row.colorValue,row.colorValue===undefined?'absent':row.colorValue===null?'null':'value',...tail];});}
  return layer.points.map(point=>[layer.id,point.id,point.name??point.id,point.coordinate[0],point.coordinate[1],point.value,getPreparedPointAvailability(layer,point.id),'',point.colorValue,point.colorValue===undefined?'absent':point.colorValue===null?'null':'value',...tail]);
 })]);
}

export function exportAreasCsv(options:MapOptions):string{return csv([['layer','id','name','value','availability'],...(options.areaLayers??[]).flatMap(layer=>{const values=new Map(layer.values.map(v=>[v.featureId,v.value]));return layer.map.features.map(f=>[layer.id,f.id,f.name,values.get(f.id),!values.has(f.id)?'absent':values.get(f.id)===null?'null':'value']);})]);}

export function exportTilesCsv(options:MapOptions):string{return csv([['layer','id','name','x','y','value','availability'],...(options.tileLayers??[]).flatMap(layer=>layer.data.map(p=>[layer.id,p.id,p.name,p.x,p.y,p.value,p.value===undefined?'absent':p.value===null?'null':'value']))]);}

export function exportRoutesCsv(options:MapOptions):string{
 const layers=options.routeLayers??[],planar=layers.some(layer=>layer.coordinateSpace==='planar');
 return csv([['layer','id','name','value','coordinates','availability','color_value','color_availability',...(planar?['coordinateSpace']:[])],...layers.flatMap(layer=>layer.routes.map(route=>{const present=getPreparedRouteAvailability(layer,route.id);return [layer.id,route.id,route.name,present==='absent'?undefined:route.value,JSON.stringify(route.coordinates),present,route.colorValue,route.colorValue===undefined?'absent':route.colorValue===null?'null':'value',...(planar?[layer.coordinateSpace]:[])];}))]);
}
