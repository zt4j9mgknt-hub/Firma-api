// Face lib/carte-sablon.js din cartea lui Sebastian (v3.9), cu locuri de completat.
const fs = require('fs');
const [, , sursa, dest, vcfSursa] = process.argv;
let h = fs.readFileSync(sursa, 'utf8').replace(/\r\n/g, '\n');
function inlocuieste(vechi, nou, toate) {
  const n = h.split(vechi).length - 1;
  if (n === 0) throw new Error('Nu am gasit: ' + vechi.slice(0, 80));
  if (!toate && n > 1) throw new Error('Gasit de ' + n + ' ori: ' + vechi.slice(0, 80));
  h = h.split(vechi).join(nou);
}
inlocuieste('<title>Farkas Sebastian · Smart Electroconect</title>', '<title>%%TITLU%%</title>');
inlocuieste('<meta name="description" content="Farkas Sebastian, General Manager, SC SMART ELECTROCONECT SRL">',
  '<meta name="description" content="%%DESCRIERE%%">\n<meta name="referrer" content="no-referrer">');
inlocuieste('<link rel="icon" href="logo.png">', '<link rel="icon" href="/logo.png">');
inlocuieste('"img/', '"/carte-res/img/', true);
inlocuieste('src="logo-deschis.png"', 'src="/carte-res/logo-deschis.png"', true);
// spatele cartii: nume, functie, contacte
const iSt = h.indexOf('<p class="nm">Farkas Sebastian</p>');
const iSf = h.indexOf('<p class="firm">');
if (iSt < 0 || iSf < 0) throw new Error('spatele');
const bucata = h.slice(iSt, iSf);
// pastram inchiderea lui .col (ultimul </div>)
const inchidere = bucata.slice(bucata.lastIndexOf('</div>'));
h = h.slice(0, iSt) + '%%SPATE%%\n        ' + inchidere + h.slice(iSf);
// butoanele din dock
const aSt = h.indexOf('<nav class="acts" aria-label="Contact">');
const aSf = h.indexOf('</nav>', aSt);
h = h.slice(0, aSt) + '<nav class="acts%%CLASA_ACTS%%" aria-label="Contact">\n%%ACTIUNI%%\n  ' + h.slice(aSf);
inlocuieste('<a class="save" href="farkas-sebastian.vcf" download="Farkas Sebastian - Smart Electroconect.vcf">',
  '<a class="save" href="%%VCF%%" download="%%VCF_NUME%%">');
// CSS in plus: nume lung, functie goala, 4 butoane
inlocuieste('  .rl{margin-top:6px;',
  '  .nm.lung{font-size:clamp(16px,calc(var(--u)*4.5),20px)}\n  .nm{max-width:calc(var(--u)*55);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n  .rl.lung{max-width:calc(var(--u)*48);font-size:clamp(10px,calc(var(--u)*2.9),11.5px);letter-spacing:.16em;line-height:15px}\n  .back .col:has(.rl.lung){top:calc(var(--u)*6)}\n  .col:has(.rl.lung) .cl{margin:calc(var(--u)*1.6) 0 calc(var(--u)*1.8)}\n  .rl{margin-top:6px;');
inlocuieste('  .act{display:flex;', '  .acts.n4{gap:clamp(14px,5vw,28px)}\n  .act{display:flex;');
if (/`|\$\{/.test(h)) throw new Error('sablonul are ` sau ${');
for (const loc of ['%%TITLU%%', '%%DESCRIERE%%', '%%SPATE%%', '%%ACTIUNI%%', '%%VCF%%', '%%VCF_NUME%%', '%%CLASA_ACTS%%'])
  if (h.split(loc).length !== 2) throw new Error('loc ' + loc);

// poza de contact din vCard: exact blocul din cartea lui Sebastian (deja publicat)
const vcf = fs.readFileSync(vcfSursa, 'utf8').replace(/\r\n/g, '\n').replace(/\n /g, '');
const m = vcf.match(/\nPHOTO;ENCODING=b;TYPE=JPEG:([A-Za-z0-9+/=]+)\n/);
if (!m) throw new Error('PHOTO');

const out = '// lib/carte-sablon.js — GENERAT din cartea lui Sebastian v3.9 (Desktop\\secretara\\cod\\carte-vizita\\index.html).\n'
  + '// Același design: carte albă cu circuite de cupru, se ridică și se întoarce la atingere.\n'
  + '// Locurile %%…%% le completează lib/carte.js, cu textele deja curățate (escape HTML).\n'
  + '// Nu se editează de mână: se regenerează cu: node lib/gen-carte-sablon.cjs <carte-vizita/index.html> lib/carte-sablon.js <farkas-sebastian.vcf>.\n\n'
  + 'export const SABLON_CARTE = ' + JSON.stringify(h) + ';\n\n'
  + '// Poza de contact din vCard: același JPEG ca în vCard-ul cărții lui Sebastian (live din 04.12.2026).\n'
  + 'export const POZA_VCARD_JPEG = ' + JSON.stringify(m[1]) + ';\n';
fs.writeFileSync(dest, out);
console.log('OK', h.length, 'caractere sablon,', m[1].length, 'caractere poza');
