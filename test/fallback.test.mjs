// What the Form does when an upstream file is missing or unreadable.
//
// Four sources, each missing (404 or no answer) and malformed (200 with bad
// JSON or the wrong shape):
//   1. Rotations game pages   the game is skipped and logged; the teams in it
//                             keep their last good Form numbers.
//   2. Impact lb.json         saved slugs are kept and logged; a player never
//                             looked up shows as plain text, never a link.
//   3. Shot Charts files      only that player's shot data (and so only his
//                             shooting line) is dropped, and it is logged.
//   4. Our own Form files     an unreadable games/players file is left alone
//                             and the page keeps the last saved table; a bad
//                             entry is left out and never reaches the page.
// In every case updateFormData() resolves (never throws), so the workflow
// run cannot fail on it, and the Form table keeps all 30 teams.
//
// Run: node test/fallback.test.mjs   (no network: fetch is replaced here)

import { readFile, writeFile, mkdir, mkdtemp, cp, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { updateFormData, gameSlug } from '../scripts/formdata.mjs';
import { readFormData, currentFormRows, renderPage } from '../scripts/build.mjs';
import { formModel, formHolds, playerRef, HOLD_DAYS } from '../lib/form.mjs';
import { formHtml, driverHtml } from '../lib/formview.mjs';
import { fromLog } from '../lib/games.mjs';
import { readGameLog } from '../scripts/gamelog.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;
const ok = (name, cond, detail) => {
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name);
  if (!cond) { failed++; if (detail !== undefined) console.log('        ' + (typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 600))); }
};
const J = async (p) => JSON.parse(await readFile(p, 'utf8'));

// ── A fake network: url -> response ──
let routes = {};
const hits = [];
globalThis.fetch = async (url) => {
  hits.push(String(url));
  const r = Object.entries(routes).find(([k]) => String(url).includes(k));
  const v = r ? r[1] : { status: 404 };
  if (v.throws) throw new Error('network down');
  const body = v.body === undefined ? '' : v.body;
  return {
    status: v.status || 200, ok: (v.status || 200) < 300,
    headers: { get: (h) => (h.toLowerCase() === 'etag' ? v.etag || null : null) },
    json: async () => JSON.parse(body),
    text: async () => body,
  };
};
const ok200 = (body) => ({ status: 200, body: typeof body === 'string' ? body : JSON.stringify(body) });

// One small game page: player 1 (away) and 2 (home) played.
const gamePage = (pts = [100, 98]) => '<html><script type="application/json" id="gd">' + JSON.stringify({
  pl: [[1, 'A One', 0, 1, 78, 1, 'played', ''], [2, 'B Two', 1, 1, 78, 1, 'played', '']],
  st: [0, 0, 2880, 20, 0, 100, 2, 1, 0, 2880, 20, 0, 100, -2],
  lu: [0, 0, 0, 0, 0, 0, 2880, 100, 2, 0, pts[0], pts[1], 1, 1, 1, 1, 1, 1, 2880, 100, -2, 0, pts[1], pts[0]],
  final: pts, fc: [[0, '1-a-one'], [0, '2-b-two']], pp: ['p/1-a-one/', 'p/2-b-two/'],
}) + '</script></html>';
const shotFile = { zone_codes: ['Restricted Area'], shots: { dt: ['2026-11-01'], z: [0], m: [1], s: [2026], po: [0] } };
const lbFile = (n = 150) => ({ players: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(1000 + i), ['P' + i, 'p-' + i, 0, '']]).concat([['1', ['A One', 'a-one', 0, '']], ['2', ['B Two', 'b-two', 0, '']]])) });

const base = await mkdtemp(join(tmpdir(), 'form-fallback-'));
let n = 0;
async function freshDir({ games = null, players = null, shots = null } = {}) {
  const d = join(base, 'd' + (n++));
  await mkdir(join(d, 'form'), { recursive: true });
  if (games !== null) await writeFile(join(d, 'form', 'games_2026-27.json'), typeof games === 'string' ? games : JSON.stringify(games));
  if (players !== null) await writeFile(join(d, 'form', 'players_2026-27.json'), typeof players === 'string' ? players : JSON.stringify(players));
  if (shots !== null) await writeFile(join(d, 'form', 'shots_2026-27.json'), typeof shots === 'string' ? shots : JSON.stringify(shots));
  return d;
}
const log = [
  { key: '2026-11-01_AAA@BBB', date: '2026-11-01', away: { score: 100 }, home: { score: 98 } },
  { key: '2026-11-02_CCC@DDD', date: '2026-11-02', away: { score: 90 }, home: { score: 95 } },
];
const run = async (opts) => {
  const said = [];
  let res, threw = null;
  try { res = await updateFormData({ log, say: (m) => said.push(m), ...opts }); } catch (e) { threw = e; }
  return { res, threw, said: said.join('\n') };
};
const cached = (pts) => ({ a: [100, pts[0], [[1, 'p', 2880, 100, 2]]], h: [100, pts[1], [[2, 'p', 2880, 100, -2]]], f: pts });

// ════ 1. Rotations game pages ════
{
  // Missing: 404 on both hosts for the second game; the first is fine.
  routes = { 'g/2026-11-01-aaa-bbb/': ok200(gamePage([100, 98])) };
  const dir = await freshDir();
  const r = await run({ dataDir: dir });
  const g = await J(join(dir, 'form', 'games_2026-27.json'));
  ok('Rotations missing: the run does not throw', !r.threw, r.threw && r.threw.message);
  ok('Rotations missing: that game skipped, the other cached', !g.games['2026-11-02_CCC@DDD'] && !!g.games['2026-11-01_AAA@BBB'] && r.res.failed === 1);
  ok('Rotations missing: logged', /2026-11-02_CCC@DDD: HTTP 404/.test(r.said) && /1 not available yet/.test(r.said), r.said);
}
{
  // Malformed: 200 with broken JSON in the game data, and 200 with no data at all.
  for (const [what, body] of [['bad JSON', '<script type="application/json" id="gd">{"pl": [</script>'], ['no game data', '<html>soon</html>'], ['wrong shape', '<script type="application/json" id="gd">{"pl":1}</script>']]) {
    routes = { 'g/2026-11-01-aaa-bbb/': ok200(body), 'g/2026-11-02-ccc-ddd/': ok200(body) };
    const before = JSON.stringify({ games: { '2026-11-01_AAA@BBB': cached([100, 98]) } });
    const dir = await freshDir({ games: before });
    const r = await run({ dataDir: dir });
    const after = await readFile(join(dir, 'form', 'games_2026-27.json'), 'utf8');
    ok('Rotations malformed (' + what + '): no throw, nothing written, logged', !r.threw && after === before && r.res.failed === 1 && /2026-11-02_CCC@DDD/.test(r.said), r.said);
  }
}
{
  // The page: teams in the game without Rotations data keep the numbers
  // they had before it; every other team is computed as usual.
  const { teams } = await J(join(root, 'data', 'teams.json'));
  const fd = await readFormData(join(root, 'data'));
  // Only games whose Rotations page is cached: last night's pages can still
  // be on their way when this runs, and those teams are rightly held too.
  const games = fromLog(await readGameLog(join(root, 'data'))).filter((x) => fd.cache[x.date + '_' + x.away + '@' + x.home]);
  const last = games[games.length - 1];
  const key = last.date + '_' + last.away + '@' + last.home;
  const cache = { ...fd.cache };
  delete cache[key];
  const holds = formHolds(teams, games, cache, null);
  ok('Rotations missing: both teams in the game held, nobody else', Object.keys(holds).sort().join() === [last.away, last.home].sort().join() && holds[last.home].key === key, holds);
  const rows = formModel({ teams, games, ...fd, cache, through: null });
  const want = formModel({ teams, games: games.filter((x) => x !== last && !(x.date >= last.date && [x.home, x.away].some((a) => a === last.home || a === last.away))), ...fd, cache, through: null });
  const pick = (r) => JSON.stringify([r.gp, r.n10, r.w10, r.l10, r.net10, r.netPre, r.delta]);
  const held = [last.away, last.home].map((a) => [rows.find((r) => r.abbr === a), want.find((r) => r.abbr === a)]);
  ok('Rotations missing: held teams show their last good numbers', held.every(([a, b]) => pick(a) === pick(b)), held.map(([a, b]) => [pick(a), pick(b)]));
  ok('Rotations missing: the table still has all 30 teams with numbers', rows.length === 30 && rows.every((r) => r.n10 > 0 && Number.isFinite(r.net10)));
  // An old gap does not hold a team for good.
  const old = games.find((x) => x.home === last.home || x.away === last.home);
  const cache2 = { ...fd.cache };
  delete cache2[old.date + '_' + old.away + '@' + old.home];
  ok('Rotations missing: a gap older than ' + HOLD_DAYS + ' days holds nobody', Object.keys(formHolds(teams, games, cache2, null)).length === 0);
  // A cached entry that fails the check counts as missing.
  const cache3 = { ...fd.cache, [key]: { a: 'x', h: null, f: [1] } };
  const fd3 = await readFormData(await (async () => {
    const d = join(base, 'bad-entry');
    await cp(join(root, 'data', 'form'), join(d, 'form'), { recursive: true });
    await writeFile(join(d, 'form', 'games_2026-27.json'), JSON.stringify({ games: cache3 }));
    return d;
  })());
  ok('Rotations malformed entry in our cache: left out, so the teams are held', !fd3.cache[key] && Object.keys(formHolds(teams, games, fd3.cache, null)).length === 2);
}

// ════ 2. Impact lb.json ════
{
  const players = { players: { 1: ['A One', '1-a-one', 'p/1-a-one/', 'a-one'], 2: ['B Two', '2-b-two', 'p/2-b-two/', null] } };
  for (const [what, route] of [['missing', { status: 404 }], ['no answer', { throws: true }], ['bad JSON', ok200('{"players": {')], ['empty list', ok200({ players: {} })], ['wrong shape', ok200({ players: 'x' })]]) {
    routes = { 'lb.json': route, 'g/2026-11-01-aaa-bbb/': ok200(gamePage([100, 98])), 'g/2026-11-02-ccc-ddd/': ok200(gamePage([90, 95])) };
    const dir = await freshDir({ players });
    const r = await run({ dataDir: dir, shots: false });
    const p = (await J(join(dir, 'form', 'players_2026-27.json'))).players;
    ok('Impact ' + what + ': no throw, saved slug kept, logged', !r.threw && p[1][3] === 'a-one' && p[2][3] === null && /Impact slugs kept/.test(r.said), [r.said, p]);
  }
  // A player Impact was never read for: plain text, no link, no broken URL.
  const ref = playerRef(2, { 2: ['B Two', '2-b-two', 'p/2-b-two/', null] });
  const html = driverHtml({ tpl: '{0} played more.', type: 'ru', hs: ref.hs, parts: [{ p: ref.n, href: ref.href }, ' played more.'], pid: 2, v: {} });
  ok('Impact missing: an unknown player shows as plain text', ref.href === null && !/<a /.test(html) && /B Two/.test(html), html);
  ok('Impact: a player Impact has no page for still links to Rotations', playerRef(3, { 3: ['C', null, 'p/3-c/', ''] }).href === 'https://hoopsmatic.com/rotations/p/3-c/');
  ok('Impact: a known slug links to Impact', playerRef(1, players.players).href === 'https://hoopsmatic.com/impact/player/a-one/');
  // A good file fills the slugs in.
  routes = { 'lb.json': ok200(lbFile()), 'g/2026-11-01-aaa-bbb/': ok200(gamePage([100, 98])), 'g/2026-11-02-ccc-ddd/': ok200(gamePage([90, 95])) };
  const dir = await freshDir({ players });
  await run({ dataDir: dir });
  const p = (await J(join(dir, 'form', 'players_2026-27.json'))).players;
  ok('Impact back: slugs filled in', p[2][3] === 'b-two' && p[1][3] === 'a-one', p);
}

// ════ 3. Shot Charts player files ════
{
  const games = { games: { '2026-11-01_AAA@BBB': cached([100, 98]), '2026-11-02_CCC@DDD': cached([90, 95]) } };
  const oldShots = { etag: { 1: 'e1', 2: 'e2' }, players: { 1: { '2026-10-30': [1, 2, 0, 0, 0, 0, 0, 0, 0, 0] }, 2: { '2026-10-30': [3, 4, 0, 0, 0, 0, 0, 0, 0, 0] } } };
  const lb = ok200(lbFile());
  for (const [what, route] of [['missing', { status: 404 }], ['no answer', { throws: true }], ['bad JSON', ok200('{"shots": [')], ['wrong shape', ok200({ shots: {} })]]) {
    // Ten players played; player 2's file fails, the other nine answer.
    const many = { games: { ...games.games, '2026-11-03_EEE@FFF': { a: [100, 100, [3, 4, 5, 6, 7].map((i) => [i, 'p', 2880, 100, 0])], h: [100, 99, [8, 9, 10].map((i) => [i, 'p', 2880, 100, 0])], f: [100, 99] } } };
    routes = { 'lb.json': lb, 'players/0/2.json': route, 'players/0/': ok200(shotFile) };
    const dir = await freshDir({ games: many, players: { players: {} }, shots: oldShots });
    const r = await run({ dataDir: dir, shots: true, maxGames: 0 });
    const sh = await J(join(dir, 'form', 'shots_2026-27.json'));
    ok('Shot file ' + what + ': no throw, only that player dropped, logged', !r.threw && !sh.players[2] && !sh.etag[2] && !!sh.players[1] && !!sh.players[10] && /shots 2: /.test(r.said) && /dropped for 1 player/.test(r.said), [r.said, Object.keys(sh.players)]);
  }
  // Shot Charts down (every file fails): everything saved is kept.
  routes = { 'lb.json': lb, 'players/0/': { status: 503 } };
  const before = JSON.stringify(oldShots);
  const dir = await freshDir({ games, players: { players: {} }, shots: before });
  const r = await run({ dataDir: dir, shots: true, maxGames: 0 });
  ok('Shot Charts down: no throw, every saved shot file kept, logged', !r.threw && (await readFile(join(dir, 'form', 'shots_2026-27.json'), 'utf8')) === before && /Shot Charts looks down/.test(r.said), r.said);

  // On the page: dropping one player's shots removes only his shooting line.
  const { teams } = await J(join(root, 'data', 'teams.json'));
  const all = fromLog(await readGameLog(join(root, 'data')));
  const fd = await readFormData(join(root, 'data'));
  const rows = formModel({ teams, games: all, ...fd, through: null });
  const shooter = rows.flatMap((r) => r.drivers.filter((d) => d.type === 'su' || d.type === 'sd').map((d) => ({ abbr: r.abbr, pid: d.pid })))[0];
  if (shooter) {
    const shots = { ...fd.shots };
    delete shots[shooter.pid];
    const rows2 = formModel({ teams, games: all, ...fd, shots, through: null });
    const nums = (rs) => JSON.stringify(rs.map((r) => [r.abbr, r.net10, r.netPre, r.delta, r.oRank10, r.dRank10]));
    const t2 = rows2.find((r) => r.abbr === shooter.abbr);
    ok('Shot file missing: that player\'s shooting line gone, table numbers unchanged', nums(rows) === nums(rows2) && !t2.drivers.some((d) => (d.type === 'su' || d.type === 'sd') && d.pid === shooter.pid));
  } else ok('Shot file missing: (no shooting line on the committed data to remove)', true);
}

// ════ 4. Our own Form files (and what reaches the page) ════
{
  // Unreadable games file: updateFormData leaves it alone and changes nothing.
  for (const [what, text] of [['bad JSON', '{"games": {'], ['wrong shape', '{"games": 5}']]) {
    routes = { 'g/': ok200(gamePage()), 'lb.json': ok200(lbFile()) };
    const dir = await freshDir({ games: text, players: { players: {} } });
    const r = await run({ dataDir: dir });
    ok('Games file ' + what + ': no throw, file left as it is, nothing fetched, logged', !r.threw && r.res.unreadable && (await readFile(join(dir, 'form', 'games_2026-27.json'), 'utf8')) === text && /games file unreadable/.test(r.said), r.said);
  }
  {
    routes = { 'g/': ok200(gamePage()) };
    const dir = await freshDir({ players: '{"players": [' });
    const r = await run({ dataDir: dir });
    ok('Players file bad JSON: no throw, nothing written', !r.threw && r.res.unreadable && /players file unreadable/.test(r.said));
  }
  // Missing games file on a fresh start is not an error: it is built.
  {
    routes = { 'g/2026-11-01-aaa-bbb/': ok200(gamePage([100, 98])), 'g/2026-11-02-ccc-ddd/': ok200(gamePage([90, 95])), 'lb.json': ok200(lbFile()) };
    const dir = await freshDir();
    const r = await run({ dataDir: dir });
    ok('Games file missing (fresh start): both games cached', !r.threw && r.res.games === 2);
  }
  // The build: an unreadable games or players file keeps the last saved table.
  const copy = join(base, 'site');
  await cp(join(root, 'data'), join(copy, 'data'), { recursive: true });
  const dataDir = join(copy, 'data');
  const real = await J(join(root, 'data', 'form', 'games_2026-27.json'));
  const histFiles = (await import('node:fs/promises')).readdir;
  const lastSaved = (await histFiles(join(root, 'data', 'form', 'history'))).sort().pop();
  const saved = (await J(join(root, 'data', 'form', 'history', lastSaved))).rows;
  for (const [file, text] of [['games', '{"games": {'], ['players', '{"players": 7}']]) {
    await cp(join(root, 'data', 'form'), join(dataDir, 'form'), { recursive: true });
    await writeFile(join(dataDir, 'form', file + '_2026-27.json'), text);
    const rows = await currentFormRows(dataDir);
    ok(file + ' file unreadable: the last saved Form table is used (30 teams)', Array.isArray(rows) && rows.length === 30 && JSON.stringify(rows) === JSON.stringify(saved));
    const html = await renderPage({ dataDir, today: '2026-12-16' });
    const block = (/<section class="block fm-block" id="tf-form">([\s\S]*?)<\/section>/.exec(html) || [])[1] || '';
    ok(file + ' file unreadable: the page still shows all 30 teams', (block.match(/<tbody class="fm-t"/g) || []).length === 30);
  }
  // Shots file unreadable: the table stays, only shooting lines go.
  await cp(join(root, 'data', 'form'), join(dataDir, 'form'), { recursive: true });
  await writeFile(join(dataDir, 'form', 'shots_2026-27.json'), '{"players": [');
  const noShots = await currentFormRows(dataDir);
  ok('Shots file unreadable: 30 teams, no shooting lines', noShots.length === 30 && !noShots.some((r) => r.drivers.some((d) => d.type === 'su' || d.type === 'sd')));
  // Bad entries never reach the page.
  await cp(join(root, 'data', 'form'), join(dataDir, 'form'), { recursive: true });
  const pl = await J(join(dataDir, 'form', 'players_2026-27.json'));
  const someId = Object.keys(pl.players)[0];
  pl.players[someId] = ['<img src=x onerror=alert(1)>', '../../x', 'javascript:alert(1)', '"><script>'];
  await writeFile(join(dataDir, 'form', 'players_2026-27.json'), JSON.stringify(pl));
  const sh = await J(join(dataDir, 'form', 'shots_2026-27.json'));
  const shotId = Object.keys(sh.players)[0];
  sh.players[shotId] = { '2026-11-01': ['x', 1] };
  await writeFile(join(dataDir, 'form', 'shots_2026-27.json'), JSON.stringify(sh));
  const fd = await readFormData(dataDir);
  ok('Bad player and shot entries left out by the checks', !fd.players[someId] && !fd.shots[shotId] && Object.keys(fd.cache).length === Object.keys(real.games).length);
  const html = await renderPage({ dataDir, today: '2026-12-16' });
  ok('Bad entries never reach the page', !/onerror=alert|javascript:alert|"><script>/.test(html));
}

await rm(base, { recursive: true, force: true });
ok('no request left the machine', hits.every((u) => /^https:\/\/(jsierrahoopshype\.github\.io|hoopsmatic\.com)\//.test(u)));
console.log(failed ? '\n' + failed + ' failed' : '\nall tests passed');
process.exit(failed ? 1 : 0);
