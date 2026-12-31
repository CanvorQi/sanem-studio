// Network first, cache as the offline fallback: a push to GitHub Pages shows up on the next load.
const PREFIX = 'sanem-studio-';
const CACHE = `${PREFIX}v8`;
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/style.css', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  ...['anim', 'app', 'beat', 'db', 'effects', 'engine', 'export', 'fonts', 'inspector', 'keys', 'media', 'mp4', 'particles', 'picture', 'projectfile', 'render', 'shapes', 'stage', 'state', 'templates', 'timeline', 'zip'].map((f) => `js/${f}.js`),
  ...[
    'anton', 'audiowide', 'baloo2', 'bangers', 'bebasneue', 'bitcountgriddouble', 'bitcountsingle', 'blackopsone', 'bungee',
    'bungeeshade', 'caveatbrush', 'chakrapetch', 'exo2', 'handjet', 'jacquard12', 'jersey10', 'jersey25', 'kanit',
    'lobster', 'luckiestguy', 'micro5', 'montserrat', 'nosifer', 'oswald', 'pacifico', 'pixelifysans', 'poppins',
    'pressstart2p', 'rubikglitch', 'rubikwetpaint', 'russoone', 'sigmarone', 'tiny5', 'vt323',
  ].map((f) => `fonts/${f}.woff2`),
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  // Other projects on the same github.io origin share this cache storage, so only touch our own.
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(request, { cache: 'no-cache' });
      if (res.status === 200) e.waitUntil(cache.put(request, res.clone()));
      return res;
    } catch (err) {
      const hit = await cache.match(request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});
