import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeViolations, undocumented, cargoDependencies, forbiddenPermissions } from './check-drift.mjs';

const rules = v => v.map(x => x.rule);

test('flags colour literals outside the token file', () => {
  assert.deepEqual(rules(codeViolations([{ path: 'src/a.css', text: 'a{color:#efe3c7}' }])), ['colour literal']);
  assert.deepEqual(rules(codeViolations([{ path: 'src/a.tsx', text: 'const c = "rgba(0,0,0,.4)"' }])), ['colour literal']);
  assert.deepEqual(codeViolations([{ path: 'src/styles/tokens.css', text: ':root{--ink:#2a2018}' }]), []);
});

test("allows colour literals in a theme's own stylesheet, but no other rule is loosened", () => {
  const css = ':root[data-theme="inkblot"]{--ink:#1d1a30}';
  assert.deepEqual(codeViolations([{ path: 'src\\styles\\inkblot.css', text: css }]), []);
  assert.deepEqual(rules(codeViolations([{ path: 'src/styles/app.css', text: css }])), ['colour literal']);
  assert.deepEqual(codeViolations([{ path: 'src/styles/stub.css', text: css }]), []);
  assert.deepEqual(codeViolations([{ path: 'src/styles/threads.css', text: css }]), []);
  assert.deepEqual(rules(codeViolations([{ path: 'src/styles/inkblot.css', text: '/* TODO */' }])), ['TODO']);
});

test('flags any, console.log, setInterval and TODO', () => {
  const found = rules(codeViolations([{ path: 'src/a.ts', text: 'let x: any;\nconsole.log(x);\nsetInterval(f, 1);\n// TODO later' }]));
  assert.deepEqual(found.sort(), ['TODO', 'any', 'console.log', 'setInterval']);
});

test('reports the line number', () => {
  assert.equal(codeViolations([{ path: 'src/a.ts', text: 'ok\nconsole.log(1)' }])[0].line, 2);
});

test('does not flag ids or words that merely contain the patterns', () => {
  assert.deepEqual(codeViolations([{ path: 'src/a.tsx', text: '<a href="#top">company anything</a>' }]), []);
});

test('lists packages missing from the dependency doc', () => {
  assert.deepEqual(undocumented(['react', 'left-pad'], '- `react` — UI.'), ['left-pad']);
});

test('reads crate names from Cargo.toml dependency tables', () => {
  const toml = '[package]\nname = "memlet"\n[dependencies]\ntauri = { version = "2" }\nserde_json = "1"\n[build-dependencies]\ntauri-build = "2"\n[profile.release]\nlto = true\n';
  assert.deepEqual(cargoDependencies(toml), ['tauri', 'serde_json', 'tauri-build']);
});

test('flags capabilities that give the webview disk or database access', () => {
  const caps = { permissions: ['core:default', 'dialog:allow-open', 'fs:default', { identifier: 'sql:allow-execute' }] };
  assert.deepEqual(forbiddenPermissions(caps), ['fs:default', 'sql:allow-execute']);
});
