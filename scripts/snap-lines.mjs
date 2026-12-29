// Ιστορικό γραμμών: σε κάθε τρέξιμο κρατάει ένα «στιγμιότυπο» κάθε γραμμής (bet365 και Stoiximan) που άλλαξε,
// ώστε να φαίνεται πώς άνοιξε και πώς έκλεισε (πριν τη σέντρα). Μετά τη σέντρα δεν γράφεται τίποτα για τον αγώνα.
// Μορφή data/line-history.json: {v:1, m:{matchId:[ώρα σέντρας, πρωτάθλημα, γηπ., φιλ.]}, h:{"mid:stat:side[:sx]": [[t, line, over, under], ...]}}
// Κρατάει και τις εναλλακτικές γραμμές: για κάθε στιγμιότυπο, μαζί με την κύρια, όλες οι [line, over, under] (πεδίο 4).
import { readFile, writeFile } from 'node:fs/promises';

const OUT = process.env.OUT || 'data/line-history.json';
const COMPS = ['ucl', 'uel', 'epl', 'laliga', 'seriea', 'bundesliga', 'superleague'];
const now = Date.now();

const L = JSON.parse(await readFile('data/lines.json', 'utf8'));
let H = {v: 1, m: {}, h: {}};
try { const o = JSON.parse(await readFile(OUT, 'utf8')); if (o && o.h) H = {v: 1, m: o.m || {}, h: o.h}; } catch {}

// ώρες σέντρας και ονόματα ομάδων
const info = {};
for (const c of COMPS) {
  try {
    const d = JSON.parse(await readFile(`data/${c}.json`, 'utf8')), T = d.teams || {};
    for (const m of d.matches || []) info[m.id] = [m.date, c, T[m.h]?.name || '', T[m.a]?.name || ''];
  } catch {}
}

const same = (a, b) => a && b && a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && JSON.stringify(a[4] || null) === JSON.stringify(b[4] || null);
let add = 0, keys = 0;
for (const [key, v] of Object.entries(L)) {
  if (!v || v.line == null) continue;
  const [mid, k] = key.split(':'), I = info[mid];
  if (!I || k === '1x2') continue;
  if (I[0] <= now) continue;                       // ο αγώνας ξεκίνησε: το ιστορικό του έχει κλείσει
  H.m[mid] = I;
  const alts = (v.alts || []).filter(a => a && a[0] != null).map(a => [a[0], a[1] ?? null, a[2] ?? null]);
  const snap = [Math.min(v.t || now, now), v.line, v.over ?? null, v.under ?? null, alts.length ? alts : null];
  const arr = H.h[key] ||= [];
  if (!arr.length) keys++;
  if (same(arr[arr.length - 1], snap)) continue;
  if (arr.length && snap[0] <= arr[arr.length - 1][0]) snap[0] = now;   // νέα τιμή με παλιό t (π.χ. το bot δεν άλλαξε το t)
  arr.push(snap); add++;
}
// καθάρισμα: αγώνες πάνω από 60 μέρες πριν φεύγουν
for (const [mid, I] of Object.entries(H.m)) if (I[0] < now - 60 * 864e5) {
  delete H.m[mid];
  for (const key of Object.keys(H.h)) if (key.startsWith(mid + ':')) delete H.h[key];
}
await writeFile(OUT, JSON.stringify(H));
console.log(`Ιστορικό γραμμών: ${add} νέα στιγμιότυπα · ${keys} νέες γραμμές · σύνολο ${Object.keys(H.h).length} γραμμές σε ${Object.keys(H.m).length} αγώνες`);
