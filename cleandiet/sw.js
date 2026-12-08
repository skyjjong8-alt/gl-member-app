// 앱 화면 파일을 저장해 두어 인터넷이 약해도 열리게 하는 서비스 워커입니다.
// 기록 데이터는 기기(localStorage)와 구글 시트에 저장되며 여기와는 무관합니다.
// 파일을 수정해서 다시 올릴 때는 아래 버전 숫자를 하나 올려주세요 (v1 → v2).
const CACHE = 'cleandiet-v9';
const SHELL = [
  './', './index.html', './style.css?v=9', './content.js?v=9', './quantum_ref.js?v=9', './app.js?v=9', 
  './icon-192.png?v=1', './icon-512.png?v=1', './apple-touch-icon.png?v=1', './favicon-64.png?v=1',
  './img/ambro.jpg?v=2', './img/ambroAO.jpg?v=2', './img/cata.jpg?v=2', './img/empact.jpg?v=2', './img/gi.jpg?v=2', './img/nutri.jpg?v=2', './img/omega.jpg?v=2', './img/osorin.jpg?v=2', './img/osp.jpg?v=2', './img/phyto.jpg?v=2', './img/plen.jpg?v=2', './img/pure.jpg?v=2', './img/shape.jpg?v=2', './img/vital.jpg?v=2'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('cleandiet-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// 회원관리 앱과 같은 주소라서, 지울 때는 클린다이어트 캐시(cleandiet-)만 지웁니다.
// 같은 주소의 파일만: 인터넷 우선, 안 되면 저장해 둔 것 사용
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); return res; })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html')))
  );
});

// 알림을 누르면 앱을 열거나 앞으로 가져온다
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
