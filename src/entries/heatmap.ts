/** Original geographic cells and optional derived interpolation images. */
export {prepareGeoHeatmapLayer,prepareHeatmapGrid,prepareHeatmapLayerGrid,exportHeatmapGridBuffers,createHeatmapSampler,sampleHeatmapGrid,createHeatmapColorSampler} from '@neural-maps/core';
export {preparePlanarHeatmapLayer} from '@neural-maps/core';
export type {PlanarHeatmapCell,PlanarHeatmapOptions} from '@neural-maps/core';
export type {GeoHeatmapOptions,HeatmapGridCellInput,HeatmapGridCell,HeatmapGridOptions,HeatmapLayerGridOptions,PreparedHeatmapGrid,HeatmapGridBuffers,HeatmapSample,HeatmapSampler,HeatmapSamplerOptions,HeatmapRgba,HeatmapColorSampler} from '@neural-maps/core';
export {renderHeatmapImage,sampleHeatmapPixel,encodeHeatmapImage,serializeHeatmapImage} from '../heatmap-interpolation.js';
export type {HeatmapImageOptions,ProjectedHeatmapImage,EncodedHeatmapImage} from '../heatmap-interpolation.js';
export {createHeatmapOverlay} from '../heatmap-overlay.js';
export type {HeatmapOverlayOptions,HeatmapOverlayState,HeatmapOverlay} from '../heatmap-overlay.js';
