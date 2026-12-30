# ia. Radio

PoC de reproductor web de emisoras con tema oscuro, inicio con favoritas y recientes, categorías, búsqueda y reproductor adaptado a móvil.

## Desarrollo local

```bash
python3 dev_server.py
```

Después abre `http://localhost:4173`.

La lista de radios se carga desde `assets/data/radio.json`, copia de la lista pública de [TDTChannels](https://github.com/LaQuay/TDTChannels), bajo licencia Apache-2.0. La canción en emisión de las emisoras LOS40 se consulta directamente en la API pública de metadatos de Triton, así que la web funciona en cualquier alojamiento estático. Las emisoras que solo emiten por HTTP no se pueden reproducir si la web se sirve por HTTPS.

La identidad visual usa recursos del repositorio [ivanamela-brand](https://github.com/Numeritxs/ivanamela-brand); las fuentes de `assets/fonts/` se distribuyen bajo SIL Open Font License 1.1.

## Logos

Los logos se sirven desde la propia web (`assets/logos/`) y son propiedad de cada emisora. Tras actualizar `radio.json`, regenéralos con:

```bash
cd tools && npm install && npm run logos
```

`hls.js` (Apache-2.0) también está en local, en `assets/vendor/`.
