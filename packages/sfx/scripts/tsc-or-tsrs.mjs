#!/usr/bin/env node
// Runs the TypeScript compiler for the current workspace package: tsrs (Rust port of the TypeScript 7
// compiler, byte-identical output) where its native binary resolves, else the regular `typescript`
// package (`tsc`) with the same arguments. tsrs 7.1+ ships binaries for macOS (arm64/x64), Linux
// (x64/arm64, glibc and musl), and Windows (x64/arm64); unsupported platforms fall back to tsc
// automatically. Force tsc with TYPECHECK=tsc.
// Zero dependencies. Mirrors bloxwap/font's scripts/typecheck.mjs, but passes arguments through
// unchanged because sfx also emits .js/.d.ts with it. Lives in packages/sfx so CI path filters
// (docs.yml) see edits to it.
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as module from 'node:module';
import * as path from 'node:path';
import * as url from 'node:url';

const { rmSync } = fs;
const { createRequire } = module;
const { dirname, join } = path;
const { pathToFileURL } = url;

const require = createRequire(join(process.cwd(), 'package.json'));
const rawArgs = process.argv.slice(2);

let cleanDir;
let start = 0;
if (rawArgs[0] === '--clean' && rawArgs[1]) {
  cleanDir = rawArgs[1];
  start = 2;
}

const batches = [[]];
for (let i = start; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--') batches.push([]);
  else batches.at(-1).push(rawArgs[i]);
}

function bin(pkg, name) {
  const manifest = require.resolve(`${pkg}/package.json`);
  const { bin } = require(manifest);
  return join(dirname(manifest), typeof bin === 'string' ? bin : bin[name]);
}

async function tsrsExe() {
  const entry = bin('tsrs', 'tsrs');
  // tsrs's own resolver (platform package, glibc/musl detection, TSRS_BINARY) throws when this
  // platform has no binary installed. Invoke the native executable directly to skip the extra Node hop.
  const { default: getExePath } = await import(pathToFileURL(join(dirname(entry), '..', 'lib', 'getExePath.js')).href);
  return getExePath({ fs, module, path, url });
}

let tool = 'tsc';
let cmd = process.execPath;
let baseArgs;
if (process.env.TYPECHECK === 'tsc') {
  console.warn('tsc-or-tsrs: TYPECHECK=tsc set; using tsc');
} else {
  try {
    cmd = await tsrsExe();
    baseArgs = [];
    tool = 'tsrs';
  } catch (error) {
    const reason = String(error?.message ?? error).split('\n')[0];
    console.warn(`tsc-or-tsrs: tsrs unavailable on ${process.platform}-${process.arch} (${reason}); using tsc`);
  }
}
baseArgs ??= [bin('typescript', 'tsc')];

if (cleanDir) rmSync(cleanDir, { recursive: true, force: true });

for (const args of batches) {
  console.warn(`tsc-or-tsrs: ${tool} ${args.join(' ')}`.trimEnd());
  const result = spawnSync(cmd, [...baseArgs, ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
