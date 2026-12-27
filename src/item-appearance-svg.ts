import type {MapFrame} from '@neural-maps/core';
import {getItemPaintRules, getMapItemAppearance, getMapItemPaintScene, itemPaintScope, resolveItemPaintState} from './item-appearance.js';
import type {MapItemPaintStyle, MapPaintIdentity, MapPaintKind, MapPaintState} from './item-appearance.js';
import {mapInteractionRule} from './interaction.js';
import {escapeXml} from './xml.js';

const activeStates = ['normal', 'inactive', 'hover', 'selected'] as const;
const fields = {fill: 'fill', stroke: 'stroke', strokeWidth: 'stroke-width', opacity: 'opacity', fillOpacity: 'fill-opacity', radiusScale: 'scale', labelColor: 'label-color'} as const;
const selector = '[data-map-item-paint]';
const inactive = '[data-map-item-inactive] ' + selector + ':not([data-map-item-state]):not([data-map-item-passive])';
const conditions = {normal: selector, inactive, hover: selector + '[data-map-item-state="hover"]', selected: selector + '[data-map-item-state="selected"]'};

function paintValue(state: MapPaintState, key: keyof MapItemPaintStyle, fallback: string): string {
  const name = fields[key];
  return state === 'normal' ? `var(--nm-item-normal-${name},${fallback})` : `var(--nm-item-${state}-${name},${paintValue('normal', key, fallback)})`;
}

function declarations(state: MapPaintState): string {
  const at = conditions[state];
  const fill = paintValue(state, 'fill', 'var(--nm-item-base-fill)'), stroke = paintValue(state, 'stroke', 'var(--nm-item-base-stroke)');
  const width = paintValue(state, 'strokeWidth', 'var(--nm-item-base-width)'), fillAlpha = paintValue(state, 'fillOpacity', 'var(--nm-item-base-fill-alpha,1)');
  return `${at}{opacity:calc(${paintValue(state, 'opacity', '1')}*var(--nm-item-motion-alpha,1))}`
    + `${at} [data-map-item-scaled]{transform:scale(${paintValue(state, 'radiusScale', '1')})}`
    + `${at} [data-map-item-fill]{fill:${fill};fill-opacity:${fillAlpha}}`
    + `${at} [data-map-item-line]{stroke:${paintValue(state, 'stroke', fill)};stroke-width:${width};stroke-opacity:${fillAlpha}}`
    + `${at} [data-map-item-stroke]:not([data-map-item-line]){stroke:${stroke};stroke-width:${width}}`
    + `${at} [data-map-item-image]{opacity:${fillAlpha}}`
    + `${at} [data-map-item-label]{fill:${paintValue(state, 'labelColor', 'var(--nm-item-base-label)')}}`;
}

const peripheral = ':is([data-feature],[data-area],[data-tile],[data-marker],[data-annotation])';
const peripheralInactive = `[data-map-item-dim] ${peripheral}:not([data-map-item-state]):not([data-map-item-passive]):not([data-map-item-paint])`;
export const mapItemPaintCss = activeStates.map(declarations).join('')
  + `${peripheralInactive}{opacity:calc(var(--nm-item-base-opacity,1)*var(--nm-item-dim-opacity,1))}`
  + '@media(prefers-reduced-motion:no-preference){[data-map-live-item-states] [data-map-item-paint]:not([data-cluster-motion-key]){transition:opacity 100ms linear}[data-map-live-item-states] [data-map-item-scaled]{transition:transform 100ms linear}}';

export const mapItemStyleMarkup = `<style data-map-item-style="">${mapItemPaintCss}</style>`;

export function mapItemSvgAttributes(frame: MapFrame | undefined, item: MapPaintIdentity & {readonly kind: MapPaintKind}, className?: string): string {
  const rules = getItemPaintRules(itemPaintScope(frame, item.kind, item.layerId ?? ''), item.id, className);
  if (!frame || !rules) return '';
  const variables: string[] = [];
  for (const state of activeStates) {
    const style = rules[state];
    if (style) for (const [key, value] of Object.entries(style)) variables.push(`--nm-item-${state}-${fields[key as keyof MapItemPaintStyle]}:${value}`);
  }
  const scene = getMapItemPaintScene(frame), state = resolveItemPaintState(scene, item.kind, item.layerId, item.id, item.viewId ?? 'main');
  return ' data-map-item-paint="' + item.kind + '"' + (state === 'hover' || state === 'selected' ? ' data-map-item-state="' + state + '"' : '')
    + (mapInteractionRule(scene.interaction, item).tracking ? '' : ' data-map-item-passive=""') + ` style="${escapeXml(variables.join(';'))}"`;
}

/** Shared variables retain baseline SVG paint when an option only changes one state field. */
export function baselineItemPaint(fill: string, stroke: string, width: number, fillAlpha = 1): string {
  return ` style="--nm-item-base-fill:${escapeXml(fill)};--nm-item-base-stroke:${escapeXml(stroke)};--nm-item-base-width:${width};--nm-item-base-fill-alpha:${fillAlpha}"`;
}

export function peripheralItemState(frame: MapFrame | undefined, item: MapPaintIdentity): string {
  if (!frame || getMapItemAppearance(frame)?.inactiveOpacity === undefined) return '';
  const scene = getMapItemPaintScene(frame);
  const state = resolveItemPaintState(scene,item.kind,item.layerId,item.id,item.viewId ?? 'main');
  return (state === 'selected' || state === 'hover' ? ' data-map-item-state="' + state + '"' : '')
    + (mapInteractionRule(scene.interaction,item).tracking ? '' : ' data-map-item-passive=""');
}

export function itemOpacityVariable(frame: MapFrame | undefined, opacity: number): string {
  return frame && getMapItemAppearance(frame)?.inactiveOpacity !== undefined ? '--nm-item-base-opacity:' + opacity : '';
}

export function mapItemSvgScene(frame: MapFrame): Readonly<{attributes: string; css: string}> {
  const appearance = getMapItemAppearance(frame);
  if (!appearance) return {attributes: '', css: ''};
  const inactive = getMapItemPaintScene(frame).inactive;
  // Peripheral legacy glyphs in live views use the same attributes through the mounted owner.
  const dim = appearance.inactiveOpacity;
  return {attributes: inactive ? ' data-map-item-inactive=""' + (dim === undefined ? '' : ` data-map-item-dim="" style="--nm-item-dim-opacity:${dim}"`) : '', css: mapItemStyleMarkup};
}
