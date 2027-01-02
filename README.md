# ia. Radio

PoC de reproductor web de emisoras con tema oscuro, inicio con favoritas y recientes, categorías, búsqueda y reproductor adaptado a móvil.

## Desarrollo local

```bash
python3 dev_server.py
```

Después abre `http://localhost:4173`.

La lista de radios se carga desde `assets/data/radio.json`, copia de la lista pública de [TDTChannels](https://github.com/LaQuay/TDTChannels), bajo licencia Apache-2.0. Las emisoras que solo emiten por HTTP no se pueden reproducir si la web se sirve por HTTPS.

## Canción en emisión

La web consulta los metadatos de la emisora activa. Usa Triton para StreamTheWorld, el canal en directo de Kiss FM y los servicios de AzuraCast, Centova Cast, Icecast, Radio.co, SonicPanel y Zeno. También lee títulos ID3 en HLS y solicita un bloque ICY cuando el servidor lo permite. Las consultas terminan al pausar o cambiar de emisora.

El catálogo de fuentes está en `assets/data/metadata.json`, indexado por el nombre exacto de la emisora de TDTChannels. Las entradas `nativeOnly` corresponden a servicios sin permiso de lectura desde el navegador. Si una emisora comparte servidor Icecast con otras, `mount` identifica su emisión.

Algunas emisoras envían el nombre del programa, dejan el título vacío o mantienen datos antiguos. La web descarta los registros caducados de Triton y AzuraCast. La reproducción funciona aunque la consulta falle.

La identidad visual usa recursos del repositorio [ivanamela-brand](https://github.com/Numeritxs/ivanamela-brand); las fuentes de `assets/fonts/` se distribuyen bajo SIL Open Font License 1.1.

## Logos

Los logos se sirven desde la propia web (`assets/logos/`) y son propiedad de cada emisora. Tras actualizar `radio.json`, regenéralos con:

```bash
cd tools && npm install && npm run logos
```

`hls.js` (Apache-2.0) también está en local, en `assets/vendor/`.
