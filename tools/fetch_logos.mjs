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
async function fetchLogo(url) {
  const file = `${createHash('sha1').update(url).digest('hex').slice(0, 16)}.webp`;
  const target = new URL(file, output);
  try {
    if (!(await access(target).then(() => true, () => false))) {
      if (!/^https?:/.test(url)) throw new Error('esquema no admitido');
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(response.status);
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length > MAX_BYTES || !isRaster(data)) throw new Error('no es una imagen válida');
      await writeFile(target, await sharp(data).resize(192, 192, { fit: 'contain', background: '#ffffff00' }).webp({ quality: 80 }).toBuffer());
    }
    manifest[url] = `assets/logos/${file}`;
  } catch {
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
