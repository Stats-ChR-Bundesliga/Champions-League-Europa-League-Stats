// Τραβάει δεδομένα Champions League (data/ucl.json), Europa League (data/uel.json) και των 5 εγχώριων πρωταθλημάτων από το Sportmonks API v3.
// Τρέχει από το GitHub Action. Χρειάζεται το SPORTMONKS_TOKEN (GitHub Secret).
// Σεζόν: η πρώτη του SEASONS είναι η τρέχουσα και ενημερώνεται κάθε μέρα (data/ucl.json).
// Οι προηγούμενες (data/ucl-2025-2026.json κ.λπ.) κατεβαίνουν μία φορά· με REFRESH_PAST=1 ξανακατεβαίνουν.
// Για δοκιμή χωρίς API: MOCK_DIR=φάκελος με αποθηκευμένες απαντήσεις.

import { writeFile, readFile, mkdir, readdir } from 'node:fs/promises';

const BASE = 'https://api.sportmonks.com/v3/football';
const TOKEN = process.env.SPORTMONKS_TOKEN;
const COMPS = [
  { code: 'ucl', id: 2, name: 'UEFA Champions League' },
  { code: 'uel', id: 5, name: 'UEFA Europa League' },
  // εγχώρια πρωταθλήματα (ίδια μορφή αρχείων: data/epl.json, data/epl-2025-2026.json …)
  { code: 'epl', id: 8, name: 'Premier League' },
  { code: 'laliga', id: 564, name: 'La Liga' },
  { code: 'seriea', id: 384, name: 'Serie A' },
  { code: 'bundesliga', id: 82, name: 'Bundesliga' },
  { code: 'superleague', id: 325, name: 'Super League' },
];
const SEASONS = (process.env.SEASONS || '2026/2027,2025/2026,2024/2025').split(',').map(x => x.trim()).filter(Boolean);
const REFRESH_PAST = process.env.REFRESH_PAST === '1';
const MOCK_DIR = process.env.MOCK_DIR;
const OUT_DIR = process.env.OUT_DIR || 'data';

// Στατιστικά αγώνα που κρατάμε (Sportmonks type_id -> κλειδί)
const STAT_TYPES = {
  42: 'shots', 86: 'sot', 41: 'shotsOff', 58: 'blocked', 34: 'corners', 78: 'tackles',
  53: 'goalKicks', 55: 'freeKicks', 60: 'throwIns', 56: 'fouls', 51: 'offsides',
  80: 'passes', 81: 'passesOk', 45: 'possession', 84: 'yellow', 83: 'red', 85: 'yellowRed',
  47: 'penalties', 79: 'assists', 57: 'saves',
  43: 'attacks', 44: 'dangerous', 49: 'shotsIn', 50: 'shotsOut', // για το «έξυπνο» μοντέλο
};
const FINISHED = new Set(['FT', 'AET', 'FT_PEN', 'AWARDED']);
// Γεγονότα αγώνα που κρατάμε: γκολ, αυτογκόλ, πέναλτι, κόκκινη, 2η κίτρινη
const EVENT_TYPES = { 14: 'g', 15: 'og', 16: 'p', 20: 'r', 21: 'yr' };
const DATA_VERSION = 5; // 5 = διόρθωση: και οι κίτρινες στα events για το fc · 4 = λεπτό πρώτης κάρτας ανά ομάδα (fc) · 2 = γεγονότα, 3 = επιθέσεις / επικίνδυνες επιθέσεις / σουτ εντός-εκτός περιοχής. Παλιά αρχεία με μικρότερη έκδοση ξανακατεβαίνουν.

if (!TOKEN && !MOCK_DIR) {
  console.error('Λείπει το SPORTMONKS_TOKEN. Βάλ\' το στο GitHub: Settings → Secrets and variables → Actions.');
  process.exit(1);
}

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
    if (res.status === 429 || res.status >= 500) {
      const wait = attempt * 15000;
      console.warn(`${res.status} στο ${path}, ξαναδοκιμάζω σε ${wait / 1000}s`);
      await new Promise(r => setTimeout(r, wait));
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${res.status} ${path}: ${body.message || JSON.stringify(body).slice(0, 300)}`);
    return body;
  }
  throw new Error(`Απέτυχε μετά από επαναλήψεις: ${path}`);
}

async function apiAll(path, params = {}) {
  const out = [];
  for (let page = 1; page < 100; page++) {
    const body = await api(path, { ...params, per_page: 50, page });
    const data = body.data || [];
    out.push(...(Array.isArray(data) ? data : [data]));
    if (!body.pagination?.has_more) break;
  }
  return out;
}

const leagueCache = {};
async function findSeason(LEAGUE_ID, SEASON_NAME, current) {
  const { data } = leagueCache[LEAGUE_ID] ||= await api(`/leagues/${LEAGUE_ID}`, { include: 'seasons' });
  const seasons = data.seasons || [];
  const s = seasons.find(x => x.name === SEASON_NAME) || (current ? seasons.find(x => x.is_current) : null);
  if (!s) throw new Error(`Δεν βρέθηκε η σεζόν ${SEASON_NAME} για το league ${LEAGUE_ID}. Έλεγξε ότι το πλάνο σου περιλαμβάνει αυτή τη διοργάνωση.`);
  return { id: s.id, name: s.name, league: data.name, leagueLogo: data.image_path };
}

const teamInfo = p => ({ id: p.id, name: p.name, short: p.short_code || p.name.slice(0, 3).toUpperCase(), logo: p.image_path || '' });

function mainReferee(fx) {
  const refs = fx.referees || [];
  const r = refs.find(x => x.type?.developer_name === 'REFEREE' || x.type?.name === 'Referee') || refs.find(x => x.type_id === 6);
  if (!r) return null;
  const ref = r.referee || {};
  return { id: r.referee_id, name: ref.common_name || ref.display_name || ref.name || `#${r.referee_id}`, img: ref.image_path || '' };
}

function normalizeFixture(fx, teams) {
  const parts = fx.participants || [];
  const home = parts.find(p => p.meta?.location === 'home');
  const away = parts.find(p => p.meta?.location === 'away');
  if (!home || !away) return null;
  for (const p of [home, away]) teams[p.id] = teamInfo(p);
  const state = fx.state?.developer_name || fx.state?.short_name || String(fx.state_id || '');
  const goals = { home: null, away: null };
  for (const sc of fx.scores || []) {
    if (sc.description === 'CURRENT') goals[sc.score?.participant] = sc.score?.goals ?? null;
  }
  const m = {
    id: fx.id,
    date: fx.starting_at_timestamp ? fx.starting_at_timestamp * 1000 : Date.parse((fx.starting_at || '').replace(' ', 'T') + 'Z'),
    stage: fx.stage?.name || '',
    round: fx.round?.name || '',
    state,
    done: FINISHED.has(state),
    h: home.id, a: away.id,
    hg: goals.home, ag: goals.away,
    ref: mainReferee(fx),
    s: {},
  };
  // γεγονότα: [λεπτό, καθυστερήσεις, τύπος, πλευρά (0 γηπ. / 1 φιλ.), παίκτης]
  let prev = [0, 0];
  m.ev = (fx.events || []).filter(e => EVENT_TYPES[e.type_id])
    .sort((x, y) => (x.minute ?? 0) - (y.minute ?? 0) || (x.extra_minute ?? 0) - (y.extra_minute ?? 0) || (x.sort_order ?? 0) - (y.sort_order ?? 0))
    .map(e => {
      const t = EVENT_TYPES[e.type_id];
      let side = e.participant_id === home.id ? 0 : 1;
      const r = /^(\d+)\s*-\s*(\d+)$/.exec(e.result || '');
      if (r && t !== 'r' && t !== 'yr') { const now = [+r[1], +r[2]]; if (now[0] > prev[0]) side = 0; else if (now[1] > prev[1]) side = 1; prev = now; }
      return [e.minute ?? null, e.extra_minute ?? null, t, side, e.player_name || ''];
    });
  // λεπτό πρώτης κάρτας κάθε ομάδας (κίτρινη, κόκκινη ή 2η κίτρινη) · null = καμία κάρτα
  if (FINISHED.has(state)) {
    m.fc = [null, null];
    for (const e of fx.events || []) {
      if (![19, 20, 21].includes(e.type_id) || e.minute == null) continue;
      const sd = e.participant_id === home.id ? 0 : 1;
      if (m.fc[sd] == null || e.minute < m.fc[sd]) m.fc[sd] = e.minute;
    }
  }
  for (const st of fx.statistics || []) {
    const key = STAT_TYPES[st.type_id];
    if (!key) continue;
    const side = st.location === 'home' || st.participant_id === home.id ? 0 : 1;
    (m.s[key] ||= [null, null])[side] = st.data?.value ?? null;
  }
  return m;
}

async function run(comp, seasonName, file, current) {
  const season = await findSeason(comp.id, seasonName, current);
  console.log(`${comp.name} · σεζόν ${season.name} (id ${season.id})`);

  const fixtures = await apiAll('/fixtures', {
    filters: `fixtureSeasons:${season.id};fixtureStatisticTypes:${Object.keys(STAT_TYPES).join(',')};eventTypes:${[...Object.keys(EVENT_TYPES), 19].join(',')}`,
    include: 'participants;scores;state;statistics;events;referees.referee;referees.type;stage;round',
  });
  console.log(`Αγώνες: ${fixtures.length}`);

  const teams = {};
  const matches = fixtures.map(f => normalizeFixture(f, teams)).filter(Boolean).sort((x, y) => x.date - y.date);

  let standings = [];
  try {
    const rows = await apiAll(`/standings/seasons/${season.id}`, { include: 'participant;stage' });
    standings = rows.map(r => {
      if (r.participant) teams[r.participant.id] ||= teamInfo(r.participant);
      return { team: r.participant_id, pos: r.position, pts: r.points, stage: r.stage?.name || '', result: r.result || '' };
    }).sort((a, b) => a.pos - b.pos);
  } catch (e) { console.warn('Βαθμολογία:', e.message); }

  const players = { goals: [], assists: [], yellow: [], red: [] };
  const TS = { 208: 'goals', 209: 'assists', 84: 'yellow', 83: 'red' };
  const TSN = { GOAL_TOPSCORER: 'goals', ASSIST_TOPSCORER: 'assists', YELLOWCARDS: 'yellow', REDCARDS: 'red' };
  try {
    const rows = await apiAll(`/topscorers/seasons/${season.id}`, { include: 'player;participant;type' });
    for (const r of rows) {
      const key = TS[r.type_id] || TSN[r.type?.developer_name];
      if (!key) continue;
      if (r.participant) teams[r.participant.id] ||= teamInfo(r.participant);
      players[key].push({
        id: r.player_id, name: r.player?.display_name || r.player?.common_name || r.player?.name || `#${r.player_id}`,
        img: r.player?.image_path || '', team: r.participant_id, v: r.total,
      });
    }
    for (const k in players) players[k].sort((a, b) => b.v - a.v);
  } catch (e) { console.warn('Σκόρερ:', e.message); }

  const out = {
    updated: new Date().toISOString(), v: DATA_VERSION,
    season: season.name, seasonId: season.id, league: comp.name, code: comp.code,
    teams, standings, players, matches,
  };
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(out));
  console.log(`${file} OK: ${matches.filter(m => m.done).length} ολοκληρωμένοι, ${matches.filter(m => !m.done).length} επόμενοι, ${Object.keys(teams).length} ομάδες, ${calls} κλήσεις API.`);
}

// Κάθε διοργάνωση ξεχωριστά: αν αποτύχει η μία, η άλλη ενημερώνεται κανονικά.
let failed = 0, tried = 0;
for (const comp of COMPS) {
  for (const [i, name] of SEASONS.entries()) {
    const current = i === 0;
    const file = `${OUT_DIR}/${comp.code}${current ? '' : '-' + name.replace('/', '-')}.json`;
    if (!current && !REFRESH_PAST) {
      const old = await readFile(file, 'utf8').then(JSON.parse, () => null);
      if (old && (old.v || 1) >= DATA_VERSION) { console.log(`${file}: υπάρχει ήδη, παραλείπεται`); continue; }
    }
    tried++;
    try { await run(comp, name, file, current); } catch (e) { failed++; console.error(`${comp.name} ${name}: ${e.message}`); }
  }
}
if (tried && failed === tried) process.exit(1);

// ΔΙΑΙΤΗΤΕΣ ΑΝΑ ΔΙΟΡΓΑΝΩΣΗ → data/referees.json
// Για κάθε διαιτητή που έχει σφυρίξει στα αρχεία μας: στατιστικά ανά σεζόν σε όλες τις διοργανώσεις
// (εγχώριο πρωτάθλημα, κύπελλο, Champions / Europa / Conference League κ.λπ.), από το Sportmonks.
const REF_TYPES = { 188: 'matches', 84: 'yellow', 83: 'red', 85: 'yr', 56: 'fouls', 47: 'pens' };
// + μία σεζόν ακόμα μόνο για τα στατιστικά διαιτητών (REF_EXTRA, π.χ. 2023/2024)
const REF_ALL = [...SEASONS, ...(process.env.REF_EXTRA || '2023/2024').split(',').map(x => x.trim()).filter(Boolean)];
const REF_SEASONS = new Set([...REF_ALL, ...REF_ALL.flatMap(n => n.split('/'))]); // 2026/2027 και 2026, 2027 (ημερολογιακές σεζόν)
// Βγάζει έναν αριθμό από τις διάφορες μορφές value του Sportmonks ({total}, {count}, {all:{count}}, αριθμός)
function total(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return isNaN(+v) ? null : +v;
  for (const k of ['total', 'count', 'all', 'value', 'played']) if (k in v) { const r = total(v[k]); if (r != null) return r; }
  return null;
}
async function refereeStats() {
  const ids = new Map();
  for (const f of await readdir(OUT_DIR)) {
    if (!/^(ucl|uel|epl|laliga|seriea|bundesliga|superleague)(-\d{4}-\d{4})?\.json$/.test(f)) continue;
    const d = JSON.parse(await readFile(`${OUT_DIR}/${f}`, 'utf8'));
    for (const m of d.matches || []) if (m.ref) ids.set(m.ref.id, m.ref.name);
  }
  console.log(`Διαιτητές για στατιστικά ανά διοργάνωση: ${ids.size}`);
  const refs = {};
  let shown = false, okN = 0;
  for (const [id, name] of ids) {
    try {
      const { data } = await api(`/referees/${id}`, {
        include: 'country;statistics.details;statistics.season.league',
        filters: `refereeStatisticDetailTypes:${Object.keys(REF_TYPES).join(',')}`,
      });
      const rows = [];
      for (const st of data.statistics || []) {
        const se = st.season, lg = se?.league;
        if (!se || !REF_SEASONS.has(se.name)) continue;
        const r = { lg: lg?.id ?? null, league: lg?.name || `#${st.season_id}`, type: lg?.type || '', sub: lg?.sub_type || '', country: lg?.country_id ?? null, season: se.name };
        for (const det of st.details || []) {
          const key = REF_TYPES[det.type_id];
          if (key) r[key] = total(det.value);
          if (!shown && key) { console.log('Δείγμα τιμής Sportmonks:', key, JSON.stringify(det.value).slice(0, 300)); }
        }
        if (!shown && (st.details || []).length) shown = true;
        if (r.matches) rows.push(r);
      }
      refs[id] = { name: data.common_name || data.display_name || data.name || name, country: data.country?.name || '', countryId: data.country_id ?? null, img: data.image_path || '', rows };
      okN++;
    } catch (e) { console.warn(`Διαιτητής ${id} (${name}): ${e.message}`); }
  }
  await writeFile(`${OUT_DIR}/referees.json`, JSON.stringify({ updated: new Date().toISOString(), seasons: [...REF_SEASONS], refs }));
  console.log(`referees.json OK: ${okN}/${ids.size} διαιτητές, ${Object.values(refs).reduce((a, r) => a + r.rows.length, 0)} γραμμές διοργάνωσης-σεζόν.`);
}
if (!MOCK_DIR || process.env.MOCK_REFS) {
  try { await refereeStats(); } catch (e) { console.error('Στατιστικά διαιτητών:', e.message); }
}
