import type {MapOptions} from './types.js';
/** Snapshot user configuration without cloning owned immutable geographic models. */
export function snapshotOptions(options:MapOptions):MapOptions {
  const seen=new WeakMap<object,unknown>();
  function clone(value:unknown):unknown {
    if(!value||typeof value!=='object')return value;
    const model=value as {schema?:unknown};if(Object.isFrozen(value)&&typeof model.schema==='string'&&model.schema.startsWith('neural-map-'))return value;
    const prior=seen.get(value);if(prior)return prior;
    if(Array.isArray(value)){const out:unknown[]=[];seen.set(value,out);for(const item of value)out.push(clone(item));return Object.freeze(out);}
    const prototype=Object.getPrototypeOf(value);if(prototype!==Object.prototype&&prototype!==null)return value;
    const out:Record<string,unknown>=Object.create(null);seen.set(value,out);for(const [key,item] of Object.entries(value))out[key]=clone(item);return Object.freeze(out);
  }
  return clone(options) as MapOptions;
}
