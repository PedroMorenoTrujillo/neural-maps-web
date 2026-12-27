/** Keep window sums instead of sampling the whole kernel for every output pixel. */
export async function smoothHeatmapColors(
  rgba:Uint8ClampedArray,width:number,height:number,radius:number,chunk:number,
  signal:AbortSignal|undefined,yieldControl:()=>Promise<void>,
):Promise<boolean>{
  const intermediate=new Uint8ClampedArray(rgba.length);

  async function pass(source:Uint8ClampedArray,target:Uint8ClampedArray,length:number,lines:number,stride:number,lineStride:number){
    for(let line=0;line<lines;line++){
      if(signal?.aborted)return false;
      const start=line*lineStride;
      let red=0,green=0,blue=0,count=0;
      function add(column:number,weight:number){
        const index=start+column*stride;
        if(source[index+3]===0)return;
        red+=source[index]!*weight;
        green+=source[index+1]!*weight;
        blue+=source[index+2]!*weight;
        count+=weight;
      }
      for(let column=0;column<Math.min(length,radius+1);column++)add(column,1);
      for(let column=0;column<length;column++){
        const index=start+column*stride;
        const alpha=source[index+3]!;
        if(alpha!==0){
          target[index]=red/count;
          target[index+1]=green/count;
          target[index+2]=blue/count;
          target[index+3]=alpha;
        }
        if(column-radius>=0)add(column-radius,-1);
        if(column+radius+1<length)add(column+radius+1,1);
      }
      if((line+1)%chunk===0&&line+1<lines)await yieldControl();
    }
    return !signal?.aborted;
  }

  if(!await pass(rgba,intermediate,width,height,4,width*4))return false;
  return pass(intermediate,rgba,height,width,width*4,4);
}

export const heatmapBlurRadius=(blur:number,resolution:number):number=>Math.round(blur*resolution);
export const MAX_HEATMAP_EDGE_FEATHER=36;

export function heatmapFeatherBudget(width:number,height:number){
  return {bytes:width*height*2+height*6,work:width*height*7};
}

/** Fade measured pixels by Euclidean distance to the nearest unmeasured pixel. */
export async function featherHeatmapEdges(
  rgba:Uint8ClampedArray,width:number,height:number,radius:number,chunk:number,
  signal:AbortSignal|undefined,yieldControl:()=>Promise<void>,
):Promise<boolean>{
  const limit=radius*radius;
  const horizontal=new Uint16Array(width*height);
  for(let y=0;y<height;y++){
    if(signal?.aborted)return false;
    const row=y*width;
    let distance=radius;
    for(let x=0;x<width;x++){
      const index=row+x;
      distance=rgba[index*4+3]===0?0:Math.min(radius,distance+1);
      horizontal[index]=distance*distance;
    }
    distance=radius;
    for(let x=width-1;x>=0;x--){
      const index=row+x;
      distance=rgba[index*4+3]===0?0:Math.min(radius,distance+1);
      horizontal[index]=Math.min(horizontal[index]!,distance*distance);
    }
    if((y+1)%chunk===0&&y+1<height)await yieldControl();
  }

  const centers=new Uint16Array(height);
  const starts=new Int32Array(height);
  for(let x=0;x<width;x++){
    if(signal?.aborted)return false;
    // Each row contributes its squared horizontal distance plus a vertical parabola.
    // Store only the rows that win, with the first pixel for which each one wins.
    let used=0;
    for(let y=0;y<height;y++){
      const base=horizontal[y*width+x]!;
      if(base>=limit)continue;
      let start=0;
      while(used>0){
        const previous=centers[used-1]!;
        const cross=Math.floor((base+y*y-horizontal[previous*width+x]!-previous*previous)/(2*(y-previous)))+1;
        if(cross>starts[used-1]!){start=cross;break;}
        used--;
      }
      if(start>=height)continue;
      centers[used]=y;
      starts[used++]=start;
    }
    if(used){
      let active=0;
      for(let y=0;y<height;y++){
        if(active+1<used&&y===starts[active+1])active++;
        const alpha=(y*width+x)*4+3;
        if(rgba[alpha]===0)continue;
        const center=centers[active]!,delta=y-center;
        const squared=horizontal[center*width+x]!+delta*delta;
        if(squared>=limit)continue;
        const t=Math.sqrt(squared)/radius;
        rgba[alpha]=Math.max(1,rgba[alpha]!*t*t*(3-2*t));
      }
    }
    if((x+1)%chunk===0&&x+1<width)await yieldControl();
  }
  return !signal?.aborted;
}
