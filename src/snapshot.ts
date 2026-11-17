import type {MapOptions} from './types.js';
// Only containers created here may be reused merely because their identity is
// unchanged. Caller-owned arrays/records, including shallow-frozen ones, are
// copied on every explicit acceptance; mutable input is never cached by identity.
const ownedContainers=new WeakSet<object>();
const modelSchemas=new Set(['neural-map-data/1','neural-map-projection/1','neural-map-points/1','neural-map-routes/1','neural-map-areas/1','neural-map-tiles/1','neural-map-raster/1','neural-map-annotations/1','neural-map-patterns/1','neural-map-symbol/1','neural-map-image-symbol/1','neural-map-point-images/1']);
/** Snapshot plain configuration once, retaining functions and immutable prepared models.
 * Re-snapshotting an owned result or a shallow merge of its unchanged children
 * reuses those owned containers in O(1) per reference instead of copying source data.
 * Non-plain platform/resource objects remain opaque, as in the existing API. */
export function snapshotOptions(options:MapOptions):MapOptions {
  const seen=new WeakMap<object,unknown>();
  function clone(value:unknown,root=false):unknown {
    if(!value||typeof value!=='object')return value;
    if(ownedContainers.has(value))return value;
    const schema=Object.getOwnPropertyDescriptor(value,'schema');
    if(!root&&!Array.isArray(value)&&Object.isFrozen(value)&&schema&&'value' in schema&&modelSchemas.has(schema.value))return value;
    const prior=seen.get(value);if(prior)return prior;
    if(Array.isArray(value)){const out:unknown[]=[];seen.set(value,out);for(const item of value)out.push(clone(item));Object.freeze(out);ownedContainers.add(out);return out;}
    const prototype=Object.getPrototypeOf(value);if(prototype!==Object.prototype&&prototype!==null)return value;
    const out:Record<string,unknown>=Object.create(null);seen.set(value,out);for(const [key,item] of Object.entries(value))out[key]=clone(item);Object.freeze(out);ownedContainers.add(out);return out;
  }
  return clone(options,true) as MapOptions;
}

/** Internal ownership probe; caller-frozen containers never qualify by themselves. */
export const isOwnedSnapshot=(value:unknown):boolean=>!!value&&typeof value==='object'&&ownedContainers.has(value);
