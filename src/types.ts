import type {MapCamera,MapDatum,MapFrame,MapMarker,MapRegion,MapResult,PreparedMap,ProjectionInput,PreparedPointLayer,PlannedPoint,PlannedMarker,ColorScale,PreparedRouteLayer,PlannedRoute,PreparedAreaLayer,AreaHit,PreparedTileLayer,TilePoint,Position,Bounds,FitBoundsOptions,PreparedRasterLayer,RasterTile,MapInsetOptions,XY,LabelPosition,PlacedLabel} from '@neural-maps/core';
export type MapItemKind='region'|'area'|'tile'|'point'|'bubble'|'cluster'|'route'|'marker';
export type MapItemReference=Readonly<{id:string;viewId?:string}>&(
  |Readonly<{kind:'region'|'marker'}>
  |Readonly<{kind:'area'|'tile'|'point'|'bubble'|'cluster'|'route';layerId:string}>
);
export type MapItemContext=Readonly<{id:string;name:string;value:number|null;/** Original measurement state when its prepared source is known. */availability?:'value'|'null'|'absent';/** Original scalar; undefined for absent measurements and aggregates. */sourceValue?:number|null;/** True for a computed cluster, which has no original scalar row. */aggregate?:boolean;viewId:string;layerId?:string}>&(
  |Readonly<{kind:'region'|'area';feature:MapRegion}>
  |Readonly<{kind:'point'|'bubble'|'cluster';point:PlannedPoint}>
  |Readonly<{kind:'tile';tile:TilePoint}>
  |Readonly<{kind:'route';route:PlannedRoute}>
  |Readonly<{kind:'marker';marker:PlannedMarker}>
);
export interface MapLabelRule {
  readonly enabled?:boolean;readonly fontSize?:number;readonly lineHeight?:number;
  readonly color?:string;readonly haloColor?:string;readonly haloWidth?:number;readonly fontFamily?:string;
  readonly fontWeight?:'normal'|'bold';readonly fontStyle?:'normal'|'italic';
  readonly rotation?:number;readonly align?:import('@neural-maps/core').LabelAlign;readonly verticalAlign?:import('@neural-maps/core').LabelVerticalAlign;
  readonly connector?:false|MapLabelConnector;
  /** Follow the visible route for single-line labels. Other entities retain their ordinary placement. */
  readonly routePath?:boolean|MapRoutePathLabelOptions;
  readonly positions?:readonly LabelPosition[];readonly offset?:XY;readonly distance?:number;
  readonly priority?:number|((context:MapItemContext)=>number);
  /** Text template with source tokens. It takes precedence over formatter. False clears an inherited template. */
  readonly format?:string|false;
  /** Choose contrasting black/white text and halo from the entity's base fill. */
  readonly contrast?:'auto';
  /** Keep text labels for ordinary points with radius zero. Bubble thresholds still hide their labels. */
  readonly showWithoutGlyph?:boolean;
  /** Plain text, including newlines. Null/false hides the label. */
  readonly formatter?:(context:MapItemContext)=>string|import('@neural-maps/core').LabelRichText|null|false;
}
export interface MapLabelConnector {readonly gap?:number;readonly minLength?:number;readonly stroke?:string;readonly strokeWidth?:number;readonly dash?:readonly number[];}
export interface MapRoutePathLabelOptions {
  /** Percent along the visible path in the displayed direction (default 50). */
  readonly startOffset?:number;
  /** Perpendicular offset from the path in the selected label units (default -4). */
  readonly offset?:number;
  readonly keepUpright?:boolean;
}
export type MapLabelOverride=Omit<MapLabelRule,'formatter'|'priority'>&Readonly<{text?:string|import('@neural-maps/core').LabelRichText;priority?:number}>;
/** A separately placed label with an identity scoped to its source entity. */
export type MapLabelVariant=MapLabelOverride&Readonly<{id:string}>;
export type MapLabelContext=MapItemContext&Readonly<{anchor:XY;rootAnchor:XY;sourceViewId:string}>;
export interface MapLabelOptions extends MapLabelRule {
  /** View pixels preserve existing behavior. Root pixels keep sizes stable in small insets. */
  readonly units?:'view'|'root';readonly resolve?:(context:MapLabelContext)=>MapLabelOverride|readonly MapLabelVariant[]|false|undefined;
  readonly kinds?:Readonly<Partial<Record<MapItemKind,MapLabelRule|boolean>>>;
  readonly layers?:Readonly<Record<string,MapLabelRule|boolean>>;
  readonly maxCandidates?:number;readonly maxLabels?:number;readonly padding?:number;
  readonly allowOverlap?:boolean;readonly allowOutside?:boolean;
  readonly maxVisits?:number;readonly maxComparisons?:number;readonly maxTextCharacters?:number;readonly maxTextRuns?:number;
  readonly measureText?:(text:string,fontSize:number,font?:Readonly<import('@neural-maps/core').LabelFont>)=>number;
}
export interface MapLabel extends PlacedLabel {readonly context:MapItemContext;readonly labelId?:string;readonly routePath?:Readonly<{path:string;startOffset:number;offset:number}>;readonly color:string;readonly haloColor:string;readonly haloWidth:number;readonly fontFamily:string;readonly fontWeight?:'normal'|'bold';readonly fontStyle?:'normal'|'italic';readonly connectorStyle?:Readonly<{stroke:string;strokeWidth:number;dash:readonly number[]}>;readonly rootAnchor?:XY;readonly sourceViewId?:string;}
export interface MapLabelScene {readonly labels:readonly MapLabel[];readonly candidateCount:number;readonly rejectedCount:number;readonly limitReached:boolean;readonly candidateLimitReached:boolean;}
/** Safe tooltip text; styles are applied to text nodes, never interpreted as markup. */
export interface TooltipTextRun {
  readonly text:string;readonly color?:string;readonly fontSize?:number;
  readonly fontWeight?:'normal'|'bold';readonly fontStyle?:'normal'|'italic';
}
export interface TooltipRichText {readonly runs:readonly TooltipTextRun[];}
export type TooltipText=string|TooltipRichText;
export interface TooltipContent {readonly title?:TooltipText;readonly lines:readonly TooltipText[];}
export interface MapTooltipFormatterRule {
  /** Text or structured text only. Returning null/false suppresses the tooltip. */
  readonly formatter?:(context:MapItemContext)=>string|TooltipContent|null|false;
  /** Applies to explicit null observations. Omitted observations use the regular formatter. */
  readonly nullFormatter?:MapTooltipFormatterRule['formatter'];
}
export type MapTooltipPlacement='auto'|'top'|'right'|'bottom'|'left';
export interface MapTooltipPositionContext {
  readonly mode:'pointer'|'point'|'fixed';
  /** All coordinates are CSS pixels relative to the map viewport. */
  readonly anchor:Readonly<XY>;
  readonly suggested:Readonly<XY>;
  readonly bounds:Readonly<import('@neural-maps/core').Bounds>;
  readonly size:Readonly<{width:number;height:number}>;
  readonly side:Exclude<MapTooltipPlacement,'auto'>|undefined;
}
export interface MapTooltipOptions extends MapTooltipFormatterRule {
  /** Allow the tooltip to extend beyond the map, bounded by the visible browser viewport. */
  readonly outside?:boolean;
  readonly enabled?:boolean;readonly position?:'pointer'|'point'|'fixed';readonly fixedPosition?:'top-left'|'top-right'|'bottom-left'|'bottom-right';
  readonly offset?:number;readonly maxWidth?:number;readonly touch?:boolean;
  /** Preferred side for pointer and point positioning. Other sides remain available at the edges. */
  readonly placement?:MapTooltipPlacement;
  /** Override the suggested position. The result is constrained to the visible map viewport. */
  readonly positioner?:(context:MapTooltipPositionContext)=>Readonly<XY>|undefined;
  /** Optional initial pointer-hover and normal pointer-leave delays, in milliseconds (0–60000). Focus/taps remain immediate. */
  readonly showDelay?:number;readonly hideDelay?:number;
  /** Retain the current tooltip while the pointer travels to or contacts its text. */
  readonly stickOnContact?:boolean;
  /** Single-item formatters, resolved by layer, kind, then map. Shared tooltips use sharedFormatter. */
  readonly kinds?:Readonly<Partial<Record<MapItemKind,MapTooltipFormatterRule>>>;
  readonly layers?:Readonly<Record<string,MapTooltipFormatterRule>>;
  /** Include one topmost item per visible layer in the topmost owning view. */
  readonly shared?:boolean|import('@neural-maps/core').MapQueryOptions;
  readonly sharedFormatter?:(context:import('./shared-tooltip.js').MapSharedTooltipContext)=>string|TooltipContent|null|false;
  readonly onError?:(diagnostic:import('@neural-maps/core').MapDiagnostic)=>void;
}
export interface RasterTileEvent {readonly layerId:string;readonly tile:RasterTile;readonly status:'loaded'|'error';}
export interface MapColorLegendContext {readonly kind:'axis'|'map'|'area'|'tile'|'point'|'bubble'|'route';readonly layerId:string|undefined;readonly name:string;readonly axis?:import('@neural-maps/core').ResolvedMapColorAxis;}
export interface MapColorClassVisibilityEvent {
  readonly legendId:string;readonly context:MapColorLegendContext;readonly classIndex:number;readonly visible:boolean;
  /** Complete proposed or accepted Core visibility state. */
  readonly hiddenClasses:import('@neural-maps/core').HiddenColorClasses;readonly hiddenClassIndices:readonly number[];readonly applied:boolean;
}
export interface MapColorLegendRule {
  readonly enabled?:boolean;readonly title?:string;readonly tickCount?:number;readonly tickValues?:readonly number[];
  /** Overrides the legend orientation for this axis. */
  readonly orientation?:'horizontal'|'vertical';
  readonly formatValue?:(value:number,context:MapColorLegendContext)=>string;
  readonly showMissing?:boolean;readonly missingLabel?:string;readonly page?:number;readonly pageSize?:number;
  /** Explicit opt-in. Controlled native clicks propose a state without applying it. */
  readonly classToggle?:'disabled'|'automatic'|'controlled';readonly indicator?:boolean;
}
export interface MapColorLegendOptions extends MapColorLegendRule {
  readonly position?:'top-left'|'top-right'|'bottom-left'|'bottom-right';
  readonly width?:number;readonly length?:number;readonly fontSize?:number;readonly maxLegends?:number;
  readonly background?:string;readonly textColor?:string;readonly borderColor?:string;
  readonly regions?:MapColorLegendRule|false;readonly layers?:Readonly<Record<string,MapColorLegendRule|false>>;
  readonly axes?:Readonly<Record<string,MapColorLegendRule|false>>;
}
export interface ColorLegendText {readonly x:number;readonly y:number;readonly text:string;readonly anchor:'start'|'middle'|'end';readonly bold:boolean;readonly classIndex?:number;readonly opacity?:number;readonly textDecoration?:'line-through';}
export interface ColorLegendRect {readonly x:number;readonly y:number;readonly width:number;readonly height:number;readonly fill:string;readonly stroke:string|undefined;readonly classIndex?:number;readonly opacity?:number;}
export interface ColorLegendLine {readonly x1:number;readonly y1:number;readonly x2:number;readonly y2:number;}
export interface MapColorLegendPanel {
  readonly id:string;readonly context:MapColorLegendContext;readonly title:string;readonly width:number;readonly height:number;readonly y:number;
  readonly description:import('@neural-maps/core').ColorScaleDescription;
  readonly texts:readonly ColorLegendText[];readonly rects:readonly ColorLegendRect[];readonly lines:readonly ColorLegendLine[];
  readonly gradient:Readonly<{x:number;y:number;width:number;height:number;orientation:'horizontal'|'vertical'}>|undefined;
  readonly page:number;readonly pageCount:number;readonly classCount:number;
  readonly classRows:readonly Readonly<{index:number;label:string;visible:boolean;x:number;y:number;width:number;height:number}>[];
  readonly classToggle:'disabled'|'automatic'|'controlled';readonly indicator:boolean;readonly hiddenClasses:readonly number[];
}
export interface MapColorLegendScene {
  readonly panels:readonly MapColorLegendPanel[];readonly width:number;readonly height:number;readonly hiddenCount:number;
  readonly fontSize:number;readonly fontFamily:string;readonly textColor:string;readonly borderColor:string;
}
export interface AnnotationStyle {readonly fill?:string;readonly stroke?:string;readonly strokeWidth?:number;readonly opacity?:number;readonly dash?:readonly number[];}
interface AnnotationBase {readonly id:string;readonly name?:string;readonly offset?:XY;readonly interactive?:boolean;readonly style?:AnnotationStyle;}
export type MapAnnotation=(AnnotationBase&Readonly<{kind:'label';anchor:import('@neural-maps/core').MapAnchor;text:string;color?:string;fontSize?:number;fontFamily?:string;padding?:number;radius?:number;align?:'left'|'center'|'right';verticalAlign?:'top'|'middle'|'bottom';connector?:boolean}>)
  |(AnnotationBase&Readonly<{kind:'circle';anchor:import('@neural-maps/core').MapAnchor;radius:number}>)
  |(AnnotationBase&Readonly<{kind:'rectangle';anchor:import('@neural-maps/core').MapAnchor;width:number;height:number;radius?:number}>)
  |(AnnotationBase&Readonly<{kind:'polyline';anchors:readonly import('@neural-maps/core').MapAnchor[]}>)
  |(AnnotationBase&Readonly<{kind:'polygon';anchors:readonly import('@neural-maps/core').MapAnchor[]}>);
export interface PreparedAnnotation {
  readonly id:string;readonly name:string;readonly kind:MapAnnotation['kind'];readonly anchors:readonly import('@neural-maps/core').MapAnchor[];
  readonly offset:XY;readonly interactive:boolean;readonly style:Required<AnnotationStyle>;readonly space:'map'|'screen';
  readonly text:string;readonly color:string;readonly fontSize:number;readonly fontFamily:string;readonly padding:number;
  readonly radius:number;readonly width:number;readonly height:number;readonly align:'left'|'center'|'right';readonly verticalAlign:'top'|'middle'|'bottom';readonly connector:boolean;
}
export interface PreparedAnnotationLayer {readonly schema:'neural-map-annotations/1';readonly id:string;readonly name:string;readonly enabled:boolean;readonly annotations:readonly PreparedAnnotation[];}
export interface AnnotationLayerOptions {readonly id:string;readonly name?:string;readonly enabled?:boolean;readonly maxAnnotations?:number;}
export interface PlannedAnnotation {
  readonly layerId:string;readonly id:string;readonly name:string;readonly viewId:string;readonly space:'map'|'screen';readonly source:PreparedAnnotation;
  readonly anchors:readonly import('@neural-maps/core').ResolvedMapAnchor[];readonly bounds:Bounds;readonly path:string;
  readonly rectangle:Readonly<{x:number;y:number;width:number;height:number;radius:number}>|undefined;
  readonly ellipse:Readonly<{cx:number;cy:number;rx:number;ry:number}>|undefined;readonly texts:readonly Readonly<{x:number;y:number;text:string}>[];
}
export interface MapAnnotationScene {readonly items:readonly PlannedAnnotation[];readonly totalCount:number;readonly hiddenCount:number;readonly unresolved:readonly Readonly<{layerId:string;id:string;reason:'anchor-unavailable'|'mixed-views'}>[];}
export interface MapOptions {
  readonly colorAxes?:readonly import('@neural-maps/core').MapColorAxis[];
  readonly itemAppearance?:import('./item-appearance.js').MapItemAppearance;
  /** Stable drawing order shared by Core picking, all Web surfaces and exports. */
  readonly layerOrder?:readonly import('@neural-maps/core').MapLayerOrderEntry[];
  readonly pointImages?:import('./point-image-types.js').PointImageResources;
  readonly interaction?:import('./interaction.js').MapInteractionOptions;
  readonly theme?:import('./appearance.js').MapThemeName|import('./appearance.js').MapTheme;
  readonly appearance?:import('./appearance.js').MapAppearanceOptions;
  readonly regionVisibility?:import('@neural-maps/core').RegionVisibilityOptions;
  readonly hiddenColorClasses?:import('@neural-maps/core').HiddenColorClasses;
  readonly patterns?:import('./patterns.js').MapPatternOptions|import('./patterns.js').PreparedMapPatterns|false;
  readonly navigation?:import('./navigation.js').MapNavigationOptions;
  readonly bubbleLegend?:import('./bubble-legends.js').MapBubbleLegendOptions|false;
  readonly onEvent?:(event:import('./events.js').MapEvent)=>void;
  readonly onEventError?:(diagnostic:import('./events.js').MapEventDiagnostic)=>void;
  readonly annotationLayers?:readonly PreparedAnnotationLayer[];readonly onAnnotationSelect?:(annotation:PlannedAnnotation)=>void;
  readonly colorLegend?:MapColorLegendOptions|false;readonly onColorLegendPageChange?:(context:MapColorLegendContext,page:number)=>void;
  readonly onColorClassVisibilityChange?:(event:MapColorClassVisibilityEvent)=>void;
  readonly labels?:MapLabelOptions;readonly tooltip?:MapTooltipOptions;
  readonly onHover?:(context:MapItemContext|undefined)=>void;
  readonly viewBounds?:Bounds;
  /** Fit the main view to an independently prepared geometry. Explicit viewBounds takes precedence. */
  readonly viewGeometry?:PreparedMap;
  /** Retain the source coordinate at the center and the zoom of uncontrolled views during compatible updates. */
  readonly preserveViewOnUpdate?:boolean;
  readonly insets?:readonly MapInsetOptions[];readonly onInsetCameraChange?:(id:string,camera:MapCamera)=>void;
  readonly rasterLayers?:readonly PreparedRasterLayer[];readonly onRasterTileEvent?:(event:RasterTileEvent)=>void;
  readonly hiddenLayers?:readonly string[];readonly showLegend?:boolean;readonly legendPosition?:'bottom-left'|'top-right';readonly layerLabels?:Readonly<Record<string,string>>;readonly onLayerVisibilityChange?:(hiddenLayers:readonly string[])=>void;
  readonly width?:number;readonly height?:number;readonly projection?:ProjectionInput;readonly title?:string;readonly description?:string;
  readonly tileLayers?:readonly PreparedTileLayer[];readonly onTileSelect?:(tile:TilePoint)=>void;
  readonly areaLayers?:readonly PreparedAreaLayer[];readonly selectedArea?:Readonly<{layerId:string;featureId:string}>|null;readonly onAreaSelect?:(hit:AreaHit|undefined)=>void;
  readonly data?:readonly MapDatum[];readonly markers?:readonly MapMarker[];readonly pointLayers?:readonly PreparedPointLayer[];readonly routeLayers?:readonly PreparedRouteLayer[];readonly onRouteSelect?:(route:PlannedRoute)=>void;
  readonly pointRenderer?:'svg'|'canvas'|'webgl'|'auto';readonly canvasThreshold?:number;
  /** Optional GPU failures fall back per view to Canvas2D, then SVG. */
  readonly onPointRendererFallback?:(diagnostic:import('@neural-maps/core').MapDiagnostic,viewId:string)=>void;
  /** Display names by region ID. Geometry, joins and source properties stay unchanged. */
  readonly regionNames?:Readonly<Record<string,string>>;
  readonly colorScale?:ColorScale;
  readonly onPointSelect?:(point:PlannedPoint)=>void;readonly clusterZoom?:boolean;readonly onClusterSelect?:(point:PlannedPoint)=>boolean|void;
  readonly zoomLimits?:readonly [number,number];readonly selectedId?:string|null;readonly camera?:MapCamera;readonly colors?:Readonly<Record<string,string>>;
  readonly colorDomain?:readonly [number,number];readonly colorRange?:readonly [string,string];readonly missingColor?:string;
  readonly showLabels?:boolean;readonly showControls?:boolean;readonly wheel?:false|'ctrl'|'always';readonly formatValue?:(value:number)=>string;
  /** Map: one-finger pan and two-finger pinch. Page: browser scroll/zoom owns touch. */
  readonly touchInteraction?:'map'|'page';
  readonly onSelect?:(feature:MapRegion|undefined)=>void;readonly onMarkerSelect?:(id:string)=>void;readonly onCameraChange?:(camera:MapCamera)=>void;
}
export interface MapController {
  /** Register trusted, self-contained SVG supplied by an optional integration owner. */
  registerExportLayer(id:string,serialize:(frame:MapFrame,namespace:string)=>MapResult<string>,settings?:import('./export-markers.js').MapExportLayerSettings):()=>void;
  subscribe(listener:(event:import('./events.js').MapEvent)=>void,options?:import('./events.js').MapEventSubscription):()=>void;
  /** Owned Web root for optional interaction/composition modules. */
  getElement():HTMLElement;
  hideTooltip():void;
  setColorClassVisibility(legendId:string,classIndex:number,visible:boolean):MapResult<MapFrame>;
  setColorLegendPage(id:string,page:number):MapResult<MapFrame>;exportColorLegendSvg():string;
  /** Activate a currently drawn entity through the same interaction policy as keyboard and pointer input. */
  activateItem(reference:MapItemReference):MapResult<MapItemContext>;
  exportAnnotationsJson():string;
  exportBubbleLegendSvg():string;
  update(data:PreparedMap,options?:MapOptions):MapResult<MapFrame>;
  updateOptions(options:MapOptions):MapResult<MapFrame>;
  captureState():MapSnapshot;restoreState(snapshot:MapSnapshot):MapResult<MapFrame>;onDestroy(listener:()=>void):()=>void;isDestroyed():boolean;getData():PreparedMap;
  getFrame():MapFrame;setCamera(camera:MapCamera):MapResult<MapFrame>;setLayerVisibility(id:string,visible:boolean):MapResult<MapFrame>;
  setView(center:Position,zoom?:number,animate?:boolean):MapResult<MapCamera>;
  fitBounds(bounds:Bounds,options?:FitBoundsOptions):MapResult<MapCamera>;
  activateTile(layerId:string,id:string):void;selectArea(layerId:string,id:string|null,viewId?:string):void;select(id:string|null,viewId?:string):void;
  focus(id:string,viewId?:string,animate?:boolean):void;
  zoomBy(factor:number,viewId?:string,animate?:boolean):void;
  resetView(viewId?:string,animate?:boolean):void;
  setInsetView(id:string,center:Position,zoom?:number):MapResult<MapCamera>;setInsetCamera(id:string,camera:MapCamera):MapResult<MapFrame>;
  exportSvg():string;exportCsv():string;exportPointsCsv():string;exportAreasCsv():string;exportTilesCsv():string;exportRoutesCsv():string;exportPng():Promise<Blob>;destroy():void;
}
export interface PointEditProposal {
  readonly point:PlannedPoint;readonly original:Position;readonly coordinate:Position;readonly pixel:XY;readonly viewId:string;
}
export interface PointEditorOptions {
  readonly layers?:readonly string[];readonly axis?:'both'|'longitude'|'latitude';readonly touch?:boolean;
  readonly threshold?:number;readonly tolerance?:number;readonly snap?:number|readonly [number,number];
  readonly bounds?:Readonly<{west:number;east:number;south:number;north:number}>;
  readonly constrain?:(proposal:PointEditProposal)=>Position|null;
  readonly onPreview?:(proposal:PointEditProposal)=>void;readonly onCommit:(proposal:PointEditProposal)=>void;
  readonly onCancel?:(reason:'cancelled'|'multitouch'|'frame-changed'|'constraint'|'destroyed')=>void;
}
export interface MapPointEditor {isDragging():boolean;cancel():void;destroy():void;}

export interface MapSnapshot {readonly data:PreparedMap;readonly options:MapOptions;readonly camera:MapCamera;readonly selectedId:string|null;readonly selectedArea:MapOptions['selectedArea'];readonly insetCameras?:readonly Readonly<{id:string;camera:MapCamera}>[];}
export interface MapLevel {readonly id:string;readonly title:string;readonly data:PreparedMap;readonly options?:MapOptions;readonly links?:Readonly<Record<string,string>>;}
export interface DrilldownContext {readonly signal:AbortSignal;readonly from:MapLevel;readonly featureId:string|undefined;}
export interface DrilldownState {readonly path:readonly Readonly<{id:string;title:string}>[];readonly currentId:string;readonly loadingId:string|undefined;readonly destroyed:boolean;}
export interface DrilldownOptions {
  readonly root:MapLevel;
  readonly levels?:readonly MapLevel[];
  readonly load?:(id:string,context:DrilldownContext)=>Promise<MapLevel>;
  readonly maxDepth?:number;
  readonly maxCachedLevels?:number;
  /** Omit for immediate navigation. A transition fades accepted levels. With zoomToFeature,
   * zoom into the originating main-view region first and zoom back to the saved parent view on return.
   * Duration applies per phase. Controlled cameras and reduced motion skip the zoom. */
  readonly transition?:false|(Pick<import('./motion.js').MapMotionOptions,'duration'|'easing'|'reducedMotion'|'scheduler'|'getMedia'> & {readonly zoomToFeature?:boolean});
  readonly onChange?:(state:DrilldownState)=>void;
  readonly onError?:(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic'])=>void;
}
export interface MapDrilldown {getState():DrilldownState;getCurrent():MapLevel;drillTo(id:string,featureId?:string):Promise<MapResult<MapLevel>>;drillFeature(featureId:string):Promise<MapResult<MapLevel>>;drillUp(index?:number):MapResult<MapLevel>;cancel():void;destroy():void;}

export interface DataRefreshState {readonly running:boolean;readonly loading:boolean;readonly destroyed:boolean;readonly revision:number;}
export interface DataLoaderOptions {
  readonly load:(context:Readonly<{signal:AbortSignal;data:PreparedMap}>)=>Promise<readonly MapDatum[]>;
  readonly intervalMs?:number;readonly autoStart?:boolean;
  readonly onState?:(state:DataRefreshState)=>void;
  readonly onError?:(diagnostic:Extract<MapResult<never>,{status:'invalid'}>['diagnostic'])=>void;
}
export interface MapDataLoader {refresh():Promise<MapResult<MapFrame>>;start():void;stop():void;destroy():void;getState():DataRefreshState;}
