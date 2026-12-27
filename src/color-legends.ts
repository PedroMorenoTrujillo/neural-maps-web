import {formatLegendNumber as number} from './number-format.js';
import {validateHiddenColorClassOption} from './color-class-visibility.js';
import {describeColorScale,estimateLabelWidth,getAreaLayerCategories,layoutLabels} from '@neural-maps/core';
import {getFrameMapAppearance,mapCreditItems} from './appearance.js';
import type {ColorScale,MapFrame,MapResult,LabelCandidate} from '@neural-maps/core';
import type {MapOptions,MapColorLegendOptions,MapColorLegendRule,MapColorLegendContext,MapColorLegendPanel,MapColorLegendScene,ColorLegendText,ColorLegendRect,ColorLegendLine} from './types.js';
const invalid=(message:string,path='options.colorLegend'):MapResult<never>=>({status:'invalid',diagnostic:{code:'INVALID_COLOR_LEGEND',message,path}});
const finite=(n:unknown):n is number=>typeof n==='number'&&Number.isFinite(n);

/** The map and its legend must share legacy-option precedence. */
export function mapColorScale(options:MapOptions):ColorScale{return {...(options.colorDomain?{domain:options.colorDomain}:{}),...(options.colorRange?{colors:options.colorRange}:{}),...(options.missingColor?{missingColor:options.missingColor}:{}),...options.colorScale};}
export function validateColorLegend(options:MapOptions):MapResult<true>{
  const hidden=validateHiddenColorClassOption(options);if(hidden.status==='invalid')return hidden;
  if(options.onColorClassVisibilityChange!==undefined&&typeof options.onColorClassVisibilityChange!=='function')return invalid('Expected a color class visibility observer.');
  const value=options.colorLegend;if(value===undefined||value===false)return {status:'ok',value:true};if(!value||typeof value!=='object'||Array.isArray(value))return invalid('Expected color legend options or false.');
  if(value.position!==undefined&&!['top-left','top-right','bottom-left','bottom-right'].includes(value.position))return invalid('Invalid legend position.');
  for(const [key,min,max] of [['width',80,1000],['length',24,1000],['fontSize',6,32],['maxLegends',1,32]] as const){const n=value[key];if(n!==undefined&&(!finite(n)||n<min||n>max||key==='maxLegends'&&!Number.isInteger(n)))return invalid('Invalid legend dimension or budget.');}
  for(const key of ['background','textColor','borderColor'] as const)if(value[key]!==undefined&&(typeof value[key]!=='string'||!/^#[0-9a-f]{6}$/i.test(value[key]!)))return invalid('Legend colors must use six-digit HEX.');
  if(value.layers!==undefined&&(!value.layers||typeof value.layers!=='object'||Array.isArray(value.layers)))return invalid('Expected per-layer legend rules.');
  if(value.axes!==undefined&&(!value.axes||typeof value.axes!=='object'||Array.isArray(value.axes)))return invalid('Expected per-axis legend rules.');
  for(const rule of [value,...(value.regions===undefined?[]:[value.regions]),...Object.values(value.layers??{}),...Object.values(value.axes??{})]){
    if(rule===false)continue;if(!rule||typeof rule!=='object'||Array.isArray(rule))return invalid('Expected a legend rule or false.');
    for(const key of ['classToggle','indicator','orientation'] as const){const descriptor=Object.getOwnPropertyDescriptor(rule,key);if(descriptor&&!('value'in descriptor))return invalid('Color class interaction options must be data properties.');}
    for(const flag of ['enabled','showMissing','indicator'] as const)if(rule[flag]!==undefined&&typeof rule[flag]!=='boolean')return invalid('Expected a boolean legend flag.');
    if(rule.orientation!==undefined&&!['horizontal','vertical'].includes(rule.orientation))return invalid('Invalid legend orientation.');
    if(rule.classToggle!==undefined&&!['disabled','automatic','controlled'].includes(rule.classToggle))return invalid('Invalid color class interaction mode.');
    for(const key of ['title','missingLabel'] as const)if(rule[key]!==undefined&&(typeof rule[key]!=='string'||rule[key]!.length>1024))return invalid('Legend text must contain at most 1024 characters.');
    if(rule.formatValue!==undefined&&typeof rule.formatValue!=='function')return invalid('Expected a value formatter.');
    if(rule.tickCount!==undefined&&(!Number.isInteger(rule.tickCount)||rule.tickCount<2||rule.tickCount>20)||rule.tickValues!==undefined&&(!Array.isArray(rule.tickValues)||rule.tickValues.length>100||rule.tickValues.some((n:unknown)=>!finite(n)))||rule.page!==undefined&&(!Number.isInteger(rule.page)||rule.page<0)||rule.pageSize!==undefined&&(!Number.isInteger(rule.pageSize)||rule.pageSize<1||rule.pageSize>100))return invalid('Invalid ticks or class pagination.');
  }
  return {status:'ok',value:true};
}
const cache=new WeakMap<MapFrame,{key:string;result:MapResult<MapColorLegendScene>}[]>(),functions=new WeakMap<Function,number>();let functionSequence=0;
function functionKey(value:Function|undefined):number|undefined{if(!value)return;let id=functions.get(value);if(id===undefined){id=++functionSequence;functions.set(value,id);}return id;}
const ruleKey=(rule:MapColorLegendRule|false|undefined)=>rule===false?false:rule?[rule.enabled,rule.title,rule.orientation,rule.tickCount,rule.tickValues,functionKey(rule.formatValue),rule.showMissing,rule.missingLabel,rule.page,rule.pageSize,rule.classToggle,rule.indicator]:undefined;
/** Read only known fields so mutable JS configurations can be planned again safely. */
function configurationKey(options:MapOptions):string|undefined{
  try{const config=options.colorLegend===false?undefined:options.colorLegend,scale=mapColorScale(options);return JSON.stringify([options.showLegend,options.colorLegend===false,functionKey(options.formatValue),config&&[config.orientation,config.position,config.width,config.length,config.fontSize,config.maxLegends,config.background,config.textColor,config.borderColor,ruleKey(config),ruleKey(config.regions),Object.entries(config.layers??{}).map(([id,rule])=>[id,ruleKey(rule)]),Object.entries(config.axes??{}).map(([id,rule])=>[id,ruleKey(rule)])],scale.type,scale.reversed,scale.missingColor,scale.domain,scale.colors,scale.stops?.map(stop=>[stop.offset,stop.color]),scale.classes?.map(entry=>[entry.from,entry.to,entry.name,entry.color]),options.hiddenColorClasses]);}catch{return;}
}
// Prepared numeric layer scales are immutable and shared across cameras/insets. Retain only a bounded descriptor cache per scale.
const descriptions=new WeakMap<ColorScale,Map<string,ReturnType<typeof describeColorScale>>>();
function describeSource(scale:ColorScale,domain:readonly [number,number]|undefined,rule:MapColorLegendRule){
  const key=JSON.stringify([domain,rule.tickCount,rule.tickValues]),entries=descriptions.get(scale)??new Map<string,ReturnType<typeof describeColorScale>>(),prior=entries.get(key);if(prior)return prior;
  const result=describeColorScale(scale,domain??[],{tickCount:rule.tickCount,tickValues:rule.tickValues});entries.set(key,result);if(entries.size>4)entries.delete(entries.keys().next().value!);descriptions.set(scale,entries);return result;
}
const empty=(fontSize=11,textColor='#334155',borderColor='#dbe2ed',fontFamily='Inter,system-ui,sans-serif'):MapColorLegendScene=>Object.freeze({panels:Object.freeze([]),width:0,height:0,hiddenCount:0,fontSize,fontFamily,textColor,borderColor});
function legendHiddenClasses(options:MapOptions,context:MapColorLegendContext):readonly number[]{
  const hidden=options.hiddenColorClasses;
  if(!context.axis)return Object.freeze([...(context.kind==='map'?hidden?.regions:hidden?.layers?.[context.layerId!])??[]]);
  const {axis}=context,groups=axis.layers.map(id=>Object.hasOwn(hidden?.layers??{},id)?hidden?.layers?.[id]??[]:[]);
  if(axis.regions)groups.push(hidden?.regions??[]);
  return Object.freeze((groups[0]??[]).filter(index=>groups.every(group=>group.includes(index))));
}
/** One bounded legend model per visible scalar layer, with no geographic-vertex traversal. */
export function getColorLegends(frame:MapFrame,options:MapOptions={}):MapResult<MapColorLegendScene>{
  const checked=validateColorLegend(options);if(checked.status==='invalid')return checked;
  const appearance=getFrameMapAppearance(frame,options),fontFamily=appearance.fontFamily;
  const config=options.colorLegend===false?undefined:options.colorLegend,enabled=options.colorLegend!==false&&(config?.enabled??options.showLegend??config!==undefined),fontSize=config?.fontSize??11,textColor=config?.textColor??appearance.textColor,borderColor=config?.borderColor??appearance.borderColor;
  if(!enabled)return {status:'ok',value:empty(fontSize,textColor,borderColor,fontFamily)};
  const appearanceKey=JSON.stringify([appearance.surface,appearance.textColor,appearance.borderColor,fontFamily]),configKey=configurationKey(options),key=configKey===undefined?undefined:configKey+appearanceKey,entries=cache.get(frame)??[],prior=key===undefined?undefined:entries.find(entry=>entry.key===key);if(prior)return prior.result;
  const root:MapColorLegendOptions=config??{},width=Math.max(40,Math.min(root.width??220,frame.width-28)),padding=10,rowHeight=fontSize*1.4,panels:MapColorLegendPanel[]=[];let total=0,y=0;
  const sources:Array<{context:MapColorLegendContext;scale:ColorScale;domain:readonly [number,number]|undefined;present:boolean}>=[];
  sources.push({context:Object.freeze({kind:'map',layerId:undefined,name:'Valores'}),scale:mapColorScale(options),domain:frame.colorDomain,present:frame.baseFeatures.some(feature=>feature.availability!=='absent')});
  for(const layer of frame.areaLayers){const source=options.areaLayers?.find(source=>source.id===layer.id);if(source)sources.push({context:Object.freeze({kind:'area',layerId:layer.id,name:layer.name}),scale:source.colorScale,domain:layer.colorDomain,present:source.values.length>0||getAreaLayerCategories(source)!==undefined});}
  for(const layer of frame.tileLayers){const source=options.tileLayers?.find(source=>source.id===layer.id);if(source)sources.push({context:Object.freeze({kind:'tile',layerId:layer.id,name:layer.name}),scale:source.colorScale,domain:layer.colorDomain,present:source.data.length>0});}
  for(const layer of frame.pointLayers)if(layer.colorScale)sources.push({context:Object.freeze({kind:layer.type,layerId:layer.id,name:layer.name}),scale:layer.colorScale,domain:layer.colorDomain,present:layer.colorSourceCount>0});
  for(const layer of frame.routeLayers)if(layer.colorScale)sources.push({context:Object.freeze({kind:'route',layerId:layer.id,name:layer.name}),scale:layer.colorScale,domain:layer.colorDomain,present:layer.colorSourceCount>0});
  const axes=frame.colorAxes??[],axisLayers=new Set(axes.flatMap(axis=>axis.layers)),axisRegions=axes.some(axis=>axis.regions);
  for(const axis of axes){
    const present=sources.some(source=>source.present&&(source.context.kind==='map'?axis.regions:axis.layers.includes(source.context.layerId!)));
    sources.push({context:Object.freeze({kind:'axis',layerId:undefined,name:axis.title,axis}),scale:axis.scale,domain:axis.domain,present});
  }
  for(const source of sources){
    if(!source.context.axis&&(source.context.kind==='map'?axisRegions:axisLayers.has(source.context.layerId!)))continue;
    if(!source.present)continue;const axis=source.context.axis,override=axis?(Object.hasOwn(root.axes??{},axis.id)?root.axes?.[axis.id]:undefined):source.context.kind==='map'?root.regions:root.layers?.[source.context.layerId!];if(override===false)continue;const rule:MapColorLegendRule={...root,...override};if(rule.enabled===false)continue;total++;if(panels.length>=(root.maxLegends??8))continue;
    const orientation=rule.orientation??'horizontal';
    const described=describeSource(source.scale,source.domain,rule);if(described.status==='invalid')return described;const description=described.value;
    const texts:ColorLegendText[]=[],rects:ColorLegendRect[]=[],lines:ColorLegendLine[]=[],classRows:MapColorLegendPanel['classRows'][number][]=[],title=rule.title??source.context.name,classToggle=rule.classToggle??'disabled',hiddenClasses=legendHiddenClasses(options,source.context);
    function text(value:string,x:number,baseline:number,anchor:ColorLegendText['anchor']='start',bold=false){texts.push(Object.freeze({x,y:baseline,text:value,anchor,bold}));}
    function wrap(value:string,x:number,top:number,maxWidth:number,maxLines=8):number{
      const lines:string[]=[];
      const fits=(s:string)=>estimateLabelWidth(s,fontSize)<=maxWidth+1e-6;
      // Use the same breaks for the interactive legend and exported SVG.
      outer:for(const paragraph of value.replace(/\r\n?/g,'\n').split('\n')){
        let line='';
        for(const word of paragraph.split(/[ \t]+/)){
          if(!word)continue;
          if(line&&fits(line+' '+word)){line+=' '+word;continue;}
          if(line)lines.push(line);
          if(lines.length>maxLines)break outer;
          if(fits(word)){line=word;continue;}
          // Only a token wider than the whole column needs a character break.
          line='';
          let used=0;
          for(const char of word){
            const advance=estimateLabelWidth(char,fontSize);
            if(line&&used+advance>maxWidth+1e-6){
              lines.push(line);
              if(lines.length>maxLines)break outer;
              line='';used=0;
            }
            line+=char;used+=advance;
          }
        }
        lines.push(line);
        if(lines.length>maxLines)break;
      }
      const count=Math.min(lines.length,maxLines);
      for(let i=0;i<count;i++){
        let content=lines[i]!;
        if(i===count-1&&lines.length>count){
          const chars=Array.from(content);
          while(chars.length&&!fits(chars.join('')+'…'))chars.pop();
          content=chars.join('')+'…';
        }
        text(content,x,top+fontSize+i*rowHeight);
      }
      return top+count*rowHeight;
    }
    let cursor=wrap(title,padding,padding,width-2*padding,3)+5;for(let i=0;i<texts.length;i++)texts[i]=Object.freeze({...texts[i]!,bold:true});
    const format=(value:number)=>{const label=rule.formatValue?rule.formatValue(value,source.context):options.formatValue?.(value)??number(value);if(typeof label!=='string'||label.length>1024)throw Error('Legend formatter must return text of at most 1024 characters.');return label;};
    let gradient:MapColorLegendPanel['gradient'],page=0,pageCount=1;
    try{
      if(description.kind==='classes'){
        if(rule.pageSize===undefined&&description.classes.length>100)return invalid('More than 100 legend classes require an explicit presentation budget.');
        const pageSize=rule.pageSize??Math.max(1,description.classes.length);pageCount=Math.max(1,Math.ceil(description.classes.length/pageSize));page=Math.min(rule.page??0,pageCount-1);
        let rowX=padding,rowTop=cursor,rowHeightUsed=0;
        for(const entry of description.classes.slice(page*pageSize,(page+1)*pageSize)){
          const label=entry.name??(entry.from===undefined&&entry.to===undefined?'Todos los valores':entry.from===undefined?'≤ '+format(entry.to!):entry.to===undefined?'≥ '+format(entry.from):entry.from===entry.to?format(entry.from):format(entry.from)+' – '+format(entry.to));
          const cellWidth=orientation==='horizontal'?Math.min(width-2*padding,Math.max(48,17+estimateLabelWidth(label,fontSize))):width-2*padding;
          if(orientation==='horizontal'&&rowX>padding&&rowX+cellWidth>width-padding){rowTop+=rowHeightUsed+4;rowX=padding;rowHeightUsed=0;}
          const left=orientation==='horizontal'?rowX:padding,top=orientation==='horizontal'?rowTop:cursor,start=texts.length,visible=!hiddenClasses.includes(entry.index),end=wrap(label,left+17,top,cellWidth-17),height=Math.max(classToggle==='disabled'?0:24,end-top),shift=(height-(end-top))/2;
          for(let index=start;index<texts.length;index++)texts[index]=Object.freeze({...texts[index]!,y:texts[index]!.y+shift,classIndex:entry.index,...(!visible?{opacity:.4,textDecoration:'line-through' as const}:{})});
          rects.push(Object.freeze({x:left,y:top+(height-10)/2,width:10,height:10,fill:entry.color,stroke:undefined,classIndex:entry.index,...(!visible?{opacity:.4}:{})}));
          classRows.push(Object.freeze({index:entry.index,label,visible,x:left,y:top,width:cellWidth,height}));
          if(orientation==='horizontal'){rowX+=cellWidth+10;rowHeightUsed=Math.max(rowHeightUsed,height);cursor=rowTop+rowHeightUsed+4;}else cursor=top+height+4;
        }
        if(pageCount>1){text(`${page*pageSize+1}–${Math.min(description.classes.length,(page+1)*pageSize)} / ${description.classes.length}`,padding,cursor+fontSize);cursor+=rowHeight+3;}
      }else if(description.domain){
        const length=Math.min(root.length??(orientation==='horizontal'?width-2*padding:120),orientation==='horizontal'?width-2*padding:Math.max(24,frame.height-150));
        gradient=Object.freeze({x:padding,y:cursor,width:orientation==='horizontal'?length:12,height:orientation==='horizontal'?12:length,orientation});
        const tickTexts:ColorLegendText[]=[],candidates:LabelCandidate[]=[];
        for(const [index,tick] of description.ticks.entries()){
          const label=format(tick.value),labelWidth=estimateLabelWidth(label,fontSize);let entry:ColorLegendText;
          if(orientation==='horizontal'){const x=padding+tick.offset*length;lines.push(Object.freeze({x1:x,y1:cursor+12,x2:x,y2:cursor+16}));entry={x,y:cursor+17+fontSize,text:label,anchor:tick.offset===0?'start':tick.offset===1?'end':'middle',bold:false};}
          else{const baseline=cursor+(1-tick.offset)*length;lines.push(Object.freeze({x1:padding+12,y1:baseline,x2:padding+16,y2:baseline}));entry={x:padding+20,y:baseline+fontSize*.35,text:label,anchor:'start',bold:false};}
          tickTexts.push(entry);candidates.push({id:String(index),text:label,fontSize,lineHeight:fontSize*1.2,anchor:{x:entry.x+(entry.anchor==='start'?labelWidth/2:entry.anchor==='end'?-labelWidth/2:0),y:entry.y-fontSize*.3},priority:tick.offset===0||tick.offset===1?100:1});
        }
        const laidOut=layoutLabels(candidates,{width,height:Math.min(10000,Math.ceil(cursor+(orientation==='horizontal'?fontSize+30:length+fontSize+5))),padding:4,maxLabels:100});if(laidOut.status==='invalid')return laidOut;
        for(const label of [...laidOut.value.labels].sort((a,b)=>a.index-b.index))texts.push(Object.freeze(tickTexts[label.index]!));
        cursor+=orientation==='horizontal'?fontSize+24:length+5;
      }
      if(rule.showMissing!==false){rects.push(Object.freeze({x:padding,y:cursor+2,width:10,height:10,fill:description.missingColor,stroke:undefined}));cursor=wrap(rule.missingLabel??'Sin datos',padding+17,cursor,width-2*padding-17)+2;}
    }catch(error){return invalid(error instanceof Error?error.message:'Legend formatter failed.');}
    const height=Math.ceil(cursor+padding);rects.unshift(Object.freeze({x:0,y:0,width,height,fill:root.background??appearance.surface,stroke:borderColor}));
    panels.push(Object.freeze({id:JSON.stringify([source.context.kind,source.context.axis?.id??source.context.layerId??null]),context:source.context,title,width,height,y,description,texts:Object.freeze(texts),rects:Object.freeze(rects),lines:Object.freeze(lines),gradient,page,pageCount,classCount:description.classes.length,classRows:Object.freeze(classRows),classToggle,indicator:rule.indicator===true,hiddenClasses}));y+=height+8;
  }
  const result:MapResult<MapColorLegendScene>={status:'ok',value:Object.freeze({panels:Object.freeze(panels),width:panels.length?width:0,height:panels.length?y-8:0,hiddenCount:total-panels.length,fontSize,fontFamily,textColor,borderColor})};if(key!==undefined){entries.push({key,result});if(entries.length>4)entries.shift();cache.set(frame,entries);}return result;
}
export function colorLegendPageOptions(options:MapOptions,panel:MapColorLegendPanel,page:number):MapColorLegendOptions{
  const base=options.colorLegend===false?{}:options.colorLegend??{};
  if(panel.context.axis){const id=panel.context.axis.id;return {...base,axes:{...base.axes,[id]:{...(base.axes?.[id]||{}),page}}};}
  if(panel.context.kind==='map')return {...base,regions:{...(base.regions||{}),page}};
  const id=panel.context.layerId!;return {...base,layers:{...base.layers,[id]:{...(base.layers?.[id]||{}),page}}};
}
export function colorLegendViewport(frame:MapFrame,options:MapOptions,scene:MapColorLegendScene):Readonly<{x:number;y:number;width:number;height:number}>{
  const config=options.colorLegend===false?undefined:options.colorLegend,position=config?.position??'top-right',bottom=(options.showControls===false?0:56)+(mapCreditItems(frame).length?getFrameMapAppearance(frame).credits.fontSize+10:0),height=Math.min(scene.height+(scene.hiddenCount?24:0),Math.max(20,frame.height-28-bottom));
  return Object.freeze({x:position.endsWith('right')?Math.max(0,frame.width-scene.width-14):14,y:position.startsWith('bottom')?Math.max(0,frame.height-height-14-bottom):14,width:scene.width,height});
}
