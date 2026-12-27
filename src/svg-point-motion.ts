import {replaceMapContent} from './render-fragment.js';
import {visitPointLayer} from '@neural-maps/core';
import type {MapFrame} from '@neural-maps/core';
import {getMapItemAppearance} from './item-appearance.js';
import {getFrameMapPatterns} from './patterns.js';
import {checkVectorPoints} from './svg-budget.js';
import {circlePointMarkup} from './svg.js';
import {escapeXml} from './xml.js';

const svgNamespace = 'http://www.w3.org/2000/svg';
type PointNodes = ReadonlyMap<string, Element>;

/** Prepares a camera-only patch while the accepted SVG remains intact. */
export function createSvgPointMotion(drawing: HTMLElement) {
  const accepted = new WeakMap<Element, PointNodes>();

  return function prepare(frame: MapFrame): (() => void) | undefined {
    if (frame.markers.length || !frame.pointLayers.length || getFrameMapPatterns(frame).enabled || getMapItemAppearance(frame)) return;
    checkVectorPoints(frame.pointLayers.reduce((total, layer) => total + layer.drawCount, 0));
    const container = drawing.querySelector('[data-map-points]');
    if (!container || container.children.length !== frame.pointLayers.length + 1) return;
    const patches: (() => void)[] = [];
    let characters = 0;

    for (const [index, layer] of frame.pointLayers.entries()) {
      if (layer.clustered) return;
      const group = container.children[index + 1]!;
      if (group.getAttribute('data-map-slot-layer') !== layer.id) return;
      let mounted = accepted.get(group);
      if (!mounted) {
        const nodes = new Map<string, Element>();
        for (const node of group.children) {
          const id = node.getAttribute('data-point');
          if (id === null || nodes.has(id)) return;
          nodes.set(id, node);
        }
        mounted = nodes;
      }
      const points: {id: string; transform: string; node: Element | undefined; fresh: boolean}[] = [];
      const fragments: string[] = [];
      const layerId = escapeXml(layer.id);
      let supported = true;
      visitPointLayer(layer, (x, y, radius, color, opacity, stroke, strokeWidth, _count, symbol, _rotation, id, name, value, _colorValue, presentation) => {
        if (!radius || !supported) return;
        // This upper bound keeps the retained SVG within the ordinary fragment budget.
        characters += 600 + layerId.length + 6 * (id!.length + 2 * name!.length + (presentation?.className?.length ?? 0));
        if (symbol !== 'circle' || characters > 32_000_000) {
          supported = false;
          return;
        }
        const transform = `translate(${x},${y})`;
        const node = mounted.get(id!);
        points.push({id: id!, transform, node, fresh: !node});
        if (!node) fragments.push(circlePointMarkup(layerId, id!, name!, value ?? null, transform, radius, color, opacity, stroke, strokeWidth, presentation?.className));
      });
      if (!supported) return;

      if (fragments.length) {
        const holder = drawing.ownerDocument.createElementNS(svgNamespace, 'g');
        replaceMapContent(holder,fragments.join(''));
        let node = holder.firstElementChild;
        for (const point of points) {
          if (!point.fresh) continue;
          point.node = node!;
          node = node!.nextElementSibling;
        }
      }

      patches.push(() => {
        const retained = new Map<string, Element>();
        // Core emits visible points in source order, so retained nodes stay in place.
        let anchor = group.lastChild;
        for (let i = points.length - 1; i >= 0; i--) {
          const {id, transform, node, fresh} = points[i]!;
          if (fresh) group.insertBefore(node!, anchor);
          else node!.setAttribute('transform', transform);
          anchor = node!;
          retained.set(id, node!);
        }
        for (const [id, node] of mounted) if (!retained.has(id)) node.remove();
        accepted.set(group, retained);
      });
    }
    return () => { for (const patch of patches) patch(); };
  };
}
