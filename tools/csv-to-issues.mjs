import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const PAUSE_MS = 3000;

export function parseCsv(text) {
  const records = [];
  let record = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { record.push(field); field = ''; }
    else if (c === '\n') { record.push(field); records.push(record); record = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || record.length) { record.push(field); records.push(record); }
  const [header, ...rows] = records;
  return rows.map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

export function selectRows(rows, { status, milestone }) {
  return rows.filter(r => (!status || r.status === status) && (!milestone || r.milestone === milestone));
}

export const issueTitle = row => row.id;

export const issueBody = row => row.text;

const issueLabels = row => [row.release, row.milestone].filter(Boolean);

function gh(args, input) {
  return execFileSync('gh', args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

export async function createIssues(rows, existing, { run, pause, log }) {
  let current = 'labels';
  try {
    for (const label of new Set(rows.flatMap(issueLabels))) {
      run(['label', 'create', label, '--force']);
      await pause();
    }
    for (const row of rows) {
      if (existing.has(row.id)) { log(`skip ${row.id} (already exists)\n`); continue; }
      current = row.id;
      const args = ['issue', 'create', '--title', issueTitle(row), '--body-file', '-'];
      for (const label of issueLabels(row)) args.push('--label', label);
      log(`${run(args, issueBody(row))}\n`);
      await pause();
    }
    return true;
  } catch (e) {
    log(`Stopped at ${current}: ${(e.stderr || e.message).toString().trim()}\n`
      + 'Wait an hour if GitHub mentions a rate limit, then run the same command again. Issues already created are skipped.\n');
    return false;
  }
}

async function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const create = argv.includes('--create');
  const rows = selectRows(parseCsv(readFileSync(opt('--file') ?? 'docs/requirements-trace.csv', 'utf8')),
    { status: opt('--status') ?? 'todo', milestone: opt('--milestone') });

  if (!create) {
    for (const row of rows) {
      process.stdout.write(`=== ${issueTitle(row)}\nlabels: ${issueLabels(row).join(', ')}\n\n${issueBody(row)}\n\n`);
    }
    const minutes = Math.ceil((rows.length + new Set(rows.flatMap(issueLabels)).size) * PAUSE_MS / 60000);
    process.stdout.write(`Preview only: ${rows.length} issues. Add --create to open them on GitHub (about ${minutes} min, paced for GitHub's limits).\n`);
    return;
  }

  const existing = new Set(JSON.parse(gh(['issue', 'list', '--state', 'all', '--limit', '5000', '--json', 'title']))
    .map(i => i.title.split(/[\s:]/)[0]));
  const ok = await createIssues(rows, existing, {
    run: gh,
    pause: () => delay(PAUSE_MS),
    log: m => process.stdout.write(m),
  });
  process.exitCode = ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
