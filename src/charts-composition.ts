import type {MapResult} from '@neural-maps/core';
import type {MapController} from './types.js';
import {createMapComposition} from './composition.js';
import type {MapComposition,MapCompositionContext,MapCompositionItem,MapCompositionOptions,MapCompositionSource} from './composition.js';

/** Structural subset of Neural Charts Web's real createChart/update/destroy contract. */
export type NeuralChartCompositionResult<T>=Readonly<{status:'ok';value:T}>|Readonly<{status:'invalid';diagnostic:Readonly<{code:string;message:string}>}>;
export interface NeuralChartCompositionController<D,O> {
  update(data:D,options?:O):NeuralChartCompositionResult<unknown>;
  destroy():void;
  exportSvg?(options?:Readonly<{composition?:'chart'|'plot';legend?:boolean;description?:boolean}>):string;
}
export interface NeuralChartCompositionInput<D,O,M> {readonly data:D;readonly options:O;readonly mount:M;}

type ChartPointId=Readonly<{seriesId:string;pointId:string}>;
type ChartActivePoint=Readonly<{id:ChartPointId;key:string}>;
type ChartActiveListener=(point:ChartActivePoint|undefined)=>void;
type ChartSynchronization=Readonly<{join(receive:ChartActiveListener):Readonly<{emit:ChartActiveListener;leave():void}>}>;
type ChartMountPorts=Readonly<{onPointActivate?:(event:unknown)=>void;synchronization?:ChartSynchronization}>;

export interface NeuralChartCompositionOptions<T,D,O,M> extends Pick<MapCompositionOptions<T>,'maxItems'|'onError'> {
  readonly resolve:(context:MapCompositionContext<T>)=>NeuralChartCompositionInput<D,O,M>;
  /** Default plot-only layout. An explicitly visible chart legend uses the full native card. */
  readonly compact?:boolean;
  /** Opt in if chart content itself depends on camera/projection; position always follows the map. */
  readonly updateOnViewChange?:boolean;
  readonly sourceInteraction?:Readonly<{
    /** Activate the visible original map entity when a chart point is activated. */
    activate?:boolean;
    /** Choose a chart point for the hovered map source, using the native Charts tooltip and highlight. */
    activePoint?:(context:MapCompositionContext<T>)=>ChartPointId|undefined;
  }>;
}
const sameSource=(a:MapCompositionSource|undefined,b:MapCompositionSource|undefined)=>a===b||!!a&&!!b&&a.entity===b.entity&&a.value===b.value&&a.availability===b.availability&&a.name===b.name;
const samePoint=(a:ChartPointId|undefined,b:ChartPointId|undefined)=>a===b||!!a&&!!b&&a.seriesId===b.seriesId&&a.pointId===b.pointId;
const visibilityKeys=new WeakMap<MapCompositionContext['frame'],string>();
function visibilityKey(frame:MapCompositionContext['frame']):string{
  let key=visibilityKeys.get(frame);
  if(key===undefined){key=JSON.stringify(frame.layers.map(layer=>[layer.id,layer.visible]));visibilityKeys.set(frame,key);}
  return key;
}

/** Inject `createChart` imported from @neural-charts/web. Maps acquires no Charts dependency. */
export function createNeuralChartsComposition<T,D,O extends object,M extends {readonly instanceId:string},C extends NeuralChartCompositionController<D,O>>(
  map:MapController,createChart:(host:HTMLElement,data:D,options:O,mount:M)=>NeuralChartCompositionResult<C>,
  items:readonly MapCompositionItem<T>[],options:NeuralChartCompositionOptions<T,D,O,M>
):MapResult<MapComposition<T>>{
  const interaction=options?.sourceInteraction;
  if(typeof createChart!=='function'||!options||typeof options.resolve!=='function'||
    options.compact!==undefined&&typeof options.compact!=='boolean'||
    options.updateOnViewChange!==undefined&&typeof options.updateOnViewChange!=='boolean'||
    interaction!==undefined&&(!interaction||typeof interaction!=='object'||Array.isArray(interaction)||
      interaction.activate!==undefined&&typeof interaction.activate!=='boolean'||
      interaction.activePoint!==undefined&&typeof interaction.activePoint!=='function')){
    return {status:'invalid',diagnostic:{code:'INVALID_CHARTS_COMPOSITION',message:'Expected Neural Charts createChart, a typed configuration resolver and valid source interaction.',path:'composition'}};
  }
  const activate=interaction?.activate,activePoint=interaction?.activePoint;
  return createMapComposition(map,items,{
    maxItems:options.maxItems,onError:options.onError,trackSourceHover:!!activePoint,
    mount(element,context){
      const surface=element.ownerDocument.createElement('div');
      surface.style.cssText='position:relative;transform-origin:0 0';
      element.append(surface);
      let chart:C|undefined,card:HTMLElement|undefined,observer:ResizeObserver|undefined;
      let previous=context,current=context,logicalWidth=0,logicalHeight=0;
      let mountSnapshot:M,receiveActive:ChartActiveListener|undefined,lastActive:ChartPointId|undefined;
      let connectorRadius:number|undefined;
      let radial=false,compactPlot=true,plotOnly=true,cardPadding='',headings:readonly Readonly<{element:HTMLElement;display:string}>[]=[];

      function fit(){
        const width=Math.max(logicalWidth,plotOnly?0:card?.scrollWidth||0);
        const height=Math.max(logicalHeight,plotOnly?0:card?.offsetHeight||0);
        // In plot mode the card gutters have been removed, but the SVG still
        // has its original intrinsic size. Its horizontal margin is automatic.
        const svg=card?.querySelector<SVGSVGElement>('svg');
        const plot=plotOnly&&radial?svg:undefined;
        if(plot)surface.setAttribute('data-map-radial-plot','');
        else surface.removeAttribute('data-map-radial-plot');
        const box=plot?.viewBox?.baseVal;
        const plotWidth=box&&box.width>0&&box.height>0&&plot?.style.width?.endsWith('px')
          ?Math.min(width,parseFloat(plot.style.width)):0;
        const plotHeight=plotWidth&&box?plotWidth*box.height/box.width:height;
        const scale=Math.min(current.width/(plotWidth||width),current.height/plotHeight);
        // Use the rendered sectors, not the card, legend or selection halo.
        // Recompute on layout only. Camera moves read the cached map-space radius.
        connectorRadius=undefined;
        if(plot&&box&&plotWidth){
          let radius=0;
          const cx=box.x+box.width/2,cy=box.y+box.height/2;
          for(const path of plot.querySelectorAll<SVGPathElement>('path[data-observation]')){
            const bounds=path.getBBox?.();
            if(bounds)radius=Math.max(radius,cx-bounds.x,bounds.x+bounds.width-cx,cy-bounds.y,bounds.y+bounds.height-cy);
          }
          if(radius>0)connectorRadius=radius*Math.min(current.item.width/box.width,current.item.height/box.height);
        }
        surface.style.transform=`scale(${scale})`;
        surface.style.left=(current.width-width*scale)/2+'px';
        surface.style.top=(current.height-plotHeight*scale)/2+'px';
      }

      function chartOptions(configuration:O,data:D):O{
        const type=(data as {type?:unknown}|null)?.type;
        radial=type==='donut'||type==='pie'||type==='sunburst';
        // Charts accepts 160..10000 logical pixels. A virtual surface keeps smaller miniatures valid.
        const legend=(configuration as Readonly<{legend?:Readonly<{visible?:boolean}>}>).legend;
        compactPlot=options.compact!==false&&legend?.visible!==true;
        // A square radial plot needs enough space for the inner and outer rings.
        const minimum=compactPlot&&radial&&current.width===current.height?320:160;
        const factor=Math.max(1,minimum/Math.min(current.width,current.height));
        logicalWidth=Math.max(160,current.width*factor);
        logicalHeight=Math.max(160,current.height*factor);
        if(logicalWidth>10000||logicalHeight>10000)throw Error('Miniature aspect ratio exceeds Neural Charts logical size limits.');
        surface.style.width=logicalWidth+'px';
        surface.style.height=logicalHeight+'px';
        return {...configuration,width:logicalWidth,height:logicalHeight,...(compactPlot?{legend:{...legend,visible:false}}:{})};
      }

      function layout(){
        // A responsive Charts rule can enable native legend entries after options have been applied.
        plotOnly=compactPlot&&!card?.querySelector('button[data-action="legend"],span[data-series]');
        if(card){
          card.style.padding=plotOnly?'0':cardPadding;
          for(const {element,display} of headings)element.style.display=plotOnly?'none':display;
        }
        fit();
      }

      function refreshActive(force=false){
        if(!activePoint||!receiveActive)return;
        const id=current.hovered?activePoint(current):undefined;
        if(samePoint(lastActive,id)&&(!force||!id))return;
        lastActive=id;
        receiveActive(id&&{id,key:JSON.stringify([id.seriesId,id.pointId])});
      }

      function settings(requested:M):M{
        const ports=requested as M&ChartMountPorts;
        return {
          ...requested,
          ...(activate?{onPointActivate(event:unknown){
            if(current.item.interactive&&current.source)current.activateSource();
            ports.onPointActivate?.(event);
          }}:{}),
          ...(activePoint?{synchronization:{join(receive:ChartActiveListener){
            const external=ports.synchronization?.join(receive);
            receiveActive=receive;
            return {emit(value:ChartActivePoint|undefined){external?.emit(value);},leave(){
              receiveActive=undefined;
              external?.leave();
            }};
          }}}:{}),
        };
      }

      function release(){
        const previousChart=chart;
        chart=undefined;
        observer?.disconnect();
        observer=undefined;
        card=undefined;
        headings=[];
        receiveActive=undefined;
        lastActive=undefined;
        previousChart?.destroy();
      }

      function mount(configuration:NeuralChartCompositionInput<D,O,M>){
        const initial=createChart(surface,configuration.data,chartOptions(configuration.options,configuration.data),settings(configuration.mount));
        if(initial.status==='invalid')throw Error('Neural Charts mount failed: '+initial.diagnostic.code);
        chart=initial.value;
        mountSnapshot={...configuration.mount};
        card=surface.querySelector<HTMLElement>('[data-nc-web]')??undefined;
        if(card){
          cardPadding=card.style.padding;
          const names=['H2','P'];
          headings=names.flatMap(name=>{
            const element=Array.from(card!.children).find(child=>child.tagName===name) as HTMLElement|undefined;
            return element?[{element,display:element.style.display}]:[];
          });
          const Observer=card.ownerDocument.defaultView?.ResizeObserver;
          if(Observer){observer=new Observer(layout);observer.observe(card);}
        }
        layout();
        refreshActive();
      }

      const first=options.resolve(context),mountId=first.mount.instanceId;
      try{mount(first);}catch(error){release();throw error;}
      return {
        update(next){
          current=next;
          const updateChart=options.updateOnViewChange||previous.item!==next.item||previous.revision!==next.revision||
            previous.data!==next.data||!sameSource(previous.source,next.source)||previous.selected!==next.selected||
            previous.width!==next.width||previous.height!==next.height||visibilityKey(previous.frame)!==visibilityKey(next.frame);
          previous=next;
          if(!updateChart){refreshActive();return;}
          const configuration=options.resolve(next);
          if(configuration.mount.instanceId!==mountId)throw Error('A mounted chart instanceId cannot change; replace the composition item ID to remount.');
          // Mount capabilities cannot be changed by ChartController.update; remount only when they change.
          const keys=Object.keys(configuration.mount) as (keyof M)[];
          if(keys.length!==Object.keys(mountSnapshot).length||keys.some(key=>configuration.mount[key]!==mountSnapshot[key])){
            release();
            surface.replaceChildren();
            mount(configuration);
            return;
          }
          const result=chart!.update(configuration.data,chartOptions(configuration.options,configuration.data));
          if(result.status==='invalid')throw Error('Neural Charts update failed: '+result.diagnostic.code);
          layout();
          refreshActive(true);
          return result;
        },
        get connectorRadius(){return connectorRadius;},
        destroy:release,
        exportSvg(){
          if(!chart?.exportSvg)throw Error('Neural Charts controller has no SVG export capability.');
          return chart.exportSvg(plotOnly?{composition:'plot',legend:false,description:false}:{});
        },
      };
    },
  });
}
