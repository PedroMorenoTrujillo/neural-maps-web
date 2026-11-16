# Exportación y presentación

Los módulos son opcionales y usan el controlador Web existente. Crear un propietario de presentación no imprime ni entra en pantalla completa: esas acciones parten de un botón de la aplicación.

```ts
import {exportMapImage, exportMapPdf, createMapPresentation} from '@neural-maps/web';

const jpeg = await exportMapImage(controller, {
  type: 'image/jpeg', width: 1200, scale: 1,
  quality: 0.92, background: '#ffffff'
});
const pdf = await exportMapPdf(controller, {title: 'Mapa', width: 1200, scale: 1});
const presentation = createMapPresentation(controller, {printTitle: 'Mapa'});
if (presentation.status === 'ok') {
  printButton.addEventListener('click', () => void presentation.value.print());
  fullscreenButton.addEventListener('click', () => void presentation.value.enterFullscreen());
}
```

Las funciones devuelven `MapResult`: comprobar `status` antes de descargar el `Blob`. Los errores de validación, Canvas, decodificador y acceso a imágenes son explícitos. `planMapImageExport` permite comprobar dimensiones y presupuesto sin iniciar una exportación.

PNG/JPEG/WebP rasterizan un SVG capturado de la escena completa: regiones, puntos, insets, etiquetas, anotaciones y página actual de las leyendas. Si se especifican ancho y alto incompatibles con el mapa, se encuadra con márgenes sin deformar la geometría. No se promete reorganizar las leyendas para una composición diferente.

El máximo de salida es 8192 píxeles por lado y 16.777.216 píxeles en total. `scale` multiplica las dimensiones lógicas; `quality` controla JPEG/WebP. JPEG necesita fondo opaco. La función comprueba el MIME producido por el navegador para detectar una sustitución de formato no soportado.

PDF es un documento local de una página con una imagen JPEG incrustada, tabla de offsets y metadatos de título. El escalado aumenta la resolución sin cambiar por sí solo el tamaño impreso. Esta implementación inicial no es un PDF vectorial ni un PDF etiquetado accesible.

Los fondos XYZ deben permitir CORS y cargar todas las imágenes visibles. La exportación no elimina en silencio teselas que falten. No se incluyen credenciales de proveedores en mensajes de error. Se liberan imágenes temporales, URL de objetos, canvas y suscripciones al finalizar o destruir el mapa. Las fuentes y los decodificadores finales siguen dependiendo del navegador.

`createMapPresentation` gestiona entrada/salida de fullscreen y restaura las dimensiones al salir. La impresión utiliza un iframe temporal aislado, no una ventana emergente; se libera tras `afterprint`, cancelación o destrucción. No toma el fullscreen de otro elemento. Las pruebas de contrato usan DOM/Canvas simulados; los diálogos y formatos deben validarse también en navegadores reales.
