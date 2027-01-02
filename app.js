const RADIO_URL = 'assets/data/radio.json';
const FORMATS = ['mp3', 'aac', 'ogg', 'opus', 'stream'];
const CONNECT_TIMEOUT = 12000;
const STABLE_AFTER = 15000;
const LOS40_MOUNTS = { Los40: 'LOS40AAC', Los40Classic: 'LOS40_CLASSICAAC', Los40Urban: 'LOS40_URBANAAC', Los40Dance: 'LOS40_DANCEAAC' };

const fallbackStations = [
  ['Cadena SER', 'https://playerservices.streamtheworld.com/api/livestream-redirect/CADENASERAAC.aac'],
  ['COPE', 'https://flucast09-h-cloud.flumotion.com/cope/net1.mp3'],
  ['Onda Cero', 'https://radio-atres-live.ondacero.es/api/livestream-redirect/OCAAC.aac'],
  ['Radio Nacional', 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r1_main.m3u8'],
  ['Los 40', 'https://playerservices.streamtheworld.com/api/livestream-redirect/LOS40.mp3'],
  ['Radio 3', 'https://rtvelivestream.rtve.es/rtvesec/rne/rne_r3_main.m3u8'],
  ['Radio Marca', 'https://playerservices.streamtheworld.com/api/livestream-redirect/RADIOMARCA_NACIONAL.mp3'],
  ['Canal Sur Radio', 'https://rtva-live-radio.flumotion.com/rtva/csr.mp3'],
].map(([name, url]) => ({ name, category: 'Populares', urls: [url] }));

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const audio = $('#audio');
const view = $('#view');
const icon = name => `<svg class="icon icon-${name}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const setIcon = (element, name) => {
  const use = element.querySelector('use');
  if (use.getAttribute('href') === `#i-${name}`) return;
  use.setAttribute('href', `#i-${name}`);
  use.closest('svg').setAttribute('class', `icon icon-${name}`);
};

const readList = key => {
  try { return new Set(JSON.parse(localStorage.getItem(key) || '[]')); } catch { return new Set(); }
};

const state = {
  stations: [],
  current: null,
  queue: [],            // emisoras por las que se mueven anterior/siguiente
  status: 'idle',       // idle | connecting | playing | paused | error
  message: '',
  track: null,          // canción en emisión
  view: 'home',         // home | search | favorites | category
  category: '',
  categories: [],
  search: '',
  favorites: readList('ia-favorites'),
  recent: [...readList('ia-recent')],
};

// Estado de la conexión
let hls = null;
let attempt = 0;        // identifica el intento en curso; los anteriores se ignoran
let urlIndex = 0;
let failures = 0;
let wantPlay = false;
let watchdog = null;
let retryTimer = null;
let stableTimer = null;
let metadataTimer = null;
let metadataSources = {};

const esc = v => String(v || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const normalize = v => String(v).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const isHls = url => /\.m3u8(?:$|\?)/i.test(url);
const findStation = name => state.stations.find(s => s.name === name);

function fromFeed(json, logos) {
  const out = [];
  for (const country of json.countries || [])
    for (const ambit of country.ambits || [])
      for (const ch of ambit.channels || []) {
        const options = (ch.options || []).filter(o => o.url);
        const format = o => (o.format || '').toLowerCase();
        const urls = [...new Set([
          ...options.filter(o => FORMATS.includes(format(o))),
          ...options.filter(o => format(o) === 'm3u8'),
        ].map(o => o.url))];
        if (urls.length) out.push({ name: ch.name, category: ambit.name, logo: logos[ch.logo] || '', urls, epg_id: ch.epg_id || '' });
      }
  return out;
}

// Una web HTTPS no puede reproducir audio HTTP: se prueba la variante segura.
function candidates(station) {
  return [...new Set(station.urls.flatMap(url => {
    if (!url.startsWith('http:')) return [url];
    const secure = url.replace('http:', 'https:');
    return location.protocol === 'https:' ? [secure] : [url, secure];
  }))];
}

/* ---------- Vistas ---------- */

// Ignora espacios, puntos y guiones: "flaixfm" encuentra "Flaix FM".
const compact = v => normalize(v).replace(/[^\p{L}\p{N}]/gu, '');
const query = () => compact(state.search);
const inCategory = category => state.stations.filter(s => s.category === category);

function initials(name) {
  const words = name.replace(/^(cadena|onda|radio|ràdio)\s+/i, '').split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || name).slice(0, 2)).toUpperCase();
}

function artHtml(s) {
  return `<span class="initials">${esc(initials(s.name))}</span>${s.logo ? `<img src="${esc(s.logo)}" alt="" loading="lazy">` : ''}`;
}

function favoriteButton(s) {
  const saved = state.favorites.has(s.name);
  return `<button class="heart-btn ${saved ? 'saved' : ''}" data-fav="${esc(s.name)}" aria-pressed="${saved}" aria-label="Favorita: ${esc(s.name)}">${icon('heart')}</button>`;
}

function stationHtml(s, type) {
  const art = `<span class="art">${artHtml(s)}${type === 'card' ? `<span class="card-play">${icon('play')}</span>` : ''}</span>`;
  const text = `<span class="station-text"><strong>${esc(s.name)}</strong><small>${esc(s.category)}</small></span>`;
  return `<article class="station ${type}" data-name="${esc(s.name)}">
    <button class="station-main">${art}${text}</button>
    ${type === 'row' ? `<span class="row-live" aria-hidden="true">${icon('play')}</span>` : ''}${favoriteButton(s)}
  </article>`;
}

// Cada sección es también la cola de anterior/siguiente.
function section(title, stations, type = 'card') {
  if (!stations.length) return '';
  return `<section class="block">${title ? `<h2>${esc(title)}</h2>` : ''}<div class="${type === 'card' ? 'grid' : 'rows'}" data-section>${stations.map(s => stationHtml(s, type)).join('')}</div></section>`;
}

const categoryHref = category => `#/categoria/${encodeURIComponent(category)}`;

function categoryTiles() {
  return `<section class="block"><h2>Categorías</h2><div class="tiles">${state.categories.map(c =>
    `<a class="tile" href="${esc(categoryHref(c))}"><strong>${esc(c)}</strong><small aria-label="${inCategory(c).length} emisoras">${inCategory(c).length}</small></a>`).join('')}</div></section>`;
}

function heading(title, subtitle = '') {
  return `<header class="heading"><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</header>`;
}

const count = (n, word = 'emisora') => `${n} ${word}${n === 1 ? '' : 's'}`;
const empty = (title, copy) => `<div class="empty-state"><h2>${esc(title)}</h2><p>${esc(copy)}</p></div>`;
const known = names => names.map(findStation).filter(Boolean);

function viewHtml() {
  const favorites = state.stations.filter(s => state.favorites.has(s.name));
  if (state.view === 'favorites') {
    return heading('Favoritas', count(favorites.length)) +
      (section('', favorites, 'row') || empty('Aún no tienes favoritas', 'Pulsa el corazón de una emisora para guardarla aquí.'));
  }
  if (state.view === 'category') {
    const stations = inCategory(state.category);
    return heading(state.category, count(stations.length)) + section('', stations, 'row');
  }
  if (state.view === 'search') {
    const q = query();
    if (!q) return heading('Buscar') + categoryTiles();
    const found = state.stations.filter(s => compact(`${s.name} ${s.category}`).includes(q));
    return heading('Resultados', count(found.length)) +
      (section('', found, 'row') || empty('No se han encontrado radios', 'Prueba con otro nombre.'));
  }
  return section('Tus favoritas', favorites) +
    section('Escuchadas hace poco', known(state.recent).slice(0, 8)) +
    section('Populares', inCategory('Populares')) +
    categoryTiles();
}

function render() {
  view.innerHTML = viewHtml();
  syncStations();
}

function renderNavigation() {
  const links = state.categories.map(c => `<a href="${esc(categoryHref(c))}" data-category="${esc(c)}">${esc(c)}</a>`).join('');
  $('#side-categories').innerHTML = links;
  $('#chips').innerHTML = `<a href="#/" data-nav="home">Inicio</a>${links}`;
}

function route() {
  const [, page, parameter] = location.hash.split('/');
  state.category = '';
  state.view = page === 'buscar' ? 'search' : page === 'favoritas' ? 'favorites' : 'home';
  if (page === 'categoria') {
    let name = '';
    try { name = decodeURIComponent(parameter || ''); } catch { /* dirección mal formada */ }
    if (state.categories.includes(name)) { state.view = 'category'; state.category = name; }
  }
  if (state.view !== 'search') { state.search = ''; $('#search').value = ''; }
  $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === state.view));
  $$('[data-category]').forEach(a => a.classList.toggle('active', a.dataset.category === state.category));
  $('#chips .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  render();
}

// Actualiza solo las emisoras, sin redibujar, para no perder el foco del teclado.
function syncStations() {
  for (const element of view.querySelectorAll('.station')) {
    const current = state.current?.name === element.dataset.name;
    const playing = current && state.status === 'playing';
    element.classList.toggle('is-playing', current);
    setIcon(element.querySelector('.card-play, .row-live'), playing ? 'pause' : 'play');
  }
}

function toggleFavorite(name) {
  state.favorites.has(name) ? state.favorites.delete(name) : state.favorites.add(name);
  localStorage.setItem('ia-favorites', JSON.stringify([...state.favorites]));
  render();
  updatePlayer();
}

/* ---------- Reproductor ---------- */

let artworkKey = null;
function setArtwork(station, cover) {
  const key = `${station?.name}|${cover || ''}`;
  if (key === artworkKey) return;
  artworkKey = key;
  for (const art of $$('.js-art')) {
    art.innerHTML = station ? artHtml({ name: station.name, logo: cover || station.logo }) : '<img class="radio-mark" src="assets/brand/ia-radio.svg" alt="">';
    art.querySelector('img')?.removeAttribute('loading');
  }
}

let sessionKey = '';
function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const s = state.current;
  if (!s) return;
  navigator.mediaSession.playbackState = wantPlay ? 'playing' : 'paused';
  const title = state.track?.title || s.name;
  const artist = state.track ? state.track.artist || s.name : 'ia. Radio';
  const cover = state.track?.cover || s.logo;
  const key = JSON.stringify([title, artist, cover, s.name]);
  if (key === sessionKey) return;
  sessionKey = key;
  navigator.mediaSession.metadata = new MediaMetadata({ title, artist, album: s.name, artwork: cover ? [{ src: cover }] : [] });
}

function updatePlayer() {
  const s = state.current;
  const { status, track } = state;
  const playing = status === 'playing';
  const busy = status === 'connecting';
  const saved = !!s && state.favorites.has(s.name);
  const song = track ? [track.title, track.artist].filter(Boolean).join(' · ') : '';

  const detail = busy || status === 'error' ? state.message : song || s?.category || '';
  $$('.js-name').forEach(e => { e.textContent = s?.name || 'Elige una emisora'; });
  // En móvil no se ve el estado central, así que los avisos van bajo el nombre.
  $$('.js-detail').forEach(e => { e.textContent = detail; });
  $('#player-message').textContent = busy || status === 'error' ? state.message
    : playing ? 'Sonando en directo' : status === 'paused' ? state.message || 'En pausa' : '';
  document.title = !s ? 'ia. Radio' : `${track?.title || s.name} · ia. Radio`;
  setArtwork(s, track?.cover);

  $$('.js-heart').forEach(heart => {
    heart.classList.toggle('saved', saved);
    heart.setAttribute('aria-pressed', saved);
  });
  $$('.js-play').forEach(button => {
    setIcon(button, playing || busy ? 'pause' : 'play');
    button.setAttribute('aria-label', playing || busy ? 'Pausar' : 'Reproducir');
  });
  $$('.js-prev, .js-next').forEach(button => { button.disabled = state.queue.length < 2; });
  $('#equalizer').classList.toggle('active', playing);
  updateMediaSession();
}

function setStatus(status, message = '') {
  state.status = status;
  state.message = message;
  updatePlayer();
  syncStations();
}

/* ---------- Conexión ---------- */

function clearTimers() {
  clearTimeout(watchdog);
  clearTimeout(retryTimer);
  clearTimeout(stableTimer);
  watchdog = retryTimer = stableTimer = null;
}

function teardown() {
  stopMetadata();
  state.track = null;
  if (hls) { hls.destroy(); hls = null; }
  audio.removeAttribute('src');
  audio.load();
}

function armWatchdog(token) {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => fail(token), CONNECT_TIMEOUT);
}

function connect(message = 'Conectando…') {
  const token = ++attempt;
  clearTimers();
  teardown();
  const urls = candidates(state.current);
  const url = urls[urlIndex % urls.length];
  setStatus('connecting', message);
  // Capturar los primeros eventos HLS. Para ICY esperar a que suene el audio.
  if (isHls(url)) startMetadata(url);
  armWatchdog(token);

  if (isHls(url) && window.Hls?.isSupported()) {
    let recovered = false;
    hls = new Hls();
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (token !== attempt || !data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); }
      else fail(token);
    });
    hls.loadSource(url);
    hls.attachMedia(audio);
  } else {
    audio.src = url;
  }

  audio.play().catch(error => {
    if (token !== attempt || error.name === 'AbortError') return;
    if (error.name === 'NotAllowedError') pause('Pulsa reproducir para empezar');
    else fail(token);
  });
}

// Fallo del intento actual: se prueba la siguiente dirección, con un límite.
function fail(token) {
  if (token !== attempt || !wantPlay) return;
  attempt++;
  clearTimers();
  teardown();
  if (!navigator.onLine) return setStatus('connecting', 'Sin conexión. Esperando señal…');

  const total = candidates(state.current).length;
  if (++failures >= total + 2) {
    wantPlay = false;
    const httpOnly = location.protocol === 'https:' && state.current.urls.every(url => url.startsWith('http:'));
    return setStatus('error', httpOnly ? 'Solo emite en HTTP: no disponible en web segura' : 'Emisión no disponible ahora');
  }
  urlIndex++;
  setStatus('connecting', 'Reconectando…');
  retryTimer = setTimeout(() => connect('Reconectando…'), Math.min(failures * 1000, 5000));
}

function pause(message = '') {
  wantPlay = false;
  attempt++;
  clearTimers();
  stopMetadata();
  audio.pause();
  hls?.stopLoad();
  setStatus('paused', message);
}

// Siempre reconecta, para volver al directo y no al búfer antiguo.
function resume() {
  if (!state.current) return;
  wantPlay = true;
  failures = 0;
  connect();
}

function playStation(station, queue) {
  if (!station) return;
  if (queue) state.queue = queue;
  if (state.current?.name === station.name) return wantPlay ? pause() : resume();
  state.current = station;
  state.track = null;
  urlIndex = 0;
  localStorage.setItem('ia-last', station.name);
  state.recent = [station.name, ...state.recent.filter(n => n !== station.name)].slice(0, 12);
  localStorage.setItem('ia-recent', JSON.stringify(state.recent));
  resume();
}

// La cola es la sección donde se ha pulsado. Con menos de dos, la categoría.
function queueFor(station, element) {
  const names = [...element.closest('[data-section]').querySelectorAll('.station')].map(e => e.dataset.name);
  return names.length > 1 ? names : inCategory(station.category).map(s => s.name);
}

function step(delta) {
  const { queue, current } = state;
  if (!current || queue.length < 2) return;
  const position = queue.indexOf(current.name);
  playStation(findStation(queue[(position + delta + queue.length) % queue.length]));
}

/* ---------- Canción en emisión ---------- */

function tritonMount(station, url) {
  const known = LOS40_MOUNTS[station.epg_id?.replace('.Radio', '')];
  if (known) return known;
  const source = new URL(url, location.href);
  if (source.hostname !== 'playerservices.streamtheworld.com') return null;
  return source.pathname.match(/^\/api\/livestream-redirect\/([\w-]+)(?:\.\w+)?$/)?.[1];
}

function songInfo(title, artist = '', cover = '') {
  title = title.trim();
  if (!title || /^(?:-|station offline|now playing info goes here|publicidad)$/i.test(title) ||
      /^publicidad$/i.test(artist.trim()) || title.toLowerCase() === state.current.name.toLowerCase()) return null;
  const split = title.indexOf(' - ');
  if (!artist && split > 0) {
    artist = title.slice(0, split).trim();
    title = title.slice(split + 3).trim();
  }
  return { title, artist, cover };
}

function stationTrack(source, data) {
  switch (source.type) {
    case 'azura': {
      const current = data.now_playing;
      const song = current?.song;
      if (!song || data.is_online === false) return null;
      if (current.played_at && Date.now() / 1000 - current.played_at > Math.max(900, Number(current.duration || 0) + 90)) return null;
      const prefix = new URL(source.url).origin + '/api/station/';
      return songInfo(song.title || song.text || '', song.artist || '', song.art?.startsWith(prefix) ? song.art : '');
    }
    case 'centova': {
      const item = data.data?.[0];
      if (!item || item.offline) return null;
      const song = item.track;
      if (!song?.title) return songInfo(item.song || '');
      const prefix = new URL(source.url).origin + '/static/';
      const art = song.imageurl || '';
      return songInfo(song.title, /^unknown$/i.test(song.artist) ? '' : song.artist || '',
        art.startsWith(prefix) && !art.endsWith('nocover.png') ? art : '');
    }
    case 'radioCo': {
      const track = data.current_track;
      const art = track?.artwork_url || '';
      return songInfo(track?.title || '', '', art.startsWith('https://is1-ssl.mzstatic.com/image/') ? art : '');
    }
    case 'icecast': {
      const entry = [data.icestats?.source].flat().find(item => item?.listenurl?.endsWith(source.mount));
      return songInfo(entry?.title || '', entry?.artist || '');
    }
    case 'sonic': return songInfo(data.nowplaying || '');
    case 'shoutcast': return data.streamstatus === 0 ? null : songInfo(data.songtitle || '');
    case 'zeno': return songInfo(data.streamTitle || '');
    case 'kiss': {
      const [, title, artist, file] = data.split(';', 4);
      const cover = /^[\w-]+\.(?:jpe?g|png)$/i.test(file) ? 'https://caratulaskiss.azurewebsites.net/Covers/' + file : '';
      return songInfo(title || '', artist?.trim() || '', cover);
    }
    default: return null;
  }
}

// Conexiones de metadatos de la emisora activa. Nunca persisten al cambiar o pausar.
function listenLive(source, signal, fallback) {
  let connection;
  const receive = event => {
    if (signal.aborted) return;
    try {
      const track = stationTrack(source, source.type === 'kiss' ? event.data : JSON.parse(event.data));
      state.track = track;
      updatePlayer();
      clearTimeout(metadataTimer);
      metadataTimer = setTimeout(() => {
        state.track = null;
        updatePlayer();
      }, 900000);
    } catch { /* Ignorar mensajes de control o incompletos. */ }
  };
  const disconnect = () => {
    if (!connection) return;
    connection.onmessage = connection.onopen = connection.onclose = connection.onerror = null;
    connection.close();
    connection = null;
  };
  const retry = () => {
    disconnect();
    if (signal.aborted) return;
    clearTimeout(metadataTimer);
    state.track = null;
    updatePlayer();
    metadataTimer = setTimeout(connect, 20000);
  };
  function connect() {
    try {
      if (source.type === 'kiss') {
        const id = Math.random().toString(36).slice(2, 10);
        connection = new WebSocket(source.url + '?username=' + id);
        connection.onopen = () => connection.send(id);
        connection.onclose = retry;
        connection.onerror = retry;
      } else {
        connection = new EventSource(source.url);
        connection.onerror = () => {
          disconnect();
          clearTimeout(metadataTimer);
          if (!signal.aborted) fallback();
        };
      }
      connection.onmessage = receive;
    } catch {
      disconnect();
      fallback();
    }
  }
  signal.addEventListener('abort', disconnect, { once: true });
  connect();
}

async function sourceTrack(source, signal) {
  const response = await fetch(source.url, {
    signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
  });
  if (!response.ok) return null;
  return stationTrack(source, await response.json());
}

async function tritonTrack(mount, signal) {
  const response = await fetch(`https://np.tritondigital.com/public/nowplaying?mountName=${mount}&numberToFetch=1&eventType=track`,
    { cache: 'no-store', signal, referrerPolicy: 'no-referrer' });
  if (!response.ok) return null;
  const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
  const info = xml.querySelector('nowplaying-info');
  if (!info) return null;
  const time = Number(info.getAttribute('timestamp'));
  if (time && Date.now() / 1000 - time > 900) return null;
  const read = name => info.querySelector(`property[name="${name}"]`)?.textContent.trim() || '';
  const artist = read('track_artist_name').split(',').map(a => a.trim()).filter(Boolean).join(', ');
  const cover = read('track_cover_url');
  return songInfo(read('cue_title'), artist, cover.startsWith('https://recursosweb.prisaradio.com/') ? cover : '');
}

// El elemento de audio no expone ICY. Leer solo hasta el primer bloque y cerrar la conexión.
async function icyTrack(url, signal) {
  const response = await fetch(url, {
    headers: { 'Icy-MetaData': '1' }, cache: 'no-store', referrerPolicy: 'no-referrer', signal
  });
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  try {
    if (!response.ok) return undefined;
    const interval = Number(response.headers.get('icy-metaint'));
    if (!Number.isInteger(interval) || interval < 0 || interval > 65536) return undefined;
    const bytes = new Uint8Array((interval || 65536) + 4081);
    let used = 0;
    while (used < bytes.length) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, bytes.length - used);
      bytes.set(chunk, used);
      used += chunk.length;
      let start = interval;
      // Algunas emisoras permiten CORS sin exponer la cabecera icy-metaint.
      if (!start) {
        const marker = new TextDecoder('latin1').decode(bytes.subarray(0, used)).indexOf("StreamTitle='");
        if (marker < 1) continue;
        start = marker - 1;
      }
      if (used <= start) continue;
      const end = start + 1 + bytes[start] * 16;
      if (used < end) continue;
      const block = bytes.subarray(start + 1, end);
      let text = new TextDecoder().decode(block);
      if (text.includes('�')) text = new TextDecoder('windows-1252').decode(block);
      return songInfo(text.match(/StreamTitle='(.*?)';/i)?.[1] || '');
    }
    return undefined;
  } finally {
    await reader.cancel();
  }
}

function listenForId3(signal) {
  const tracks = audio.textTracks;
  if (!tracks) return;
  const watched = new Set();
  function watch(track) {
    if (track.kind !== 'metadata' || watched.has(track)) return;
    watched.add(track);
    track.mode = 'hidden';
    track.addEventListener('cuechange', () => {
      const frames = Array.from(track.activeCues || [], cue => cue.value).filter(Boolean);
      const read = key => frames.find(frame => frame.key === key)?.data;
      const title = read('TIT2') || read('TT2');
      const artist = read('TPE1') || read('TP1');
      if (typeof title !== 'string') return;
      state.track = songInfo(title, typeof artist === 'string' ? artist : '');
      updatePlayer();
    }, { signal });
  }
  Array.from(tracks).forEach(watch);
  tracks.addEventListener('addtrack', event => watch(event.track), { signal });
}

let metadataController;
function stopMetadata() {
  clearTimeout(metadataTimer);
  metadataController?.abort();
  metadataController = null;
}

function startMetadata(url) {
  metadataController = new AbortController();
  const { signal } = metadataController;
  const mount = tritonMount(state.current, url);
  const hlsStream = isHls(url);
  if (hlsStream) listenForId3(signal);
  let source = metadataSources[state.current.name];
  if (source?.nativeOnly) source = null;
  if (hlsStream && !mount && !source) return;
  let tryIcy = !hlsStream;
  if (source?.type === 'kiss' || source?.type === 'zeno') {
    return listenLive(source, signal, () => { source = null; poll(); });
  }

  async function poll() {
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 10000);
    let result;
    try {
      if (mount) result = await tritonTrack(mount, request.signal);
      else if (source) result = await sourceTrack(source, request.signal);
      // Si la API está vacía o caducada, no perder los títulos de la propia emisión.
      if (!result && tryIcy && !request.signal.aborted) {
        try {
          const icy = await icyTrack(url, request.signal);
          if (icy === undefined) tryIcy = false;
          else result = icy;
        } catch {
          // No repetir una consulta ICY que el navegador bloquea por CORS.
          if (!request.signal.aborted) tryIcy = false;
        }
      }
    } catch {
      result = null;
      if (source && !request.signal.aborted) source = null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
    if (signal.aborted) return;
    if (result || !hlsStream) {
      state.track = result || null;
      updatePlayer();
    }
    if (mount || source || tryIcy) metadataTimer = setTimeout(poll, 20000);
  }
  poll();
}

/* ---------- Eventos ---------- */

audio.onplaying = () => {
  if (!wantPlay) return;
  clearTimeout(watchdog);
  clearTimeout(stableTimer);
  stableTimer = setTimeout(() => { failures = 0; }, STABLE_AFTER);
  setStatus('playing');
  if (!metadataController) {
    const urls = candidates(state.current);
    startMetadata(urls[urlIndex % urls.length]);
  }
};
audio.onwaiting = () => { if (wantPlay) armWatchdog(attempt); };
audio.onerror = () => fail(attempt);
audio.onended = () => fail(attempt);
// Pausa externa (auriculares desconectados, una llamada…).
audio.onpause = () => {
  if (audio.paused && !audio.ended && !audio.error && state.status === 'playing') pause();
};
window.addEventListener('online', () => {
  if (wantPlay && state.status !== 'playing') { failures = 0; connect('Reconectando…'); }
});

view.addEventListener('click', e => {
  const favorite = e.target.closest('[data-fav]');
  if (favorite) {
    const name = favorite.dataset.fav;
    toggleFavorite(name);
    return [...view.querySelectorAll('[data-fav]')].find(b => b.dataset.fav === name)?.focus({ preventScroll: true });
  }
  const element = e.target.closest('.station');
  if (!element) return;
  const station = findStation(element.dataset.name);
  playStation(station, queueFor(station, element));
});
// Si un logo falla, quedan las iniciales.
document.addEventListener('error', e => { if (e.target.matches?.('.art img')) e.target.remove(); }, true);

$('#search').oninput = e => {
  state.search = e.target.value;
  if (state.view === 'search') render();
  else location.hash = '#/buscar';
};
$$('[data-nav="search"]').forEach(a => a.addEventListener('click', () => setTimeout(() => $('#search').focus(), 0)));
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

$$('.js-heart').forEach(b => { b.onclick = () => state.current && toggleFavorite(state.current.name); });
$$('.js-play').forEach(b => { b.onclick = () => {
  if (!state.current) { $('#player-message').textContent = 'Elige una emisora de la lista'; return; }
  wantPlay ? pause() : resume();
}; });
$$('.js-prev').forEach(b => { b.onclick = () => step(-1); });
$$('.js-next').forEach(b => { b.onclick = () => step(1); });

const nowPlaying = $('#now-playing');
$('#player-open').onclick = () => { if (state.current) nowPlaying.showModal(); };
$('#np-close').onclick = () => nowPlaying.close();

const volume = $('#volume');
volume.value = localStorage.getItem('ia-volume') ?? volume.value;
audio.volume = Number(volume.value);
volume.oninput = () => { audio.volume = Number(volume.value); localStorage.setItem('ia-volume', volume.value); };

if ('mediaSession' in navigator) {
  const actions = { play: resume, pause: () => pause(), stop: () => pause(), previoustrack: () => step(-1), nexttrack: () => step(1) };
  for (const [action, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* acción no soportada */ }
  }
}

document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'Escape') $('#search').blur();
});

async function loadJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(response.status);
  return response.json();
}

async function init() {
  try {
    const [feed, logos, sources] = await Promise.all([
      loadJson(RADIO_URL), loadJson('assets/data/logos.json').catch(() => ({})),
      loadJson('assets/data/metadata.json').catch(() => ({}))
    ]);
    metadataSources = sources;
    state.stations = fromFeed(feed, logos);
  } catch {
    state.stations = fallbackStations;
  }
  state.categories = [...new Set(state.stations.map(s => s.category))];
  const last = findStation(localStorage.getItem('ia-last'));
  if (last) {
    state.current = last;
    state.queue = inCategory(last.category).map(s => s.name);
  }
  renderNavigation();
  route();
  updatePlayer();
}
init();
