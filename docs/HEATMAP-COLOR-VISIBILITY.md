# Color-class visibility in interpolated fields

`createHeatmapOverlay` follows `MapOptions.hiddenColorClasses.layers[layerId]` for its bound source layer. Eligible source cells remain the inputs to interpolation; original cell rows, applied values and the full source palette/domain remain unchanged.

An interpolation can produce a value in a hidden class even when none of its input cells belongs to that class. The image owner therefore also masks those **derived pixels** using the original source palette's first-match class lookup. A separate image color palette does not redefine that membership. Masked pixels are transparent, are absent from `owner.sample`, and are not invented null measurements. Original cell picking remains a separate Core query.

The standalone numerical renderer accepts the same explicit presentation rule:

```ts
const image = await renderHeatmapImage(frame, grid, {
  colorScale: imagePalette,
  colorClassMask: { colorScale: originalSourcePalette, hiddenClasses: [1] }
});
```

`colorClassMask` belongs to `HeatmapImageOptions`. An overlay derives it from its bound map layer instead of accepting a conflicting override. Invalid indices, duplicates and accessor-backed mask fields are rejected. Neither the palette nor the caller's index array is frozen or modified.

Each image compiles one predicate through Core's scalar sampler. Per-pixel classification uses allocation-free `classIndexAt` with logarithmic class lookup; it does not create `MapResult` objects or scan source cells for each pixel. Output pixel/work/buffer budgets still apply.

Mask changes participate in image keys even when eligible source IDs are identical. They cancel superseded jobs, clear stale inspection state and refresh each owning main/inset view. During a replacement render, the existing owner policy removes stale imagery and rejects export until the current image is ready; `whenReady()` reports completion. A rejected option update preserves the last accepted image. Removing the mask restores the original pixels.

`heatmap-color-visibility.test.mjs` verifies actual typed RGBA buffers, source rows, same-color classes, alternate image colors, mask-only key changes, derived sampling, asynchronous cancellation, source restoration and main/inset exports. Its Canvas encoder is simulated; real browser image encoding and hardware performance are separate acceptance concerns.
