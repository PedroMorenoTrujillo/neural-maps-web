# Exportación y presentación

Los módulos usan el controlador Web existente. La impresión y la pantalla completa parten de una acción explícita de la aplicación.

```ts
import {exportMapImage, exportMapPdf, createMapExportActions} from '@neural-maps/web';

const jpeg = await exportMapImage(controller, {
  type: 'image/jpeg',
  width: 1200,
  scale: 1,
  quality: 0.92,
  heading: 'Mapa de observaciones',
  background: '#ffffff'
});
const pdf = await exportMapPdf(controller, {
  title: 'Mapa de observaciones',
  description: 'Mapa con mediciones por región y un recuadro de detalle',
  language: 'es-ES',
  heading: 'Mapa de observaciones',
  width: 1200,
  scale: 1
});

const actions = createMapExportActions(controller, {
  printTitle: 'Mapa de observaciones',
  items: [
    {id: 'png', kind: 'png', label: 'Descargar PNG', fileName: 'observaciones'},
    {id: 'svg', kind: 'svg', label: 'Descargar SVG'},
    {id: 'print', kind: 'print', label: 'Imprimir'},
    {id: 'fullscreen', kind: 'fullscreen', label: 'Pantalla completa'}
  ]
});
```

La aplicación muestra las entradas de `actions.value.items` en su menú y ejecuta `invoke(id)` desde el botón correspondiente. El resultado de una exportación contiene `blob` y `fileName`; para imprimir o cambiar de pantalla completa el resultado correcto no lleva archivo. Las acciones personalizadas reciben el mapa y un `AbortSignal`. El menú acepta un máximo de 32 entradas ordenadas, con identificadores únicos y etiquetas de texto. Un propietario ejecuta una acción cada vez y se libera al destruir el mapa o llamar a `destroy()`. La aplicación gestiona el menú, el progreso y la descarga del archivo.

Las funciones devuelven `MapResult`. Comprueba `status` antes de descargar el archivo. `planMapImageExport` permite verificar dimensiones y presupuesto antes de exportar. PNG, JPEG y WebP rasterizan el SVG de la escena capturada, que incluye regiones, puntos, recuadros, etiquetas, anotaciones, composiciones y leyendas. El marco de salida conserva la proporción del mapa. `heading` reserva una franja para un título literal visible en la imagen y el PDF. El título y la descripción del mapa forman parte de los metadatos del SVG.

El máximo de salida es 8192 píxeles por lado y 16.777.216 píxeles en total. `scale` multiplica las dimensiones lógicas. `quality` controla los formatos JPEG y WebP. JPEG usa fondo opaco. Se verifica el MIME producido por el navegador. PDF contiene una sola página, una imagen JPEG incrustada y metadatos Unicode de título. El escalado aumenta la resolución de la imagen y mantiene el tamaño de papel. El documento identifica el mapa raster con una etiqueta Figure y texto alternativo Unicode. `description` permite proporcionar un equivalente textual para lectores, y `language` declara el idioma. La conformidad PDF/UA requiere una auditoría aparte.

La acción SVG del menú incrusta las imágenes XYZ mediante CORS. PNG, JPEG, WebP, PDF e impresión emplean la misma preparación de imágenes. Un recurso visible ausente o bloqueado devuelve un diagnóstico sin entregar un artefacto parcial. Cada tesela requiere dimensiones válidas de hasta 4096 píxeles por lado. El lote limita sus imágenes a 33.554.432 píxeles decodificados únicos y la composición a 64 millones de caracteres tras incrustarlas. La cancelación libera las imágenes en curso y los temporizadores. Las operaciones no incluyen credenciales del proveedor en los diagnósticos públicos. El navegador resuelve las familias tipográficas y sus fuentes de reserva para los textos. No se descargan ni se incorporan archivos de fuentes durante la exportación.

`createMapPresentation` permite usar fullscreen e impresión directamente. Conserva las dimensiones del mapa y las restaura al salir de fullscreen. La impresión crea un iframe temporal con el documento capturado y lo elimina tras `afterprint`, cancelación, destrucción o timeout.

El ensayo opcional `node tooling/verify-export-browser.mjs` consume las entradas públicas de Web y Charts. Usa Chromium con DPR 2 y un proveedor sintético en loopback. Comprueba píxeles de teselas, patrones, PNG de punto, selección, interpolación y una miniatura Charts. Poppler abre y rasteriza el PDF para validar sus dimensiones, etiqueta Figure y metadatos. El ensayo comprueba que el texto alternativo conserva Unicode. El ensayo cubre el documento aislado de impresión y la salida nativa de fullscreen. También comprueba los eventos de reproducción y selección en Web Audio, la decodificación offline de WAV y los tiempos del archivo MIDI. Las teselas y la geometría del ensayo son sintéticas. La salida física de audio, la interfaz del sistema para imprimir y la conformidad PDF/UA quedan fuera de esta prueba.

```sh
npm run build
NEURAL_MAPS_PLAYWRIGHT_MODULE=/ruta/playwright-core/index.mjs \
NEURAL_MAPS_CHROMIUM_PATH=/ruta/chromium \
node tooling/verify-export-browser.mjs
```

El ensayo admite las rutas `NEURAL_MAPS_PDFINFO` y `NEURAL_MAPS_PDFTOPPM` para Poppler. El informe se guarda en `artifacts/export-browser.json` o en `NEURAL_MAPS_EXPORT_BROWSER_REPORT`. Para conservar los archivos de prueba, indica una carpeta con `NEURAL_MAPS_EXPORT_ARTIFACTS`.
