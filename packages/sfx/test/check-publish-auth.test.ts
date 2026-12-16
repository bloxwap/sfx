import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkPublishAuth } from '../scripts/check-publish-auth.ts';

test('check-publish-auth fails closed without a token and does not print secrets', () => {
  const script = fileURLToPath(new URL('../scripts/check-publish-auth.ts', import.meta.url));
  const env = { ...process.env, NODE_AUTH_TOKEN: '', NPM_TOKEN: '',
    ACTIONS_ID_TOKEN_REQUEST_URL: '', ACTIONS_ID_TOKEN_REQUEST_TOKEN: '' };
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}\n${result.stderr}`, /NPM_TOKEN is missing/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /npm_[A-Za-z0-9]{8,}/);
});

for (const [url, token, succeeds] of [
  ['https://oidc.invalid/request', 'oidc-secret-sentinel', true],
  ['https://oidc.invalid/request', '', false],
  ['', 'oidc-secret-sentinel', false],
] as const) {
  test(`check-publish-auth requires both OIDC variables (${Boolean(url)}, ${Boolean(token)})`, () => {
    const script = fileURLToPath(new URL('../scripts/check-publish-auth.ts', import.meta.url));
    const env = { ...process.env, NODE_AUTH_TOKEN: '', NPM_TOKEN: '',
      ACTIONS_ID_TOKEN_REQUEST_URL: url, ACTIONS_ID_TOKEN_REQUEST_TOKEN: token };
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', env });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.status === 0, succeeds);
    assert.match(output, succeeds ? /Publishing will rely on npm trusted publishing/ : /NPM_TOKEN is missing/);
    assert.doesNotMatch(output, /oidc-secret-sentinel/);
  });
}

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('checkPublishAuth validates whoami and collaborator permissions for write, read-write and boolean true', async () => {
  for (const [envVar, permission] of [['NODE_AUTH_TOKEN', 'write'], ['NPM_TOKEN', 'read-write'], ['NPM_TOKEN', true]] as const) {
    const seen: { url: string; auth: string | null }[] = [];
    const logs: string[] = [];
    const secret = 'npm_secret_token_sentinel';
    const fakeFetch: typeof globalThis.fetch = async (input, init) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get('authorization');
      seen.push({ url, auth });
      if (url.endsWith('/-/whoami')) return jsonResponse({ username: 'bloxwap-bot' });
      return jsonResponse({ 'bloxwap-bot': permission });
    };
    await checkPublishAuth({
      env: { [envVar]: secret },
      fetch: fakeFetch,
      log: (msg) => logs.push(msg),
    });
    assert.deepEqual(seen, [
      { url: 'https://registry.npmjs.org/-/whoami', auth: `Bearer ${secret}` },
      { url: 'https://registry.npmjs.org/-/package/@bloxwap%2fsfx/collaborators', auth: `Bearer ${secret}` },
    ]);
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /npm accepted the org NPM_TOKEN for @bloxwap\/sfx as bloxwap-bot\./);
    assert.doesNotMatch(logs[0]!, /npm_secret_token_sentinel/);
  }
});

test('checkPublishAuth rejects failed whoami, missing username, failed collaborators and read-only permission', async () => {
  const secret = 'npm_reject_sentinel';
  await assert.rejects(
    checkPublishAuth({
      env: { NPM_TOKEN: secret },
      fetch: async () => jsonResponse({ error: 'unauthorized' }, 401),
      log: () => {},
    }),
    /npm token authentication failed \(HTTP 401\)/,
  );

  for (const payload of [{}, { username: '' }, { username: 123 }]) {
    await assert.rejects(
      checkPublishAuth({
        env: { NPM_TOKEN: secret },
        fetch: async () => jsonResponse(payload),
        log: () => {},
      }),
      /npm whoami did not return a username\./,
    );
  }

  await assert.rejects(
    checkPublishAuth({
      env: { NPM_TOKEN: secret },
      fetch: async (input) => String(input).endsWith('/-/whoami')
        ? jsonResponse({ username: 'bloxwap-bot' })
        : jsonResponse({ error: 'forbidden' }, 403),
      log: () => {},
    }),
    /npm collaborator check failed \(HTTP 403\)/,
  );

  for (const access of [{ 'bloxwap-bot': 'read-only' }, { other: 'write' }, { 'bloxwap-bot': false }]) {
    await assert.rejects(
      checkPublishAuth({
        env: { NPM_TOKEN: secret },
        fetch: async (input) => String(input).endsWith('/-/whoami')
          ? jsonResponse({ username: 'bloxwap-bot' })
          : jsonResponse(access),
        log: () => {},
        readPackageName: async () => '@bloxwap/sfx',
      }),
      /npm token for bloxwap-bot cannot publish @bloxwap\/sfx\./,
    );
  }
});
