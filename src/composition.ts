import {prepareMapAnchor,resolveMapAnchor,getMapView} from '@neural-maps/core';
import type {MapAnchor,MapFrame,MapResult,ResolvedMapAnchor,Position,JsonValue} from '@neural-maps/core';
import type {MapController,MapSnapshot} from './types.js';
import {escapeXml} from './xml.js';

export interface MapCompositionItem<T=unknown> {
  readonly id:string;readonly anchor:MapAnchor;readonly data:T;
  readonly width?:number;readonly height?:number;readonly offset?:Readonly<{x:number;y:number}>;
  readonly label?:string;readonly interactive?:boolean;
}
export interface PreparedMapCompositionItem<T=unknown> extends MapCompositionItem<T> {readonly width:number;readonly height:number;readonly offset:Readonly<{x:number;y:number}>;readonly label:string;readonly interactive:boolean;}
/** A real source entity. Coordinate/pixel anchors and displayed aggregate clusters have no source entity. */
export interface MapCompositionSource {
  readonly kind:'region'|'point'|'area'|'tile'|'route';readonly id:string;readonly layerId:string|undefined;readonly name:string;
  readonly value:number|null|undefined;readonly availability:'value'|'null'|'absent';readonly coordinate:Position|undefined;
  readonly properties:Readonly<Record<string,JsonValue>>|undefined;readonly entity:object;
}
export interface MapCompositionContext<T=unknown> {
  readonly item:PreparedMapCompositionItem<T>;readonly data:T;readonly source:MapCompositionSource|undefined;
  /** Available dimensions in the owning view's local SVG/HTML units. */
  readonly width:number;readonly height:number;
  readonly frame:MapFrame;readonly anchor:ResolvedMapAnchor;readonly map:MapController;
}
export interface MapCompositionRenderer<T=unknown> {update(context:MapCompositionContext<T>):unknown;destroy():void;/** Self-contained vector SVG. Visible renderers without this capability make composed exports fail explicitly. */exportSvg?():string;}
export interface MapCompositionOptions<T=unknown> {
  readonly mount:(element:HTMLElement,context:MapCompositionContext<T>)=>MapCompositionRenderer<T>;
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
function prepared<T>(items:readonly MapCompositionItem<T>[],max:number):MapResult<readonly PreparedMapCompositionItem<T>[]>{
  if(!Array.isArray(items)||items.length>max)return fail('COMPOSITION_BUDGET','Expected an array within the configured composition item budget.');
  const result:PreparedMapCompositionItem<T>[]=[],ids=new Set<string>();
  for(const item of items){
    if(!item||typeof item!=='object'||typeof item.id!=='string'||!item.id||item.id.length>256||ids.has(item.id))return fail('INVALID_COMPOSITION_ID','Composition IDs must be unique, nonempty strings of at most 256 characters.');ids.add(item.id);
    const anchor=prepareMapAnchor(item.anchor);if(anchor.status==='invalid')return anchor;
    const width=item.width??80,height=item.height??80,x=item.offset?.x??0,y=item.offset?.y??0;
    if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>2048||height>2048||!Number.isFinite(x)||!Number.isFinite(y)||item.interactive!==undefined&&typeof item.interactive!=='boolean'||item.label!==undefined&&(typeof item.label!=='string'||item.label.length>2000))return fail('INVALID_COMPOSITION_ITEM','Expected positive sizes up to 2048, finite offsets, a label and boolean interaction.');
    result.push(Object.freeze({id:item.id,anchor:anchor.value,data:item.data,width,height,offset:Object.freeze({x,y}),label:item.label??item.id,interactive:item.interactive??true}));
  }return {status:'ok',value:Object.freeze(result)};
}
function sourceFor(anchor:MapAnchor,frame:MapFrame,snapshot:MapSnapshot):MapCompositionSource|undefined{
  const source=(kind:MapCompositionSource['kind'],entity:object,name:string,value:number|null|undefined,layerId?:string,coordinate?:Position,properties?:Readonly<Record<string,JsonValue>>):MapCompositionSource=>Object.freeze({kind,entity,id:'id' in anchor?anchor.id:'',layerId,name,value,availability:value===undefined?'absent':value===null?'null':'value',coordinate,properties});
  if(anchor.type==='region'){
    const entity=index(snapshot.data,snapshot.data.features).get(anchor.id),styled=index(frame.baseFeatures,frame.baseFeatures).get(anchor.id);if(entity&&styled)return source('region',entity,entity.name,styled.availability==='absent'?undefined:styled.value,undefined,undefined,entity.properties);
  }else if(anchor.type==='point'){
    const layer=snapshot.options.pointLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer,layer.points).get(anchor.id);if(entity)return source('point',entity,entity.name??entity.id,entity.value,anchor.layerId,entity.coordinate);
  }else if(anchor.type==='area'){
    const layer=snapshot.options.areaLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer.map,layer.map.features).get(anchor.id);if(entity&&layer){const values=layer.values as readonly Readonly<{featureId:string;value:number|null}>[];const value=values.find(row=>row.featureId===anchor.id)?.value;return source('area',entity,entity.name,value,anchor.layerId,undefined,entity.properties);}
  }else if(anchor.type==='tile'){
    const layer=snapshot.options.tileLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer,layer.data).get(anchor.id);if(entity)return source('tile',entity,entity.name??entity.id,entity.value,anchor.layerId);
  }else if(anchor.type==='route'){
    const layer=snapshot.options.routeLayers?.find(layer=>layer.id===anchor.layerId),entity=layer&&index(layer,layer.routes).get(anchor.id);if(entity)return source('route',entity,entity.name??entity.id,entity.value,anchor.layerId);
  }return;
}

/** Mounts optional DOM owners at real Core anchors. Charts never become geographic features. */
export function createMapComposition<T>(map:MapController,items:readonly MapCompositionItem<T>[],options:MapCompositionOptions<T>):MapResult<MapComposition<T>>{
  if(map.isDestroyed())return fail('MAP_DESTROYED','Map was destroyed.');
  if(!options||typeof options.mount!=='function'||options.onError!==undefined&&typeof options.onError!=='function')return fail('INVALID_COMPOSITION_OPTIONS','Expected a composition mount callback.');
  const max=options.maxItems??128;if(!Number.isInteger(max)||max<1||max>1000)return fail('INVALID_COMPOSITION_BUDGET','Composition budget must be an integer from 1 to 1000.');
  const initial=prepared(items,max);if(initial.status==='invalid')return initial;
  const document=map.getElement().ownerDocument,ownerId='nm-composition-'+(++ownerSequence),groups=new Map<string,SVGGElement>();
  interface Entry {node:SVGForeignObjectElement;host:HTMLDivElement;renderer:MapCompositionRenderer<T>|undefined;remove:()=>void;}
  const entries=new Map<string,Entry>();let models=initial.value,modelRevision=0,destroyed=false,painting=false,exporting=false,again=false,removeEvent=()=>{},removeDestroy=()=>{},removeExport=()=>{};
  let state:MapCompositionState=Object.freeze({destroyed:false,originalCount:models.length,visibleCount:0,items:Object.freeze([])});
  const report=(code:string,error:unknown)=>{const result=fail(code,error instanceof Error?error.message:String(error));if(result.status==='invalid')try{options.onError?.(result.diagnostic);}catch{/* An observer cannot abort another owner's cleanup. */}return result;};
  const dispose=(entry:Entry)=>{entry.remove();try{entry.renderer?.destroy();}catch(error){report('COMPOSITION_DESTROY_FAILED',error);}entry.renderer=undefined;entry.node.remove();};
  function target(frame:MapFrame,viewId:string,screen:boolean):SVGGElement|undefined{
    const root=map.getElement();let svg:SVGElement|null;
    if(viewId==='main')svg=root.querySelector('[data-map-annotation-overlay]');
    else{const view=[...root.querySelectorAll<HTMLElement>('[data-map-inset]')].find(node=>node.getAttribute('data-map-inset')===viewId);svg=view?.querySelector('svg[aria-label^="Anotaciones"]')??null;}
    return svg?.querySelector(screen?'[data-map-screen-annotations]':'[data-map-overlay-geometry]')??undefined;
  }
  function paint():MapResult<MapCompositionState>{
    if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');if(painting){again=true;return {status:'ok',value:state};}
    painting=true;try{
      let rounds=0;
      do{
        again=false;if(++rounds>8){report('COMPOSITION_REENTRANCY','Composition exceeded its synchronous refresh budget.');break;}
        const frame=map.getFrame(),snapshot=map.captureState(),retained=new Set<string>(),states:MapCompositionState['items'][number][]=[],usedGroups=new Set<string>();
        for(const item of models){
          retained.add(item.id);let entry=entries.get(item.id);const anchor=resolveMapAnchor(frame,item.anchor);
          if(anchor.status==='invalid'||!anchor.value){if(entry)entry.node.setAttribute('display','none');states.push(Object.freeze({id:item.id,status:'unresolved',viewId:undefined}));continue;}
          const resolved=anchor.value,screen=item.anchor.type==='pixel',destination=target(frame,resolved.viewId,screen);
          if(!destination){if(entry)entry.node.setAttribute('display','none');states.push(Object.freeze({id:item.id,status:'unresolved',viewId:resolved.viewId}));continue;}
          const key=JSON.stringify([resolved.viewId,screen]),view=getMapView(frame,resolved.viewId)!;let group=groups.get(key);
          if(!group){group=document.createElementNS(svgNS,'g');group.setAttribute('data-map-composition-owner',ownerId);groups.set(key,group);}if(group.parentNode!==destination)destination.append(group);usedGroups.add(key);group.ownerSVGElement?.removeAttribute('aria-hidden');
          if(!entry){
            const node=document.createElementNS(svgNS,'foreignObject'),host=document.createElement('div');node.setAttribute('data-map-composition',item.id);host.style.cssText='width:100%;height:100%;overflow:hidden;box-sizing:border-box';node.append(host);
            const stop=(event:Event)=>{if(node.getAttribute('data-composition-interactive')==='true')event.stopPropagation();};const events=['pointerdown','pointermove','pointerup','pointercancel','click','dblclick','wheel','keydown'];for(const name of events)node.addEventListener(name,stop);
            entry={node,host,renderer:undefined,remove:()=>{for(const name of events)node.removeEventListener(name,stop);}};entries.set(item.id,entry);
          }
          const inset=frame.insets.find(inset=>inset.id===resolved.viewId),ratio=inset?(inset.bounds.right-inset.bounds.left)/view.width:1,left=inset?.bounds.left??0,top=inset?.bounds.top??0;
          entry.node.removeAttribute('display');entry.node.setAttribute('x',String((resolved.x-left+item.offset.x-item.width/2)/ratio));entry.node.setAttribute('y',String((resolved.y-top+item.offset.y-item.height/2)/ratio));entry.node.setAttribute('width',String(item.width/ratio));entry.node.setAttribute('height',String(item.height/ratio));entry.node.setAttribute('data-composition-view',resolved.viewId);entry.node.setAttribute('data-composition-interactive',String(item.interactive));entry.node.style.pointerEvents=item.interactive?'auto':'none';entry.host.setAttribute('aria-label',item.label);if(item.interactive)entry.host.removeAttribute('inert');else entry.host.setAttribute('inert','');group.append(entry.node);
          const context:MapCompositionContext<T>=Object.freeze({item,data:item.data,source:sourceFor(item.anchor,frame,snapshot),width:item.width/ratio,height:item.height/ratio,frame,anchor:resolved,map});
          try{
            if(!entry.renderer){const mounted=options.mount(entry.host,context);if(!mounted||typeof mounted.update!=='function'||typeof mounted.destroy!=='function')throw Error('Composition mount must return update and destroy methods.');entry.renderer=mounted;if(destroyed){dispose(entry);break;}}
            else{const result=entry.renderer.update(context);if(result&&typeof result==='object'&&'status' in result&&result.status==='invalid')throw Error('Composition renderer rejected its update.');}
            if(destroyed)break;
            states.push(Object.freeze({id:item.id,status:'visible',viewId:resolved.viewId}));
          }catch(error){dispose(entry);entries.delete(item.id);report('COMPOSITION_RENDER_FAILED',error);states.push(Object.freeze({id:item.id,status:'failed',viewId:resolved.viewId}));}
        }
        if(destroyed)break;
        for(const [id,entry]of entries)if(!retained.has(id)){dispose(entry);entries.delete(id);}
        for(const [key,group]of groups)if(!usedGroups.has(key)){group.remove();groups.delete(key);}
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
      const result:string[]=[],defs:string[]=[],rootClip=namespace+'-root';defs.push(`<clipPath id="${escapeXml(rootClip)}" clipPathUnits="userSpaceOnUse"><rect width="${frame.width}" height="${frame.height}"/></clipPath>`);
      const fieldPath=(inset:MapFrame['insets'][number])=>{const b=inset.bounds;if(inset.shape==='ellipse'){const cx=(b.left+b.right)/2,cy=(b.top+b.bottom)/2,rx=(b.right-b.left)/2,ry=(b.bottom-b.top)/2;return `M${cx-rx},${cy} A${rx},${ry} 0 1 0 ${cx+rx},${cy} A${rx},${ry} 0 1 0 ${cx-rx},${cy} Z`;}const points=inset.shape==='polygon'?inset.field.map(point=>({x:b.left+point.x*(b.right-b.left)/inset.frame.width,y:b.top+point.y*(b.bottom-b.top)/inset.frame.height})):[{x:b.left,y:b.top},{x:b.right,y:b.top},{x:b.right,y:b.bottom},{x:b.left,y:b.bottom}];return points.map((p,i)=>(i?'L':'M')+p.x+','+p.y).join(' ')+' Z';};
      const outer=`M0,0 H${frame.width} V${frame.height} H0 Z`;
      frame.insets.forEach((inset,i)=>{const path=fieldPath(inset);defs.push(`<clipPath id="${namespace}-field-${i}" clipPathUnits="userSpaceOnUse"><path d="${path}" clip-rule="evenodd"/></clipPath>`,`<clipPath id="${namespace}-exclude-${i}" clipPathUnits="userSpaceOnUse"><path d="${outer} ${path}" clip-rule="evenodd"/></clipPath>`);});
      for(const [i,item]of models.entries()){
        const resolved=resolveMapAnchor(frame,item.anchor);if(resolved.status==='invalid'||!resolved.value)continue;const anchor=resolved.value,entry=entries.get(item.id);
        if(!entry?.renderer?.exportSvg)return fail('COMPOSITION_EXPORT_UNAVAILABLE','Visible composition '+item.id+' has no vector export capability.');
        const input=entry.renderer.exportSvg();if(destroyed||revision!==modelRevision||frame!==map.getFrame())return fail('COMPOSITION_EXPORT_MUTATED','A vector export callback changed its source or map.');const safe=checkedVectorSvg(input,document,namespace+'-chart-'+i,item.width,item.height,anchor.x+item.offset.x-item.width/2,anchor.y+item.offset.y-item.height/2);
        if(safe.status==='invalid')return safe;let markup=safe.value;const index=frame.insets.findIndex(view=>view.id===anchor.viewId);
        if(index>=0)markup=`<g clip-path="url(#${namespace}-field-${index})">${markup}</g>`;
        // Sequential subtraction also handles overlapping inset fields without even-odd parity leaks.
        for(let j=index+1;j<frame.insets.length;j++)markup=`<g clip-path="url(#${namespace}-exclude-${j})">${markup}</g>`;
        result.push(`<g data-map-composition-export="${escapeXml(item.id)}" data-composition-view="${escapeXml(anchor.viewId)}">${markup}</g>`);
      }
      if(result.length)frame.insets.forEach((inset,i)=>{if(!inset.borderWidth)return;let border=`<g clip-path="url(#${namespace}-field-${i})"><path data-composition-inset-border="${escapeXml(inset.id)}" d="${fieldPath(inset)}" fill="none" stroke="${escapeXml(inset.borderColor)}" stroke-width="${inset.borderWidth}" vector-effect="non-scaling-stroke"/></g>`;for(let j=i+1;j<frame.insets.length;j++)border=`<g clip-path="url(#${namespace}-exclude-${j})">${border}</g>`;result.push(border);});
      return {status:'ok',value:result.length?`<defs>${defs.join('')}</defs><g data-map-composition-owner="${ownerId}" clip-path="url(#${rootClip})">${result.join('')}</g>`:''};
    }catch(error){return fail('COMPOSITION_EXPORT_FAILED',error instanceof Error?error.message:'Composition vector export failed.');}finally{exporting=false;}
  }
  const owner:MapComposition<T>={
    getState:()=>state,refresh:paint,
    exportSvg(){if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');try{return {status:'ok',value:map.exportSvg()};}catch(error){return fail('COMPOSITION_EXPORT_FAILED',error instanceof Error?error.message:'Composed map export failed.');}},
    setItems(next){if(destroyed)return fail('COMPOSITION_DESTROYED','Composition owner was destroyed.');const parsed=prepared(next,max);if(parsed.status==='invalid')return parsed;models=parsed.value;modelRevision++;return paint();},
    destroy(){if(destroyed)return;destroyed=true;removeEvent();removeDestroy();removeExport();for(const entry of entries.values())dispose(entry);entries.clear();for(const group of groups.values())group.remove();groups.clear();for(const svg of map.getElement().querySelectorAll<SVGSVGElement>('svg[data-map-annotation-overlay],svg[aria-label^="Anotaciones"]'))if(!svg.querySelector('[data-map-composition-owner],[data-annotation]'))svg.setAttribute('aria-hidden','true');state=Object.freeze({...state,destroyed:true,visibleCount:0,items:Object.freeze([])});}
  };
  removeEvent=map.subscribe(event=>{if(event.type==='destroy')owner.destroy();else paint();},{types:['render','destroy']});removeDestroy=map.onDestroy(()=>owner.destroy());try{removeExport=map.registerExportLayer(ownerId,serialize);}catch(error){owner.destroy();return fail('COMPOSITION_EXPORT_REGISTRATION_FAILED',error instanceof Error?error.message:'Export registration failed.');}paint();return {status:'ok',value:owner};
}

/** A deliberately limited, self-contained SVG vocabulary; no HTML, scripts, stylesheets, animations or network resources. */
function checkedVectorSvg(input:string,document:Document,prefix:string,width:number,height:number,x:number,y:number):MapResult<string>{
  const invalid=(message:string)=>fail('UNSAFE_COMPOSITION_SVG',message);
  if(typeof input!=='string'||input.length>2_000_000||/<!(?!--)|<\?/u.test(input))return invalid('Expected bounded vector SVG without document/entity declarations.');
  const Parser=(document.defaultView as Window&typeof globalThis|null)?.DOMParser;if(!Parser)return invalid('SVG export validation requires an XML parser.');
  const parsed=new Parser().parseFromString(input,'image/svg+xml'),root=parsed.documentElement;
  if(root?.localName!=='svg'||parsed.querySelector('parsererror')||[...parsed.childNodes].some(node=>node.nodeType!==1&&node.nodeType!==8&&!(node.nodeType===3&&!node.textContent?.trim()))||[...parsed.childNodes].filter(node=>node.nodeType===1).length!==1)return invalid('Expected one valid SVG root.');
  const tags=new Set(['svg','g','path','rect','circle','ellipse','line','polyline','polygon','text','tspan','title','desc','defs','clipPath','mask','linearGradient','radialGradient','stop','pattern','marker','use']);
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
  root.setAttribute('x',String(x));root.setAttribute('y',String(y));root.setAttribute('width',String(width));root.setAttribute('height',String(height));root.setAttribute('preserveAspectRatio','xMidYMid meet');root.setAttribute('overflow','hidden');return {status:'ok',value:root.outerHTML};
}
