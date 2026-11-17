import {describeBubbleScale,estimateLabelWidth,isPreparedPointImage,pointSymbolPath} from '@neural-maps/core';
import type {BubbleScaleDescription,BubbleScaleDescriptionOptions,MapFrame,MapResult} from '@neural-maps/core';
import type {MapOptions} from './types.js';
import type {PointImageResources} from './point-image-types.js';
import {getFrameMapAppearance,mapCreditItems} from './appearance.js';
export interface MapBubbleLegendContext {readonly layerId:string;readonly name:string;readonly viewId:string;readonly viewName:string;}
export interface MapBubbleLegendRule extends BubbleScaleDescriptionOptions {
  readonly enabled?:boolean;readonly title?:string;
  readonly formatValue?:(value:number,context:MapBubbleLegendContext)=>string;
}
export interface MapBubbleLegendOptions extends MapBubbleLegendRule {
  readonly orientation?:'horizontal'|'vertical';readonly position?:'top-left'|'top-right'|'bottom-left'|'bottom-right';
  readonly width?:number;readonly fontSize?:number;readonly maxLegends?:number;
  readonly background?:string;readonly textColor?:string;readonly borderColor?:string;
  readonly layers?:Readonly<Record<string,MapBubbleLegendRule|false>>;
}
export interface BubbleLegendText {readonly x:number;readonly y:number;readonly text:string;readonly anchor:'start'|'middle';readonly bold:boolean;}
export interface BubbleLegendGlyph {readonly x:number;readonly y:number;readonly radius:number;readonly path:string;readonly value:number;readonly label:string;readonly color:string;readonly stroke:string;readonly strokeWidth:number;readonly opacity:number;}
export interface MapBubbleLegendPanel {
  readonly id:string;readonly context:MapBubbleLegendContext;readonly title:string;
  readonly x:number;readonly y:number;readonly width:number;readonly height:number;
  readonly description:BubbleScaleDescription;readonly clustered:boolean;readonly displayScale:number;readonly viewSourceCount:number;
  readonly glyphs:readonly BubbleLegendGlyph[];readonly texts:readonly BubbleLegendText[];
}
export interface MapBubbleLegendScene {
  readonly panels:readonly MapBubbleLegendPanel[];readonly width:number;readonly height:number;readonly hiddenCount:number;
  readonly fontSize:number;readonly fontFamily:string;readonly background:string;readonly textColor:string;readonly borderColor:string;
}
interface BubbleLegendImageContext {readonly resources:PointImageResources|undefined;readonly namespace:string;}
const imageContexts=new WeakMap<MapBubbleLegendScene|MapBubbleLegendPanel,BubbleLegendImageContext>();let nextImageNamespace=0;
/** Internal rendering context; resource hosts remain opaque and absent from JSON scene metadata. */
export function getBubbleLegendImageContext(owner:MapBubbleLegendScene|MapBubbleLegendPanel):BubbleLegendImageContext|undefined{return imageContexts.get(owner);}
function bindImages(scene:MapBubbleLegendScene,resources:PointImageResources|undefined):MapBubbleLegendScene {
  const context=Object.freeze({resources,namespace:'neural-bubble-image-'+(++nextImageNamespace)});imageContexts.set(scene,context);for(const panel of scene.panels)imageContexts.set(panel,context);return scene;
}
export type BubbleLegendMapOptions=MapOptions&Readonly<{bubbleLegend?:MapBubbleLegendOptions|false}>;
const invalid=(message:string,path='options.bubbleLegend'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_BUBBLE_LEGEND',message,path}});
const finite=(value:unknown):value is number=>typeof value==='number'&&Number.isFinite(value);
const plain=(value:unknown):boolean=>!!value&&typeof value==='object'&&!Array.isArray(value)&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
const numberFormat=new Intl.NumberFormat('es',{maximumSignificantDigits:6}),scientific=new Intl.NumberFormat('es',{maximumSignificantDigits:6,notation:'scientific'});
const number=(value:number)=>(Math.abs(value)>=1e6||value!==0&&Math.abs(value)<1e-4?scientific:numberFormat).format(value);
export function validateBubbleLegend(options:BubbleLegendMapOptions):MapResult<true>{
  const config=options.bubbleLegend;if(config===undefined||config===false)return {status:'ok',value:true};if(!plain(config))return invalid('Expected bubble legend options or false.');
  if(config.orientation!==undefined&&!['horizontal','vertical'].includes(config.orientation)||config.position!==undefined&&!['top-left','top-right','bottom-left','bottom-right'].includes(config.position))return invalid('Invalid legend orientation or position.');
  for(const [key,min,max] of [['width',80,1400],['fontSize',6,32],['maxLegends',1,32]] as const){const value=config[key];if(value!==undefined&&(!finite(value)||value<min||value>max||key==='maxLegends'&&!Number.isInteger(value)))return invalid('Invalid legend dimension or budget.');}
  for(const key of ['background','textColor','borderColor'] as const)if(config[key]!==undefined&&(typeof config[key]!=='string'||!/^#[0-9a-f]{6}$/i.test(config[key]!)))return invalid('Legend colors must use six-digit HEX.');
  if(config.layers!==undefined&&!plain(config.layers))return invalid('Expected per-layer rules.');
  for(const rule of [config,...Object.values(config.layers??{})]){
    if(rule===false)continue;if(!plain(rule))return invalid('Expected a bubble legend rule or false.');
    if(rule.enabled!==undefined&&typeof rule.enabled!=='boolean'||rule.title!==undefined&&(typeof rule.title!=='string'||rule.title.length>1024)||rule.formatValue!==undefined&&typeof rule.formatValue!=='function')return invalid('Invalid bubble legend flag, title or formatter.');
    if(rule.tickCount!==undefined&&(!Number.isInteger(rule.tickCount)||rule.tickCount<1||rule.tickCount>10)||rule.tickValues!==undefined&&(!Array.isArray(rule.tickValues)||rule.tickValues.length>20||rule.tickValues.some(value=>!finite(value))))return invalid('Invalid bubble reference values.');
  }
  return {status:'ok',value:true};
}
const empty=(fontSize:number,background:string,textColor:string,borderColor:string,fontFamily:string):MapBubbleLegendScene=>Object.freeze({panels:Object.freeze([]),width:0,height:0,hiddenCount:0,fontSize,fontFamily,background,textColor,borderColor});
/** Reference glyphs preserve actual display radii, including insets and clustered sources. */
export function getBubbleLegends(frame:MapFrame,options:BubbleLegendMapOptions={}):MapResult<MapBubbleLegendScene>{
  const pointImages=options.pointImages,checked=validateBubbleLegend(options);if(checked.status==='invalid')return checked;
  const appearance=getFrameMapAppearance(frame,options),fontFamily=appearance.fontFamily,config=options.bubbleLegend===false?undefined:options.bubbleLegend,root=config??{},fontSize=root.fontSize??11,background=root.background??appearance.surface,textColor=root.textColor??appearance.textColor,borderColor=root.borderColor??appearance.borderColor,enabled=options.bubbleLegend!==false&&(root.enabled??options.showLegend??config!==undefined);
  if(!enabled)return {status:'ok',value:bindImages(empty(fontSize,background,textColor,borderColor,fontFamily),pointImages)};
  const orientation=root.orientation??'vertical',lineHeight=fontSize*1.4,gap=12,panels:MapBubbleLegendPanel[]=[];let y=0,total=0,maxWidth=0;
  const views=[{id:'main',name:'Mapa principal',frame,scale:1},...frame.insets.map(inset=>({id:inset.id,name:inset.name,frame:inset.frame,scale:(inset.bounds.right-inset.bounds.left)/inset.frame.width}))];
  const sources=(options.pointLayers??[]).flatMap(layer=>layer.type!=='bubble'||!frame.layers.some(planned=>planned.id===layer.id&&planned.visible)?[]:views.flatMap(view=>{const planned=view.frame.pointLayers.find(planned=>planned.id===layer.id);return !planned||planned.totalCount===0&&(view.id!=='main'||layer.points.length>0)?[]:[{layer,view,planned}];}));
  for(const {layer,view,planned} of sources){
    const override=root.layers?.[layer.id];if(override===false)continue;const rule={...root,...override};if(rule.enabled===false)continue;total++;if(panels.length>=(root.maxLegends??8))continue;
    const described=describeBubbleScale(layer,{tickCount:rule.tickCount,tickValues:rule.tickValues,width:view.frame.width,height:view.frame.height});if(described.status==='invalid')return described;
    const description=described.value,context=Object.freeze({layerId:layer.id,name:layer.name,viewId:view.id,viewName:view.name}),title=rule.title??(view.id==='main'?layer.name:layer.name+' · '+view.name),maxRadius=Math.max(0,...description.ticks.map(tick=>tick.radius*view.scale)),padding=Math.max(10,description.strokeWidth*view.scale/2+1),width=Math.ceil(Math.max(root.width??240,2*maxRadius+2*padding+gap+fontSize*8)),texts:BubbleLegendText[]=[],glyphs:BubbleLegendGlyph[]=[];
    const clustered=planned.clustered;
    function text(value:string,x:number,baseline:number,anchor:BubbleLegendText['anchor']='start',bold=false){texts.push(Object.freeze({x,y:baseline,text:value,anchor,bold}));}
    function wrap(value:string,x:number,top:number,available:number,maxLines:number,bold=false):number{
      let line='',lineWidth=0,lines=0;for(const char of value.replace(/\r\n?/g,'\n')){const charWidth=estimateLabelWidth(char,fontSize);if(char==='\n'||line&&lineWidth+charWidth>available){text(line,x,top+fontSize+lines*lineHeight,'start',bold);lines++;line='';lineWidth=0;if(lines===maxLines){const prior=texts.pop()!;texts.push(Object.freeze({...prior,text:prior.text+'…'}));return top+lines*lineHeight;}}if(char!=='\n'){line+=char;lineWidth+=charWidth;}}
      if(line||!lines){text(line,x,top+fontSize+lines*lineHeight,'start',bold);lines++;}return top+lines*lineHeight;
    }
    let cursor=wrap(title,padding,padding,width-2*padding,3,true)+6;
    try{
      const labels=description.ticks.map(tick=>{const label=rule.formatValue?rule.formatValue(tick.value,context):options.formatValue?.(tick.value)??number(tick.value);if(typeof label!=='string'||label.length>1024)throw Error('Bubble legend formatter must return text of at most 1024 characters.');return label;});
      if(orientation==='vertical'){
        for(let index=0;index<description.ticks.length;index++){
          const tick=description.ticks[index]!,radius=tick.radius*view.scale,labelX=padding+2*maxRadius+gap,labelTop=cursor+Math.max(0,radius-fontSize/2),bottom=wrap(labels[index]!,labelX,labelTop,width-labelX-padding,4);
          glyphs.push(Object.freeze({x:padding+maxRadius,y:cursor+radius,radius,path:isPreparedPointImage(description.symbol)?'':pointSymbolPath(description.symbol,radius,description.rotation),value:tick.value,label:labels[index]!,color:tick.color,stroke:description.stroke,strokeWidth:description.strokeWidth*view.scale,opacity:description.opacity}));cursor=Math.max(cursor+2*radius,bottom)+gap;
        }
      }else{
        let rowX=padding,rowTop=cursor,rowHeight=0;
        for(let index=0;index<description.ticks.length;index++){
          const tick=description.ticks[index]!,radius=tick.radius*view.scale,available=width-2*padding,labelWidth=Math.min(available,Math.max(24,estimateLabelWidth(labels[index]!,fontSize))),cellWidth=Math.min(available,Math.max(2*radius,labelWidth));
          if(rowX>padding&&rowX+cellWidth>width-padding){rowTop+=rowHeight+gap;rowX=padding;rowHeight=0;}
          const center=rowX+cellWidth/2,bottom=wrap(labels[index]!,rowX,rowTop+2*maxRadius+5,cellWidth,4);
          glyphs.push(Object.freeze({x:center,y:rowTop+2*maxRadius-radius,radius,path:isPreparedPointImage(description.symbol)?'':pointSymbolPath(description.symbol,radius,description.rotation),value:tick.value,label:labels[index]!,color:tick.color,stroke:description.stroke,strokeWidth:description.strokeWidth*view.scale,opacity:description.opacity}));rowHeight=Math.max(rowHeight,bottom-rowTop);rowX+=cellWidth+gap;
        }
        if(description.ticks.length)cursor=rowTop+rowHeight+gap;
      }
      if(isPreparedPointImage(description.symbol))cursor=wrap('La imagen conserva sus colores originales; la referencia representa tamaño.',padding,cursor,width-2*padding,3)+4;
      if(!description.ticks.length)cursor=wrap('Sin valores de referencia',padding,cursor,width-2*padding,2)+4;
      if(description.negativePolicy==='absolute'&&description.negativeCount){const note=description.sizeThreshold===0&&description.sizeByAbsoluteValue?'Los valores negativos usan su magnitud.':description.sizeByAbsoluteValue?'Tamaño: distancia al umbral '+number(description.sizeThreshold)+'.':'Tamaño: distancia con signo al umbral '+number(description.sizeThreshold)+'.';cursor=wrap(note,padding,cursor,width-2*padding,3)+4;}
      if(description.missingCount)cursor=wrap('Sin medición en origen: '+description.missingCount,padding,cursor,width-2*padding,2)+4;
      if(description.hiddenNegativeCount)cursor=wrap((description.sizeThreshold===0?'Negativos ocultos en origen: ':'Valores ocultos bajo el umbral: ')+description.hiddenNegativeCount,padding,cursor,width-2*padding,2)+4;
      if(description.styledPointCount)cursor=wrap('Referencia de tamaño; los estilos individuales se conservan.',padding,cursor,width-2*padding,3)+4;
      if(clustered)cursor=wrap('Tamaño de puntos originales; los grupos usan otra escala.',padding,cursor,width-2*padding,3)+4;
    }catch(error){return invalid(error instanceof Error?error.message:'Bubble legend formatter failed.');}
    const height=Math.ceil(cursor+padding);panels.push(Object.freeze({id:JSON.stringify([layer.id,view.id]),context,title,x:0,y,width,height,description,clustered,displayScale:view.scale,viewSourceCount:planned.totalCount,glyphs:Object.freeze(glyphs),texts:Object.freeze(texts)}));y+=height+8;maxWidth=Math.max(maxWidth,width);
  }
  return {status:'ok',value:bindImages(Object.freeze({panels:Object.freeze(panels),width:maxWidth,height:panels.length?y-8:0,hiddenCount:total-panels.length,fontSize,fontFamily,background,textColor,borderColor}),pointImages)};
}
export function bubbleLegendViewport(frame:MapFrame,options:BubbleLegendMapOptions,scene:MapBubbleLegendScene):Readonly<{x:number;y:number;width:number;height:number}>{
  const config=options.bubbleLegend===false?undefined:options.bubbleLegend,position=config?.position??'bottom-right',bottom=(options.showControls===false?0:56)+(mapCreditItems(frame).length?getFrameMapAppearance(frame).credits.fontSize+10:0),height=Math.min(scene.height+(scene.hiddenCount?24:0),Math.max(20,frame.height-28-bottom));
  return Object.freeze({x:position.endsWith('right')?Math.max(0,frame.width-scene.width-14):14,y:position.startsWith('bottom')?Math.max(0,frame.height-height-14-bottom):14,width:Math.min(scene.width,Math.max(1,frame.width-28)),height});
}
