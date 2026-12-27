import {stylePriority} from './style-priority.js';
import {getMapView} from '@neural-maps/core';
import type {MapDiagnostic, MapResult, MapStackEntry} from '@neural-maps/core';
import {resolveMapMotionEasing} from './motion.js';
import type {MapMotionOptions, MapMotionScheduler} from './motion.js';
import {changedMotionEntries, motionInsertion, motionSvgNamespace, readDataMotionGlyphs, sameMotionViews} from './data-motion-scene.js';
import type {DataMotionBudget, DataMotionGlyph, DataMotionScene} from './data-motion-scene.js';
import {prepareDataMotionTween, unchanged} from './data-motion-tween.js';
import type {MapController} from './types.js';
import {getMapViewTargets} from './view-registry.js';

export type MapDataMotionReason = 'initial' | 'running' | 'complete' | 'cancelled' | 'destroyed' | 'source-changed' | 'incompatible-view' | 'reduced-motion' | 'scheduler-unavailable' | 'budget' | 'render-failed';

export interface MapDataMotionState {
  readonly reason: MapDataMotionReason;
  readonly active: boolean;
  readonly destroyed: boolean;
  readonly progress: number;
  readonly glyphs: number;
  readonly diagnostic?: MapDiagnostic;
}

export interface MapDataMotionOptions extends Pick<MapMotionOptions, 'duration' | 'easing' | 'maxFrames' | 'reducedMotion' | 'scheduler' | 'getMedia'> {
  /** Limit animation to original layer identities. Omit for all map content. */
  readonly layers?: readonly string[];
  /** Combined previous/current primitive work across the main view and insets. */
  readonly maxPrimitives?: number;
  readonly maxCharacters?: number;
  readonly onState?: (state: MapDataMotionState) => void;
}

export interface MapDataMotion {
  getState(): MapDataMotionState;
  cancel(): void;
  destroy(): void;
}

interface Track {
  readonly glyph: DataMotionGlyph;
  readonly from: number;
  readonly to: number;
  readonly tween: (at: number) => void;
}
interface Group {
  readonly viewId: string;
  readonly slot: string;
  readonly entry: MapStackEntry;
  readonly tracks: readonly Track[];
  readonly overlay: SVGGElement;
  readonly position: NonNullable<ReturnType<typeof motionInsertion>>;
}
interface Lease {
  readonly node: SVGElement | HTMLCanvasElement;
  readonly property: 'opacity' | 'visibility';
  readonly hidden: '0' | 'hidden';
  readonly value: string;
  readonly priority: string;
}
interface Run {
  readonly groups: ReadonlyMap<string, Group>;
  readonly leases: readonly Lease[];
  readonly definitions: SVGDefsElement;
  readonly definitionHost: SVGSVGElement;
  readonly glyphs: number;
  readonly start: number;
  time: number;
  frames: number;
  handle?: number;
}

const optionsKeys = ['duration', 'easing', 'maxFrames', 'reducedMotion', 'scheduler', 'getMedia', 'layers', 'maxPrimitives', 'maxCharacters', 'onState'];
const owners = new WeakSet<MapController>();
const groupKey = (view: string, slot: string) => JSON.stringify([view, slot]);
let nextOwner = 0;

class MotionBudgetExceeded extends Error {}

function readFields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || ![null, Object.prototype].includes(Object.getPrototypeOf(input))) throw TypeError('Expected plain motion options.');
  const fields: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const property = Object.getOwnPropertyDescriptor(input, key)!;
    if (typeof key !== 'string' || !allowed.includes(key) || !('value' in property)) throw TypeError('Motion options require known own data fields.');
    fields[key] = property.value;
  }
  return fields;
}

function layerIds(input: unknown): ReadonlySet<string> | undefined {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length > 4096) throw TypeError('Expected a bounded list of original layer IDs.');
  const output = new Set<string>();
  for (let index = 0; index < input.length; index++) {
    const property = Object.getOwnPropertyDescriptor(input, index);
    const id = property && 'value' in property ? property.value : undefined;
    if (typeof id !== 'string' || !id || id.length > 2048 || output.has(id)) throw TypeError('Expected unique, nonempty, original layer IDs.');
    output.add(id);
  }
  return output;
}

function tracksFor(previous: readonly DataMotionGlyph[], target: readonly DataMotionGlyph[], kind: MapStackEntry['target']['kind']): readonly Track[] {
  const old = new Map<string, DataMotionGlyph[]>();
  for (const glyph of previous) {
    const candidates = old.get(glyph.key);
    if (candidates) candidates.push(glyph);
    else old.set(glyph.key, [glyph]);
  }
  const entering: Track[] = [];
  const mode = kind === 'route' ? 'resample' : kind === 'source' || kind === 'area' ? 'exact' : 'commands';
  for (const next of target) {
    let accepted = false;
    const candidates = old.get(next.key);
    if (candidates) for (let index = candidates.length - 1; index >= 0; index--) {
      const glyph = candidates[index]!;
      const tween = prepareDataMotionTween(glyph.node, next.node, mode);
      if (!tween) continue;
      candidates.splice(index, 1);
      entering.push({glyph, from:glyph.opacity, to:1, tween});
      accepted = true;
      break;
    }
    if (!accepted) entering.push({glyph:next, from:0, to:1, tween:unchanged});
  }
  const exiting = [...old.values()].flatMap(items => items.map(glyph => ({glyph, from:glyph.opacity, to:0, tween:unchanged})));
  return [...exiting, ...entering];
}

/** Optional presentation motion following accepted data and layer visibility transactions. */
export function createMapDataMotion(map: MapController, input: MapDataMotionOptions = {}): MapResult<MapDataMotion> {
  const invalid = (message: string): MapResult<never> => ({status:'invalid', diagnostic:{code:'INVALID_DATA_MOTION', message, path:'dataMotion'}});
  if (map.isDestroyed() || owners.has(map)) return invalid('Expected a live map without another data-motion owner.');
  const root = map.getElement(), document = root.ownerDocument, window = document.defaultView;
  if (!window) return invalid('Expected a map with an owning window.');

  let options: MapDataMotionOptions, selected: ReadonlySet<string> | undefined, scheduler: MapMotionScheduler | undefined;
  try {
    options = readFields(input, optionsKeys) as MapDataMotionOptions;
    selected = layerIds(options.layers);
    if (options.scheduler !== undefined) {
      const methods = readFields(options.scheduler, ['now', 'request', 'cancel']) as unknown as MapMotionScheduler;
      if (typeof methods.now !== 'function' || typeof methods.request !== 'function' || typeof methods.cancel !== 'function') return invalid('Expected a complete animation scheduler.');
      scheduler = {now:methods.now.bind(options.scheduler), request:methods.request.bind(options.scheduler), cancel:methods.cancel.bind(options.scheduler)};
    } else if (typeof window.requestAnimationFrame === 'function' && typeof window.cancelAnimationFrame === 'function') {
      scheduler = {now:() => window.performance.now(), request:callback => window.requestAnimationFrame(() => callback(window.performance.now())), cancel:handle => window.cancelAnimationFrame(handle)};
    }
  } catch (error) {return invalid(error instanceof Error ? error.message : 'Invalid motion options.');}

  const duration = options.duration ?? 260, primitiveLimit = options.maxPrimitives ?? 2400, characterLimit = options.maxCharacters ?? 1_500_000;
  const frameLimit = options.maxFrames ?? 1200, preference = options.reducedMotion ?? 'respect', easing = resolveMapMotionEasing(options.easing ?? 'linear');
  if (!Number.isFinite(duration) || duration < 0 || duration > 10_000 || !easing ||
      !Number.isInteger(primitiveLimit) || primitiveLimit < 1 || primitiveLimit > 16_000 ||
      !Number.isInteger(characterLimit) || characterLimit < 1024 || characterLimit > 8_000_000 ||
      !Number.isInteger(frameLimit) || frameLimit < 1 || frameLimit > 10_000 ||
      !['always', 'never', 'respect'].includes(preference) || options.getMedia !== undefined && typeof options.getMedia !== 'function' ||
      options.onState !== undefined && typeof options.onState !== 'function') return invalid('Expected a valid easing, reduced-motion policy, callbacks and bounded work.');

  const namespace = 'nm-data-motion-' + ++nextOwner;
  const capture = (): DataMotionScene => {
    const snapshot = map.captureState();
    return {snapshot, frame:map.getFrame(), images:snapshot.options.pointImages?.getState().revision};
  };
  let previous = capture(), active: Run | undefined, destroyed = false, serial = 0;
  let state: MapDataMotionState = Object.freeze({reason:'initial', active:false, destroyed:false, progress:1, glyphs:0});
  const remove: Array<() => void> = [];
  const updateState = (reason: MapDataMotionReason, progress = 1, diagnostic?: MapDiagnostic) => {
    state = Object.freeze({reason, active:!!active, destroyed, progress, glyphs:active?.glyphs ?? 0, ...(diagnostic ? {diagnostic} : {})});
    try {options.onState?.(state);} catch {/* Observers cannot interrupt presentation cleanup. */}
  };

  function cleanup() {
    const run = active;
    active = undefined;
    if (!run) return;
    if (run.handle !== undefined) try {scheduler?.cancel(run.handle);} catch {/* Ignore scheduler cleanup failures. */}
    for (const group of run.groups.values()) group.overlay.remove();
    run.definitions.remove();
    for (const lease of run.leases) {
      const style = lease.node.style;
      if (style.getPropertyValue(lease.property) !== lease.hidden || stylePriority(style, lease.property) === '') continue;
      if (lease.value) style.setProperty(lease.property, lease.value, lease.priority);
      else style.removeProperty(lease.property);
    }
  }

  function end(reason: MapDataMotionReason, error?: unknown) {
    cleanup();
    updateState(reason, 1, error === undefined ? undefined : Object.freeze({
      code:reason === 'budget' ? 'DATA_MOTION_BUDGET' : 'DATA_MOTION_FAILED',
      message:error instanceof Error ? error.message : 'The presentation transition failed.',
      path:'dataMotion',
    }));
  }

  const media = preference === 'respect' ? (() => {
    try {return options.getMedia?.('(prefers-reduced-motion: reduce)') ?? window.matchMedia?.('(prefers-reduced-motion: reduce)');}
    catch {return undefined;}
  })() : undefined;
  if (media && typeof media.matches !== 'boolean') return invalid('Expected a valid reduced-motion query.');
  const reduced = () => preference === 'always' || !!media?.matches;

  function stage(before: DataMotionScene, next: DataMotionScene, time: number): Run | undefined {
    const definitionHost = getMapViewTargets(root)?.svg[0];
    if (!definitionHost) return;
    const definitions = document.createElementNS(motionSvgNamespace, 'defs');
    const installed = new Set<string>(), imageAssets = new Map<string, Element>();
    const groups = new Map<string, Group>(), leases = new Map<Element, Lease>();
    let primitives = 0, characters = 0, glyphs = 0, changed = false;
    const bound = (primitives: number, characters: number) => {
      if (primitives > primitiveLimit || characters > characterLimit) throw new MotionBudgetExceeded('The accepted update exceeds its data-animation work budget.');
    };
    const budget: DataMotionBudget = {count(count, text = 0) {bound(primitives += count, characters += text);}};
    function lease(node: SVGElement | HTMLCanvasElement, property: Lease['property'], hidden: Lease['hidden']) {
      if (leases.has(node)) return;
      const original = active?.leases.find(lease => lease.node === node && lease.property === property);
      const style = node.style;
      leases.set(node, original ?? {node, property, hidden, value:style.getPropertyValue(property) || '', priority:stylePriority(style, property) || ''});
    }

    for (const viewId of ['main', ...next.frame.insets.map(inset => inset.id)]) {
      const from = getMapView(before.frame, viewId)!, view = getMapViewTargets(root, viewId);
      if (!view || view.frame !== getMapView(next.frame, viewId)) throw Error('The accepted frame and its presentation slot disagree.');
      const {keys, left, right} = changedMotionEntries(from, view.frame, before.snapshot.options, next.snapshot.options, selected);
      if (keys.size) changed = true;
      for (const group of active?.groups.values() ?? []) if (group.viewId === viewId && group.tracks.some(track => track.glyph.opacity > 0 && (track.from !== track.to || track.tween !== unchanged))) {
        // Keep the currently displayed pose for rapid reversals, including layers already fading out.
        keys.add(group.slot);
      }

      // Replace complete accepted bitmap cohorts so unrelated native glyphs remain visible.
      for (const output of view.pointOutputs) {
        const cohort = output.layerIds.map(id => JSON.stringify(['point', id]));
        if (cohort.some(key => keys.has(key))) {
          for (const key of cohort) keys.add(key);
          lease(output.canvas, 'visibility', 'hidden');
        }
      }
      for (const slot of keys) {
        const key = groupKey(viewId, slot), current = active?.groups.get(key);
        const oldEntry = left.get(slot), entry = right.get(slot), placement = entry ?? oldEntry ?? current?.entry;
        if (!placement) continue;
        const position = motionInsertion(view, placement);
        if (!position) continue;
        const prior = current ? current.tracks.filter(track => track.glyph.opacity > 0).map(({glyph}) => {
          budget.count(1, glyph.node.outerHTML.length);
          return {...glyph, node:glyph.node.cloneNode(true) as SVGGElement};
        }) : oldEntry ? readDataMotionGlyphs(document, viewId, from, oldEntry, before, namespace + '-' + ++serial, namespace, budget, imageAssets) : [];
        const target = entry ? readDataMotionGlyphs(document, viewId, view.frame, entry, next, namespace + '-' + ++serial, namespace, budget, imageAssets) : [];
        const tracks = tracksFor(prior, target, placement.target.kind);
        if (!tracks.length) continue;
        glyphs += tracks.length;
        bound(glyphs, characters);
        const overlay = document.createElementNS(motionSvgNamespace, 'g');
        overlay.setAttribute('data-map-data-motion', placement.target.kind);
        if ('layerId' in placement.target) overlay.setAttribute('data-map-data-motion-layer', placement.target.layerId);
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.setProperty('pointer-events', 'none', 'important');
        if (position.transform) overlay.setAttribute('transform', position.transform);
        for (const {glyph} of tracks) {
          overlay.append(glyph.node);
          for (const [id, node] of glyph.definitions) if (!installed.has(id)) {
            budget.count(0, node.outerHTML.length);
            definitions.append(node.cloneNode(true));
            installed.add(id);
          }
        }
        const native = view.slots.get(slot);
        if (native) lease(native, 'opacity', '0');
        groups.set(key, {viewId, slot, entry:placement, tracks, overlay, position});
      }
    }
    if (!changed || ![...groups.values()].some(group => group.tracks.some(track => track.from !== track.to || track.tween !== unchanged))) return;
    return {groups, leases:[...leases.values()], definitions, definitionHost, glyphs, start:time, time, frames:0};
  }

  function paint(run: Run, at: number) {
    for (const {tracks} of run.groups.values()) for (const track of tracks) {
      const {glyph} = track;
      glyph.opacity = track.from * (1 - at) + track.to * at;
      glyph.node.setAttribute('opacity', String(glyph.opacity));
      if (at > 0) track.tween(at);
    }
  }

  function schedule(run: Run) {
    if (!scheduler || active !== run) return;
    let synchronous = true, called = false;
    const handle = scheduler.request(time => {
      if (synchronous) {called = true; return;}
      if (active !== run) return;
      delete run.handle;
      try {
        if (!Number.isFinite(time) || time < run.time) throw Error('Animation requires a finite, monotonic clock.');
        if (++run.frames > frameLimit) throw new MotionBudgetExceeded('Animation exceeded its frame budget.');
        if (reduced()) {end('reduced-motion'); return;}
        run.time = time;
        const progress = Math.min(1, (time - run.start) / duration);
        if (progress === 1) {end('complete'); return;}
        const at = progress ? easing!(progress) : 0;
        if (!Number.isFinite(at) || at < 0 || at > 1) throw Error('Easing must produce a finite value in [0,1].');
        if (active !== run) return;
        paint(run, at);
        updateState('running', progress);
        schedule(run);
      } catch (error) {if (active === run) end(error instanceof MotionBudgetExceeded ? 'budget' : 'render-failed', error);}
    });
    synchronous = false;
    if (called || !Number.isInteger(handle) || handle < 0) throw Error('Animation requires asynchronous frame requests and valid handles.');
    if (active === run) run.handle = handle;
    else scheduler.cancel(handle);
  }

  function render() {
    if (destroyed) return;
    const next = capture(), before = previous;
    previous = next;
    if (next.frame === before.frame && next.images === before.images) return;
    if (before.snapshot.data !== next.snapshot.data) {end('source-changed'); return;}
    if (!sameMotionViews(before, next)) {end('incompatible-view'); return;}
    if (before.snapshot.options === next.snapshot.options) {
      if (active) end('cancelled');
      return;
    }
    try {
      if (duration === 0 || reduced()) {end('reduced-motion'); return;}
      if (!scheduler) {end('scheduler-unavailable'); return;}
      const time = scheduler.now();
      if (!Number.isFinite(time)) throw Error('Animation requires a finite clock.');
      const run = stage(before, next, time);
      if (destroyed || map.getFrame() !== next.frame) return;
      cleanup();
      if (!run) {if (state.active) updateState('complete'); return;}
      active = run;
      paint(run, 0);
      run.definitionHost.prepend(run.definitions);
      for (const {node, property, hidden} of run.leases) node.style.setProperty(property, hidden, 'important');
      for (const {position, overlay} of run.groups.values()) position.parent.insertBefore(overlay, position.before);
      updateState('running', 0);
      schedule(run);
    } catch (error) {if (!destroyed) end(error instanceof MotionBudgetExceeded ? 'budget' : 'render-failed', error);}
  }

  const mediaChanged = () => {if (active && reduced()) end('reduced-motion');};
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    for (const release of remove.splice(0)) try {release();} catch {/* Listener cleanup is independent. */}
    owners.delete(map);
    end('destroyed');
  }

  try {
    if (media?.addEventListener && media.removeEventListener) {
      media.addEventListener('change', mediaChanged);
      remove.push(() => media.removeEventListener!('change', mediaChanged));
    } else if (media?.addListener && media.removeListener) {
      media.addListener(mediaChanged);
      remove.push(() => media.removeListener!(mediaChanged));
    }
    remove.push(map.subscribe(event => {
      if (event.type === 'render') render();
      else if (event.type === 'selection' && active) end('cancelled');
    }, {types:['render', 'selection']}));
    remove.push(map.onDestroy(destroy));
    if (destroyed) return invalid('Map was destroyed during motion setup.');
    owners.add(map);
  } catch {
    destroy();
    return invalid('Unable to attach the data-motion owner.');
  }
  return {status:'ok', value:Object.freeze({getState:() => state, cancel() {if (!destroyed) end('cancelled');}, destroy})};
}
