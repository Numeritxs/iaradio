# ia. Radio

PoC de reproductor web de emisoras con tema oscuro, búsqueda, favoritas y listas por categoría plegables.

## Desarrollo local

```bash
python3 dev_server.py
```

Después abre `http://localhost:4173`.

La lista de radios se carga desde `assets/data/radio.json`, copia de la lista pública de [TDTChannels](https://github.com/LaQuay/TDTChannels), bajo licencia Apache-2.0. El servidor de desarrollo hace de proxy para la API pública de metadatos de Triton usada por las emisoras LOS40.

La identidad visual usa recursos del repositorio [ivanamela-brand](https://github.com/Numeritxs/ivanamela-brand).
