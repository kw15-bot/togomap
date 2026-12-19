self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '通知', {
    body: d.body || '', tag: d.tag || ('n-' + Date.now()), renotify: true,
    icon: 'i.png', badge: 'i.png', data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.split('#')[0].split('?')[0] === url.split('#')[0].split('?')[0]);
    if (open && open.navigate) return open.navigate(url).then(c => (c || open).focus()).catch(() => open.focus());
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});

// 2026-12-19: 衛星画像のダウンロード(進み具合と取消を出す)。ページから {type:'dl', id, url, name} を受け取り、
// ./__dl/<id> への読み込みを横取りして中継の URL を流す。ブラウザの普通のダウンロードになるのでメモリにためない。
// 進み具合はページへ BroadcastChannel('dl') で送る。{type:'cancel', id} で取り消す。
const DL = new Map();
const dlChan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dl') : null;
self.addEventListener('message', e => {
  const m = e.data || {};
  if (m.type === 'dl' && m.id && m.url){
    DL.set(m.id, { url: m.url, name: m.name || 'download.zip' });
    if (e.ports && e.ports[0]) e.ports[0].postMessage({ ok: true });
  } else if (m.type === 'ping'){
    // ダウンロード中にページから20秒ごとに届く。届くたびに sw.js が止められずに済む(長い zip が途中で切れないように)
    if (e.waitUntil) e.waitUntil(Promise.resolve());
  } else if (m.type === 'cancel' && m.id){
    const d = DL.get(m.id);
    if (d && d.ctrl) d.ctrl.abort();
    DL.delete(m.id);
  }
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  const m = u.origin === self.location.origin && u.pathname.match(/\/__dl\/([\w-]+)$/);
  if (m) e.respondWith(streamDownload(m[1]));
});
async function streamDownload(id){
  const d = DL.get(id);
  const say = o => { if (dlChan) dlChan.postMessage({ id, ...o }); };
  if (!d){ say({ error: 'expired' }); return new Response('', { status: 404 }); }
  const ctrl = new AbortController();
  d.ctrl = ctrl;
  let r;
  try { r = await fetch(d.url, { signal: ctrl.signal }); }
  catch (err){ DL.delete(id); say({ error: String(err && err.message || err), cancelled: ctrl.signal.aborted }); return new Response('', { status: 502 }); }
  if (!r.ok || !r.body){
    const t = await r.text().catch(() => '');
    DL.delete(id); say({ error: t || ('HTTP ' + r.status), status: r.status });
    return new Response('', { status: 502 });
  }
  const total = Number(r.headers.get('Content-Length')) || 0;
  let loaded = 0, last = 0;
  const ts = new TransformStream({
    transform(chunk, c){
      loaded += chunk.byteLength;
      const now = Date.now();
      if (now - last > 400){ last = now; say({ loaded, total }); }
      c.enqueue(chunk);
    },
    flush(){ DL.delete(id); say({ loaded, total, done: true }); },
  });
  r.body.pipeTo(ts.writable, { signal: ctrl.signal }).catch(err => {
    DL.delete(id); say({ error: String(err && err.message || err), cancelled: ctrl.signal.aborted });
  });
  const h = new Headers({ 'Content-Type': r.headers.get('Content-Type') || 'application/zip',
    'Content-Disposition': `attachment; filename="${String(d.name).replace(/["\\\r\n]/g, '_')}"` });
  if (total) h.set('Content-Length', String(total));
  return new Response(ts.readable, { headers: h });
}
