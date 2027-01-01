// Δοκιμή: τι δίνει το Sportmonks ανά λεπτό (events, trends, periods.statistics) για shots, sot κλπ.
import { writeFile } from 'node:fs/promises';
const TOKEN = process.env.SPORTMONKS_TOKEN, BASE = 'https://api.sportmonks.com/v3/football';
const IDS = [19722032, 19722027, 19722033, 19713464, 19713467];
const H = { headers: { Authorization: TOKEN } };
const out = { tries: {} };
const tries = {
  events: 'events.type',
  trends: 'trends.type',
  periods: 'periods.statistics.type',
  timeline: 'timeline.type',
  ballcoordinates: 'ballCoordinates',
  xgfixture: 'xGFixture.type',
};
for (const [k, inc] of Object.entries(tries)) {
  const r = await fetch(`${BASE}/fixtures/multi/${IDS.join(',')}?include=${inc}`, H); let b = null;
  try { b = await r.json(); } catch {}
  const o = out.tries[k] = { status: r.status, msg: b?.message || null, fixtures: {} };
  for (const f of b?.data || []) {
    const rel = f[Object.keys(f).find(x => x.toLowerCase() === inc.split('.')[0].toLowerCase())] || [];
    const arr = Array.isArray(rel) ? rel : [];
    const types = {};
    const walk = (list, pfx = '') => { for (const e of list) { const nm = pfx + (e.type?.name || e.type?.code || e.type_id || '?'); const t = types[nm] ||= { n: 0, withMinute: 0, sample: null }; t.n++; if (e.minute != null) t.withMinute++; t.sample ||= Object.fromEntries(Object.entries(e).filter(([x, v]) => typeof v !== 'object' || v === null).slice(0, 14)); if (Array.isArray(e.statistics)) walk(e.statistics, 'P' + (e.description || e.id) + ':'); } };
    walk(arr);
    o.fixtures[f.id] = { name: f.name, count: arr.length, types };
  }
  console.log(k, r.status, o.msg || '');
}
await writeFile('data/probe-minutes.json', JSON.stringify(out, null, 1));
