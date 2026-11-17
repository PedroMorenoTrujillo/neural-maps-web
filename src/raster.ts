import type {MapFrame,RasterTile} from '@neural-maps/core';
import type {MapOptions} from './types.js';
interface Entry {node:SVGImageElement;tile:RasterTile;layerId:string;remove:()=>void;}
/** Visible images only. Browser image caching handles HTTP/decoded resource reuse. */
export function rasterRenderer(){
  let surface:Element|undefined,notify:MapOptions['onRasterTileEvent'];const active=new Map<string,Entry>();
  function clear(){for(const entry of active.values()){entry.remove();entry.node.removeAttribute('href');entry.node.remove();}active.clear();surface=undefined;}
  return {clear,update(container:Element,frame:MapFrame,options:MapOptions,only?:number){
    if(surface!==container)clear();surface=container;notify=options.onRasterTileEvent;const retained=new Set<string>(),ownedNodes=new Set([...active.values()].map(e=>e.node)),groups=new Map([...container.querySelectorAll<SVGGElement>('[data-raster-layer]')].map(g=>[g.getAttribute('data-raster-layer')!,g]));
    for(const [layerIndex,layer] of (only===undefined?frame.rasterLayers:[frame.rasterLayers[only]!]).entries()){let parent=[...container.querySelectorAll<SVGElement>('[data-map-slot-kind="raster"]')].find(node=>node.getAttribute('data-map-slot-layer')===layer.id)??container;if(only===undefined&&parent===container&&container.hasAttribute('data-map-raster')){parent=container.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');parent.setAttribute('data-map-slot-kind','raster');parent.setAttribute('data-map-slot-layer',layer.id);container.append(parent);}if(parent!==container&&parent.parentElement===container&&container.children[layerIndex]!==parent)container.insertBefore(parent,container.children[layerIndex]??null);let group=groups.get(layer.id);if(!group){group=container.ownerDocument.createElementNS('http://www.w3.org/2000/svg','g');group.setAttribute('data-raster-layer',layer.id);parent.append(group);}group.setAttribute('opacity',String(layer.opacity));if(group.parentNode!==parent)parent.append(group);if(parent===container&&container.children[layerIndex]!==group)container.insertBefore(group,container.children[layerIndex]??null);groups.delete(layer.id);
      const existing=new Map([...group.querySelectorAll<SVGImageElement>('[data-raster-tile]')].map(node=>[node.getAttribute('data-raster-tile')!,node]));
      for(const tile of layer.tiles){const key=JSON.stringify([layer.id,tile.key,tile.url]);retained.add(key);let entry=active.get(key);
        if(!entry){const candidate=existing.get(tile.key),node=candidate&&!ownedNodes.has(candidate)?candidate:container.ownerDocument.createElementNS('http://www.w3.org/2000/svg','image');node.setAttribute('data-raster-tile',tile.key);node.setAttribute('crossorigin','anonymous');node.setAttribute('preserveAspectRatio','none');entry={node,tile,layerId:layer.id,remove:()=>{}};const captured=entry;
          const loaded=()=>{if(active.get(key)===captured)notify?.({layerId:captured.layerId,tile:captured.tile,status:'loaded'});},error=()=>{if(active.get(key)===captured)notify?.({layerId:captured.layerId,tile:captured.tile,status:'error'});};node.addEventListener('load',loaded);node.addEventListener('error',error);entry.remove=()=>{node.removeEventListener('load',loaded);node.removeEventListener('error',error);};active.set(key,entry);if(node.getAttribute('href')!==tile.url)node.setAttribute('href',tile.url);if(node.parentNode!==group)group.append(node);
        }
        entry.tile=tile;for(const [name,value] of [['x',tile.x],['y',tile.y],['width',tile.size],['height',tile.size]] as const)entry.node.setAttribute(name,String(value));
      }
    }
    for(const [key,entry] of active)if(!retained.has(key)){entry.remove();entry.node.removeAttribute('href');entry.node.remove();active.delete(key);}for(const group of groups.values())group.remove();if(only===undefined)for(const slot of container.querySelectorAll<SVGElement>('[data-map-slot-kind="raster"]'))if(!frame.rasterLayers.some(layer=>layer.id===slot.getAttribute('data-map-slot-layer')))slot.remove();
  }};
}
/** External raster images must be embedded before an SVG can be rasterized safely. */
export async function inlineRasterSvg(svg:string,frame:MapFrame,document:Document,window:Window&typeof globalThis):Promise<string>{
  const urls=[...new Set(frame.rasterLayers.flatMap(layer=>layer.tiles.map(t=>t.url)))];if(!urls.length)return svg;
  const embedded=new Map<string,string>();let cursor=0,failure:unknown;
  await Promise.all(Array.from({length:Math.min(6,urls.length)},async()=>{while(cursor<urls.length&&!failure){const url=urls[cursor++]!,image=new window.Image();image.crossOrigin='anonymous';image.src=url;let timer:number|undefined;
    try{await Promise.race([image.decode(),new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(Error('Raster image timed out.')),15000);})]);
      const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;try{const context=canvas.getContext('2d');if(!context)throw Error('Canvas export is unavailable.');context.drawImage(image,0,0);embedded.set(url,canvas.toDataURL('image/png'));}finally{canvas.width=0;canvas.height=0;}
    }catch(error){failure??=Error('Cannot export raster tile '+url+': the provider must allow CORS and the image must load.',{cause:error});}finally{if(timer!==undefined)window.clearTimeout(timer);image.removeAttribute('src');}
  }}));if(failure)throw failure;
  const surface=document.createElement('div');surface.innerHTML=svg;for(const node of surface.querySelectorAll('image[data-raster-tile]')){const url=node.getAttribute('href')!,data=embedded.get(url);if(data)node.setAttribute('href',data);}return surface.innerHTML;
}
