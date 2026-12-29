// «Παγώνει» τα value bets πριν από τη σέντρα: ανοίγει τη σελίδα σε headless Chromium, παίρνει τις εκτιμήσεις
// για όσους αγώνες δεν έχουν αρχίσει (με τις γραμμές του repo) και τις γράφει στο data/picks.json.
// Αγώνες που έχουν ήδη αρχίσει δεν αλλάζουν ποτέ — έτσι το ιστορικό δείχνει ό,τι πρότεινε η σελίδα τότε.
// Μορφή: {v:1, m:{matchId: ώρα σέντρας}, p:{"matchId:stat:side": pick}} — στο m μπαίνει κάθε αγώνας που εκτιμήθηκε,
// στο p μόνο τα picks με value ≥ MIN (το κατώτερο φίλτρο της σελίδας).
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(process.cwd()), OUT = process.env.OUT || 'data/picks.json', MIN = 0.05;
const TYPES = {'.html': 'text/html; charset=utf-8', '.json': 'application/json', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'};
const srv = createServer(async (q, s) => {
  try {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    const f = resolve(join(ROOT, p)); if (!f.startsWith(ROOT)) throw 0;
    const b = await readFile(f); s.writeHead(200, {'content-type': TYPES[extname(f)] || 'application/octet-stream'}); s.end(b);
  } catch { s.writeHead(404); s.end(); }
}).listen(0, '127.0.0.1');
await new Promise(r => srv.once('listening', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const br = await chromium.launch();
let rows;
try {
  const pg = await br.newPage();
  await pg.route('**/*', r => r.request().url().startsWith(base) ? r.continue() : r.abort());   // χωρίς λογότυπα / εξωτερικά
  pg.on('pageerror', e => console.log('  σφάλμα σελίδας:', e.message));
  await pg.goto(base + '/index.html');
  await pg.waitForFunction(() => typeof window.__freeze === 'function', null, {timeout: 60000});
  rows = await pg.evaluate(() => window.__freeze());
} finally { await br.close(); srv.close(); }

let P = {v: 1, m: {}, p: {}};
try { const o = JSON.parse(await readFile(OUT, 'utf8')); if (o && o.p) P = {v: 1, m: o.m || {}, p: o.p}; } catch {}
const now = Date.now();
// ό,τι δεν έχει αρχίσει ακόμα ξαναγράφεται από την τελευταία εκτίμηση
for (const [mid, d] of Object.entries(P.m)) if (d > now) delete P.m[mid];
for (const [k, r] of Object.entries(P.p)) if (r.date > now) delete P.p[k];
let n = 0;
for (const r of rows) {
  if (r.date <= now) continue;
  P.m[r.mid] = r.date;
  if (r.rv >= MIN - 1e-9) { P.p[`${r.mid}:${r.k}:${r.sd}`] = {...r, t: now}; n++; }
}
await writeFile(OUT, JSON.stringify(P));
console.log(`Αγώνες που εκτιμήθηκαν: ${new Set(rows.map(r => r.mid)).size} · picks ≥ +${MIN * 100}%: ${n} · σύνολο παγωμένων picks: ${Object.keys(P.p).length}`);
