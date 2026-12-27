# Smooth contour fields

The contour bands and lines are vector layers. Set `prepareField: true` when the same scalar source also needs a continuous color image or derived-value inspection. The field uses the exact triangles that produce the vector layers. Missing grid cells and scattered triangles with missing observations remain transparent, and the original observations keep their values.

```ts
import {prepareContourLayers} from '@neural-maps/web';
import {
  renderContourFieldImage,
  encodeContourFieldImage,
  serializeContourFieldImage,
} from '@neural-maps/web/heatmap';

const contours = prepareContourLayers(grid, {
  id: 'temperature',
  source,
  coordinateSpace: 'planar',
  levels: [10, 20, 30],
  prepareField: true,
});

if (contours.status === 'ok' && contours.value.field) {
  const frame = map.getFrame();
  const rendered = await renderContourFieldImage(frame, contours.value.field, {
    resolution: 1,
    signal: cancellation.signal,
  });
  if (rendered.status === 'ok' && map.getFrame() === frame) {
    const encoded = encodeContourFieldImage(rendered.value, document);
    if (encoded.status === 'ok') {
      const svg = serializeContourFieldImage(encoded.value, 'view');
      // Attach the image in the owning view and reuse the same SVG on export.
    }
  }
}
```

The map can use `contours.value.bands` and `contours.value.lines` normally. Place the image over the bands and beneath lines or points when the presentation should emphasize the continuous field. SVG paths remain authoritative for hit testing and vector exports. `sampleContourFieldPixel(frame, field, x, y)` inspects the same interpolated scalar in root-map pixels. Graphics rendered from the field and sampled values are derived outputs.

Both geographic and planar fields are supported. The target view must have the same coordinate space. An explicit `viewId` selects an inset and its field clipping. The raster compositor excludes portions covered by more foreground insets.

Default rendering uses at most 1,048,576 pixels and 32 MiB of typed buffers. Use `maxPixels`, `maxBufferBytes` and `maxWork` to set stricter limits. Pass an `AbortSignal` to cancel stale work, and compare frames before accepting a result. Numeric rendering uses no DOM. PNG encoding is a separate browser operation with bounded temporary Canvas use. `includeValues` allocates an optional scalar buffer. The alpha byte distinguishes transparent pixels from a measured zero.
