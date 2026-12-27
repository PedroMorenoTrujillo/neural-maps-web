import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const reports = join(root, 'artifacts/coverage-browser');
await mkdir(reports, { recursive: true });
const raw = await mkdtemp(join(reports, 'raw-'));

function run(args, env = process.env) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const env = { ...process.env, NEURAL_MAPS_V8_COVERAGE_DIRECTORY: raw };
for (const suite of [
  'verify-browser.mjs',
  'verify-color-fields-browser.mjs',
  'verify-label-accessibility-browser.mjs',
  'verify-raster-motion-browser.mjs',
  'verify-data-motion-browser.mjs',
  'verify-data-lifecycle-browser.mjs',
  'verify-composition-browser.mjs',
  'verify-tooltip-timing-browser.mjs',
  'verify-tooltip-browser.mjs',
  ...(process.argv.includes('--include-exports') ? ['verify-export-browser.mjs'] : []),
]) {
  const status = run(['tooling/' + suite], env);
  if (status !== 0) process.exit(status);
}
const tests = (await readdir(join(root, 'tests'))).filter(file => file.endsWith('.test.mjs')).sort();
process.exitCode = run([
  'development/node_modules/c8/bin/c8.js',
  '--all', '--include=dist/**/*.js', '--clean=false', '--temp-directory=' + raw,
  '--reports-dir=' + reports, '--reporter=json', '--reporter=json-summary', '--reporter=text-summary',
  '--check-coverage', '--lines=95', '--branches=95', '--functions=95', '--statements=95',
  process.execPath, '--test', '--test-reporter=dot', ...tests.map(file => 'tests/' + file),
]);
