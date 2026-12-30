// FOOTBALL DROP ODDS: τραβάει ΟΛΕΣ τις αποδόσεις όλων των αγώνων της συνδρομής Sportmonks και κρατά το ιστορικό τους.
// Γράφει στο DIR (κλάδος drops-data, όχι στο main):
//   index.json   αγώνες, ονόματα αγορών/εταιρειών, ώρα ενημέρωσης
//   moves.json   επιλογές που έπεσαν (ανά αγώνα · αγορά · επιλογή, με όλες τις εταιρείες)
//   m/<id>.json  όλες οι αποδόσεις ενός αγώνα με το ιστορικό τους
// Το feed δεν δίνει ιστορικό τιμών, άρα «άνοιγμα» = η πρώτη τιμή που είδαμε εμείς.
// Δοκιμή χωρίς API: MOCK=<json {leagues,fixtures,markets,bookmakers,odds:{id:[...]}}> NOW=<ms>
import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';

const ROOT = 'https://api.sportmonks.com/v3';
const { SPORTMONKS_TOKEN: TOKEN, MOCK } = process.env;
const DIR = process.env.DIR || 'drops-data', DAYS = +(process.env.DAYS || 8);
const NOW = +(process.env.NOW || Date.now()), MIN = Math.round(NOW / 60000);   // χρόνοι σε λεπτά
const KEEP_DAYS = 3, MIN_DROP = 0.04, MAX_GROUPS = 5000;
const WINDOWS = [1440, 360, 60];   // 24 ώρες, 6 ώρες, 1 ώρα

let calls = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function api(path, params = {}) {
  const url = new URL(ROOT + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let err;
  for (let i = 1; i <= 4; i++) {
    calls++;
    let res, body;
    try {
      res = await fetch(url, { headers: { Authorization: TOKEN, Accept: 'application/json' }, signal: AbortSignal.timeout(90000) });
      body = await res.json();
    } catch (e) { err = e; await sleep(i * 4000); continue; }
    if (res.status === 429 || res.status >= 500) { err = new Error('HTTP ' + res.status); await sleep(i * 10000); continue; }
    if (!res.ok) throw new Error(`${res.status} ${path}: ${body.message || ''}`);
    return body;
  }
  throw new Error(`Απέτυχε ${path}: ${err?.message}`);
}
async function apiAll(path, params = {}, max = 120) {
  const out = [];
  for (let page = 1; page <= max; page++) {
    const b = await api(path, { ...params, per_page: 50, page });
    out.push(...(Array.isArray(b.data) ? b.data : b.data ? [b.data] : []));
    if (!b.pagination?.has_more) break;
  }
  return out;
}

const blank = v => v == null || String(v).trim() === '';
const side = s => { const t = String(s ?? '').trim(); return /^(1|home)$/i.test(t) ? 'Home' : /^(2|away)$/i.test(t) ? 'Away' : /^(x|draw|tie)$/i.test(t) ? 'Draw' : /^no goals?$/i.test(t) ? 'No Goal' : t; };
const numeric = s => /^[+-]?\d+(\.\d+)?$/.test(String(s).trim());
const line = (v, signed) => { const t = String(v).trim(); if (!numeric(t)) return t; const n = +t; return (signed && n > 0 ? '+' : '') + n; };
// ίδιο όνομα επιλογής για όλες τις εταιρείες (η bet365 γράφει «1», οι άλλες «Home» κλπ.)
export function selection(o) {
  const lab = side(o.label), nm = blank(o.name) ? '' : side(o.name), p = [lab];
  const extra = nm && nm.toLowerCase() !== lab.toLowerCase() ? nm : '';
  if (!blank(o.total)) { if (extra && !numeric(extra) && extra !== String(o.total)) p.unshift(extra + ' ·'); p.push(line(o.total)); }
  else if (!blank(o.handicap)) { if (extra && !numeric(extra) && extra !== String(o.handicap)) p.push(extra); p.push(line(o.handicap, true)); }
  else if (extra) p.push(line(extra));
  return p.join(' ').trim();
}
const stamp = o => { const s = String(o.latest_bookmaker_update || o.updated_at || '').replace(' ', 'T'); return s ? Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z') || 0 : 0; };

// τρέχουσες τιμές ενός αγώνα: Map 'market|bookmaker|επιλογή' -> τιμή
export function current(odds) {
  const last = {}, pick = new Map();
  for (const o of odds) { const k = o.market_id + ':' + o.bookmaker_id; last[k] = Math.max(last[k] || 0, stamp(o)); }
  for (const o of odds) {
    const v = parseFloat(o.value), t = stamp(o);
    if (o.stopped || o.suspended || !(v > 1)) continue;
    // σε αγορές με γραμμές το feed κρατά και γραμμές που η εταιρεία έχει ήδη αποσύρει
    const lined = !blank(o.total) || !blank(o.handicap) || numeric(o.name ?? '');
    if (lined && t && t < last[o.market_id + ':' + o.bookmaker_id] - 2 * 3600e3) continue;
    const k = `${o.market_id}|${o.bookmaker_id}|${selection(o)}`, p = pick.get(k);
    if (!p || t > p.t) pick.set(k, { v, t });
  }
  return new Map([...pick].map(([k, x]) => [k, x.v]));
}

// σειρά: [ενεργή, t,v, t,v, ...]. Κρατάμε το άνοιγμα, όλες τις αλλαγές 48 ωρών και πιο αραιά τις παλιότερες
export function thin(s) {
  if (s.length < 40) return s;
  const out = [s[0], s[1], s[2]]; let lastT = s[1];
  for (let i = 3; i < s.length; i += 2) if (s[i] > MIN - 2880 || s[i] - lastT >= 360) { out.push(s[i], s[i + 1]); lastT = s[i]; }
  return out;
}
export const at = (s, t) => { let v = s[2]; for (let i = 1; i < s.length && s[i] <= t; i += 2) v = s[i + 1]; return v; };

export function merge(O, cur) {   // O[market][επιλογή][εταιρεία] = σειρά
  for (const m of Object.values(O)) for (const x of Object.values(m)) for (const s of Object.values(x)) s[0] = 0;
  for (const [k, v] of cur) {
    const [mk, bk, ...r] = k.split('|'), sel = r.join('|'), x = ((O[mk] ||= {})[sel] ||= {}), s = x[bk];
    if (!s) x[bk] = [1, MIN, v];
    else { s[0] = 1; if (s[s.length - 1] !== v) s.push(MIN, v); x[bk] = thin(s); }
  }
}

const readJ = async (f, d) => { let t; try { t = await readFile(`${DIR}/${f}`, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return d; throw e; } return JSON.parse(t); };

async function main() {
  if (!TOKEN && !MOCK) throw new Error('Λείπει το SPORTMONKS_TOKEN.');
  await mkdir(`${DIR}/m`, { recursive: true });
  const old = await readJ('index.json', { matches: {}, markets: {}, books: {}, leagues: {}, since: MIN });
  const mock = MOCK && JSON.parse(await readFile(MOCK, 'utf8'));
  const day = ms => new Date(ms).toISOString().slice(0, 10);

  const names = async (path, prev) => {   // τα ονόματα δεν είναι λόγος να χαθεί μια ενημέρωση
    try { return { ...prev, ...Object.fromEntries((await apiAll(path)).map(x => [x.id, x.name])) }; } catch (e) { console.log('  ονόματα:', e.message); return prev; }
  };
  const obj = a => Object.fromEntries(a.map(x => [x.id, x.name]));
  const leagues = mock ? obj(mock.leagues) : await names('/football/leagues', old.leagues);
  const markets = mock ? obj(mock.markets) : await names('/odds/markets', old.markets);
  const books = mock ? obj(mock.bookmakers) : await names('/odds/bookmakers', old.books);
  const all = mock ? mock.fixtures : await apiAll(`/football/fixtures/between/${day(NOW)}/${day(NOW + DAYS * 864e5)}`, { include: 'participants' });
  const fixtures = all.filter(x => x.starting_at_timestamp * 1000 > NOW);

  const oddsOf = async id => {
    if (mock) return mock.odds[id] || [];
    try {   // όλες οι αποδόσεις με μία κλήση
      const b = await api(`/football/fixtures/${id}`, { include: 'odds' });
      if (b.data?.odds?.length) return b.data.odds;
    } catch (e) { console.log('  include=odds:', id, e.message); }
    return apiAll(`/football/odds/pre-match/fixtures/${id}`);
  };

  const matches = {}, used = new Set(), usedBk = new Set(), groups = [];
  for (const [id, m] of Object.entries(old.matches)) if (m.t > MIN - KEEP_DAYS * 1440) matches[id] = m;
  let ok = 0, fail = 0, empty = 0, total = 0;
  const one = async x => {
    let odds; try { odds = await oddsOf(x.id); } catch (e) { fail++; console.log('  ✗', x.name, e.message); return; }
    const P = x.participants || [], tm = l => P.find(p => p.meta?.location === l)?.name;
    const [n1, n2] = String(x.name || '').split(' vs ');
    const info = { t: Math.round(x.starting_at_timestamp / 60), l: x.league_id, h: tm('home') || n1, a: tm('away') || n2 };
    const cur = current(odds);
    if (!cur.size) { empty++; if (matches[x.id]) Object.assign(matches[x.id], info); return; }
    const F = await readJ(`m/${x.id}.json`, { o: {} });
    merge(F.o, cur); F.u = MIN;
    await writeFile(`${DIR}/m/${x.id}.json`, JSON.stringify(F));
    matches[x.id] = { ...info, n: cur.size, u: MIN };
    ok++; total += cur.size;
  };
  const q = [...fixtures];
  await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) await one(q.shift()); }));
  if (fixtures.length && !ok) throw new Error(`Καμία απόδοση σε ${fixtures.length} αγώνες (σφάλματα ${fail}). Κρατάω τα προηγούμενα.`);

  // αγώνες που βγήκαν από το πρόγραμμα (π.χ. αναβολή) δεν μένουν στη λίστα
  const live = new Set(fixtures.map(x => String(x.id)));
  for (const [id, m] of Object.entries(matches)) if (m.t > MIN && !live.has(id)) delete matches[id];

  for (const [id, m] of Object.entries(matches)) {
    const F = await readJ(`m/${id}.json`, null); if (!F) continue;
    for (const [mk, sels] of Object.entries(F.o)) { used.add(mk);
      for (const [sel, bks] of Object.entries(sels)) {
        const b = []; let hit = false, sum = 0;
        for (const [bk, s] of Object.entries(bks)) { usedBk.add(bk);
          if (!s[0] || m.t <= MIN) continue;
          const now = s[s.length - 1], w = [s[2], ...WINDOWS.map(d => at(s, MIN - d))];
          if (w.some(v => 1 - now / v >= MIN_DROP)) hit = true;
          sum += Math.max(...w.map(v => 1 / now - 1 / v));
          b.push([+bk, ...w, now, s[s.length - 2], s[1]]);
        }
        if (hit) groups.push({ r: sum / b.length, g: [+id, +mk, sel, b] });
      } }
  }
  groups.sort((x, y) => y.r - x.r);
  const some = (o, set) => Object.fromEntries(Object.entries(o).filter(([k]) => set.has(k)));
  const lset = new Set(Object.values(matches).map(m => String(m.l)));
  await writeFile(`${DIR}/moves.json`, JSON.stringify(groups.slice(0, MAX_GROUPS).map(x => x.g)));
  await writeFile(`${DIR}/index.json`, JSON.stringify({ u: MIN, since: old.since, total, leagues: some(leagues, lset), allLeagues: leagues, markets: some(markets, used), books: some(books, usedBk), matches }));
  for (const f of await readdir(`${DIR}/m`)) if (!matches[f.replace('.json', '')]) await unlink(`${DIR}/m/${f}`);
  console.log(`Πρωταθλήματα: ${Object.values(leagues).join(', ')}\nΑγώνες: ${fixtures.length} · με αποδόσεις ${ok} · χωρίς ${empty} · σφάλματα ${fail}\nΑποδόσεις: ${total} · επιλογές με πτώση: ${groups.length} · κλήσεις API: ${calls}`);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(e => { console.error(e.message); process.exit(1); });
