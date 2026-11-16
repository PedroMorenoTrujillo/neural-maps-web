import type {MapResult} from '@neural-maps/core';
import type {MapController} from './types.js';
import {createMapComposition} from './composition.js';
import type {MapComposition,MapCompositionContext,MapCompositionItem,MapCompositionOptions,MapCompositionSource} from './composition.js';

/** Structural subset of Neural Charts Web's real createChart/update/destroy contract. */
export type NeuralChartCompositionResult<T>=Readonly<{status:'ok';value:T}>|Readonly<{status:'invalid';diagnostic:Readonly<{code:string;message:string}>}>;
export interface NeuralChartCompositionController<D,O> {update(data:D,options?:O):NeuralChartCompositionResult<unknown>;destroy():void;exportSvg?(options?:Readonly<{composition?:'chart'|'plot';legend?:boolean;description?:boolean}>):string;}
export interface NeuralChartCompositionInput<D,O,M> {readonly data:D;readonly options:O;readonly mount:M;}
export interface NeuralChartCompositionOptions<T,D,O,M> extends Pick<MapCompositionOptions<T>,'maxItems'|'onError'> {
  readonly resolve:(context:MapCompositionContext<T>)=>NeuralChartCompositionInput<D,O,M>;
  /** Compact removes card padding and hides visual card headings; SVG semantics remain. */
  readonly compact?:boolean;
  /** Opt in if chart content itself depends on camera/projection; position always follows the map. */
  readonly updateOnViewChange?:boolean;
}
const sameSource=(a:MapCompositionSource|undefined,b:MapCompositionSource|undefined)=>a===b||!!a&&!!b&&a.entity===b.entity&&a.value===b.value&&a.availability===b.availability&&a.name===b.name;
/** Inject `createChart` imported from @neural-charts/web. Maps acquires no Charts dependency. */
export function createNeuralChartsComposition<T,D,O extends object,M extends {readonly instanceId:string},C extends NeuralChartCompositionController<D,O>>(
  map:MapController,createChart:(host:HTMLElement,data:D,options:O,mount:M)=>NeuralChartCompositionResult<C>,
  items:readonly MapCompositionItem<T>[],options:NeuralChartCompositionOptions<T,D,O,M>
):MapResult<MapComposition<T>>{
  if(typeof createChart!=='function'||!options||typeof options.resolve!=='function'||options.compact!==undefined&&typeof options.compact!=='boolean'||options.updateOnViewChange!==undefined&&typeof options.updateOnViewChange!=='boolean')return {status:'invalid',diagnostic:{code:'INVALID_CHARTS_COMPOSITION',message:'Expected Neural Charts createChart and a typed configuration resolver.',path:'composition'}};
  return createMapComposition(map,items,{maxItems:options.maxItems,onError:options.onError,mount(element,context){
    const surface=element.ownerDocument.createElement('div');surface.style.transformOrigin='0 0';element.append(surface);
    // Charts accepts 160..10000 logical pixels. A virtual surface keeps smaller map miniatures valid.
    const dimensions=(context:MapCompositionContext<T>)=>{const factor=Math.max(1,160/Math.min(context.width,context.height)),width=Math.max(160,context.width*factor),height=Math.max(160,context.height*factor);if(width>10000||height>10000)throw Error('Miniature aspect ratio exceeds Neural Charts logical size limits.');surface.style.width=width+'px';surface.style.height=height+'px';surface.style.transform=`scale(${1/factor})`;return {width,height};};
    const first=options.resolve(context);let chart:C|undefined,mountSnapshot={...first.mount};
    const release=()=>{const previous=chart;chart=undefined;previous?.destroy();};
    const mount=(configuration:NeuralChartCompositionInput<D,O,M>,context:MapCompositionContext<T>)=>{const initial=createChart(surface,configuration.data,{...configuration.options,...dimensions(context)},configuration.mount);if(initial.status==='invalid')throw Error('Neural Charts mount failed: '+initial.diagnostic.code);chart=initial.value;if(options.compact!==false){const card=surface.querySelector<HTMLElement>('[data-nc-web]');if(card){card.style.padding='0';for(const child of card.children)if(child.tagName==='H2'||child.tagName==='P')(child as HTMLElement).style.display='none';}}mountSnapshot={...configuration.mount};};
    mount(first,context);let previous=context,mountId=first.mount.instanceId;
    return {
      update(next){
        if(!options.updateOnViewChange&&previous.item===next.item&&previous.data===next.data&&sameSource(previous.source,next.source)&&previous.width===next.width&&previous.height===next.height){previous=next;return;}
        const configuration=options.resolve(next);if(configuration.mount.instanceId!==mountId)throw Error('A mounted chart instanceId cannot change; replace the composition item ID to remount.');
        // Mount capabilities cannot be changed by ChartController.update; remount only when they change.
        const keys=Object.keys(configuration.mount) as (keyof M)[],oldKeys=Object.keys(mountSnapshot);if(keys.length!==oldKeys.length||keys.some(key=>configuration.mount[key]!==mountSnapshot[key])){release();surface.replaceChildren();mount(configuration,next);previous=next;return;}
        const result=chart!.update(configuration.data,{...configuration.options,...dimensions(next)});if(result.status==='invalid')throw Error('Neural Charts update failed: '+result.diagnostic.code);previous=next;return result;
      },
      destroy:release,
      exportSvg(){if(!chart?.exportSvg)throw Error('Neural Charts controller has no SVG export capability.');return chart.exportSvg(options.compact===false?{}:{composition:'plot',legend:false,description:false});}
    };
  }});
}
