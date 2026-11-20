import {getAreaFeature, getMapFeature} from '@neural-maps/core';
import type {MapFrame, MapResult} from '@neural-maps/core';
import type {MapInteractionOptions} from './interaction.js';
import {mapInteractionRule} from './interaction.js';
import {isOwnedSnapshot} from './snapshot.js';
import type {MapOptions} from './types.js';

export type MapPaintKind = 'point' | 'bubble' | 'cluster' | 'route' | 'marker' | 'tile';
export type MapPaintState = 'normal' | 'hover' | 'selected' | 'inactive';

export interface MapItemPaintStyle {
  readonly fill?: string;
  readonly fillOpacity?: number;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  /** Overall opacity multiplier, including PNG pixels and cluster labels. */
  readonly opacity?: number;
  /** Multiplier for point, bubble and cluster glyphs. Planned radii and values stay available. */
  readonly radiusScale?: number;
  readonly labelColor?: string;
}

export interface MapItemPaint extends MapItemPaintStyle {
  readonly states?: Readonly<Partial<Record<Exclude<MapPaintState, 'normal'>, MapItemPaintStyle>>>;
}

export interface MapItemLayerAppearance {
  readonly style?: MapItemPaint;
  readonly classes?: Readonly<Record<string, MapItemPaint>>;
  /** Semantic class names assigned by original ID, also for tiles and routes without source classes. */
  readonly classNames?: Readonly<Record<string, string>>;
  readonly items?: Readonly<Record<string, MapItemPaint>>;
}

export interface MapItemAppearance {
  readonly kinds?: Readonly<Partial<Record<MapPaintKind, MapItemPaint>>>;
  readonly classes?: Readonly<Record<string, MapItemPaint>>;
  readonly markerClasses?: Readonly<Record<string, string>>;
  readonly layers?: Readonly<Record<string, MapItemLayerAppearance>>;
  /** Opacity multiplier for inactive items throughout the map. Per-item inactive styles may override it. */
  readonly inactiveOpacity?: number;
  readonly inactiveWhen?: 'hover' | 'selection' | 'both';
}

export interface MapPaintIdentity {
  readonly kind: MapPaintKind | 'region' | 'area' | 'annotation';
  readonly id: string;
  readonly layerId?: string;
  readonly viewId?: string;
}

const kinds: readonly MapPaintKind[] = ['point', 'bubble', 'cluster', 'route', 'marker', 'tile'];
const states: readonly MapPaintState[] = ['normal', 'inactive', 'hover', 'selected'];
const colorKeys = ['fill', 'stroke', 'labelColor'] as const;
const numberBounds = {fillOpacity: [0, 1], strokeWidth: [0, 32], opacity: [0, 1], radiusScale: [0.125, 4]} as const;
const keys = [...colorKeys, ...Object.keys(numberBounds)] as readonly (keyof MapItemPaintStyle)[];
const classToken = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const maxEntries = 2048;

class InvalidAppearance extends Error {
  constructor(message: string, readonly path: string) { super(message); }
}

function invalid(message: string, path: string): never { throw new InvalidAppearance(message, path); }

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))) {
    return invalid('Expected a plain item appearance object.', path);
  }
  const result: Record<string, unknown> = Object.create(null);
  const fields = Object.getOwnPropertyNames(value);
  if (fields.length > maxEntries) return invalid('Too many item appearance entries.', path);
  for (const field of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (!descriptor || !('value' in descriptor)) return invalid('Item appearance requires data properties.', path + '.' + field);
    result[field] = descriptor.value;
  }
  return result;
}

function fields(input: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(input)) if (!allowed.includes(key)) invalid('Unknown item appearance field.', path + '.' + key);
}

function number(value: unknown, limits: readonly [number, number], path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < limits[0] || value > limits[1]) {
    return invalid('Item appearance number is outside its supported bounds.', path);
  }
  return value;
}

function style(raw: unknown, path: string, allowStates: boolean): MapItemPaint {
  const input = object(raw, path);
  fields(input, allowStates ? [...keys, 'states'] : keys, path);
  const resolved: Record<string, unknown> = {};
  for (const key of colorKeys) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || (value !== 'none' && !/^#[0-9a-f]{6}$/i.test(value))) {
      return invalid('Expected a six-digit HEX color or none.', path + '.' + key);
    }
    resolved[key] = value.toLowerCase();
  }
  for (const [key, bounds] of Object.entries(numberBounds)) if (input[key] !== undefined) {
    resolved[key] = number(input[key], bounds, path + '.' + key);
  }
  if (input.states !== undefined) {
    const inputStates = object(input.states, path + '.states');
    const allowed = ['hover', 'selected', 'inactive'];
    fields(inputStates, allowed, path + '.states');
    resolved.states = Object.freeze(Object.fromEntries(Object.entries(inputStates).map(([key, value]) => [key, style(value, path + '.states.' + key, false)])));
  }
  return Object.freeze(resolved) as MapItemPaint;
}

type StyleRecord = Readonly<Record<string, MapItemPaint>>;
const emptyStyles: StyleRecord = Object.freeze(Object.create(null));
const validId = (value: string) => value.length > 0 && value.length <= 2048 && value.trim().length > 0;

interface CompiledAppearance {
  readonly options: MapItemAppearance;
  readonly scopes: Map<string, ItemPaintScope | undefined>;
}

interface ItemPaintScope {
  readonly styles: Readonly<Partial<Record<MapPaintState, MapItemPaintStyle>>> | undefined;
  readonly classes: StyleRecord;
  readonly layerClasses: StyleRecord;
  readonly items: StyleRecord;
  readonly assigned: Readonly<Record<string, string>>;
  readonly kindStyle: MapItemPaint | undefined;
  readonly layerStyle: MapItemPaint | undefined;
  readonly inactiveOpacity: number | undefined;
  readonly combinations: Map<string, Readonly<Partial<Record<MapPaintState, MapItemPaintStyle>>> | undefined>;
}

const last = new WeakMap<object, CompiledAppearance>();
const pending = new WeakMap<object, CompiledAppearance>();
const appearances = new WeakMap<MapFrame, CompiledAppearance>();

export function validateMapItemAppearance(options: MapOptions): MapResult<CompiledAppearance | undefined> {
  const path = 'options.itemAppearance';
  pending.delete(options);
  try {
    const descriptor = Object.getOwnPropertyDescriptor(options, 'itemAppearance');
    if (!descriptor) return {status: 'ok', value: undefined};
    if (!('value' in descriptor)) return invalid('Expected an own item appearance data property.', path);
    if (descriptor.value === undefined) return {status: 'ok', value: undefined};
    const prior = last.get(descriptor.value);
    if (prior) { pending.set(options, prior); return {status: 'ok', value: prior}; }
    const input = object(descriptor.value, path);
    fields(input, ['kinds', 'classes', 'markerClasses', 'layers', 'inactiveOpacity', 'inactiveWhen'], path);
    let total = 0;
    const table = <T>(raw: unknown, tablePath: string, check: (id: string) => boolean, read: (value: unknown, path: string) => T): Readonly<Record<string, T>> => {
      const out: Record<string, T> = Object.create(null);
      if (raw !== undefined) for (const [id, value] of Object.entries(object(raw, tablePath))) {
        if (!check(id) || ++total > maxEntries) return invalid('Item appearance has an invalid identifier or exceeds its entry budget.', tablePath);
        out[id] = read(value, tablePath + '.' + id);
      }
      return Object.freeze(out);
    };
    const paint = (raw: unknown, stylePath: string) => style(raw, stylePath, true);
    const classes = (raw: unknown, classesPath: string) => table(raw, classesPath, id => classToken.test(id), paint);
    const names = (raw: unknown, namesPath: string) => table(raw, namesPath, validId, (value, namePath) => {
      if (typeof value !== 'string' || value.length > 256 || value.split(' ').length > 8 || !value.split(' ').every(name => classToken.test(name))) return invalid('Expected up to eight bounded semantic class names.', namePath);
      return value;
    });
    const inactiveWhen = input.inactiveWhen ?? 'both';
    if (inactiveWhen !== 'hover' && inactiveWhen !== 'selection' && inactiveWhen !== 'both') return invalid('Expected hover, selection or both.', path + '.inactiveWhen');
    const resolved: MapItemAppearance = Object.freeze({
      kinds: table(input.kinds, path + '.kinds', id => kinds.includes(id as MapPaintKind), paint),
      classes: classes(input.classes, path + '.classes'),
      markerClasses: names(input.markerClasses, path + '.markerClasses'),
      layers: table(input.layers, path + '.layers', validId, (raw, layerPath) => {
        const layer = object(raw, layerPath);
        fields(layer, ['style', 'classes', 'classNames', 'items'], layerPath);
        return Object.freeze({style: layer.style === undefined ? undefined : paint(layer.style, layerPath + '.style'), classes: classes(layer.classes, layerPath + '.classes'), classNames: names(layer.classNames, layerPath + '.classNames'), items: table(layer.items, layerPath + '.items', validId, paint)});
      }),
      inactiveOpacity: input.inactiveOpacity === undefined ? undefined : number(input.inactiveOpacity, [0, 1], path + '.inactiveOpacity'),
      inactiveWhen,
    });
    const value = {options: resolved, scopes: new Map()};
    if (isOwnedSnapshot(descriptor.value)) last.set(descriptor.value, value);
    pending.set(options, value);
    return {status: 'ok', value};
  } catch (error) {
    return {status: 'invalid', diagnostic: {code: 'INVALID_MAP_ITEM_APPEARANCE', message: error instanceof InvalidAppearance ? error.message : 'Unable to read item appearance.', path: error instanceof InvalidAppearance ? error.path : path}};
  }
}

export function bindMapItemAppearance(frame: MapFrame, options: MapOptions): void {
  const checked = pending.get(options) ?? validateMapItemAppearance(options);
  const compiled = 'options' in checked ? checked : checked.status === 'ok' ? checked.value : undefined;
  for (const view of [frame, ...frame.insets.map(inset => inset.frame)]) {
    if (compiled) appearances.set(view, compiled);
    else appearances.delete(view);
  }
}

export function getMapItemAppearance(frame: MapFrame): MapItemAppearance | undefined { return appearances.get(frame)?.options; }

const hasEntries = (table: StyleRecord) => Object.keys(table).length > 0;
type StateRules = Readonly<Partial<Record<MapPaintState, MapItemPaintStyle>>>;

function mergeStyles(rules: readonly MapItemPaint[], inactiveOpacity: number | undefined): StateRules | undefined {
  if (!rules.length && inactiveOpacity === undefined) return;
  const normal: Record<string, unknown> = {};
  for (const rule of rules) for (const key of keys) if (rule[key] !== undefined) normal[key] = rule[key];
  const result: Partial<Record<MapPaintState, MapItemPaintStyle>> = {};
  if (Object.keys(normal).length) result.normal = Object.freeze(normal);
  for (const state of states.slice(1) as readonly Exclude<MapPaintState, 'normal'>[]) {
    const base = state === 'inactive' && inactiveOpacity !== undefined ? {opacity: inactiveOpacity * ((normal.opacity as number | undefined) ?? 1)} : undefined;
    const overrides = Object.assign({}, base, ...rules.map(rule => rule.states?.[state]));
    if (Object.keys(overrides).length) result[state] = Object.freeze({...normal, ...overrides});
  }
  return Object.keys(result).length ? Object.freeze(result) : undefined;
}

export function itemPaintScope(frame: MapFrame | undefined, kind: MapPaintKind, layerId: string): ItemPaintScope | undefined {
  const compiled = frame && appearances.get(frame);
  if (!compiled) return;
  const key = kind + '\0' + layerId;
  if (compiled.scopes.has(key)) return compiled.scopes.get(key);
  const options = compiled.options, layer = options.layers?.[layerId], kindStyle = options.kinds?.[kind], layerStyle = layer?.style;
  const baseline = [kindStyle, layerStyle].filter((entry): entry is MapItemPaint => entry !== undefined);
  const classes = options.classes ?? emptyStyles, layerClasses = layer?.classes ?? emptyStyles, items = layer?.items ?? emptyStyles;
  const assigned = (kind === 'marker' ? options.markerClasses : layer?.classNames) ?? Object.create(null);
  const inactiveOpacity = options.inactiveOpacity;
  const scope = baseline.length || inactiveOpacity !== undefined || hasEntries(classes) || hasEntries(layerClasses) || hasEntries(items)
    ? {styles: mergeStyles(baseline, inactiveOpacity), classes, layerClasses, items, assigned, kindStyle, layerStyle, inactiveOpacity, combinations: new Map()}
    : undefined;
  if (compiled.scopes.size < maxEntries) compiled.scopes.set(key, scope);
  return scope;
}

export function getItemPaintRules(scope: ItemPaintScope | undefined, id: string, className?: string): StateRules | undefined {
  if (!scope) return;
  const item = scope.items[id];
  className = itemClassNames(scope.assigned[id], className);
  if (!item && !className) return scope.styles;
  const key = (className ?? '') + '\0' + (item ? id : '');
  if (scope.combinations.has(key)) return scope.combinations.get(key);
  const classes = className?.split(' ').map(token => token.startsWith('nm-style-') ? token.slice(9) : token) ?? [];
  const rules = [scope.kindStyle, ...classes.map(token => scope.classes[token]), scope.layerStyle, ...classes.map(token => scope.layerClasses[token]), item].filter((rule): rule is MapItemPaint => rule !== undefined);
  const found = mergeStyles(rules, scope.inactiveOpacity);
  if (scope.combinations.size < maxEntries) scope.combinations.set(key, found);
  return found;
}

function itemClassNames(assigned: string | undefined, source: string | undefined): string | undefined {
  return assigned && source ? source + ' ' + assigned : assigned ?? source;
}

export function getMapItemClassNames(frame: MapFrame | undefined, kind: MapPaintKind, layerId: string | undefined, id: string, source?: string): string | undefined {
  const appearance = frame && getMapItemAppearance(frame);
  if (!appearance) return source;
  const assigned = kind === 'marker' ? appearance.markerClasses?.[id] : layerId ? appearance.layers?.[layerId]?.classNames?.[id] : undefined;
  const styles = itemClassNames(assigned, source)?.split(' ').filter(name => classToken.test(name) && !name.startsWith('nm-style-')).map(name => 'nm-style-' + name) ?? [];
  const tokens = new Set([...(source?.split(' ') ?? []), ...styles]);
  return tokens.size ? [...tokens].join(' ') : undefined;
}

export interface MapItemPaintScene {
  readonly selection: ReadonlySet<string>;
  readonly hover: MapPaintIdentity | undefined;
  readonly inactive: boolean;
  readonly interaction: MapInteractionOptions | undefined;
}

const sceneByFrame = new WeakMap<MapFrame, MapItemPaintScene>();
const stableScenes = new WeakMap<MapItemPaintScene, MapItemPaintScene>();
const exporting = new WeakSet<MapFrame>();
const emptySelection: ReadonlySet<string> = new Set();
const noScene: MapItemPaintScene = {selection: emptySelection, hover: undefined, inactive: false, interaction: undefined};
export const mapPaintKey = (kind: MapPaintIdentity['kind'], layer: string | undefined, id: string, view?: string) => JSON.stringify([kind, layer ?? '', id, kind === 'cluster' ? view ?? 'main' : '']);

export function nativeMapPaintSelections(frame: MapFrame, selected: string | null | undefined, area: MapOptions['selectedArea']): readonly MapPaintIdentity[] {
  const items: MapPaintIdentity[] = [];
  if (selected && getMapFeature(frame,selected)?.bounds) items.push({kind:'region',id:selected});
  if (area && getAreaFeature(frame,area.layerId,area.featureId)?.feature.bounds) items.push({kind:'area',layerId:area.layerId,id:area.featureId});
  return items;
}

export function prepareItemPaint(frame: MapFrame, options: MapOptions, selected: readonly MapPaintIdentity[], hover: MapPaintIdentity | undefined): () => void {
  const views = [frame, ...frame.insets.map(inset => inset.frame)];
  const previous = views.map(view => ({appearance:appearances.get(view),scene:sceneByFrame.get(view)}));
  bindMapItemAppearance(frame, options);
  bindMapItemPaintScene(frame, selected, hover, options);
  const prepared = views.map(view => ({appearance:appearances.get(view),scene:sceneByFrame.get(view)}));
  return () => {
    for (const [index, view] of views.entries()) {
      const before = previous[index]!, candidate = prepared[index]!;
      if (appearances.get(view) === candidate.appearance && sceneByFrame.get(view) === candidate.scene) {
        if (before.appearance) appearances.set(view,before.appearance);
        else appearances.delete(view);
        if (before.scene) sceneByFrame.set(view,before.scene);
        else sceneByFrame.delete(view);
      }
    }
  };
}

export function bindMapItemPaintScene(frame: MapFrame, selection: readonly MapPaintIdentity[], hover: MapPaintIdentity | undefined, options: MapOptions): boolean {
  const look = getMapItemAppearance(frame);
  if (!look) return false;
  const previous = sceneByFrame.get(frame);
  const selected = selection.filter(item => mapInteractionRule(options.interaction, item).selection);
  const visibleHover = hover && mapInteractionRule(options.interaction, hover).hover ? hover : undefined;
  const active = look.inactiveWhen === 'hover' ? !!visibleHover : look.inactiveWhen === 'selection' ? selected.length > 0 : !!visibleHover || selected.length > 0;
  const selectedKeys = selected.length ? new Set(selected.map(item => mapPaintKey(item.kind, item.layerId, item.id, item.viewId))) : emptySelection;
  const hoverKey = (item: MapPaintIdentity | undefined) => item && mapPaintKey(item.kind, item.layerId, item.id, item.viewId) + ':' + item.viewId;
  if (previous && previous.interaction === options.interaction && hoverKey(previous.hover) === hoverKey(visibleHover) && previous.inactive === active && previous.selection.size === selectedKeys.size && [...previous.selection].every(key => selectedKeys.has(key))) return false;
  const scene = {selection: selectedKeys, hover: visibleHover, inactive: active, interaction: options.interaction};
  for (const view of [frame, ...frame.insets.map(inset => inset.frame)]) sceneByFrame.set(view, scene);
  return true;
}

export function getMapItemPaintScene(frame: MapFrame): MapItemPaintScene {
  return exporting.has(frame) ? getStableItemPaintScene(frame) : sceneByFrame.get(frame) ?? noScene;
}

export function getStableItemPaintScene(frame: MapFrame): MapItemPaintScene {
  const scene = sceneByFrame.get(frame) ?? noScene;
  if (!scene.hover) return scene;
  let value = stableScenes.get(scene);
  if (!value) {
    value = {...scene, hover: undefined, inactive: getMapItemAppearance(frame)?.inactiveWhen !== 'hover' && scene.selection.size > 0};
    stableScenes.set(scene, value);
  }
  return value;
}

export function withStableItemPaint<T>(frame: MapFrame, serialize: () => T): T {
  const owned = [frame, ...frame.insets.map(inset => inset.frame)].filter(view => !exporting.has(view));
  for (const view of owned) exporting.add(view);
  try { return serialize(); }
  finally { for (const view of owned) exporting.delete(view); }
}

export function resolveItemPaintState(scene: MapItemPaintScene, kind: MapPaintIdentity['kind'], layerId: string | undefined, id: string, viewId: string): MapPaintState {
  if (scene.selection.size && scene.selection.has(mapPaintKey(kind, layerId, id, viewId))) return 'selected';
  if (scene.hover?.kind === kind && scene.hover.layerId === layerId && scene.hover.id === id && scene.hover.viewId === viewId) return 'hover';
  return scene.inactive && mapInteractionRule(scene.interaction, {kind, layerId}).tracking ? 'inactive' : 'normal';
}

export function getItemPaintStyle(scope: ItemPaintScope | undefined, scene: MapItemPaintScene, kind: MapPaintKind, layerId: string, id: string, viewId: string, className?: string): MapItemPaintStyle | undefined {
  const rules = getItemPaintRules(scope, id, className);
  if (!rules) return;
  if (!rules.inactive && !rules.hover && !rules.selected) return rules.normal;
  return rules[resolveItemPaintState(scene, kind, layerId, id, viewId)] ?? rules.normal;
}

/** Baseline visual overrides for conventional SSR renderers sharing this accepted frame. */
export function getMapItemNormalStyle(frame: MapFrame, kind: MapPaintKind, layerId: string, id: string, className?: string): MapItemPaintStyle | undefined {
  return getItemPaintRules(itemPaintScope(frame, kind, layerId), id, className)?.normal;
}
