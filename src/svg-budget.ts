import type {MapDiagnostic} from '@neural-maps/core';
export class MapRenderError extends Error {readonly diagnostic:MapDiagnostic;constructor(code:string,message:string,path='render'){super(code+': '+message);this.diagnostic=Object.freeze({code,message,path});}}
/** Bounds XML while fragments are produced; it does not build an oversized document and then trim it. */
export class SvgBuilder {
 private readonly parts:string[]=[];private characters=0;
 constructor(private readonly maximum=32_000_000){}
 append(fragment:string):void{if(fragment.length>this.maximum-this.characters)throw new MapRenderError('SVG_EXPORT_BUDGET','SVG output exceeds the bounded character budget.','exportSvg');this.characters+=fragment.length;this.parts.push(fragment);}
 finish():string{return this.parts.join('');}
}
export function checkVectorPoints(count:number):void{if(count>20_000)throw new MapRenderError('SVG_POINT_BUDGET','Vector points exceed 20000 visible glyphs. Use Canvas/WebGL or an explicit image export.','pointRenderer');}
