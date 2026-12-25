import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const COLOUR_FILES = ['src/styles/tokens.css', 'src/styles/inkblot.css', 'src/styles/stub.css', 'src/styles/threads.css'];
const WEB = /\.(tsx?|css)$/;

const RULES = [
  { rule: 'colour literal', web: true, re: /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?)\(/i },
  { rule: 'any', web: true, re: /:\s*any\b|\bas any\b|<any>|\bany\[\]/ },
  { rule: 'console.log', re: /\bconsole\.log\b/ },
  { rule: 'setInterval', re: /\bsetInterval\b/ },
  { rule: 'TODO', re: /\bTODO\b/ },
];

export function codeViolations(files) {
  const found = [];
  for (const { path, text } of files) {
    const web = WEB.test(path);
    text.split('\n').forEach((line, i) => {
      for (const { rule, re, web: webOnly } of RULES) {
        if (webOnly && !web) continue;
        if (rule === 'colour literal' && COLOUR_FILES.some(file => path.replaceAll('\\', '/').endsWith(file))) continue;
        if (re.test(line)) found.push({ path, line: i + 1, rule });
      }
    });
  }
  return found;
}

export const undocumented = (names, doc) => names.filter(n => !doc.includes(`\`${n}\``));

export function cargoDependencies(toml) {
  const names = [];
  let inDeps = false;
  for (const raw of toml.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) inDeps = /dependencies\]$/.test(line);
    else if (inDeps && /^[\w-]+\s*=/.test(line)) names.push(line.split('=')[0].trim());
  }
  return names;
}

export const forbiddenPermissions = caps => (caps.permissions ?? [])
  .map(p => (typeof p === 'string' ? p : p.identifier))
  .filter(id => /^(fs|sql):/.test(id));

function sourceFiles(dir, pattern) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true })
    .map(f => join(dir, f))
    .filter(f => pattern.test(f))
    .map(path => ({ path, text: readFileSync(path, 'utf8') }));
}

function main() {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const names = [
    ...Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }),
    ...cargoDependencies(readFileSync('src-tauri/Cargo.toml', 'utf8')),
  ];
  const problems = [
    ...undocumented(names, readFileSync('docs/dependencies.md', 'utf8'))
      .map(n => `docs/dependencies.md: \`${n}\` is used but not listed`),
    ...codeViolations([...sourceFiles('src', WEB), ...sourceFiles('src-tauri/src', /\.rs$/)])
      .map(v => `${v.path}:${v.line}: ${v.rule}`),
    ...sourceFiles('src-tauri/capabilities', /\.json$/)
      .flatMap(f => forbiddenPermissions(JSON.parse(f.text)).map(id => `${f.path}: webview must not get ${id}`)),
  ];
  for (const p of problems) process.stderr.write(`${p}\n`);
  process.exit(problems.length ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
