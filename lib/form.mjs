// Form: how each team has played over its last 10 games against the rest of
// its season, and which players are behind the change. Build time only
// (scripts/build.mjs); what the page script needs to draw a saved night is
// the finished model, written to data/form/history/<date>.json and drawn by
// lib/formview.mjs.
//
// Inputs (all committed in data/):
//   games    lib/games.mjs fromLog(): every logged game, scores from the log
//   cache    data/form/games_2026-27.json: per game, each side's possessions
//            and each player's status, seconds, on-court possessions and
//            plus-minus (from the Rotations game pages)
//   players  data/form/players_2026-27.json: id -> [name, headshot, Rotations
//            path, Impact slug]
//   shots    data/form/shots_2026-27.json: id -> { date: zone made/att }
//
// Net rating = points scored minus points allowed per 100 possessions, each
// side's own possessions. A game whose Rotations page is not published yet
// (or came back unreadable) holds that team's row: the team keeps the
// numbers it had before that game (HOLD_DAYS), then the game counts with the
// team's average possessions until the page arrives.

import { round } from './metrics.mjs';

export const WINDOW = 10;           // the last-10 window
export const MIN_PRE_GAMES = 5;     // games needed before the window for a change
// Driver thresholds. A line never uses a sample under these.
export const T = {
  rotGames: 5,          // available games in each window for a minutes change
  rotDelta: 6,          // minutes per game
  absMpg: 20,           // minutes per game before the window to count as a key player
  absPreGames: 5,
  absMissed: 3,         // games out in the window
  retMissed: 3,         // games out before the window
  retPlayed: 5,         // games played in the window
  retMpg: 18,
  shotPct: 10,          // percentage points
  onPoss: 200,          // on-court possessions in each window
  onDelta: 10,          // per 100 possessions
  fallbackOnDelta: 4,
};
// Zones in stat order: two-pointers first, threes last. Minimum attempts in
// each window (the window and the games before it).
export const ZONES = [
  { k: 'rim', label: 'shots at the rim', min: 25 },
  { k: 'paint', label: 'paint shots outside the restricted area', min: 20 },
  { k: 'mid', label: 'midrange jumpers', min: 20 },
  { k: 'c3', label: 'corner 3s', min: 15, three: true },
  { k: 'atb3', label: 'above-the-break 3s', min: 30, three: true },
];

export const HEADSHOT_BASE = 'https://jsierrahoopshype.github.io/nba-headshots/players/headshots/face-fill/';
export const IMPACT_PLAYER = 'https://hoopsmatic.com/impact/player/';
export const ROTATIONS_BASE = 'https://hoopsmatic.com/rotations/';

const r1 = (x) => round(x, 1);
const MINUS = '−';
const sgn = (x) => (r1(x) > 0 ? '+' : r1(x) < 0 ? MINUS : '') + Math.abs(r1(x)).toFixed(1);
const f1 = (x) => r1(x).toFixed(1);

export const nickname = (t) => (/Trail Blazers$/.test(t.name) ? 'Trail Blazers' : t.name.split(' ').pop());

// The player's own HoopsMatic page: Impact when it has one, Rotations when
// Impact said it has none (""), and plain text (no link) while Impact has not
// been read for this player yet (null: lb.json missing or unreadable).
export function playerRef(id, players) {
  const p = players[id];
  if (!p) return null;
  const href = p[3] ? IMPACT_PLAYER + p[3] + '/' : p[3] === '' && p[2] ? ROTATIONS_BASE + p[2] : null;
  return { id: Number(id), n: p[0], href, hs: p[1] || null };
}

// "Right ACL Repair / Surgery" -> "right ACL repair/surgery"
export function fmtReason(r) {
  if (!r || /inactive|g league/i.test(r)) return null;
  // Abbreviations (ACL, MCL) keep their capitals; every other word is lower case.
  return r.replace(/\s*\/\s*/g, '/').split(/\s+/).map((w) => w.split('/').map((x) => (/^[A-Z]{2,4}$/.test(x) ? x : x.toLowerCase())).join('/')).join(' ').trim();
}

// ── Team windows ──

// This team's games through `through` (inclusive), oldest first, each with
// both sides' points and possessions (null when not cached).
// ── Checks on the cached data: anything that fails one is treated as
// missing and never reaches the page. ──
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const SAFE_FILE = /^\d{1,10}-[a-z0-9-]{1,80}$/;
const SAFE_PATH = /^p\/\d{1,10}-[a-z0-9-]{1,80}\/$/;
const SAFE_SLUG = /^[a-z0-9-]{1,80}$/;
export function validGameEntry(g) {
  if (!g || typeof g !== 'object' || !Array.isArray(g.f) || g.f.length !== 2 || !g.f.every(fin)) return false;
  return [g.a, g.h].every((s) => Array.isArray(s) && fin(s[0]) && fin(s[1]) && Array.isArray(s[2])
    && s[2].every((p) => Array.isArray(p) && Number.isInteger(p[0]) && ['p', 'd', 'o'].includes(p[1]) && fin(p[2]) && fin(p[3]) && fin(p[4]) && (p[5] === undefined || typeof p[5] === 'string')));
}
export function validPlayerEntry(p) {
  return Array.isArray(p) && typeof p[0] === 'string' && p[0].length > 0
    && (p[1] === null || (typeof p[1] === 'string' && SAFE_FILE.test(p[1])))
    && (p[2] === null || (typeof p[2] === 'string' && SAFE_PATH.test(p[2])))
    && (p[3] === null || p[3] === '' || (typeof p[3] === 'string' && SAFE_SLUG.test(p[3])));
}
export function validShotEntry(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return false;
  return Object.entries(d).every(([day, row]) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Array.isArray(row) && row.length === ZONES.length * 2 && row.every((x) => fin(x) && x >= 0));
}

// Teams held back by a game whose Rotations page is missing: abbr ->
// { from: that game's date, key }. Only games in the last HOLD_DAYS days
// (before `through`, or the latest logged game) hold a team; an older gap
// counts with average possessions, so one page that never arrives cannot
// freeze a team for good.
export const HOLD_DAYS = 3;
const dayNum = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;
export function formHolds(teams, games, cache, through) {
  const ref = through || games.reduce((m, g) => (g.date > m ? g.date : m), '');
  const out = {};
  if (!ref) return out;
  for (const t of teams) {
    const miss = teamGameRows(t.abbr, games, cache, through).find((r) => r.side === null && dayNum(ref) - dayNum(r.date) < HOLD_DAYS);
    if (miss) out[t.abbr] = { from: miss.date, key: miss.key };
  }
  return out;
}

export function teamGameRows(abbr, games, cache, through) {
  const out = [];
  for (const g of games) {
    if (through && g.date > through) continue;
    if (g.home !== abbr && g.away !== abbr) continue;
    const home = g.home === abbr;
    const c = cache[g.date + '_' + g.away + '@' + g.home] || null;
    const us = c ? (home ? c.h : c.a) : null, them = c ? (home ? c.a : c.h) : null;
    out.push({ date: g.date, key: g.date + '_' + g.away + '@' + g.home, home, opp: home ? g.away : g.home,
      pts: home ? g.hs : g.as, opts: home ? g.as : g.hs, poss: us && us[0] > 0 ? us[0] : null, oposs: them && them[0] > 0 ? them[0] : null,
      side: us ? us[2] : null });
  }
  return out;
}

function ratings(rows, fill) {
  if (!rows.length) return null;
  let pts = 0, opts = 0, poss = 0, oposs = 0;
  for (const r of rows) {
    pts += r.pts; opts += r.opts;
    poss += r.poss ?? fill; oposs += r.oposs ?? fill;
  }
  const o = (100 * pts) / poss, d = (100 * opts) / oposs;
  return { o, d, net: o - d, n: rows.length, w: rows.filter((r) => r.pts > r.opts).length, l: rows.filter((r) => r.pts < r.opts).length };
}

// Rolling last-10 net rating after each game from the 10th on, and the
// season's net rating, for the team page chart.
export function rollingNet(rows) {
  const known = rows.flatMap((r) => [r.poss, r.oposs]).filter((x) => x);
  const fill = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 100;
  const series = rows.map((r, i) => (i + 1 >= WINDOW ? ratings(rows.slice(i + 1 - WINDOW, i + 1), fill).net : null));
  const season = ratings(rows, fill);
  return { dates: rows.map((r) => r.date), values: series, season: season ? season.net : null };
}

// ── Players ──

function playerWindow(rows, abbrOfSide) {
  // id -> { avail, played, out, sec, poss, pm, reasons: [] , dates: [] }
  const out = {};
  for (const r of rows) {
    if (!r.side) continue;
    for (const p of r.side) {
      const id = String(p[0]);
      const w = out[id] || (out[id] = { avail: 0, played: 0, out: 0, sec: 0, poss: 0, pm: 0, reason: null, dates: [] });
      if (p[1] === 'o') { w.out++; if (p[5]) w.reason = p[5]; continue; }
      w.avail++;
      if (p[1] === 'p') { w.played++; w.sec += p[2]; w.poss += p[3]; w.pm += p[4]; w.dates.push(r.date); }
    }
  }
  return out;
}

function shotWindow(dates, perDate) {
  const z = ZONES.map(() => [0, 0]);
  if (!perDate) return z;
  for (const d of dates) {
    const row = perDate[d];
    if (!row) continue;
    ZONES.forEach((_, i) => { z[i][0] += row[i * 2] || 0; z[i][1] += row[i * 2 + 1] || 0; });
  }
  return z;
}

// Every driver candidate for one team, each { type, pid, score, v: {...} }.
// dir: +1 the team is up, -1 down, 0 no change worth naming.
export function driverCandidates(recent, before, shots, dir) {
  const W = playerWindow(recent), B = playerWindow(before);
  const ids = new Set([...Object.keys(W), ...Object.keys(B)]);
  const cands = [];
  const aligned = (d) => (dir === 0 ? 1 : d === dir ? 1.5 : 0.6);
  for (const id of ids) {
    const w = W[id], b = B[id];
    // Absence: a key player before the window, out for games in it.
    if (w && b && b.avail >= T.absPreGames && w.out >= T.absMissed) {
      const mpg = b.sec / 60 / b.avail;
      if (mpg >= T.absMpg) {
        const n = recent.filter((r) => r.side).length;
        cands.push({ type: 'ab', pid: id, score: (w.out * mpg) / 40 * aligned(-1), v: { k: w.out, n, m: mpg, reason: fmtReason(w.reason), ba: b.avail } });
        continue;
      }
    }
    // Return: missed games before the window, back in a real role now.
    if (w && b && b.out >= T.retMissed && w.played >= T.retPlayed) {
      const mpg = w.sec / 60 / w.avail;
      if (mpg >= T.retMpg) cands.push({ type: 'rt', pid: id, score: (b.out * mpg) / 60 * aligned(1), v: { k: b.out, g: w.played, b: mpg } });
    }
    // Rotation: minutes per available game, at least 5 available games each side.
    if (w && b && w.avail >= T.rotGames && b.avail >= T.rotGames) {
      const a = b.sec / 60 / b.avail, c = w.sec / 60 / w.avail;
      if (Math.abs(c - a) >= T.rotDelta) cands.push({ type: c > a ? 'ru' : 'rd', pid: id, score: (Math.abs(c - a) / T.rotDelta) * 1.2, v: { a, b: c, d: Math.abs(c - a), wa: w.avail, ba: b.avail } });
    }
    // On-court net per 100 possessions.
    if (w && b && w.poss >= T.onPoss && b.poss >= T.onPoss) {
      const x = (100 * w.pm) / w.poss, y = (100 * b.pm) / b.poss, s = x - y;
      if (Math.abs(s) >= T.fallbackOnDelta) {
        cands.push({ type: s > 0 ? 'ou' : 'od', pid: id, fallbackOnly: Math.abs(s) < T.onDelta,
          score: (Math.abs(s) / T.onDelta) * Math.sqrt(w.poss / 300) * aligned(s > 0 ? 1 : -1), v: { x, y, s: Math.abs(s), n: Math.round(w.poss), nb: Math.round(b.poss) } });
      }
    }
    // Shooting by zone, only in games the player played for this team.
    if (w && b && shots[id]) {
      const zw = shotWindow(w.dates, shots[id]), zb = shotWindow(b.dates, shots[id]);
      ZONES.forEach((z, i) => {
        const [m, a] = zw[i], [mb, ab] = zb[i];
        if (a < z.min || ab < z.min) return;
        const p = (100 * m) / a, q = (100 * mb) / ab;
        if (Math.abs(p - q) < T.shotPct) return;
        cands.push({ type: p > q ? 'su' : 'sd', pid: id, zone: i, score: (Math.abs(p - q) / T.shotPct) * Math.sqrt(a / 30) * aligned(p > q ? 1 : -1),
          v: { z: z.label, m, a, p, q, ab } });
      });
    }
  }
  return cands.sort((x, y) => y.score - x.score || (x.pid < y.pid ? -1 : 1));
}

// Up to 3 drivers, one per player, at most one on-court line. The on-court
// fallback is used only when a team with a big change has nothing else.
// open(type): false once every sentence structure of that type has been
// used 3 times that night, so the next candidate is taken instead.
export function pickDrivers(cands, bigChange, max = 3, open = () => true) {
  const out = [], seen = new Set();
  const onCourt = (c) => c.type === 'ou' || c.type === 'od';
  for (const c of cands) {
    // Lines already picked for this team take a slot too, so a team with
    // several absences cannot run past the night's limit.
    if (c.fallbackOnly || seen.has(c.pid) || !open(c.type, out.filter((x) => x.type === c.type).length)) continue;
    if (onCourt(c) && out.some(onCourt)) continue;
    out.push(c); seen.add(c.pid);
    if (out.length === max) break;
  }
  if (!out.length && bigChange) {
    const fb = cands.find((c) => onCourt(c) && open(c.type)) || cands.find(onCourt);
    if (fb) out.push(fb);
  }
  // Order: absences and returns, minutes, on-court, then shooting with the
  // two-point zones before the threes.
  const rank = (c) => ({ ab: 0, rt: 0, ru: 1, rd: 1, ou: 2, od: 2 }[c.type] ?? (3 + (ZONES[c.zone].three ? 1 : 0)));
  return out.sort((a, b) => rank(a) - rank(b) || b.score - a.score);
}

// ── Sentences ──
// Each template: (v, P, team) -> parts, where P is the player link part
// and every other part is plain text. A line opens with the player only
// when its first part is P (that is when the headshot shows). Templates in
// one type never share a sentence structure, and a template is used at most
// 3 times across the 30 teams of one night when the type has enough of them.

const poss = (n) => (/s$/.test(n) ? n + '’' : n + '’s');
const ifr = (r) => (r ? ' (' + r + ')' : '');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// AP style: numbers under 10 spelled out at the start of a sentence.
const WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const lead = (n) => WORDS[n] || String(n);
// "7 of the last 10" / "all of the last 10"
const kof = (v, who = 'the') => (v.k >= v.n ? 'all of ' + who + ' last ' + v.n : v.k + ' of ' + who + ' last ' + v.n);

export const TEMPLATES = {
  ru: [
    (v, P) => [P, ` has gone from ${f1(v.a)} to ${f1(v.b)} minutes a night over the last 10.`],
    (v, P) => [P, ` is playing ${f1(v.b)} minutes a game lately, up from ${f1(v.a)} before.`],
    (v, P) => ['The coaching staff has leaned on ', P, `: ${f1(v.b)} minutes a night in the last 10, after ${f1(v.a)}.`],
    (v, P) => ['More run for ', P, `, who is up ${f1(v.d)} minutes a game (${f1(v.a)} to ${f1(v.b)}).`],
    (v, P) => [P, { pos: true }, ` role has grown to ${f1(v.b)} minutes a night from ${f1(v.a)}.`],
    (v, P) => ['Over the last 10, ', P, ` has averaged ${f1(v.b)} minutes, ${f1(v.d)} more than earlier in the season.`],
    (v, P, t) => [`The ${nickname(t)} have handed `, P, ` a bigger share of the minutes: ${f1(v.b)} a game, from ${f1(v.a)}.`],
    (v, P) => [P, ` has moved into a bigger role, with ${f1(v.a)} minutes a game before and ${f1(v.b)} now.`],
  ],
  rd: [
    (v, P) => [P, ` has dropped from ${f1(v.a)} to ${f1(v.b)} minutes a night in the last 10.`],
    (v, P) => [P, { pos: true }, ` minutes are down to ${f1(v.b)} a game, from ${f1(v.a)} before.`],
    (v, P) => ['Fewer minutes for ', P, `: ${f1(v.b)} a night over the last 10, after ${f1(v.a)}.`],
    (v, P, t) => [`The ${nickname(t)} have cut `, P, ` back to ${f1(v.b)} minutes a game, down from ${f1(v.a)}.`],
    (v, P) => ['Over the last 10, ', P, ` has averaged ${f1(v.b)} minutes, ${f1(v.d)} fewer than before.`],
    (v, P) => [P, ` is playing a smaller role lately, ${f1(v.b)} minutes a night against ${f1(v.a)} earlier.`],
    (v, P) => ['The rotation has squeezed ', P, `, from ${f1(v.a)} minutes a night to ${f1(v.b)}.`],
    (v, P) => [P, ` has slipped out of the main rotation with ${f1(v.b)} minutes a game, after ${f1(v.a)}.`],
  ],
  ab: [
    (v, P) => [P, ` has missed ${kof(v)} games${ifr(v.reason)}, after playing ${f1(v.m)} minutes a night before that.`],
    (v, P, t) => ['No ', P, ` in ${kof(v)}${ifr(v.reason)}. That is ${f1(v.m)} minutes a game the ${nickname(t)} have had to cover.`],
    (v, P, t) => [`The ${nickname(t)} have been without `, P, ` for ${kof(v, 'their')} games${ifr(v.reason)}, a ${f1(v.m)}-minute player before.`],
    (v, P) => [P, ` (${f1(v.m)} minutes a game earlier in the season) has sat out ${kof(v)}${ifr(v.reason)}.`],
    (v, P) => [`${v.k >= v.n ? 'All' : lead(v.k)} of the last ${v.n} games came without `, P, `${ifr(v.reason)}, who had been playing ${f1(v.m)} minutes a night.`],
    (v, P) => [P, ` has been sidelined for ${kof(v)} games${ifr(v.reason)}, after logging ${f1(v.m)} minutes a game.`],
    (v, P, t) => ['Missing ', P, ` for ${kof(v)}${ifr(v.reason)} has taken ${f1(v.m)} minutes a night out of the ${nickname(t)} rotation.`],
    (v, P) => [P, `, a ${f1(v.m)}-minute regular earlier in the season, has not played in ${kof(v)}${ifr(v.reason)}.`],
  ],
  rt: [
    (v, P) => [P, ` is back, with ${v.g} games in the last 10 at ${f1(v.b)} minutes a night after missing ${v.k} earlier.`],
    (v, P) => [P, ` has returned from ${v.k} missed games and is playing ${f1(v.b)} minutes a night.`],
    (v, P) => ['The return of ', P, ` (${v.k} games missed earlier) has added ${f1(v.b)} minutes a night over the last 10.`],
    (v, P) => [`After sitting out ${v.k} games earlier in the season, `, P, ` has played ${v.g} of the last 10 at ${f1(v.b)} minutes.`],
    (v, P) => [P, ` missed ${v.k} games before this stretch and has been available for ${v.g} of the last 10 (${f1(v.b)} minutes a game).`],
    (v, P, t) => [`The ${nickname(t)} have had `, P, ` for ${v.g} of the last 10 games, after ${v.k} absences earlier in the season.`],
    (v, P) => ['Healthy again, ', P, ` is averaging ${f1(v.b)} minutes over ${v.g} games, having missed ${v.k} before.`],
  ],
  su: [
    (v, P) => [P, ` is ${v.m}-for-${v.a} on ${v.z} in the last 10 (${f1(v.p)}%), up from ${f1(v.q)}% before.`],
    (v, P) => [P, ` has found the range on ${v.z}, hitting ${f1(v.p)}% in the last 10 (${v.m} of ${v.a}) after ${f1(v.q)}% earlier.`],
    (v, P) => [`${cap(v.z)} are falling for `, P, `, who has made ${v.m} of ${v.a} (${f1(v.p)}%) in the last 10, against ${f1(v.q)}% before.`],
    (v, P) => ['A hot stretch from ', P, ` on ${v.z}: ${f1(v.p)}% over the last 10 on ${v.a} attempts, after ${f1(v.q)}%.`],
    (v, P) => [P, { pos: true }, ` ${v.z} have jumped to ${f1(v.p)}% (${v.m} of ${v.a}) from ${f1(v.q)}%.`],
    (v, P) => ['Over the last 10, ', P, ` has hit ${f1(v.p)}% of ${v.z} (${v.m} of ${v.a}), up from ${f1(v.q)}%.`],
    (v, P) => [`On ${v.z}, `, P, ` has gone from ${f1(v.q)}% to ${f1(v.p)}% (${v.m} of ${v.a} lately).`],
  ],
  sd: [
    (v, P) => [P, ` is ${v.m}-for-${v.a} on ${v.z} in the last 10 (${f1(v.p)}%), down from ${f1(v.q)}% before.`],
    (v, P) => [P, { pos: true }, ` ${v.z} have cooled to ${f1(v.p)}% (${v.m} of ${v.a}) from ${f1(v.q)}%.`],
    (v, P) => [`${cap(v.z)} have dried up for `, P, `: ${v.m} of ${v.a} (${f1(v.p)}%) in the last 10, after ${f1(v.q)}%.`],
    (v, P) => ['A cold stretch from ', P, ` on ${v.z}: ${f1(v.p)}% over the last 10 on ${v.a} attempts, after ${f1(v.q)}% earlier.`],
    (v, P) => ['Over the last 10, ', P, ` has made ${f1(v.p)}% of ${v.z} (${v.m} of ${v.a}), down from ${f1(v.q)}%.`],
    (v, P) => [P, ` has struggled on ${v.z} lately, hitting ${v.m} of ${v.a} (${f1(v.p)}%) after ${f1(v.q)}% before.`],
    (v, P) => [`On ${v.z}, `, P, ` has slid from ${f1(v.q)}% to ${f1(v.p)}% (${v.m} of ${v.a} lately).`],
  ],
  ou: [
    (v, P, t) => ['With ', P, ` on the floor, the ${nickname(t)} are ${sgn(v.x)} per 100 possessions over the last 10, after ${sgn(v.y)} before.`],
    (v, P) => [P, { pos: true }, ` minutes have turned around: ${sgn(v.x)} per 100 possessions in the last 10 (${v.n} possessions), from ${sgn(v.y)}.`],
    (v, P) => [P, ` has been on the floor for the best of it, ${sgn(v.x)} per 100 possessions in the last 10, up from ${sgn(v.y)}.`],
    (v, P) => ['Lineups with ', P, ` are ${sgn(v.x)} per 100 possessions lately (${v.n} possessions), against ${sgn(v.y)} before.`],
    (v, P) => ['Over the last 10, ', P, ` has an on-court net rating of ${sgn(v.x)}, a swing of ${f1(v.s)} points from ${sgn(v.y)}.`],
    (v, P, t) => [`The ${nickname(t)} have been ${f1(v.s)} points per 100 possessions better with `, P, ` playing in the last 10 than before (${sgn(v.x)}, from ${sgn(v.y)}).`],
  ],
  od: [
    (v, P) => [P, { pos: true }, ` minutes have gone the wrong way: ${sgn(v.x)} per 100 possessions in the last 10 (${v.n} possessions), from ${sgn(v.y)}.`],
    (v, P) => ['Lineups with ', P, ` have slipped to ${sgn(v.x)} per 100 possessions lately, after ${sgn(v.y)} before.`],
    (v, P, t) => [`The ${nickname(t)} are ${sgn(v.x)} per 100 possessions with `, P, ` on the floor in the last 10, down from ${sgn(v.y)}.`],
    (v, P) => [P, ` has been on the floor for the worst of it, ${sgn(v.x)} per 100 possessions in the last 10 after ${sgn(v.y)}.`],
    (v, P) => ['Over the last 10, ', P, ` has seen the on-court net rating fall to ${sgn(v.x)}, a drop of ${f1(v.s)} from ${sgn(v.y)}.`],
    (v, P) => ['When ', P, ` plays, the margin has gone from ${sgn(v.y)} to ${sgn(v.x)} per 100 possessions over the last 10.`],
  ],
};

const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

// One sentence for a driver. used: { 'type:index': count } shared across
// the night's 30 teams, so the least-used structure is picked first.
export function sentence(c, ref, team, used) {
  const list = TEMPLATES[c.type];
  const h = hashStr(team.abbr + c.pid + c.type);
  let best = 0, bestKey = Infinity;
  list.forEach((_, i) => {
    const k = (used[c.type + ':' + i] || 0) * 1000 + ((i + h) % list.length);
    if (k < bestKey) { bestKey = k; best = i; }
  });
  used[c.type + ':' + best] = (used[c.type + ':' + best] || 0) + 1;
  const P = { p: ref.n, href: ref.href };
  // A possessive right after the name ("Smith’s") is folded into the link
  // part's trailing text.
  const raw = list[best](c.v, P, team);
  const parts = [];
  for (const x of raw) {
    if (x && x.pos) { parts[parts.length - 1] = { ...P, p: poss(ref.n) }; continue; }
    parts.push(x);
  }
  return { tpl: c.type + ':' + best, type: c.type, hs: parts[0] === P || (parts[0] && parts[0].p) ? ref.hs : null, parts };
}

// ── The table ──

// The Form model for one night: one row per team, ranks across the league,
// drivers with their sentences. teams: data/teams.json teams.
export function formModel({ teams, games, cache, players, shots, through }) {
  const holds = formHolds(teams, games, cache, through);
  const rows = teams.map((t) => {
    const h = holds[t.abbr];
    const all = teamGameRows(t.abbr, games, cache, through).filter((r) => !h || r.date < h.from);
    const known = all.flatMap((r) => [r.poss, r.oposs]).filter((x) => x);
    const fill = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 100;
    const recent = all.slice(-WINDOW), before = all.slice(0, Math.max(0, all.length - WINDOW));
    const r10 = ratings(recent, fill), pre = before.length >= MIN_PRE_GAMES ? ratings(before, fill) : null;
    return { t, all, recent, before, r10, pre, delta: r10 && pre ? r10.net - pre.net : null };
  });
  // League ranks: offense high to low, defense low to high, in each window.
  const rankOf = (key, pick, asc) => {
    const have = rows.filter((r) => r[key]).map((r) => [r.t.abbr, pick(r[key])]).sort((a, b) => (asc ? a[1] - b[1] : b[1] - a[1]));
    return Object.fromEntries(have.map(([a], i) => [a, i + 1]));
  };
  const o10 = rankOf('r10', (x) => x.o, false), oPre = rankOf('pre', (x) => x.o, false);
  const d10 = rankOf('r10', (x) => x.d, true), dPre = rankOf('pre', (x) => x.d, true);
  const used = {};
  // Biggest changes write first, so they get the first pick of sentences.
  const order = rows.slice().sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0));
  const drivers = {};
  for (const r of order) {
    const dir = r.delta === null ? 0 : r.delta >= 2 ? 1 : r.delta <= -2 ? -1 : 0;
    const big = r.delta !== null && Math.abs(r.delta) >= 5;
    const cands = r.pre ? driverCandidates(r.recent, r.before, shots, dir) : [];
    // picked: lines of this type the team already has, not yet in used.
    const open = (type, picked = 0) => TEMPLATES[type].reduce((n, _, i) => n + Math.max(0, 3 - (used[type + ':' + i] || 0)), 0) > picked;
    drivers[r.t.abbr] = pickDrivers(cands, big, 3, open).map((c) => {
      const ref = playerRef(c.pid, players);
      // v: the numbers behind the line, rounded, kept so a saved night shows
      // what each sentence was built from (and the tests can check samples).
      const v = {};
      for (const [k, x] of Object.entries(c.v)) v[k] = typeof x === 'number' ? r1(x) : x;
      return ref ? { ...sentence(c, ref, r.t, used), pid: c.pid, v } : null;
    }).filter(Boolean);
  }
  const R = (x) => (x === null || x === undefined ? null : r1(x));
  return rows.map((r) => ({
    abbr: r.t.abbr,
    gp: r.all.length,
    n10: r.r10 ? r.r10.n : 0,
    w10: r.r10 ? r.r10.w : 0, l10: r.r10 ? r.r10.l : 0,
    net10: R(r.r10 && r.r10.net), netPre: R(r.pre && r.pre.net), delta: R(r.delta),
    o10: R(r.r10 && r.r10.o), oPre: R(r.pre && r.pre.o), d10: R(r.r10 && r.r10.d), dPre: R(r.pre && r.pre.d),
    oRank10: o10[r.t.abbr] ?? null, oRankPre: oPre[r.t.abbr] ?? null, dRank10: d10[r.t.abbr] ?? null, dRankPre: dPre[r.t.abbr] ?? null,
    drivers: drivers[r.t.abbr],
  }));
}
