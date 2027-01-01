// Backtest δεδομένα: χρονολόγιο (trends) για shots, sot, corners, fouls, cards, offsides ανά αγώνα.
import { readFile, writeFile } from 'node:fs/promises';
const TOKEN = process.env.SPORTMONKS_TOKEN, BASE = 'https://api.sportmonks.com/v3/football';
const H = { headers: { Authorization: TOKEN } };
const TY = { 42: 'shots', 86: 'sot', 34: 'corners', 56: 'fouls', 84: 'yellow', 51: 'offsides', 57: 'saves' };
const files = ['epl', 'laliga', 'seriea', 'bundesliga', 'superleague', 'ucl', 'uel'].flatMap(l => [`data/${l}.json`, `data/${l}-2025-2026.json`]);
const ids = [];
for (const f of files) { try { const d = JSON.parse(await readFile(f, 'utf8')); for (const m of d.matches || []) if (m.done) ids.push([m.id, f.replace('data/', '').replace('.json', '')]); } catch {} }
console.log('fixtures', ids.length);
const out = {};
for (let i = 0; i < ids.length; i += 25) {
  const chunk = ids.slice(i, i + 25);
  let b = null, st = 0;
  for (let t = 0; t < 3 && !b; t++) { const r = await fetch(`${BASE}/fixtures/multi/${chunk.map(x => x[0]).join(',')}?include=trends;participants&filters=trendTypes:${Object.keys(TY).join(',')}`, H); st = r.status; if (r.ok) b = await r.json(); else await new Promise(s => setTimeout(s, 3000)); }
  for (const f of b?.data || []) {
    const home = (f.participants || []).find(p => p.meta?.location === 'home')?.id;
    const ev = {};
    for (const e of f.trends || []) { const k = TY[e.type_id]; if (!k) continue; (ev[k] ||= []).push([e.minute, e.participant_id === home ? 0 : 1, e.value]); }
    out[f.id] = { lg: chunk.find(x => x[0] === f.id)?.[1], ev };
  }
  if (i % 250 === 0) console.log(i, st, Object.keys(out).length);
}
await writeFile('data/probe-trends.json', JSON.stringify(out));
console.log('done', Object.keys(out).length);
