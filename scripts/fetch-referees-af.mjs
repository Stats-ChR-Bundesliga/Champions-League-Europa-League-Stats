// Διαιτητές από το API-Football: τα ΕΓΧΩΡΙΑ ματς των διαιτητών (κάρτες, φάουλ, πέναλτι) για 3 σεζόν.
// Τρέχει από το GitHub Action. Χρειάζεται το APIFOOTBALL_KEY (GitHub Secret).
// Κρατάει ανά πρωτάθλημα-σεζόν ένα αρχείο στο data/af/ και κατεβάζει κάθε φορά ΜΟΝΟ τα καινούργια ματς.
// Στο τέλος γράφει το data/referees-af.json: κάθε διαιτητής με τα εγχώρια νούμερά του,
// και ποιος διαιτητής του Sportmonks (data/referees.json) είναι ο ίδιος άνθρωπος.
// Για δοκιμή χωρίς API: MOCK_DIR=φάκελος με αποθηκευμένες απαντήσεις.

import { writeFile, readFile, mkdir } from 'node:fs/promises';

const BASE = 'https://v3.football.api-sports.io';
const KEY = process.env.APIFOOTBALL_KEY;
const MOCK_DIR = process.env.MOCK_DIR;
const OUT_DIR = process.env.OUT_DIR || 'data';
const MAX_CALLS = +(process.env.MAX_CALLS || 6500);   // όριο ασφαλείας ανά εκτέλεση (το πακέτο έχει 7.500 την ημέρα)
const YEARS = (process.env.YEARS || '2026,2025,2024').split(',').map(Number);
const VERSION = 1;

// Χώρες από όπου έρχονται οι διαιτητές της Ευρώπης. Τα 5 πρωταθλήματα που έχουμε από το Sportmonks
// (Αγγλία, Ισπανία, Ιταλία, Γερμανία, Ελλάδα) δεν χρειάζονται.
// id = κωδικός πρωταθλήματος στο API-Football (ελέγχεται ότι ανήκει στη χώρα· αν όχι, ψάχνει μόνο του).
const LEAGUES = [
  ['France', 61], ['Portugal', 94], ['Netherlands', 88], ['Belgium', 144], ['Turkey', 203], ['Scotland', 179],
  ['Austria', 218], ['Switzerland', 207], ['Denmark', 119], ['Norway', 103], ['Sweden', 113], ['Poland', 106],
  ['Czech-Republic', 345], ['Croatia', 210], ['Serbia', 286], ['Ukraine', 333], ['Romania', 283], ['Hungary', 271],
  ['Israel', 383], ['Cyprus', 318], ['Bulgaria', 172], ['Slovakia', 332], ['Slovenia', 373], ['Finland', 244],
  ['Ireland', 357], ['Iceland', 164],
  ['Lithuania', 362], ['Latvia', 365], ['Estonia', 329], ['Belarus', 116], ['Georgia', 327], ['Armenia', 342], ['Azerbaijan', 419],
  ['Kazakhstan', 389], ['Moldova', 394], ['Albania', 310], ['Bosnia', 315], ['Montenegro', 355], ['North-Macedonia', 371],
  ['Kosovo', 664], ['Malta', 393], ['Luxembourg', 261], ['Wales', 110], ['Northern-Ireland', 408], ['Faroe-Islands', 367],
];
const FINISHED = new Set(['FT', 'AET', 'PEN']);

if (!KEY && !MOCK_DIR) {
  console.error('Λείπει το APIFOOTBALL_KEY. Βάλ\' το στο GitHub: Settings → Secrets and variables → Actions.');
  process.exit(1);
}

let calls = 0, remaining = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Budget extends Error {}
async function api(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  if (MOCK_DIR) {
    const f = `${MOCK_DIR}/${(path + '_' + qs).replace(/[^a-z0-9]+/gi, '_')}.json`;
    try { return JSON.parse(await readFile(f, 'utf8')).response || []; } catch { return []; }
  }
  if (calls >= MAX_CALLS) throw new Budget();
  for (let attempt = 1; ; attempt++) {
    calls++;
    await sleep(230);                                   // ≤ ~260 κλήσεις το λεπτό
    let res, body;
    try {
      res = await fetch(`${BASE}${path}?${qs}`, { headers: { 'x-apisports-key': KEY } });
      body = await res.json();
    } catch (e) {
      if (attempt < 4) { await sleep(5000 * attempt); continue; }
      throw e;
    }
    const rem = res.headers.get('x-ratelimit-requests-remaining');
    if (rem != null) remaining = +rem;
    const err = body?.errors && (Array.isArray(body.errors) ? body.errors.length && body.errors : Object.keys(body.errors).length && body.errors);
    if (res.status === 429 || err?.rateLimit) {
      if (attempt < 6) { console.log('  όριο ανά λεπτό, περιμένω 60"'); await sleep(61000); continue; }
    }
    if (err) {
      if (err.requests || err.token || err.access) { console.error('API-Football:', JSON.stringify(err)); throw new Budget(); }
      console.warn('  προειδοποίηση API:', JSON.stringify(err));
    }
    if (remaining === 0) throw new Budget();
    return body?.response || [];
  }
}

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/[əƏ]/g, 'a').replace(/ł/g, 'l').replace(/ø/g, 'o').replace(/đ/g, 'd').replace(/ß/g, 'ss').toLowerCase();
function splitRef(raw) {
  // «Szymon Marciniak, Poland» → {name: 'Szymon Marciniak', country: 'Poland'}
  const [n, c] = String(raw || '').split(',').map(x => x.trim());
  return { name: n || '', country: c || '' };
}
function refKey(name) {
  // αρχικό + επώνυμο: «S. Marciniak» και «Szymon Marciniak» δίνουν το ίδιο κλειδί
  const t = norm(name).replace(/[^a-z\s.-]/g, ' ').split(/[\s.]+/).filter(Boolean);
  if (t.length < 2) return t[0] || '';
  return t[0][0] + '|' + t[t.length - 1];
}

async function resolveLeague([country, id]) {
  if (id) {
    const r = (await api('/leagues', { id }))[0];
    if (r && norm(r.country?.name).replace(/\s/g, '-') === norm(country)) return r;
    console.warn(`  το id ${id} δεν είναι ${country} (${r?.league?.name} / ${r?.country?.name}), ψάχνω`);
  }
  const list = (await api('/leagues', { country, type: 'league' })).filter(x => x.league?.type === 'League');
  if (!list.length) return null;
  // πρώτη κατηγορία: προτιμάμε όσα έχουν στατιστικά αγώνων, μετά το μικρότερο id
  const stat = x => x.seasons?.some(s => YEARS.includes(s.year) && s.coverage?.fixtures?.statistics_fixtures);
  list.sort((a, b) => (stat(b) - stat(a)) || a.league.id - b.league.id);
  return list[0];
}

const fileOf = (id, y) => `${OUT_DIR}/af/${id}-${y}.json`;
async function readJSON(f) { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return null; } }

async function doSeason(L, year) {
  const season = L.seasons?.find(s => s.year === year);
  if (!season) return null;
  const f = fileOf(L.league.id, year);
  const old = await readJSON(f);
  if (old?.v === VERSION && old.complete) return old;
  const cal = season.start?.slice(0, 4) === season.end?.slice(0, 4);
  const cache = old?.v === VERSION ? old : { v: VERSION, id: L.league.id, league: L.league.name, country: L.country?.name, year, season: cal ? String(year) : `${year}/${year + 1}`, matches: {} };
  const list = await api('/fixtures', { league: L.league.id, season: year });
  const done = list.filter(x => FINISHED.has(x.fixture?.status?.short));
  const need = done.filter(x => !cache.matches[x.fixture.id]).map(x => x.fixture.id);
  const meta = Object.fromEntries(done.map(x => [x.fixture.id, x]));
  console.log(`  ${cache.league} ${cache.season}: ${done.length}/${list.length} τελειωμένα, ${need.length} καινούργια`);
  try {
    for (let i = 0; i < need.length; i += 20) {
      const det = await api('/fixtures', { ids: need.slice(i, i + 20).join('-') });
      for (const x of det) {
        const h = x.teams?.home?.id, a = x.teams?.away?.id;
        const st = side => (x.statistics || []).find(s => s.team?.id === side)?.statistics || [];
        const sv = (side, type) => { const v = st(side).find(s => s.type === type)?.value; return v == null ? null : +String(v).replace('%', '') || 0; };
        const ev = x.events || [];
        const cnt = (side, re) => ev.filter(e => e.team?.id === side && e.type === 'Card' && re.test(e.detail || '')).length;
        const hasStats = (x.statistics || []).length > 0;
        const y = [h, a].map(s => hasStats ? (sv(s, 'Yellow Cards') ?? 0) : cnt(s, /yellow/i));
        const r = [h, a].map(s => hasStats ? (sv(s, 'Red Cards') ?? 0) : cnt(s, /red/i));
        const fo = [h, a].map(s => hasStats ? sv(s, 'Fouls') : null);
        const p = ev.filter(e => (e.type === 'Goal' && e.detail === 'Penalty') || /missed penalty/i.test(e.detail || '')).length;
        const ref = x.fixture?.referee || meta[x.fixture?.id]?.fixture?.referee || '';
        cache.matches[x.fixture.id] = { d: (x.fixture?.timestamp || 0) * 1000, ref, h, a, y, r, f: fo, p, st: hasStats ? 1 : 0 };
      }
    }
  } finally {
    // όσο ολοκληρώθηκε σώζεται, ώστε η επόμενη εκτέλεση να συνεχίσει από εκεί
    cache.complete = list.length > 0 && done.length === list.length && Object.keys(cache.matches).length >= done.length;
    cache.updated = new Date().toISOString();
    await writeFile(f, JSON.stringify(cache));
  }
  return cache;
}

async function main() {
  await mkdir(`${OUT_DIR}/af`, { recursive: true });
  const prev = await readJSON(`${OUT_DIR}/af/_leagues.json`);
  const chosen = [], seasons = [];
  let stopped = false;
  try {
    for (const entry of LEAGUES) {
      let L = prev?.leagues?.find(x => x.country === entry[0] && (!entry[1] || x.id === entry[1]))?.raw;
      if (!L) L = await resolveLeague(entry);
      if (!L) { console.warn(`${entry[0]}: δεν βρέθηκε πρωτάθλημα`); continue; }
      chosen.push({ country: entry[0], id: L.league.id, name: L.league.name, raw: { league: L.league, country: L.country, seasons: L.seasons } });
      console.log(`${entry[0]} → ${L.league.name} (${L.league.id})`);
      for (const y of YEARS) { const s = await doSeason(L, y); if (s) seasons.push(s); }
    }
  } catch (e) {
    if (!(e instanceof Budget)) throw e;
    stopped = true;
    console.log(`Σταμάτησα στις ${calls} κλήσεις (όριο). Η επόμενη εκτέλεση συνεχίζει από εκεί που έμεινε.`);
  }
  // κρατάμε και όσα πρωταθλήματα είχαν βρεθεί σε παλιότερη εκτέλεση
  for (const p of prev?.leagues || []) if (!chosen.some(c => c.country === p.country) && !LEAGUES.some(e => e[0] === p.country && e[1] && e[1] !== p.id)) chosen.push(p);
  await writeFile(`${OUT_DIR}/af/_leagues.json`, JSON.stringify({ updated: new Date().toISOString(), leagues: chosen }));
  if (stopped) for (const c of chosen) for (const y of YEARS) { const s = await readJSON(fileOf(c.id, y)); if (s && !seasons.includes(s) && !seasons.some(x => x.id === s.id && x.year === s.year)) seasons.push(s); }

  // --- σύνοψη ανά διαιτητή
  // Το ίδιο πρόσωπο γράφεται «Halil Umut Meler, Türkiye» ή «H. U. Meler, Turkey», και οι ξένοι διαιτητές στην Κύπρο
  // εμφανίζονται χωρίς χώρα. Ενώνουμε με αρχικό + επώνυμο· χωρίζουμε μόνο αν υπάρχουν δύο διαφορετικά ολόκληρα μικρά ονόματα.
  const CN = c => ({ 'turkiye': 'Turkey', 'czechia': 'Czech-Republic' })[norm(c)] || c;
  // ίδιο μικρό όνομα με άλλη γραφή
  const ALIAS = { don: 'donald', mikola: 'mykola', joao: 'joao', jose: 'jose' };
  const first = name => { const t = String(name).trim().split(/\s+/)[0] || ''; if (t.length <= 2 || t.endsWith('.')) return ''; const n = norm(t); return ALIAS[n] || n; };
  // διαιτητές του Sportmonks που δεν φαίνεται από το όνομα ποιος είναι (μικρό όνομα στο API-Football)
  const MANUAL = { 'J. Silva Pinheiro': 'joao', 'I. Kovacs': 'istvan', 'I. Kovács': 'istvan' };
  const ms = [];
  for (const s of seasons) for (const m of Object.values(s.matches)) {
    const { name, country } = splitRef(m.ref);
    if (name && refKey(name)) ms.push({ s, m, name, country: CN(country), k: refKey(name), fn: first(name) });
  }
  const fnSets = {};
  for (const x of ms) if (x.fn) (fnSets[x.k] ||= {})[x.fn] = (fnSets[x.k][x.fn] || 0) + 1;
  const keyOf = x => {
    const f = fnSets[x.k]; if (!f || Object.keys(f).length < 2) return x.k;
    if (x.fn) return x.k + '|' + x.fn;
    return x.k + '|' + Object.entries(f).sort((a, b) => b[1] - a[1])[0][0];   // συντομογραφία → στο πιο συχνό
  };
  const refs = {};
  for (const x of ms) {
    const R = refs[keyOf(x)] ||= { name: x.name, countries: {}, rows: {} };
    if (x.name.length > R.name.length) R.name = x.name;
    if (x.country) R.countries[x.country] = (R.countries[x.country] || 0) + 1;
    const row = R.rows[x.s.id + '|' + x.s.season] ||= { league: x.s.league, country: x.s.country, season: x.s.season, matches: 0, yellow: 0, red: 0, fouls: 0, foulsN: 0, pens: 0 };
    const m = x.m;
    row.matches++; row.yellow += m.y[0] + m.y[1]; row.red += m.r[0] + m.r[1]; row.pens += m.p;
    if (m.f[0] != null && m.f[1] != null) { row.fouls += m.f[0] + m.f[1]; row.foulsN++; }
  }
  for (const R of Object.values(refs)) {
    R.rows = Object.values(R.rows);
    // χώρα του διαιτητή: όπου τη γράφει το API, αλλιώς το πρωτάθλημα με τα περισσότερα ματς
    const c = Object.entries(R.countries).sort((a, b) => b[1] - a[1])[0]?.[0];
    R.country = c || R.rows.slice().sort((a, b) => b.matches - a.matches)[0]?.country || '';
    delete R.countries;
  }

  // --- ποιος είναι ποιος: σύνδεση με τους διαιτητές του Sportmonks
  const sm = (await readJSON(`${OUT_DIR}/referees.json`))?.refs || {};
  const byKey = {}, bySur = {};
  for (const k of Object.keys(refs)) { const b = k.split('|').slice(0, 2).join('|'); (byKey[b] ||= []).push(k); (bySur[b.split('|')[1]] ||= []).push(k); }
  const link = {}, ambiguous = [];
  for (const [id, r] of Object.entries(sm)) {
    const k = refKey(r.name), sur = k.split('|')[1];
    // «?. Ağayev»: χωρίς αρχικό ψάχνουμε μόνο με το επώνυμο
    let c = k.startsWith('?') || !/^[a-z]/.test(k) ? bySur[sur] || [] : byKey[k] || [];
    if (c.length > 1) { const f = MANUAL[r.name] || first(r.name); if (f) c = c.filter(x => x.endsWith('|' + f)); }
    if (c.length === 1) link[id] = c[0];
    else if (c.length > 1) ambiguous.push({ sportmonks: r.name, apifootball: c.map(x => refs[x].name + ', ' + refs[x].country) });
  }
  const out = { updated: new Date().toISOString(), complete: !stopped, calls, leagues: chosen.map(({ country, id, name }) => ({ country, id, name })), link, ambiguous, refs };
  await writeFile(`${OUT_DIR}/referees-af.json`, JSON.stringify(out));
  console.log(`\nΚλήσεις: ${calls}${remaining != null ? ` · απομένουν σήμερα ${remaining}` : ''}`);
  console.log(`Διαιτητές: ${Object.keys(refs).length} · συνδέθηκαν με Sportmonks: ${Object.keys(link).length} από ${Object.keys(sm).length} · αμφίβολοι: ${ambiguous.length}`);
}
main().catch(e => { console.error(e); process.exit(1); });
