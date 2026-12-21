// The Form table, its driver lines and the team pages' Form section.
//
//   - the parsers keep only what the Form needs (Rotations game data, Impact
//     slugs, Shot Charts zones), and refuse a page without game data;
//   - on the committed data: all 30 teams; every team whose net rating moved
//     5 points or more has at least one driver line; no sentence structure
//     is used by more than 3 teams on any saved night; no line uses a sample
//     under the minimums in lib/form.mjs; every player name links to a
//     HoopsMatic page; a headshot only where the sentence opens with the
//     player; threes after two-point zones;
//   - the built pages: the Form block on /standings, a Form chart on all 30
//     team pages, the As of history file for every saved night.
//
// Run: node test/form.test.mjs   (after a build, like data-and-page.test.mjs)

import { readFile, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseGamePage, parseImpact, parseShots, gameSlug } from '../scripts/formdata.mjs';
import { unloggedScheduleDates } from '../scripts/gamelog.mjs';
import { currentFormRows } from '../scripts/build.mjs';
import { T, ZONES, fmtReason, TEMPLATES, pickDrivers } from '../lib/form.mjs';
import { formHtml, sortForm, driverHtml } from '../lib/formview.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const J = async (p) => JSON.parse(await readFile(join(root, p), 'utf8'));
let failed = 0;
const ok = (name, cond, detail) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name);
  if (!cond) { failed++; if (detail !== undefined) console.log('        ' + (typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600))); }
};

// ── Parsers ──
const gd = { pl: [[1, 'A One', 0, 1, 78, 1, 'played', ''], [2, 'B Two', 1, 1, 78, 1, 'out', 'Right Ankle Sprain'], [3, 'C Three', 0, 0, 78, 1, 'gl', 'INACTIVE_GLEAGUE_TWOWAY'], [4, 'D Four', 1, 0, 78, 1, 'dnp', '']],
  st: [0, 0, 600, 10, 0, 20, 4, 0, 900, 1200, 2, 0, 7.5, -1],
  lu: [0, 0, 0, 0, 0, 0, 2880, 99.5, 3, 0, 101, 98, 1, 1, 1, 1, 1, 1, 2880, 100, -3, 0, 98, 101],
  final: [101, 98], fc: [['ff', '1-a-one'], null, null, ['ff', '../evil']], pp: ['p/1-a-one/', null, null, 'javascript:x'] };
const page = '<html><script type="application/json" id="gd">' + JSON.stringify(gd) + '</script></html>';
const g = parseGamePage(page);
ok('game page: possessions and points per side', g.away[0] === 99.5 && g.away[1] === 101 && g.home[0] === 100 && g.home[1] === 98);
ok('game page: minutes summed over stints, on-court possessions and +/-', JSON.stringify(g.away[2].find((p) => p[0] === 1)) === JSON.stringify([1, 'p', 900, 27.5, 3]));
ok('game page: out keeps its reason, G League left out, DNP counted', g.home[2].some((p) => p[0] === 2 && p[1] === 'o' && p[5] === 'Right Ankle Sprain') && !g.away[2].some((p) => p[0] === 3) && g.home[2].some((p) => p[0] === 4 && p[1] === 'd'));
ok('game page: unsafe headshot file and path dropped', g.players[4][1] === null && g.players[4][2] === null && g.players[1][1] === '1-a-one');
let threw = false; try { parseGamePage('<html>nothing</html>'); } catch { threw = true; }
ok('game page without data is refused', threw);
ok('slug from a log key', gameSlug('2026-12-14_NOP@LAL') === '2026-12-14-nop-lal');
ok('Impact slugs', JSON.stringify(parseImpact({ players: { 2544: ['LeBron James', 'lebron-james', 1, 'PHI'], x: ['bad', 'b', 0, ''] } }, 1)) === '{"2544":"lebron-james"}');
const sh = parseShots({ zone_codes: ['Restricted Area', 'Left Corner 3', 'Right Corner 3', 'Backcourt'],
  shots: { dt: ['2026-11-01', '2026-11-01', '2026-11-01', '2026-11-01', '2025-11-01'], z: [0, 1, 2, 3, 0], m: [1, 0, 1, 0, 1], s: [2026, 2026, 2026, 2026, 2025], po: [0, 0, 0, 0, 0] } });
ok('shots: this season only, both corners in one zone, backcourt dropped', JSON.stringify(sh) === JSON.stringify({ '2026-11-01': [1, 1, 0, 0, 0, 0, 1, 2, 0, 0] }));
ok('injury reason in lower case, abbreviations kept', fmtReason('Right ACL Repair / Surgery') === 'right ACL repair/surgery' && fmtReason('INACTIVE_GLEAGUE_TWOWAY') === null);

// ── Templates ──
const structures = Object.entries(TEMPLATES).flatMap(([k, list]) => list.map((f, i) => k + ':' + i));
ok('every driver type has at least 6 sentence structures', Object.values(TEMPLATES).every((l) => l.length >= 6));
const allText = Object.values(TEMPLATES).flatMap((l) => l.map((f) => f.toString())).join('\n');
ok('no em dashes, no "not just" constructions in the templates', !/—/.test(allText) && !/not just|it's not|it’s not/i.test(allText));

// With one sentence left for a type, a team gets one line of that type, not
// three (Dec. 19, 2026: 25 absence lines for 24 slots stopped the updates).
{
  const three = [1, 2, 3].map((id) => ({ type: 'ab', pid: String(id), score: 9 - id, v: {} }));
  const picked = (left) => pickDrivers(three, false, 3, (type, taken = 0) => left > taken).length;
  ok('the sentence limit counts lines already picked for the same team', picked(1) === 1 && picked(2) === 2 && picked(3) === 3 && picked(0) === 0);
}

{
  const sched = { games: [['2026-12-01', 'a'], ['2026-12-18', 'b'], ['2026-12-19', 'c'], ['2026-12-20', 'd']].map(([date, key]) => ({ date, key })) };
  ok('nights missed during an outage are found (last 10 days, before yesterday)', unloggedScheduleDates(sched, [{ key: 'b' }], '2026-12-20').join() === '2026-12-19'
    && unloggedScheduleDates(null, [], '2026-12-20').length === 0);
}

// ── The committed data ──
let rows = null;
try { rows = await currentFormRows(join(root, 'data')); } catch (e) { ok('Form data reads', false, e.message); }
if (rows) {
  const { teams } = await J('data/teams.json');
  ok('Form table: all 30 teams', rows.length === 30 && new Set(rows.map((r) => r.abbr)).size === 30);
  const big = rows.filter((r) => r.delta !== null && Math.abs(r.delta) >= 5);
  ok('every team with a change of 5+ net rating points has a driver line', big.every((r) => r.drivers.length >= 1), big.filter((r) => !r.drivers.length).map((r) => r.abbr));
  ok('at most 3 drivers per team, one per player', rows.every((r) => r.drivers.length <= 3 && new Set(r.drivers.map((d) => d.pid)).size === r.drivers.length));

  // Samples: every line meets its type's minimums.
  const bad = [];
  for (const r of rows) for (const d of r.drivers) {
    const v = d.v, t = d.type;
    const pass = t === 'ru' || t === 'rd' ? v.d >= T.rotDelta && v.wa >= T.rotGames && v.ba >= T.rotGames
      : t === 'ab' ? v.k >= T.absMissed && v.m >= T.absMpg && v.ba >= T.absPreGames
      : t === 'rt' ? v.k >= T.retMissed && v.g >= T.retPlayed && v.b >= T.retMpg
      : t === 'ou' || t === 'od' ? v.n >= T.onPoss && v.nb >= T.onPoss && v.s >= T.fallbackOnDelta
      : t === 'su' || t === 'sd' ? (() => { const z = ZONES.find((x) => x.label === v.z); return z && v.a >= z.min && v.ab >= z.min && Math.abs(v.p - v.q) >= T.shotPct - 0.1; })()
      : false;
    if (!pass) bad.push(r.abbr + ' ' + t + ' ' + JSON.stringify(v));
  }
  ok('no driver line uses a sample under the minimum', !bad.length, bad);

  // Links and headshots.
  const parts = rows.flatMap((r) => r.drivers.flatMap((d) => d.parts.filter((p) => typeof p === 'object')));
  ok('every player name links to a HoopsMatic page', parts.length > 0 && parts.every((p) => /^https:\/\/hoopsmatic\.com\/(impact\/player|rotations\/p)\/[a-z0-9-]+\/$/.test(p.href)), parts.filter((p) => !p.href).map((p) => p.p));
  const hsWrong = rows.flatMap((r) => r.drivers).filter((d) => d.hs && typeof d.parts[0] !== 'object');
  ok('a headshot only on a sentence that opens with the player', !hsWrong.length);
  const html = formHtml(rows, teams);
  const lis = [...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  ok('no headshot in the middle of a sentence', lis.every((li) => !/<img/.test(li) || /^<img/.test(li)));
  ok('no picture without a photo (no initials or placeholders)', !/class="fm-hs"[^>]*src="[^"]*(null|undefined)/.test(html));

  // Threes after two-point zones within a team.
  const order = rows.every((r) => {
    const z = r.drivers.filter((d) => d.type === 'su' || d.type === 'sd').map((d) => ZONES.find((x) => x.label === d.v.z).three ? 1 : 0);
    return z.every((x, i) => i === 0 || z[i - 1] <= x);
  });
  ok('3-pointers come after two-point zones in each team\'s lines', order);

  // Sorting.
  const up = sortForm(rows, 'up'), down = sortForm(rows, 'down'), abs = sortForm(rows);
  ok('sorts: climb, drop, biggest change either way', up[0].delta === Math.max(...rows.map((r) => r.delta ?? -99)) && down[0].delta === Math.min(...rows.map((r) => r.delta ?? 99))
    && Math.abs(abs[0].delta) === Math.max(...rows.map((r) => Math.abs(r.delta ?? 0))));

  // Variety on every saved night (and the current one).
  const hist = (await readdir(join(root, 'data/form/history'))).filter((f) => f.endsWith('.json')).sort();
  const nights = [{ date: 'current', rows }];
  for (const f of hist) nights.push(await J('data/form/history/' + f));
  const overused = [];
  for (const n of nights) {
    const c = {};
    for (const r of n.rows) for (const d of r.drivers) c[d.tpl] = (c[d.tpl] || 0) + 1;
    for (const [k, x] of Object.entries(c)) if (x > 3) overused.push(n.date + ' ' + k + ' x' + x);
  }
  ok('no sentence structure used by more than 3 teams on any night (' + nights.length + ' nights)', !overused.length, overused);
  ok('every template id is a real structure', nights.every((n) => n.rows.every((r) => r.drivers.every((d) => structures.includes(d.tpl)))));

  // History: one file per saved night.
  const saved = (await readdir(join(root, 'data/history'))).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  ok('a Form history file for every saved night', saved.every((f) => hist.includes(f)), saved.filter((f) => !hist.includes(f)));

  // Built pages.
  const index = await readFile(join(root, 'index.html'), 'utf8');
  {
    // Order of the page's sections: Form sits right after Payroll vs. win percentage.
    const body = index.slice(0, index.indexOf('<script type="application/json" id="hm-data"'));
    const heads = [...body.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim());
    const pay = heads.indexOf('Payroll vs. win percentage');
    ok('/standings: Form block sits directly after Payroll vs. win percentage', pay >= 0 && /^Form: the last 10 games/.test(heads[pay + 1] || '') && index.indexOf('id="tf-form"') > index.indexOf('id="tf-charts"'));
    ok('/standings: other sections keep their order (movers, tables, Payroll, Form, How it works)', heads.findIndex(h => /^Biggest movers since/.test(h)) < heads.indexOf('Eastern Conference') && heads.indexOf('Eastern Conference') < heads.indexOf('Western Conference') && heads.indexOf('Western Conference') < pay && heads.indexOf('How it works') === pay + 2);
  }
  const block = (/<section class="block fm-block" id="tf-form">([\s\S]*?)<\/section>/.exec(index) || [])[1] || '';
  ok('/standings: 30 teams in the Form table', (block.match(/<tbody class="fm-t"/g) || []).length === 30);
  ok('/standings: 3 sort buttons, 44px targets in CSS', (block.match(/data-fs="/g) || []).length === 3 && /\.fm-sort button\{[^}]*min-height:44px/.test(index));
  const noChart = [];
  for (const t of teams) {
    const p = await readFile(join(root, t.ssf_slug, 'index.html'), 'utf8');
    const sec = (/<section class="block" id="form">([\s\S]*?)<\/section>/.exec(p) || [])[1] || '';
    if (!/<svg[^>]*aria-label="Net rating, rolling last 10 games"/.test(sec) || !/Season: /.test(sec)) noChart.push(t.abbr);
  }
  ok('all 30 team pages show the Form chart with the season line', !noChart.length, noChart);
  ok('driver html escapes text', driverHtml({ parts: [{ p: '<b>', href: 'https://hoopsmatic.com/impact/player/x/' }, ' a<b'], hs: null }).indexOf('<b>') === -1);
}

if (failed) { console.log('\n' + failed + ' test(s) FAILED'); process.exit(1); }
console.log('\nall tests passed');
