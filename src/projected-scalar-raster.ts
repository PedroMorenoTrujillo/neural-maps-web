import type {Bounds,MapFrame,MapInsetFrame,MapResult,Position} from '@neural-maps/core';
import {escapeXml} from './xml.js';

export interface ScalarFieldRasterOptions {
  readonly viewId?:string;
  readonly resolution?:number;
  readonly maxPixels?:number;
  readonly maxBufferBytes?:number;
  readonly maxWork?:number;
  readonly includeValues?:boolean;
  readonly signal?:AbortSignal;
  readonly chunkRows?:number;
  readonly yieldControl?:()=>Promise<void>;
  readonly onProgress?:(progress:Readonly<{completedRows:number;totalRows:number}>)=>void;
}
export interface ProjectedScalarRaster {
  readonly frame:MapFrame;
  readonly viewId:string;
  readonly width:number;
  readonly height:number;
  readonly logicalWidth:number;
  readonly logicalHeight:number;
  readonly placement:Bounds;
  readonly rgba:Uint8ClampedArray;
  readonly values:Float64Array|undefined;
  readonly sampledCount:number;
  readonly transparentCount:number;
}
export type ScalarRasterFailure=(code:string,message:string)=>Extract<MapResult<never>,{status:'invalid'}>;

interface RasterJob {
  readonly width:number;
  readonly height:number;
  readonly includeValues:boolean;
  readonly chunk:number;
  readonly signal?:AbortSignal;
  readonly yieldControl?:ScalarFieldRasterOptions['yieldControl'];
  readonly onProgress?:ScalarFieldRasterOptions['onProgress'];
  readonly visibleValue?:(value:number)=>boolean;
  readonly valueAt:(coordinate:Position)=>number|undefined;
  readonly writeColor:(value:number,rgba:Uint8ClampedArray,offset:number)=>boolean;
}
type Interval=readonly [number,number];
interface Field extends Bounds {readonly shape:MapInsetFrame['shape'];readonly points:readonly Readonly<{x:number;y:number}>[];}

export function scalarFieldInsets(frame:MapFrame,viewId:string){
  const index=frame.insets.findIndex(inset=>inset.id===viewId);
  return {selected:index>=0?frame.insets[index]:undefined,insets:frame.insets.slice(Math.max(0,index))};
}
export function scalarFieldEdgeVisits(insets:readonly MapInsetFrame[],rows:number):number{
  return insets.reduce((sum,inset)=>sum+(inset.shape==='polygon'?inset.field.length:1),0)*(rows+1);
}

async function field(inset:MapInsetFrame,signal:AbortSignal|undefined,yieldControl:()=>Promise<void>):Promise<Field|undefined>{
  const b=inset.bounds,points:{x:number;y:number}[]=[];
  if(inset.shape==='polygon')for(let i=0;i<inset.field.length;i++){
    if(signal?.aborted)return;
    const p=inset.field[i]!;
    points.push({x:b.left+p.x*(b.right-b.left)/inset.frame.width,y:b.top+p.y*(b.bottom-b.top)/inset.frame.height});
    if((i+1)%256===0)await yieldControl();
  }
  return {...b,shape:inset.shape,points};
}

function intersections(field:Field,y:number):Interval[]{
  if(y<field.top||y>field.bottom)return [];
  if(field.shape==='rectangle')return [[field.left,field.right]];
  if(field.shape==='ellipse'){
    const center=(field.left+field.right)/2,dy=(y-(field.top+field.bottom)/2)/((field.bottom-field.top)/2);
    const radius=(field.right-field.left)/2*Math.sqrt(Math.max(0,1-dy*dy));
    return [[center-radius,center+radius]];
  }
  const xs:number[]=[];
  for(let i=0,j=field.points.length-1;i<field.points.length;j=i++){
    const a=field.points[j]!,b=field.points[i]!;
    if((a.y>y)!==(b.y>y))xs.push(a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y));
  }
  xs.sort((a,b)=>a-b);
  const intervals:Interval[]=[];
  for(let i=0;i+1<xs.length;i+=2)intervals.push([xs[i]!,xs[i+1]!]);
  return intervals;
}
function subtract(allowed:readonly Interval[],holes:Interval[]):Interval[]{
  holes.sort((a,b)=>a[0]-b[0]);
  const result:Interval[]=[];
  for(const [left,right] of allowed){
    let cursor=left;
    for(const [start,end] of holes){
      if(end<cursor||start>right)continue;
      if(start>cursor)result.push([cursor,Math.min(start,right)]);
      cursor=Math.max(cursor,end);
      if(cursor>=right)break;
    }
    if(cursor<right)result.push([cursor,right]);
  }
  return result;
}

export async function rasterizeScalarField(frame:MapFrame,view:MapFrame,viewId:string,job:RasterJob,fail:ScalarRasterFailure,prefix:'HEATMAP'|'CONTOUR'):Promise<MapResult<ProjectedScalarRaster>>{
  const {width,height,includeValues,chunk,signal,onProgress,visibleValue,valueAt,writeColor}=job;
  const yieldControl=job.yieldControl??(()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  const cancelled=()=>fail(prefix+'_RENDER_CANCELLED','Scalar field rendering was cancelled.');
  const {selected,insets}=scalarFieldInsets(frame,viewId);
  const count=width*height;
  try{
    const fields:Field[]=[];
    for(const inset of insets){
      const prepared=await field(inset,signal,yieldControl);
      if(!prepared||signal?.aborted)return cancelled();
      fields.push(prepared);
    }
    const placement:Bounds=Object.freeze(selected?{...selected.bounds}:{left:0,top:0,right:frame.width,bottom:frame.height});
    const selectedField=selected?fields[0]:undefined,occluders=selected?fields.slice(1):fields;
    const rgba=new Uint8ClampedArray(count*4),values=includeValues?new Float64Array(count):undefined,projected:[number,number]=[0,0];
    let sampledCount=0;
    for(let row=0;row<height;row++){
      if(signal?.aborted)return cancelled();
      const localY=(row+.5)*view.height/height;
      const rootY=placement.top+(row+.5)*(placement.bottom-placement.top)/height;
      const allowed=selectedField?intersections(selectedField,rootY):[[0,frame.width] as const];
      const intervals=subtract(allowed,occluders.flatMap(field=>intersections(field,rootY)));
      let interval=0;
      projected[1]=(localY-view.transform.offsetY)/view.transform.scale;
      for(let column=0;column<width;column++){
        const rootX=placement.left+(column+.5)*(placement.right-placement.left)/width;
        while(interval<intervals.length&&rootX>intervals[interval]![1])interval++;
        if(interval>=intervals.length||rootX<intervals[interval]![0])continue;
        projected[0]=((column+.5)*view.width/width-view.transform.offsetX)/view.transform.scale;
        const coordinate=view.projectionModel.inverse(projected);
        if(!coordinate||!view.projectionModel.visible(coordinate))continue;
        const value=valueAt(coordinate);
        if(value===undefined||visibleValue&&!visibleValue(value))continue;
        const index=row*width+column;
        if(!writeColor(value,rgba,index*4))continue;
        if(values)values[index]=value;
        sampledCount++;
      }
      if((row+1)%chunk===0||row+1===height){
        onProgress?.(Object.freeze({completedRows:row+1,totalRows:height}));
        if(row+1<height)await yieldControl();
      }
    }
    if(signal?.aborted)return cancelled();
    return {status:'ok',value:Object.freeze({frame,viewId,width,height,logicalWidth:view.width,logicalHeight:view.height,placement,rgba,values,sampledCount,transparentCount:count-sampledCount})};
  }catch(error){return fail(prefix+'_RENDER_FAILED',error instanceof Error?error.message:'Scalar field projection or rendering failed.');}
}

export function encodeScalarRaster(image:ProjectedScalarRaster,document:Document,fail:ScalarRasterFailure,prefix:'HEATMAP'|'CONTOUR'):MapResult<string>{
  if(!Number.isInteger(image.width)||!Number.isInteger(image.height)||image.width<1||image.height<1||image.width>8192||image.height>8192||image.width*image.height>4194304||!(image.rgba instanceof Uint8ClampedArray)||image.rgba.length!==image.width*image.height*4)return fail('INVALID_'+prefix+'_IMAGE','Expected a bounded scalar image buffer.');
  let canvas:HTMLCanvasElement|undefined;
  try{
    canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
    const context=canvas.getContext('2d');if(!context)throw Error('Canvas image encoding is unavailable.');
    const pixels=context.createImageData(image.width,image.height);pixels.data.set(image.rgba);context.putImageData(pixels,0,0);
    const url=canvas.toDataURL('image/png');
    if(!url.startsWith('data:image/png;base64,')||url.length>32000000)throw Error('PNG encoding failed or exceeded the encoded-size budget.');
    return {status:'ok',value:url};
  }catch(error){return fail(prefix+'_ENCODE_FAILED',error instanceof Error?error.message:'Scalar image encoding failed.');}
  finally{if(canvas){canvas.width=0;canvas.height=0;}}
}

export function serializeScalarRaster(source:ProjectedScalarRaster,url:string,space:'root'|'view',prefix:'HEATMAP'|'CONTOUR',fail:ScalarRasterFailure):MapResult<string>{
  if(typeof url!=='string'||!/^data:image\/png;base64,[A-Za-z0-9+/=\s]+$/u.test(url)||url.length>32000000||space!=='root'&&space!=='view')return fail('INVALID_'+prefix+'_IMAGE','Expected an encoded local scalar PNG.');
  const b=space==='root'?source.placement:{left:0,top:0,right:source.logicalWidth,bottom:source.logicalHeight};
  if(!b||typeof source.viewId!=='string'||![b.left,b.top,b.right,b.bottom].every(Number.isFinite)||b.right<=b.left||b.bottom<=b.top)
    return fail('INVALID_'+prefix+'_PLACEMENT','Image placement must be finite and increasing.');
  const attribute=prefix==='HEATMAP'?'data-heatmap-interpolation':'data-contour-field';
  const label=prefix==='HEATMAP'?'Interpolated measurement image; original cells retained':'Interpolated contour field; original observations retained';
  return {status:'ok',value:`<image ${attribute}="${escapeXml(source.viewId)}" x="${b.left}" y="${b.top}" width="${b.right-b.left}" height="${b.bottom-b.top}" href="${escapeXml(url)}" preserveAspectRatio="none" aria-label="${label}"/>`};
}
