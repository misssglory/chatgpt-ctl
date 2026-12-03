import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installCodeRunnerButtons } from '../src/browser-code-runner.mjs';
const frontend = installCodeRunnerButtons.toString();
test('Bash and SQL headers have distinct green and purple styles', () => {
  assert.match(frontend, /lang === 'sql' \? '#b78cff' : '#56d48b'/);
  assert.match(frontend, /style\.setProperty\('color'/);
});
test('run toolbar uses play symbol and animated busy indicator', () => {
  assert.match(frontend, /btn\.textContent = '▶'/);
  assert.match(frontend, /chatgpt-ctl-run-spinner/);
  assert.match(frontend, /animation:chatgpt-ctl-run-spin/);
  assert.match(frontend, /btn\.disabled = true/);
});
test('running shows start time and a ticking elapsed counter', () => {
  assert.match(frontend, /Started \$\{formatClock\(startedAt\)\}/);
  assert.match(frontend, /performance\.now\(\) - started/);
  assert.match(frontend, /setInterval\(updateRunning, 200\)/);
  assert.match(frontend, /clearInterval\(ticker\)/);
});
test('finished shows completion time, elapsed and colored exit code', () => {
  assert.match(frontend, /Completed \$\{completedAt\}/);
  assert.match(frontend, /code\.textContent = `\[\$\{exitLabel\}\]`/);
  assert.match(frontend, /success \? '#56d48b' : '#ff6874'/);
  assert.match(frontend, /btn\.replaceChildren\(document\.createTextNode\('▶'\)\)/);
});
