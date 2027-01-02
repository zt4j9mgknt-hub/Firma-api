// lib/olimp.js
// HARTA OLIMP FĂRĂ DEPLOY-URI (04.12.2026).
//
// Înainte: fiecare stare de agent era un commit pe main (olimp/stari.json) -> un deploy Vercel
// la fiecare stare -> 112 deploy-uri într-o zi și contul Hobby blocat 24 h.
// Acum: starea stă în Redis (Upstash), într-un singur hash „olimp:stari”.
//
//   GET  /api/olimp  -> { zei: { <zeu>: { stare, sarcina, actualizat } } }   (public, ca vechiul stari.json)
//   POST /api/olimp  -> { zeu, stare, sarcina }  cu antetul  Authorization: Bearer <OLIMP_TOKEN>
//
// Consum Redis: POST valid = 1 comandă (HSET). GET = 1 comandă (HGETALL), dar răspunsul se ține
// 15 s în memoria funcției, deci mai multe hărți deschise nu înmulțesc citirile.
// Cererile cu token greșit, input invalid sau peste limită NU ating Redis (0 comenzi).
//
// Ruta: /api/olimp e rescrisă în vercel.json spre /api/memento?olimp=1 (Hobby are maximum
// 12 funcții și le avem pe toate 12; un fișier nou în api/ ar strica deploy-ul).

import crypto from 'crypto';

export const CHEIE = 'olimp:stari';
export const STARI = ['lucreaza', 'asteapta', 'standby', 'offline'];
export const MAX_SARCINA = 200;
const RE_ZEU = /^[a-z]{1,20}$/;
// caractere de control (fără tab/rând nou, pe care le transformăm în spațiu)
const RE_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/* ---------- limita de cereri (în memoria funcției, 0 comenzi Redis) ----------
   Pe zeu: maximum 10 POST pe minut. Pe toată funcția: maximum 60 POST pe minut.
   Cu Fluid compute cererile unei bucle ajung la aceeași instanță caldă, deci bucla e oprită
   înainte să ajungă la Redis. Chiar și în cel mai rău caz (instanțe noi la fiecare cerere),
   o buclă de 1 cerere/s ar costa ~86.400 comenzi/zi (NEVERIFICAT exact pe factura Upstash). */
export const LIMITA = { peZeu: 10, global: 60, fereastraMs: 60_000 };
const contor = { start: 0, global: 0, zei: new Map() };
export function _reseteazaLimita() { contor.start = 0; contor.global = 0; contor.zei.clear(); }
function permis(zeu, acum) {
  if (acum - contor.start >= LIMITA.fereastraMs) { contor.start = acum; contor.global = 0; contor.zei.clear(); }
  const z = contor.zei.get(zeu) || 0;
  if (contor.global >= LIMITA.global || z >= LIMITA.peZeu) return false;
  contor.global++; contor.zei.set(zeu, z + 1);
  return true;
}

/* ---------- token: comparat în timp constant (hash-uri de lungime egală) ---------- */
export function tokenCorect(primit, asteptat) {
  if (typeof primit !== 'string' || typeof asteptat !== 'string' || asteptat.length < 32) return false;
  const a = crypto.createHash('sha256').update(primit, 'utf8').digest();
  const b = crypto.createHash('sha256').update(asteptat, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

/* ---------- validare strictă ---------- */
export function valideaza(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { eroare: 'Corp JSON lipsă.' };
  const { zeu, stare } = body;
  let { sarcina } = body;
  if (typeof zeu !== 'string' || !RE_ZEU.test(zeu)) return { eroare: 'zeu: doar litere mici a-z (1-20).' };
  if (typeof stare !== 'string' || !STARI.includes(stare)) return { eroare: 'stare: lucreaza | asteapta | standby | offline.' };
  if (sarcina == null) sarcina = '';
  if (typeof sarcina !== 'string') return { eroare: 'sarcina: text.' };
  if (RE_CONTROL.test(sarcina)) return { eroare: 'sarcina: caractere nepermise.' };
  sarcina = sarcina.replace(/[\t\r\n]+/g, ' ').trim();
  if ([...sarcina].length > MAX_SARCINA) return { eroare: `sarcina: maximum ${MAX_SARCINA} de caractere.` };
  return { zeu, stare, sarcina };
}

/* ---------- Redis prin REST-ul Upstash (ca în restul aplicației, fără biblioteci) ---------- */
export function redisImplicit() {
  const base = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) return null;
  return async (...parti) => {
    const r = await fetch(base, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(parti.map(String)),
    });
    const d = await r.json();
    if (d && d.error) throw new Error('Redis: ' + d.error);
    return d ? d.result : null;
  };
}

/* HGETALL întoarce [camp, valoare, camp, valoare, ...]. Păstrăm doar câmpurile cunoscute. */
function dinHash(lista) {
  const zei = {};
  if (!Array.isArray(lista)) return zei;
  for (let i = 0; i + 1 < lista.length; i += 2) {
    const id = lista[i];
    if (!RE_ZEU.test(String(id))) continue;
    try {
      const v = JSON.parse(lista[i + 1]);
      if (!v || !STARI.includes(v.stare)) continue;
      zei[id] = { stare: v.stare, sarcina: String(v.sarcina || '').slice(0, MAX_SARCINA * 2), actualizat: String(v.actualizat || '') };
    } catch (_) { /* rând stricat: îl sărim */ }
  }
  return zei;
}

/* memoria scurtă pentru GET (15 s), ca polling-ul hărții să nu înmulțească citirile */
export const CACHE_MS = 15_000;
const cache = { t: 0, zei: null };
export function _golesteCache() { cache.t = 0; cache.zei = null; }

export async function olimpHandler(req, res, opt = {}) {
  const redis = opt.redis !== undefined ? opt.redis : redisImplicit();
  const acum = opt.acum ? opt.acum() : Date.now();
  const tokenAsteptat = opt.token !== undefined ? opt.token : (process.env.OLIMP_TOKEN || '');

  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Access-Control-Allow-Origin', process.env.APP_ORIGIN || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method === 'GET') {
    if (!redis) return res.status(500).json({ error: 'Baza de date nu este configurata.' });
    if (cache.zei && acum - cache.t < CACHE_MS) return res.status(200).json({ zei: cache.zei });
    try {
      const zei = dinHash(await redis('HGETALL', CHEIE));
      cache.zei = zei; cache.t = acum;
      return res.status(200).json({ zei });
    } catch (e) {
      return res.status(502).json({ error: 'Nu am putut citi starile.' });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Metoda nepermisa.' });

  // 1) token (înainte de orice altceva; fără token configurat, nimeni nu scrie)
  if (!tokenAsteptat || tokenAsteptat.length < 32) return res.status(503).json({ error: 'OLIMP_TOKEN nu este setat.' });
  const h = String(req.headers?.authorization || req.headers?.Authorization || '');
  const primit = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!tokenCorect(primit, tokenAsteptat)) return res.status(401).json({ error: 'Token invalid.' });

  // 2) input
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body || '{}'); } catch (_) { body = null; } }
  const v = valideaza(body);
  if (v.eroare) return res.status(400).json({ error: v.eroare });

  // 3) limita
  if (!permis(v.zeu, acum)) {
    res.setHeader('Retry-After', '60');
    return res.status(429).json({ error: 'Prea multe actualizari. Incearca peste un minut.' });
  }

  // 4) o singură comandă: HSET olimp:stari <zeu> <json>
  if (!redis) return res.status(500).json({ error: 'Baza de date nu este configurata.' });
  const val = { stare: v.stare, sarcina: v.sarcina, actualizat: new Date(acum).toISOString() };
  try {
    await redis('HSET', CHEIE, v.zeu, JSON.stringify(val));
  } catch (e) {
    return res.status(502).json({ error: 'Nu am putut salva starea.' });
  }
  if (cache.zei) cache.zei = { ...cache.zei, [v.zeu]: val };
  return res.status(200).json({ ok: true, zeu: v.zeu, stare: v.stare, actualizat: val.actualizat });
}
