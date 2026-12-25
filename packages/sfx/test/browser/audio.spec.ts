import { test, expect } from '@playwright/test';
import { compareCache } from '../cache-equivalence.ts';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.locator('body[data-ready=true]').waitFor();
});

test('preload and representative offline renders are audible, finite, stereo and decay', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { sfx, stats } = window as any;
    const originalRandom = Math.random;
    let seed = 1;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    try {
      const sample = ['tick', 'payout'] as const;
      await sfx.preload([...sample]);
      const results = [];
      for (const name of sample) {
        const buffer = await sfx.renderBuffer(name, { sampleRate: 48000 });
        if (!buffer) throw new Error(`No buffer for ${name}`);
        let peak = 0, tail = 0;
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          const data = buffer.getChannelData(channel);
          for (const sample of data) {
            if (!Number.isFinite(sample)) throw new Error(`Non-finite ${name}`);
            peak = Math.max(peak, Math.abs(sample));
          }
          for (let i = data.length - 960; i < data.length; i++) tail = Math.max(tail, Math.abs(data[i]));
        }
        results.push({ name, peak, tail, channels: buffer.numberOfChannels, duration: buffer.duration, expected: sfx.duration(name) + 0.1 });
      }
      return { soundCount: sfx.sounds.length, results, contexts: stats.contexts };
    } finally {
      Math.random = originalRandom;
    }
  });
  expect(result.contexts).toBe(0);
  expect(result.soundCount).toBe(23);
  expect(result.results).toHaveLength(2);
  for (const sound of result.results) {
    expect(sound.peak, sound.name).toBeGreaterThan(0.05);
    expect(sound.peak, sound.name).toBeLessThan(1);
    expect(sound.tail, sound.name).toBeLessThan(0.001);
    expect(sound.channels).toBe(2);
    expect(sound.duration).toBeCloseTo(sound.expected, 4);
  }
});

test('play before a gesture stays silent; a real click unlocks cached playback', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', message => { if (['warning', 'error'].includes(message.type())) warnings.push(message.text()); });
  expect(await page.evaluate(() => (window as any).beforeGestureContexts)).toBe(0);
  await page.evaluate(async () => { await (window as any).sfx.preload(); });
  await page.locator('#control').click();
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  // A cold native audio backend can exceed the documented 250 ms queue lifetime.
  // Verify playback once the first click has unlocked the context.
  await page.locator('#control').click();
  await expect.poll(() => page.evaluate(() => (window as any).stats.starts)).toBeGreaterThanOrEqual(2);
  expect(warnings.filter(message => /autoplay|not allowed|user gesture/i.test(message))).toEqual([]);
});

test('aborting delayed buffered and live voices preserves unrelated playback', async ({ page }) => {
  await page.locator('#unlock').click();
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  const before = await page.evaluate(async () => {
    const { sfx } = window as any;
    await sfx.preload(['tick', 'press']);
    const controller = new AbortController();
    sfx.play('tick', { delay: 10, signal: controller.signal });
    sfx.play('chime', { delay: 10, signal: controller.signal });
    sfx.play('press', { delay: 10 });
    const voices = sfx.activeVoices();
    controller.abort();
    return voices;
  });
  expect(before).toBe(3);
  // Native buffer sources must report onended even when stopped before their scheduled start.
  await expect.poll(() => page.evaluate(() => (window as any).sfx.activeVoices())).toBe(1);
  await page.evaluate(() => (window as any).sfx.stopAll());
});

test('bind handles native hover, pointer, keyboard, toggle, disabled and teardown', async ({ page }) => {
  await page.locator('#unlock').click();
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches), 'Desktop test browser has a fine pointer').toBe(true);
  await page.evaluate(async () => { const w = window as any; await w.sfx.preload(); w.sfx.configure({ minInterval: 0 }); });
  const starts = () => page.evaluate(() => (window as any).stats.starts);
  let before = await starts();
  await page.locator('#control').hover();
  await expect.poll(starts).toBe(before + 1);
  before = await starts();
  await page.mouse.down(); await page.mouse.up();
  await expect.poll(starts).toBe(before + 2);
  before = await starts();
  await page.locator('#control').focus(); await page.keyboard.press('Space');
  await expect.poll(starts).toBe(before + 2);
  before = await starts();
  await page.locator('#toggle').click();
  await expect.poll(starts).toBe(before + 1);
  before = await starts();
  await page.locator('#disabled').dispatchEvent('pointerdown', { button: 0 });
  expect(await starts()).toBe(before);
  await page.evaluate(() => (window as any).unbind());
  await page.locator('#toggle').click();
  expect(await starts()).toBe(before);
});

test('WebKit recovers the interrupted state through its native context', async ({ page, browserName }) => {
  test.skip(browserName !== 'webkit', 'WebKit-specific state');
  await page.locator('#unlock').click();
  await expect.poll(() => page.evaluate(() => (window as any).context?.state)).toBe('running');
  const beforeResumes = await page.evaluate(() => (window as any).stats.resumes);
  await page.evaluate(async () => {
    const w = window as any;
    await w.context.suspend();
    // Desktop automation cannot trigger a phone call. Shadow only the reported state while the
    // underlying native context is suspended, then remove it when the engine asks to resume.
    Object.defineProperty(w.context, 'state', { configurable: true, value: 'interrupted' });
    const resume = w.context.resume.bind(w.context);
    w.context.resume = () => { delete w.context.state; return resume(); };
    window.dispatchEvent(new Event('pageshow'));
  });
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  expect(await page.evaluate(() => (window as any).stats.resumes)).toBeGreaterThan(beforeResumes);
});

test('mono cache preserves stereo output at center and non-zero pan', async ({ page }) => {
  await page.addScriptTag({ content: `window.compareCache = ${compareCache.toString()};` });
  const { bytes, maxDiff } = await page.evaluate(async () => {
    const { recipes } = await import('/dist/recipes.js' as string);
    return (window as any).compareCache((window as any).sfx, recipes, OfflineAudioContext, 1e-5);
  });
  console.log(`mono vs stereo cache: max sample difference ${maxDiff}`);
  expect(bytes).toBeLessThanOrEqual(4_400_000);
});

test('cold playback defers offline construction and fills the playback cache', async ({ page }) => {
  await page.locator('#unlock').click();
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  const immediate = await page.evaluate(() => {
    const w = window as any;
    w.offlineRenders = 0;
    w.offlineFinished = false;
    const Native = window.OfflineAudioContext;
    w.OfflineAudioContext = class extends Native {
      constructor(channels: number, length: number, rate: number) {
        super(channels, length, rate);
        w.offlineRenders++;
      }
      override async startRendering() {
        const buffer = await super.startRendering();
        w.offlineFinished = true;
        return buffer;
      }
    };
    w.oscillators = 0;
    const create = w.context.createOscillator.bind(w.context);
    w.context.createOscillator = () => { w.oscillators++; return create(); };
    w.sfx.play('tick', { minInterval: 0 });
    return { offline: w.offlineRenders, oscillators: w.oscillators };
  });
  expect(immediate).toEqual({ offline: 0, oscillators: 1 });
  await expect.poll(() => page.evaluate(() => (window as any).offlineFinished)).toBe(true);
  const cached = await page.evaluate(() => {
    const w = window as any;
    const before = w.stats.starts;
    w.sfx.play('tick', { minInterval: 0 });
    return { starts: w.stats.starts - before, oscillators: w.oscillators, offline: w.offlineRenders };
  });
  expect(cached).toEqual({ starts: 1, oscillators: 1, offline: 1 });
});

test('renderTo disconnects its live graph only after its scheduled tail', async ({ page }) => {
  await page.locator('#unlock').click();
  await expect.poll(() => page.evaluate(() => (window as any).context.state)).toBe('running');
  const result = await page.evaluate(() => {
    const w = window as any;
    const { sfx, context } = w;
    w.renderToStats = { created: 0, disconnected: 0 };
    for (const factory of ['createGain', 'createOscillator', 'createBufferSource']) {
      const original = context[factory].bind(context);
      context[factory] = (...args: any[]) => {
        const node = original(...args); w.renderToStats.created++;
        const disconnect = node.disconnect.bind(node);
        node.disconnect = (...outputs: any[]) => { w.renderToStats.disconnected++; return disconnect(...outputs); };
        return node;
      };
    }
    const ok = sfx.renderTo(context, 'tick', { delay: 0.1 });
    return { ok, immediate: w.renderToStats.disconnected, created: w.renderToStats.created };
  });
  expect(result.ok).toBe(true);
  expect(result.immediate).toBe(0);
  expect(result.created).toBeGreaterThan(3);
  await expect.poll(() => page.evaluate(() => (window as any).renderToStats.disconnected)).toBe(result.created);
});

test('variants.fixture.html blocks unsanitized ?dist dynamic imports and loads /dist cleanly', async ({ page }) => {
  const pageError = page.waitForEvent('pageerror');
  await page.goto('/bench/perf/variants.fixture.html?dist=data:text/javascript,window.__SFX_XSS__%3Dtrue%2F%2F');
  const error = await pageError;
  expect(error.message).toContain('Invalid dist path:');
  const blocked = await page.evaluate(() => ({ xss: (window as any).__SFX_XSS__, ready: (window as any).ready }));
  expect(blocked.xss).toBeUndefined();
  expect(blocked.ready).toBeUndefined();

  await page.goto('/bench/perf/variants.fixture.html?dist=%2Fdist');
  await page.waitForFunction(() => (window as any).ready === true);
  expect(await page.evaluate(() => typeof (window as any).sfx?.play)).toBe('function');
});
