import type {PlannedPoint} from '@neural-maps/core';
export interface ClusterMotionGlyph {readonly key:string;readonly point:PlannedPoint;readonly x:number;readonly y:number;readonly radius:number;readonly alpha:number;}
export interface ClusterMotionTrack {readonly key:string;readonly point:PlannedPoint;readonly from:Readonly<{x:number;y:number;radius:number;alpha:number}>;readonly to:Readonly<{x:number;y:number;radius:number;alpha:number}>;}
export interface ClusterMotionMatch {readonly tracks:readonly ClusterMotionTrack[];readonly visits:number;}
export class ClusterMotionBudgetError extends Error {constructor(readonly reason:'glyph-budget'|'membership-budget',message:string){super(message);}}
const pose=(glyph:ClusterMotionGlyph)=>({x:glyph.x,y:glyph.y,radius:glyph.radius,alpha:glyph.alpha});
/** Pure matching of original memberships. No frames, projections, source edits or point-array expansion. */
export function matchClusterMotion(previous:readonly ClusterMotionGlyph[],target:readonly ClusterMotionGlyph[],maxGlyphs=1024,maxVisits=100_000):ClusterMotionMatch{
 let visits=0;const visit=()=>{if(++visits>maxVisits)throw new ClusterMotionBudgetError('membership-budget','Cluster animation exceeded its original-membership work budget.');};
 if(previous.length+target.length>maxGlyphs*2)throw new ClusterMotionBudgetError('glyph-budget','Cluster animation exceeded its presentation glyph budget.');
 const oldByKey=new Map(previous.map((glyph,index)=>[glyph.key,index])),targetKeys=new Set(target.map(glyph=>glyph.key));
 type MemberIndex=Map<string,Map<string,number[]>>;const membership:MemberIndex=new Map(),nextMembers:MemberIndex=new Map();
 function indexGlyph(index:MemberIndex,glyph:ClusterMotionGlyph,position:number){let layer=index.get(glyph.point.layerId);if(!layer){layer=new Map();index.set(glyph.point.layerId,layer);}for(const id of glyph.point.memberIds){visit();const found=layer.get(id);if(found)found.push(position);else layer.set(id,[position]);}}
 // An exact identity already owns all its original members. Only changed
 // clusters need fan-out/fan-in lookups on each intermediate camera frame.
 for(const [index,glyph]of previous.entries())if(!targetKeys.has(glyph.key))indexGlyph(membership,glyph,index);
 for(const [index,glyph]of target.entries())if(!oldByKey.has(glyph.key))indexGlyph(nextMembers,glyph,index);
 function center(glyph:ClusterMotionGlyph,others:readonly ClusterMotionGlyph[],index:MemberIndex):Readonly<{x:number;y:number;radius:number}>|undefined{let weight=0,x=0,y=0,radius=0;for(const id of glyph.point.memberIds){visit();for(const found of index.get(glyph.point.layerId)?.get(id)??[]){visit();const other=others[found]!,w=other.alpha;if(w<=0)continue;weight+=w;x+=other.x*w;y+=other.y*w;radius+=other.radius*w;}}return weight?{x:x/weight,y:y/weight,radius:radius/weight}:undefined;}
 const tracks:ClusterMotionTrack[]=[];
 for(const glyph of target){visit();const found=oldByKey.get(glyph.key),old=found===undefined?undefined:previous[found],origin=old?pose(old):center(glyph,previous,membership);tracks.push({key:glyph.key,point:glyph.point,from:old?pose(old):{...(origin??pose(glyph)),alpha:0},to:pose(glyph)});}
 for(const glyph of previous){visit();if(targetKeys.has(glyph.key)||glyph.alpha<=0)continue;const destination=center(glyph,target,nextMembers);tracks.push({key:glyph.key,point:glyph.point,from:pose(glyph),to:{...(destination??pose(glyph)),alpha:0}});}
 if(tracks.length>maxGlyphs)throw new ClusterMotionBudgetError('glyph-budget','Cluster animation exceeded its simultaneous presentation glyph budget.');
 return {tracks:Object.freeze(tracks.map(track=>Object.freeze({...track,from:Object.freeze(track.from),to:Object.freeze(track.to)}))),visits};
}
export function sampleClusterMotion(tracks:readonly ClusterMotionTrack[],progress:number):readonly ClusterMotionGlyph[]{const t=Math.min(1,Math.max(0,progress)),ease=t*t*(3-2*t);return tracks.map(track=>{const lerp=(a:number,b:number)=>a+(b-a)*ease;return {key:track.key,point:track.point,x:lerp(track.from.x,track.to.x),y:lerp(track.from.y,track.to.y),radius:lerp(track.from.radius,track.to.radius),alpha:lerp(track.from.alpha,track.to.alpha)};});}
