// Main-thread cost of one play, per sound, with real Web Audio nodes (node-web-audio-api):
//   live      — build the whole layer graph (oscillators, noise, filters, envelopes, echo) per play,
//               the way a naive synthesizer does
//   buffered  — this library's hot path: one AudioBufferSourceNode reading a pre-rendered buffer
// Fails if the buffered path is not at least MIN_SPEEDUP× cheaper on average, so regressions show up in CI.
import { OfflineAudioContext } from 'node-web-audio-api';
import { dispose, preload, synthesize } from '../dist/engine.js';
import { recipes, sounds, type Recipe } from '../dist/recipes.js';

const SAMPLE_RATE = 48000;
const ITERATIONS = Math.max(1, Number(process.env.BENCH_ITERATIONS ?? 300));
const TRIALS = Math.max(1, Number(process.env.BENCH_TRIALS ?? 5));
const PER_TRIAL = Math.max(1, Math.ceil(ITERATIONS / TRIALS));
const MIN_SPEEDUP = 5;

function measureBatch(run: (ctx: OfflineAudioContext) => void, iterations: number): number {
  // Fresh context per batch so node counts don't pile up across measurements.
  const ctx = new OfflineAudioContext(2, SAMPLE_RATE, SAMPLE_RATE);
  const warmup = Math.min(10, iterations);
  for (let i = 0; i < warmup; i++) run(ctx);
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) run(ctx);
  return Number(process.hrtime.bigint() - start) / 1000 / iterations;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function countNodes(recipe: Recipe): number {
  let count = 1 + (recipe.echo ? 4 : 0);
  for (const layer of recipe.layers) count += ('noise' in layer ? 3 : 2) + (layer.pan === undefined ? 0 : 1);
  return count;
}

// Preload once in parallel before allocating benchmark contexts, measuring retained cache bytes
// and capturing the rendered buffers so the buffered scheduling trials reuse them directly.
type RenderedBuffer = Awaited<ReturnType<OfflineAudioContext['startRendering']>>;
const preloadedBuffers = new Map<string, RenderedBuffer>();
let nextIndex = 0;
let retainedBytes = 0;
const originalOffline = globalThis.OfflineAudioContext;
Object.assign(globalThis, { OfflineAudioContext: class extends OfflineAudioContext {
  #sound = sounds[nextIndex++]!;
  override async startRendering() {
    const buffer = await super.startRendering();
    retainedBytes += buffer.numberOfChannels * buffer.length * Float32Array.BYTES_PER_ELEMENT;
    preloadedBuffers.set(this.#sound, buffer);
    return buffer;
  }
} });
try {
  await preload();
  if (preloadedBuffers.size !== sounds.length) throw new Error('Expected all catalog sounds to preload');
} finally {
  await dispose();
  if (originalOffline) globalThis.OfflineAudioContext = originalOffline;
  else Reflect.deleteProperty(globalThis, 'OfflineAudioContext');
}

interface Row { name: string; nodes: number; live: number; buffered: number; speedup: number }
const rows: Row[] = [];
for (const name of sounds) {
  const recipe = recipes[name];
  const buffer = preloadedBuffers.get(name)!;

  const runLive = (ctx: OfflineAudioContext) => synthesize(ctx, recipe, ctx.destination, ctx.currentTime);
  const runBuffered = (ctx: OfflineAudioContext) => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
  };
  // Interleave live and buffered trials in alternating order and take the median so a single
  // GC pause or OS preemption cannot skew the ratio.
  const liveTrials: number[] = [];
  const bufferedTrials: number[] = [];
  for (let trial = 0; trial < TRIALS; trial++) {
    if (trial % 2 === 0) {
      liveTrials.push(measureBatch(runLive, PER_TRIAL));
      bufferedTrials.push(measureBatch(runBuffered, PER_TRIAL));
    } else {
      bufferedTrials.push(measureBatch(runBuffered, PER_TRIAL));
      liveTrials.push(measureBatch(runLive, PER_TRIAL));
    }
  }
  const live = median(liveTrials);
  const buffered = median(bufferedTrials);
  rows.push({ name, nodes: countNodes(recipe), live, buffered, speedup: live / buffered });
}

console.log(`play() main-thread cost, µs per call (median of ${TRIALS}×${PER_TRIAL} interleaved iterations, real Web Audio nodes)\n`);
console.log(`${'sound'.padEnd(13)} ${'nodes'.padStart(5)} ${'live'.padStart(9)} ${'buffered'.padStart(9)} ${'speedup'.padStart(8)}`);
for (const row of rows) {
  console.log(`${row.name.padEnd(13)} ${String(row.nodes).padStart(5)} ${row.live.toFixed(1).padStart(9)} ${row.buffered.toFixed(1).padStart(9)} ${`${row.speedup.toFixed(1)}×`.padStart(8)}`);
}
const mean = (key: 'nodes' | 'live' | 'buffered'): number => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
const medianOf = (key: 'nodes' | 'live' | 'buffered'): number => median(rows.map((row) => row[key]));
const meanSpeedup = mean('live') / mean('buffered');
const medianSpeedup = medianOf('live') / medianOf('buffered');
console.log(`\n${'mean'.padEnd(13)} ${mean('nodes').toFixed(1).padStart(5)} ${mean('live').toFixed(1).padStart(9)} ${mean('buffered').toFixed(1).padStart(9)} ${`${meanSpeedup.toFixed(1)}×`.padStart(8)}`);
console.log(`${'median'.padEnd(13)} ${medianOf('nodes').toFixed(1).padStart(5)} ${medianOf('live').toFixed(1).padStart(9)} ${medianOf('buffered').toFixed(1).padStart(9)} ${`${medianSpeedup.toFixed(1)}×`.padStart(8)}`);

if (medianSpeedup < MIN_SPEEDUP) {
  console.error(`::error::buffered playback median speedup is only ${medianSpeedup.toFixed(1)}× (expected ≥ ${MIN_SPEEDUP}×)`);
  process.exit(1);
}

console.log(`\n48 kHz preloaded catalog: ${retainedBytes.toLocaleString('en-US')} bytes of sample data`);
if (retainedBytes > 4_400_000) throw new Error('Catalog cache exceeds 4.40 MB');
