// The Form table and the driver lines, drawn from a finished Form model
// (lib/form.mjs formModel, or a saved night's data/form/history/<date>.json).
// Runs at build time and, bundled by scripts/build.mjs, in the browser for
// the As of view, so it uses nothing but plain JavaScript.

import { esc, logoUrl, standingsTeamUrl } from './render.mjs';
import { DASH } from './metrics.mjs';

export const FORM_HEADSHOTS = 'https://jsierrahoopshype.github.io/nba-headshots/players/headshots/face-fill/';
const FM_MINUS = '\u2212';
const fmtNetVal = (x) => (x === null || x === undefined ? DASH : (x > 0 ? '+' : x < 0 ? FM_MINUS : '') + Math.abs(x).toFixed(1));
export function nth(n) {
  const v = n % 100;
  if (v >= 11 && v <= 13) return n + 'th';
  return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
}
// Tint strength from the size of a change: 0 (none) to 4.
const tintNet = (d) => { const a = Math.abs(d); return a < 1 ? 0 : a < 3 ? 1 : a < 6 ? 2 : a < 10 ? 3 : 4; };
const tintRank = (d) => { const a = Math.abs(d); return a === 0 ? 0 : a < 3 ? 1 : a < 7 ? 2 : a < 13 ? 3 : 4; };

// One driver sentence: the headshot only when the sentence opens with the
// player, and only when there is a photo (no placeholder otherwise).
export function driverHtml(d) {
  const text = d.parts.map((p) => (typeof p === 'string' ? esc(p)
    : p.href && /^https:\/\//.test(p.href) ? `<a href="${esc(p.href)}">${esc(p.p)}</a>` : esc(p.p))).join('');
  const lead = d.parts[0] && typeof d.parts[0] === 'object';
  const img = lead && d.hs && /^[0-9]+-[a-z0-9-]+$/.test(d.hs)
    ? `<img class="fm-hs" src="${FORM_HEADSHOTS}${d.hs}.webp" alt="" width="28" height="28" loading="lazy" decoding="async">` : '';
  return `<li${img ? ' class="has-hs"' : ''}>${img}<span>${text}</span></li>`;
}

export function driversHtml(drivers, quiet = 'Nothing in the player numbers stands out over this stretch.') {
  if (!drivers || !drivers.length) return `<p class="fm-none">${esc(quiet)}</p>`;
  return '<ul class="fm-why">' + drivers.map(driverHtml).join('') + '</ul>';
}

function rankCell(label, now, was) {
  if (now === null || now === undefined) return `<td data-l="${label}">${DASH}</td>`;
  if (was === null || was === undefined) return `<td data-l="${label}">${nth(now)}</td>`;
  const d = was - now;                 // positive: moved up the league
  const t = tintRank(d);
  const cls = t ? ` class="${d > 0 ? 'fm-up' : 'fm-dn'} t${t}"` : '';
  return `<td${cls} data-l="${label}">${nth(now)}<small>was ${nth(was)}</small></td>`;
}

// The order rows come in: biggest change either way first; a team without a
// change yet goes last.
export function sortForm(rows, how = 'abs') {
  const key = (r) => (r.delta === null || r.delta === undefined ? null : how === 'up' ? r.delta : how === 'down' ? -r.delta : Math.abs(r.delta));
  return rows.slice().sort((a, b) => {
    const x = key(a), y = key(b);
    if (x === null && y === null) return a.abbr < b.abbr ? -1 : 1;
    if (x === null) return 1;
    if (y === null) return -1;
    return y - x || (a.abbr < b.abbr ? -1 : 1);
  });
}

// The inside of <section id="tf-form">. teams: [{ abbr, nba_id, short, name,
// ssf_slug }]. opts.asof: the saved night drawn, for the heading line.
// Numbers only: a saved night's file goes into the page through this, so
// nothing but a finite number (or null) reaches the markup.
const numOrNull = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const cleanRow = (r) => {
  const o = { ...r };
  for (const k of ['delta', 'net10', 'netPre', 'oRank10', 'oRankPre', 'dRank10', 'dRankPre']) o[k] = numOrNull(r[k]);
  for (const k of ['n10', 'w10', 'l10']) o[k] = numOrNull(r[k]) || 0;
  return o;
};

export function formHtml(rows, teams, opts = {}) {
  rows = (rows || []).map(cleanRow);
  const byAbbr = {};
  teams.forEach((t) => { byAbbr[t.abbr] = t; });
  const body = sortForm(rows).map((r) => {
    const t = byAbbr[r.abbr];
    if (!t) return '';
    const has = r.delta !== null && r.delta !== undefined;
    const dt = has ? tintNet(r.delta) : 0;
    const arrow = !has || dt === 0 ? '' : r.delta > 0 ? '<span class="fm-ar" aria-hidden="true">▲</span>' : '<span class="fm-ar" aria-hidden="true">▼</span>';
    const word = !has || dt === 0 ? '' : r.delta > 0 ? '<span class="sr">up </span>' : '<span class="sr">down </span>';
    return `<tbody class="fm-t" data-team="${esc(r.abbr)}" data-d="${has ? r.delta : ''}">`
      + `<tr class="fm-r"><th scope="row" class="fm-team"><a class="tm" href="${standingsTeamUrl(t)}"><img src="${logoUrl(t)}" alt="" width="24" height="24" loading="lazy">${esc(t.short)}</a></th>`
      + `<td data-l="Last 10">${r.n10 ? r.w10 + '-' + r.l10 : DASH}</td>`
      + `<td data-l="Net, last 10">${fmtNetVal(r.net10)}</td>`
      + `<td data-l="Net, before">${fmtNetVal(r.netPre)}</td>`
      + `<td data-l="Change"${dt ? ` class="fm-chg ${r.delta > 0 ? 'fm-up' : 'fm-dn'} t${dt}"` : ' class="fm-chg"'}>${arrow}${word}${has ? fmtNetVal(r.delta) : DASH}</td>`
      + rankCell('Offense', r.oRank10, r.oRankPre)
      + rankCell('Defense', r.dRank10, r.dRankPre)
      + '</tr>'
      + `<tr class="fm-d"><td colspan="7">${driversHtml(r.drivers)}</td></tr></tbody>`;
  }).join('');
  const when = opts.asof ? ' as of ' + esc(opts.asofLabel || opts.asof) : '';
  return `<div class="block-head"><h2>Form: the last 10 games${when}</h2><span class="sub">Net rating per 100 possessions</span></div>
<p class="fm-lede">How each team has played over its last 10 games against the rest of its season, and the players behind the change. Green is better, red is worse.</p>
<div class="fm-sort" role="group" aria-label="Sort the Form table"><button type="button" data-fs="abs" aria-pressed="true">Biggest change</button><button type="button" data-fs="up" aria-pressed="false">Biggest climb</button><button type="button" data-fs="down" aria-pressed="false">Biggest drop</button></div>
<p class="sr" role="status" id="fm-status"></p>
<div class="fm-wrap"><table class="fm"><caption class="sr">Form: each team's last 10 games against the rest of its season</caption>
<thead><tr><th scope="col" class="fm-team">Team</th><th scope="col">Last 10</th><th scope="col">Net, last 10</th><th scope="col">Net, before</th><th scope="col">Change</th><th scope="col">Off. rank</th><th scope="col">Def. rank</th></tr></thead>
${body}
</table></div>
<button type="button" class="fm-all" data-fa aria-expanded="false" hidden>Show all 30 teams</button>`;
}

// The team page's summary line for the current window.
export function formSummaryText(r) {
  if (!r || !r.n10) return 'Form shows after a few games.';
  const rec = `Last ${r.n10}: ${r.w10}-${r.l10}, net rating ${fmtNetVal(r.net10)}`;
  if (r.netPre === null || r.netPre === undefined) return rec + '. The comparison with the rest of the season starts once there are 5 games before the window.';
  const rk = (now, was, what) => (now ? `${what} ${nth(now)}` + (was ? (was === now ? ' (unchanged)' : ` (was ${nth(was)})`) : '') : '');
  return rec + ` (before: ${fmtNetVal(r.netPre)}, change ${fmtNetVal(r.delta)}). ` + [rk(r.oRank10, r.oRankPre, 'Offense'), rk(r.dRank10, r.dRankPre, 'defense')].filter(Boolean).join(', ') + ' in the league over the last 10.';
}
