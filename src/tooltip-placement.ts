import type {Bounds,XY} from '@neural-maps/core';
import type {MapTooltipOptions,MapTooltipPlacement} from './types.js';

type Side=Exclude<MapTooltipPlacement,'auto'>;
type Size=Readonly<{width:number;height:number}>;
type Placement=Readonly<{point:XY;side:Side|undefined}>;

const opposite:Record<Side,Side>={top:'bottom',bottom:'top',left:'right',right:'left'};
const sides:readonly Side[]=['top','bottom','right','left'];
const positive=(size:number)=>Number.isFinite(size)&&size>0;
const limit=(value:number,min:number,max:number)=>Math.max(min,Math.min(max,value));

export function tooltipGeometry(viewport:HTMLElement,drawing:DOMRect,frame:Size,outside=false){
  const box=viewport.getBoundingClientRect();
  const width=viewport.clientWidth||box.width||drawing.width||frame.width;
  const height=viewport.clientHeight||box.height||drawing.height||frame.height;
  const scaleX=positive(box.width)?box.width/(viewport.offsetWidth||width):1;
  const scaleY=positive(box.height)?box.height/(viewport.offsetHeight||height):1;
  const originX=box.left+(viewport.clientLeft||0)*scaleX;
  const originY=box.top+(viewport.clientTop||0)*scaleY;
  const browser=viewport.ownerDocument.defaultView,visual=browser?.visualViewport;
  const screenWidth=visual?.width??browser?.innerWidth??0,screenHeight=visual?.height??browser?.innerHeight??0;
  const screenX=visual?.offsetLeft??0,screenY=visual?.offsetTop??0;
  const portal=outside&&!!viewport.ownerDocument.body&&!viewport.closest('dialog[open], [aria-modal="true"]')&&positive(screenWidth)&&positive(screenHeight);
  const local=(x:number,y:number):XY=>portal?{x,y}:{x:(x-originX)/scaleX,y:(y-originY)/scaleY};
  const projected=(point:XY):XY=>local(
    drawing.left+point.x*(drawing.width||frame.width)/frame.width,
    drawing.top+point.y*(drawing.height||frame.height)/frame.height,
  );

  let left=portal?screenX:0,top=portal?screenY:0,right=portal?screenX+screenWidth:width,bottom=portal?screenY+screenHeight:height;
  if(positive(screenWidth)&&positive(screenHeight)){
    const x=screenX,y=screenY;
    if(portal&&(box.right<x||box.left>x+screenWidth||box.bottom<y||box.top>y+screenHeight))return;
    const start=local(x,y),end=local(x+screenWidth,y+screenHeight);
    left=Math.max(left,start.x);top=Math.max(top,start.y);
    right=Math.min(right,end.x);bottom=Math.min(bottom,end.y);
    if(left>=right||top>=bottom)return undefined;
  }

  const marginX=Math.min(8,(right-left)/4),marginY=Math.min(8,(bottom-top)/4);
  const bounds:Bounds={left:left+marginX,right:right-marginX,top:top+marginY,bottom:bottom-marginY};
  const center=portal?projected({x:frame.width/2,y:frame.height/2}):{x:(left+right)/2,y:(top+bottom)/2};
  return {bounds,projected,local,scaleX:portal?1:scaleX,scaleY:portal?1:scaleY,portal,center};
}

export function clampTooltip(point:XY,size:Size,bounds:Bounds):XY{
  return {x:limit(point.x,bounds.left,bounds.right-size.width),y:limit(point.y,bounds.top,bounds.bottom-size.height)};
}

export function placeTooltip(anchor:XY,size:Size,bounds:Bounds,gap:number,placement:MapTooltipPlacement,fixed?:MapTooltipOptions['fixedPosition']):Placement{
  const {width,height}=size;
  if(fixed){
    const inset=Math.max(0,gap-8);
    return {point:clampTooltip({
      x:fixed.endsWith('right')?bounds.right-width-inset:bounds.left+inset,
      y:fixed.startsWith('bottom')?bounds.bottom-height-inset:bounds.top+inset,
    },size,bounds),side:undefined};
  }

  const clamped=clampTooltip({x:anchor.x-width/2,y:anchor.y-height/2},size,bounds);
  const above=anchor.y-gap-height,below=anchor.y+gap,left=anchor.x-gap-width,right=anchor.x+gap;
  const fitsX=(x:number)=>x>=bounds.left&&x+width<=bounds.right;
  const fitsY=(y:number)=>y>=bounds.top&&y+height<=bounds.bottom;
  if(placement==='auto'){
    const firstColumn=fitsX(right)?right:left;
    const firstRow=fitsY(above)?above:below;
    return {point:clampTooltip({x:firstColumn,y:firstRow},size,bounds),side:firstRow===above?'top':'bottom'};
  }

  const points:Record<Side,XY>={
    top:{x:clamped.x,y:above},bottom:{x:clamped.x,y:below},
    right:{x:right,y:clamped.y},left:{x:left,y:clamped.y},
  };
  const preferred=[placement,opposite[placement],...sides];
  const side=preferred.find(side=>fitsX(points[side].x)&&fitsY(points[side].y))??placement;
  return {point:clampTooltip(points[side],size,bounds),side};
}
