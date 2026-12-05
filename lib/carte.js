// lib/carte.js
// CĂRȚI DE VIZITĂ DIGITALE PENTRU ANGAJAȚI (v04.62).
//
// Fiecare om cu cont în aplicație poate avea o carte publică, cu același design ca a lui
// Sebastian (v3.9), fără un site separat pentru fiecare: o singură rută dinamică.
//   GET /carte/<slug>              -> pagina cărții (vercel.json o trimite la /api/semnare?carte=<slug>)
//   GET /carte/<slug>/contact.vcf  -> contactul de salvat în telefon (vCard 3.0, făcut pe loc)
// Stă în lib/, nu în api/: planul Vercel dă cel mult 12 funcții, și le avem pe toate.
//
// Datele cărții stau separat de conturi, în hash-ul Redis „firma:carti" (câmp = id-ul omului):
//   { slug, activ, opritDeManager, functie, telefon, email, creat, modificat }
//   activ          = comutatorul OMULUI („Activează cartea mea"), implicit oprit;
//   opritDeManager = Managerul a oprit-o (ex. la plecarea din firmă).
// Numele vine mereu din lista de utilizatori (firma:users) — nu se copiază.
//
// Reguli (decizia lui Sebastian, 05.12.2026):
//   • linkul nu se ghicește: numele + un cod aleator de 7 caractere (~27 miliarde de variante);
//   • cartea e un beneficiu OPȚIONAL (Sebastian, 05.12.2026): e oprită până o activează omul
//     însuși din „Cartea mea"; o poate opri oricând; Managerul o poate opri și el;
//   • „Sună firma" (0757 921 612) apare pe toate cărțile;
//   • telefonul angajatului APARE pe carte dacă e completat (pe carte sau în fișă) — Sebastian,
//     05.12.2026: fără bifă; Sună / WhatsApp folosesc numărul lui, „Sună firma" e butonul secundar;
//   • carte inactivă, om șters sau link greșit -> aceeași pagină neutră „carte indisponibilă",
//     ca din afară să nu se poată afla dacă un link a existat.

import crypto from 'crypto';
import { SABLON_CARTE, POZA_VCARD_JPEG } from './carte-sablon.js';

export const CHEIE_CARTI = 'firma:carti';
export const TEL_FIRMA = '+40757921612';
export const TEL_FIRMA_AFISAT = '+40 757 921 612';
export const EMAIL_FIRMA = 'office@smartelectroconect.ro';
export const FIRMA = 'SC SMART ELECTROCONECT SRL';

const LITERE_COD = 'abcdefghjkmnpqrstuvwxyz23456789';   // fără 0/o, 1/l/i — nu se încurcă la citit
const LUNGIME_COD = 7;
export const LIMITE = { functie: 40, telefon: 20, email: 80 };
/* Funcția scrisă pe carte când Managerul n-a scris alta (Sebastian, 05.12.2026). */
export const FUNCTIE_IMPLICITA = 'Electrician';

/* ===== TEXTE ===== */
export function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/* fără caractere de control (rânduri noi, tab-uri) — un text de pe carte e pe un singur rând */
export function curata(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 200);
}
export function slugNume(nume) {
  const s = String(nume || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return s || 'carte';
}
export function codAleator(n = LUNGIME_COD) {
  let c = '';
  for (let i = 0; i < n; i++) c += LITERE_COD[crypto.randomInt(LITERE_COD.length)];
  return c;
}
export function slugNou(nume) { return slugNume(nume) + '-' + codAleator(); }
export function slugValid(s) { return typeof s === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*-[a-z0-9]{7}$/.test(s) && s.length <= 60; }

/* Telefon -> { e164: '+407…', afisat: '+40 7xx xxx xxx' } sau null.
   Acceptă 07xx xxx xxx, 0040…, +40…, și numere străine cu +. */
export function telefonNormalizat(t) {
  const brut = String(t || '').trim();
  if (!brut) return null;
  let d = brut.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) {
    if (/^0\d{9}$/.test(d)) d = '+40' + d.slice(1);
    else if (/^40\d{9}$/.test(d)) d = '+' + d;
    else return null;
  }
  if (!/^\+\d{8,15}$/.test(d)) return null;
  let afisat = d;
  const ro = d.match(/^\+40(\d{3})(\d{3})(\d{3})$/);
  if (ro) afisat = '+40 ' + ro[1] + ' ' + ro[2] + ' ' + ro[3];
  return { e164: d, afisat };
}
export function emailValid(e) { return /^[^\s@<>"']{1,64}@[^\s@<>"']+\.[a-z]{2,}$/i.test(String(e || '')); }

/* ===== CE SE VEDE PE CARTE =====
   user = omul din firma:users; carte = înregistrarea din firma:carti.
   Telefonul de pe carte: cel scris pe carte de Manager, altfel cel din fișa omului. */
export function vedereCarte(user, carte) {
  const tel = telefonNormalizat(curata(carte && carte.telefon, LIMITE.telefon) || (user && user.telefon));
  const email = carte && emailValid(carte.email) ? curata(carte.email, LIMITE.email) : EMAIL_FIRMA;
  return {
    nume: curata(user && user.nume, 60) || 'Smart Electroconect',
    functie: curata(carte && carte.functie, LIMITE.functie) || (user && user.rol === 'Manager' ? '' : FUNCTIE_IMPLICITA),
    tel,                 // null = omul nu are telefon valid: rămâne doar numărul firmei
    email,
  };
}

/* ===== vCard 3.0 ===== */
function escVcf(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1'); }
/* rânduri de cel mult 75 de octeți (RFC 6350 §3.2), fără să rupem o literă UTF-8 în două */
function pliaza(linie) {
  const out = [];
  let cur = '', octeti = 0, max = 75;
  for (const ch of linie) {
    const n = Buffer.byteLength(ch, 'utf8');
    if (octeti + n > max) { out.push(cur); cur = ' '; octeti = 1; max = 75; }
    cur += ch; octeti += n;
  }
  out.push(cur);
  return out.join('\r\n');
}
export function vcard(v, urlCarte) {
  const parti = v.nume.split(' ');
  const familie = parti.length > 1 ? parti[0] : '';
  const prenume = parti.length > 1 ? parti.slice(1).join(' ') : parti[0];
  const r = [
    'BEGIN:VCARD', 'VERSION:3.0',
    'N:' + escVcf(familie) + ';' + escVcf(prenume) + ';;;',
    'FN:' + escVcf(v.nume),
    'ORG:' + escVcf(FIRMA),
  ];
  if (v.functie) r.push('TITLE:' + escVcf(v.functie));
  if (v.tel) r.push('TEL;TYPE=CELL:' + v.tel.e164);
  r.push('TEL;TYPE=WORK,VOICE:' + TEL_FIRMA);
  r.push('EMAIL;TYPE=INTERNET:' + escVcf(v.email));
  if (urlCarte) r.push('URL:' + escVcf(urlCarte));
  r.push('PHOTO;ENCODING=b;TYPE=JPEG:' + POZA_VCARD_JPEG);
  r.push('END:VCARD');
  return r.map(pliaza).join('\r\n') + '\r\n';
}
export function numeFisierVcf(nume) {
  const a = String(nume || 'contact').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 -]+/g, '').trim().replace(/\s+/g, '-');
  return (a || 'contact') + '-Smart-Electroconect.vcf';
}

/* ===== PAGINA CĂRȚII ===== */
const IC_TEL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3.5h3.2l1.6 4.2-2.1 1.4a11.5 11.5 0 0 0 7.2 7.2l1.4-2.1 4.2 1.6V19a1.6 1.6 0 0 1-1.7 1.6A16.6 16.6 0 0 1 3.4 5.2 1.6 1.6 0 0 1 5 3.5z"/></svg>';
const IC_WA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 20.5l1.4-4.4A8.5 8.5 0 1 1 8 19.1z"/><path d="M9.2 8.5c.4 2.7 2.6 5 5.3 5.4"/></svg>';
const IC_MAIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>';
const IC_FIRMA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20.5V10l8-6 8 6v10.5"/><path d="M9.5 20.5v-6h5v6"/></svg>';
const act = (href, svg, eticheta) => '    <a class="act" href="' + escHtml(href) + '"><i>' + svg.replace('<svg ', '<svg class="ic" ') + '</i>' + escHtml(eticheta) + '</a>';

export function htmlCarte(v, slug) {
  const nm = '<p class="nm' + (v.nume.length > 17 ? ' lung' : '') + '">' + escHtml(v.nume) + '</p>';
  const rl = v.functie ? '\n          <p class="rl' + (v.functie.length > 20 ? ' lung' : '') + '">' + escHtml(v.functie.toLocaleUpperCase('ro-RO')) + '</p>' : '';
  const randTel = v.tel
    ? '<span class="ics" aria-label="Telefon și WhatsApp">' + IC_TEL + IC_WA + '</span>\n            <span>' + escHtml(v.tel.afisat) + '</span>'
    : '<span class="ics" aria-label="Telefon firmă">' + IC_TEL + '</span>\n            <span>' + escHtml(TEL_FIRMA_AFISAT) + '</span>';
  const spate = nm + rl
    + '\n          <div class="cl" aria-hidden="true"></div>\n          <div class="ct">\n            '
    + randTel
    + '\n            <span class="ics" aria-label="E-mail">' + IC_MAIL + '</span>\n            <span>' + escHtml(v.email) + '</span>\n          </div>';
  const actiuni = [];
  if (v.tel) {
    actiuni.push(act('tel:' + v.tel.e164, IC_TEL, 'Sună'));
    actiuni.push(act('https://wa.me/' + v.tel.e164.slice(1), IC_WA, 'WhatsApp'));
  }
  actiuni.push(act('tel:' + TEL_FIRMA, IC_FIRMA, 'Sună firma'));
  actiuni.push(act('mailto:' + v.email, IC_MAIL, 'E-mail'));
  const descriere = v.nume + (v.functie ? ', ' + v.functie : '') + ', ' + FIRMA;
  const valori = {
    '%%TITLU%%': escHtml(v.nume + ' · Smart Electroconect'),
    '%%DESCRIERE%%': escHtml(descriere),
    '%%SPATE%%': spate,
    '%%ACTIUNI%%': actiuni.join('\n'),
    '%%CLASA_ACTS%%': actiuni.length >= 4 ? ' n4' : '',
    '%%VCF%%': '/carte/' + escHtml(slug) + '/contact.vcf',
    '%%VCF_NUME%%': escHtml(v.nume + ' - Smart Electroconect.vcf'),
  };
  return SABLON_CARTE.replace(/%%[A-Z_]+%%/g, (k) => (k in valori ? valori[k] : k));
}

export function htmlIndisponibila() {
  return '<!doctype html>\n<html lang="ro">\n<head>\n<meta charset="utf-8">\n'
    + '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + '<title>Carte indisponibilă · Smart Electroconect</title>\n<meta name="robots" content="noindex">\n'
    + '<meta name="referrer" content="no-referrer">\n<meta name="color-scheme" content="light dark">\n<link rel="icon" href="/logo.png">\n'
    + '<style>\n'
    + '  *{box-sizing:border-box;margin:0;padding:0}\n'
    + '  html,body{height:100%}\n'
    + '  body{background:#FFFFFF;color:#0B2545;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,Roboto,Helvetica,Arial,sans-serif;\n'
    + '    display:flex;align-items:center;justify-content:center;padding:24px 16px;text-align:center;-webkit-font-smoothing:antialiased}\n'
    + '  main{max-width:360px;width:100%}\n'
    + '  img{width:min(220px,60vw);height:auto;display:block;margin:0 auto 28px}\n'
    + '  h1{font-size:19px;font-weight:600;letter-spacing:-.01em;margin-bottom:8px}\n'
    + '  p{font-size:14px;line-height:21px;color:#4A5B6E}\n'
    + '  .rule{width:48px;height:1px;background:#00A8E8;margin:22px auto}\n'
    + '  a{color:#0B2545;text-decoration:none;border-bottom:1px solid rgba(0,168,232,.6)}\n'
    + '  @media (prefers-color-scheme:dark){body{background:#0B0806;color:#F2F5F9}p{color:#B9C2CC}a{color:#F2F5F9}img{background:#FFFFFF;border-radius:10px;padding:10px}}\n'
    + '</style>\n</head>\n<body>\n<main>\n'
    + '  <img src="/carte-res/logo-deschis.png" alt="Smart Electroconect" width="882" height="583">\n'
    + '  <h1>Carte de vizită indisponibilă</h1>\n'
    + '  <p>Această carte de vizită nu mai este activă.</p>\n'
    + '  <div class="rule" aria-hidden="true"></div>\n'
    + '  <p>' + escHtml(FIRMA) + '<br><a href="tel:' + TEL_FIRMA + '">' + escHtml(TEL_FIRMA_AFISAT) + '</a> · <a href="mailto:' + EMAIL_FIRMA + '">' + EMAIL_FIRMA + '</a></p>\n'
    + '</main>\n</body>\n</html>\n';
}

/* Cartea se vede doar dacă a activat-o omul ȘI n-a oprit-o Managerul. */
export function eVizibila(c) { return !!(c && c.activ === true && !c.opritDeManager); }

/* ===== BAZA (Upstash REST) ===== */
async function redis(cmd) {
  const base = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) throw new Error('Baza de date nu e configurată.');
  const r = await fetch(base, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd.map(String)),
  });
  const d = await r.json();
  if (d && d.error) throw new Error('Redis: ' + d.error);
  return d ? d.result : null;
}
/* HGETALL întoarce [câmp, valoare, câmp, valoare…] */
export function dinHash(arr) {
  const o = {};
  if (Array.isArray(arr)) for (let i = 0; i + 1 < arr.length; i += 2) {
    try { o[arr[i]] = JSON.parse(arr[i + 1]); } catch (_) { /* rând stricat: îl sărim */ }
  }
  return o;
}

/* ===== RUTA PUBLICĂ =====
   „deps" e doar pentru teste: { citesteUsers, citesteCarti }. */
export default async function paginaCarte(req, res, deps = {}) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Fără cache: când Managerul oprește cartea, linkul trebuie să arate imediat pagina neutră.
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  const q = req.query || {};
  const slug = String(q.carte || '').toLowerCase();
  const vreaVcf = String(q.vcf || '') === '1';
  const indisponibila = () => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(404).send(htmlIndisponibila());
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return res.status(405).send('Metoda nepermisă.'); }
  if (!slugValid(slug)) return indisponibila();
  let carti, users;
  try {
    carti = deps.citesteCarti ? await deps.citesteCarti() : dinHash(await redis(['HGETALL', CHEIE_CARTI]));
    const brut = deps.citesteUsers ? await deps.citesteUsers() : await redis(['GET', 'firma:users']);
    users = typeof brut === 'string' ? JSON.parse(brut) : (Array.isArray(brut) ? brut : []);
  } catch (_) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(503).send(htmlIndisponibila().replace('nu mai este activă', 'nu poate fi încărcată acum. Încercați mai târziu'));
  }
  const userId = Object.keys(carti).find((id) => carti[id] && carti[id].slug === slug);
  const carte = userId ? carti[userId] : null;
  const user = userId ? users.find((u) => u && String(u.id) === String(userId)) : null;
  if (!eVizibila(carte) || !user) return indisponibila();
  const v = vedereCarte(user, carte);
  if (vreaVcf) {
    const gazda = String(req.headers['x-forwarded-host'] || req.headers.host || '').replace(/[^a-z0-9.:-]/gi, '');
    const url = gazda ? 'https://' + gazda + '/carte/' + slug : '';
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="' + numeFisierVcf(v.nume) + '"');
    return res.status(200).send(vcard(v, url));
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(200).send(htmlCarte(v, slug));
}
