import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BUDGET_GZIP, checkSizes } from '../scripts/size.ts';

test('checkSizes reports minified/gzip/brotli sizes and enforces the gzip budget', async () => {
  const logs: string[] = [];
  const errors: string[] = [];
  assert.equal(await checkSizes({ log: (m) => logs.push(m), error: (m) => errors.push(m) }), true);
  assert.equal(logs.length, 3);
  assert.equal(errors.length, 0);
  assert.match(logs[0]!, /^full bundle\s+\d+ B min\s+\d+ B gzip\s+\d+ B brotli$/);

  const failLogs: string[] = [];
  const failErrors: string[] = [];
  assert.equal(await checkSizes({ budgetGzip: 1, log: (m) => failLogs.push(m), error: (m) => failErrors.push(m) }), false);
  assert.equal(failErrors.length, 1);
  assert.match(failErrors[0]!, /over the 1 B budget/);
  assert.equal(BUDGET_GZIP, 8192);
});

test('size script CLI exits 0 within budget and 1 when over budget', () => {
  const script = fileURLToPath(new URL('../scripts/size.ts', import.meta.url));
  const ok = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, SFX_BUDGET_GZIP: '' } });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /full bundle/);

  const over = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, SFX_BUDGET_GZIP: '1' } });
  assert.equal(over.status, 1);
  assert.match(over.stderr, /over the 1 B budget/);
});
