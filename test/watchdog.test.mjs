// The frozen-standings alert: when it opens, reminds, closes and stays quiet.
// Run: node test/watchdog.test.mjs
import { missingGames, decide, issueTitle, message } from '../scripts/watchdog.mjs';
let failed = 0;
const ok = (name, cond) => { console.log((cond ? 'PASS  ' : 'FAIL  ') + name); if (!cond) failed++; };
const g = (date, tip, away, home) => ({ key: `${date}_${away}@${home}`, date, tip, away, home });
const games = [g('2026-12-18', '2026-12-19T00:00:00Z', 'UTA', 'BOS'), g('2026-12-19', '2026-12-20T00:00:00Z', 'ORL', 'ATL'), g('2026-12-20', '2026-12-21T00:00:00Z', 'UTA', 'CLE')];
const logged = (x) => x.date === '2026-12-18';
const at = (s) => Date.parse(s);
const m = (t, l = logged) => missingGames(games, l, at(t));
ok('quiet the morning after a game that is not in yet', m('2026-12-20T15:17:00Z').length === 0);
ok('frozen once a game is more than a day late', m('2026-12-21T07:17:00Z').map((x) => x.date).join() === '2026-12-19');
ok('every late game listed, oldest first', m('2026-12-22T07:17:00Z').map((x) => x.date).join() === '2026-12-19,2026-12-20');
ok('all logged: nothing missing', m('2026-12-22T07:17:00Z', () => true).length === 0);
const late = m('2026-12-22T07:17:00Z'), now = at('2026-12-22T07:17:00Z');
ok('late and no issue: open', decide(late, null, now) === 'open');
ok('late, last message 8 hours ago: no second email', decide(late, { last: '2026-12-21T23:17:00Z' }, now) === 'none');
ok('late, last message a day ago: one reminder', decide(late, { last: '2026-12-21T07:18:00Z' }, now) === 'remind');
ok('caught up: close', decide([], { last: '2026-12-21T07:18:00Z' }, now) === 'close');
ok('healthy: nothing', decide([], null, now) === 'none');
ok('subject says what and since when', issueTitle(late) === 'DOWN: Real Standings are frozen: 2 games missing since 2026-12-19');
ok('message names the owner, the page and the games', /^@owner /.test(message(late, 'owner/repo')) && /ORL at ATL/.test(message(late, 'owner/repo')));
if (failed) { console.log('\n' + failed + ' test(s) FAILED'); process.exit(1); }
console.log('\nall tests passed');
