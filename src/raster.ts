import {replaceMapContent} from './render-fragment.js';
import type {MapFrame,RasterTile} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import {MapRenderError} from './svg-budget.js';
type TileStatus='loading'|'loaded'|'error';
interface Entry {
  readonly node:SVGImageElement;
  tile:RasterTile;
  status:TileStatus;
  stopListening():void;
  fade?:Animation;
}
interface LayerState {
  readonly id:string;
  readonly provider:object;
  readonly zoom:number;
  readonly group:SVGGElement;
  readonly active:Map<string,Entry>;
  readonly fallback:Map<string,Entry>;
}
const svgNamespace='http://www.w3.org/2000/svg';
const fallbackTileLimit=256;
const tileFadeDuration=160;

function dispose(entry:Entry){
  entry.stopListening();
  const fade=entry.fade;
  entry.fade=undefined;
  fade?.cancel();
  entry.node.removeAttribute('href');
  entry.node.remove();
}

function placeTile(node:SVGImageElement,x:number,y:number,size:number){
  for(const [name,value] of [['x',x],['y',y],['width',size],['height',size]] as const){
    const text=String(value);
    if(node.getAttribute(name)!==text)node.setAttribute(name,text);
  }
}

/** Visible images and one bounded fallback level. The browser owns HTTP and decoded image caching. */
export function rasterRenderer(){
  let notify:MapOptions['onRasterTileEvent'];
  const layers=new Map<string,LayerState>();
  function releaseFallback(layer:LayerState){
    for(const entry of layer.fallback.values())dispose(entry);
    layer.fallback.clear();
  }
  function releaseLayer(layer:LayerState){
    releaseFallback(layer);
    for(const entry of layer.active.values())dispose(entry);
    layer.active.clear();
    layer.group.remove();
  }
  function clear(){
    for(const layer of layers.values())releaseLayer(layer);
    layers.clear();
    notify=undefined;
  }
  function clearCoveredFallback(layer:LayerState){
    if(!layer.fallback.size)return;
    for(const entry of layer.active.values())if(entry.status!=='loaded'||entry.fade)return;
    releaseFallback(layer);
  }
  function fadeTile(entry:Entry,layer:LayerState){
    if(!layer.fallback.size)return;
    const window=entry.node.ownerDocument.defaultView;
    if(window?.matchMedia?.('(prefers-reduced-motion: reduce)').matches||typeof entry.node.animate!=='function')return;
    try{
      const fade=entry.node.animate([{opacity:0},{opacity:1}],{duration:tileFadeDuration,easing:'ease-out'});
      entry.fade=fade;
      const finish=()=>{
        if(entry.fade!==fade)return;
        entry.fade=undefined;
        const current=layers.get(layer.id);
        if(current)clearCoveredFallback(current);
      };
      void fade.finished.then(finish,finish);
    }catch{/* Keep the underlying SVG image visible if animation is unavailable. */}
  }
  function observe(entry:Entry,layerId:string,key:string){
    const settle=(status:'loaded'|'error')=>{
      const current=layers.get(layerId);
      if(!current||current.active.get(key)!==entry||entry.status!=='loading')return;
      entry.status=status;
      entry.stopListening();
      if(status==='loaded')fadeTile(entry,current);
      clearCoveredFallback(current);
      notify?.({layerId,tile:entry.tile,status});
    };
    const loaded=()=>settle('loaded'),failed=()=>settle('error');
    entry.node.addEventListener('load',loaded);
    entry.node.addEventListener('error',failed);
    entry.stopListening=()=>{
      entry.node.removeEventListener('load',loaded);
      entry.node.removeEventListener('error',failed);
    };
  }
  function retainPrevious(previous:LayerState,zoom:number){
    if(previous.zoom===zoom||previous.fallback.size)return;
    for(const [key,entry] of previous.active){
      if(entry.status!=='loaded')continue;
      entry.stopListening();
      entry.fade?.cancel();
      entry.fade=undefined;
      previous.active.delete(key);
      previous.fallback.set(key,entry);
      if(previous.fallback.size===fallbackTileLimit)break;
    }
  }
  function positionFallback(layer:LayerState,frame:MapFrame){
    const world=2*Math.PI*frame.transform.scale;
    const originX=frame.transform.offsetX-world/2,originY=frame.transform.offsetY-world/2;
    for(const [key,entry] of layer.fallback){
      const {z,worldColumn,row}=entry.tile,size=world/2**z;
      const x=originX+worldColumn*size,y=originY+row*size;
      if(x>=frame.width||y>=frame.height||x+size<=0||y+size<=0){
        dispose(entry);
        layer.fallback.delete(key);
        continue;
      }
      const alreadyPlaced=entry.node.parentNode===layer.group&&entry.node.hasAttribute('data-raster-fallback-tile');
      if(!alreadyPlaced){
        entry.node.removeAttribute('data-raster-tile');
        entry.node.setAttribute('data-raster-fallback-tile',entry.tile.key);
        layer.group.prepend(entry.node);
      }
      placeTile(entry.node,x,y,size);
    }
  }
  function paintLayer(group:SVGGElement,layer:MapFrame['rasterLayers'][number],frame:MapFrame,options:MapOptions){
    const provider=options.rasterLayers?.find(candidate=>candidate.id===layer.id)??layer.source;
    let previous=layers.get(layer.id);
    if(previous&&previous.provider!==provider){
      // Remove its images, but leave the group's accepted slot in place.
      releaseFallback(previous);
      for(const entry of previous.active.values())dispose(entry);
      previous=undefined;
    }
    if(previous)retainPrevious(previous,layer.zoom);
    const current:LayerState={
      id:layer.id,provider,zoom:layer.zoom,group,
      active:new Map(),fallback:previous?.fallback??new Map(),
    };
    layers.set(layer.id,current);
    group.setAttribute('opacity',String(layer.opacity));
    const existing=new Map([...group.querySelectorAll<SVGImageElement>('[data-raster-tile]')]
      .map(node=>[node.getAttribute('data-raster-tile')!,node]));
    const priorNodes=new Set([...previous?.active.values()??[],...current.fallback.values()].map(entry=>entry.node));
    const kept=new Set<SVGImageElement>();
    // Move fallback nodes first so they remain beneath the target level even after key reuse.
    positionFallback(current,frame);
    for(const tile of layer.tiles){
      const key=JSON.stringify([tile.key,tile.url]);
      let entry=previous?.active.get(key)??current.fallback.get(key);
      previous?.active.delete(key);
      current.fallback.delete(key);
      let fresh=false;
      if(!entry){
        const candidate=existing.get(tile.key);
        const node=candidate&&!priorNodes.has(candidate)?candidate:group.ownerDocument.createElementNS(svgNamespace,'image');
        node.setAttribute('crossorigin','anonymous');
        node.setAttribute('preserveAspectRatio','none');
        entry={node,tile,status:'loading',stopListening:()=>{}};
        fresh=true;
      }
      entry.tile=tile;
      current.active.set(key,entry);
      kept.add(entry.node);
      entry.node.removeAttribute('data-raster-fallback-tile');
      entry.node.setAttribute('data-raster-tile',tile.key);
      placeTile(entry.node,tile.x,tile.y,tile.size);
      if(fresh){
        observe(entry,layer.id,key);
        if(entry.node.getAttribute('href')!==tile.url)entry.node.setAttribute('href',tile.url);
      }
      if(entry.node.parentNode!==group||!fresh&&existing.get(tile.key)!==entry.node)group.append(entry.node);
    }
    if(previous){
      for(const entry of previous.active.values())dispose(entry);
      if(previous.group!==group)previous.group.remove();
    }
    for(const node of existing.values())if(!kept.has(node)&&!node.hasAttribute('data-raster-fallback-tile'))node.remove();
    if(!current.active.size)releaseFallback(current);
    else clearCoveredFallback(current);
  }
  return {clear,update(container:Element,frame:MapFrame,options:MapOptions,only?:number){
    notify=options.onRasterTileEvent;
    const groups=new Map([...container.querySelectorAll<SVGGElement>('[data-raster-layer]')]
      .map(group=>[group.getAttribute('data-raster-layer')!,group]));
    const slots=new Map([...container.querySelectorAll<SVGElement>('[data-map-slot-kind="raster"]')]
      .map(slot=>[slot.getAttribute('data-map-slot-layer'),slot]));
    const selected=only===undefined?frame.rasterLayers:[frame.rasterLayers[only]!];
    const retained=new Set<string>();
    for(const [index,layer] of selected.entries()){
      retained.add(layer.id);
      let parent=slots.get(layer.id)??container;
      if(only===undefined&&parent===container&&container.hasAttribute('data-map-raster')){
        parent=container.ownerDocument.createElementNS(svgNamespace,'g');
        parent.setAttribute('data-map-slot-kind','raster');
        parent.setAttribute('data-map-slot-layer',layer.id);
        container.append(parent);
      }
      let group=groups.get(layer.id);
      if(!group){
        group=container.ownerDocument.createElementNS(svgNamespace,'g');
        group.setAttribute('data-raster-layer',layer.id);
      }
      if(group.parentNode!==parent)parent.append(group);
      if(parent===container){
        if(container.children[index]!==group)container.insertBefore(group,container.children[index]??null);
      }else if(parent.parentElement===container&&container.children[index]!==parent){
        container.insertBefore(parent,container.children[index]??null);
      }
      paintLayer(group,layer,frame,options);
      groups.delete(layer.id);
    }
    for(const [id,state] of layers)if(!retained.has(id)){
      releaseLayer(state);
      layers.delete(id);
    }
    for(const group of groups.values())group.remove();
    if(only===undefined)for(const [id,slot] of slots)if(id===null||!retained.has(id))slot.remove();
  }};
}
/** External raster images must be embedded before an SVG can be rasterized safely. */
export async function inlineRasterSvg(
  svg:string, frame:MapFrame, document:Document, window:Window&typeof globalThis, signal?:AbortSignal,
):Promise<string>{
  const requests=new Map<string,number>();
  for(const view of [frame,...(frame.insets??[]).map(inset=>inset.frame)]){
    for(const layer of view.rasterLayers){
      for(const tile of layer.tiles)requests.set(tile.url,(requests.get(tile.url)??0)+1);
    }
  }
  if(signal?.aborted)throw signal.reason;
  if(!requests.size)return svg;
  const urls=[...requests.keys()],embedded=new Map<string,string>();
  const cancel=new AbortController();
  const abort=()=>cancel.abort(signal?.reason);
  signal?.addEventListener('abort',abort,{once:true});
  let cursor=0,pixels=0,characters=svg.length;
  const budgetError=()=>new MapRenderError(
    'RASTER_EXPORT_BUDGET','Visible raster tiles exceed the export pixel or encoded size limit.','rasterLayers',
  );
  try{
    await Promise.all(Array.from({length:Math.min(6,urls.length)},async()=>{
      while(cursor<urls.length&&!cancel.signal.aborted){
        const url=urls[cursor++]!;
        const image=new window.Image();
        let timer:number|undefined;
        let onAbort=()=>{};
        try{
          image.crossOrigin='anonymous';
          image.src=url;
          await Promise.race([
            image.decode(),
            new Promise<never>((_,reject)=>{
              onAbort=()=>reject(cancel.signal.reason);
              cancel.signal.addEventListener('abort',onAbort,{once:true});
              if(cancel.signal.aborted)onAbort();
              timer=window.setTimeout(()=>reject(Error('Raster image timed out.')),15000);
            }),
          ]);
          if(cancel.signal.aborted)throw cancel.signal.reason;
          const width=image.naturalWidth,height=image.naturalHeight;
          pixels+=width*height;
          if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>4096||height>4096||pixels>33_554_432)throw budgetError();
          const canvas=document.createElement('canvas');
          canvas.width=width;
          canvas.height=height;
          try{
            const context=canvas.getContext('2d');
            if(!context)throw Error('Canvas export is unavailable.');
            context.drawImage(image,0,0);
            const data=canvas.toDataURL('image/png');
            if(!data.startsWith('data:image/png;base64,'))throw Error('Raster tile PNG encoding failed.');
            characters+=data.length*requests.get(url)!;
            if(characters>64_000_000)throw budgetError();
            embedded.set(url,data);
          }finally{
            canvas.width=0;
            canvas.height=0;
          }
        }catch(error){
          cancel.abort(error instanceof MapRenderError?error:Error('Cannot export raster tiles: the provider must allow CORS and all visible images must load.',{cause:error}));
        }finally{
          cancel.signal.removeEventListener('abort',onAbort);
          if(timer!==undefined)window.clearTimeout(timer);
          image.removeAttribute('src');
        }
      }
    }));
    if(cancel.signal.aborted)throw cancel.signal.reason;
    const surface=document.createElement('div');
    replaceMapContent(surface,svg);
    for(const node of surface.querySelectorAll('image[data-raster-tile]')){
      const data=embedded.get(node.getAttribute('href')!);
      if(!data)throw Error('An exported raster tile does not belong to the captured scene.');
      node.setAttribute('href',data);
    }
    return surface.innerHTML;
  }finally{
    signal?.removeEventListener('abort',abort);
  }
}
