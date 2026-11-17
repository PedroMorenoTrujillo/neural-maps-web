# PNG images for points and bubbles (0.x)

Neural Core owns image footprint geometry. The Web adapter owns image loading, decoding and disposable host handles. Neither Core preparation nor resource-store construction downloads or decodes images. Native adapters can implement their own loader later without moving DOM dependencies into Core.

```ts
import {
  preparePointImage, preparePointLayer,
  createPointImageResources, createMap
} from '@neural-maps/web';

const descriptor = preparePointImage({
  name: 'Station', width: 24, height: 40, anchor: [0.5, 1]
});
if (descriptor.status === 'invalid') throw Error(descriptor.diagnostic.message);
const symbol = descriptor.value;

const prepared = preparePointLayer([
  { id: 'station-1', coordinate: [-3.7, 40.4], symbol,
    radius: symbol.referenceRadius, value: 0 }
], { id: 'stations' });
if (prepared.status === 'invalid') throw Error(prepared.diagnostic.message);

const accepted = createPointImageResources({
  document,
  baseURL: location.href,
  sources: [{ symbol, source: { url: './station.png' } }]
});
if (accepted.status === 'invalid') throw Error(accepted.diagnostic.message);
const pointImages = accepted.value;

// Explicit asynchronous I/O. Check the MapResult before exporting.
const loaded = await pointImages.load();
if (loaded.status === 'invalid') console.error(loaded.diagnostic);
const mounted = createMap(host, preparedGeography, {
  pointLayers: [prepared.value], pointImages, pointRenderer: 'auto'
});
// Release separately: a store may be shared by several maps.
// mounted.status === 'ok' && mounted.value.destroy();
// pointImages.destroy();
```

`preparePointImage`, `preparePointLayer`, `createPointImageResources`, `load`, `whenReady` and `setSources` return `MapResult`: inspect `status` before reading `value`. A descriptor carries no URL, image bytes or platform handle. It is an immutable owned resource; copying its fields does not create another accepted descriptor. `PointLayerFrame.hasImageSymbols` is a conservative source-resource hint, computed from at most 64 resource identities. Empty, clustered or derived views can retain `true`; it is not a count of visible PNG glyphs. Views whose hint is false skip image collection entirely. One point layer admits at most 64 distinct vector/image descriptors together and 32,768 total footprint vertices.

## Dimensions and picking

Width and height describe the source aspect ratio and reference size, independently of the PNG's decoded pixel resolution. `anchor` is a pair of fractions in `[0, 1]`, measured from the upper-left corner. `[0.5, 1]` places the bottom center at the geographic coordinate. Core normalizes the farthest rectangle corner to radius 1. `radius: symbol.referenceRadius` reproduces the reference dimensions; other point/bubble radii scale the same rectangle proportionally. Point rotation rotates around the anchor.

Picking uses the rotated rectangle, its stroke and the existing tolerance. Transparent PNG pixels remain inside that rectangle. Pixel-alpha picking is not implemented. Selection outlines and editor previews can show the rectangle as an outline; they do not claim to display source pixels. Aggregated clusters deliberately retain their circle/count representation.

## Sources, validation and PNG support

Bindings pair owned image descriptors with either `{ bytes: Uint8Array }` or `{ url: string }`. Local bytes are copied on acceptance, so callers can safely reuse or mutate their arrays afterward. Repeated identical sources share an asset, decoded image and export definition. A source change is explicit through transactional `setSources`; a rejected replacement preserves the previously accepted bindings. Descriptor references remain unchanged.

URLs accept HTTP(S), or strict base64 `data:image/png` input. Relative HTTP URLs require `baseURL`. Credentials in URLs, arbitrary Blob URLs, SVG/data scripts and other schemes are rejected. Downloads request `mode: 'cors'` and `credentials: 'omit'`; both advertised and streamed byte counts are bounded. Opaque, unsuccessful and incompatible MIME responses fail with diagnostics. The library neither proxies nor bypasses a server's CORS policy.

This milestone supports static, 8-bit, non-interlaced PNG in grayscale, RGB, indexed, grayscale-alpha and RGBA forms. It checks signatures, chunk lengths/order, all CRCs, palette/transparency constraints, final IEND, row filters and exact bounded IDAT inflation before calling a host pixel decoder. A small checked metadata allowlist includes sRGB/gAMA/cHRM. Animated PNG, compressed metadata, unknown chunks, invalid palette indices, JPEG, WebP, GIF and SVG are unsupported. Unsupported content fails explicitly; it is not replaced by another image format.

Canonical export URLs contain copied, validated original PNG bytes, preserving source image colors. This is not a generic image sanitizer or a pixel re-encoding pipeline. The built-in browser decoder creates its own PNG Blob, checks decoded dimensions and probes origin-clean pixel access before accepting a handle. Temporary Blob URLs, readback surfaces and handles are released on success, failure and cancellation. An optional `decode` host adapter receives a separate byte copy and must return `{ image, dispose }`; it must produce correctly sized origin-clean pixels and an idempotent disposer. Adapters are trusted host code, not a means to accept unsupported content.

## Budgets

| Option | Default | Maximum configurable |
| --- | ---: | ---: |
| `maxResources` (descriptor bindings) | 64 | 256 |
| `maxEncodedBytes` per asset | 1 MiB | 16 MiB |
| `maxTotalEncodedBytes` | 8 MiB | 64 MiB |
| `maxDimension` | 2,048 | 8,192 |
| `maxPixels` per asset | 1,048,576 | 16,777,216 |
| `maxTotalPixels` | 4,194,304 | 33,554,432 |
| `maxKnownBufferBytes` | 128 MiB | 256 MiB |
| `concurrency` | 3 | 8 |
| `timeoutMs` | 15,000 | 60,000 |

Limits require positive bounded integers; per-asset byte/pixel limits must fit their respective totals. The encoded/source, stream copies, URI UTF-16 storage, pixel buffers and decoder scratch reservations are charged conservatively. Inflation input is fed in bounded chunks and output must match the expected scanlines exactly. Decoding starts only after capacity has been reserved. The ledger bounds allocations known to this implementation; it cannot measure browser-internal decoder/GPU caches or guarantee a process-wide RAM ceiling.

## Lifecycle and rendering

`get` returns O(1) status for a bound descriptor; `getState` returns an immutable aggregate snapshot. `subscribe`, `onState` and `onError` observe changes; exceptions in observers cannot interrupt cleanup. `load()` coalesces an active load and skips ready assets. `load({ reload: true })` invalidates ready pixels and starts a new generation. `whenReady()` waits for already-started work; it does not initiate downloads. `cancel()` settles public work promptly. `destroy()` cancels work, releases accepted assets/subscriptions and prevents reuse.

An aborted HTTP adapter or native decoder may still be running. Its concurrency lease and any pixel/buffer reservation remain charged until its actual promise settles, and any late handle is disposed once. Late HTTP responses are cancelled without being adopted. A subsequent load can report `POINT_IMAGE_DECODER_BUSY` until those reservations are released. Public cancellation or a timeout does not claim that the browser stopped native work immediately.

Live maps show descriptive, unfilled rectangular placeholders for idle/loading/missing/error resources. Ready SVG and Canvas paint real image pixels at the Core rectangle. Point opacity affects pixels; the independently configured source border retains its normal stroke behavior. Point colors, color-axis measurements, `colorValue` and fill patterns do not recolor a PNG's RGB pixels or invoke fill resolvers for image glyphs. Size legends use the same image resource and value-derived radius; numeric/color metadata remains available separately.

The current WebGL glyph renderer reports `WEBGL_IMAGE_SYMBOL_UNSUPPORTED` and requests the separate Canvas2D or SVG fallback. It never substitutes a circle. Angular's fallback templates use bound `<image>` definitions and `<use>` primitives rather than raw HTML injection. MapOptions snapshots preserve the opaque live store identity: restoring a snapshot uses that store's **current** resource state, not historical pixel buffers. Store ownership and destruction remain the application's responsibility.

## Export

Ready map and standalone bubble-legend SVGs are self-contained: one canonical PNG definition per asset and root namespace, with references shared by points, insets and size legends. No remote image URL is silently embedded. Pending, missing, failed or disposed pixels cause an export diagnostic; synchronous controller methods retain their established throwing behavior on failure. Resource revisions are checked across callbacks and serialization so a source change cannot yield a silently mixed export.

`getPointImageDefinitions` and `getPointImageGlyph` expose immutable, DOM-free primitive metadata for framework renderers. Definition identifiers require a safe, explicit root namespace shared by glyph references. Pixel handles and internal resource resolution are not public API. Pure `getBubbleLegends` metadata performs no image I/O.

Validation uses local PNG fixtures, bounded inflate bombs, mocked native decoders, Canvas/WebGL adapters, DOM integration, Angular compilation and the real Angular server-mode fallback in jsdom (root/inset/size-legend sharing and lifecycle). It does not constitute acceptance on a physical mobile device or a real browser GPU.
