# Cullroom

Aplicación web local (con soporte PWA para móvil/iPhone en tu Wi-Fi) para limpiar, deduplicar, comparar y organizar tu biblioteca local de fotos con **papelera de doble comprobación**.

## Seguridad y modelo de papelera en dos etapas
* **Nunca** borra archivos directamente de tu biblioteca.
* Cuando descartas fotos o vídeos (desde Duplicados, Similares, Recomendaciones o Modo Swipe), los archivos se **mueven** a `trashDir` (por ejemplo `D:\Cullroom\trash`, fuera de la carpeta sincronizada en la nube).
* Si la foto es una **Live Photo** de iPhone (`.HEIC`/`.JPG` + `.MOV` con el mismo nombre en la misma carpeta), ambos archivos se mueven y restauran juntos automáticamente.
* En la pestaña **Papelera** puedes revisar todo y restaurar con un clic. Solo al pulsar **Vaciar papelera** (confirmando el número exacto) se envían a la **Papelera de reciclaje del sistema**.

## Instalación y puesta en marcha
```powershell
pnpm install
copy config.example.json config.json
pnpm build
pnpm start
```
Edita `config.json` con tus rutas (`libraryRoot`, `trashDir`, `takeoutDefaultPath`) y abre `http://127.0.0.1:5178` en tu navegador.

### Uso desde el iPhone en la misma Wi-Fi (`--lan`)
```powershell
pnpm start --lan
```
La consola imprimirá una URL con token de acceso (por ejemplo `http://192.168.1.XX:5178/?t=...`). Ábrela en Safari en tu iPhone y, si quieres, pulsa **Compartir → Añadir a pantalla de inicio** para usar el modo Swipe como app.

## Funcionalidades principales
* **Escáner incremental y SHA-256:** calcula hashes solo cuando coinciden tamaños y empareja Live Photos automáticamente.
* **Miniaturas bajo demanda y análisis en workers:** decodifica `.HEIC` (con orientación EXIF), genera miniaturas WebP (para fotos y vídeos), `dHash` (64 bits), nitidez (Laplaciano) y brillo.
* **Previsualización y comparación lado a lado:** en **Duplicados**, **Similares**, **Recomendaciones** y **Papelera** puedes ampliar cualquier foto o reproducir cualquier vídeo y comparar dos copias lado a lado antes de decidir cuál conservar.
* **Prioridad de carpetas inteligente:** conserva prioritariamente tus álbumes de eventos propios antes que carpetas automáticas (`De mi cámara`, `Grabaciones de pantalla`, `Capturas`, `WhatsApp`, `Vídeos`, `Recientes`...).
* **Importador inteligente de Google Takeout:** deduplica copias repetidas de álbumes, omite duplicados exactos (`sha256`), lista coincidencias cercanas y preserva fechas desde los `.json` adjuntos.
* **Álbumes sugeridos:** agrupa eventos por huecos temporales o saltos GPS (con geocodificación cacheada vía Nominatim y títulos opcionales con Gemini).

## Orden recomendado de limpieza
1. **Importar Takeout (`Takeout`):** apunta a tu carpeta descomprimida de Takeout y copia solo lo que falte.
2. **Escanear biblioteca (`Panel`):** indexa archivos, hashes SHA-256 y parejas Live Photo.
3. **Analizar fotos (`Panel`):** genera todas las miniaturas, métricas de calidad, capturas, similares y álbumes.
4. **Duplicados (`Duplicados`):** compara y resuelve copias exactas conservando las carpetas prioritarias.
5. **Similares y Recomendaciones:** revisa ráfagas, capturas y fotos borrosas/oscuras.
6. **Modo Swipe (`Swipe`):** criba rápida con atajos (`←` / `A` papelera, `→` / `D` conservar, `Z` deshacer, `Espacio` vídeo) o deslizando con el dedo.
7. **Papelera:** doble comprobación final antes de enviar a la Papelera de reciclaje del sistema.

> **Nota sobre sincronización móvil (p. ej. PhotoSync):** asegúrate de configurarlo para transferir **solo fotos nuevas**, de modo que al limpiar fotos antiguas en tu carpeta local no vuelvan a subirse desde el móvil.
