# Funcionalidades de mapas con API Neural

El inventario compara comportamientos. Neural mantiene sus propios modelos, motores y nombres; no necesita cargar Highcharts ni D3. Las funciones siguientes pertenecen a la superficie pública de Core/Web; Angular consume el mismo Web owner y las mismas escenas de fallback.

| Comportamiento de referencia | API Neural |
| --- | --- |
| Mapas GeoJSON/TopoJSON | `prepareMap`, `planWebMap`, `createMap` |
| Geometrías inline o reutilizadas | `prepareMapSeries`, `prepareAreaLayer` |
| Unión de datos / keys / posición | `joinMapData`, `normalizeMapRows`, `readMapTable` |
| Valores preparados reutilizables | `prepareMapData`; Web compila sus arrays aceptados internamente |
| Proyección / vista / navegación | `createProjection`, `registerProjection`, opciones `projection`, `camera`, `navigation` |
| Mapas con territorios en recuadros | `insets`, `setInsetView`, `setInsetCamera` |
| Mostrar todas las áreas / filtros | `regionVisibility` con modos `all` y `matched`, whitelist y exclusiones |
| Mappoint / mapbubble | `preparePointLayer`, `prepareRegionBubbleLayer`, parches por ID |
| Mapline / flowmap | `prepareRouteLayer`, `prepareFlowLayer`, `rebindFlowLayer` |
| Geoheatmap / tilemap | `prepareGeoHeatmapLayer`, `prepareTileLayer`; interpolación como representación separada |
| Fondos tiledwebmap | `prepareRasterLayer`, `prepareProviderRasterLayer` |
| Clustering | Opciones `cluster` de la capa de puntos y pertenencia a originales |
| Color axis / bubble legend | `colorScale`, `colorLegend`, `bubbleLegend`, descriptores compartidos |
| Etiquetas / tooltip | Opciones `labels` y `tooltip` con contextos tipados y contenido seguro |
| Anotaciones | `prepareAnnotationLayer`, `getMapAnnotations`, JSON de anotaciones |
| Pies/donuts sobre regiones | `createNeuralChartsComposition` con `createChart` inyectado |
| Drilldown | `createDrilldown` y snapshots de niveles |
| Edición opcional de puntos | `createPointEditor`, `patchPointLayer`, `updatePointLayer` |
| Selección múltiple | `createMapSelection` con selección nativa explícitamente controlada |
| Eventos de integración | `onEvent`, `subscribe`, callbacks de dominio |
| Temas y estilos | `theme`, `appearance`, estilos/estados por entidad y patrones |
| Accesibilidad | `createMapAccessibility`, explorador virtual y tabla original paginada |
| Sonificación | `createSonification`, navegación por eventos/IDs, earcons y voz opcional reservada |
| Exportación | SVG, imágenes, PDF raster, datos tabulares, MIDI/WAV, impresión y fullscreen |
| Movimiento opcional | `createMapMotion`: cámara, easing, cancelación y movimiento reducido |
| Carga CSV / hojas publicadas / en vivo | `readMapCsv`, `createPublicSheetSource`, `createDataLoader` |
| Catálogo y recursos | `verifiedMapCatalog`, `createMapCatalogLoader`, política explícita de cachés |

Cada factory devuelve un resultado tipado. Una entrada inválida se revisa antes de reemplazar la escena aceptada. Las mediciones no asociadas, valores ausentes y entidades ocultas permanecen disponibles para inspección/exportación.

Los módulos opcionales se destruyen con su propietario o explícitamente. Controlar cámara o selección significa recibir propuestas y decidir su aplicación. La selección múltiple exige `selectedId: null` y `selectedArea: null`, para que el estado nativo single no compita con el set del owner.

Los límites y pendientes siguen en el inventario de Core. El prototipo GPU, las animaciones generales de datos/geometría, el catálogo administrativo amplio, el styled mode completo y la validación física de dispositivos/lectores de pantalla no se declaran completos por aparecer una función relacionada en esta tabla.
