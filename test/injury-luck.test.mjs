// Injury luck from Injury History (lib/injuryluck.mjs): parsing its file,
// the table column (season view only), the team page line, the methodology,
// the bundle and the sitemap key. Uses the frozen fixture (test/fixtures/data).
// Run: node test/injury-luck.test.mjs

import { readFile, mkdtemp, cp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { parseInjuryLuck, fmtNet, luckSlug, luckTeamUrl } from '../lib/injuryluck.mjs';
import { buildRows } from '../lib/model.mjs';
import { tableHtml, timeframeParts } from '../lib/render.mjs';
import { injuryLuckHtml } from '../lib/team.mjs';
import { renderAll, bundleLib } from '../scripts/build.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(root, 'test/fixtures/data');
const J = async (p) => JSON.parse(await readFile(p, 'utf8'));
let failed = 0;
const ok = (name, cond, detail) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name);
  if (!cond) { failed++; if (detail !== undefined) console.log('        ' + (typeof detail === 'string' ? detail : JSON.stringify(detail))); }
};

const { teams } = await J(join(FIXTURE, 'teams.json'));
const lines = await J(join(FIXTURE, 'vegas_lines_2026-27.json'));
const standings = await J(join(FIXTURE, 'standings.json'));

// An Injury History file shaped like assets/injury-luck.json: every team, this
// season's regular season and combined rows, last season's too.
function ihFile({ drop = null } = {}) {
  const t = {}, rk = {};
  teams.forEach((x, i) => {
    if (x.abbr === drop) return;
    const row = (k) => ({ opp_sg: 40 + i, opp_out: 10 + (i % 7), opp_any: 12, own_sg: i % 5 ? 20 : 0, own_out: i % 5 ? 3 + (i % 4) : 0, own_any: 4, games: 20, net: null, opp_pct: 0, own_pct: 0, opp_out_by: {}, own_out_by: {}, ...k });
    const r = row({});
    r.net = (r.opp_out - r.own_out) / r.games;
    t[x.abbr + '|2027|regular'] = r;
    t[x.abbr + '|2027|combined'] = { ...r, net: 9 };
    t[x.abbr + '|2026|regular'] = { ...r, net: -9 };
  });
  const order = Object.keys(t).filter((k) => k.endsWith('|2027|regular')).sort((a, b) => t[b].net - t[a].net).map((k) => k.split('|')[0]);
  order.forEach((a, i) => { if (i < 28) rk[a] = i + 1; });
  return { season: 2027, teams: t, ranks: { '2027|regular': rk, '2027|combined': {} }, series: {}, title_runs: {} };
}

// ── parse ──
const L = parseInjuryLuck(ihFile(), teams);
const phi = teams.find((t) => t.abbr === 'PHI');
ok('parse: every team, this season, regular season only (not combined, not last season)',
   Object.keys(L.teams).length === 30 && Object.values(L.teams).every((r) => r.net !== 9 && r.net !== -9) && L.phase === 'regular', L.teams.PHI);
ok('parse: rank copied as Injury History ranks it; unranked teams null',
   Object.values(L.teams).filter((r) => r.rank === null).length === 2 && Object.values(L.teams).filter((r) => r.rank).length === 28);
let err = null;
try { parseInjuryLuck(ihFile({ drop: 'PHI' }), teams); } catch (e) { err = e; }
ok('parse: a file missing a team is rejected (the committed copy is kept)', err && /PHI/.test(err.message), err && err.message);
ok('format: two decimals with sign, minus sign, zero plain', fmtNet(0.25) === '+0.25' && fmtNet(-0.1) === '−0.10' && fmtNet(0.001) === '0.00' && fmtNet(null) === '—');
ok('links: team slug matches Injury History (full name)', luckSlug(phi) === 'philadelphia-76ers' && luckTeamUrl(phi) === 'https://hoopsmatic.com/injury-history/injury-luck/philadelphia-76ers/');

// ── table ──
const rows = buildRows(teams, standings, lines, null, null, null, L);
const east = rows.filter((r) => r.conf === 'East');
const t = tableHtml('East', east);
const heads = [...t.matchAll(/data-k="([^"]+)"/g)].map((m) => m[1]);
ok('table: Injury Luck column right after Luck', heads.indexOf('injuryLuck') === heads.indexOf('luck') + 1 && heads.length === 15, heads);
const phiCell = t.match(/<td data-v="[^"]*" class="[^"]*"><a class="il" href="https:\/\/hoopsmatic\.com\/injury-history\/injury-luck\/philadelphia-76ers\/"[^>]*>([^<]+)<\/a><\/td>/);
ok('table: each number links to the team’s Injury History page and shows the file’s net', phiCell && phiCell[1] === fmtNet(L.teams.PHI.net), phiCell && phiCell[1]);
const plain = tableHtml('East', buildRows(teams, standings, lines, null).filter((r) => r.conf === 'East'));
ok('table: without injury luck (As of / Since) the column is left out, 14 columns as before',
   !plain.includes('injuryLuck') && [...plain.matchAll(/<th /g)].length === 14);
const tf = timeframeParts(teams, standings.teams, lines, null);
ok('timeframe views: no Injury Luck column', !tf.tables.includes('Injury Luck'));

// ── team page line ──
const line = injuryLuckHtml(phi, L.teams.PHI);
ok('team page: net, rank, both counts and the link', line.includes(fmtNet(L.teams.PHI.net) + ' stars a game') && /in the NBA|not ranked yet/.test(line)
   && line.includes(L.teams.PHI.opp_out + ' times in ' + L.teams.PHI.opp_sg) && line.includes('injury-luck/philadelphia-76ers/'), line);
const noStars = Object.entries(L.teams).find(([, r]) => r.own_sg === 0);
ok('team page: a team without stars says so plainly', injuryLuckHtml(teams.find((x) => x.abbr === noStars[0]), noStars[1]).includes('no stars of their own'));
ok('team page: nothing when there is no number', injuryLuckHtml(phi, null) === '' && injuryLuckHtml(phi, { ...L.teams.PHI, net: null }) === '');

// ── whole build with and without the file ──
const d = await mkdtemp(join(tmpdir(), 'il-'));
await cp(FIXTURE, d, { recursive: true });
const before = await renderAll({ dataDir: d, srcRoot: root, today: '2026-11-30' });
await writeFile(join(d, 'injury_luck_2026-27.json'), JSON.stringify(L));
const after = await renderAll({ dataDir: d, srcRoot: root, today: '2026-11-30' });
ok('build: without the file, no column and no team-page line', !before.index.includes('<th scope="col" data-k="injuryLuck"') && !before.teamPages.some((p) => p.html.includes('class="since il-line"')));
ok('build: with the file, the column on /standings and the line on all 30 team pages',
   after.index.includes('data-k="injuryLuck"') && after.teamPages.filter((p) => p.html.includes('class="since il-line"')).length === 30);
ok('build: methodology explains Injury Luck and links Injury History', after.index.includes('<dt>Injury Luck</dt>') && after.index.includes('href="https://hoopsmatic.com/injury-history/injury-luck/"'));
ok('build: a team page’s sitemap key moves with its injury luck', before.teamPages[0].key !== after.teamPages[0].key);
ok('build: no em dash in the new copy', !/—/.test(line) && !after.index.match(/<dt>Injury Luck<\/dt><dd>[^<]*—/));

// ── bundle: the page script still runs, with the new module inside ──
const ctx = { window: {} };
vm.runInNewContext(await bundleLib(root), ctx);
ok('bundle: runs and still exposes timeframeParts', typeof ctx.window.HM.timeframeParts === 'function');

console.log(failed ? '\n' + failed + ' test(s) FAILED' : '\nall tests passed');
process.exit(failed ? 1 : 0);
