// Κατεβάζει αγώνες εγχώριων πρωταθλημάτων από το Sportmonks API v3 για έλεγχο (backtest) των μοντέλων.
// Γράφει data/leagues/<κωδικός>-<σεζόν>.json. Τρέχει από το workflow «Εγχώρια πρωταθλήματα».
// Οι ολοκληρωμένες παλιές σεζόν κατεβαίνουν μία φορά· η τρέχουσα ξανακατεβαίνει σε κάθε εκτέλεση.
// Χρειάζεται το SPORTMONKS_TOKEN (GitHub Secret). Για δοκιμή χωρίς API: MOCK_DIR.

import { writeFile, readFile, mkdir } from 'node:fs/promises';

const BASE = 'https://api.sportmonks.com/v3/football';
const TOKEN = process.env.SPORTMONKS_TOKEN;
const MOCK_DIR = process.env.MOCK_DIR;
const OUT_DIR = process.env.OUT_DIR || 'data/leagues';
const SEASONS = (process.env.SEASONS || '2026/2027,2025/2026,2024/2025').split(',').map(s => s.trim());

// Τα πρωταθλήματα που δίνει το πλάνο σου (Sportmonks league id)
const LEAGUES = [
  { code: 'epl', id: 8, name: 'Premier League' },
  { code: 'laliga', id: 564, name: 'La Liga' },
  { code: 'seriea', id: 384, name: 'Serie A' },
  { code: 'bundesliga', id: 82, name: 'Bundesliga' },
  { code: 'superleague', id: 325, name: 'Super League (Ελλάδα)' },
];
// Στατιστικά αγώνα (Sportmonks type_id -> κλειδί)
const STAT_TYPES = {
  42: 'shots', 86: 'sot', 49: 'shotsIn', 50: 'shotsOut', 44: 'dangerous', 43: 'attacks', 45: 'possession',
  34: 'corners', 56: 'fouls', 84: 'yellow', 83: 'red', 51: 'offsides', 60: 'throwIns', 53: 'goalKicks',
  55: 'freeKicks', 78: 'tackles', 80: 'passes', 81: 'passesOk',
};
const FINISHED = new Set(['FT', 'AET', 'FT_PEN', 'AWARDED']);
const VERSION = 2;   // 2: + εύστοχες πάσες (81) — οι παλιές σεζόν ξανακατεβαίνουν μία φορά

if (!TOKEN && !MOCK_DIR) { console.error('Λείπει το SPORTMONKS_TOKEN.'); process.exit(1); }

let calls = 0;
async function api(path, params = {}) {
  if (MOCK_DIR) {
    const key = (path + '_' + (params.page || 1)).replace(/[^\w]+/g, '_');
    return JSON.parse(await readFile(`${MOCK_DIR}/${key}.json`, 'utf8'));
  }
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 1; attempt <= 4; attempt++) {
    calls++;
    const res = await fetch(url, { headers: { Authorization: TOKEN, Accept: 'application/json' } });
    if (res.status === 429 || res.status >= 500) { await new Promise(r => setTimeout(r, attempt * 15000)); continue; }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${res.status} ${path}: ${body.message || JSON.stringify(body).slice(0, 300)}`);
    return body;
  }
  throw new Error(`Απέτυχε μετά από επαναλήψεις: ${path}`);
}
async function apiAll(path, params = {}) {
  const out = [];
  for (let page = 1; page < 200; page++) {
    const body = await api(path, { ...params, per_page: 50, page });
    const data = body.data || [];
    out.push(...(Array.isArray(data) ? data : [data]));
    if (!body.pagination?.has_more) break;
  }
  return out;
}

async function run(lg, seasonName, current) {
  const file = `${OUT_DIR}/${lg.code}-${seasonName.replace('/', '-')}.json`;
  if (!current) {
    const old = await readFile(file, 'utf8').then(JSON.parse, () => null);
    if (old && (old.v || 0) >= VERSION) { console.log(`${file}: υπάρχει ήδη, παραλείπεται`); return; }
  }
  const { data } = await api(`/leagues/${lg.id}`, { include: 'seasons' });
  const se = (data.seasons || []).find(s => s.name === seasonName);
  if (!se) { console.warn(`${lg.name}: δεν βρέθηκε η σεζόν ${seasonName}`); return; }
  const fixtures = await apiAll('/fixtures', {
    filters: `fixtureSeasons:${se.id};fixtureStatisticTypes:${Object.keys(STAT_TYPES).join(',')}`,
    include: 'participants;scores;state;statistics;round;stage',
  });
  const teams = {}, matches = [];
  for (const fx of fixtures) {
    const home = (fx.participants || []).find(p => p.meta?.location === 'home');
    const away = (fx.participants || []).find(p => p.meta?.location === 'away');
    if (!home || !away) continue;
    for (const p of [home, away]) teams[p.id] = { id: p.id, name: p.name, short: p.short_code || p.name.slice(0, 3).toUpperCase(), logo: p.image_path || '' };
    const state = fx.state?.developer_name || '';
    const g = { home: null, away: null };
    for (const sc of fx.scores || []) if (sc.description === 'CURRENT') g[sc.score?.participant] = sc.score?.goals ?? null;
    const s = {};
    for (const st of fx.statistics || []) {
      const key = STAT_TYPES[st.type_id]; if (!key) continue;
      const side = st.location === 'home' || st.participant_id === home.id ? 0 : 1;
      (s[key] ||= [null, null])[side] = st.data?.value ?? null;
    }
    matches.push({
      id: fx.id, date: fx.starting_at_timestamp ? fx.starting_at_timestamp * 1000 : Date.parse((fx.starting_at || '').replace(' ', 'T') + 'Z'),
      stage: fx.stage?.name || '', round: fx.round?.name || '', done: FINISHED.has(state), h: home.id, a: away.id, hg: g.home, ag: g.away, s,
    });
  }
  matches.sort((x, y) => x.date - y.date);
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(file, JSON.stringify({ v: VERSION, updated: new Date().toISOString(), league: lg.name, leagueId: lg.id, code: lg.code, season: seasonName, teams, matches }));
  const done = matches.filter(m => m.done);
  console.log(`${file} OK: ${done.length} ολοκληρωμένοι αγώνες (${done.filter(m => m.s.shots).length} με σουτ, ${done.filter(m => m.s.possession).length} με κατοχή)`);
}

let failed = 0, tried = 0;
for (const lg of LEAGUES) for (const [i, name] of SEASONS.entries()) {
  tried++;
  try { await run(lg, name, i === 0); } catch (e) { failed++; console.error(`${lg.name} ${name}: ${e.message}`); }
}
console.log(`Τέλος: ${calls} κλήσεις API.`);
if (failed === tried) process.exit(1);
