/* Service Worker pentru SC SMART ELECTROCONECT — offline + notificări (push).
   HTML: rețea întâi (ultima versiune când ai net), cache la nevoie.
   Restul (React, Tailwind, XLSX, logo etc.): cache întâi, actualizează în fundal.
   /api/* : nu se atinge — offline-ul e tratat de aplicație.
   PUSH: afișează notificarea (cu sunet + bulină pe iconiță) și deschide aplicația la tap. */
const CACHE = 'firma-cache-v302';
const CORE = ['/', '/index.html', '/logo.png', '/logo-zi.png', '/logo-compact.png', '/logo-compact-zi.png', '/icon-192.png', '/badge.png', '/qrcode-generator.js'];

self.addEventListener('install', (e) => {
  // Copie CURATĂ în cache, nu addAll: dacă hostingul răspunde printr-un redirect,
  // addAll ar stoca un răspuns „redirected" pe care browserul îl REFUZĂ la navigare
  // → offline mort, cu eșecul înghițit pe tăcute. Așa punem mereu un 200 curat.
  e.waitUntil((async () => {
    try {
      const c = await caches.open(CACHE);
      for (const u of CORE) {
        try {
          const r = await fetch(u);
          if (r && r.ok) {
            const corp = await r.blob();
            await c.put(u, new Response(corp, { status: 200, headers: { 'content-type': r.headers.get('content-type') || 'text/html' } }));
          }
        } catch (_) {}
      }
    } catch (_) {}
    return self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    // 'firma-badge' NU se șterge: acolo stă contorul bulinei de pe iconiță —
    // altfel fiecare versiune nouă i-ar reseta omului notificările necitite.
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== 'firma-badge').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.pathname.startsWith('/api/')) return; // API-ul merge direct la rețea; offline îl tratează aplicația
  // Cărțile de vizită publice (v04.62): mereu de la server — o carte oprită de Manager nu are voie
  // să mai apară dintr-o copie salvată pe telefon.
  if (url.pathname.startsWith('/carte/') || url.pathname.startsWith('/carte-res/')) return;
  // Verificarea de versiune cere fișierul cu alt „?v=<timp>" de fiecare dată. Îl lăsăm să
  // meargă direct la rețea, FĂRĂ să-l salvăm: altfel se strângeau sute de copii de ~1,3 MB
  // sub chei mereu noi, până umpleau memoria telefonului și mureau datele offline.
  if (url.searchParams.has('v')) return;

  const isHTML = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');

  if (isHTML) {
    // Rețea întâi, dar cu RĂBDARE LIMITATĂ: pe semnalul slab de șantier (2 liniuțe,
    // nu offline), fetch-ul poate atârna zeci de secunde — aplicația părea că nu
    // pornește. După 3,5s servim din cache; rețeaua continuă în fundal și pune
    // versiunea proaspătă în cache pentru pornirea următoare.
    e.respondWith((async () => {
      const dinRetea = fetch(req).then(async (res) => {
        // DOAR răspunsurile bune, NE-redirecționate, intră în memorie — și ca o copie
        // CURATĂ (Response nou): un răspuns „redirected" pus brut în cache e refuzat de
        // browser la navigare offline, iar o pagină de eroare 500 ar suprascrie aplicația bună.
        if (res && res.ok && !res.redirected) {
          try {
            const corp = await res.clone().blob();
            const c = await caches.open(CACHE);
            await c.put(req, new Response(corp, { status: 200, headers: { 'content-type': res.headers.get('content-type') || 'text/html' } }));
          } catch (_) {}
        }
        return res;
      });
      // Fallback-ul încearcă AMBELE chei ('/', '/index.html') — oricum a apucat să se salveze.
      // DOAR pagina aplicației cade pe index.html. Altfel /proiecte.html (5,5 MB, care trece
      // lesne de 3,5s) primea ecranul de logare al aplicației în locul paginii lui.
      const ePaginaAplicatiei = url.pathname === '/' || url.pathname === '/index.html';
      const dinCache = () => ePaginaAplicatiei
        ? caches.match(req).then((c) => c || caches.match('/index.html')).then((c) => c || caches.match('/'))
        : caches.match(req, { ignoreSearch: true });
      const pauza = new Promise((r) => setTimeout(() => r('lent'), 3500));
      const primul = await Promise.race([dinRetea.catch(() => 'picat'), pauza]);
      if (primul !== 'lent' && primul !== 'picat') {
        // Serverul a răspuns repede, dar cu EROARE (500 la mentenanță)? Servim aplicația
        // bună din memorie, nu pagina de eroare.
        if (primul.ok) return primul;
        const cacheBun = await dinCache();
        if (cacheBun) return cacheBun;
        return primul;
      }
      const cache = await dinCache();
      if (cache) { dinRetea.catch(() => {}); return cache; }
      // altă pagină, încă nesalvată: așteptăm rețeaua oricât, nu dăm altă pagină în locul ei
      if (!ePaginaAplicatiei) return dinRetea.catch(() => new Response('Fără net și pagina nu e salvată pe telefon.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }));
      return dinRetea.catch(() => new Response('Fără net și fără versiune salvată.', { status: 503 }));
    })());
  } else {
    e.respondWith(
      caches.match(req).then((cached) => {
        const fetchP = fetch(req).then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy).catch(() => {}));
          }
          return res;
        }).catch(() => cached);
        return cached || fetchP;
      })
    );
  }
});

/* ---- BULINĂ CU CIFRE PE ICONIȚĂ (Badging API) ----
   Numărul de notificări necitite îl ținem în Cache (supraviețuiește repornirii SW-ului). */
async function getBadgeCount() {
  try { const c = await caches.open('firma-badge'); const r = await c.match('count'); if (!r) return 0; return Number(await r.text()) || 0; }
  catch (_) { return 0; }
}
async function setBadgeCount(n) {
  try { const c = await caches.open('firma-badge'); await c.put('count', new Response(String(n))); } catch (_) {}
}
async function aplicaBadge(n) {
  try {
    if (self.navigator && self.navigator.setAppBadge) {
      if (n > 0) await self.navigator.setAppBadge(n);
      else if (self.navigator.clearAppBadge) await self.navigator.clearAppBadge();
    }
  } catch (_) {}
}
async function crestBadge() { const n = (await getBadgeCount()) + 1; await setBadgeCount(n); await aplicaBadge(n); }
async function reseteazaBadge() { await setBadgeCount(0); await aplicaBadge(0); }

/* ---- NOTIFICĂRI (Web Push) ---- */
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; }
  catch (_) { try { data = { title: 'SC SMART ELECTROCONECT', body: e.data ? e.data.text() : '' }; } catch (__) {} }
  const title = data.title || 'SC SMART ELECTROCONECT';
  /* Cererea de concediu vine cu butoane: managerul aprobă din notificare, fără să caute. */
  const extra = (data.data && typeof data.data === 'object') ? data.data : {};
  const idConcediu = extra.tip === 'concediu' && extra.id ? String(extra.id) : null;
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/badge.png',
    data: { url: data.url || '/', tip: extra.tip || null, id: extra.id || null },
    tag: data.tag || undefined,
    renotify: !!data.tag,
    vibrate: [80, 40, 80],
  };
  if (idConcediu) {
    options.actions = [{ action: 'aproba', title: '✓ Aprobă' }, { action: 'respinge', title: '✕ Respinge' }];
    options.tag = 'concediu-' + idConcediu; // fiecare cerere separat, ca butoanele să țină de cererea ei
  }
  e.waitUntil(
    self.registration.showNotification(title, options).then(() => crestBadge())
  );
});

/* Unde are voie să ducă o notificare: DOAR în aplicația noastră. O adresă din alt site
   (venită de oriunde) devine „/". Întoarce adresa întreagă, pe originea noastră. */
function tintaSigura(u) {
  try {
    const x = new URL(String(u || '/'), self.location.origin);
    if (x.origin !== self.location.origin) return self.location.origin + '/';
    return x.href;
  } catch (_) { return self.location.origin + '/'; }
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const nd = e.notification.data || {};
  let target = tintaSigura(nd.url || '/');
  /* Buton „Aprobă / Respinge" de pe notificarea de concediu: aplicația întreabă încă o dată
     (fereastră de confirmare) și abia apoi scrie — nu se aprobă nimic din greșeală. */
  const actiune = (e.action === 'aproba' || e.action === 'respinge') && nd.tip === 'concediu' && nd.id ? e.action : null;
  if (actiune) target = self.location.origin + '/?concediu=' + encodeURIComponent(nd.id) + '&actiune=' + actiune;
  /* „/" goală = doar „deschide aplicația". Dacă e deja deschisă, o aducem în față și ATÂT —
     înainte o reîncărcam la fiecare atingere, iar omul pierdea ce avea pe ecran (formular
     început, raport pe jumătate). */
  const doarAplicatia = (() => { try { const x = new URL(target); return x.pathname === '/' && !x.search && !x.hash; } catch (_) { return true; } })();
  e.waitUntil((async () => {
    await reseteazaBadge();
    const list = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter((c) => { try { return new URL(c.url).origin === self.location.origin; } catch (_) { return false; } });
    if (actiune) {
      for (const c of list) {
        if ('focus' in c) {
          try { c.postMessage({ type: 'concediu-actiune', id: String(nd.id), actiune }); } catch (_) {}
          return c.focus();
        }
      }
    }
    for (const c of list) {
      if ('focus' in c) {
        if (!doarAplicatia) { try { if (c.navigate) c.navigate(target).catch(() => {}); } catch (_) {} }
        return c.focus();
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
  })());
});

/* Aplicația trimite numărul REAL de lucruri de rezolvat (rămâne până le rezolvi). */
self.addEventListener('message', (e) => {
  if (!e.data) return;
  if (e.data.type === 'set-badge') {
    const n = Math.max(0, Number(e.data.count) || 0);
    e.waitUntil((async () => { await setBadgeCount(n); await aplicaBadge(n); })());
  } else if (e.data.type === 'reset-badge') {
    e.waitUntil(reseteazaBadge());
  }
});
