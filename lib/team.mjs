// The team pages, /standings/<slug>: one static page per team, built with
// the main page from the same data. Every number on it comes from the same
// functions as the main table (buildRows, rankConference), so a team's page
// and its row in the table always agree for the same night.

import { buildRows, rankConference } from './model.mjs';
import { expectedWins, round, signed, fmtPctPts } from './metrics.mjs';
import { PAGE_URL, esc, fmtDay, fmtTipEtMadrid, logoUrl, teamUrl } from './render.mjs';
import { lineChart } from './charts.mjs';
import { luckTeamUrl, fmtNet, INJURY_LUCK_PAGE } from './injuryluck.mjs';
import { driversHtml, formSummaryText } from './formview.mjs';

export const MIN_CHART_POINTS = 5;
const SEASON_GAMES = 82;

export const teamPageUrl = (t) => PAGE_URL + '/' + t.ssf_slug;

export function ordinal(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
}

// Every team's row for one set of standings, with its conference rank
// (rank) and league rank (leagueRank), both null before its first game.
// games: the logged games up to these standings (lib/games.mjs shape), for
// the tiebreaker and the game-log columns.
export function rankedRows(teams, standingsTeams, lines, payroll, games = null) {
  const rows = buildRows(teams, { teams: standingsTeams }, lines, payroll, games);
  const league = Object.fromEntries(rankConference(rows).map((r) => [r.abbr, r.rank]));
  const out = {};
  for (const conf of ['East', 'West']) {
    for (const r of rankConference(rows.filter((x) => x.conf === conf))) out[r.abbr] = { ...r, leagueRank: league[r.abbr] };
  }
  return out;
}

// Every saved night's rows, each with the payroll saved with that night
// (the current payroll for a night saved before payrolls were) and the
// logged games through that night.
export function nightRowsFor(snapshots, teams, lines, currentPayroll, games = null) {
  return snapshots.map((sn) => ({ date: sn.date, ownPayroll: !!sn.payroll,
    rows: rankedRows(teams, sn.teams, lines, sn.payroll ? { payroll: sn.payroll } : currentPayroll,
      games ? games.filter((g) => g.date <= sn.date) : null) }));
}

// One point per saved night, for one team.
export function teamSeries(abbr, nights) {
  return nights.map((n) => {
    const r = n.rows[abbr];
    const e = expectedWins(r);
    return {
      date: n.date, w: r.w, gp: r.gp,
      // Win % that night, and the two fixed marks it is held against: the
      // preseason Vegas win total (frozen Oct. 17) and last season's wins,
      // each over 82 games.
      pct: r.m.value.pct, vegasPct: r.line / SEASON_GAMES, lastPct: r.last_season_wins / SEASON_GAMES,
      vsVegas: r.m.value.vsVegas, vsLastYear: r.m.value.vsLastYear, dollarsPerWin: r.m.value.dollarsPerWin,
      ptDiff: r.m.value.ptDiff, expW: e, roadMinusHome: r.m.value.roadMinusHome, rank: r.rank,
    };
  });
}

const money = (v) => '$' + (v / 1e6).toFixed(1) + 'M';
const one = (v) => signed(v);
const num1 = (v) => String(round(v, 1));
const pctAxis = (v) => String(round(v, 1)) + '%';

export function teamChartsHtml(series) {
  if (series.length < MIN_CHART_POINTS) {
    return '<p class="note">Charts fill in after a few games.</p>';
  }
  const dates = series.map((p) => p.date);
  const col = (k) => series.map((p) => (p[k] === null || p[k] === undefined ? null : p[k]));
  const colPts = (k) => col(k).map((v) => (v === null ? null : v * 100));
  // A flat dashed line at a fixed win %, named with its value in the legend.
  const flat = (k, label) => ({ name: label + ': ' + round(series[0][k] * 100, 1).toFixed(1) + '%', values: series.map((p) => p[k] * 100), cls: 'b' });
  return '<div class="mcharts">' + [
    lineChart('Win % vs. Vegas', dates, [{ name: 'Win %', values: colPts('pct'), cls: 'a' }, flat('vegasPct', 'Preseason Vegas line')], { fmt: pctAxis, fixed: [0, 100] }),
    lineChart('Win % vs. Last Year', dates, [{ name: 'Win %', values: colPts('pct'), cls: 'a' }, flat('lastPct', '2025-26')], { fmt: pctAxis, fixed: [0, 100] }),
    lineChart('$ per Win', dates, [{ name: '$ per Win', values: col('dollarsPerWin'), cls: 'a' }], { fmt: money }),
    lineChart('Pt Diff', dates, [{ name: 'Pt Diff', values: col('ptDiff'), cls: 'a' }], { fmt: one, zero: true }),
    lineChart('Actual vs. expected wins (the gap is Luck)', dates, [{ name: 'Actual wins', values: col('w'), cls: 'a' }, { name: 'Expected wins', values: col('expW'), cls: 'b' }], { fmt: num1 }),
    lineChart('Road W − Home L', dates, [{ name: 'Road W − Home L', values: col('roadMinusHome'), cls: 'a' }], { fmt: (v) => signed(v, 0), zero: true }),
    lineChart('Conference rank', dates, [{ name: 'Conference rank', values: col('rank'), cls: 'a' }], { fmt: (v) => String(Math.round(v)), invert: true, fixed: [1, 15] }),
  ].join('') + '</div>';
}

// This team's games from the log, newest first, with the record after each
// one. The record column is shown only when the log holds every game the
// standings count (the log started with this phase; earlier games are
// backfilled by the update run).
export function teamGames(abbr, log) {
  const mine = log.filter((g) => g.home.abbr === abbr || g.away.abbr === abbr)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  let w = 0, l = 0;
  return mine.map((g) => {
    const home = g.home.abbr === abbr;
    const us = home ? g.home : g.away, them = home ? g.away : g.home;
    const won = us.score > them.score;
    won ? w++ : l++;
    return { date: g.date, home, opp: them.abbr, us: us.score, them: them.score, won, w, l, correction: !!g.correction };
  }).reverse();
}

export function gameLogHtml(games, byAbbr, gp) {
  if (!games.length) return '<p class="note">No games yet.</p>';
  const withRecord = games.length === gp;
  const th = (label, tip, cls = '') => `<th${cls ? ' class="' + cls + '"' : ''} data-tip="${esc(tip)}" tabindex="0">${esc(label)}</th>`;
  const head = '<tr>' + th('Date', 'The game’s date (ET).', 'left') + th('Opponent', '“vs.” is a home game, “at” a road game.', 'left')
    + th('Result', 'Win or loss and the final score, this team’s points first.') + (withRecord ? th('Record', 'The team’s record after this game.') : '') + '</tr>';
  const rows = games.map((g) => {
    const o = byAbbr[g.opp];
    return `<tr><td class="left">${esc(fmtDay(g.date))}</td>`
      + `<td class="left">${g.home ? 'vs.' : 'at'} <a href="${teamPageUrl(o)}">${esc(o.short)}</a></td>`
      + `<td class="${g.won ? 'pos' : 'neg'}">${g.won ? 'W' : 'L'} ${g.us}-${g.them}</td>`
      + (withRecord ? `<td>${g.w}-${g.l}</td>` : '') + '</tr>';
  }).join('');
  return `<div class="table-wrap"><table class="lb glog"><thead>${head}</thead><tbody>${rows}</tbody></table></div>`;
}

// The earliest archived pregame entry for this team on or after the latest
// game night that is not in the game log yet.
export function nextGame(abbr, pregames, log, gameDate) {
  const done = new Set(log.map((g) => g.key));
  return pregames.filter((p) => (p.home.abbr === abbr || p.away.abbr === abbr) && !done.has(p.key) && (!gameDate || p.date >= gameDate))
    .sort((a, b) => (a.tip || a.date).localeCompare(b.tip || b.date))[0] || null;
}

// The next game from the cached season schedule: the team's earliest game
// on or after today (ET) that is not final in the game log. A game in
// progress tonight is still the next game until it goes final.
export function nextScheduled(abbr, games, log, today) {
  const done = new Set(log.map((g) => g.key));
  return games.find((g) => (g.home === abbr || g.away === abbr) && g.date >= today && !done.has(g.key)) || null;
}

// "Since Oct. 21: went 1-0, 3rd in the West (was 5th), +4.4% vs. Vegas"
export function changeSince(cur, base, baseDate, conf) {
  if (!base) return 'Changes since the previous night show from the second night of games.';
  const dw = cur.w - base.w, dl = cur.l - base.l;
  const games = dw + dl === 0 ? 'did not play' : 'went ' + dw + '-' + dl;
  const rank = cur.rank === null ? '' : ', ' + ordinal(cur.rank) + ' in the ' + conf
    + (base.rank === null ? '' : base.rank === cur.rank ? ' (unchanged)' : ' (was ' + ordinal(base.rank) + ')');
  const dv = (cur.m.value.vsVegas ?? 0) - (base.m.value.vsVegas ?? 0);
  return 'Since ' + fmtDay(baseDate) + ': ' + games + rank + (dw + dl ? ', ' + fmtPctPts(dv) + ' vs. Vegas' : '') + '.';
}

const METRIC_CELLS = [
  ['pct', 'Pct'], ['vsVegas', 'vs. Vegas'], ['vsLastYear', 'vs. Last Year'], ['dollarsPerWin', '$ per Win'],
  ['ptDiff', 'Pt Diff'], ['expWL', 'Exp. W-L'], ['luck', 'Luck'], ['roadMinusHome', 'Road W − Home L'],
  ['last10', 'Last 10'], ['vs500', 'vs. .500+'],
];

export function teamTitle(t) { return t.name + ' 2026-27: Record vs. Vegas, Point Differential and Luck | HoopsMatic'; }
export function teamDescription(t, line, last) {
  const poss = /s$/.test(t.name) ? t.name + '’' : t.name + '’s';
  return `How the ${poss} 2026-27 season compares with its Vegas win total of ${line} and last season’s ${last} wins: payroll per win, point differential, Pythagorean luck and every game.`;
}

// The injury luck line under the stats: Injury History's numbers for this
// team (data/injury_luck_2026-27.json), linked to its page there. Empty
// when the file has nothing for the team.
export function injuryLuckHtml(team, il) {
  if (!il || il.net === null || il.net === undefined) return '';
  const where = il.rank ? ordinal(il.rank) + ' in the NBA' : 'not ranked yet (too few games against stars)';
  const times = (n) => n + (n === 1 ? ' time' : ' times');
  const own = il.own_sg
    ? `Their own stars have missed ${il.own_out} of ${il.own_sg} games.`
    : 'They have no stars of their own by the NBA’s definition.';
  return `<p class="since il-line">Injury luck: <a href="${luckTeamUrl(team)}">${esc(fmtNet(il.net))} stars a game</a>, ${esc(where)}. `
    + `Opposing stars have been out injured or ill ${times(il.opp_out)} in ${il.opp_sg} chances to face them. ${own}</p>`;
}

// The Form section: rolling last-10 net rating after every game from the
// 10th on, against the season's net rating (flat line), the summary for the
// current window and its driver lines. form: { row (lib/form.mjs model row),
// rolling (lib/form.mjs rollingNet) }.
export function teamFormHtml(form) {
  if (!form) return '';
  const { row, rolling } = form;
  const enough = rolling.values.filter((v) => v !== null).length >= 2;
  const fmtS = (v) => signed(v);
  const chart = enough
    ? lineChart('Net rating, rolling last 10 games', rolling.dates, [
      { name: 'Last 10 games', values: rolling.values.map((v) => (v === null ? null : round(v, 1))), cls: 'a' },
      { name: 'Season: ' + signed(rolling.season), values: rolling.dates.map(() => round(rolling.season, 1)), cls: 'b' },
    ], { fmt: fmtS, zero: true })
    : '<p class="note">The chart starts after the team’s 11th game.</p>';
  return `<section class="block" id="form"><div class="block-head"><h2>Form</h2><span class="sub">Net rating per 100 possessions</span></div>
<p class="since">${esc(formSummaryText(row))}</p>
<div class="mcharts fm-charts">${chart}</div>
<h3 class="fm-h3">Who is driving it</h3>
${driversHtml(row.drivers)}
<p class="fm-more"><a href="${PAGE_URL}#tf-form">Every team’s form</a></p>
</section>`;
}

export function teamPageHtml({ team, row, base, baseDate, series, games, next, peers, byAbbr, line, last, styles, fontsCss, tipsJs = '', injuryLuck = null, form = null }) {
  const url = teamPageUrl(team);
  const title = teamTitle(team), desc = teamDescription(team, line, last);
  const conf = team.conf;
  const confRank = row.rank === null ? 'Not ranked yet' : ordinal(row.rank) + ' in the ' + conf;
  const leagueRank = row.leagueRank === null ? 'Not ranked yet' : ordinal(row.leagueRank) + ' in the NBA';
  const t = row.m.text;
  const metrics = METRIC_CELLS.map(([k, label]) => `<div class="stat" data-k="${k}"><span class="lbl">${esc(label)}</span><span class="num">${esc(t[k])}</span></div>`).join('');
  let nextHtml = '';
  if (next) {
    // A schedule game names teams by abbreviation; a pregame entry by { abbr }.
    const h = typeof next.home === 'string' ? next.home : next.home.abbr;
    const a = typeof next.away === 'string' ? next.away : next.away.abbr;
    const home = h === team.abbr;
    const o = byAbbr[home ? a : h];
    nextHtml = `<p class="next">Next game: ${home ? 'vs.' : 'at'} <a href="${teamPageUrl(o)}">${esc(o.short)}</a>, ${esc(fmtDay(next.date))}${next.tip ? ', ' + esc(fmtTipEtMadrid(next.tip)) : ''}</p>`;
  }
  const peerLinks = peers.map((p) => `<li><a class="tm" href="${teamPageUrl(p)}"><img src="${logoUrl(p)}" alt="" width="20" height="20" loading="lazy">${esc(p.short)}</a></li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="HoopsMatic">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<style>
${fontsCss}
${styles}
</style>
</head>
<body>
<div class="container">

<div class="hdr team-hdr"><img src="${logoUrl(team)}" alt="" width="40" height="40"><h1>${esc(team.name)}</h1></div>
<p class="subtitle">The 2026-27 season against Vegas, last season, payroll and luck. <a href="${PAGE_URL}">Full standings</a></p>

<section class="block">
<div class="stat-cards">
<div class="stat-card"><div class="lbl">Record</div><div class="num" data-k="record">${row.w}-${row.l}</div></div>
<div class="stat-card"><div class="lbl">Conference</div><div class="num" data-k="confRank">${esc(confRank)}</div></div>
<div class="stat-card"><div class="lbl">League</div><div class="num" data-k="leagueRank">${esc(leagueRank)}</div></div>
</div>
<p class="since">${esc(changeSince(row, base, baseDate, conf))}</p>
${nextHtml}
<div class="stats">${metrics}</div>
${injuryLuckHtml(team, injuryLuck)}
</section>

${teamFormHtml(form)}
<section class="block"><div class="block-head"><h2>Night by night</h2></div>
${teamChartsHtml(series)}
</section>

<section class="block"><div class="block-head"><h2>Games</h2></div>
${gameLogHtml(games, byAbbr, row.gp)}
</section>

<section class="block links">
<p><a href="${PAGE_URL}">Full standings</a> · <a href="${teamUrl(team)}">${esc(team.name)} payroll and salaries (Salary Season Finder)</a> · <a href="${luckTeamUrl(team)}">${esc(team.name)} injury luck (Injury History)</a></p>
<h2>Other ${conf}ern Conference teams</h2>
<ul class="peers">${peerLinks}</ul>
</section>

<footer class="foot">
<p>Anything wrong? Email us at <a href="mailto:hoopsmatic@hoopsmatic.com">hoopsmatic@hoopsmatic.com</a></p>
<p>For any other inquiry, contact us at <a href="mailto:ads@hoopsmatic.com">ads@hoopsmatic.com</a></p>
</footer>

</div>
<script>
${tipsJs}
</script>
</body>
</html>
`;
}
