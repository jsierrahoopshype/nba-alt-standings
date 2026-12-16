// Form data: what the Form table and the "who's driving it" lines read,
// copied from three HoopsMatic sections that already publish it. Nothing
// here calls stats.nba.com or cdn.nba.com: every request goes to the
// sections' own GitHub Pages copies, with hoopsmatic.com as the fallback.
//
//   Rotations  g/<date>-<away>-<home>/  one static page per game, with the
//              game's data inline (<script id="gd">): each player's stints
//              (seconds, possessions, plus-minus), every lineup's
//              possessions and points, and who was out and why.
//   Impact     lb.json                  player ids, names and Impact page
//              slugs (the RAPM in it is season-only, so it is not used as a
//              signal, only for the player links).
//   Shot Charts data/players/<id/100>/<id>.json  each player's career shot
//              file; only this season's regular-season shots are kept, as
//              made/attempted per zone per game date.
//
// Written to data/form/ (only when something changed):
//   games_2026-27.json    one compact entry per logged game (key = the game
//                         log key), from its Rotations page
//   players_2026-27.json  id -> [name, headshot file, Rotations page path,
//                         Impact slug]
//   shots_2026-27.json    id -> { date: [made, att] x 5 zones }, plus the
//                         ETag each file was fetched with
//
// The update run calls updateFormData() every run (game pages, cheap: only
// games not cached yet) and with shots: true on the daily 10:23 UTC run,
// after Shot Charts' own nightly build.
//
// When a source fails (missing, late, non-200, timeout or unreadable JSON),
// nothing here throws and nothing half-written is saved:
//   Rotations page  that game is not cached and is tried again next run; the
//                   build holds the teams in it at their last good numbers
//                   (lib/form.mjs formHolds).
//   Impact lb.json  the slugs already saved are kept; players never looked
//                   up stay null, which the page shows as plain text.
//   Shot file       that player's shot data is dropped (no shooting line for
//                   him) unless most files failed at once, which is Shot
//                   Charts being down: then everything saved is kept.
//   Our own files   an unreadable games or players file is left as it is and
//                   this run changes nothing (the build shows the last saved
//                   table); an unreadable shots file is rebuilt on the daily run.

import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { getCached } from '../lib/http.mjs';
import { validGameEntry } from '../lib/form.mjs';

export const FORM_SEASON = '2026-27';
export const SHOT_SEASON = 2026;           // Shot Charts' season key: the start year
export const ROTATIONS_BASES = ['https://jsierrahoopshype.github.io/nba-rotations/', 'https://hoopsmatic.com/rotations/'];
export const IMPACT_URLS = ['https://jsierrahoopshype.github.io/nba-data-store/lb.json', 'https://hoopsmatic.com/impact/lb.json'];
export const SHOTS_BASES = ['https://jsierrahoopshype.github.io/shot-chart-studio/data/', 'https://hoopsmatic.com/shot-charts/data/'];
// Zones kept, two-pointers first, threes last. Shot Charts' SHOT_ZONE_BASIC
// values; both corners count as one corner-3 zone.
export const SHOT_ZONES = [
  ['rim', ['Restricted Area']],
  ['paint', ['In The Paint (Non-RA)']],
  ['mid', ['Mid-Range']],
  ['c3', ['Left Corner 3', 'Right Corner 3']],
  ['atb3', ['Above the Break 3']],
];
const MAX_GAMES_PER_RUN = 60;
const MIN_IMPACT_PLAYERS = 100;            // fewer in lb.json means a broken file, not a real list
const SHOT_OUTAGE_SHARE = 0.25;            // more shot files failing than this: Shot Charts is down              // a first run backfills over a few runs
const SAFE_ID = /^\d{1,10}$/;
const SAFE_FILE = /^\d{1,10}-[a-z0-9-]{1,80}$/;
const SAFE_PATH = /^p\/\d{1,10}-[a-z0-9-]{1,80}\/$/;
const SAFE_SLUG = /^[a-z0-9-]{1,80}$/;

const stable = (o) => JSON.stringify(o) + '\n';
const readJson = async (p, fb) => { try { return JSON.parse(await readFile(p, 'utf8')); } catch { return fb; } };
const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };

const get = (url, opts) => getCached(url, opts);

// ── Rotations game page -> compact game entry ──
// st rows: [player index, start s, end s, points, garbage-time s, possessions, plus-minus]
// lu rows: [side, 5 player indexes, seconds, possessions, plus-minus, garbage-time poss, pts for, pts against]
// pl rows: [id, name, side, starter, height, salary, status, reason]
export function parseGamePage(html) {
  const m = /<script type="application\/json" id="gd">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('no game data on the page');
  const d = JSON.parse(m[1]);
  if (!Array.isArray(d.pl) || !Array.isArray(d.st) || !Array.isArray(d.lu) || !Array.isArray(d.final)) throw new Error('game data incomplete');
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const sides = [0, 1].map(() => ({ poss: 0, pts: 0, pl: {} }));
  for (let i = 0; i + 11 < d.lu.length; i += 12) {
    const s = d.lu[i] === 1 ? 1 : 0;
    sides[s].poss += num(d.lu[i + 7]);
    sides[s].pts += num(d.lu[i + 10]);
  }
  const players = {};
  d.pl.forEach((p, idx) => {
    if (!Array.isArray(p) || !SAFE_ID.test(String(p[0]))) return;
    const side = p[2] === 1 ? 1 : 0;
    const status = p[6] === 'played' ? 'p' : p[6] === 'dnp' ? 'd' : p[6] === 'out' ? 'o' : null;
    if (!status) return;                   // G League, coach's inactive list: not available, not counted
    const row = { id: Number(p[0]), side, s: status, sec: 0, poss: 0, pm: 0 };
    if (status === 'o' && typeof p[7] === 'string' && p[7].trim()) row.r = p[7].trim().slice(0, 60);
    sides[side].pl[idx] = row;
    const fc = Array.isArray(d.fc) ? d.fc[idx] : null;
    const pp = Array.isArray(d.pp) ? d.pp[idx] : null;
    players[p[0]] = [String(p[1] || '').slice(0, 60), fc && SAFE_FILE.test(fc[1]) ? fc[1] : null, typeof pp === 'string' && SAFE_PATH.test(pp) ? pp : null];
  });
  for (let i = 0; i + 6 < d.st.length; i += 7) {
    const idx = d.st[i];
    const row = sides[0].pl[idx] || sides[1].pl[idx];
    if (!row) continue;
    row.sec += Math.max(0, num(d.st[i + 2]) - num(d.st[i + 1]));
    row.poss += num(d.st[i + 5]);
    row.pm += num(d.st[i + 6]);
  }
  const r1 = (x) => Math.round(x * 10) / 10;
  // [poss, pts, [[id, status, seconds, on-court poss, on-court +/-, reason?] ...]]
  const out = sides.map((s) => [r1(s.poss), Math.round(s.pts), Object.values(s.pl).map((p) => {
    const a = [p.id, p.s, Math.round(p.sec), r1(p.poss), Math.round(p.pm)];
    if (p.r) a.push(p.r);
    return a;
  })]);
  return { away: out[0], home: out[1], final: [num(d.final[0]), num(d.final[1])], players };
}

export const gameSlug = (key) => {
  // "2026-12-14_NOP@LAL" -> "2026-12-14-nop-lal"
  const m = /^(\d{4}-\d{2}-\d{2})_([A-Z]{3})@([A-Z]{3})$/.exec(key);
  return m ? m[1] + '-' + m[2].toLowerCase() + '-' + m[3].toLowerCase() : null;
};

// The Impact file: id -> slug for its player pages.
export function parseImpact(lb, min = MIN_IMPACT_PLAYERS) {
  if (!lb || typeof lb.players !== 'object') throw new Error('Impact: no players');
  const out = {};
  for (const [id, p] of Object.entries(lb.players)) if (SAFE_ID.test(id) && Array.isArray(p) && SAFE_SLUG.test(p[1])) out[id] = p[1];
  if (Object.keys(out).length < min) throw new Error('Impact: only ' + Object.keys(out).length + ' players');
  return out;
}

// One Shot Charts player file -> { date: [rim m, a, paint m, a, mid m, a, c3 m, a, atb3 m, a] }
// for this season's regular season.
export function parseShots(d, season = SHOT_SEASON) {
  const c = d && d.shots;
  if (!c || !Array.isArray(c.dt) || !Array.isArray(c.z) || !Array.isArray(d.zone_codes)) throw new Error('Shot Charts: bad file');
  const zoneIdx = {};
  SHOT_ZONES.forEach(([, names], zi) => names.forEach((n) => { zoneIdx[n] = zi; }));
  const out = {};
  for (let i = 0; i < c.dt.length; i++) {
    if (c.s[i] !== season || (c.po && c.po[i] === 1)) continue;
    const zi = zoneIdx[d.zone_codes[c.z[i]]];
    if (zi === undefined) continue;
    const day = String(c.dt[i]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const row = out[day] || (out[day] = new Array(SHOT_ZONES.length * 2).fill(0));
    row[zi * 2 + 1]++;
    if (c.m[i] === 1) row[zi * 2]++;
  }
  return out;
}

async function firstOk(urls, opts) {
  const errs = [];
  for (const u of urls) {
    try { return await get(u, opts); } catch (e) { errs.push(e.message + ' (' + u + ')'); if (e.status === 404 && urls.length > 1) continue; }
  }
  throw new Error(errs.join('; '));
}

// log: readGameLog() entries. Returns what changed.
export async function updateFormData({ dataDir, log, shots = false, maxGames = MAX_GAMES_PER_RUN, say = console.log }) {
  const dir = join(dataDir, 'form');
  if (!(await exists(dir))) return { skipped: true };      // the section turns this on by having the folder
  const gPath = join(dir, 'games_' + FORM_SEASON + '.json');
  const pPath = join(dir, 'players_' + FORM_SEASON + '.json');
  const sPath = join(dir, 'shots_' + FORM_SEASON + '.json');
  // Our own files: missing is a fresh start, unreadable is left alone.
  const own = async (p, key) => {
    if (!(await exists(p))) return { [key]: {} };
    const d = await readJson(p, null);
    return d && typeof d[key] === 'object' && d[key] && !Array.isArray(d[key]) ? d : null;
  };
  const games = await own(gPath, 'games');
  const players = await own(pPath, 'players');
  if (!games || !players) {
    say('form: ' + (!games ? 'games' : 'players') + ' file unreadable, left as it is; nothing updated this run');
    return { games: 0, players: false, shots: 0, failed: 0, unreadable: true };
  }
  const res = { games: 0, players: false, shots: 0, failed: 0 };

  // Game pages for logged games not cached yet (or cached with a score
  // that no longer matches the log, after a score correction), newest first.
  const want = log.filter((e) => {
    const g = games.games[e.key];
    return gameSlug(e.key) && (!validGameEntry(g) || g.f[0] !== e.away.score || g.f[1] !== e.home.score);
  }).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, maxGames);
  const queue = want.slice();
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      try {
        const { body } = await firstOk(ROTATIONS_BASES.map((b) => b + 'g/' + gameSlug(e.key) + '/'), { json: false });
        const g = parseGamePage(body);
        games.games[e.key] = { a: g.away, h: g.home, f: g.final };
        for (const [id, p] of Object.entries(g.players)) {
          const old = players.players[id];
          const next = [p[0], p[1], p[2], old ? old[3] : null];
          if (!old || JSON.stringify(old) !== JSON.stringify(next)) { players.players[id] = next; res.players = true; }
        }
        res.games++;
      } catch (err) {
        res.failed++;
        if (res.failed <= 3) say('form: ' + e.key + ': ' + err.message.slice(0, 160));
      }
    }
  };
  await Promise.all([1, 2, 3, 4].map(worker));
  if (res.games) {
    games._readme = 'One entry per logged game, from its Rotations page (hoopsmatic.com/rotations/g/<date>-<away>-<home>/): a/h = [possessions, points, [[player id, status p/d/o (played, did not play, out), seconds, on-court possessions, on-court plus-minus, reason when out]]], f = final score. Written by scripts/formdata.mjs.';
    await writeFile(gPath, stable({ _readme: games._readme, games: games.games }));
  }

  // Impact slugs for the player links: on the daily run, or when a player
  // has none looked up yet.
  if (shots || Object.values(players.players).some((p) => p[3] === null)) {
    try {
      const slugs = parseImpact((await firstOk(IMPACT_URLS)).body);
      for (const [id, p] of Object.entries(players.players)) {
        const s = slugs[id] || '';
        if (p[3] !== s) { p[3] = s; res.players = true; }
      }
    } catch (e) { say('form: Impact slugs kept: ' + e.message.slice(0, 160)); }
  }
  if (res.players) {
    await writeFile(pPath, stable({ _readme: 'Player id -> [name, headshot file (nba-headshots face-fill), Rotations page path, Impact player slug ("" when Impact has no page)]. From the Rotations game pages and Impact\'s lb.json. Written by scripts/formdata.mjs.', players: players.players }));
  }

  // Shot files: once a day, for every player who has played this season,
  // skipped when the file has not changed since the last fetch (ETag).
  if (shots) {
    let sh = await readJson(sPath, null);
    if (!sh || typeof sh.players !== 'object' || !sh.players || typeof sh.etag !== 'object' || !sh.etag) {
      if (await exists(sPath)) say('form: shots file unreadable, fetching every shot file again');
      sh = { etag: {}, players: {} };
    }
    const played = new Set();
    for (const g of Object.values(games.games)) for (const s of [g.a, g.h]) for (const p of s[2]) if (p[1] === 'p') played.add(String(p[0]));
    const q = [...played].sort();
    let changed = 0, notModified = 0, same = 0, errors = 0;
    const failedIds = [];
    const w = async () => {
      while (q.length) {
        const id = q.shift();
        const path = 'players/' + Math.floor(Number(id) / 100) + '/' + id + '.json';
        try {
          const r = await firstOk(SHOTS_BASES.map((b) => b + path), { etag: sh.etag[id] || null });
          if (r.notModified) { notModified++; continue; }
          const per = parseShots(r.body);
          if (JSON.stringify(sh.players[id] || {}) !== JSON.stringify(per)) { sh.players[id] = per; changed++; } else same++;
          if (r.etag) sh.etag[id] = r.etag;
        } catch (e) {
          errors++;
          failedIds.push(id);
          if (errors <= 3) say('form: shots ' + id + ': ' + e.message.slice(0, 160));
        }
      }
    };
    await Promise.all([1, 2, 3, 4, 5, 6].map(w));
    // A missing or unreadable file drops that player's shot data, so no
    // shooting line is built from numbers that can no longer be checked.
    let dropped = 0;
    if (failedIds.length && failedIds.length > SHOT_OUTAGE_SHARE * played.size) {
      say('form: ' + failedIds.length + ' of ' + played.size + ' shot files failed, Shot Charts looks down: every saved shot file kept');
    } else {
      for (const id of failedIds) {
        if (sh.players[id]) { delete sh.players[id]; dropped++; }
        delete sh.etag[id];
      }
      if (dropped) say('form: shot data dropped for ' + dropped + ' player(s) whose file failed: ' + failedIds.slice(0, 5).join(', '));
      changed += dropped;
    }
    say('form: shot files ' + changed + ' changed, ' + (notModified + same) + ' unchanged (' + notModified + ' not downloaded), ' + errors + ' failed');
    res.shots = changed;
    // The ETags alone never cause a commit; they are saved with real changes.
    if (changed) await writeFile(sPath, stable({ _readme: 'Player id -> { game date: [made, attempted] for rim (restricted area), paint (non-RA), midrange, corner 3, above-the-break 3 }, this season\'s regular season, from Shot Charts (hoopsmatic.com/shot-charts/). etag: the version of each file last read. Written by scripts/formdata.mjs.', etag: sh.etag, players: sh.players }));
  }
  if (res.games || res.failed) say('form: ' + res.games + ' game page(s) cached' + (res.failed ? ', ' + res.failed + ' not available yet' : ''));
  return res;
}

if (process.argv[1] && process.argv[1].endsWith('formdata.mjs')) {
  const { readGameLog } = await import('./gamelog.mjs');
  const dataDir = join(new URL('..', import.meta.url).pathname, 'data');
  await mkdir(join(dataDir, 'form'), { recursive: true });
  const log = await readGameLog(dataDir);
  const r = await updateFormData({ dataDir, log, shots: process.argv.includes('--shots'), maxGames: Number(process.env.MAX_GAMES || MAX_GAMES_PER_RUN) });
  console.log(JSON.stringify(r));
}
