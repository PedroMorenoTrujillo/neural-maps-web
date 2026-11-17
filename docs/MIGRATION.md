# Funcionalidades de mapas con API Neural

El inventario compara comportamientos. Neural mantiene sus propios modelos, motores y nombres; no necesita cargar Highcharts ni D3. Las funciones siguientes pertenecen a la superficie pública de Core/Web; Angular consume el mismo Web owner y las mismas escenas de fallback.

| Comportamiento de referencia | API Neural |
| --- | --- |
| Mapas GeoJSON/TopoJSON | `prepareMap`, `planWebMap`, `createMap` |
| CRS original proyectado / legacy | `prepareProjectedMap`, convertidor explícito para CRS adicionales |
| Geometrías inline o reutilizadas | `prepareMapSeries`, `prepareAreaLayer` |
| Unión de datos / keys / posición | `joinMapData`, `normalizeMapRows`, `readMapTable` |
| Valores preparados reutilizables | `prepareMapData`; Web compila sus arrays aceptados internamente |
| Proyección / vista / navegación | `createProjection`, `registerProjection`, opciones `projection`, `camera`, `navigation` |
| Mapas con territorios en recuadros | `insets`, `setInsetView`, `setInsetCamera` |
| Mostrar todas las áreas / filtros | `regionVisibility` con modos `all` y `matched`, whitelist y exclusiones |
| Mappoint / mapbubble | `preparePointLayer`, `prepareRegionBubbleLayer`, parches por ID |
| Tamaño y color independientes | `colorValue`, `colorKey`, `colorScale`, leyendas por capa de puntos/burbujas/rutas |
| Mapline / flowmap | `prepareRouteLayer`, `prepareFlowLayer`, `rebindFlowLayer` |
| Geoheatmap / tilemap | `prepareGeoHeatmapLayer`, `prepareTileLayer`, `prepareHeatmapLayerGrid`, `createHeatmapOverlay` |
| Fondos tiledwebmap | `prepareRasterLayer`, `prepareProviderRasterLayer` |
| Clustering | Opciones `cluster` de la capa de puntos y pertenencia a originales |
| Color axis / bubble legend | `colorScale`, `colorLegend`, `bubbleLegend`, descriptores compartidos |
| Etiquetas / tooltip | Opciones `labels` y `tooltip` con contextos tipados y contenido seguro |
| Tooltip compartido | `queryMapItems`, `querySharedTooltip`, `tooltip.shared` y `sharedFormatter` |
| Anotaciones | `prepareAnnotationLayer`, `getMapAnnotations`, JSON de anotaciones |
| Pies/donuts sobre regiones | `createNeuralChartsComposition` con `createChart` inyectado |
| Drilldown | `createDrilldown` y snapshots de niveles |
| Edición opcional de puntos | `createPointEditor`, `patchPointLayer`, `updatePointLayer` |
| Selección múltiple | `createMapSelection` con selección nativa explícitamente controlada |
| Eventos de integración | `onEvent`, `subscribe`, callbacks de dominio |
| Temas y estilos | `theme`, `appearance`, estilos/estados por entidad y patrones |
| Tracking y cursor por capa | `interaction`, políticas compartidas de entrada para selección, accesibilidad y edición |
| Accesibilidad | `createMapAccessibility`, explorador virtual y tabla original paginada |
| Sonificación | `createSonification`, navegación por eventos/IDs, earcons y voz opcional reservada |
| Exportación | SVG, imágenes, PDF raster, datos tabulares, MIDI/WAV, impresión y fullscreen |
| Movimiento opcional | `createMapMotion`: cámara, easing, cancelación y movimiento reducido |
| Responsive opcional | `createMapResponsive`: condiciones de dimensión y restauración selectiva |
| Puntos WebGL2 opcionales | `pointRenderer: 'webgl'`, fallback independiente a Canvas2D/SVG por vista |
| Carga CSV / hojas publicadas / en vivo | `readMapCsv`, `createPublicSheetSource`, `createDataLoader` |
| Catálogo y recursos | `verifiedMapCatalog`, `createMapCatalogLoader`, política explícita de cachés |
| Topología e integridad | Guard acotado al preparar y `getMapTopologyReport`; incertidumbres explícitas y bordes de fuente separados de cortes de proyección |

Las operaciones de preparación y montaje devuelven resultados tipados. Una entrada inválida se revisa antes de reemplazar la escena aceptada. Las mediciones no asociadas, valores ausentes y entidades ocultas permanecen disponibles para inspección/exportación.

Los módulos opcionales se destruyen con su propietario o explícitamente. Controlar cámara o selección significa recibir propuestas y decidir su aplicación. La selección múltiple exige `selectedId: null` y `selectedArea: null`, para que el estado nativo single no compita con el set del owner.

Los límites y pendientes siguen en el inventario de Core. El prototipo GPU, las animaciones generales de datos/geometría, el catálogo administrativo amplio, el styled mode completo y la validación física de dispositivos/lectores de pantalla no se declaran completos por aparecer una función relacionada en esta tabla.

## Application-owned geographic catalogues

The experimental 0.x `verifiedMapCatalog` export has moved out of the SDK. Core, Web and Angular contain generic catalogue factories and loaders, with no default country dataset or showcase asset metadata. Define your own entries with `createMapCatalog`, or fetch/parse an application-relative or external GeoJSON/TopoJSON URL before `prepareMap`. The private showcase retains its five pinned reference entries and its separate curated international discovery catalogue. Existing source IDs, geography and loaders are unchanged.
