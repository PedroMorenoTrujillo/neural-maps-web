# Eventos de Neural Maps

`onEvent` observa la creación inicial y las operaciones posteriores. `controller.subscribe(listener, {types})` permite añadir y retirar observadores independientes; devuelve una función de limpieza idempotente. Las suscripciones sobreviven al cambio de fuente, proyección y datos. `onDestroy` sigue disponible para módulos con recursos propios.

```ts
const result = createMap(element, prepared, {
  onEvent(event) {
    if (event.type === 'load') console.log(event.frame.source.title);
  }
});
if (result.status === 'ok') {
  const unsubscribe = result.value.subscribe(event => {
    if (event.type === 'camera') {
      console.log(event.viewId, event.camera, event.applied);
    }
  }, {types: ['camera']});
  // Al retirar la integración:
  unsubscribe();
}
```

| Tipo | Contenido |
| --- | --- |
| `load` | Primera escena montada |
| `render` | La operación de pintura del adaptador Web ha terminado |
| `resize` | Dimensiones anteriores y nuevas de la escena |
| `data` | Tipos de fuentes sustituidas y cambio de mapa base |
| `camera` | Cámara propuesta o aplicada, y vista propietaria |
| `selection` | Entidad activada o selección borrada; estado aplicado o propuesto |
| `visibility` | Capas ocultas por el control de visibilidad |
| `pointer` | Acción, tipo de puntero, píxeles de escena, coordenadas proyectadas/geográficas cuando existen, entidad y vista |
| `destroy` | El mapa ha liberado sus recursos |

Los eventos llevan un `sequence` creciente y una referencia a su `frame` inmutable. No copian las costas ni materializan todos los puntos. El evento `render` indica que se ha actualizado el DOM/Canvas; no mide el momento en que el navegador compone o presenta el fotograma.

Con `camera` o `selectedId` controlados, la interacción emite una propuesta con `applied: false`. La aplicación decide si actualiza sus opciones. Las activaciones de puntos, tiles y rutas no implican que el motor haya guardado una selección persistente.

Las callbacks se despachan al terminar las transacciones públicas. Un observador puede realizar otra actualización; sus eventos se encolan en orden. Una excepción de un suscriptor se comunica por `onEventError` y no interrumpe los demás observadores ni revierte una escena ya aceptada. Para evitar un bucle que actualice en cada render sin condición, hay un máximo de 256 eventos por despacho síncrono; el diagnóstico `EVENT_REENTRANCY_LIMIT` identifica ese error de integración.

Las callbacks específicas existentes, como `onSelect`, conservan sus contratos. Los eventos no hacen que una activación sin estado propio se convierta en selección persistente. Angular expone la misma secuencia mediante `(mapEvent)`.
