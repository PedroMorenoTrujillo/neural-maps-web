import {mapItemPaintCss} from '../item-appearance-svg.js';
import {visitFragment} from '../render-fragment.js';
import {renderMapSvg} from '../svg.js';
import type {PreparedMap,MapCamera} from '@neural-maps/core';
import type {MapOptions, MapColorLegendContext} from '../types.js';

type Handler = Extract<keyof MapOptions, `on${string}`>;
export interface MapCallbacks extends Pick<MapOptions,Exclude<Handler,'onEvent'|'onSelect'|'onInsetCameraChange'|'onColorLegendPageChange'>> {
  readonly onMapEvent?:MapOptions['onEvent'];
  readonly onFeatureSelect?:MapOptions['onSelect'];
  readonly onInsetCameraChange?:(event:Readonly<{id:string;camera:MapCamera}>)=>void;
  readonly onColorLegendPageChange?:(event:Readonly<{context:MapColorLegendContext;page:number}>)=>void;
}

/** Snapshot application callbacks independently from render options. A failing
 * listener cannot starve its sibling or accidentally opt into default zoom. */
export function bindMapCallbacks(options:MapOptions,current:()=>MapCallbacks,annotation:boolean) {
  let accepted=options;
  const report:NonNullable<MapOptions['onEventError']>=diagnostic=>{
    const observers=[current().onEventError,accepted.onEventError];
    for(const observe of observers){
      try{observe?.(diagnostic);}catch{/* Reporting errors must not recurse. */}
    }
  };
  function both(first:()=>unknown,second:()=>unknown){
    let allowed:boolean|undefined;
    for(const call of [first,second]){
      try{const answer=call();if(answer===false)allowed=false;else if(answer===true&&allowed!==false)allowed=true;}
      catch(cause){
        allowed=false;
        report(Object.freeze({code:'EVENT_LISTENER_FAILED',message:'A map callback failed.',cause}));
      }
    }
    return allowed;
  }
  const bound:MapOptions={
    ...options,
    onEventError:report,
    onEvent:v=>both(()=>current().onMapEvent?.(v),()=>accepted.onEvent?.(v)),
    onSelect:v=>both(()=>current().onFeatureSelect?.(v),()=>accepted.onSelect?.(v)),
    onInsetCameraChange:(id,camera)=>both(()=>current().onInsetCameraChange?.({id,camera}),()=>accepted.onInsetCameraChange?.(id,camera)),
    onColorLegendPageChange:(context,page)=>both(()=>current().onColorLegendPageChange?.({context,page}),()=>accepted.onColorLegendPageChange?.(context,page)),
    onPointRendererFallback:(d,id)=>both(()=>current().onPointRendererFallback?.(d,id),()=>accepted.onPointRendererFallback?.(d,id)),
    onAnnotationSelect:annotation?v=>both(()=>current().onAnnotationSelect?.(v),()=>accepted.onAnnotationSelect?.(v)):undefined,
    onHover:v=>both(()=>current().onHover?.(v),()=>accepted.onHover?.(v)),
    onCameraChange:v=>both(()=>current().onCameraChange?.(v),()=>accepted.onCameraChange?.(v)),
    onColorClassVisibilityChange:v=>both(()=>current().onColorClassVisibilityChange?.(v),()=>accepted.onColorClassVisibilityChange?.(v)),
    onRasterTileEvent:v=>both(()=>current().onRasterTileEvent?.(v),()=>accepted.onRasterTileEvent?.(v)),
    onMarkerSelect:v=>both(()=>current().onMarkerSelect?.(v),()=>accepted.onMarkerSelect?.(v)),
    onPointSelect:v=>both(()=>current().onPointSelect?.(v),()=>accepted.onPointSelect?.(v)),
    onClusterSelect:v=>both(()=>current().onClusterSelect?.(v),()=>accepted.onClusterSelect?.(v)),
    onRouteSelect:v=>both(()=>current().onRouteSelect?.(v),()=>accepted.onRouteSelect?.(v)),
    onAreaSelect:v=>both(()=>current().onAreaSelect?.(v),()=>accepted.onAreaSelect?.(v)),
    onTileSelect:v=>both(()=>current().onTileSelect?.(v),()=>accepted.onTileSelect?.(v)),
    onLayerVisibilityChange:v=>both(()=>current().onLayerVisibilityChange?.(v),()=>accepted.onLayerVisibilityChange?.(v)),
  };
  return {bound,refresh:(next:MapOptions)=>{accepted=next;}};
}

// Compare only immutable, plain values. Preserve identity semantics for prepared
// layers, resource handles, render functions and non-plain objects. Bound work
// for unrelated large snapshots and circular input.
export function equivalentMapOptions(a:MapOptions,b:MapOptions):boolean{
  let budget=4096;
  function equal(x:unknown,y:unknown,depth:number):boolean{
    if(Object.is(x,y))return true;
    if(depth>16||!x||!y||typeof x!=='object'||typeof y!=='object')return false;
    const proto=Object.getPrototypeOf(x);
    if(proto!==Object.getPrototypeOf(y)||(proto!==Object.prototype&&proto!==Array.prototype&&proto!==null))return false;
    if('schema' in x||'schema' in y)return false;
    if(Array.isArray(x)&&(x.length!==(y as unknown[]).length||x.length>budget))return false;
    const keys=(obj:object)=>Reflect.ownKeys(obj).filter(key=>depth!==0||typeof key!=='string'||!/^on[A-Z]/.test(key));
    const names=keys(x);
    if((budget-=names.length)<0||names.length!==keys(y).length)return false;
    return names.every(key=>{
      const left=Object.getOwnPropertyDescriptor(x,key),right=Object.getOwnPropertyDescriptor(y,key);
      return !!left&&!!right&&'value' in left&&'value' in right&&equal(left.value,right.value,depth+1);
    });
  }
  return equal(a,b,0);
}

/** Reveal the committed host before the synchronous ready notification.
 * The framework removes the now hidden sibling on its next commit. */
export function revealMapHost(host:HTMLElement):void{
  const fallback=host.nextElementSibling;
  if(fallback?.hasAttribute('data-neural-map-ssr'))fallback.setAttribute('hidden','');
  host.removeAttribute('style');
}

type NodeFactory<T>=(tag:string,attrs:Record<string,string>,children:Array<T|string>,key:number)=>T;
/** Build framework-owned SVG nodes from the same bounded scene as Web. No
 * browser globals, raw HTML props or client-side HTML parsing on hydration. */
export function mapFallback<T>(data:PreparedMap,options:MapOptions,id:string,create:NodeFactory<T>):T|undefined{
  let result=renderMapSvg(data,options);
  if(result.status==='invalid'&&(result.diagnostic.code==='SVG_POINT_BUDGET'||result.diagnostic.code.startsWith('POINT_IMAGE_'))){
    result=renderMapSvg(data,{
      ...options,pointLayers:[],markers:[],pointImages:undefined,bubbleLegend:false,
      layerOrder:options.layerOrder?.filter(entry=>entry.target.kind!=='point'&&entry.target.kind!=='markers'),
      description:(options.description??data.source.attribution)+'. Point layers will appear when the map becomes interactive.',
    });
  }
  if(result.status!=='ok')return;
  const source=/id="(nm-map-\d+)-frame-clip"/.exec(result.value)?.[1];
  const target='nm-'+Array.from(id,c=>c.codePointAt(0)!.toString(16)).join('-');
  const stack:Array<{tag:string;attrs:Record<string,string>;children:Array<T|string>}>=[];
  let node:T|undefined,key=0;
  visitFragment(result.value,true,{
    itemStyle(){
      stack[0]!.children.push(create('style',{'data-map-item-style':''},[mapItemPaintCss],key++));
    },
    open(tag,attrs){
      if(source)for(const name in attrs){
        const value=attrs[name]!;
        if(name==='id'&&value.startsWith(source+'-'))attrs[name]=target+value.slice(source.length);
        else if(name==='href'&&value.startsWith('#'+source+'-'))attrs[name]='#'+target+value.slice(source.length+1);
        else if(['clip-path','fill','stroke','mask','filter','marker-start','marker-end','marker-mid'].includes(name))
          attrs[name]=value.replaceAll('url(#'+source+'-','url(#'+target+'-');
      }
      if(attrs.tabindex==='0')attrs.tabindex='-1';
      if(!stack.length)attrs.style=(attrs.style?attrs.style+';':'')+'display:block;width:100%;height:'+(options.width===undefined?(options.height??460)+'px':'auto');
      stack.push({tag,attrs,children:[]});
    },
    text(value){stack.at(-1)?.children.push(value);},
    close(){
      const {tag,attrs,children}=stack.pop()!;
      node=create(tag,attrs,children,key++);
      stack.at(-1)?.children.push(node);
    },
  });
  return node;
}
