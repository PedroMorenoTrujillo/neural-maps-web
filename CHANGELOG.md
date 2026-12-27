# Changelog

## 1.0.3

- Preserve the built-in item appearance stylesheet and inactive opacity in the static SVG for framework adapters. External SVG styles remain disallowed.

## 1.0.2

Build SVG and controls without HTML sinks. Align connector types with exact optional properties, preserve tooltip semantics and avoid duplicate keyboard selections. Add shared framework adapter helpers. Core stays at 1.0.1.

## 1.0.1

- Preserve data motion when applications rebuild equivalent presentation options while updating routes or data. Actual presentation and view changes still apply immediately; reduced motion, cancellation and ownership rules are unchanged.
- Align the runtime dependency with @neural-maps/core 1.0.1.

## 1.0.0

Render interactive maps, navigate with a pointer, touch or keyboard, and export maps and data. Web depends on @neural-maps/core 1.0.0.

## 0.0.2 — local development checkpoint

Independent JavaScript/TypeScript adapter for Neural Maps Core. Includes SVG/Canvas drawing, mobile gestures, keyboard navigation, camera/inset ownership, typed labels/tooltips, layers, clustering controls, drilldown and bounded raster exports.

Added independent color/bubble legends, anchored annotations, controlled point editing, source-preserving data exports, persistent typed event subscriptions and optional sonification. Optional composition injects Neural Charts and participates in central SVG/image/PDF/print export without adding a Charts runtime dependency to Maps.

Patterns, catalog loading, planar/SVG support and additional audio controls are tracked with their tests and acceptance notes. Local packages remain 0.x. This checkpoint covered local development and testing.

Class legends now show all normal class sets together and wrap compactly in horizontal orientation, with shared swatch/text/hit-area geometry. Screen size does not enable pagination. Source-aware item contexts distinguish zero, null and absence across input paths and mark computed clusters explicitly; callbacks that replace accepted sources cannot emit stale selections or tooltips.

Added public `/map`, `/data`, `/sonification`, `/motion`, `/responsive`, `/composition`, `/heatmap`, `/accessibility` and `/ssr` entries. Existing implementations and root function identities remain shared. Packaged ESM/TypeScript consumers and actual split-file loading verify that base maps defer optional owners without introducing runtime framework/chart dependencies.
