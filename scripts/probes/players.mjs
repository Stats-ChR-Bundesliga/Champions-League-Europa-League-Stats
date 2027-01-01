// Στατιστικά παικτών ανά αγώνα (ενδεκάδα/πάγκος, λεπτά, shots, sot, fouls, tackles, offsides, saves, κάρτες, fouls drawn)
import { readFile, writeFile } from 'node:fs/promises';
const TOKEN = process.env.SPORTMONKS_TOKEN, BASE = 'https://api.sportmonks.com/v3/football';
const H = { headers: { Authorization: TOKEN } };
// σειρά στηλών μετά τα [pid, side, start, pos]
const TY = [119, 42, 86, 56, 78, 51, 57, 84, 96, 100, 117, 58];   // minutes, shots, sot, fouls, tackles, offsides, saves, yellow, foulsDrawn, interceptions, keyPasses, blocked
const files = ['epl', 'laliga', 'seriea', 'bundesliga', 'superleague', 'ucl', 'uel'].flatMap(l => [`data/${l}.json`, `data/${l}-2025-2026.json`]);
const ids = [];
for (const f of files) { try { const d = JSON.parse(await readFile(f, 'utf8')); for (const m of d.matches || []) if (m.done) ids.push([m.id, f.replace('data/', '').replace('.json', '')]); } catch {} }
console.log('fixtures', ids.length);
const out = { cols: ['pid', 'side', 'start', 'pos', 'min', 'shots', 'sot', 'fouls', 'tackles', 'offsides', 'saves', 'yellow', 'foulsDrawn', 'interceptions', 'keyPasses', 'blocked'], f: {} };
const seen = {};
for (let i = 0; i < ids.length; i += 25) {
  const chunk = ids.slice(i, i + 25);
  let b = null, st = 0;
  for (let t = 0; t < 3 && !b; t++) { const r = await fetch(`${BASE}/fixtures/multi/${chunk.map(x => x[0]).join(',')}?include=lineups.details;participants`, H); st = r.status; if (r.ok) b = await r.json(); else await new Promise(s => setTimeout(s, 3000)); }
  for (const f of b?.data || []) {
    const home = (f.participants || []).find(p => p.meta?.location === 'home')?.id;
    const p = [];
    for (const l of f.lineups || []) {
      const d = {}; for (const x of l.details || []) { d[x.type_id] = x.data?.value ?? null; seen[x.type_id] = (seen[x.type_id] || 0) + 1; }
      p.push([l.player_id, l.team_id === home ? 0 : 1, l.type_id === 11 ? 1 : 0, l.position_id ?? null, ...TY.map(t => typeof d[t] === 'number' ? d[t] : (t === 119 ? null : 0))]);
    }
    out.f[f.id] = { lg: chunk.find(x => x[0] === f.id)?.[1], p };
  }
  if (i % 250 === 0) console.log(i, st, Object.keys(out.f).length);
}
console.log('types seen', JSON.stringify(seen));
await writeFile('data/probe-players.json', JSON.stringify(out));
console.log('done', Object.keys(out.f).length);
