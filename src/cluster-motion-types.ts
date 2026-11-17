import type {MapDiagnostic,MapResult} from '@neural-maps/core';
export interface MapClusterMotionScheduler {now():number;request(callback:(time:number)=>void):number;cancel(handle:number):void;}
export type MapClusterMotionReason='initial'|'running'|'complete'|'reduced-motion'|'unavailable-scheduler'|'glyph-budget'|'membership-budget'|'surface-cohort'|'missing-slot'|'incompatible-view'|'source-changed'|'presentation-changed'|'resource-changed'|'cancelled'|'destroyed'|'render-failed';
export interface MapClusterMotionState {readonly destroyed:boolean;readonly active:boolean;readonly reason:MapClusterMotionReason;readonly glyphs:number;readonly progress:number;readonly revision:number;readonly diagnostic:MapDiagnostic|undefined;}
export interface MapClusterMotionOptions {
 readonly duration?:number;readonly maxGlyphs?:number;readonly maxMembershipVisits?:number;readonly maxSvgCharacters?:number;
 /** Defaults to source layers with clustering enabled; their unclustered children remain eligible. */readonly layers?:readonly string[];
 readonly respectReducedMotion?:boolean;
 /** Deterministic host integrations/tests; omitted uses this map's window RAF and performance clock. */readonly scheduler?:MapClusterMotionScheduler;
 /** Optional host preference override. true always disables animation. */readonly reducedMotion?:boolean;
 readonly onState?:(state:MapClusterMotionState)=>void;
}
export interface MapClusterMotion {refresh():MapResult<MapClusterMotionState>;cancel():void;getState():MapClusterMotionState;destroy():void;}
