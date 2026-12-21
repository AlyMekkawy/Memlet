import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, selectRows, issueTitle, issueBody } from './csv-to-issues.mjs';

const csv = 'id,release,milestone,status,text,notes\r\n'
  + 'A-1,v1,M1,todo,"Has, a comma and ""quotes""",\r\n'
  + 'A-2,v1,M2,deferred,plain,"a note"\r\n'
  + 'A-3,v2,M2,todo,plain,\r\n';

test('parses quoted fields, escaped quotes and CRLF', () => {
  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].text, 'Has, a comma and "quotes"');
  assert.equal(rows[1].notes, 'a note');
});

test('selects by status and milestone', () => {
  const rows = parseCsv(csv);
  assert.deepEqual(selectRows(rows, { status: 'todo' }).map(r => r.id), ['A-1', 'A-3']);
  assert.deepEqual(selectRows(rows, { status: 'todo', milestone: 'M2' }).map(r => r.id), ['A-3']);
});

test('title is the id and body is only the text', () => {
  const [, row] = parseCsv(csv);
  assert.equal(issueTitle(row), 'A-2');
  assert.equal(issueBody(row), 'plain');
});
