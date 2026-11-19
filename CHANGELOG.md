# Changelog

## 0.0.2 — local development checkpoint

Independent JavaScript/TypeScript adapter for Neural Maps Core. Includes SVG/Canvas drawing, mobile gestures, keyboard navigation, camera/inset ownership, typed labels/tooltips, layers, clustering controls, drilldown and bounded raster exports.

Added independent color/bubble legends, anchored annotations, controlled point editing, source-preserving data exports, persistent typed event subscriptions and optional sonification. Optional composition injects Neural Charts and participates in central SVG/image/PDF/print export without adding a Charts runtime dependency to Maps.

Patterns, catalog loading, planar/SVG support and additional audio controls are tracked with their tests and acceptance notes. Local packages remain 0.x. Browser/mobile, screen-reader and full option-level parity acceptance are still explicit in the inventory; this is not an npm release announcement.

Class legends now show all normal class sets together and wrap compactly in horizontal orientation, with shared swatch/text/hit-area geometry. Screen size does not enable pagination. Source-aware item contexts distinguish zero, null and absence across input paths and mark computed clusters explicitly; callbacks that replace accepted sources cannot emit stale selections or tooltips.

Added public `/map`, `/data`, `/sonification`, `/motion`, `/responsive`, `/composition`, `/heatmap`, `/accessibility` and `/ssr` entries. Existing implementations and root function identities remain shared. Packaged ESM/TypeScript consumers and actual split-file loading verify that base maps defer optional owners without introducing runtime framework/chart dependencies.
