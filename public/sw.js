// Sales Funnel service worker: lets the app be installed on a phone's home screen.
// Nothing is kept for offline use (the app needs a connection); pages that can't load show a "No connection" page.
const OFFLINE = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>No connection</title>' +
  '<body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#f5f7fa;color:#1d2430">' +
  '<div style="text-align:center;padding:24px"><div style="font-size:40px">📶</div><h2>No connection</h2>' +
  '<p>Sales Funnel needs the internet. Check your signal or Wi-Fi, then try again.</p>' +
  '<button onclick="location.reload()" style="font-size:16px;padding:10px 18px;border-radius:8px;border:0;background:#1f5fbf;color:#fff">Try again</button></div>'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
})
