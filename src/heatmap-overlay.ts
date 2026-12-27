import {replaceMapContent} from './render-fragment.js';
import {prepareHeatmapGrid,createHeatmapSampler,createHeatmapColorSampler,mapInsetAt,pixelToLonLat} from '@neural-maps/core';
import type {PreparedHeatmapGrid,HeatmapGridOptions,PreparedAreaLayer,MapFrame,MapResult,ColorScale,AreaLayerFrame,HeatmapSample,HeatmapSampler,Position} from '@neural-maps/core';
import type {MapController} from './types.js';
import {getMapSlotTarget,getMapSlotContentTarget,mapSlotPixelTransform} from './view-registry.js';
import {renderHeatmapImage,encodeHeatmapImage,serializeHeatmapImage} from './heatmap-interpolation.js';
import type {HeatmapImageOptions,EncodedHeatmapImage} from './heatmap-interpolation.js';
import {heatmapBlurRadius,heatmapFeatherBudget,MAX_HEATMAP_EDGE_FEATHER} from './heatmap-blur.js';
import {prepareHeatmapColorMask} from './heatmap-color-mask.js';
import {getFrameMapAppearance,regionStyleAttributes,resolveRegionStyle} from './appearance.js';
import {cameraMatrix} from './svg.js';
import {SvgBuilder} from './svg-budget.js';

type Diagnostic=Extract<MapResult<never>,{status:'invalid'}>['diagnostic'];
type RenderOptions=Omit<HeatmapImageOptions,'viewId'|'signal'|'onProgress'>;
export interface HeatmapOverlayOptions extends Omit<RenderOptions,'colorClassMask'> {
  readonly layerId:string;readonly enabled?:boolean;
  /** Paint the original region strokes above the interpolated image. */
  readonly showSourceBorders?:boolean;
  readonly gridOptions?:Pick<HeatmapGridOptions,'irregular'|'maxSourceCells'|'maxGridCells'|'maxBufferBytes'>;
  readonly maxTotalPixels?:number;readonly maxTotalBufferBytes?:number;readonly maxEncodedChars?:number;
  readonly onState?:(state:HeatmapOverlayState)=>void;readonly onError?:(diagnostic:Diagnostic)=>void;
}
export interface HeatmapOverlayState {
  readonly status:'pending'|'ready'|'error'|'hidden'|'disabled'|'destroyed';readonly revision:number;readonly sourceCount:number;
  readonly views:readonly Readonly<{id:string;status:'pending'|'ready'|'error';width:number;height:number;sampledCount:number}>[];
  readonly diagnostic:Diagnostic|undefined;
}
export interface HeatmapOverlay {
  getState():HeatmapOverlayState;getGrid():PreparedHeatmapGrid;
  refresh():MapResult<HeatmapOverlayState>;setEnabled(enabled:boolean):MapResult<HeatmapOverlayState>;
  sample(x:number,y:number):MapResult<HeatmapSample|undefined>;
  setGrid(grid:PreparedHeatmapGrid):MapResult<HeatmapOverlayState>;
  updateOptions(options:Partial<Omit<HeatmapOverlayOptions,'layerId'>>):MapResult<HeatmapOverlayState>;
  whenReady():Promise<MapResult<HeatmapOverlayState>>;destroy():void;
}
interface Target {id:string;frame:MapFrame;layer:AreaLayerFrame;}
interface Entry {id:string;key:string;encoded:EncodedHeatmapImage|undefined;node:SVGImageElement|undefined;removeExport:()=>void;failed:boolean;
  borders?:{node:SVGGElement;features:MapFrame['baseFeatures'];appearance:ReturnType<typeof getFrameMapAppearance>};
}
const fail=(code:string,message:string):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'heatmapOverlay'}}),svgNS='http://www.w3.org/2000/svg';let sequence=0;
const modelIds=new WeakMap<object,number>();let modelSequence=0;const modelId=(object:object)=>{let id=modelIds.get(object);if(id===undefined){id=++modelSequence;modelIds.set(object,id);}return id;};
type EffectiveCell=Readonly<{id:string;name?:string;coordinate:Position;value?:number|null}>;
const effectiveCells=new WeakMap<PreparedAreaLayer,readonly EffectiveCell[]>();
function measurements(layer:PreparedAreaLayer):readonly EffectiveCell[]{let cells=effectiveCells.get(layer);if(!cells){const values=new Map(layer.values.map(row=>[row.featureId,row.value]));cells=Object.freeze(layer.cellData!.map(cell=>Object.freeze({id:cell.id,name:cell.name,coordinate:cell.coordinate,...(values.has(cell.id)?{value:values.get(cell.id)}:{})})));effectiveCells.set(layer,cells);}return cells;}
function sameCells(grid:PreparedHeatmapGrid,cells:readonly EffectiveCell[]):boolean{return grid.cells.length===cells.length&&grid.cells.every((cell,i)=>{const other=cells[i]!;return cell.id===other.id&&cell.name===(other.name??other.id)&&cell.value===other.value&&cell.coordinate[0]===other.coordinate[0]&&cell.coordinate[1]===other.coordinate[1];});}
function paletteCopy(scale:ColorScale|undefined):ColorScale|undefined{if(scale===undefined)return;return Object.freeze({...(scale.domain?{domain:Object.freeze([...scale.domain]) as readonly[number,number]}:{}),...(scale.colors?{colors:Object.freeze([...scale.colors]) as readonly[string,string]}:{}),...(scale.stops?{stops:Object.freeze(scale.stops.map(stop=>Object.freeze({offset:stop.offset,color:stop.color})))}:{}),...(scale.classes?{classes:Object.freeze(scale.classes.map(entry=>Object.freeze({...(entry.from===undefined?{}:{from:entry.from}),...(entry.to===undefined?{}:{to:entry.to}),color:entry.color,...(entry.name===undefined?{}:{name:entry.name})})))}:{}),...(scale.type?{type:scale.type}:{}),...(scale.reversed===undefined?{}:{reversed:scale.reversed}),...(scale.missingColor?{missingColor:scale.missingColor}:{})});}
function validated(options:HeatmapOverlayOptions,grid:PreparedHeatmapGrid):MapResult<HeatmapOverlayOptions>{
  if(options&&typeof options==='object'&&'colorClassMask'in options)return fail('INVALID_HEATMAP_COLOR_MASK','Overlay class masks follow the bound layer. Use map hiddenColorClasses for presentation.');
  if(!options||typeof options!=='object'||Array.isArray(options)||typeof options.layerId!=='string'||!options.layerId||options.enabled!==undefined&&typeof options.enabled!=='boolean'||options.onState!==undefined&&typeof options.onState!=='function'||options.onError!==undefined&&typeof options.onError!=='function')return fail('INVALID_HEATMAP_OVERLAY','Expected a source layer ID, boolean enablement and callbacks.');
  const ranges:[number,number,number][]=[[options.resolution??1,.125,4],[options.maxPixels??1048576,1,4194304],[options.maxBufferBytes??33554432,4,134217728],[options.maxWork??16777216,1,134217728],[options.chunkRows??16,1,256],[options.maxTotalPixels??4194304,1,16777216],[options.maxTotalBufferBytes??67108864,4,268435456],[options.maxEncodedChars??32000000,1,128000000]];
  if(options.blur!==undefined&&(!Number.isFinite(options.blur)||options.blur<0||options.blur>8))return fail('INVALID_HEATMAP_OVERLAY','Blur must be from zero through eight logical view pixels.');
  if(options.edgeFeather!==undefined&&(!Number.isFinite(options.edgeFeather)||options.edgeFeather<0||options.edgeFeather>MAX_HEATMAP_EDGE_FEATHER)||options.showSourceBorders!==undefined&&typeof options.showSourceBorders!=='boolean')return fail('INVALID_HEATMAP_OVERLAY','Expected a bounded edge feather and boolean source border visibility.');
  if(ranges.some(([value,min,max])=>!Number.isFinite(value)||value<min||value>max)||ranges.slice(1).some(([value])=>!Number.isInteger(value))||options.method!==undefined&&!['bilinear','nearest'].includes(options.method)||options.includeValues!==undefined&&typeof options.includeValues!=='boolean'||options.yieldControl!==undefined&&typeof options.yieldControl!=='function')return fail('INVALID_HEATMAP_OVERLAY','Expected bounded render and aggregate resource options.');
  const limits=options.gridOptions;if(limits!==undefined&&(!limits||typeof limits!=='object'||Array.isArray(limits)||limits.irregular!==undefined&&!['reject','nearest'].includes(limits.irregular)||[[limits.maxSourceCells,1,1000000],[limits.maxGridCells,1,4194304],[limits.maxBufferBytes,1024,536870912]].some(([value,min,max])=>value!==undefined&&(!Number.isInteger(value)||value<min!||value>max!))))return fail('INVALID_HEATMAP_OVERLAY','Expected bounded source-grid budgets.');
  const sampler=createHeatmapSampler(grid,{sourceIds:options.sourceIds});if(sampler.status==='invalid')return sampler;const colors=createHeatmapColorSampler(grid,options.colorScale);if(colors.status==='invalid')return colors;
  return {status:'ok',value:Object.freeze({...options,colorScale:paletteCopy(options.colorScale),sourceIds:options.sourceIds?Object.freeze([...options.sourceIds]):undefined,gridOptions:options.gridOptions?Object.freeze({...options.gridOptions}):undefined})};
}

function serializeSourceBorders(frame:MapFrame,appearance:ReturnType<typeof getFrameMapAppearance>):string{
  const svg=new SvgBuilder();
  for(const feature of frame.baseFeatures){
    const path=feature.boundaryPath??feature.path;
    if(!path)continue;
    const style=resolveRegionStyle(feature,appearance,'normal','area');
    if(style.stroke==='none'||style.strokeWidth===0||style.opacity===0)continue;
    svg.append(`<path d="${path}" ${regionStyleAttributes(style,'area','none',style.stroke,true)} vector-effect="non-scaling-stroke"/>`);
  }
  return svg.finish();
}

/** Optional owner for an existing GeoHeatmap layer. Its image replaces visual cells; Core identities/picking remain intact. */
export function createHeatmapOverlay(map:MapController,initialGrid:PreparedHeatmapGrid,initialOptions:HeatmapOverlayOptions):MapResult<HeatmapOverlay>{
  if(map.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');const optionsResult=validated(initialOptions,initialGrid);if(optionsResult.status==='invalid')return optionsResult;
  let options=optionsResult.value,grid=initialGrid,enabled=options.enabled??true,destroyed=false,revision=0,busy=false,repeat=false,lastSource:PreparedAreaLayer|undefined;
  const original=map.captureState().options.areaLayers?.find(layer=>layer.id===options.layerId);if(!original||original.kind!=='geoheatmap'||!original.cellData)return fail('GEOHEATMAP_LAYER_REQUIRED','Interpolation must bind to an existing prepared GeoHeatmap layer.');if(!sameCells(grid,measurements(original)))return fail('HEATMAP_SOURCE_MISMATCH','The interpolation grid must retain original cell IDs/coordinates and the layer’s currently applied measurements in source order.');if(original.cellSize&&(grid.colSize!==original.cellSize[0]||grid.rowSize!==original.cellSize[1]))return fail('HEATMAP_SOURCE_SIZE_MISMATCH','The interpolation grid must use the source’s declared cell size.');lastSource=original;
  const id='nm-heatmap-overlay-'+(++sequence),document=map.getElement().ownerDocument,entries=new Map<string,Entry>(),hidden=new Map<SVGElement,string>(),gridDefaults={colSize:grid.colSize,rowSize:grid.rowSize,missing:grid.missing,interpolateAroundMissing:grid.interpolateAroundMissing,irregular:grid.layout==='irregular'?'nearest' as const:'reject' as const,wrapLongitude:grid.wrapLongitude,tolerance:grid.tolerance,maxSourceCells:Math.max(100000,grid.cells.length),maxGridCells:Math.max(1000000,grid.columns*grid.rows),maxBufferBytes:Math.max(67108864,grid.bufferBytes)};
  const membership=new Map<string,{layer:AreaLayerFrame;filter:readonly string[]|undefined;grid:PreparedHeatmapGrid;ids:readonly string[]}>(),paletteKeys=new WeakMap<object,string>();
  const inspectors=new Map<string,{grid:PreparedHeatmapGrid;ids:readonly string[];method:HeatmapImageOptions['method'];sampler:HeatmapSampler;hiddenClasses:readonly number[]|undefined;scale:ColorScale;visibleValue:((value:number)=>boolean)|undefined}>();
  let hookSequence=0;let state:HeatmapOverlayState=Object.freeze({status:enabled?'pending':'disabled',revision,sourceCount:grid.cells.length,views:Object.freeze([]),diagnostic:undefined}),abort:AbortController|undefined,job:Promise<void>=Promise.resolve(),readiness:Promise<MapResult<HeatmapOverlayState>>=Promise.resolve({status:'ok',value:state}),settle:((result:MapResult<HeatmapOverlayState>)=>void)|undefined,removeEvent=()=>{},removeDestroy=()=>{},removeGuard=()=>{};
  const notify=()=>{try{options.onState?.(state);}catch{/* Observers cannot interrupt owner transactions. */}};
  const report=(diagnostic:Diagnostic)=>{try{options.onError?.(diagnostic);}catch{/* Cleanup remains deterministic if an observer fails. */}};
  const updateState=(status:HeatmapOverlayState['status'],diagnostic?:Diagnostic)=>{state=Object.freeze({status,revision,sourceCount:grid.cells.length,diagnostic,views:Object.freeze([...entries.values()].map(entry=>Object.freeze({id:entry.id,status:entry.failed?'error' as const:entry.encoded?'ready' as const:'pending' as const,width:entry.encoded?.source.width??0,height:entry.encoded?.source.height??0,sampledCount:entry.encoded?.source.sampledCount??0})))});notify();};
  const finish=(result:MapResult<HeatmapOverlayState>)=>{const resolve=settle;settle=undefined;resolve?.(result);};
  const cancel=(diagnostic:Diagnostic)=>{abort?.abort();abort=undefined;finish({status:'invalid',diagnostic});};
  const clearImage=(entry:Entry)=>{entry.node?.removeAttribute('href');entry.node?.remove();entry.node=undefined;entry.borders?.node.remove();entry.borders=undefined;entry.encoded=undefined;};
  const restore=(node:SVGElement,opacity:string)=>{if(opacity)node.style.setProperty('opacity',opacity);else node.style.removeProperty('opacity');};
  const restoreAll=()=>{for(const [node,opacity]of hidden)restore(node,opacity);hidden.clear();};
  function geometry(viewId:string):SVGElement|undefined{return getMapSlotTarget(map.getElement(),viewId,{kind:'area',layerId:options.layerId});}
  const targets=(frame:MapFrame):Target[]=>[{id:'main',frame},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame}))].flatMap(view=>{const layer=view.frame.areaLayers.find(layer=>layer.id===options.layerId);return layer&&layer.features.some(feature=>feature.bounds!==undefined)&&layer.style.opacity>0?[{...view,layer}]:[];});
  function hideSources(views:readonly Target[]){const retained=new Set<SVGElement>();for(const target of views){const group=getMapSlotContentTarget(map.getElement(),target.id,{kind:'area',layerId:options.layerId});if(group){retained.add(group);if(!hidden.has(group))hidden.set(group,group.style.getPropertyValue('opacity'));group.style.opacity='0';}}for(const [group,opacity]of hidden)if(!retained.has(group)){restore(group,opacity);hidden.delete(group);}}
  function source():MapResult<PreparedAreaLayer|undefined>{
    const layer=map.captureState().options.areaLayers?.find(layer=>layer.id===options.layerId);if(!layer)return {status:'ok',value:undefined};if(layer.kind!=='geoheatmap'||!layer.cellData)return fail('GEOHEATMAP_LAYER_REQUIRED','The bound layer no longer contains original geographic measurement cells.');
    if(layer!==lastSource){const cells=measurements(layer),colSize=layer.cellSize?.[0]??gridDefaults.colSize,rowSize=layer.cellSize?.[1]??gridDefaults.rowSize;if(!sameCells(grid,cells)||grid.colSize!==colSize||grid.rowSize!==rowSize){const prepared=prepareHeatmapGrid(cells,{...gridDefaults,...options.gridOptions,colSize,rowSize});if(prepared.status==='invalid')return prepared;const filter=createHeatmapSampler(prepared.value,{sourceIds:options.sourceIds});if(filter.status==='invalid')return filter;grid=prepared.value;inspectors.clear();}lastSource=layer;}
    if(options.colorScale===undefined&&Object.keys(layer.colors).length)return fail('HEATMAP_CELL_COLORS_REQUIRE_PALETTE','Choose an explicit numeric interpolation palette when source cells have individual color overrides.');return {status:'ok',value:layer};
  }
  const renderOptions=(layer:PreparedAreaLayer):RenderOptions=>{const layerScale=map.getFrame().colorAxes?.find(axis=>axis.layers.includes(layer.id))?.scale??layer.colorScale;
    const hiddenClasses=map.captureState().options.hiddenColorClasses?.layers?.[layer.id];return {method:options.method,colorScale:options.colorScale??layerScale,...(hiddenClasses?.length?{colorClassMask:{colorScale:layerScale,hiddenClasses}}:{}),resolution:options.resolution,blur:options.blur,edgeFeather:options.edgeFeather,maxPixels:options.maxPixels,maxBufferBytes:options.maxBufferBytes,maxWork:options.maxWork,chunkRows:options.chunkRows,includeValues:options.includeValues,yieldControl:options.yieldControl};};
  function sourceIds(target:Target):readonly string[]{const previous=membership.get(target.id);if(previous?.layer===target.layer&&previous.filter===options.sourceIds&&previous.grid===grid)return previous.ids;const filter=options.sourceIds?new Set(options.sourceIds):undefined,ids=target.layer.features.filter(feature=>feature.bounds!==undefined).map(feature=>feature.id).filter(id=>!filter||filter.has(id)),same=previous?.grid===grid&&previous.ids.length===ids.length&&previous.ids.every((id,i)=>id===ids[i]),retained=same?previous.ids:Object.freeze(ids);membership.set(target.id,{layer:target.layer,filter:options.sourceIds,grid,ids:retained});return retained;}
  function key(frame:MapFrame,target:Target,layer:PreparedAreaLayer):string{const view=target.frame,t=view.transform,render=renderOptions(layer),scale=render.colorScale!;let palette=paletteKeys.get(scale);if(palette===undefined){palette=JSON.stringify(scale);paletteKeys.set(scale,palette);}const mask=render.colorClassMask;let maskPalette:string|undefined;if(mask){maskPalette=paletteKeys.get(mask.colorScale);if(maskPalette===undefined){maskPalette=JSON.stringify(mask.colorScale);paletteKeys.set(mask.colorScale,maskPalette);}}return JSON.stringify([modelId(grid),modelId(sourceIds(target)),target.id,view.projectionModel.key,view.width,view.height,t.scale,t.offsetX,t.offsetY,frame.width,frame.height,frame.insets.map(inset=>[inset.id,inset.bounds,inset.shape,inset.field]),{...render,colorScale:palette,...(mask?{colorClassMask:{hiddenClasses:mask.hiddenClasses,colorScale:maskPalette}}:{})},options.yieldControl?modelId(options.yieldControl):0]);}
  function attach(target:Target,entry:Entry){if(!entry.encoded)return;const parent=geometry(target.id);if(!parent)return;let node=entry.node;if(!node){node=document.createElementNS(svgNS,'image');node.setAttribute('data-heatmap-overlay',id);node.setAttribute('data-heatmap-view',target.id);node.setAttribute('pointer-events','none');node.setAttribute('role','img');node.setAttribute('aria-label','Interpolated measurements; original cell picking retained');node.setAttribute('preserveAspectRatio','none');entry.node=node;}node.setAttribute('x','0');node.setAttribute('y','0');node.setAttribute('width',String(target.frame.width));node.setAttribute('height',String(target.frame.height));node.setAttribute('opacity',String(target.layer.style.opacity));if(node.getAttribute('href')!==entry.encoded.url)node.setAttribute('href',entry.encoded.url);const transform=mapSlotPixelTransform(target.frame,{kind:'area',layerId:options.layerId});if(transform===undefined)node.removeAttribute('transform');else node.setAttribute('transform',transform);if(node.parentNode!==parent)parent.append(node);
    if(!options.showSourceBorders){entry.borders?.node.remove();entry.borders=undefined;return;}
    const appearance=getFrameMapAppearance(target.frame,map.captureState().options);
    if(!entry.borders){
      const outline=document.createElementNS(svgNS,'g');
      outline.setAttribute('data-heatmap-source-borders','');
      outline.setAttribute('aria-hidden','true');
      outline.setAttribute('pointer-events','none');
      replaceMapContent(outline,serializeSourceBorders(target.frame,appearance));
      entry.borders={node:outline,features:target.frame.baseFeatures,appearance};
    }else if(entry.borders.features!==target.frame.baseFeatures||entry.borders.appearance!==appearance){
      replaceMapContent(entry.borders.node,serializeSourceBorders(target.frame,appearance));
      entry.borders.features=target.frame.baseFeatures;
      entry.borders.appearance=appearance;
    }
    const outline=entry.borders.node;
    if(outline.parentNode!==parent||outline.previousElementSibling!==node)node.after(outline);
  }
  function budget(frame:MapFrame,views:readonly Target[],next:HeatmapOverlayOptions,model=grid):Diagnostic|undefined{
    const density=next.resolution??1,blur=heatmapBlurRadius(next.blur??0,density)>0,feather=heatmapBlurRadius(next.edgeFeather??0,density)>0,filter=next.sourceIds?new Set(next.sourceIds):undefined;let pixels=0,bytes=0;
    for(const target of views){const width=Math.max(1,Math.ceil(target.frame.width*density)),height=Math.max(1,Math.ceil(target.frame.height*density)),count=width*height,ids=filter?target.layer.features.reduce((sum,feature)=>sum+(feature.bounds!==undefined&&filter.has(feature.id)?1:0),0):target.layer.features.reduce((sum,feature)=>sum+(feature.bounds!==undefined?1:0),0),featherBudget=feather?heatmapFeatherBudget(width,height):undefined,imageBytes=count*((next.includeValues?12:4)+(blur?4:0))+(featherBudget?.bytes??0)+(ids<model.cells.length?model.cells.length:0),index=frame.insets.findIndex(inset=>inset.id===target.id),edges=frame.insets.slice(Math.max(0,index)).reduce((sum,inset)=>sum+(inset.shape==='polygon'?inset.field.length:1),0),work=count*(blur?7:1)+(featherBudget?.work??0)+(height+1)*edges+model.cells.length+ids;
      if(width>8192||height>8192||count>(next.maxPixels??1048576)||imageBytes>(next.maxBufferBytes??33554432))return {code:'HEATMAP_IMAGE_BUDGET',message:'A requested interpolation view exceeds its output budget.',path:'heatmapOverlay'};
      if(work>(next.maxWork??16777216))return {code:'HEATMAP_WORK_BUDGET',message:'Interpolation pixels, ownership and field-edge visits exceed the work budget.',path:'heatmapOverlay'};pixels+=count;bytes+=imageBytes;
    }
    return pixels>(next.maxTotalPixels??4194304)||bytes>(next.maxTotalBufferBytes??67108864)?{code:'HEATMAP_OVERLAY_TOTAL_BUDGET',message:'Combined interpolation views exceed aggregate pixel or typed-buffer budgets.',path:'heatmapOverlay'}:undefined;
  }
  function error(input:Diagnostic){const diagnostic=Object.freeze({...input});if(state.status==='error'&&state.diagnostic?.code===diagnostic.code&&state.diagnostic.message===diagnostic.message)return {status:'invalid',diagnostic} as const;cancel(diagnostic);inspectors.clear();for(const entry of entries.values())clearImage(entry);updateState('error',diagnostic);readiness=Promise.resolve({status:'invalid',diagnostic});report(diagnostic);return {status:'invalid',diagnostic} as const;}
  function synchronize(force=false):MapResult<HeatmapOverlayState>{
    if(destroyed)return fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.');if(busy){repeat=true;return {status:'ok',value:state};}busy=true;
    try{
      let rounds=0;do{repeat=false;if(++rounds>8)return error({code:'HEATMAP_OVERLAY_REENTRANCY',message:'Heatmap state callbacks exceeded the synchronous refresh budget.',path:'heatmapOverlay'});
        const frame=map.getFrame(),prepared=source();if(prepared.status==='invalid')return error(prepared.diagnostic);const layer=prepared.value,views=enabled&&layer?targets(frame):[];
        if(!views.length){const status=enabled?'hidden':'disabled';if(state.status===status&&!entries.size)return {status:'ok',value:state};revision++;cancel({code:'HEATMAP_OVERLAY_SUPERSEDED',message:'Interpolation is no longer visible.',path:'heatmapOverlay'});for(const entry of entries.values()){clearImage(entry);entry.removeExport();}entries.clear();membership.clear();inspectors.clear();restoreAll();updateState(status);readiness=Promise.resolve({status:'ok',value:state});return {status:'ok',value:state};}
        hideSources(views);
        const exceeded=budget(frame,views,options);if(exceeded)return error(exceeded);
        const wanted=new Set(views.map(view=>view.id));for(const [viewId,entry]of entries)if(!wanted.has(viewId)){clearImage(entry);entry.removeExport();entries.delete(viewId);membership.delete(viewId);inspectors.delete(viewId);}
        let changed=force;for(const target of views){const signature=key(frame,target,layer!);let entry=entries.get(target.id);if(!entry){entry={id:target.id,key:'',encoded:undefined,node:undefined,removeExport:()=>{},failed:false};entries.set(target.id,entry);try{entry.removeExport=map.registerExportLayer(id+'-view-'+(++hookSequence),(exportFrame)=>{
              const refreshed=synchronize();if(refreshed.status==='invalid')return refreshed;if(state.status==='hidden'||state.status==='disabled'||state.status==='destroyed')return {status:'ok',value:''};if(state.status!=='ready')return fail('HEATMAP_IMAGE_NOT_READY','Wait for interpolation.whenReady() before exporting this measured field.');const current=targets(exportFrame).find(view=>view.id===target.id),currentSource=source();if(!current||currentSource.status==='ok'&&!currentSource.value)return {status:'ok',value:''};if(currentSource.status==='invalid')return currentSource;if(!entry!.encoded||key(exportFrame,current,currentSource.value!)!==entry!.key)return fail('HEATMAP_IMAGE_STALE','The interpolation image does not match the exported view.');const svg=serializeHeatmapImage(entry!.encoded,'view');if(svg.status==='invalid')return svg;
              const outline=options.showSourceBorders?`<g data-heatmap-source-borders="" aria-hidden="true" pointer-events="none" transform="${cameraMatrix(current.frame)}">${serializeSourceBorders(current.frame,getFrameMapAppearance(current.frame,map.captureState().options))}</g>`:'';
              return {status:'ok',value:`<g opacity="${current.layer.style.opacity}">${svg.value}</g>${outline}`};
            },{position:'geometry',viewId:target.id,replaceAreaLayer:options.layerId});}catch(cause){return error({code:'HEATMAP_EXPORT_REGISTRATION_FAILED',message:cause instanceof Error?cause.message:'Interpolation export registration failed.',path:'heatmapOverlay'});}}
          if(entry.key!==signature||force){clearImage(entry);entry.key=signature;entry.failed=false;changed=true;}else if(entry.encoded)attach(target,entry);
        }
        if(!changed)return state.status==='error'&&state.diagnostic?{status:'invalid',diagnostic:state.diagnostic}:{status:'ok',value:state};
        const pending=views.filter(target=>!entries.get(target.id)!.encoded);for(const target of pending)entries.get(target.id)!.failed=false;if(!pending.length){updateState('ready');return {status:'ok',value:state};}
        revision++;const cycle=revision;inspectors.clear();cancel({code:'HEATMAP_OVERLAY_SUPERSEDED',message:'A newer interpolation request replaced the pending image.',path:'heatmapOverlay'});abort=new AbortController();const signal=abort.signal,capturedGrid=grid,capturedOptions=renderOptions(layer!),previous=job;readiness=new Promise(resolve=>{settle=resolve;});updateState('pending');
        job=previous.catch(()=>{}).then(async()=>{
          if(destroyed||cycle!==revision)return;
          for(const target of pending){
            if(destroyed||cycle!==revision)return;const entry=entries.get(target.id);if(!entry)return;const rendered=await renderHeatmapImage(frame,capturedGrid,{...capturedOptions,sourceIds:sourceIds(target),viewId:target.id,signal});if(destroyed||cycle!==revision)return;
            if(rendered.status==='invalid'){entry.failed=true;error(rendered.diagnostic);return;}const encoded=encodeHeatmapImage(rendered.value,document);if(encoded.status==='invalid'){entry.failed=true;error(encoded.diagnostic);return;}
            const chars=encoded.value.url.length+[...entries.values()].reduce((sum,entry)=>sum+(entry.encoded?.url.length??0),0);if(chars>(options.maxEncodedChars??32000000)){entry.failed=true;error({code:'HEATMAP_ENCODED_TOTAL_BUDGET',message:'Combined interpolation PNGs exceed their encoded-size budget.',path:'heatmapOverlay'});return;}
            const currentFrame=map.getFrame(),currentTarget=targets(currentFrame).find(view=>view.id===target.id),currentSource=source();if(!currentTarget||currentSource.status==='invalid'||!currentSource.value||key(currentFrame,currentTarget,currentSource.value)!==entry.key){synchronize();return;}
            entry.encoded=encoded.value;attach(currentTarget,entry);updateState('pending');
          }
          if(destroyed||cycle!==revision)return;abort=undefined;updateState('ready');finish({status:'ok',value:state});
        }).catch(cause=>{if(!destroyed&&cycle===revision)error({code:'HEATMAP_OVERLAY_FAILED',message:cause instanceof Error?cause.message:'Interpolation owner failed.',path:'heatmapOverlay'});});
      }while(repeat&&!destroyed);return {status:'ok',value:state};
    }finally{busy=false;}
  }
  const owner:HeatmapOverlay={getState:()=>state,getGrid:()=>grid,whenReady:()=>readiness,refresh:()=>synchronize(true),
    sample(x,y){if(destroyed)return fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.');const frame=map.getFrame();if(!enabled||!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>frame.width||y>frame.height)return {status:'ok',value:undefined};const prepared=source();if(prepared.status==='invalid')return prepared;const target=targets(frame).find(target=>target.id===(mapInsetAt(frame,x,y)?.id??'main'));if(!target)return {status:'ok',value:undefined};const ids=sourceIds(target),layer=prepared.value;if(!layer)return {status:'ok',value:undefined};const mask=renderOptions(layer).colorClassMask,hiddenClasses=mask?.hiddenClasses;let cached=inspectors.get(target.id);if(!cached||cached.grid!==grid||cached.ids!==ids||cached.method!==options.method||cached.hiddenClasses!==hiddenClasses||cached.scale!==layer.colorScale){const compiled=createHeatmapSampler(grid,{sourceIds:ids,method:options.method});if(compiled.status==='invalid')return compiled;const visibility=prepareHeatmapColorMask(mask);if(visibility.status==='invalid')return visibility;cached={grid,ids,method:options.method,sampler:compiled.value,hiddenClasses,scale:layer.colorScale,visibleValue:visibility.value};inspectors.set(target.id,cached);}try{const coordinate=pixelToLonLat(frame,x,y,target.id),sample=coordinate&&target.frame.projectionModel.visible(coordinate)?cached.sampler.sample(coordinate):undefined;return {status:'ok',value:sample&&cached.visibleValue&&!cached.visibleValue(sample.value)?undefined:sample};}catch(cause){return fail('HEATMAP_SAMPLE_FAILED',cause instanceof Error?cause.message:'Interpolation inspection failed.');}},
    setEnabled(next){if(typeof next!=='boolean')return fail('INVALID_HEATMAP_OVERLAY','Enablement must be boolean.');if(destroyed)return fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.');if(next){const exceeded=budget(map.getFrame(),targets(map.getFrame()),options);if(exceeded)return {status:'invalid',diagnostic:exceeded};}enabled=next;return synchronize(state.status==='error');},
    setGrid(next){if(destroyed)return fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.');const checked=validated(options,next);if(checked.status==='invalid')return checked;const layer=map.captureState().options.areaLayers?.find(layer=>layer.id===options.layerId);if(!layer?.cellData||!sameCells(next,measurements(layer)))return fail('HEATMAP_SOURCE_MISMATCH','Replacement grid must match original coordinates and currently applied layer measurements.');if(layer.cellSize&&(next.colSize!==layer.cellSize[0]||next.rowSize!==layer.cellSize[1]))return fail('HEATMAP_SOURCE_SIZE_MISMATCH','Replacement grid must retain declared source cell sizes.');if(enabled){const exceeded=budget(map.getFrame(),targets(map.getFrame()),options,next);if(exceeded)return {status:'invalid',diagnostic:exceeded};}grid=next;Object.assign(gridDefaults,{colSize:next.colSize,rowSize:next.rowSize,missing:next.missing,interpolateAroundMissing:next.interpolateAroundMissing,irregular:next.layout==='irregular'?'nearest':'reject',wrapLongitude:next.wrapLongitude,tolerance:next.tolerance});lastSource=layer;return synchronize(true);},
    updateOptions(next){if(destroyed)return fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.');if(!next||typeof next!=='object'||Array.isArray(next))return fail('INVALID_HEATMAP_OVERLAY','Expected interpolation options.');const result=validated({...options,...next,layerId:options.layerId},grid);if(result.status==='invalid')return result;if(next.enabled??enabled){const exceeded=budget(map.getFrame(),targets(map.getFrame()),result.value);if(exceeded)return {status:'invalid',diagnostic:exceeded};const encoded=[...entries.values()].reduce((sum,entry)=>sum+(entry.encoded?.url.length??0),0);if(encoded>(result.value.maxEncodedChars??32000000))return fail('HEATMAP_ENCODED_TOTAL_BUDGET','Existing interpolation images exceed the requested encoded-size budget.');}options=result.value;if(next.enabled!==undefined)enabled=next.enabled;return synchronize(state.status==='error');},
    destroy(){if(destroyed)return;destroyed=true;revision++;cancel({code:'HEATMAP_OVERLAY_DESTROYED',message:'Heatmap interpolation owner was destroyed.',path:'heatmapOverlay'});removeEvent();removeDestroy();removeGuard();for(const entry of entries.values()){clearImage(entry);entry.removeExport();}entries.clear();membership.clear();inspectors.clear();restoreAll();updateState('destroyed');readiness=Promise.resolve(fail('HEATMAP_OVERLAY_DESTROYED','Heatmap interpolation owner was destroyed.'));}
  };
  try{removeGuard=map.registerExportLayer(id+'-guard',()=>{const result=synchronize();if(result.status==='invalid')return result;if(state.status==='pending')return fail('HEATMAP_IMAGE_NOT_READY','Wait for interpolation.whenReady() before exporting this measured field.');return state.status==='error'&&state.diagnostic?{status:'invalid',diagnostic:state.diagnostic}:{status:'ok',value:''};});}catch(cause){owner.destroy();return fail('HEATMAP_EXPORT_REGISTRATION_FAILED',cause instanceof Error?cause.message:'Unable to register interpolation exports.');}
  removeEvent=map.subscribe(()=>{synchronize();},{types:['render','data','visibility']});removeDestroy=map.onDestroy(()=>owner.destroy());const started=synchronize();if(started.status==='invalid'){owner.destroy();return started;}return {status:'ok',value:owner};
}
