const number = '[-+]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:[eE][-+]?\\d+)?';
const values = new RegExp(number, 'g');
const pathTokens = new RegExp(`${number}|[A-Za-z]`, 'g');
const numericToken = new RegExp(`^${number}$`);
const finite = (value: string) => numericToken.test(value) && Number.isFinite(Number(value));
const mix = (from: number, to: number, at: number) => from * (1 - at) + to * at;
const compact = (value: number) => String(Math.round(value * 1e6) / 1e6);

type Tween = (at: number) => string;
type AttributeTween = readonly [name: string, tween: Tween];
type ElementTween = readonly [element: Element, attributes: readonly AttributeTween[]];

function vector(from: string, to: string): Tween | undefined {
  const left = from.match(values)?.map(Number) ?? [], right = to.match(values)?.map(Number) ?? [];
  if (left.length !== right.length || !left.length || !left.every(Number.isFinite) || !right.every(Number.isFinite)) return;
  const separators = to.split(values);
  if (from.replace(values, '#').replace(/[\s,]+/g, '') !== to.replace(values, '#').replace(/[\s,]+/g, '')) return;
  return at => {
    let output = separators[0]!;
    for (let index = 0; index < left.length; index++) {
      const separator = separators[index + 1] || (index + 1 < left.length ? ' ' : '');
      output += compact(mix(left[index]!, right[index]!, at)) + separator;
    }
    return output;
  };
}

function color(value: string): readonly number[] | undefined {
  if (value === 'transparent') return [0, 0, 0, 0];
  if (/^#[0-9a-f]{3,4}$/i.test(value)) value = '#' + [...value.slice(1)].map(part => part + part).join('');
  if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(value)) {
    const channels = value.slice(1).match(/../g)!.map(part => Number.parseInt(part, 16));
    return [channels[0]!, channels[1]!, channels[2]!, (channels[3] ?? 255) / 255];
  }
  const channels = value.match(/^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*(\d*(?:\.\d+)?))?\s*\)$/i);
  if (!channels) return;
  const rgba = [Number(channels[1]), Number(channels[2]), Number(channels[3]), Number(channels[4] ?? 1)];
  return rgba.every((channel, index) => channel >= 0 && channel <= (index === 3 ? 1 : 255)) ? rgba : undefined;
}

function colorTween(from: string, to: string): Tween | undefined {
  const a = color(from), b = color(to);
  if (!a || !b) return;
  // Premultiplied channels keep a transparent endpoint from introducing a dark fringe.
  return at => {
    const alpha = mix(a[3]!, b[3]!, at);
    const channels = a.slice(0, 3).map((value, index) => alpha ? compact(mix(value * a[3]!, b[index]! * b[3]!, at) / alpha) : '0');
    return `rgba(${channels.join(',')},${compact(alpha)})`;
  };
}

type XY = readonly [number, number];
interface Polyline {readonly closed: boolean; readonly vertices: readonly XY[];}

function readPolylines(path: string): readonly Polyline[] | undefined {
  const tokens = path.match(pathTokens);
  if (!tokens || path.replace(pathTokens, '').replace(/[\s,]+/g, '') !== '') return;
  const lines: Polyline[] = [];
  let index = 0;
  while (index < tokens.length) {
    if (tokens[index++] !== 'M') return;
    const vertices: XY[] = [];
    while (true) {
      const x = tokens[index++], y = tokens[index++];
      if (x === undefined || y === undefined || !finite(x) || !finite(y)) return;
      vertices.push([Number(x), Number(y)]);
      if (tokens[index] !== 'L') break;
      index++;
    }
    const closed = tokens[index] === 'Z';
    if (closed) index++;
    if (vertices.length < (closed ? 3 : 2)) return;
    lines.push({closed, vertices});
  }
  return lines;
}

function samplingPositions(line: Polyline) {
  const vertices = line.closed ? [...line.vertices, line.vertices[0]!] : line.vertices;
  const distances = [0];
  for (let index = 1; index < vertices.length; index++) {
    const a = vertices[index - 1]!, b = vertices[index]!;
    distances.push(distances[index - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = distances.at(-1)!;
  return {vertices, positions:distances.map((distance, index) => length ? distance / length : index / (distances.length - 1))};
}

function sample(line: ReturnType<typeof samplingPositions>, positions: readonly number[]): readonly XY[] {
  let segment = 1;
  return positions.map(position => {
    while (segment < line.positions.length - 1 && line.positions[segment]! < position) segment++;
    const low = line.positions[segment - 1]!, span = line.positions[segment]! - low;
    const a = line.vertices[segment - 1]!, b = line.vertices[segment]!, at = span ? (position - low) / span : 0;
    return [mix(a[0], b[0], at), mix(a[1], b[1], at)];
  });
}

function polylineTween(from: string, to: string): Tween | undefined {
  const a = readPolylines(from), b = readPolylines(to);
  if (!a || !b || a.length !== b.length || a.some((line, index) => line.closed !== b[index]!.closed)) return;
  const lines = a.map((line, index) => {
    const original = samplingPositions(line), target = samplingPositions(b[index]!);
    // Keep every original corner when the two sampled route paths have different vertex counts.
    const positions = [...new Set([...original.positions, ...target.positions])].sort((x, y) => x - y);
    if (line.closed) positions.pop();
    return {closed:line.closed, a:sample(original, positions), b:sample(target, positions)};
  });
  return at => lines.map(line => line.a.map(([x, y], index) => {
    const target = line.b[index]!;
    return `${index ? 'L' : 'M'}${compact(mix(x, target[0], at))} ${compact(mix(y, target[1], at))}`;
  }).join('') + (line.closed ? 'Z' : '')).join('');
}

const numeric = new Set(['cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'width', 'height', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dashoffset', 'stroke-miterlimit', 'font-size']);
const ignored = new Set(['aria-label', 'data-flow-source-range', 'data-map-motion-item']);
const asDefault = (name: string) => name.endsWith('opacity') ? '1' : name === 'stroke-dashoffset' ? '0' : undefined;

function ownedPaintStyle(from: string, to: string): Tween | undefined {
  const fields = (style: string) => new Map(style.split(';').filter(Boolean).map(declaration => {
    const colon = declaration.indexOf(':');
    return [declaration.slice(0, colon), declaration.slice(colon + 1)];
  }));
  const previous = fields(from), next = fields(to);
  if (previous.size !== next.size) return;
  const tweens: Array<readonly [string, Tween]> = [];
  for (const [name, a] of previous) {
    const b = next.get(name);
    if (b === undefined) return;
    let tween: Tween | undefined;
    if (a === b) tween = () => a;
    else if (name.startsWith('--nm-item-')) tween = colorTween(a, b) ?? (finite(a) && finite(b) ? at => compact(mix(Number(a), Number(b), at)) : undefined);
    if (!tween) return;
    tweens.push([name, tween]);
  }
  return at => tweens.map(([name, tween]) => `${name}:${tween(at)}`).join(';');
}

function geometry(from: string, to: string, paths: 'exact' | 'commands' | 'resample'): Tween | undefined {
  // Arc flags cannot be interpolated numerically. Matching arcs stay in the accepted scene.
  if (paths === 'exact' || /[Aa]/.test(from + to)) return;
  return vector(from, to) ?? (paths === 'resample' ? polylineTween(from, to) : undefined);
}

/** Only interpolate compatible owned presentation attributes, retaining source and cut identity. */
export function prepareDataMotionTween(from: Element, to: Element, paths: 'exact' | 'commands' | 'resample'): ((at: number) => void) | undefined {
  const operations: ElementTween[] = [];
  const localIds = (element: Element) => [...element.querySelectorAll('[id]')].map(node => node.id);
  const fromIds = localIds(from), toIds = localIds(to);
  const sameReference = (a: string, b: string) => {
    const index = fromIds.indexOf(a);
    return index >= 0 && toIds[index] === b;
  };
  function visit(left: Element, right: Element): boolean {
    if (left.localName !== right.localName || left.children.length !== right.children.length) return false;
    if (left.localName === 'title' || left.localName === 'desc') return true;
    if (left.localName === 'text' && left.textContent !== right.textContent) return false;
    const names = new Set([...left.getAttributeNames(), ...right.getAttributeNames()]);
    const attributes: AttributeTween[] = [];
    for (const name of names) {
      if (ignored.has(name) || name === 'opacity' && left.hasAttribute('data-map-motion-item')) continue;
      const a = left.getAttribute(name) ?? asDefault(name), b = right.getAttribute(name) ?? asDefault(name);
      if (a === b) continue;
      if (a === undefined || b === undefined) return false;
      if (name === 'id' && sameReference(a, b)) continue;
      if (name === 'clip-path' && a.startsWith('url(#') && b.startsWith('url(#') && sameReference(a.slice(5, -1), b.slice(5, -1))) continue;
      let tween: Tween | undefined;
      if (numeric.has(name) && finite(a) && finite(b)) tween = at => compact(mix(Number(a), Number(b), at));
      else if (name === 'transform' || name === 'stroke-dasharray') tween = vector(a, b);
      else if (name === 'fill' || name === 'stroke') tween = colorTween(a, b);
      else if (name === 'd') tween = geometry(a, b, paths);
      else if (name === 'style') tween = ownedPaintStyle(a, b);
      if (!tween) return false;
      attributes.push([name, tween]);
    }
    if (attributes.length) operations.push([left, attributes]);
    for (let index = 0; index < left.children.length; index++) if (!visit(left.children[index]!, right.children[index]!)) return false;
    return true;
  }
  if (!visit(from, to)) return;
  if (!operations.length) return unchanged;
  return at => {
    for (const [element, attributes] of operations) for (const [name, tween] of attributes) element.setAttribute(name, tween(at));
  };
}

export const unchanged = () => {};
