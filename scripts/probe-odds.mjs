// ΔΟΚΙΜΑΣΤΙΚΟ: τι αποδόσεις (odds) δίνει το πακέτο Sportmonks.
// Γράφει data/odds-probe.txt (για ανάγνωση) και data/odds-probe.json (πλήρης σύνοψη).
// Δεν αλλάζει τίποτα άλλο στη σελίδα. Τρέχει χειροκίνητα από το workflow «Δοκιμή odds».

import { writeFile } from 'node:fs/promises';

const ROOT = 'https://api.sportmonks.com/v3';
const TOKEN = process.env.SPORTMONKS_TOKEN;
if (!TOKEN) { console.error('Λείπει το SPORTMONKS_TOKEN.'); process.exit(1); }
const LEAGUES = { 8: 'Premier League', 564: 'La Liga', 384: 'Serie A', 82: 'Bundesliga', 325: 'Super League', 2: 'Champions League', 5: 'Europa League' };
const KEYWORDS = /shot|foul|tackl|offside|card|book|corner|throw|goal ?kick|save/i;
const MAX_FIX = +(process.env.MAX_FIX || 8);

async function get(path, params = {}) {
  const url = new URL(ROOT + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let i = 0; i < 3; i++) {
    const res = await fetch(url, { headers: { Authorization: TOKEN, Accept: 'application/json' } });
    if (res.status === 429) { await new Promise(r => setTimeout(r, 5000)); continue; }
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  }
  return { status: 429, body: {} };
}
async function getAll(path, params = {}, maxPages = 40) {
  const out = []; let page = 1, last = null;
  while (page <= maxPages) {
    const r = await get(path, { ...params, page, per_page: 50 }); last = r.status;
    if (r.status !== 200) break;
    out.push(...(r.body.data || []));
    if (!r.body.pagination?.has_more) break;
    page++;
  }
  return { status: last, data: out };
}

const L = []; const log = s => { L.push(s); console.log(s); };
const R = { when: new Date().toISOString() };

// 1. Τι έχει το πακέτο
for (const p of ['/my/enrichments', '/my/resources', '/my/leagues']) {
  const r = await get(p); R[p] = { status: r.status, data: r.body.data };
}
log('=== ΠΑΚΕΤΟ ===');
const en = R['/my/enrichments'].data || [];
log(`Enrichments (${R['/my/enrichments'].status}): ${en.map(e => e.name || e.enrichment || JSON.stringify(e)).join(', ') || '—'}`);
const rs = R['/my/resources'].data || [];
log(`Resources (${R['/my/resources'].status}): ${rs.map(e => e.name || e.resource || JSON.stringify(e)).join(', ') || '—'}`);

// 2. Markets & bookmakers
const mk = await getAll('/odds/markets');
const MK = Object.fromEntries(mk.data.map(m => [m.id, m.name]));
R.markets = mk.data.map(m => ({ id: m.id, name: m.name }));
log(`\n=== MARKETS (${mk.status}) · ${mk.data.length} συνολικά ===`);
const rel = mk.data.filter(m => KEYWORDS.test(m.name || ''));
log(`Σχετικά με shots/fouls/tackles/offsides/cards/corners: ${rel.length}`);
for (const m of rel) log(`  ${m.id}  ${m.name}`);
const bk = await getAll('/odds/bookmakers');
const BK = Object.fromEntries(bk.data.map(b => [b.id, b.name]));
R.bookmakers = bk.data.map(b => ({ id: b.id, name: b.name }));
log(`\n=== BOOKMAKERS (${bk.status}) · ${bk.data.length} ===`);
log(bk.data.map(b => `${b.id} ${b.name}`).join(' · '));

// 3. Επόμενοι αγώνες
const d0 = new Date(), d1 = new Date(Date.now() + 7 * 864e5), f = d => d.toISOString().slice(0, 10);
const fx = await getAll(`/football/fixtures/between/${f(d0)}/${f(d1)}`, { filters: `fixtureLeagues:${Object.keys(LEAGUES).join(',')}` }, 10);
log(`\n=== ΕΠΟΜΕΝΟΙ ΑΓΩΝΕΣ (${fx.status}) · ${fx.data.length} ===`);
// ένας-δύο από κάθε πρωτάθλημα
const pick = [], per = {};
for (const x of fx.data.sort((a, b) => a.starting_at_timestamp - b.starting_at_timestamp)) {
  if ((per[x.league_id] = (per[x.league_id] || 0) + 1) <= 2) pick.push(x);
}
R.fixtures = [];
for (const x of pick.slice(0, MAX_FIX)) {
  log(`\n--- ${LEAGUES[x.league_id] || x.league_id} · ${x.name} · ${x.starting_at} (id ${x.id}) ---`);
  const F = { id: x.id, name: x.name, league: LEAGUES[x.league_id], feeds: {} };
  for (const [feed, path] of [['standard', `/football/odds/pre-match/fixtures/${x.id}`], ['premium', `/football/odds/premium/fixtures/${x.id}`]]) {
    const r = await getAll(path, {}, 60);
    const by = {};
    for (const o of r.data) {
      const k = o.market_id, e = by[k] ||= { market: MK[k] || o.market_description || k, bookmakers: new Set(), lines: new Set(), n: 0, sample: [] };
      e.n++; e.bookmakers.add(BK[o.bookmaker_id] || o.bookmaker_id);
      const ln = o.total ?? o.handicap ?? o.name ?? '';
      e.lines.add(`${o.label || ''} ${ln}`.trim());
      if (e.sample.length < 4) e.sample.push({ label: o.label, name: o.name, total: o.total, handicap: o.handicap, value: o.value, bookmaker: BK[o.bookmaker_id] || o.bookmaker_id, desc: o.market_description });
    }
    const list = Object.entries(by).map(([id, e]) => ({ id: +id, market: e.market, n: e.n, bookmakers: [...e.bookmakers], lines: [...e.lines].slice(0, 30), sample: e.sample }));
    F.feeds[feed] = { status: r.status, odds: r.data.length, markets: list };
    log(`  [${feed}] status ${r.status} · ${r.data.length} αποδόσεις · ${list.length} markets`);
    for (const m of list.filter(m => KEYWORDS.test(String(m.market)))) {
      log(`    ★ ${m.id} ${m.market} · ${m.bookmakers.length} εταιρείες (${m.bookmakers.slice(0, 6).join(', ')}) · γραμμές: ${m.lines.slice(0, 8).join(' | ')}`);
    }
  }
  R.fixtures.push(F);
}

await writeFile('data/odds-probe.json', JSON.stringify(R, null, 1));
await writeFile('data/odds-probe.txt', L.join('\n') + '\n');
console.log('\nΈτοιμο: data/odds-probe.txt');
