import type {MapDiagnostic,MapFrame,MapResult,PreparedContourLayers} from '@neural-maps/core';
import {encodeContourFieldImage,renderContourFieldImage,serializeContourFieldImage} from './contour-field-image.js';
import type {ContourFieldImageOptions,EncodedContourFieldImage} from './contour-field-image.js';
import type {MapController} from './types.js';
import {getMapSlotContentTarget,getMapSlotTarget,mapSlotPixelTransform} from './view-registry.js';

export interface ContourFieldOverlayOptions extends Omit<ContourFieldImageOptions,'viewId'|'signal'|'includeValues'> {
  readonly onState?:(state:ContourFieldOverlayState)=>void;
}
export interface ContourFieldOverlayState {
  readonly status:'pending'|'ready'|'hidden'|'invalid'|'destroyed';
  readonly diagnostic?:MapDiagnostic;
}
export interface ContourFieldOverlay {
  getState():ContourFieldOverlayState;
  whenReady():Promise<MapResult<ContourFieldOverlayState>>;
  destroy():void;
}

interface Target {readonly id:string;readonly frame:MapFrame;}
interface Mounted {readonly image:SVGImageElement;readonly content:SVGElement;readonly opacity:string;readonly removeExport:()=>void;}
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:{code,message,path:'contourFieldOverlay'}});
const cancelled=()=>invalid('CONTOUR_OVERLAY_SUPERSEDED','The view changed while drawing the contour field.');
let sequence=0;
const ownership=new WeakMap<MapController,Set<string>>();

/** Display an optional continuous field in the band layer’s paint slot. Picking stays vector-based. */
export function createContourFieldOverlay(map:MapController,contours:PreparedContourLayers,options:ContourFieldOverlayOptions={}):MapResult<ContourFieldOverlay>{
  const preparedField=contours?.field,layer=contours?.bands;
  if(map.isDestroyed()||!preparedField||!layer||!map.captureState().options.areaLayers?.includes(layer))
    return invalid('CONTOUR_FIELD_SOURCE_REQUIRED','Provide a prepared contour field and its mounted band layer.');
  const field=preparedField;
  const {onState,...renderOptions}=options??{};
  if(onState!==undefined&&typeof onState!=='function')return invalid('INVALID_CONTOUR_OVERLAY_OPTIONS','Expected an optional state callback.');
  const resolution=renderOptions.resolution??.75;
  if(!Number.isFinite(resolution)||resolution<.125||resolution>4)
    return invalid('INVALID_CONTOUR_OVERLAY_OPTIONS','Use a resolution between 0.125 and 4.');
  const root=map.getElement(),document=root.ownerDocument,id='contour-field-'+(++sequence);
  const owned=ownership.get(map)??new Set<string>();
  if(owned.has(layer.id))return invalid('CONTOUR_OVERLAY_EXISTS','A continuous field already owns this band layer.');
  owned.add(layer.id);
  ownership.set(map,owned);
  const drawTarget={kind:'area' as const,layerId:layer.id};
  const mounted:Mounted[]=[];
  let current:MapFrame|undefined,abort:AbortController|undefined,released=false;
  let state:ContourFieldOverlayState=Object.freeze({status:'pending'}),readiness:Promise<MapResult<ContourFieldOverlayState>>=Promise.resolve({status:'ok',value:state});
  let releaseFrame=()=>{},releaseDestroy=()=>{},releaseGuard=()=>{};
  const owns=()=>map.captureState().options.areaLayers?.includes(layer);
  function update(status:ContourFieldOverlayState['status'],diagnostic?:MapDiagnostic):ContourFieldOverlayState{
    state=Object.freeze({status,...(diagnostic?{diagnostic}:{})});
    try{onState?.(state);}catch{/* State callbacks cannot interrupt painting or cleanup. */}
    return state;
  }
  function clear(){
    abort?.abort();
    for(const output of mounted.splice(0)){
      output.image.remove();
      output.removeExport();
      if(output.opacity)output.content.style.setProperty('opacity',output.opacity);
      else output.content.style.removeProperty('opacity');
    }
  }
  function targets(frame:MapFrame):Target[]{
    if(map.captureState().options.hiddenColorClasses?.layers?.[layer.id]?.length)return [];
    return [{id:'main',frame},...frame.insets.map(inset=>({id:inset.id,frame:inset.frame}))].filter(view=>
      view.frame.areaLayers.some(area=>area.id===layer.id&&area.features.some(feature=>feature.bounds)));
  }
  function attach(frame:MapFrame,target:Target,encoded:EncodedContourFieldImage):MapResult<true>{
    const slot=getMapSlotTarget(root,target.id,drawTarget),content=getMapSlotContentTarget(root,target.id,drawTarget);
    if(!slot||!content)return invalid('CONTOUR_OVERLAY_SLOT_UNAVAILABLE','The original band drawing slot is unavailable.');
    const image=document.createElementNS('http://www.w3.org/2000/svg','image');
    image.setAttribute('data-contour-field',target.id);
    image.setAttribute('aria-hidden','true');
    image.setAttribute('pointer-events','none');
    image.setAttribute('preserveAspectRatio','none');
    image.setAttribute('href',encoded.url);
    image.setAttribute('width',String(target.frame.width));
    image.setAttribute('height',String(target.frame.height));
    image.setAttribute('opacity',String(layer.style.opacity));
    const transform=mapSlotPixelTransform(target.frame,drawTarget);
    if(transform)image.setAttribute('transform',transform);
    const opacity=content.style.getPropertyValue('opacity')??'';
    const removeExport=map.registerExportLayer(id+'-'+mounted.length,(exportFrame)=>{
      if(exportFrame!==frame)return cancelled();
      const serialized=serializeContourFieldImage(encoded,'view');
      return serialized.status==='invalid'?serialized:{status:'ok',value:`<g opacity="${layer.style.opacity}">${serialized.value}</g>`};
    },{position:'geometry',viewId:target.id,replaceAreaLayer:layer.id});
    mounted.push({image,content,opacity,removeExport});
    content.style.setProperty('opacity','0');
    slot.append(image);
    return {status:'ok',value:true};
  }
  function synchronize(){
    if(released)return;
    const frame=map.getFrame();
    if(frame===current)return;
    current=frame;
    clear();
    const views=owns()?targets(frame):[];
    if(!views.length){readiness=Promise.resolve({status:'ok',value:update('hidden')});return;}
    const pixelCount=views.reduce((total,view)=>total+Math.ceil(view.frame.width*resolution)*Math.ceil(view.frame.height*resolution),0);
    if(pixelCount>4_194_304){
      const result=invalid('CONTOUR_OVERLAY_BUDGET','Contour views exceed the combined pixel budget.');
      readiness=Promise.resolve(result);
      update('invalid',result.diagnostic);
      return;
    }
    abort=new AbortController();
    const signal=abort.signal,live=()=>!signal.aborted&&!released&&frame===map.getFrame()&&owns();
    readiness=(async()=>{
      const output:{target:Target;encoded:EncodedContourFieldImage}[]=[];
      let chars=0;
      for(const target of views){
        const rendered=await renderContourFieldImage(frame,field,{...renderOptions,colorScale:renderOptions.colorScale??layer.colorScale,resolution,viewId:target.id,signal});
        if(!live())return cancelled();
        if(rendered.status==='invalid')return rendered;
        const encoded=encodeContourFieldImage(rendered.value,document);
        if(encoded.status==='invalid')return encoded;
        chars+=encoded.value.url.length;
        if(chars>32_000_000)return invalid('CONTOUR_OVERLAY_BUDGET','Contour images exceed the combined encoded budget.');
        output.push({target,encoded:encoded.value});
      }
      if(!live())return cancelled();
      for(const {target,encoded} of output){
        const result=attach(frame,target,encoded);
        if(result.status==='invalid')return result;
      }
      return {status:'ok' as const,value:update('ready')};
    })().catch(()=>invalid('CONTOUR_OVERLAY_FAILED','Unable to mount the projected contour field.')).then(result=>{
      if(live()&&result.status==='invalid'){clear();update('invalid',result.diagnostic);}
      return result;
    });
    update('pending');
  }
  function destroy(){
    if(released)return;
    released=true;
    releaseFrame();
    releaseDestroy();
    clear();
    releaseGuard();
    owned.delete(layer.id);
    update('destroyed');
  }
  try{
    releaseGuard=map.registerExportLayer(id+'-guard',()=>{
      synchronize();
      if(state.status==='pending')return invalid('CONTOUR_FIELD_NOT_READY','Wait for contour.whenReady() before exporting the continuous field.');
      return {status:'ok',value:''};
    });
    releaseFrame=map.subscribe(synchronize,{types:['render']});
    releaseDestroy=map.onDestroy(destroy);
    synchronize();
  }catch{
    destroy();
    return invalid('CONTOUR_OVERLAY_FAILED','Unable to register the contour field with the map.');
  }
  return {status:'ok',value:Object.freeze({getState:()=>state,whenReady:()=>readiness,destroy})};
}
