import type {PlannedRoute,XY} from '@neural-maps/core';

export interface RouteLabelGuide {
  readonly points:readonly XY[];
  readonly anchor:XY;
  readonly angle:number;
  readonly availableWidth:number;
  readonly startOffset:number;
}

const MAX_SEGMENTS=4096;
const EPSILON=1e-7;
const same=(a:XY,b:XY)=>Math.abs(a.x-b.x)<=EPSILON&&Math.abs(a.y-b.y)<=EPSILON;
const interpolate=(a:XY,b:XY,t:number):XY=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});

function clipSegment(a:XY,b:XY,width:number,height:number):readonly [XY,XY]|undefined {
  let start=0,end=1;
  for(const [origin,delta,max] of [[a.x,b.x-a.x,width],[a.y,b.y-a.y,height]] as const){
    if(!delta){
      if(origin<0||origin>max)return;
      continue;
    }
    const first=-origin/delta,last=(max-origin)/delta;
    start=Math.max(start,Math.min(first,last));end=Math.min(end,Math.max(first,last));
    if(start>=end)return;
  }
  return [interpolate(a,b,start),interpolate(a,b,end)];
}

function sampleCurves(route:PlannedRoute):readonly (readonly XY[])[] {
  const lines:XY[][]=[];
  for(const curve of route.curves){
    let line=lines.at(-1);
    if(!line||!same(line.at(-1)!,curve.start)){line=[curve.start];lines.push(line);}
    for(let index=1;index<=24;index++){
      const fraction=index/24;
      line.push(interpolate(interpolate(curve.start,curve.control,fraction),interpolate(curve.control,curve.end,fraction),fraction));
    }
  }
  return lines;
}

function locate(points:readonly XY[],offset:number):Readonly<{point:XY;angle:number}> {
  let previous=points[0]!;
  for(let i=1;i<points.length;i++){
    const next=points[i]!,length=Math.hypot(next.x-previous.x,next.y-previous.y);
    if(offset<=length||i===points.length-1){
      return {point:interpolate(previous,next,Math.min(1,offset/length)),angle:Math.atan2(next.y-previous.y,next.x-previous.x)*180/Math.PI};
    }
    offset-=length;previous=next;
  }
  return {point:previous,angle:0};
}

/** Keep one continuous visible fragment as the placement guide for an original route. */
export function routeLabelGuide(route:PlannedRoute,width:number,height:number,startOffset:number,keepUpright:boolean):RouteLabelGuide|undefined {
  const segments=route.curves.length?route.curves.length*24:route.lines.reduce((total,line)=>total+Math.max(0,line.length-1),0);
  if(!segments||segments>MAX_SEGMENTS)return;
  const lines=route.curves.length?sampleCurves(route):route.lines;
  let best:XY[]|undefined,length=0;
  for(const line of lines){
    let visible:XY[]=[],visibleLength=0;
    function save(){
      if(visibleLength>length){best=visible;length=visibleLength;}
      visible=[];visibleLength=0;
    }
    for(let i=1;i<line.length;i++){
      const segment=clipSegment(line[i-1]!,line[i]!,width,height);
      if(!segment){save();continue;}
      const [a,b]=segment,distance=Math.hypot(b.x-a.x,b.y-a.y);
      if(distance<=EPSILON)continue;
      if(visible.length&&!same(visible.at(-1)!,a))save();
      if(!visible.length)visible.push(a);
      visible.push(b);visibleLength+=distance;
    }
    save();
  }
  if(!best)return;
  if(keepUpright&&Math.abs(locate(best,length/2).angle)>90)best.reverse();
  const distance=length*startOffset/100,location=locate(best,distance);
  // Reversing a strongly curved guide may change the tangent at a non-centre offset.
  if(keepUpright&&Math.abs(location.angle)>90)return;
  return {points:best,anchor:location.point,angle:location.angle,availableWidth:2*Math.min(distance,length-distance),startOffset};
}

export function routeLabelPath(points:readonly XY[]):string{
  return points.map((point,index)=>(index?'L':'M')+Number(point.x.toFixed(3))+','+Number(point.y.toFixed(3))).join('');
}
