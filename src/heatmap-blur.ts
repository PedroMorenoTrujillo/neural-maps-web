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
