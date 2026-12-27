import {replaceMapContent} from './render-fragment.js';
import {getVisiblePointAt, isPreparedPointImage} from '@neural-maps/core';
import type {MapDrawTarget, MapFrame, MapStackEntry} from '@neural-maps/core';
import {getMapLabels} from './labels.js';
import {getFrameMapPatterns, serializePatternDefinitions} from './patterns.js';
import {getPointImageGlyph} from './point-image-svg.js';
import {resolvePointImage} from './point-image-resources.js';
import {isOwnedSnapshot} from './snapshot.js';
import {cameraMatrix, serializeMapSlot} from './svg.js';
import type {MapOptions, MapSnapshot} from './types.js';
import {mapSlotPixelTransform, mapTargetKey} from './view-registry.js';
import type {MapViewTargets} from './view-registry.js';

export interface DataMotionScene {
  readonly frame: MapFrame;
  readonly snapshot: MapSnapshot;
  readonly images: number | undefined;
}
export interface DataMotionGlyph {
  readonly key: string;
  readonly node: SVGGElement;
  readonly definitions: ReadonlyMap<string, Element>;
  opacity: number;
}
export interface DataMotionBudget {count(primitives: number, characters?: number): void;}

const identities = {source:'data-feature', area:'data-area', tile:'data-tile', point:'data-point', route:'data-route', markers:'data-marker', raster:'data-raster-tile', labels:'data-map-label'} as const;
const collections = {area:'areaLayers', tile:'tileLayers', point:'pointLayers', route:'routeLayers', raster:'rasterLayers'} as const;
const sourceInputs = ['data', 'colors', 'colorScale', 'colorDomain', 'colorRange', 'missingColor', 'regionVisibility'] as const;
const appearanceInputs = ['appearance', 'theme', 'patterns', 'layerOrder'] as const;
const internalLayer = {area:'data-area-layer', tile:'data-tile-layer', raster:'data-raster-layer'} as const;
const nativeFamily = {area:'areas', tile:'tiles', point:'points', markers:'points', route:'routes', raster:'raster', source:'camera', labels:'labels'} as const;
export const motionSvgNamespace = 'http://www.w3.org/2000/svg';
export const motionBase = (target: MapDrawTarget) => target.kind === 'source' || target.kind === 'area' || target.kind === 'tile';

/**
 * Compare only accepted, immutable plain configuration snapshots. Frameworks
 * routinely rebuild equal options while replacing data or layer definitions.
 * Resource owners, prepared registries, callback identities and opaque objects
 * retain their original identity contract. Excessive or cyclic comparisons
 * conservatively snap rather than extending the animation's work budget.
 */
function sameMotionPresentation(previous: MapOptions, next: MapOptions): boolean {
  if (previous === next) return true;
  if (previous.pointImages !== next.pointImages || previous.pointRenderer !== next.pointRenderer) return false;
  let fields = 16_384;
  function equal(left: unknown, right: unknown, depth = 0): boolean {
    if (left === right) return true;
    if (depth >= 16 || !left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    if (!isOwnedSnapshot(left) || !isOwnedSnapshot(right)) return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    if (Array.isArray(left) && (!Array.isArray(right) || left.length !== right.length)) return false;

    // Accepted snapshots have own data properties only; do not invoke getters.
    const leftKeys = Object.keys(left);
    if (leftKeys.length > fields || leftKeys.length !== Object.keys(right).length) return false;
    fields -= leftKeys.length;
    for (const key of leftKeys) {
      const l = Object.getOwnPropertyDescriptor(left, key), r = Object.getOwnPropertyDescriptor(right, key);
      if (!l || !r || !('value' in l) || !('value' in r) || !equal(l.value, r.value, depth + 1)) return false;
    }
    return true;
  }
  return appearanceInputs.every(key => equal(previous[key], next[key]));
}

export function sameMotionViews(previous: DataMotionScene, next: DataMotionScene): boolean {
  const a = previous.frame, b = next.frame;
  const sameView = (a: MapFrame, b: MapFrame) => a.width === b.width && a.height === b.height && a.projectionModel.key === b.projectionModel.key;
  return sameView(a, b) && previous.images === next.images && sameMotionPresentation(previous.snapshot.options, next.snapshot.options) &&
    a.insets.length === b.insets.length && a.insets.every((inset, index) => {
      const target = b.insets[index]!;
      return inset.id === target.id && inset.shape === target.shape && sameView(inset.frame, target.frame) &&
        JSON.stringify(inset.bounds) === JSON.stringify(target.bounds) && JSON.stringify(inset.field) === JSON.stringify(target.field);
    });
}

/** Compare accepted input identities first. Idle renders leave vector and bitmap content alone. */
export function changedMotionEntries(before: MapFrame, after: MapFrame, previous: MapOptions, next: MapOptions, layers: ReadonlySet<string> | undefined) {
  const left = new Map(before.stack.map(entry => [mapTargetKey(entry.target), entry]));
  const right = new Map(after.stack.map(entry => [mapTargetKey(entry.target), entry]));
  const keys = new Set<string>();
  if (previous !== next) {
    const changedLayers = new Set<string>();
    for (const property of Object.values(collections)) {
      if (previous[property] === next[property]) continue;
      const before = new Map<string, unknown>(previous[property]?.map(layer => [layer.id, layer] as const));
      for (const layer of next[property] ?? []) if (before.get(layer.id) !== layer) changedLayers.add(layer.id);
    }
    const changed = (target: MapDrawTarget) => {
      if (target.kind === 'labels') return false;
      if (target.kind === 'source') return !layers && (sourceInputs.some(key => previous[key] !== next[key]) || previous.hiddenColorClasses?.regions !== next.hiddenColorClasses?.regions);
      if (target.kind === 'markers') return !layers && previous.markers !== next.markers;
      if (!('layerId' in target)) return false;
      if (layers && !layers.has(target.layerId)) return false;
      const key = mapTargetKey(target);
      return left.has(key) !== right.has(key) || target.kind !== 'raster' &&
        (changedLayers.has(target.layerId) || previous.hiddenColorClasses?.layers?.[target.layerId] !== next.hiddenColorClasses?.layers?.[target.layerId]);
    };
    for (const [key, entry] of [...left, ...right]) if (changed(entry.target)) keys.add(key);
    if (keys.size && (previous.labels || previous.showLabels || next.labels || next.showLabels)) keys.add(mapTargetKey({kind:'labels'}));
  }
  return {left, right, keys};
}

function reserve(frame: MapFrame, viewId: string, entry: MapStackEntry, budget: DataMotionBudget) {
  const {target, index} = entry;
  switch (target.kind) {
    case 'labels': {
      const labels = getMapLabels(frame, undefined, viewId);
      if (labels.status === 'invalid') throw Error(labels.diagnostic.message);
      budget.count(labels.value.labels.length);
      return;
    }
    case 'point': budget.count(frame.pointLayers[index]!.drawCount); return;
    case 'markers': budget.count(frame.markers.length); return;
    case 'raster': budget.count(frame.rasterLayers[index]!.tiles.length); return;
    case 'route': {
      const routes = frame.routeLayers[index]!.routes;
      budget.count(routes.length);
      for (const route of routes) {
        budget.count(0, route.path.length + (route.startMarker?.path.length ?? 0) + (route.endMarker?.path.length ?? 0));
        for (const part of route.body?.parts ?? []) budget.count(1, part.fillPath.length + part.strokePath.length);
      }
      return;
    }
    case 'tile': {
      const points = frame.tileLayers[index]!.points;
      budget.count(points.length);
      for (const item of points) budget.count(0, item.path.length);
      return;
    }
    case 'area': case 'source': {
      const features = target.kind === 'source' ? frame.baseFeatures : frame.areaLayers[index]!.features;
      budget.count(features.length);
      for (const item of features) budget.count(item.points.length, item.path.length + item.linePath.length + (item.boundaryPath?.length ?? 0));
    }
  }
}

function readDefinitions(document: Document, markup: string, budget: DataMotionBudget): Map<string, Element> {
  budget.count(0, markup.length);
  const holder = document.createElementNS(motionSvgNamespace, 'g');
  replaceMapContent(holder,markup);
  return new Map([...holder.firstElementChild?.children ?? []].map(element => [element.id, element]));
}

export function readDataMotionGlyphs(document: Document, viewId: string, frame: MapFrame, entry: MapStackEntry, scene: DataMotionScene, namespace: string, imageNamespace: string, budget: DataMotionBudget, imageAssets: Map<string, Element>): readonly DataMotionGlyph[] {
  const {target, index} = entry;
  reserve(frame, viewId, entry, budget);
  const snapshot = scene.snapshot;
  // Titles are excluded from transient SVG. The application's formatter belongs to the accepted map render.
  const options: MapOptions = {...snapshot.options, formatValue:undefined};
  const markup = serializeMapSlot(frame, entry, options, snapshot.selectedId, true, snapshot.selectedArea, viewId, namespace, imageNamespace);
  budget.count(0, markup.length);
  const holder = document.createElementNS(motionSvgNamespace, 'g');
  replaceMapContent(holder,markup);
  const slot = holder.firstElementChild;
  if (!slot) return [];
  const layerKey = target.kind in internalLayer ? internalLayer[target.kind as keyof typeof internalLayer] : undefined;
  const layer = layerKey ? slot.firstElementChild : slot;
  if (!layer) return [];

  const patterns = serializePatternDefinitions(getFrameMapPatterns(frame), namespace);
  if (patterns.status === 'invalid') throw Error(patterns.diagnostic.message);
  const definitions = readDefinitions(document, patterns.value, budget);
  if (target.kind === 'labels') {
    for (const guide of layer.querySelectorAll('[data-map-label-guide]')) definitions.set(guide.id, guide);
  }
  if (target.kind === 'point' && frame.pointLayers[index]!.hasImageSymbols) {
    const points = frame.pointLayers[index]!;
    for (let index = 0; index < points.drawCount; index++) {
      const point = getVisiblePointAt(points, index);
      if (!point || !isPreparedPointImage(point.symbol)) continue;
      const id = getPointImageGlyph(point, options.pointImages, imageNamespace)?.definitionId;
      if (!id) continue;
      let image = imageAssets.get(id);
      if (!image) {
        const resolved = resolvePointImage(options.pointImages, point.symbol);
        if (resolved.status === 'invalid') continue;
        budget.count(0, resolved.value.pngDataUrl.length + 128);
        image = document.createElementNS(motionSvgNamespace, 'image');
        image.setAttribute('id', id);
        image.setAttribute('width', '1');
        image.setAttribute('height', '1');
        image.setAttribute('preserveAspectRatio', 'none');
        image.setAttribute('href', resolved.value.pngDataUrl);
        imageAssets.set(id, image);
      }
      definitions.set(id, image);
    }
  }

  const used = new Map<string, number>(), result: DataMotionGlyph[] = [];
  const identity = identities[target.kind];
  for (const child of [...layer.children]) {
    const attribute = target.kind === 'labels' && child.hasAttribute('data-map-label-connector') ? 'data-map-label-connector' : identity;
    const id = child.getAttribute(attribute);
    if (id === null) continue;
    const part = JSON.stringify([id, child.localName, child.hasAttribute('data-region-fill'), child.hasAttribute('data-region-boundary')]);
    const count = used.get(part) ?? 0;
    used.set(part, count + 1);
    const node = document.createElementNS(motionSvgNamespace, 'g');
    node.setAttribute('data-map-motion-item', id);
    if (motionBase(target)) node.setAttribute('transform', cameraMatrix(frame));
    const content = document.createElementNS(motionSvgNamespace, 'g');
    if (layerKey) for (const name of ['opacity', 'stroke', 'stroke-width', 'stroke-dasharray']) {
      const value = layer.getAttribute(name);
      if (value !== null) content.setAttribute(name, value);
    }
    child.removeAttribute(attribute);
    child.removeAttribute('data-layer');
    child.removeAttribute('role');
    child.removeAttribute('tabindex');
    child.removeAttribute('aria-label');
    for (const title of child.querySelectorAll('title')) title.remove();
    content.append(child);
    node.append(content);
    result.push({key:part + ':' + count, node, definitions, opacity:1});
  }
  return result;
}

interface MotionInsertion {readonly parent: Element; readonly before: ChildNode | null; readonly transform?: string;}

/** Restore the prior layer's paint position for an exit track even after Core omits its slot. */
export function motionInsertion(view: MapViewTargets, entry: MapStackEntry): MotionInsertion | undefined {
  const slot = view.slots.get(mapTargetKey(entry.target));
  if (slot?.parentElement) {
    const transform = mapSlotPixelTransform(view.frame, entry.target);
    return {parent:slot.parentElement, before:slot, ...(transform === undefined ? {} : {transform})};
  }
  const legacy = !view.svg.some(svg => svg.hasAttribute('data-map-surface-run'));
  const getAnchor = (other: MapStackEntry) => {
    const element = view.slots.get(mapTargetKey(other.target));
    if (legacy || !element) return element;
    return element.parentElement ?? undefined;
  };
  const later = (other: MapStackEntry) => other.zIndex > entry.zIndex || other.zIndex === entry.zIndex && other.order > entry.order;
  const siblings = view.frame.stack.filter(other => !legacy || nativeFamily[other.target.kind] === nativeFamily[entry.target.kind]);
  const next = siblings.find(later), before = next ? getAnchor(next) ?? null : null;
  const previous = siblings.at(-1);
  const defaultParent = legacy
    ? view.geometry[0]?.querySelector(`[data-map-${nativeFamily[entry.target.kind]}]`)
    : previous && getAnchor(previous)?.parentElement;
  const parent = before?.parentElement ?? defaultParent;
  if (!parent) return;
  const transform = legacy ? mapSlotPixelTransform(view.frame, entry.target) : undefined;
  return {parent, before, ...(transform === undefined ? {} : {transform})};
}
