import type {MapFrame} from '@neural-maps/core';
import {bindMapItemPaintScene, getMapItemAppearance, getMapItemPaintScene, mapPaintKey, nativeMapPaintSelections, prepareItemPaint, resolveItemPaintState} from './item-appearance.js';
import type {MapPaintIdentity} from './item-appearance.js';
import {mapItemPaintCss} from './item-appearance-svg.js';
import {mapInteractionRule} from './interaction.js';
import type {MapOptions} from './types.js';
import {getMapViewTargets} from './view-registry.js';

const selectors = ['[data-map-item-paint]', '[data-feature]', '[data-area]', '[data-marker]', '[data-tile]', '[data-annotation]'].join(',');
const storedSelections = new WeakMap<HTMLElement, readonly MapPaintIdentity[]>();
const observers = new WeakMap<HTMLElement, () => void>();
const empty: readonly MapPaintIdentity[] = [];

export function setMapOwnerItemSelection(root: HTMLElement, items: readonly MapPaintIdentity[]): void {
  const previous = storedSelections.get(root) ?? empty;
  if (previous.length === items.length && previous.every((item, i) => mapPaintKey(item.kind,item.layerId,item.id,item.viewId) === mapPaintKey(items[i]!.kind,items[i]!.layerId,items[i]!.id,items[i]!.viewId))) return;
  if (items.length) storedSelections.set(root, items);
  else storedSelections.delete(root);
  observers.get(root)?.();
}

interface Entry {readonly node: SVGElement; readonly item: MapPaintIdentity;}

function identity(node: SVGElement): MapPaintIdentity | undefined {
  const viewId = node.closest('[data-map-inset]')?.getAttribute('data-map-inset') ?? 'main';
  const paint = node.getAttribute('data-map-item-paint');
  if (paint === 'point' || paint === 'bubble' || paint === 'cluster' || paint === 'route') {
    const id = node.getAttribute(paint === 'route' ? 'data-route' : 'data-point');
    const layerId = node.getAttribute('data-layer') ?? undefined;
    if (id !== null) return {kind: paint, id, layerId, viewId};
  }
  const region = node.getAttribute('data-feature'), area = node.getAttribute('data-area'), tile = node.getAttribute('data-tile'), marker = node.getAttribute('data-marker'), annotation = node.getAttribute('data-annotation');
  if (region !== null) return {kind: 'region', id: region, viewId};
  if (area !== null) return {kind: 'area', id: area, viewId, layerId: node.closest('[data-area-layer]')?.getAttribute('data-area-layer') ?? undefined};
  if (tile !== null) return {kind: 'tile', id: tile, viewId, layerId: node.closest('[data-tile-layer]')?.getAttribute('data-tile-layer') ?? undefined};
  if (marker !== null) return {kind: 'marker', id: marker, viewId};
  if (annotation !== null) return {kind: 'annotation', id: annotation, viewId, layerId: node.getAttribute('data-annotation-layer') ?? undefined};
}

export function createMapItemAppearance(root: HTMLElement, invalidateBitmaps: () => void) {
  let frame: MapFrame | undefined, options: MapOptions | undefined, hover: MapPaintIdentity | undefined;
  let nativeSelection: readonly MapPaintIdentity[] = empty;
  let sheet: HTMLStyleElement | undefined;
  let scheduled: number | undefined;
  const window = root.ownerDocument.defaultView;
  let entries = new Map<string, Entry[]>();
  let activeNodes = new Set<SVGElement>();

  function prepare(next: MapFrame, nextOptions: MapOptions, selected: string | null, area: MapOptions['selectedArea']): (() => void) | undefined {
    if (!nextOptions.itemAppearance && !getMapItemAppearance(next) && !frame?.insets.some(view => getMapItemAppearance(view.frame))) return;
    return prepareItemPaint(next,nextOptions,[...nativeMapPaintSelections(next,selected,area), ...(storedSelections.get(root) ?? empty)],hover);
  }

  function syncActive() {
    if (!frame || !getMapItemAppearance(frame)) return;
    const scene = getMapItemPaintScene(frame), appearance = getMapItemAppearance(frame)!;
    const activated = new Set<SVGElement>();
    const apply = (key: string) => {
      for (const {node,item} of entries.get(key) ?? []) {
        const state = resolveItemPaintState(scene, item.kind, item.layerId, item.id, item.viewId ?? 'main');
        if (state === 'selected' || state === 'hover') {
          if (node.getAttribute('data-map-item-state') !== state) node.setAttribute('data-map-item-state', state);
          activated.add(node);
        }
      }
    };
    for (const key of scene.selection) apply(key);
    const item = scene.hover;
    if (item) apply(mapPaintKey(item.kind,item.layerId,item.id,item.viewId));
    for (const node of activeNodes) if (!activated.has(node)) node.removeAttribute('data-map-item-state');
    activeNodes = activated;
    root.toggleAttribute('data-map-item-inactive', scene.inactive);
    const dim = appearance.inactiveOpacity;
    root.toggleAttribute('data-map-item-dim', scene.inactive && dim !== undefined);
    if (dim !== undefined) root.style.setProperty('--nm-item-dim-opacity', String(dim));
    else root.style.removeProperty('--nm-item-dim-opacity');
  }

  function update() {
    if (!frame || !options || !bindMapItemPaintScene(frame, [...nativeSelection, ...storedSelections.get(root) ?? empty], hover, options)) return;
    syncActive();
    if (!['main', ...frame.insets.map(inset => inset.id)].some(id => getMapViewTargets(root, id)?.pointOutputs.some(output => output.itemPaintScene))) return;
    if (!window?.requestAnimationFrame) { invalidateBitmaps(); return; }
    if (scheduled !== undefined) return;
    scheduled = window.requestAnimationFrame(() => { scheduled = undefined; invalidateBitmaps(); });
  }

  function sync(next: MapFrame, nextOptions: MapOptions, selected: string | null, area: MapOptions['selectedArea']): void {
    frame = next;
    options = nextOptions;
    if (!getMapItemAppearance(next)) {
      if (sheet) for (const group of entries.values()) for (const {node} of group) {
        node.removeAttribute('data-map-item-state');
        node.removeAttribute('data-map-item-passive');
        node.style.removeProperty('--nm-item-base-opacity');
      }
      entries.clear();
      activeNodes.clear();
      sheet?.remove();
      sheet = undefined;
      root.removeAttribute('data-map-live-item-states');
      root.removeAttribute('data-map-item-inactive');
      root.removeAttribute('data-map-item-dim');
      root.style.removeProperty('--nm-item-dim-opacity');
      return;
    }
    entries.clear();
    activeNodes.clear();
    nativeSelection = nativeMapPaintSelections(next,selected,area);
    if (!sheet) {
      sheet = root.ownerDocument.createElement('style');
      sheet.textContent = mapItemPaintCss;
      root.prepend(sheet);
      root.setAttribute('data-map-live-item-states', '');
    }
    for (const node of root.querySelectorAll<SVGElement>(selectors)) {
      const item = identity(node);
      if (!item) continue;
      const key = mapPaintKey(item.kind,item.layerId,item.id,item.viewId);
      let group = entries.get(key);
      if (!group) { group = []; entries.set(key, group); }
      group.push({node,item});
      if (node.hasAttribute('data-map-item-state')) activeNodes.add(node);
      node.toggleAttribute('data-map-item-passive', !mapInteractionRule(options.interaction, item).tracking);
      if (!node.hasAttribute('data-map-item-paint')) node.style.setProperty('--nm-item-base-opacity', node.getAttribute('opacity') ?? '1');
    }
    syncActive();
  }

  observers.set(root, update);
  return {
    prepare,
    sync,
    setHover(item: MapPaintIdentity | undefined) { hover = item; update(); },
    destroy() { if (scheduled !== undefined) window?.cancelAnimationFrame?.(scheduled); observers.delete(root); frame = undefined; options = undefined; entries.clear(); activeNodes.clear(); sheet?.remove(); sheet = undefined; },
  };
}
