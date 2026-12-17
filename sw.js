/* 오프라인 캐시: 앱 화면과 라이브러리를 저장해 두고, 인터넷이 없어도 열리게 한다.
   새 버전을 배포하면 VERSION 값을 올린다. */
const VERSION = 'v85'; // app.js의 APP_VERSION과 같이 올린다
const CACHE = 'band-score-' + VERSION;
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'fx.js', 'db.js', 'sync.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'logo.svg',
  'vendor/pdf.min.js', 'vendor/pdf.worker.min.js', 'vendor/supabase.js',
];
self.addEventListener('install', e => {
  // 브라우저에 남은 예전 파일이 섞이지 않게 서버에서 새로 받는다
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('band-score-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // Supabase 요청은 그대로 통과
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
