// Teste pentru /api/olimp (lib/olimp.js), cu Redis simulat. Rulare: node --test teste/olimp.test.mjs
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { olimpHandler, _reseteazaLimita, _golesteCache, CHEIE, LIMITA, CACHE_MS } from '../lib/olimp.js';

const TOKEN = 'a'.repeat(64);

function redisFals() {
  const hash = new Map();
  const comenzi = [];
  const fn = async (...p) => {
    comenzi.push(p);
    if (p[0] === 'HSET') { assert.equal(p[1], CHEIE); hash.set(p[2], p[3]); return 1; }
    if (p[0] === 'HGETALL') { assert.equal(p[1], CHEIE); return [...hash.entries()].flat(); }
    throw new Error('comanda neasteptata ' + p[0]);
  };
  return { fn, hash, comenzi };
}
function resFals() {
  return {
    cod: 0, corp: undefined, antete: {},
    setHeader(k, v) { this.antete[k.toLowerCase()] = v; },
    status(c) { this.cod = c; return this; },
    json(o) { this.corp = o; return this; },
    end() { return this; },
  };
}
let acum = 1_800_000_000_000;
async function cheama({ method = 'POST', body, auth = 'Bearer ' + TOKEN, redis, token = TOKEN }) {
  const req = { method, body, headers: auth ? { authorization: auth } : {}, query: { olimp: '1' } };
  const res = resFals();
  await olimpHandler(req, res, { redis, token, acum: () => acum });
  return res;
}
beforeEach(() => { _reseteazaLimita(); _golesteCache(); acum += 10 * 60_000; });

test('POST corect: 200 și exact o comandă Redis (HSET)', async () => {
  const r = redisFals();
  const res = await cheama({ redis: r.fn, body: { zeu: 'hestia', stare: 'lucreaza', sarcina: 'Hartă fără deploy — ăîșțâ' } });
  assert.equal(res.cod, 200);
  assert.equal(r.comenzi.length, 1);
  assert.equal(r.comenzi[0][0], 'HSET');
  const v = JSON.parse(r.hash.get('hestia'));
  assert.deepEqual(Object.keys(v).sort(), ['actualizat', 'sarcina', 'stare']);
  assert.equal(v.sarcina, 'Hartă fără deploy — ăîșțâ');
});

test('POST cu corp text JSON (nu obiect) e acceptat', async () => {
  const r = redisFals();
  const res = await cheama({ redis: r.fn, body: JSON.stringify({ zeu: 'zeus', stare: 'asteapta' }) });
  assert.equal(res.cod, 200);
  assert.equal(JSON.parse(r.hash.get('zeus')).sarcina, '');
});

test('GET: întoarce doar stare/sarcina/actualizat; al doilea GET în 15 s nu atinge Redis', async () => {
  const r = redisFals();
  await cheama({ redis: r.fn, body: { zeu: 'argus', stare: 'standby', sarcina: 'gata' } });
  r.hash.set('intrus', JSON.stringify({ stare: 'lucreaza', sarcina: 'x', actualizat: 'y', parola: 'secret' }));
  r.hash.set('Rau-Nume', JSON.stringify({ stare: 'lucreaza' }));
  r.hash.set('stricat', '{nu e json');
  r.hash.set('starefalsa', JSON.stringify({ stare: 'busy' }));
  r.comenzi.length = 0;
  const g1 = await cheama({ method: 'GET', auth: null, redis: r.fn });
  assert.equal(g1.cod, 200);
  assert.deepEqual(Object.keys(g1.corp.zei).sort(), ['argus', 'intrus']);
  assert.equal(g1.corp.zei.intrus.parola, undefined);
  assert.equal(r.comenzi.length, 1);
  acum += CACHE_MS - 1;
  const g2 = await cheama({ method: 'GET', auth: null, redis: r.fn });
  assert.equal(g2.cod, 200);
  assert.equal(r.comenzi.length, 1, 'din memorie, fără Redis');
  acum += 2;
  await cheama({ method: 'GET', auth: null, redis: r.fn });
  assert.equal(r.comenzi.length, 2, 'după 15 s citește din nou');
});

test('token greșit / lipsă / alt format: 401 și zero comenzi Redis', async () => {
  const r = redisFals();
  const corp = { zeu: 'hestia', stare: 'lucreaza' };
  for (const auth of ['Bearer ' + 'b'.repeat(64), 'Bearer ' + TOKEN.slice(1), 'Bearer ', TOKEN, 'Basic ' + TOKEN, null]) {
    const res = await cheama({ redis: r.fn, body: corp, auth });
    assert.equal(res.cod, 401, String(auth));
  }
  assert.equal(r.comenzi.length, 0);
});

test('OLIMP_TOKEN nesetat sau prea scurt: 503, nimeni nu scrie', async () => {
  const r = redisFals();
  for (const token of ['', 'scurt']) {
    const res = await cheama({ redis: r.fn, token, auth: 'Bearer ' + token, body: { zeu: 'hestia', stare: 'lucreaza' } });
    assert.equal(res.cod, 503);
  }
  assert.equal(r.comenzi.length, 0);
});

test('input invalid: 400 și zero comenzi Redis', async () => {
  const r = redisFals();
  const rele = [
    undefined, null, 'nu e json', [1, 2],
    { stare: 'lucreaza' },
    { zeu: 'Hestia', stare: 'lucreaza' },
    { zeu: 'hes-tia', stare: 'lucreaza' },
    { zeu: 'hestia1', stare: 'lucreaza' },
    { zeu: 'a'.repeat(21), stare: 'lucreaza' },
    { zeu: '', stare: 'lucreaza' },
    { zeu: 'hestia', stare: 'ocupat' },
    { zeu: 'hestia', stare: 'LUCREAZA' },
    { zeu: 'hestia' },
    { zeu: 'hestia', stare: 'lucreaza', sarcina: 'x'.repeat(201) },
    { zeu: 'hestia', stare: 'lucreaza', sarcina: 123 },
    { zeu: 'hestia', stare: 'lucreaza', sarcina: 'a\u0000b' },
    { zeu: ['hestia'], stare: 'lucreaza' },
  ];
  for (const body of rele) {
    const res = await cheama({ redis: r.fn, body });
    assert.equal(res.cod, 400, JSON.stringify(body));
  }
  assert.equal(r.comenzi.length, 0);
  const ok = await cheama({ redis: r.fn, body: { zeu: 'hestia', stare: 'offline', sarcina: 'ă'.repeat(200) } });
  assert.equal(ok.cod, 200, 'exact 200 de caractere (cu diacritice) trec');
});

test('limita: maximum 10/min pe zeu, 60/min în total; peste limită 429 fără Redis', async () => {
  const r = redisFals();
  for (let i = 0; i < LIMITA.peZeu; i++) assert.equal((await cheama({ redis: r.fn, body: { zeu: 'bucla', stare: 'lucreaza' } })).cod, 200);
  const peste = await cheama({ redis: r.fn, body: { zeu: 'bucla', stare: 'lucreaza' } });
  assert.equal(peste.cod, 429);
  assert.equal(peste.antete['retry-after'], '60');
  assert.equal(r.comenzi.length, LIMITA.peZeu);
  // alt zeu merge în continuare
  assert.equal((await cheama({ redis: r.fn, body: { zeu: 'altul', stare: 'standby' } })).cod, 200);
  // limita globală
  let total = LIMITA.peZeu + 1, i = 0;
  while (total < LIMITA.global) { const z = 'z' + 'abcdefghij'[Math.floor(i / 9) % 10]; i++; if ((await cheama({ redis: r.fn, body: { zeu: z, stare: 'standby' } })).cod === 200) total++; }
  assert.equal((await cheama({ redis: r.fn, body: { zeu: 'nou', stare: 'standby' } })).cod, 429);
  assert.equal(r.comenzi.length, LIMITA.global);
  // după un minut, iar merge
  acum += LIMITA.fereastraMs;
  assert.equal((await cheama({ redis: r.fn, body: { zeu: 'bucla', stare: 'standby' } })).cod, 200);
});

test('Redis căzut: 502 (nu 200), metodă greșită: 405, OPTIONS: 200', async () => {
  const cazut = async () => { throw new Error('jos'); };
  assert.equal((await cheama({ redis: cazut, body: { zeu: 'hestia', stare: 'lucreaza' } })).cod, 502);
  assert.equal((await cheama({ method: 'GET', redis: cazut })).cod, 502);
  assert.equal((await cheama({ method: 'PUT', redis: redisFals().fn })).cod, 405);
  assert.equal((await cheama({ method: 'DELETE', redis: redisFals().fn })).cod, 405);
  assert.equal((await cheama({ method: 'OPTIONS', redis: redisFals().fn })).cod, 200);
});

test('ruta reală: api/memento.js cu ?olimp=1 ajunge la harta Olimp', async () => {
  process.env.OLIMP_TOKEN = '';
  delete process.env.KV_REST_API_URL; delete process.env.UPSTASH_REDIS_REST_URL;
  const { default: memento } = await import('../api/memento.js');
  const res = resFals();
  await memento({ method: 'POST', query: { olimp: '1' }, headers: { authorization: 'Bearer x' }, body: {} }, res);
  assert.equal(res.cod, 503, 'răspunsul vine din olimpHandler (OLIMP_TOKEN nesetat)');
  const res2 = resFals();
  await memento({ method: 'GET', query: { olimp: '1' }, headers: {} }, res2);
  assert.equal(res2.cod, 500);
  assert.match(res2.corp.error, /Baza de date/);
});
