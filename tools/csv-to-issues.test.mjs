import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, selectRows, issueTitle, issueBody, createIssues } from './csv-to-issues.mjs';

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

function fakeGh(failOn) {
  const calls = [];
  return {
    calls,
    run: args => {
      calls.push(args[0] === 'label' ? `label ${args[2]}` : `issue ${args[3]}`);
      if (failOn && calls.at(-1) === failOn) throw new Error('secondary rate limit');
      return 'url';
    },
  };
}

test('pauses after every request and skips existing issues', async () => {
  const gh = fakeGh();
  const order = [];
  const rows = selectRows(parseCsv(csv), { status: 'todo' });
  const ok = await createIssues(rows, new Set(['A-1']), {
    run: args => { order.push('call'); return gh.run(args); },
    pause: async () => order.push('pause'),
    log: () => {},
  });
  assert.equal(ok, true);
  assert.deepEqual(gh.calls, ['label v1', 'label M1', 'label v2', 'label M2', 'issue A-3']);
  assert.deepEqual(order, Array(5).fill(['call', 'pause']).flat());
});

test('stops at the first failure without trying the rest', async () => {
  const gh = fakeGh('issue A-1');
  const logged = [];
  const ok = await createIssues(selectRows(parseCsv(csv), { status: 'todo' }), new Set(), {
    run: gh.run, pause: async () => {}, log: m => logged.push(m),
  });
  assert.equal(ok, false);
  assert.equal(gh.calls.at(-1), 'issue A-1');
  assert.match(logged.join(''), /Stopped at A-1/);
});

test('title is the id and body is only the text', () => {
  const [, row] = parseCsv(csv);
  assert.equal(issueTitle(row), 'A-2');
  assert.equal(issueBody(row), 'plain');
});
