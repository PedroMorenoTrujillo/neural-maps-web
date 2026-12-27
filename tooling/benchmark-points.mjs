import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {performance} from 'node:perf_hooks';
import {prepareMap,planMap} from '@neural-maps/core';
import {serializeMapSvg} from '../dist/svg.js';
const source={title:'Natural Earth / world-atlas',url:'https://www.naturalearthdata.com/',license:'Public domain / ISC',version:'4.1.0 / 2.0.2',attribution:'Natural Earth'};
const input=JSON.parse(readFileSync(new URL('../node_modules/world-atlas/countries-110m.json',import.meta.url)));
const result=prepareMap(input,{source,idProperty:'name',nameProperty:'name',objectName:'countries'});
if(result.status!=='ok')throw Error(JSON.stringify(result));
const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.floor((values.length-1)*p)];
const results=[];
for(const count of [0,100,1000,5000,10000,50000]){
  const markers=Array.from({length:count},(_,i)=>({id:'synthetic-'+i,name:'Synthetic benchmark point '+i,coordinate:[-170+((i*137.507764)%340),-65+((i*79.234)%140)]}));
  const options={width:800,height:460,markers};
  const plan=()=>{const frame=planMap(result.value,options);if(frame.status!=='ok')throw Error(JSON.stringify(frame));return frame.value;};
  for(let i=0;i<3;i++)serializeMapSvg(plan());
  const timings={plan:[],svg:[],total:[]};let output='';
  for(let i=0;i<9;i++){const a=performance.now(),frame=plan(),b=performance.now();output=serializeMapSvg(frame);const c=performance.now();timings.plan.push(b-a);timings.svg.push(c-b);timings.total.push(c-a);}
  results.push({points:count,planMedianMs:+percentile(timings.plan,.5).toFixed(2),svgMedianMs:+percentile(timings.svg,.5).toFixed(2),combinedMedianMs:+percentile(timings.total,.5).toFixed(2),combinedP90Ms:+percentile(timings.total,.9).toFixed(2),svgBytes:Buffer.byteLength(output),markerDomElements:count*4});
}
const report={runtime:process.version,scope:'Node CPU planning + SVG string generation; no browser DOM, painting, GPU, FPS or phone measurement.',geometry:{features:result.value.features.length,sourcePositions:result.value.vertexCount},warmupIterations:3,measuredIterations:9,results};
mkdirSync(new URL('../artifacts',import.meta.url),{recursive:true});writeFileSync(new URL('../artifacts/point-benchmark.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
