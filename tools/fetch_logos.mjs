// Descarga los logos de las emisoras, los reduce y los guarda en la web,
// para que el navegador de quien escucha no contacte con Facebook, Twitter, etc.
// Uso: cd tools && npm install && npm run logos
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const root = new URL('../', import.meta.url);
const output = new URL('assets/logos/', root);
const MAX_BYTES = 5_000_000;
const isRaster = b =>
  b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
  b.subarray(0, 4).toString('hex') === '89504e47' ||
  b.subarray(0, 4).toString() === 'GIF8' ||
  (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP');

const feed = JSON.parse(await readFile(new URL('assets/data/radio.json', root)));
const urls = [...new Set(feed.countries.flatMap(c => c.ambits.flatMap(a => a.channels.map(ch => ch.logo))).filter(Boolean))];
await mkdir(output, { recursive: true });

const manifest = {};
let failed = 0;
const size = 512;
function largeLogo(url) {
  const source = new URL(url);
  if (source.hostname === 'graph.facebook.com') {
    source.searchParams.set('width', size);
    source.searchParams.set('height', size);
  } else if (source.hostname === 'pbs.twimg.com') {
    source.pathname = source.pathname.replace(/_200x200(?=\.)/, '_400x400');
  }
  return source.href;
}

async function fetchLogo(url) {
  const file = `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.webp`;
  const target = new URL(file, output);
  const exists = await access(target).then(() => true, () => false);
  const oldWidth = exists ? (await sharp(target.pathname).metadata()).width : 0;
  if (oldWidth < size) {
    for (const source of new Set([largeLogo(url), url])) {
      try {
        if (!/^https?:/.test(source)) continue;
        const response = await fetch(source, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) continue;
        const data = Buffer.from(await response.arrayBuffer());
        if (data.length > MAX_BYTES || !isRaster(data)) continue;
        const image = sharp(data);
        const { width, height } = await image.metadata();
        const edge = Math.min(size, Math.max(width, height));
        if (edge <= oldWidth) continue;
        const result = await image.resize(edge, edge, { fit: 'contain', background: '#ffffff00' })
          .webp({ quality: 94, smartSubsample: true }).toBuffer();
        await writeFile(target, result);
        break;
      } catch {
        // Si falla la versión grande, conservar la copia local o probar la original.
      }
    }
  }
  if (exists || await access(target).then(() => true, () => false)) {
    manifest[url] = `assets/logos/${file}`;
  } else {
    failed++;
  }
}

const queue = [...urls];
await Promise.all(Array.from({ length: 8 }, async () => { while (queue.length) await fetchLogo(queue.pop()); }));

const used = new Set(Object.values(manifest).map(path => path.split('/').pop()));
for (const file of await readdir(output)) if (!used.has(file)) await unlink(new URL(file, output));
const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(new URL('assets/data/logos.json', root), JSON.stringify(sorted, null, 1) + '\n');
console.log(`${urls.length} logos: ${urls.length - failed} guardados, ${failed} no disponibles`);
