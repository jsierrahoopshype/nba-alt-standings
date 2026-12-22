// Frozen-standings alert (.github/workflows/watchdog.yml). Separate from the
// update job on purpose: it imports nothing from it, so whatever breaks the
// updates cannot also silence the alert.
//
// Frozen = a scheduled game that ended more than a day ago is not in the
// committed game log. Then one GitHub issue is opened, assigned to the repo
// owner (GitHub emails its title as the subject), with one reminder comment
// a day while it lasts. When the log has caught up the issue is closed.
//
// Run: node scripts/watchdog.mjs [--test]   (--test opens and closes a test issue)
// Env: GITHUB_REPOSITORY and GH_TOKEN, both provided by the workflow.

import { execFileSync } from 'node:child_process';
import { readFile, access } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOUR = 36e5;
export const GAME_HOURS = 3;       // tip to final, generously
export const LATE_HOURS = 24;
// The title is for the owner (his mail filter catches "DOWN"); the label is how
// the open issue is found again, so the title can change without duplicates.
export const TITLE = 'DOWN: Real Standings are frozen';
export const LABEL = 'hm-down';
const PAGE = 'https://hoopsmatic.com/standings';

// Scheduled games that ended more than LATE_HOURS ago and are not logged,
// oldest first. logged(game) -> boolean.
export function missingGames(games, logged, now) {
  return games.filter((g) => now - Date.parse(g.tip) > (GAME_HOURS + LATE_HOURS) * HOUR && !logged(g))
    .sort((a, b) => (a.tip < b.tip ? -1 : 1));
}

// What to do: open, remind, close or nothing. issue: the open alert issue,
// with last = the time of its newest message.
export function decide(missing, issue, now) {
  if (missing.length) return !issue ? 'open' : now - Date.parse(issue.last) >= 23 * HOUR ? 'remind' : 'none';
  return issue ? 'close' : 'none';
}

export const issueTitle = (missing) => `${TITLE}: ${missing.length} game${missing.length === 1 ? '' : 's'} missing since ${missing[0].date}`;

export function message(missing, repo) {
  const list = missing.slice(0, 15).map((g) => `- ${g.date}: ${g.away} at ${g.home}`).join('\n');
  return `@${repo.split('/')[0]} ${PAGE} is more than a day behind.\n\nGames not counted yet:\n${list}${missing.length > 15 ? `\n- and ${missing.length - 15} more` : ''}\n\n`
    + `Failed runs: https://github.com/${repo}/actions/workflows/nightly.yml\n\nThis closes by itself when the standings catch up.`;
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY, owner = repo.split('/')[0];
  // GitHub's own command line tool, already on the runner.
  const api = (method, path, body) => JSON.parse(execFileSync('gh', ['api', '-X', method, `repos/${repo}/${path}`, ...(body ? ['--input', '-'] : [])],
    { input: body ? JSON.stringify(body) : undefined, encoding: 'utf8', timeout: 60000, maxBuffer: 1 << 26 }));
  const close = async (n, text) => { await api('POST', `issues/${n}/comments`, { body: text }); await api('PATCH', `issues/${n}`, { state: 'closed' }); };

  if (process.argv.includes('--test')) {
    const t = await api('POST', 'issues', { title: `${TITLE} (test, nothing is wrong)`, assignees: [owner], body: `@${owner} This is a test of the frozen-standings alert for ${PAGE}. A real one looks like this, without "test" in the subject.` });
    await close(t.number, 'Test finished.');
    console.log('test alert sent: ' + t.html_url);
    return;
  }

  const { games } = JSON.parse(await readFile(join(root, 'data', 'schedule_2026-27.json'), 'utf8'));
  const have = new Set();
  for (const g of games) await access(join(root, 'data', 'games', g.date, `${g.away}@${g.home}.json`)).then(() => have.add(g.key), () => {});
  const now = Date.now();
  const missing = missingGames(games, (g) => have.has(g.key), now);
  // Only issues this job opened: the repo is public, anyone can file one.
  const open = (await api('GET', `issues?state=open&labels=${LABEL}&creator=github-actions%5Bbot%5D&per_page=100`)).find((i) => !i.pull_request);
  const issue = open ? { number: open.number, last: open.created_at } : null;
  if (issue && open.comments) {
    const c = await api('GET', `issues/${issue.number}/comments?per_page=100`);
    const mine = c.filter((x) => x.user.login === 'github-actions[bot]');
    if (mine.length) issue.last = mine[mine.length - 1].created_at;
  }
  const what = decide(missing, issue, now);
  if (what === 'open') await api('POST', 'issues', { title: issueTitle(missing), labels: [LABEL], assignees: [owner], body: message(missing, repo) });
  if (what === 'remind') await api('POST', `issues/${issue.number}/comments`, { body: 'Still frozen.\n\n' + message(missing, repo) });
  if (what === 'close') await close(issue.number, `The standings have caught up: ${PAGE}`);
  console.log(`${missing.length} game(s) more than a day late; action: ${what}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
