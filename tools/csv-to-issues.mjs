import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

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
  return execFileSync('gh', args, { input, encoding: 'utf8' }).trim();
}

function main(argv) {
  const opt = name => { const i = argv.indexOf(name); return i < 0 ? undefined : argv[i + 1]; };
  const create = argv.includes('--create');
  const rows = selectRows(parseCsv(readFileSync(opt('--file') ?? 'docs/requirements-trace.csv', 'utf8')),
    { status: opt('--status') ?? 'todo', milestone: opt('--milestone') });

  if (!create) {
    for (const row of rows) {
      process.stdout.write(`=== ${issueTitle(row)}\nlabels: ${issueLabels(row).join(', ')}\n\n${issueBody(row)}\n\n`);
    }
    process.stdout.write(`Preview only: ${rows.length} issues. Add --create to open them on GitHub.\n`);
    return;
  }

  const existing = new Set(JSON.parse(gh(['issue', 'list', '--state', 'all', '--limit', '5000', '--json', 'title']))
    .map(i => i.title.split(/[\s:]/)[0]));
  for (const label of new Set(rows.flatMap(issueLabels))) gh(['label', 'create', label, '--force']);
  for (const row of rows) {
    if (existing.has(row.id)) { process.stdout.write(`skip ${row.id} (already exists)\n`); continue; }
    const args = ['issue', 'create', '--title', issueTitle(row), '--body-file', '-'];
    for (const label of issueLabels(row)) args.push('--label', label);
    process.stdout.write(`${gh(args, issueBody(row))}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
