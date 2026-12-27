import {readVectorRoot} from './render-fragment.js';
import {getMapViewTargets} from './view-registry.js';
import {prepareMapAnchor,resolveMapAnchor,getMapView,getPreparedPoint,getPreparedPointAvailability,getPreparedRouteAvailability} from '@neural-maps/core';
import type {MapAnchor,MapFrame,MapResult,ResolvedMapAnchor,Position,JsonValue} from '@neural-maps/core';
import type {MapController,MapItemContext,MapItemReference,MapSnapshot} from './types.js';
import {escapeXml} from './xml.js';
import {getFrameMapAppearance} from './appearance.js';
import {mapInteractionRule} from './interaction.js';

export interface MapCompositionItem<T=unknown> {
  readonly id:string;readonly anchor:MapAnchor;readonly data:T;
  readonly width?:number;readonly height?:number;readonly offset?:Readonly<{x:number;y:number}>;
  readonly label?:string;readonly interactive?:boolean;
  /** Keep a miniature within its rectangular view while the anchor is visible.
   * In CSS pixels. Omit to keep the exact offset and clip at the view boundary. */
  readonly edgePadding?:number;
  /** Optional line from the resolved anchor to the edge of an offset chart. */
  readonly connector?:false|Readonly<{
    stroke?:string;
    strokeWidth?:number;
    opacity?:number;
    dash?:readonly number[];
  }>;
}
interface PreparedConnector {
  readonly stroke?:string;
  readonly strokeWidth:number;
  readonly opacity:number;
  readonly dash:readonly number[];
}
export interface PreparedMapCompositionItem<T=unknown> extends MapCompositionItem<T> {
  readonly width:number;readonly height:number;readonly offset:Readonly<{x:number;y:number}>;
  readonly label:string;readonly interactive:boolean;readonly connector?:PreparedConnector;
}
/** A real source entity. Coordinate/pixel anchors and displayed aggregate clusters have no source entity. */
export interface MapCompositionSource {
  readonly kind:'region'|'point'|'area'|'tile'|'route';readonly id:string;readonly layerId:string|undefined;readonly name:string;
  readonly value:number|null|undefined;readonly availability:'value'|'null'|'absent';readonly coordinate:Position|undefined;
  readonly properties:Readonly<Record<string,JsonValue>>|undefined;readonly entity:object;
}
export interface MapCompositionContext<T=unknown> {
  readonly item:PreparedMapCompositionItem<T>;readonly data:T;readonly source:MapCompositionSource|undefined;
  /** Current region/area selection and, when enabled, pointer hover of the original anchor. */
  readonly selected:boolean;readonly hovered:boolean;
  /** Changes when the owner explicitly replaces or refreshes its inputs. */
  readonly revision:number;
  /** Available dimensions in the owning view's local SVG/HTML units. */
  readonly width:number;readonly height:number;
  readonly frame:MapFrame;readonly anchor:ResolvedMapAnchor;readonly map:MapController;
  /** Use normal map activation and interaction rules for the current original anchor. */
  activateSource():MapResult<MapItemContext>;
}
export interface MapCompositionRenderer<T=unknown> {
  update(context:MapCompositionContext<T>):unknown;
  destroy():void;
  /** Outer radius of a centered circular plot in map CSS pixels. Otherwise connectors meet the item rectangle. */
  readonly connectorRadius?:number|undefined;
  /** Self-contained vector SVG. Visible renderers without this capability make composed exports fail explicitly. */
  exportSvg?():string;
}
export interface MapCompositionOptions<T=unknown> {
  readonly mount:(element:HTMLElement,context:MapCompositionContext<T>)=>MapCompositionRenderer<T>;
  readonly trackSourceHover?:boolean;
  readonly maxItems?:number;readonly onError?:(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic'])=>void;
}
export interface MapCompositionState {
  readonly destroyed:boolean;readonly originalCount:number;readonly visibleCount:number;
  readonly items:readonly Readonly<{id:string;status:'visible'|'unresolved'|'failed';viewId:string|undefined}>[];
}
export interface MapComposition<T=unknown> {
  setItems(items:readonly MapCompositionItem<T>[]):MapResult<MapCompositionState>;
  refresh():MapResult<MapCompositionState>;getState():MapCompositionState;exportSvg():MapResult<string>;destroy():void;
}
const svgNS='http://www.w3.org/2000/svg',fail=(code:string,message:string):MapResult<never>=>({status:'invalid',diagnostic:{code,message,path:'composition'}});
let ownerSequence=0;
const objectIndexes=new WeakMap<object,Map<string,unknown>>();
function index<T extends {readonly id:string}>(owner:object,rows:readonly T[]):Map<string,T>{let found=objectIndexes.get(owner);if(!found){found=new Map(rows.map(row=>[row.id,row]));objectIndexes.set(owner,found);}return found as Map<string,T>;}
function prepareConnector(item:MapCompositionItem):MapResult<PreparedConnector|undefined>{
  const bad=()=>fail('INVALID_COMPOSITION_CONNECTOR','Expected a HEX stroke, width in [0, 32], opacity in [0, 1] and up to 32 dash lengths.');
  const descriptor=Object.getOwnPropertyDescriptor(item,'connector');
  if(descriptor&& !('value' in descriptor))return bad();
  const value=descriptor?.value;
  if(value===undefined||value===false)return {status:'ok',value:undefined};
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return bad();
  const style=Object.create(null) as Record<string,unknown>;
  for(const name of Object.getOwnPropertyNames(value)){
    const property=Object.getOwnPropertyDescriptor(value,name);
    if(!property||!('value' in property)||!['stroke','strokeWidth','opacity','dash'].includes(name))return bad();
    style[name]=property.value;
  }
  const stroke=style.stroke,strokeWidth=style.strokeWidth??1.5,opacity=style.opacity??1,dash=style.dash??[];
  if(stroke!==undefined&&(typeof stroke!=='string'||!/^#[0-9a-f]{6}$/i.test(stroke)))return bad();
  if(typeof strokeWidth!=='number'||!Number.isFinite(strokeWidth)||strokeWidth<0||strokeWidth>32)return bad();
  if(typeof opacity!=='number'||!Number.isFinite(opacity)||opacity<0||opacity>1)return bad();
  if(!Array.isArray(dash)||dash.length>32)return bad();
  const lengths:number[]=[];
  for(let i=0;i<dash.length;i++){
    const descriptor=Object.getOwnPropertyDescriptor(dash,String(i));
    if(!descriptor||!('value' in descriptor)||typeof descriptor.value!=='number'||
      !Number.isFinite(descriptor.value)||descriptor.value<0||descriptor.value>1000)return bad();
    lengths.push(descriptor.value);
  }
  return {status:'ok',value:Object.freeze({...(stroke===undefined?{}:{stroke}),strokeWidth,opacity,dash:Object.freeze(lengths)})};
}
function chartPlacement(item:PreparedMapCompositionItem,anchor:ResolvedMapAnchor,frame:MapFrame){
  const {width,height,edgePadding}=item;
  let {offset}=item;
  let x=anchor.x+offset.x-width/2,y=anchor.y+offset.y-height/2;
  if(edgePadding!==undefined){
    const bounds=frame.insets.find(inset=>inset.id===anchor.viewId)?.bounds;
    const {left,top,right,bottom}=bounds??{left:0,top:0,right:frame.width,bottom:frame.height};
    if(anchor.x<left||anchor.x>right||anchor.y<top||anchor.y>bottom)return;
    // Reduce the requested margin symmetrically in small insets. Keep chart size stable.
    const place=(value:number,min:number,max:number)=>{
      const pad=Math.min(edgePadding,(max-min)/2);
      return Math.max(min+pad,Math.min(value,max-pad));
    };
    x=place(x,left,right-width);
    y=place(y,top,bottom-height);
    offset={x:x+width/2-anchor.x,y:y+height/2-anchor.y};
  }
  return {x,y,width,height,offset};
}
function connectorLine(placement:NonNullable<ReturnType<typeof chartPlacement>>,anchor:ResolvedMapAnchor,radius?:number){
  const {offset,width,height}=placement;
  const delta=radius!==undefined&&radius>0&&radius<=Math.min(width,height)/2
    ?Math.hypot(offset.x,offset.y)/radius
    :Math.max(Math.abs(offset.x)/(width/2),Math.abs(offset.y)/(height/2));
  if(delta<=1)return;
  return {x1:anchor.x,y1:anchor.y,x2:anchor.x+offset.x*(1-1/delta),y2:anchor.y+offset.y*(1-1/delta)};
}
function lineAttributes(
  line:NonNullable<ReturnType<typeof connectorLine>>,style:PreparedConnector,
  frame:MapFrame,left=0,top=0,scale=1,
){
  return {
    x1:(line.x1-left)/scale,y1:(line.y1-top)/scale,
    x2:(line.x2-left)/scale,y2:(line.y2-top)/scale,
    stroke:style.stroke??getFrameMapAppearance(frame).mutedTextColor,
    'stroke-width':style.strokeWidth,opacity:style.opacity,
    'stroke-dasharray':style.dash.length?style.dash.join(' '):'none',
    'vector-effect':'non-scaling-stroke','aria-hidden':'true','pointer-events':'none',
  };
}
function prepared<T>(items:readonly MapCompositionItem<T>[],max:number):MapResult<readonly PreparedMapCompositionItem<T>[]>{
  if(!Array.isArray(items)||items.length>max)return fail('COMPOSITION_BUDGET','Expected an array within the configured composition item budget.');
  const result:PreparedMapCompositionItem<T>[]=[],ids=new Set<string>();
  for(const item of items){
    if(!item||typeof item!=='object'||typeof item.id!=='string'||!item.id||item.id.length>256||ids.has(item.id))return fail('INVALID_COMPOSITION_ID','Composition IDs must be unique, nonempty strings of at most 256 characters.');ids.add(item.id);
    const anchor=prepareMapAnchor(item.anchor);if(anchor.status==='invalid')return anchor;
    const width=item.width??80,height=item.height??80,x=item.offset?.x??0,y=item.offset?.y??0;
    if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>2048||height>2048||!Number.isFinite(x)||!Number.isFinite(y)||item.interactive!==undefined&&typeof item.interactive!=='boolean'||item.label!==undefined&&(typeof item.label!=='string'||item.label.length>2000))return fail('INVALID_COMPOSITION_ITEM','Expected positive sizes up to 2048, finite offsets, a label and boolean interaction.');
    const edgePadding=item.edgePadding;
    if(edgePadding!==undefined&&(!Number.isFinite(edgePadding)||edgePadding<0))return fail('INVALID_COMPOSITION_ITEM','Expected non-negative, finite edge padding.');
    const connector=prepareConnector(item);
    if(connector.status==='invalid')return connector;
    result.push(Object.freeze({id:item.id,anchor:anchor.value,data:item.data,width,height,...(edgePadding===undefined?{}:{edgePadding}),offset:Object.freeze({x,y}),label:item.label??item.id,interactive:item.interactive??true,...(connector.value?{connector:connector.value}:{})}));
  }return {status:'ok',value:Object.freeze(result)};
}
function sourceFor(anchor:MapAnchor,frame:MapFrame,snapshot:MapSnapshot):MapCompositionSource|undefined{
  const source=(kind:MapCompositionSource['kind'],entity:object,name:string,value:number|null|undefined,layerId?:string,coordinate?:Position,properties?:Readonly<Record<string,JsonValue>>):MapCompositionSource=>Object.freeze({kind,entity,id:'id' in anchor?anchor.id:'',layerId,name,value,availability:value===undefined?'absent':value===null?'null':'value',coordinate,properties});
  if(anchor.type==='region'){
    const entity=index(snapshot.data,snapshot.data.features).get(anchor.id),styled=index(frame.baseFeatures,frame.baseFeatures).get(anchor.id);if(entity&&styled)return source('region',entity,entity.name,styled.availability==='absent'?undefined:styled.value,undefined,undefined,entity.properties);
  }else if(anchor.type==='point'){
    const layer=snapshot.options.pointLayers?.find(layer=>layer.id===anchor.layerId);
    const entity=layer&&getPreparedPoint(layer,anchor.id);
    if(layer&&entity){
      const value=getPreparedPointAvailability(layer,anchor.id)==='absent'?undefined:entity.value;
      return source('point',entity,entity.name??entity.id,value,anchor.layerId,entity.coordinate);
    }
  }else if(anchor.type==='area'){
    const layer=snapshot.options.areaLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer.map,layer.map.features).get(anchor.id);if(entity&&layer){const values=layer.values as readonly Readonly<{featureId:string;value:number|null}>[];const value=values.find(row=>row.featureId===anchor.id)?.value;return source('area',entity,entity.name,value,anchor.layerId,undefined,entity.properties);}
  }else if(anchor.type==='tile'){
    const layer=snapshot.options.tileLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer,layer.data).get(anchor.id);if(entity)return source('tile',entity,entity.name??entity.id,entity.value,anchor.layerId);
  }else if(anchor.type==='route'){
    const layer=snapshot.options.routeLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer,layer.routes).get(anchor.id);
    if(layer&&entity){
      const availability=getPreparedRouteAvailability(layer,anchor.id);
      const value=availability==='absent'?undefined:availability==='null'?null:entity.value;
      return source('route',entity,entity.name??entity.id,value,anchor.layerId);
    }
  }return;
}

function sourceReference(source:MapCompositionSource|undefined,anchor:ResolvedMapAnchor,frame:MapFrame):MapItemReference|undefined{
  if(!source)return;
  const {id,kind,layerId}=source,viewId=anchor.viewId;
  if(kind==='region')return {id,kind,viewId};
  if(layerId===undefined)return;
  if(kind==='point'){
    const layer=getMapView(frame,viewId)?.pointLayers.find(layer=>layer.id===layerId);
    return {id,kind:layer?.type==='bubble'?'bubble':'point',layerId,viewId};
  }
  return {id,kind,layerId,viewId};
}

type CompositionReference=Readonly<{id:string;kind:MapItemContext['kind'];layerId?:string;viewId?:string}>;
function sameReference(a:CompositionReference|undefined,b:CompositionReference|undefined):boolean{
  return a===b||!!a&&!!b&&a.id===b.id&&a.kind===b.kind&&a.viewId===b.viewId&&a.layerId===b.layerId;
}

/** Mounts optional DOM owners at real Core anchors. Charts never become geographic features. */
export function createMapComposition<T>(map:MapController,items:readonly MapCompositionItem<T>[],options:MapCompositionOptions<T>):MapResult<MapComposition<T>>{
  if(map.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  if(!options||typeof options.mount!=='function'||options.onError!==undefined&&typeof options.onError!=='function'||options.trackSourceHover!==undefined&&typeof options.trackSourceHover!=='boolean')return fail('INVALID_COMPOSITION_OPTIONS','Expected a composition mount callback and optional boolean source-hover tracking.');
  const max=options.maxItems??128;if(!Number.isInteger(max)||max<1||max>1000)return fail('INVALID_COMPOSITION_BUDGET','Composition budget must be an integer from 1 to 1000.');
  const initial=prepared(items,max);if(initial.status==='invalid')return initial;
  const document=map.getElement().ownerDocument,ownerId='nm-composition-'+(++ownerSequence),groups=new Map<string,{root:SVGGElement;connectors:SVGGElement}>();
  interface Entry {node:SVGForeignObjectElement;connector?:SVGLineElement;host:HTMLDivElement;renderer:MapCompositionRenderer<T>|undefined;reference?:MapItemReference;remove:()=>void;}
  const entries=new Map<string,Entry>();let models=initial.value,modelRevision=0,destroyed=false,painting=false,exporting=false,again=false,removeEvent=()=>{},removeDestroy=()=>{},removeExport=()=>{};
  let hovered:MapItemReference|undefined,hoverFrame:MapFrame|undefined;
  let state:MapCompositionState=Object.freeze({destroyed:false,originalCount:models.length,visibleCount:0,items:Object.freeze([])});
  const report=(code:string,error:unknown)=>{const result=fail(code,error instanceof Error?error.message:String(error));if(result.status==='invalid')try{options.onError?.(result.diagnostic);}catch{/* An observer cannot abort another owner's cleanup. */}return result;};
  const dispose=(entry:Entry)=>{entry.remove();try{entry.renderer?.destroy();}catch(error){report('COMPOSITION_DESTROY_FAILED',error);}entry.renderer=undefined;entry.connector?.remove();entry.node.remove();};
  function hide(entry:Entry|undefined){if(entry){entry.reference=undefined;entry.node.setAttribute('display','none');entry.connector?.remove();}}
  function target(viewId:string,screen:boolean):SVGGElement|undefined{
    const svg=getMapViewTargets(map.getElement(),viewId)?.foreground;return svg?.querySelector<SVGGElement>(screen?'[data-map-screen-annotations]':'[data-map-overlay-geometry]')??undefined;
  }
  function paint():MapResult<MapCompositionState>{
    if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');if(painting){again=true;return {status:'ok',value:state};}
    painting=true;try{
      let rounds=0;
      do{
        again=false;if(++rounds>8){report('COMPOSITION_REENTRANCY','Composition exceeded its synchronous refresh budget.');break;}
        const frame=map.getFrame(),snapshot=map.captureState(),retained=new Set<string>(),states:MapCompositionState['items'][number][]=[],usedGroups=new Set<string>();
        if(hoverFrame!==frame||hovered&&!mapInteractionRule(snapshot.options.interaction,hovered).hover)hovered=undefined;
        const revision=modelRevision;
        const preceding=new Map<SVGGElement,SVGForeignObjectElement>();
        for(const item of models){
          retained.add(item.id);let entry=entries.get(item.id);const anchor=resolveMapAnchor(frame,item.anchor);
          if(anchor.status==='invalid'||!anchor.value){hide(entry);states.push(Object.freeze({id:item.id,status:'unresolved',viewId:undefined}));continue;}
          const resolved=anchor.value,screen=item.anchor.type==='pixel',destination=target(resolved.viewId,screen);
          const placement=chartPlacement(item,resolved,frame);
          if(!destination||!placement){hide(entry);states.push(Object.freeze({id:item.id,status:'unresolved',viewId:resolved.viewId}));continue;}
          const key=JSON.stringify([resolved.viewId,screen]),view=getMapView(frame,resolved.viewId)!;let group=groups.get(key);
          if(!group){
            group={root:document.createElementNS(svgNS,'g'),connectors:document.createElementNS(svgNS,'g')};
            group.root.setAttribute('data-map-composition-owner',ownerId);
            group.connectors.setAttribute('aria-hidden','true');
            group.root.append(group.connectors);
            groups.set(key,group);
          }
          if(group.root.parentNode!==destination)destination.append(group.root);
          usedGroups.add(key);
          group.root.ownerSVGElement?.removeAttribute('aria-hidden');
          if(!entry){
            const node=document.createElementNS(svgNS,'foreignObject'),host=document.createElement('div');node.setAttribute('data-map-composition',item.id);host.style.cssText='width:100%;height:100%;overflow:hidden;box-sizing:border-box';node.append(host);
            const stop=(event:Event)=>{if(node.getAttribute('data-composition-interactive')==='true')event.stopPropagation();};const events=['pointerdown','pointermove','pointerup','pointercancel','click','dblclick','wheel','keydown'];for(const name of events)node.addEventListener(name,stop);
            entry={node,host,renderer:undefined,remove:()=>{for(const name of events)node.removeEventListener(name,stop);}};entries.set(item.id,entry);
          }
          const inset=frame.insets.find(inset=>inset.id===resolved.viewId),ratio=inset?(inset.bounds.right-inset.bounds.left)/view.width:1,left=inset?.bounds.left??0,top=inset?.bounds.top??0;
          const width=placement.width/ratio,height=placement.height/ratio;
          entry.node.removeAttribute('display');
          entry.node.setAttribute('x',String((placement.x-left)/ratio));
          entry.node.setAttribute('y',String((placement.y-top)/ratio));
          entry.node.setAttribute('width',String(width));
          entry.node.setAttribute('height',String(height));
          entry.node.setAttribute('data-composition-view',resolved.viewId);
          entry.node.setAttribute('data-composition-interactive',String(item.interactive));
          entry.node.style.pointerEvents=item.interactive?'auto':'none';
          entry.host.setAttribute('aria-label',item.label);
          if(item.interactive)entry.host.removeAttribute('inert');
          else entry.host.setAttribute('inert','');
          // Re-appending an already positioned foreignObject blurs its focused
          // chart on every map redraw, including keyboard source activation.
          const previous=preceding.get(group.root);
          const followsPrevious=!previous||!!(previous.compareDocumentPosition(entry.node)&4); // DOCUMENT_POSITION_FOLLOWING
          if(entry.node.parentNode!==group.root||!followsPrevious)group.root.append(entry.node);
          preceding.set(group.root,entry.node);
          const source=sourceFor(item.anchor,frame,snapshot),reference=sourceReference(source,resolved,frame);
          const selected=source?.kind==='region'?snapshot.selectedId===source.id:source?.kind==='area'&&snapshot.selectedArea?.layerId===source.layerId&&snapshot.selectedArea?.featureId===source.id;
          const sourceHovered=reference!==undefined&&sameReference(reference,hovered);
          entry.reference=reference;
          entry.node.setAttribute('data-composition-selected',String(selected));
          entry.node.setAttribute('data-composition-hovered',String(sourceHovered));
          const context:MapCompositionContext<T>=Object.freeze({item,data:item.data,source,selected,hovered:sourceHovered,revision,width,height,frame,anchor:resolved,map,
            activateSource:()=>destroyed||!reference||entries.get(item.id)!==entry||!sameReference(reference,entry.reference)
              ?fail('COMPOSITION_SOURCE_UNAVAILABLE','Composition has no current visible source to activate.')
              :map.activateItem(reference),
          });
          try{
            if(!entry.renderer){const mounted=options.mount(entry.host,context);if(!mounted||typeof mounted.update!=='function'||typeof mounted.destroy!=='function')throw Error('Composition mount must return update and destroy methods.');entry.renderer=mounted;if(destroyed){dispose(entry);break;}}
            else{const result=entry.renderer.update(context);if(result&&typeof result==='object'&&'status' in result&&result.status==='invalid')throw Error('Composition renderer rejected its update.');}
            if(destroyed)break;
            const segment=item.connector&&connectorLine(placement,resolved,entry.renderer.connectorRadius);
            if(segment&&item.connector&&item.connector.strokeWidth>0&&item.connector.opacity>0){
              const line=entry.connector??=document.createElementNS(svgNS,'line');
              line.setAttribute('data-map-composition-connector',item.id);
              for(const [name,value] of Object.entries(lineAttributes(segment,item.connector,frame,left,top,ratio))){
                line.setAttribute(name,String(value));
              }
              group.connectors.append(line);
            }else entry.connector?.remove();
            states.push(Object.freeze({id:item.id,status:'visible',viewId:resolved.viewId}));
          }catch(error){dispose(entry);entries.delete(item.id);report('COMPOSITION_RENDER_FAILED',error);states.push(Object.freeze({id:item.id,status:'failed',viewId:resolved.viewId}));}
        }
        if(destroyed)break;
        for(const [id,entry]of entries)if(!retained.has(id)){dispose(entry);entries.delete(id);}
        for(const [key,group]of groups)if(!usedGroups.has(key)){group.root.remove();groups.delete(key);}
        state=Object.freeze({destroyed:false,originalCount:models.length,visibleCount:states.filter(item=>item.status==='visible').length,items:Object.freeze(states)});
      }while(again&&!destroyed);
      return {status:'ok',value:state};
    }finally{painting=false;}
  }
  function serialize(frame:MapFrame,namespace:string):MapResult<string>{
    if(destroyed)return {status:'ok',value:''};
    if(exporting)return fail('COMPOSITION_EXPORT_REENTRANCY','A composition export cannot recursively export its own map.');
    if(painting)return fail('COMPOSITION_EXPORT_DURING_RENDER','A composition cannot export from inside its own render callback.');
    // Export can be called by an earlier map subscriber before this owner's render notification.
    if(frame!==map.getFrame())return fail('COMPOSITION_EXPORT_STALE_FRAME','Map frame changed before composition export.');
    const refreshed=paint();if(refreshed.status==='invalid')return refreshed;if(frame!==map.getFrame())return fail('COMPOSITION_EXPORT_STALE_FRAME','A composition callback changed the map while preparing export.');const revision=modelRevision;exporting=true;
    try{
      const result:string[]=[],connectors:string[]=[],defs:string[]=[],rootClip=namespace+'-root';defs.push(`<clipPath id="${escapeXml(rootClip)}" clipPathUnits="userSpaceOnUse"><rect width="${frame.width}" height="${frame.height}"/></clipPath>`);
      const fieldPath=(inset:MapFrame['insets'][number])=>{const b=inset.bounds;if(inset.shape==='ellipse'){const cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2,rx=(b.right-b.left)/2,ry=(b.bottom-b.top)/2;return `M${cx-rx},${cy} A${rx},${ry} 0 1 0 ${cx+rx},${cy} A${rx},${ry} 0 1 0 ${cx-rx},${cy} Z`;}const points=inset.shape==='polygon'?inset.field.map(point=>({x:b.left+point.x*(b.right-b.left)/inset.frame.width,y:b.top+point.y*(b.bottom-b.top)/inset.frame.height})):[{x:b.left,y:b.top},{x:b.right,y:b.top},{x:b.right,y:b.bottom},{x:b.left,y:b.bottom}];return points.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ')+' Z';};
      const outer=`M0,0 H${frame.width} V${frame.height} H0 Z`;
      frame.insets.forEach((inset,i)=>{const path=fieldPath(inset);defs.push(`<clipPath id="${namespace}-field-${i}" clipPathUnits="userSpaceOnUse"><path d="${path}" clip-rule="evenodd"/></clipPath>`,`<clipPath id="${namespace}-exclude-${i}" clipPathUnits="userSpaceOnUse"><path d="${outer} ${path}" clip-rule="evenodd"/></clipPath>`);});
      function clipView(markup:string,index:number){
        if(index>=0)markup=`<g clip-path="url(#${namespace}-field-${index})">${markup}</g>`;
        // Sequential subtraction handles overlapping inset fields without even-odd parity leaks.
        for(let j=index+1;j<frame.insets.length;j++)markup=`<g clip-path="url(#${namespace}-exclude-${j})">${markup}</g>`;
        return markup;
      }
      for(const [i,item]of models.entries()){
        const resolved=resolveMapAnchor(frame,item.anchor);if(resolved.status==='invalid'||!resolved.value)continue;const anchor=resolved.value,entry=entries.get(item.id);
        const placement=chartPlacement(item,anchor,frame);
        if(!placement)continue;
        if(!entry?.renderer?.exportSvg)return fail('COMPOSITION_EXPORT_UNAVAILABLE','Visible composition '+item.id+' has no vector export capability.');
        const input=entry.renderer.exportSvg();
        if(destroyed||revision!==modelRevision||frame!==map.getFrame())return fail('COMPOSITION_EXPORT_MUTATED','A vector export callback changed its source or map.');
        const safe=checkedVectorSvg(input,document,namespace+'-chart-'+i,placement.width,placement.height,placement.x,placement.y,entry.renderer.connectorRadius!==undefined);
        if(safe.status==='invalid')return safe;
        const index=frame.insets.findIndex(view=>view.id===anchor.viewId);
        const segment=item.connector&&connectorLine(placement,anchor,entry.renderer.connectorRadius);
        if(segment&&item.connector&&item.connector.strokeWidth>0&&item.connector.opacity>0){
          const attrs=Object.entries(lineAttributes(segment,item.connector,frame))
            .map(([key,value])=>` ${key}="${escapeXml(String(value))}"`).join('');
          connectors.push(clipView(`<line data-map-composition-connector="${escapeXml(item.id)}"${attrs}/>`,index));
        }
        result.push(`<g data-map-composition-export="${escapeXml(item.id)}" data-composition-view="${escapeXml(anchor.viewId)}" data-composition-selected="${entry.node.getAttribute('data-composition-selected')}" data-composition-hovered="${entry.node.getAttribute('data-composition-hovered')}" aria-label="${escapeXml(item.label)}">${clipView(safe.value,index)}</g>`);
      }
      if(result.length)frame.insets.forEach((inset,i)=>{if(!inset.borderWidth)return;let border=`<g clip-path="url(#${namespace}-field-${i})"><path data-composition-inset-border="${escapeXml(inset.id)}" d="${fieldPath(inset)}" fill="none" stroke="${escapeXml(inset.borderColor)}" stroke-width="${inset.borderWidth}" vector-effect="non-scaling-stroke"/></g>`;for(let j=i+1;j<frame.insets.length;j++)border=`<g clip-path="url(#${namespace}-exclude-${j})">${border}</g>`;result.push(border);});
      return {status:'ok',value:result.length?`<defs>${defs.join('')}</defs><g data-map-composition-owner="${ownerId}" clip-path="url(#${rootClip})">${connectors.join('')}${result.join('')}</g>`:''};
    }catch(error){return fail('COMPOSITION_EXPORT_FAILED',error instanceof Error?error.message:'Composition vector export failed.');}finally{exporting=false;}
  }
  const owner:MapComposition<T>={
    getState:()=>state,refresh(){modelRevision++;return paint();},
    exportSvg(){if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');try{return {status:'ok',value:map.exportSvg()};}catch(error){return fail('COMPOSITION_EXPORT_FAILED',error instanceof Error?error.message:'Composed map export failed.');}},
    setItems(next){if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');const parsed=prepared(next,max);if(parsed.status==='invalid')return parsed;models=parsed.value;modelRevision++;return paint();},
    destroy(){if(destroyed)return;destroyed=true;removeEvent();removeDestroy();removeExport();for(const entry of entries.values())dispose(entry);entries.clear();for(const group of groups.values())group.root.remove();groups.clear();for(const svg of map.getElement().querySelectorAll<SVGSVGElement>('svg[data-map-annotation-overlay],svg[aria-label^="Anotaciones"]'))if(!svg.querySelector('[data-map-composition-owner],[data-annotation]'))svg.setAttribute('aria-hidden','true');state=Object.freeze({...state,destroyed:true,visibleCount:0,items:Object.freeze([])});}
  };
  removeEvent=map.subscribe(event=>{
    if(event.type==='destroy'){owner.destroy();return;}
    if(event.type!=='pointer'){paint();return;}
    if(event.action==='activate'||event.frame!==map.getFrame())return;
    let item=event.action==='move'?event.item:undefined;
    if(item&&!mapInteractionRule(map.captureState().options.interaction,item).hover)item=undefined;
    if(sameReference(hovered,item))return;
    let next:MapItemReference|undefined;
    if(item)for(const entry of entries.values())if(sameReference(entry.reference,item)){next=entry.reference;break;}
    if(sameReference(hovered,next))return;
    hovered=next;hoverFrame=event.frame;paint();
  },{types:options.trackSourceHover?['render','destroy','pointer']:['render','destroy']});removeDestroy=map.onDestroy(()=>owner.destroy());try{removeExport=map.registerExportLayer(ownerId,serialize);}catch(error){owner.destroy();return fail('COMPOSITION_EXPORT_REGISTRATION_FAILED',error instanceof Error?error.message:'Export registration failed.');}paint();return {status:'ok',value:owner};
}

/** A deliberately limited, self-contained SVG vocabulary; no HTML, scripts, stylesheets, animations or network resources. */
function checkedVectorSvg(input:string,document:Document,prefix:string,width:number,height:number,x:number,y:number,circular:boolean):MapResult<string>{
  const invalid=(message:string)=>fail('UNSAFE_COMPOSITION_SVG',message);
  if(typeof input!=='string'||input.length>2_000_000||/<!(?!--)|<\?/u.test(input))return invalid('Expected bounded vector SVG without document/entity declarations.');
  const tags=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','title','desc','defs','clipPath','mask','linearGradient','radialGradient','stop','pattern','marker','use']);
  const root=readVectorRoot(document,input,tags);
  if(!root)return invalid('Expected one valid, self-contained SVG root.');
  const nodes=[root,...root.querySelectorAll('*')];if(nodes.length>50000)return invalid('Vector SVG exceeds the element budget.');const ids=new Map<string,string>();
  const numberPattern=/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/giu,numericList=(value:string)=>value.match(numberPattern)?.map(Number)??[],bounded=(values:readonly number[])=>values.every(value=>Number.isFinite(value)&&Math.abs(value)<=1e12);
  const lengthAttributes=new Set(['x','y','x1','y1','x2','y2','cx','cy','r','rx','ry','width','height','dx','dy','stroke-width','stroke-dashoffset','stroke-dasharray','font-size','textlength','offset']);
  for(const node of nodes){
    if(!tags.has(node.localName))return invalid('Unsupported SVG element: '+node.localName+'.');
    for(const attribute of node.attributes){const name=attribute.name.toLowerCase(),value=attribute.value;if(name.startsWith('on')||name==='src'||name==='srcset'||name.includes(':')&&!['xmlns:xlink','xlink:href','xml:space','xml:lang'].includes(name)||name==='xmlns'&&value!=='http://www.w3.org/2000/svg'||name==='xmlns:xlink'&&value!=='http://www.w3.org/1999/xlink'||/[\\]|\/\*|\*\//u.test(value)||name==='style'&&/@|expression\s*\(|javascript:|vbscript:|behavior\s*:|-moz-binding/iu.test(value))return invalid('Unsupported active or external SVG attribute.');
      if(name==='d'&&(!/^[\s\d.eE,+\-MmLlHhVvCcSsQqTtAaZz]*$/u.test(value)||!bounded(numericList(value))))return invalid('SVG path coordinates must be finite and bounded.');
      if(name==='points'&&(!/^[\s\d.eE,+\-]*$/u.test(value)||!bounded(numericList(value))||numericList(value).length%2!==0))return invalid('SVG point coordinates must be finite pairs.');
      if(lengthAttributes.has(name)&&value!=='none'&&(!/^(?:[\s,]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?:%|px|em|ex|pt|pc|cm|mm|in)?)+[\s,]*$/iu.test(value)||!bounded(numericList(value))||['r','rx','ry','width','height','stroke-width','font-size','textlength'].includes(name)&&numericList(value).some(value=>value<0)))return invalid('SVG lengths must be finite and bounded.');
      if(name==='transform'||name==='gradienttransform'||name==='patterntransform'){let bad=false;const rest=value.replace(/([A-Za-z]+)\s*\(([^)]*)\)/gu,(_,operation:string,raw:string)=>{const args=numericList(raw),counts:Record<string,readonly number[]>={matrix:[6],translate:[1,2],scale:[1,2],rotate:[1,3],skewX:[1],skewY:[1]};if(!counts[operation]?.includes(args.length)||!/^[\s\d.eE,+\-]*$/u.test(raw)||!bounded(args))bad=true;return '';});if(bad||rest.trim())return invalid('SVG transforms must use finite standard matrix operations.');}
    }
    const id=node.getAttribute('id');if(id!==null){if(!/^[A-Za-z_][\w.:-]*$/u.test(id)||ids.has(id))return invalid('SVG IDs must be valid and unique.');ids.set(id,prefix+'-id-'+ids.size);}
  }
  const viewBox=root.getAttribute('viewBox')?.trim().split(/[\s,]+/u).map(Number);if(!viewBox||viewBox.length!==4||!bounded(viewBox)||viewBox[2]!<=0||viewBox[3]!<=0)return invalid('Expected a finite, positive SVG viewBox.');
  for(const node of nodes)for(const attribute of [...node.attributes]){
    const name=attribute.name.toLowerCase();let value=attribute.value;
    if(name==='id')value=ids.get(value)!;
    else if(name==='href'||name==='xlink:href'){if(!value.startsWith('#')||!ids.has(value.slice(1)))return invalid('SVG references must target IDs in the same miniature.');value='#'+ids.get(value.slice(1));}
    else if(name==='aria-labelledby'||name==='aria-describedby'){const references=value.trim().split(/\s+/u);if(references.some(id=>!ids.has(id)))return invalid('Accessible SVG references must target local IDs.');value=references.map(id=>ids.get(id)).join(' ');}
    let unsafe=false;value=value.replace(/url\s*\(([^)]*)\)/giu,(_,raw:string)=>{let target=raw.trim();if(target[0]==='"'&&target.at(-1)==='"'||target[0]==="'"&&target.at(-1)==="'")target=target.slice(1,-1);if(!target.startsWith('#')||!ids.has(target.slice(1))){unsafe=true;return '';}return 'url(#'+ids.get(target.slice(1))+')';});if(unsafe)return invalid('External SVG resources cannot be embedded in composed vector exports.');node.setAttribute(attribute.name,value);
  }
  // Intrinsic inline dimensions must not override the nested SVG's map viewport.
  if(circular){
    for(const property of ['width','height','max-width','background','background-color'])root.style?.removeProperty(property);
  }
  root.setAttribute('x',String(x));root.setAttribute('y',String(y));root.setAttribute('width',String(width));root.setAttribute('height',String(height));root.setAttribute('preserveAspectRatio','xMidYMid meet');root.setAttribute('overflow','hidden');return {status:'ok',value:root.outerHTML};
}
