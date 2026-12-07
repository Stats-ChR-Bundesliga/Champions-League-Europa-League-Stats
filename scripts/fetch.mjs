// Τραβάει δεδομένα Champions League (data/ucl.json) και Europa League (data/uel.json) από το Sportmonks API v3.
// Τρέχει από το GitHub Action. Χρειάζεται το SPORTMONKS_TOKEN (GitHub Secret).
// Προαιρετικά: SEASON_NAME (default 2026/2027).
// Για δοκιμή χωρίς API: MOCK_DIR=φάκελος με αποθηκευμένες απαντήσεις.

import { writeFile, readFile, mkdir } from 'node:fs/promises';

const BASE = 'https://api.sportmonks.com/v3/football';
const TOKEN = process.env.SPORTMONKS_TOKEN;
const COMPS = [
  { code: 'ucl', id: 2, name: 'UEFA Champions League' },
  { code: 'uel', id: 5, name: 'UEFA Europa League' },
];
const SEASON_NAME = process.env.SEASON_NAME || '2026/2027';
const MOCK_DIR = process.env.MOCK_DIR;
const OUT_DIR = process.env.OUT_DIR || 'data';

// Στατιστικά αγώνα που κρατάμε (Sportmonks type_id -> κλειδί)
const STAT_TYPES = {
  42: 'shots', 86: 'sot', 41: 'shotsOff', 58: 'blocked', 34: 'corners', 78: 'tackles',
  53: 'goalKicks', 55: 'freeKicks', 60: 'throwIns', 56: 'fouls', 51: 'offsides',
  80: 'passes', 81: 'passesOk', 45: 'possession', 84: 'yellow', 83: 'red', 85: 'yellowRed',
  47: 'penalties', 79: 'assists', 57: 'saves',
};
const FINISHED = new Set(['FT', 'AET', 'FT_PEN', 'AWARDED']);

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

async function findSeason(LEAGUE_ID) {
  const { data } = await api(`/leagues/${LEAGUE_ID}`, { include: 'seasons' });
  const seasons = data.seasons || [];
  const s = seasons.find(x => x.name === SEASON_NAME) || seasons.find(x => x.is_current);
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
  for (const st of fx.statistics || []) {
    const key = STAT_TYPES[st.type_id];
    if (!key) continue;
    const side = st.location === 'home' || st.participant_id === home.id ? 0 : 1;
    (m.s[key] ||= [null, null])[side] = st.data?.value ?? null;
  }
  return m;
}

async function run(comp) {
  const season = await findSeason(comp.id);
  console.log(`${comp.name} · σεζόν ${season.name} (id ${season.id})`);

  const fixtures = await apiAll('/fixtures', {
    filters: `fixtureSeasons:${season.id};fixtureStatisticTypes:${Object.keys(STAT_TYPES).join(',')}`,
    include: 'participants;scores;state;statistics;referees.referee;referees.type;stage;round',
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
    updated: new Date().toISOString(),
    season: season.name, seasonId: season.id, league: comp.name, code: comp.code,
    teams, standings, players, matches,
  };
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(`${OUT_DIR}/${comp.code}.json`, JSON.stringify(out));
  console.log(`${comp.code} OK: ${matches.filter(m => m.done).length} ολοκληρωμένοι, ${matches.filter(m => !m.done).length} επόμενοι, ${Object.keys(teams).length} ομάδες, ${calls} κλήσεις API.`);
}

// Κάθε διοργάνωση ξεχωριστά: αν αποτύχει η μία, η άλλη ενημερώνεται κανονικά.
let failed = 0;
for (const comp of COMPS) {
  try { await run(comp); } catch (e) { failed++; console.error(`${comp.name}: ${e.message}`); }
}
if (failed === COMPS.length) process.exit(1);
