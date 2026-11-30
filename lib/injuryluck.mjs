// Injury luck, from the Injury History section (hoopsmatic.com/injury-history/injury-luck/).
// That section builds assets/injury-luck.json; the update run fetches it,
// keeps only this season's regular-season numbers per team, and commits them
// as data/injury_luck_2026-27.json. The standings never work the numbers out
// again: what the table shows is exactly what the Injury History page shows.
//
// net = (opposing stars out injured or ill - own stars out injured or ill) / games.
// Stars: All-Star or All-NBA in any of the previous three seasons (the NBA's
// Player Participation Policy definition). Season key: the year the season
// ends (2026-27 is 2027), the Injury History convention.

import { signed, DASH } from './metrics.mjs';

export const INJURY_LUCK_URLS = [
  'https://jsierrahoopshype.github.io/nba-injury-history/assets/injury-luck.json',
  'https://hoopsmatic.com/injury-history/assets/injury-luck.json',
];
export const INJURY_LUCK_SEASON = 2027;
export const INJURY_LUCK_PAGE = 'https://hoopsmatic.com/injury-history/injury-luck/';

// Injury History's team slugs are the team's full name, slugified
// ("Philadelphia 76ers" -> "philadelphia-76ers").
export const luckSlug = (t) => t.name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const luckTeamUrl = (t) => INJURY_LUCK_PAGE + luckSlug(t) + '/';

// { season, phase, teams: { ABBR: { net, games, opp_out, opp_sg, own_out, own_sg, rank } } }
// rank: Injury History's strict 1..n rank (only teams with 10+ opposing
// star-games are ranked), else null. Throws when the file has no row for
// some team, so a half-built file never replaces a good one.
export function parseInjuryLuck(json, teams, season = INJURY_LUCK_SEASON) {
  if (!json || !json.teams) throw new Error('injury luck: no teams in the file');
  const ranks = (json.ranks && json.ranks[season + '|regular']) || {};
  const out = {};
  const missing = [];
  for (const t of teams) {
    const r = json.teams[t.abbr + '|' + season + '|regular'];
    if (!r) { missing.push(t.abbr); continue; }
    // Counts must be whole numbers: anything else in the file is refused, so
    // nothing but numbers ever reaches a page.
    const n = {};
    for (const k of ['games', 'opp_out', 'opp_sg', 'own_out', 'own_sg']) {
      if (!Number.isInteger(r[k]) || r[k] < 0) throw new Error('injury luck: bad ' + k + ' for ' + t.abbr);
      n[k] = r[k];
    }
    out[t.abbr] = {
      net: typeof r.net === 'number' && Number.isFinite(r.net) ? r.net : null,
      ...n,
      rank: Number.isInteger(ranks[t.abbr]) ? ranks[t.abbr] : null,
    };
  }
  if (missing.length) throw new Error('injury luck: no ' + season + ' regular-season row for ' + missing.join(','));
  return { season, phase: 'regular', teams: out };
}

// "+0.25" / "−0.10" / "0.00": two decimals, as the Injury History page shows it.
export const fmtNet = (v) => (typeof v === 'number' && Number.isFinite(v) ? signed(v, 2) : DASH);
