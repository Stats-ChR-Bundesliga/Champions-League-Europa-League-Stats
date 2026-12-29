// Τραβάει αυτόματα γραμμές (Over/Under) από το Sportmonks odds feed και τις γράφει στο data/lines.json.
// Markets: corners, cards, shots, shots on target, tackles (σύνολο + ανά ομάδα), κυρίως bet365.
// Fouls και offsides ανά ομάδα δεν υπάρχουν στο feed — αυτά συνεχίζουν από τα screenshots.
// Οι γραμμές που περάστηκαν με το χέρι (Stoiximan) ΔΕΝ αντικαθίστανται ποτέ.
// Χρειάζεται SPORTMONKS_TOKEN. Για δοκιμή χωρίς API: MOCK=<αρχείο json με {fixtures:[...], odds:{id:[...]}}>.

import { readFile, writeFile } from 'node:fs/promises';

const ROOT = 'https://api.sportmonks.com/v3/football';
const TOKEN = process.env.SPORTMONKS_TOKEN, MOCK = process.env.MOCK;
const OUT = process.env.OUT || 'data/lines.json';
const DAYS = +(process.env.DAYS || 4);
const ARCH = process.env.ARCH || 'data/lines-archive.json';
const LEAGUES = [8, 564, 384, 82, 325, 2, 5];
const BK_PREF = [2, 20, 35, 16];   // bet365, Pinnacle, 1xbet, Marathonbet (με αυτή τη σειρά)
// market id -> [κλειδί στατιστικού, 'match' | 'team']
const MARKETS = {
  67: ['corners', 'match'], 74: ['corners', 'team'],
  255: ['cards', 'match'], 281: ['cards', 'team'],
  292: ['shots', 'match'], 285: ['shots', 'team'],
  291: ['sot', 'match'], 284: ['sot', 'team'],
  293: ['tackles', 'match'], 330: ['tackles', 'team'],
  80: ['goals', 'match'], 81: ['goals', 'match'], 86: ['goals', 'team'],
};
const M1X2 = 1;   // Fulltime Result
if (!TOKEN && !MOCK) { console.error('Λείπει το SPORTMONKS_TOKEN.'); process.exit(1); }

let calls = 0;
async function api(path, params = {}) {
  const url = new URL(ROOT + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let i = 1; i <= 4; i++) {
    calls++;
    const res = await fetch(url, { headers: { Authorization: TOKEN, Accept: 'application/json' } });
    if (res.status === 429 || res.status >= 500) { await new Promise(r => setTimeout(r, i * 10000)); continue; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${res.status} ${path}: ${body.message || ''}`);
    return body;
  }
  throw new Error('Απέτυχε: ' + path);
}
async function apiAll(path, params = {}, max = 100) {
  const out = [];
  for (let page = 1; page <= max; page++) {
    const b = await api(path, { ...params, per_page: 50, page });
    out.push(...(Array.isArray(b.data) ? b.data : b.data ? [b.data] : []));
    if (!b.pagination?.has_more) break;
  }
  return out;
}

const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const half = x => x != null && Math.abs(x * 2 % 2) === 1;   // μόνο γραμμές .5 (όχι asian / ακέραιες)

// odds ενός αγώνα -> { 'k:sd': {line, over, under, alts, bk} }
export function parse(odds) {
  const G = {};   // 'k:sd' -> bookmaker -> line -> {o,u}
  const X = {};   // 1Χ2: bookmaker -> {h,d,a}
  // παλιές γραμμές: το feed κρατά και γραμμές που η εταιρεία έχει ήδη αλλάξει → κρατάμε μόνο τις ενεργές και τις πιο πρόσφατες
  const upd = o => Date.parse(String(o.latest_bookmaker_update || o.updated_at || '').replace(' ', 'T') + (/[zZ+]/.test(String(o.latest_bookmaker_update || '')) ? '' : 'Z')) || 0;
  const last = {};   // market:bookmaker -> πιο πρόσφατη ενημέρωση
  for (const o of odds) { const k = o.market_id + ':' + o.bookmaker_id; last[k] = Math.max(last[k] || 0, upd(o)); }
  odds = odds.filter(o => !o.stopped && !o.suspended && (!last[o.market_id + ':' + o.bookmaker_id] || upd(o) >= last[o.market_id + ':' + o.bookmaker_id] - 2 * 3600e3));
  for (const o of odds) {
    if (o.market_id === M1X2) {
      const l = String(o.label || o.name || '').toLowerCase(), k = l === '1' || l === 'home' ? 'h' : l === 'x' || l === 'draw' ? 'd' : l === '2' || l === 'away' ? 'a' : null, v = num(o.value);
      if (k && v > 1) (X[o.bookmaker_id] ||= {})[k] = v;
      continue;
    }
    const M = MARKETS[o.market_id]; if (!M) continue;
    const [k, kind] = M; let sd, side, line;
    if (kind === 'match') {
      side = /^over/i.test(o.label) ? 'o' : /^under/i.test(o.label) ? 'u' : null; line = num(o.total ?? o.name); sd = 't';
    } else {
      sd = o.label === '1' || /home/i.test(o.label) ? 'h' : o.label === '2' || /away/i.test(o.label) ? 'a' : null;
      const m = String(o.total ?? o.name ?? '').match(/(over|under)\s*([\d.]+)/i);
      if (m) { side = m[1].toLowerCase()[0]; line = num(m[2]); }
    }
    const v = num(o.value);
    if (!sd || !side || !half(line) || !v || v <= 1) continue;
    const g = ((G[`${k}:${sd}`] ||= {})[o.bookmaker_id] ||= {});
    (g[line] ||= {})[side] = v;
  }
  const out = {};
  const xb = Object.keys(X).map(Number).filter(b => X[b].h && X[b].d && X[b].a).sort((a, b) => (BK_PREF.indexOf(a) + 1 || 99) - (BK_PREF.indexOf(b) + 1 || 99))[0];
  if (xb != null) out['1x2:t'] = { ...X[xb], bk: xb };
  for (const [key, byBk] of Object.entries(G)) {
    const bks = Object.keys(byBk).map(Number).sort((a, b) => (BK_PREF.indexOf(a) + 1 || 99) - (BK_PREF.indexOf(b) + 1 || 99));
    for (const bk of bks) {
      const L = Object.entries(byBk[bk]).map(([l, x]) => [+l, x.o, x.u]).filter(x => x[1] && x[2]).sort((a, b) => a[0] - b[0]);
      if (!L.length) continue;
      // κύρια γραμμή: η πιο «ισορροπημένη» (Over ≈ Under)
      let mi = 0; L.forEach((x, i) => { if (Math.abs(1 / x[1] - 1 / x[2]) < Math.abs(1 / L[mi][1] - 1 / L[mi][2])) mi = i; });
      const alts = L.slice(Math.max(0, mi - 1), mi + 2);
      const [line, over, under] = L[mi];
      out[key] = { line, over, under, ...(alts.length > 1 ? { alts } : {}), bk };
      break;
    }
  }
  return out;
}

async function main() {
  let fixtures, oddsOf;
  if (MOCK) {
    const m = JSON.parse(await readFile(MOCK, 'utf8'));
    fixtures = m.fixtures; oddsOf = async id => m.odds[id] || [];
  } else {
    const f = d => d.toISOString().slice(0, 10), d0 = new Date(), d1 = new Date(Date.now() + DAYS * 864e5);
    fixtures = await apiAll(`/fixtures/between/${f(d0)}/${f(d1)}`, { filters: `fixtureLeagues:${LEAGUES.join(',')}` }, 20);
    oddsOf = id => apiAll(`/odds/pre-match/fixtures/${id}`, { filters: `markets:${[M1X2, ...Object.keys(MARKETS)].join(',')}` });
  }
  const now = Date.now();
  fixtures = fixtures.filter(x => x.starting_at_timestamp * 1000 > now);
  let L = {}; try { L = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  let add = 0, upd = 0, kept = 0, nofx = 0; const dbg = {};
  for (const x of fixtures) {
    let odds; try { odds = await oddsOf(x.id); } catch (e) { console.log('  ✗', x.name, e.message); continue; }
    if (process.env.DEBUG_FX && String(x.id) === process.env.DEBUG_FX) dbg[x.id] = odds.filter(o => [292, 285].includes(o.market_id) && o.bookmaker_id === 2);
    const P = parse(odds);
    if (!Object.keys(P).length) { nofx++; continue; }
    for (const [ks, o] of Object.entries(P)) {
      const key = `${x.id}:${ks}`, old = L[key];
      if (old && !old.src) { kept++; continue; }   // περασμένη με το χέρι: δεν την αγγίζουμε
      if (old) upd++; else add++;
      L[key] = { ...o, t: now, src: 'auto' };
    }
  }
  // αυτόματες γραμμές παλαιότερες από 14 μέρες (αγώνες που έχουν παιχτεί): δεν σβήνονται, πάνε στο αρχείο για το ιστορικό
  let A = {}; try { A = JSON.parse(await readFile(ARCH, 'utf8')); } catch {}
  let moved = 0;
  for (const [k, v] of Object.entries(L)) if (v.src === 'auto' && v.t < now - 14 * 864e5) { A[k] = v; delete L[k]; moved++; }
  if (moved) await writeFile(ARCH, JSON.stringify(A));
  await writeFile(OUT, JSON.stringify(L));
  if (process.env.DEBUG_FX) await writeFile('data/odds-debug.json', JSON.stringify(dbg, null, 1));
  console.log(`Αγώνες: ${fixtures.length} · χωρίς odds: ${nofx} · νέες γραμμές: ${add} · ενημερώσεις: ${upd} · χειροκίνητες που κρατήθηκαν: ${kept} · στο αρχείο: ${moved} · κλήσεις API: ${calls}`);
}
if (import.meta.url === `file://${process.argv[1]}`) await main();
