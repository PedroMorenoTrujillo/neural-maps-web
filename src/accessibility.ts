import {explorerStyles} from './accessibility-styles.js';
import {originalRouteAvailability,pointItem} from './items.js';
import {mapInteractionRule} from './interaction.js';
import {getAreaFeature,getMapFeature,getMapPoint,getMapRoute,getMapView,getTilePoint,getVisiblePointAt,getVisiblePointIndex,visibleMapFeatures} from '@neural-maps/core';
import type {Bounds,MapFrame,MapResult} from '@neural-maps/core';
import type {MapController,MapOptions} from './types.js';
import type {MapDataExportOptions,MapDataTable} from './data-export.js';
import {buildMapDataTable} from './data-export.js';
import {getMapAnnotations} from './annotations.js';

export type MapAccessibilityItemRef=Readonly<{kind:'region'|'marker';id:string;viewId?:string}>|Readonly<{kind:'area'|'point'|'bubble'|'cluster'|'tile'|'route'|'annotation';id:string;layerId:string;viewId?:string}>;
export type MapAccessibilitySection='regions'|'areas'|'tiles'|'routes'|'markers'|'points'|'annotations';
export interface MapAccessibilityKeyboard {
  readonly previous?:readonly string[];readonly next?:readonly string[];readonly first?:readonly string[];readonly last?:readonly string[];readonly activate?:readonly string[];readonly wrap?:boolean;
  /** Ordered sections within each view. Unlisted sections are skipped. */
  readonly order?:readonly MapAccessibilitySection[];
}
export interface MapAccessibilityAnnouncements {readonly data?:boolean;readonly visibility?:boolean;readonly navigation?:boolean;readonly debounceMs?:number;readonly minIntervalMs?:number;readonly maxCharacters?:number;}
export interface MapAccessibilityTableOptions extends MapDataExportOptions {readonly pageSize?:number;}
export interface MapAccessibilityLayerOptions {
  readonly description?:string;
  readonly itemFormat?:string;
  /** Exclude the layer from the explorer. Original-data tables still retain its rows. */
  readonly enabled?:boolean;
}
export interface MapAccessibilityOptions {
  /** Language of the explorer controls, table and announcements. Defaults to Spanish. */
  readonly locale?: 'es'|'en';
  readonly title?:string;
  readonly description?:string;readonly announcements?:MapAccessibilityAnnouncements|false;readonly keyboard?:MapAccessibilityKeyboard|false;
  /** Plain-text label template with name, value, availability, kind, id, layerId, viewId and description tokens. */
  readonly itemFormat?:string;
  readonly layers?:Readonly<Record<string,MapAccessibilityLayerOptions|false>>;
  readonly table?:MapAccessibilityTableOptions|false;readonly pageSize?:number;readonly highContrast?:boolean;
  readonly onActivate?:(item:MapAccessibilityItemRef)=>void;readonly onError?:(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic'])=>void;
}
export interface MapAccessibilityState {readonly destroyed:boolean;readonly active:MapAccessibilityItemRef|undefined;readonly itemCount:number;readonly tablePage:number;readonly tablePageCount:number;readonly tableRowCount:number;}
export interface MapAccessibility {
  focusItem(item:MapAccessibilityItemRef):MapResult<MapAccessibilityItemRef>;next():MapResult<MapAccessibilityItemRef>;previous():MapResult<MapAccessibilityItemRef>;
  setTablePage(page:number):MapResult<MapAccessibilityState>;refresh():MapResult<MapAccessibilityState>;getState():MapAccessibilityState;getElement():HTMLElement;destroy():void;
}
interface Item {readonly ref:MapAccessibilityItemRef;readonly label:string;readonly parts?:readonly string[];}
interface Segment {readonly count:number;get(index:number):Item|undefined;index(ref:MapAccessibilityItemRef):number|undefined;}
const owners=new WeakSet<HTMLElement>();let sequence=0;
const invalid=(code:string,message:string):Extract<MapResult<never>,{status:'invalid'}>=>({status:'invalid',diagnostic:Object.freeze({code,message,path:'accessibility'})});
function plain(value:unknown):Record<string,unknown>|undefined{if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return;const result:Record<string,unknown>=Object.create(null);for(const key of Object.getOwnPropertyNames(value)){const descriptor=Object.getOwnPropertyDescriptor(value,key);if(!descriptor||!('value' in descriptor))return;result[key]=descriptor.value;}return result;}
const integer=(value:unknown,fallback:number,minimum:number,maximum:number)=>value===undefined?fallback:typeof value==='number'&&Number.isSafeInteger(value)&&value>=minimum&&value<=maximum?value:undefined;
const key=(ref:MapAccessibilityItemRef)=>JSON.stringify([ref.kind,'layerId' in ref?ref.layerId:'',ref.id,ref.viewId??'main']);
function ref(value:unknown):MapAccessibilityItemRef|undefined{const input=plain(value);if(!input||typeof input.kind!=='string'||!['region','marker','area','point','bubble','cluster','tile','route','annotation'].includes(input.kind)||typeof input.id!=='string'||!input.id.trim()||input.id.length>2048||input.viewId!==undefined&&(typeof input.viewId!=='string'||!input.viewId.trim()||input.viewId.length>2048))return;if(input.kind==='region'||input.kind==='marker')return Object.freeze({kind:input.kind,id:input.id,viewId:(input.viewId??'main') as string});if(typeof input.layerId!=='string'||!input.layerId.trim()||input.layerId.length>2048)return;return Object.freeze({kind:input.kind,id:input.id,layerId:input.layerId,viewId:(input.viewId??'main') as string}) as MapAccessibilityItemRef;}
const intersects=(bounds:Bounds|undefined,width:number,height:number)=>!!bounds&&bounds.right>=0&&bounds.bottom>=0&&bounds.left<=width&&bounds.top<=height;
const hiddenStyle='position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0';
const englishColumns:Readonly<Record<string,string>>={
  "Capa": "Layer ID",
  "Nombre de capa": "Layer name",
  "Capa habilitada": "Layer enabled",
  "Identificador de origen": "Source ID",
  "Nombre": "Name",
  "Valor": "Value",
  "Disponibilidad": "Availability",
  "Tipo de fila": "Row type",
  "Valor de color": "Colour value",
  "Disponibilidad del valor de color": "Colour availability",
  "Coincide con la fuente": "Source match",
  "Geometría": "Geometry",
  "X original": "Source X",
  "Y original": "Source Y",
  "Longitud original": "Source longitude",
  "Latitud original": "Source latitude",
  "Espacio de coordenadas": "Coordinate space",
  "Posición disponible": "Position available",
  "Identificador de entidad asociado": "Linked feature ID",
  "Identificador geográfico asociado": "Linked geographic ID",
  "Columna de rejilla": "Grid column",
  "Fila de rejilla": "Grid row",
  "Coordenadas originales (JSON)": "Source coordinates (JSON)"
};
const defaultOrder:readonly MapAccessibilitySection[]=['regions','areas','tiles','routes','markers','points','annotations'];
function sectionOrder(value:unknown):readonly MapAccessibilitySection[]|undefined{
  if(value===undefined)return defaultOrder;
  if(!Array.isArray(value)||value.length>defaultOrder.length)return;
  const order:MapAccessibilitySection[]=[];
  for(let i=0;i<value.length;i++){
    const entry=Object.getOwnPropertyDescriptor(value,String(i));
    if(!entry||!('value' in entry)||!defaultOrder.includes(entry.value)||order.includes(entry.value))return;
    order.push(entry.value);
  }
  return Object.freeze(order);
}
function layerOptions(input:unknown):ReadonlyMap<string,MapAccessibilityLayerOptions>|undefined{
  const rules=new Map<string,MapAccessibilityLayerOptions>();
  if(input===undefined)return rules;
  const records=plain(input);
  if(!records||Object.keys(records).length>4096)return;
  for(const [id,value] of Object.entries(records)){
    if(!id.trim()||id.length>2048)return;
    if(value===false){rules.set(id,{enabled:false});continue;}
    const rule=plain(value);
    if(!rule||Object.keys(rule).some(key=>key!=='enabled'&&key!=='description'&&key!=='itemFormat'))return;
    const {enabled,description,itemFormat}=rule;
    if(enabled!==undefined&&typeof enabled!=='boolean'||description!==undefined&&(typeof description!=='string'||description.length>1024)
      ||itemFormat!==undefined&&(typeof itemFormat!=='string'||!itemFormat.trim()||itemFormat.length>4096))return;
    rules.set(id,Object.freeze({enabled,description,itemFormat}));
  }
  return rules;
}
/** Bounded virtual exploration and original data semantics; no screen-reader conformance claim. */
export function createMapAccessibility(controller:MapController,options:MapAccessibilityOptions={}):MapResult<MapAccessibility>{
  if(!controller||typeof controller.isDestroyed!=='function'||controller.isDestroyed())return invalid('A11Y_MAP_UNAVAILABLE','Expected a live Web map.');const input=plain(options);if(!input)return invalid('INVALID_A11Y_OPTIONS','Expected plain accessibility options.');
  const pageSize=integer(input.pageSize,12,1,50),description=input.description??'',announce=input.announcements===false?undefined:plain(input.announcements??{}),keyboard=input.keyboard===false?undefined:plain(input.keyboard??{}),tableConfig=input.table===undefined||input.table===false?undefined:plain(input.table);
  if(input.locale!==undefined&&input.locale!=='en'&&input.locale!=='es')return invalid('INVALID_A11Y_OPTIONS','Expected es or en for the explorer locale.');
  const english=input.locale==='en';
  const t=(es:string,en:string)=>english?en:es;
  const valueLabel=(value:number|null|undefined)=>value===undefined?t('sin medición','no measurement'):value===null?t('nulo','null'):String(value);
  const title=input.title,itemFormat=input.itemFormat,order=sectionOrder(keyboard?.order);
  const parsedRules=layerOptions(input.layers);
  if(!parsedRules)return invalid('INVALID_A11Y_OPTIONS','Expected accessible layer descriptions, formats or exclusion flags.');
  const layerRules=parsedRules;
  const included=(id:string)=>layerRules.get(id)?.enabled!==false;
  if(title!==undefined&&(typeof title!=='string'||!title.trim()||title.length>1024)||itemFormat!==undefined&&(typeof itemFormat!=='string'||!itemFormat.trim()||itemFormat.length>4096)||!order)return invalid('INVALID_A11Y_OPTIONS','Invalid explorer title, item format or keyboard section order.');
  if(pageSize===undefined||typeof description!=='string'||description.length>8192||input.announcements!==false&&!announce||input.keyboard!==false&&!keyboard||input.table!==undefined&&input.table!==false&&!tableConfig||input.highContrast!==undefined&&typeof input.highContrast!=='boolean')return invalid('INVALID_A11Y_OPTIONS','Invalid description, virtual window or accessibility configuration.');
  for(const callback of [input.onActivate,input.onError])if(callback!==undefined&&typeof callback!=='function')return invalid('INVALID_A11Y_OPTIONS','Expected accessibility callbacks.');
  const debounce=integer(announce?.debounceMs,250,50,10000),minInterval=integer(announce?.minIntervalMs,1000,250,30000),maxAnnouncement=integer(announce?.maxCharacters,1000,100,4000),tableSize=integer(tableConfig?.pageSize,20,1,100);
  if(debounce===undefined||minInterval===undefined||maxAnnouncement===undefined||tableSize===undefined||announce&&[announce.data,announce.visibility,announce.navigation].some(value=>value!==undefined&&typeof value!=='boolean')||keyboard?.wrap!==undefined&&typeof keyboard.wrap!=='boolean')return invalid('INVALID_A11Y_OPTIONS','Invalid announcement rate, table page size or keyboard wrapping.');
  const defaults={previous:['ArrowLeft','ArrowUp'],next:['ArrowRight','ArrowDown'],first:['Home'],last:['End'],activate:['Enter',' ']},keys={} as Record<keyof typeof defaults,readonly string[]>,used=new Set<string>();
  for(const name of Object.keys(defaults) as Array<keyof typeof defaults>){const values=keyboard?.[name]??defaults[name];if(!Array.isArray(values)||values.length>8||new Set(values).size!==values.length||values.some(value=>typeof value!=='string'||!value||value.length>32||['Tab','Escape'].includes(value)||used.has(value)))return invalid('INVALID_A11Y_KEYBOARD','Keyboard bindings must be unique bounded keys, excluding Tab and Escape.');keys[name]=Object.freeze([...values]);for(const value of values)used.add(value);}
  let tableOptions:MapDataExportOptions|undefined=tableConfig?Object.freeze({source:tableConfig.source as MapDataExportOptions['source'],title:(tableConfig.title as string|undefined)??(english?'Source data':undefined),includeUnmatched:tableConfig.includeUnmatched as boolean|undefined,maxRows:tableConfig.maxRows as number|undefined,maxCells:tableConfig.maxCells as number|undefined,maxCharacters:tableConfig.maxCharacters as number|undefined}):undefined;
  let table:MapDataTable|undefined;if(tableOptions){const result=buildMapDataTable(controller,tableOptions);if(result.status==='invalid')return result;table=result.value;tableOptions=Object.freeze({...tableOptions,source:table.source});}const onActivate=options.onActivate,onError=options.onError;
  const host=controller.getElement(),document=host?.ownerDocument;if(!host||!document||typeof document.createElement!=='function')return invalid('A11Y_DOM_UNAVAILABLE','Expected an owned Web map root.');if(owners.has(host))return invalid('A11Y_ALREADY_OWNED','This map already has an accessibility owner.');
  let identifier:string;do{identifier='nm-a11y-'+(++sequence);}while([identifier,identifier+'-title',identifier+'-summary',identifier+'-help',identifier+'-table-page'].some(id=>document.getElementById(id)));
  const root=document.createElement('section');root.className='nm-map-accessibility'+(input.highContrast?' nm-map-accessibility-high-contrast':'');root.id=identifier;
  const heading=document.createElement('h2');heading.id=identifier+'-title';heading.style.cssText=hiddenStyle;root.setAttribute('aria-labelledby',heading.id);
  const summary=document.createElement('p');summary.id=identifier+'-summary';summary.style.cssText=hiddenStyle;
  const status=document.createElement('div');status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.setAttribute('aria-atomic','true');status.setAttribute('data-map-a11y-status','');status.style.cssText=hiddenStyle;
  const style=document.createElement('style');style.textContent=explorerStyles;
  const help=document.createElement('p');help.id=identifier+'-help';help.textContent=keyboard&&Object.keys(keyboard).length===0?t('Usa las flechas para recorrer el mapa, Intro para seleccionar y Tab para salir.','Use the arrow keys to explore, Enter to select and Tab to leave.'):keyboard?t('Explorador del mapa: usa las teclas configuradas para recorrer los elementos; Tab sale del explorador.','Use the configured keys to explore map items. Press Tab to leave the explorer.'):t('Explorador del mapa. La navegación adicional por teclado está desactivada.','Map explorer. Additional keyboard navigation is disabled.');
  const explorer=document.createElement('div');explorer.setAttribute('role','group');explorer.setAttribute('aria-label',t('Elementos de la escena','Map items'));explorer.setAttribute('aria-describedby',help.id);explorer.tabIndex=-1;
  const list=document.createElement('ol'),range=document.createElement('p');range.setAttribute('data-map-a11y-range','');explorer.append(range,list);
  const detail=document.createElement('p');detail.setAttribute('data-map-a11y-detail','');root.append(style,heading,summary,status,help,explorer,detail);
  const controls=document.createElement('div'),previous=document.createElement('button'),next=document.createElement('button');previous.type=next.type='button';previous.textContent=t('Anterior','Previous');next.textContent=t('Siguiente','Next');controls.className='nm-a11y-actions';controls.append(previous,next);root.append(controls);
  const tableRoot=document.createElement('div'),tablePageLabel=document.createElement('p'),tableStatus=document.createElement('span'),tablePrevious=document.createElement('button'),tableNext=document.createElement('button'),tableScroll=document.createElement('div');tableScroll.className='nm-a11y-scroll';tableScroll.tabIndex=0;tableScroll.setAttribute('role','region');tableScroll.setAttribute('aria-label',t('Tabla de datos originales','Source data table'));tablePageLabel.id=identifier+'-table-page';tableStatus.setAttribute('role','status');tableStatus.setAttribute('aria-live','polite');tableStatus.setAttribute('aria-atomic','true');tableStatus.setAttribute('data-map-a11y-table-status','');tableStatus.style.cssText=hiddenStyle;tablePrevious.type=tableNext.type='button';tablePrevious.textContent=t('Página anterior','Previous page');tableNext.textContent=t('Página siguiente','Next page');tablePrevious.setAttribute('data-map-a11y-table-previous','');tableNext.setAttribute('data-map-a11y-table-next','');tablePrevious.setAttribute('aria-describedby',tablePageLabel.id);tableNext.setAttribute('aria-describedby',tablePageLabel.id);tableRoot.setAttribute('data-map-a11y-table','');tablePageLabel.className='nm-a11y-page';
  const pager=document.createElement('div');pager.className='nm-a11y-actions';pager.append(tablePrevious,tableNext);
  tableRoot.append(tablePageLabel,pager,tableScroll,tableStatus);if(tableOptions)root.append(tableRoot);
  const described=new Set<HTMLElement>(),buttonRefs=new WeakMap<Element,MapAccessibilityItemRef>();let destroyed=false,active:MapAccessibilityItemRef|undefined,cursor=0,segments:Segment[]=[],itemCount=0,tablePage=0,tableError:string|undefined,lastAnnouncement=-Infinity,announcementSequence=0,announcementTimer:ReturnType<typeof setTimeout>|undefined,tableAnnouncementTimer:ReturnType<typeof setTimeout>|undefined;const pendingAnnouncements=new Set<'data'|'visibility'|'navigation'>();
  let removeEvents=()=>{},removeDestroy=()=>{},renderedFrame:MapFrame|undefined;const listeners:Array<()=>void>=[];
  const state=():MapAccessibilityState=>Object.freeze({destroyed,active,itemCount,tablePage,tablePageCount:table?Math.max(1,Math.ceil(table.rowCount/tableSize!)):0,tableRowCount:table?.rowCount??0});
  function report(result:Extract<MapResult<never>,{status:'invalid'}>){try{onError?.(result.diagnostic);}catch{}return result;}
  function listen(node:EventTarget,type:string,handler:EventListener){node.addEventListener(type,handler);listeners.push(()=>node.removeEventListener(type,handler));}
  function describe(node:HTMLElement){const tokens=new Set((node.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean));tokens.add(summary.id);node.setAttribute('aria-describedby',[...tokens].join(' '));described.add(node);}
  function summaryText(frame:MapFrame,model:MapOptions):string{const views=[frame,...frame.insets.map(view=>view.frame)],originalPoints=(model.pointLayers??[]).reduce((count,layer)=>count+(layer.regionData?.length??layer.points.length),0),visiblePoints=views.reduce((count,view)=>count+view.pointLayers.reduce((sum,layer)=>sum+layer.visibleCount,0),0),symbols=views.reduce((count,view)=>count+view.pointLayers.reduce((sum,layer)=>sum+layer.drawCount,0),0),regions=views.reduce((count,view)=>count+visibleMapFeatures(view).length,0),grouped=views.some(view=>view.pointLayers.some(layer=>layer.clustered)),hidden=frame.layers.filter(layer=>!layer.visible).length,areas=(model.areaLayers??[]).reduce((count,layer)=>count+layer.map.features.length,0),tiles=(model.tileLayers??[]).reduce((count,layer)=>count+layer.data.length,0),routes=(model.routeLayers??[]).reduce((count,layer)=>count+layer.routes.length,0),markers=model.markers?.length??0;
    const descriptions=frame.layers.filter(layer=>layer.visible&&included(layer.id)).map(layer=>layerRules.get(layer.id)?.description).filter(Boolean).join(' ').slice(0,4096);
    const introductory=typeof description==='string'&&description?description:typeof model.description==='string'?model.description:'';if(english)return (introductory?introductory.slice(0,8192)+' ':'')+'Source: '+controller.getData().source.title+'. Source regions: '+controller.getData().features.length+', visible: '+regions+'. Source points: '+originalPoints+', represented: '+visiblePoints+', visible symbols: '+symbols+(grouped?' (clustered)':'')+'. Layers: '+frame.layers.length+', hidden: '+hidden+'. Areas: '+areas+', tiles: '+tiles+', routes: '+routes+', markers: '+markers+'.'+(descriptions?' '+descriptions:'');return (introductory?introductory.slice(0,8192)+' ':'')+'Fuente: '+controller.getData().source.title+'. '+controller.getData().features.length+' elementos originales del mapa; '+regions+' visibles. '+originalPoints+' puntos originales; '+visiblePoints+' originales representados por '+symbols+' símbolos visibles'+(grouped?' con agrupación activada':'')+'. '+frame.layers.length+' capas; '+hidden+' ocultas. Otras fuentes originales: '+areas+' áreas, '+tiles+' celdas, '+routes+' rutas y '+markers+' marcadores. Las agrupaciones son agregados, no nuevas regiones.'+(descriptions?' '+descriptions:'');}
  function item(identity:MapAccessibilityItemRef,name:string,value:number|null|undefined,prefix:string,aggregate=false):Item{
    const description=prefix+name+'.'+(identity.kind==='annotation'?'':' '+(aggregate?t('Valor agregado: ','Aggregate value: '):t('Valor: ','Value: '))+valueLabel(value)+'.');
    const fields={
      name,value:valueLabel(value),availability:value===undefined?'absent':value===null?'null':'value',
      kind:identity.kind,id:identity.id,layerId:'layerId' in identity?identity.layerId:'',
      viewId:identity.viewId??'main',description,layerDescription:'layerId' in identity?layerRules.get(identity.layerId)?.description??'':'',
    };
    const format=('layerId' in identity?layerRules.get(identity.layerId)?.itemFormat:undefined)??itemFormat;
    const formatted=typeof format==='string'?format.replace(/\{(name|value|availability|kind|id|layerId|viewId|description|layerDescription)\}/g,(_match,field:keyof typeof fields)=>fields[field]).slice(0,4096):undefined;
    if(formatted?.trim())return {ref:identity,label:formatted};
    // Preserve the full spoken label including role and value, while keeping
    // repeated prefixes out of the scan path. Custom formats are verbatim.
    return {ref:identity,label:description,parts:identity.kind==='annotation'
      ?[prefix,name,'.']:[prefix,name,aggregate?t('. Valor agregado: ','. Aggregate value: '):t('. Valor: ','. Value: '),fields.value,'.']};
  }
  function regionItem(kind:'region'|'area',id:string,viewId:string,layerId?:string):Item|undefined{const frame=controller.getFrame(),view=getMapView(frame,viewId);if(!view)return;const region=kind==='region'?getMapFeature(view,id,'main'):getAreaFeature(view,layerId!,id,'main')?.feature;if(!region||!intersects(region.bounds,view.width,view.height))return;return item(ref({kind,id,viewId,...(layerId?{layerId}:{})})!,region.name,region.availability==='absent'?undefined:region.value,kind==='region'?t('Región: ','Region: '):t('Área: ','Area: '));}
  function resolve(identity:MapAccessibilityItemRef):Item|undefined{
    if('layerId' in identity&&!included(identity.layerId))return;
    const frame=controller.getFrame(),viewId=identity.viewId??'main',view=getMapView(frame,viewId);if(!view)return;const kind=identity.kind;
    if(kind==='region')return regionItem(kind,identity.id,viewId);if(kind==='area')return regionItem(kind,identity.id,viewId,identity.layerId);
    if(kind==='point'||kind==='bubble'||kind==='cluster'){const layer=view.pointLayers.find(layer=>layer.id===identity.layerId),point=getMapPoint(frame,identity.layerId,identity.id,viewId);if(!layer||!point||kind!==(point.count>1?'cluster':layer.type))return;const context=pointItem(point,layer.type,viewId,controller.captureState().options);return item(identity,point.name,context.aggregate?context.value:context.sourceValue,point.count>1?t('Agrupación de ','Cluster of ')+point.count+t(' originales: ',' source points: '):kind==='bubble'?t('Burbuja: ','Bubble: '):t('Punto: ','Point: '),context.aggregate);}
    if(kind==='route'){const route=getMapRoute(view,identity.layerId,identity.id,'main');if(!route||!intersects(route.bounds,view.width,view.height))return;const availability=originalRouteAvailability(route,controller.captureState().options);return item(identity,route.name,availability==='absent'?undefined:availability==='null'?null:route.value,t('Ruta: ','Route: '));}
    if(kind==='tile'){const tile=getTilePoint(view,identity.layerId,identity.id);if(!tile?.interactive||!intersects(tile.bounds,view.width,view.height))return;return item(identity,tile.name,tile.availability==='absent'?undefined:tile.value,t('Celda: ','Tile: '));}
    if(kind==='marker'){const marker=view.markers.find(marker=>marker.id===identity.id);if(!marker||marker.x<0||marker.x>view.width||marker.y<0||marker.y>view.height)return;return item(identity,marker.name,marker.value,t('Marcador: ','Marker: '));}
    if(kind!=='annotation'||!('layerId' in identity))return;const scene=getMapAnnotations(frame,controller.captureState().options);const annotation=scene.status==='ok'?scene.value.items.find(item=>item.id===identity.id&&item.layerId===identity.layerId&&item.viewId===viewId):undefined;return annotation&&intersects(annotation.bounds,view.width,view.height)?item(identity,annotation.name,undefined,t('Anotación: ','Annotation: ')):undefined;
  }
  function arraySegment(items:readonly Item[]):Segment{return {count:items.length,get:index=>items[index],index:identity=>{const index=items.findIndex(item=>key(item.ref)===key(identity));return index<0?undefined:index;}};}
  function rebuildSegments(){
    const frame=controller.getFrame();
    const currentViews=[{id:'main',frame},...frame.insets.map(view=>({id:view.id,frame:view.frame}))];
    const annotations=order!.includes('annotations')?getMapAnnotations(frame,controller.captureState().options):undefined;
    const annotationItems=new Map<string,Item[]>();
    const annotationsInSourceOrder:Item[]=[];
    if(annotations?.status==='ok'){
      const views=new Map(currentViews.map(view=>[view.id,view.frame]));
      for(const annotation of annotations.value.items){
        const view=views.get(annotation.viewId);
        if(!included(annotation.layerId)||!view||!intersects(annotation.bounds,view.width,view.height))continue;
        const identity=ref({kind:'annotation',id:annotation.id,layerId:annotation.layerId,viewId:annotation.viewId})!;
        const described=item(identity,annotation.name,undefined,t('Anotación: ','Annotation: '));
        const group=annotationItems.get(annotation.viewId)??[];
        group.push(described);
        annotationItems.set(annotation.viewId,group);
        annotationsInSourceOrder.push(described);
      }
    }
    segments=[];
    for(const {id:viewId,frame:view} of currentViews){
      const add=(items:readonly (Item|undefined)[])=>segments.push(arraySegment(items.filter((item):item is Item=>item!==undefined)));
      const byId=(kind:MapAccessibilityItemRef['kind'],id:string,layerId?:string)=>resolve(ref({kind,id,layerId,viewId})!);
      for(const section of order!){
        switch(section){
          case 'regions':add(visibleMapFeatures(view).map(feature=>regionItem('region',feature.id,viewId)));break;
          case 'areas':for(const layer of view.areaLayers)if(included(layer.id))add(layer.features.map(feature=>regionItem('area',feature.id,viewId,layer.id)));break;
          case 'tiles':for(const layer of view.tileLayers)if(included(layer.id))add(layer.points.map(tile=>byId('tile',tile.id,layer.id)));break;
          case 'routes':for(const layer of view.routeLayers)if(included(layer.id))add(layer.routes.map(route=>byId('route',route.id,layer.id)));break;
          case 'markers':add(view.markers.map(marker=>byId('marker',marker.id)));break;
          case 'annotations':
            if(keyboard?.order!==undefined)add(annotationItems.get(viewId)??[]);
            break;
          case 'points':for(const layer of view.pointLayers)if(included(layer.id))segments.push({
            count:layer.drawCount,
            get(index){
              const point=getVisiblePointAt(layer,index);
              return point?byId(point.count>1?'cluster':layer.type,point.id,layer.id):undefined;
            },
            index(identity){
              return ['point','bubble','cluster'].includes(identity.kind)&&'layerId' in identity&&identity.layerId===layer.id&&(identity.viewId??'main')===viewId?getVisiblePointIndex(layer,identity.id):undefined;
            },
          });break;
        }
      }
    }
    if(keyboard?.order===undefined)segments.push(arraySegment(annotationsInSourceOrder));
    itemCount=segments.reduce((count,segment)=>count+segment.count,0);
  }
  function at(index:number):Item|undefined{for(const segment of segments){if(index<segment.count)return segment.get(index);index-=segment.count;}return;}
  function indexOf(identity:MapAccessibilityItemRef):number|undefined{let offset=0;for(const segment of segments){const found=segment.index(identity);if(found!==undefined)return offset+found;offset+=segment.count;}return;}
  function renderExplorer(restore:boolean){
    const start=Math.floor(cursor/pageSize!)*pageSize!,end=Math.min(itemCount,start+pageSize!);list.replaceChildren();for(let index=start;index<end;index++){const item=at(index);if(!item)continue;const li=document.createElement('li'),button=document.createElement('button');li.setAttribute('aria-posinset',String(index+1));li.setAttribute('aria-setsize',String(itemCount));button.type='button';button.setAttribute('data-map-a11y-item','');button.setAttribute('data-map-a11y-id',item.ref.id);if(!item.parts)button.textContent=item.label;
      else item.parts.forEach((text,index)=>{
        const span=document.createElement('span');
        if(index%2===0)span.style.cssText=hiddenStyle;
        else span.className=index===1?'nm-a11y-name':'nm-a11y-value';
        span.textContent=text;button.append(span);
      });button.tabIndex=index===cursor?0:-1;buttonRefs.set(button,item.ref);li.append(button);list.append(li);}
    range.textContent=itemCount?t('Elementos ','Items ')+(start+1)+'–'+end+t(' de ',' of ')+itemCount+'.':t('No hay elementos visibles para explorar.','No visible map items to explore.');previous.disabled=!itemCount||!keyboard?.wrap&&cursor===0;next.disabled=!itemCount||!keyboard?.wrap&&cursor>=itemCount-1;detail.textContent=active?resolve(active)?.label??t('El elemento anterior ya no está disponible.','The previous item is no longer available.'):'';
    if(restore){const button=[...list.querySelectorAll<HTMLButtonElement>('button')].find(button=>active&&key(buttonRefs.get(button)!)===key(active));if(button)button.focus();else explorer.focus();}
  }
  function renderTable(){if(!tableOptions)return;tableScroll.replaceChildren();if(!table){tablePageLabel.textContent=tableError??t('No hay tabla disponible.','No table available.');tablePrevious.disabled=tableNext.disabled=true;return;}const pages=Math.max(1,Math.ceil(table.rowCount/tableSize!));tablePage=Math.min(tablePage,pages-1);const pageLabel=t('Tabla original. Página ','Source data. Page ')+(tablePage+1)+t(' de ',' of ')+pages+'; '+table.rowCount+t(' filas.',' rows.');if(tablePageLabel.textContent!==pageLabel)tablePageLabel.textContent=pageLabel;tablePrevious.disabled=tablePage===0;tableNext.disabled=tablePage>=pages-1;const element=document.createElement('table'),caption=document.createElement('caption');caption.textContent=table.title;caption.style.cssText=hiddenStyle;const head=document.createElement('thead'),header=document.createElement('tr');for(const column of table.columns){const cell=document.createElement('th');cell.scope='col';cell.textContent=english?(englishColumns[column.label]??column.label):column.label;header.append(cell);}head.append(header);const body=document.createElement('tbody');for(let row=tablePage*tableSize!;row<Math.min(table.rowCount,(tablePage+1)*tableSize!);row++){const line=document.createElement('tr');for(const value of table.rows[row]!){const cell=document.createElement('td');cell.setAttribute('data-type',value===null?'null':typeof value);cell.textContent=value===null?'null':String(value);line.append(cell);}body.append(line);}element.append(caption,head,body);tableScroll.append(element);}
  function updateTable(){if(destroyed||!tableOptions)return;const result=buildMapDataTable(controller,tableOptions);if(result.status==='invalid'){table=undefined;tableError=result.diagnostic.message;report(result);}else{table=result.value;tableError=undefined;}if(!destroyed)renderTable();}
  function refresh():MapResult<MapAccessibilityState>{if(destroyed)return invalid('A11Y_DESTROYED','Accessibility owner has been destroyed.');describe(host);const surface=host.querySelector<HTMLElement>('.nm-map-surface');if(surface)describe(surface);const frame=controller.getFrame();if(frame===renderedFrame)return {status:'ok',value:state()};const ownedFocus=!!document.activeElement&&buttonRefs.has(document.activeElement);rebuildSegments();const current=active?resolve(active):undefined;if(current){active=current.ref;cursor=indexOf(active)??Math.min(cursor,Math.max(0,itemCount-1));}else{active=undefined;cursor=Math.min(cursor,Math.max(0,itemCount-1));}const model=controller.captureState().options;heading.textContent=(typeof title==='string'?title:typeof model.title==='string'?model.title:t('Mapa','Map')).slice(0,1024)+t(' · exploración y datos',' · exploration and data');summary.textContent=summaryText(frame,model);renderedFrame=frame;renderExplorer(ownedFocus);return {status:'ok',value:state()};}
  function focusItem(value:MapAccessibilityItemRef):MapResult<MapAccessibilityItemRef>{if(destroyed)return invalid('A11Y_DESTROYED','Accessibility owner has been destroyed.');const identity=ref(value);if(!identity)return invalid('INVALID_A11Y_ITEM','Expected a bounded typed map identity.');const item=resolve(identity),index=item?indexOf(item.ref):undefined;if(!item||index===undefined)return invalid('A11Y_ITEM_UNAVAILABLE','The requested identity is hidden, excluded, outside this view or absent from the current scene.');active=item.ref;cursor=index;renderExplorer(true);return {status:'ok',value:active};}
  function move(direction:number):MapResult<MapAccessibilityItemRef>{if(destroyed)return invalid('A11Y_DESTROYED','Accessibility owner has been destroyed.');if(!itemCount)return invalid('A11Y_ITEM_UNAVAILABLE','No visible map items are available.');const target=active?cursor+direction:cursor,index=keyboard?.wrap?(target+itemCount)%itemCount:Math.max(0,Math.min(itemCount-1,target)),item=at(index);return item?focusItem(item.ref):invalid('A11Y_ITEM_UNAVAILABLE','No visible map item exists at this position.');}
  function activate(identity:MapAccessibilityItemRef){
    const focused=focusItem(identity);
    if(focused.status==='invalid'||destroyed||!mapInteractionRule(controller.captureState().options.interaction,identity).selection)return;
    try{
      if(onActivate){onActivate(focused.value);return;}
      const activeItem=focused.value;
      if(activeItem.kind==='annotation')return;
      const reference='layerId' in activeItem
        ?{kind:activeItem.kind,id:activeItem.id,layerId:activeItem.layerId,viewId:activeItem.viewId}
        :{kind:activeItem.kind,id:activeItem.id,viewId:activeItem.viewId};
      const result=controller.activateItem(reference);
      if(result.status==='invalid')report(result);
    }catch{
      report(invalid('A11Y_ACTIVATION_ERROR','The application accessibility activation callback failed.'));
    }
  }
  function setTablePage(page:number):MapResult<MapAccessibilityState>{
    if(destroyed)return invalid('A11Y_DESTROYED','Accessibility owner has been destroyed.');
    if(!table||!Number.isSafeInteger(page)||page<0||page>=Math.max(1,Math.ceil(table.rowCount/tableSize!)))return invalid('INVALID_A11Y_TABLE_PAGE','Select an available original-data page.');
    const focused=document.activeElement,changed=page!==tablePage;
    tablePage=page;
    renderTable();
    if(focused===tableNext&&tableNext.disabled)(tablePrevious.disabled?tableScroll:tablePrevious).focus();
    if(focused===tablePrevious&&tablePrevious.disabled)(tableNext.disabled?tableScroll:tableNext).focus();
    if(changed){
      clearTimeout(tableAnnouncementTimer);
      // Let the table's accessibility changes settle before announcing the committed page.
      tableAnnouncementTimer=setTimeout(()=>{
        tableAnnouncementTimer=undefined;
        tableStatus.textContent=tablePageLabel.textContent;
      },200);
    }
    return {status:'ok',value:state()};
  }
  function announceChange(type:'data'|'visibility'|'navigation'){if(destroyed||!announce||(type==='navigation'?announce.navigation!==true:announce[type]===false))return;pendingAnnouncements.add(type);if(announcementTimer!==undefined)clearTimeout(announcementTimer);announcementTimer=setTimeout(()=>{announcementTimer=undefined;if(destroyed)return;const types=[...pendingAnnouncements];pendingAnnouncements.clear();const message=t('Actualización ','Update ')+(++announcementSequence)+'. '+(types.includes('data')?t('Datos originales actualizados. ','Source data updated. '):'')+(types.includes('visibility')?t('Visibilidad de capas actualizada. ','Layer visibility changed. '):'')+(types.includes('navigation')?t('Vista del mapa actualizada. ','Map view updated. '):'')+summary.textContent;status.textContent=Array.from(message).slice(0,maxAnnouncement).join('');lastAnnouncement=Date.now();},Math.max(debounce!,lastAnnouncement+minInterval!-Date.now()));}
  function destroy(){if(destroyed)return;const returnFocus=!!document.activeElement&&root.contains(document.activeElement)&&!controller.isDestroyed();destroyed=true;if(announcementTimer!==undefined)clearTimeout(announcementTimer);announcementTimer=undefined;clearTimeout(tableAnnouncementTimer);tableAnnouncementTimer=undefined;pendingAnnouncements.clear();removeEvents();removeDestroy();for(const remove of listeners)remove();for(const node of described){const tokens=(node.getAttribute('aria-describedby')??'').split(/\s+/).filter(token=>token&&token!==summary.id);if(tokens.length)node.setAttribute('aria-describedby',tokens.join(' '));else node.removeAttribute('aria-describedby');}described.clear();root.remove();if(returnFocus)host.querySelector<HTMLElement>('.nm-map-surface')?.focus();owners.delete(host);segments=[];active=undefined;table=undefined;renderedFrame=undefined;itemCount=0;tablePage=0;}
  listen(list,'click',event=>{const button=(event.target as Element)?.closest?.('[data-map-a11y-item]');const identity=button?buttonRefs.get(button):undefined;if(identity)activate(identity);});
  listen(list,'focusin',event=>{const identity=buttonRefs.get(event.target as Element);if(!identity)return;active=identity;cursor=indexOf(identity)??cursor;for(const button of list.querySelectorAll<HTMLButtonElement>('button'))button.tabIndex=button===event.target?0:-1;detail.textContent=resolve(identity)?.label??'';});
  listen(explorer,'keydown',event=>{if(!keyboard)return;const e=event as KeyboardEvent,target=e.target as Element;if(e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;const name=(Object.keys(keys) as Array<keyof typeof keys>).find(name=>keys[name].includes(e.key));if(!name)return;e.preventDefault();e.stopPropagation();if(name==='next')move(1);else if(name==='previous')move(-1);else if(name==='activate'){if(active)activate(active);}else{const item=at(name==='first'?0:itemCount-1);if(item)focusItem(item.ref);}});
  listen(previous,'click',()=>{move(-1);});listen(next,'click',()=>{move(1);});listen(tablePrevious,'click',()=>{setTablePage(tablePage-1);});listen(tableNext,'click',()=>{setTablePage(tablePage+1);});
  owners.add(host);host.append(root);renderTable();refresh();removeEvents=controller.subscribe(event=>{if(destroyed)return;if(event.type==='render')refresh();else if(event.type==='data'||event.type==='visibility'){summary.textContent=summaryText(event.frame,controller.captureState().options);updateTable();announceChange(event.type);}else if(event.type==='camera'&&event.applied)announceChange('navigation');}, {types:['render','data','visibility','camera']});removeDestroy=controller.onDestroy(destroy);
  return {status:'ok',value:Object.freeze({focusItem,next:()=>move(1),previous:()=>move(-1),setTablePage,refresh,getState:state,getElement:()=>root,destroy})};
}
