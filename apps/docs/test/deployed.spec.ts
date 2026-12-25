import { test, expect, type Locator } from '@playwright/test';
const live = process.env.DOCS_URL;
test.skip(!live, 'Set DOCS_URL to verify the deployed docs');

async function expectTarget(locator: Locator, size: number) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(size - 0.01);
  expect(box!.height).toBeGreaterThanOrEqual(size - 0.01);
}

test('deployed board, controls, demo, search and public resources', async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const success = page.getByRole('button', { name: 'Play success:', exact: false });
  await success.click();
  await expect(page.getByText('Pre-rendered', { exact: true })).toBeVisible();
  await expect(page.locator('.board-status')).toHaveAttribute('role', 'status');
  await expect(page.locator('.board-snippet').filter({ hasText: "play('success')" })).toBeVisible();
  const mute = page.getByRole('button', { name: 'Mute sounds', exact: true });
  await mute.click();
  await expect(mute).toHaveAttribute('aria-pressed', 'true');
  await expect(mute).toHaveAccessibleName('Mute sounds');
  await mute.click();
  await success.focus();
  await page.keyboard.press('q');
  await expect(page.locator('.pad--last')).toContainText('chime');
  for (const label of ['Master volume', 'Per-sound volume', 'Playback rate', 'Stereo pan']) {
    const slider = page.getByRole('slider', { name: label });
    const before = await slider.inputValue();
    await slider.focus(); await page.keyboard.press(Number(before) >= Number(await slider.getAttribute('max')) ? 'ArrowLeft' : 'ArrowRight');
    expect(await slider.inputValue()).not.toBe(before);
  }
  const canvas = page.getByRole('img', { name: 'Live frequency spectrum of the current sound' });
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((element) => (element as HTMLCanvasElement).width > 0 && (element as HTMLCanvasElement).height > 0)).toBe(true);
  const activity = page.getByRole('radio', { name: 'Activity', exact: true });
  await activity.hover();
  await activity.click();
  await expect(activity).toBeChecked();
  await activity.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Settings', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Deposit', exact: true }).click();
  await expect(page.getByText('Deposited $250.')).toBeVisible();
  const amount = page.getByRole('textbox', { name: 'Deposit amount' });
  await expect(amount).toHaveAttribute('aria-describedby', 'deposit-help deposit-status');
  await amount.fill('0');
  await page.getByRole('button', { name: 'Deposit', exact: true }).click();
  await expect(page.getByText('Enter an amount from 1 to 10,000.')).toBeVisible();
  await expect(amount).toHaveAttribute('aria-invalid', 'true');
  const toggle = page.locator('.demo-switch').first().getByRole('switch');
  await toggle.click(); await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('button', { name: 'Disabled', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: /Search/ }).click();
  await page.getByRole('combobox').fill('binding');
  await expect(page.getByRole('dialog')).toContainText(/bind|Binding/);
  for (const path of ['sitemap.xml', 'llms.txt', 'og/home.png', 'search.json']) {
    const response = await request.get(new URL(path, live!).href);
    expect(response.ok(), path).toBe(true);
  }
  expect(errors).toEqual([]);
});


test('board shortcuts require board focus and ignore composition or prevented keys', async ({ page }) => {
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const last = page.locator('.pad--last');
  await expect(last).toContainText('chime');
  await page.keyboard.press('w');
  await expect(last).toContainText('chime');

  const success = page.getByRole('button', { name: 'Play success:', exact: false });
  await expect(success).toHaveAttribute('aria-keyshortcuts', 'z');
  await success.focus();
  await success.evaluate(element => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true, isComposing: true }));
  });
  await expect(last).toContainText('chime');
  await page.evaluate(() => {
    document.addEventListener('keydown', event => { if (event.key === 'w') event.preventDefault(); }, { capture: true, once: true });
  });
  await page.keyboard.press('w');
  await expect(last).toContainText('chime');
  await page.keyboard.press('w');
  await expect(last).toContainText('sparkle');
});

test('skip links focus home, docs and 404 content; hero code has a visible focus ring', async ({ page }) => {
  for (const path of ['', 'docs/getting-started/', 'missing-page/']) {
    await page.goto(new URL(path, live!).href);
    const skip = page.getByRole('link', { name: 'Skip to main content' });
    await skip.focus();
    await expect(skip).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    if (path === '') {
      const code = page.getByRole('figure', { name: 'Binding interface sounds with @bloxwap/sfx' });
      await code.focus();
      await expect(code).toBeFocused();
      await expect(code).toHaveCSS('outline-style', 'solid');
      await expect(code).toHaveCSS('outline-width', '2px');
    }
  }
});

test('selected radios survive forced colors and reduced transparency disables header blur', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Media emulation assertions use Chromium');
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const activity = page.getByRole('radio', { name: 'Activity', exact: true });
  await activity.check();
  const selected = page.locator('.demo-tab > input:checked + span');
  expect(await selected.evaluate(element => getComputedStyle(element).boxShadow)).not.toBe('none');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(selected).toHaveCSS('outline-style', 'solid');
  await expect(selected).toHaveCSS('outline-width', '2px');
  await page.emulateMedia({ forcedColors: 'none' });

  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
  await expect(page.locator('#nd-nav > div').first()).toHaveCSS('backdrop-filter', 'none');
  await session.send('Emulation.setEmulatedMedia', { features: [] });
  await session.detach();
});

test('recipe editor edits, previews and copies; semantic preferences survive navigation', async ({ page, context }) => {
  await page.addInitScript(() => {
    const state = { contexts: 0, starts: 0, running: false, settled: false };
    (window as any).audioProof = state;
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor(options?: AudioContextOptions) {
        super(options); state.contexts++;
        state.running = this.state === 'running';
        state.settled = state.running;
        this.addEventListener('statechange', () => { state.running = this.state === 'running'; });
      }
      override resume() {
        const pending = super.resume();
        pending.then(
          () => queueMicrotask(() => { state.running = this.state === 'running'; state.settled = true; }),
          () => { state.settled = true; },
        );
        return pending;
      }
      override createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (...args) => { state.starts++; start(...args); };
        return source;
      }
    };
  });
  await page.goto(new URL('docs/api/recipes/', live!).href);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const editor = page.getByRole('region', { name: 'Recipe editor' });
  await expect(editor).toBeVisible();
  const frequency = page.getByRole('slider', { name: 'Recipe frequency' });
  await frequency.fill('880');
  await page.getByRole('slider', { name: 'Recipe decay' }).fill('0.25');
  await expect(editor.locator('pre')).toContainText('880');
  await expect(editor.locator('pre')).toContainText('0.25');
  await editor.getByRole('button', { name: 'Preview sound' }).click();
  // Clipboard support is browser-dependent; verify the actual success/fallback status.
  await editor.getByRole('button', { name: 'Copy recipe' }).click();
  await expect(editor.getByRole('status')).toContainText(/copied|Could not copy/);
  await page.goto(new URL('docs/guides/react/', live!).href);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const preview = page.getByRole('region', { name: 'Semantic feedback preview' });
  await expect(preview).toBeVisible();
  await preview.getByRole('slider', { name: 'controls volume', exact: true }).fill('0.2');
  expect(await page.evaluate(() => (window as any).audioProof.contexts)).toBe(0);
  await preview.getByRole('button', { name: 'Accept action' }).click();
  await expect.poll(() => page.evaluate(() => {
    const proof = (window as any).audioProof;
    return proof.running && proof.settled;
  })).toBe(true);
  // A cold native audio backend can exceed the documented 250 ms queue lifetime, dropping
  // the initial queued play. Once running and settled, verify click playback before Space.
  let before = await page.evaluate(() => (window as any).audioProof.starts);
  if (before === 0) {
    await preview.getByRole('button', { name: 'Accept action' }).click({ delay: 50 });
    await expect.poll(() => page.evaluate(() => (window as any).audioProof.starts)).toBe(1);
    before = 1;
  }
  await preview.getByRole('button', { name: 'Accept action' }).focus();
  // Space clicks on keyup. Keep this independent activation outside play()'s
  // 16 ms same-sound cooldown, even on fast self-hosted WebKit runners.
  await page.keyboard.press('Space', { delay: 50 });
  await expect.poll(() => page.evaluate(() => (window as any).audioProof.starts)).toBe(before + 1);
  await expect(preview.getByRole('status')).toHaveText('Action accepted');
  await preview.getByRole('checkbox', { name: 'Enable sound', exact: true }).uncheck();
  await page.reload();
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  await expect(preview.getByRole('checkbox', { name: 'Enable sound', exact: true })).not.toBeChecked();
  await expect(preview.getByRole('slider', { name: 'controls volume', exact: true })).toHaveValue('0.2');
  await preview.getByRole('button', { name: 'Preview completed outcome' }).click();
  await expect(preview.getByRole('status')).toHaveText('Operation completed');
  expect(await page.evaluate(() => (window as any).audioProof.contexts)).toBe(0);
  await page.setViewportSize({ width: 390, height: 844 });
  // Poll: Fumadocs' responsive header settles a frame after the viewport changes.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.clearCookies();
});

test('HIG shell: install tabs and copy, search states, callout, 404, keyboard and mobile navigation', async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();

  // Keyboard: every reached element has a visible HIG focus ring, and the install tab is reachable.
  const reached: string[] = [];
  for (let step = 0; step < 9; step++) {
    await page.keyboard.press('Tab');
    reached.push(await page.evaluate(() => {
      const active = document.activeElement;
      // macOS keyboard navigation settings can make WebKit skip native controls and leave the page.
      if (!active || active === document.body || active === document.documentElement) return 'document';
      // HIG buttons ring with an outline; HIG text fields (e.g. the demo's Deposit amount, reached when WebKit
      // skips buttons and links) ring with a box-shadow instead.
      const style = getComputedStyle(active);
      if (style.outlineStyle === 'none' && style.boxShadow === 'none') return 'no-focus-ring';
      return (active.getAttribute('aria-label') ?? active.textContent ?? '').trim();
    }));
  }
  expect(reached).not.toContain('no-focus-ring');
  // WebKit leaves links out of the Tab sequence unless the OS full-keyboard-access setting is on.
  if (browserName !== 'webkit') expect(reached.some(label => label.startsWith('Play the sound board'))).toBe(true);
  expect(reached).toContain('bun');

  // HIG control CSS reads --hig-font-sans (hig#65): with no host bridge, buttons still render in a loaded Bloxwap face.
  const buttonFace = await page.locator('.package-install .hig-button').first().evaluate(async (button) => {
    await document.fonts.ready;
    const family = getComputedStyle(button).fontFamily.split(',')[0].trim().replace(/["']/g, '');
    return { family, loaded: [...document.fonts].some(face => face.family.replace(/["']/g, '') === family && face.status === 'loaded') };
  });
  expect(buttonFace.family).toMatch(/bloxwap/i);
  expect(buttonFace.loaded).toBe(true);

  // HIG Tabs: roving focus with arrow/End keys; every panel copies its own command with a visible or announced result.
  const tabs = page.getByRole('tablist', { name: 'Package manager' });
  await expect(tabs.getByRole('tab', { name: 'bun', exact: true })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: 'bun', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'npm', exact: true })).toBeFocused();
  await expect(tabs.getByRole('tab', { name: 'npm', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tabs.getByRole('tab', { name: 'yarn', exact: true })).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel', { name: 'yarn', exact: true });
  await expect(panel).toContainText('yarn add @bloxwap/sfx');
  await panel.getByRole('button', { name: 'Copy install command' }).click();
  await expect(panel.getByRole('status')).toContainText(/copied|Could not copy/);

  // Search: keyboard shortcut, HIG no-results state, Escape closes.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox').fill('zzqxv');
  await expect(page.getByRole('dialog')).toContainText('No matching pages');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  // MDX callouts render through the HIG callout without becoming live regions.
  await page.goto(new URL('docs/guides/native/', live!).href);
  const callout = page.locator('.docs-callout [data-severity="warning"]');
  await expect(callout).toContainText('Platform verification');
  await expect(callout).toContainText('SDK compilation and lifecycle tests do not certify device latency');
  await expect(callout).not.toHaveAttribute('role', /.+/);

  // 404 keeps the base path on its recovery link.
  await page.goto(new URL('missing-page/', live!).href);
  await expect(page.getByRole('heading', { name: 'That page is missing.' })).toBeVisible();
  const recovery = page.getByRole('link', { name: 'Open documentation' });
  expect(await recovery.getAttribute('href')).toBe(new URL('docs/', live!).pathname);
  await expectTarget(recovery, 44);
  await expectTarget(page.locator('#main-content').getByRole('link', { name: 'llms.txt', exact: true }), 44);
  await expectTarget(page.getByRole('link', { name: 'Sitemap', exact: true }), 44);

  // Mobile navigation at 390 px: no horizontal scroll, sidebar opens and navigates to a deep link.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(new URL('docs/getting-started/', live!).href);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  // Poll: Fumadocs' responsive header settles a frame after the viewport changes.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Open Sidebar' }).first().click();
  await page.getByRole('link', { name: 'Recipes', exact: true }).click();
  await expect(page).toHaveURL(new URL('docs/api/recipes/', live!).href);
  await expect(page.getByRole('region', { name: 'Recipe editor' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // WebKit reports Next's RSC prefetches that a navigation cancels as "access control checks" page errors;
  // those payloads serve 200 from the static export, so only other errors fail the run.
  expect(errors.filter(message => !message.includes('due to access control checks'))).toEqual([]);
});

test('saved mute applies on a direct sound-docs visit', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: false, volume: 0.3 }));
    (window as any).createdAudio = 0;
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      constructor(options?: AudioContextOptions) { super(options); (window as any).createdAudio++; }
    };
  });
  await page.goto(new URL('docs/sounds/', live!).href);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  await page.getByRole('button', { name: 'Play chime', exact: true }).click();
  expect(await page.evaluate(() => (window as any).createdAudio)).toBe(0);
});

test('demo results retain submitted values and enforce the displayed minimum', async ({ page }) => {
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const input = page.getByRole('textbox', { name: 'Deposit amount' });
  const submit = page.getByRole('button', { name: 'Deposit', exact: true });
  await submit.click();
  await input.fill('999');
  await expect(page.getByText('Deposited $250.')).toBeVisible();
  await input.fill('0.5'); await submit.click();
  await expect(page.getByText('Enter an amount from 1 to 10,000.')).toBeVisible();
});

test('click-only pad activation works and sequence controls remain live', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { rates: [] as number[], disconnected: 0 };
    (window as any).sequenceProof = state;
    const Original = window.AudioContext;
    window.AudioContext = class extends Original {
      override createBufferSource() {
        const source = super.createBufferSource(), start = source.start.bind(source);
        source.start = (...args) => { state.rates.push(source.playbackRate.value); start(...args); };
        return source;
      }
    };
    const disconnect = AudioNode.prototype.disconnect;
    AudioNode.prototype.disconnect = function (...args: any[]) {
      if (args[0] instanceof AnalyserNode) state.disconnected++;
      return (disconnect as Function).apply(this, args);
    };
  });
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  const pad = page.getByRole('button', { name: 'Play success:', exact: false });
  // DOM click has no pointerdown or keydown. The resulting UI state proves the activation path runs.
  await pad.evaluate(element => (element as HTMLButtonElement).click());
  await expect(page.locator('.pad--last')).toContainText('success');
  await page.getByRole('button', { name: 'Play all', exact: true }).click();
  await page.getByRole('slider', { name: 'Playback rate', exact: true }).fill('2');
  await expect.poll(() => page.evaluate(() => (window as any).sequenceProof.rates.includes(2)), { timeout: 15_000 }).toBe(true);
  await page.getByRole('link', { name: /Use it with React/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).sequenceProof.disconnected)).toBe(1);
});

test('failed preload keeps the board in live synthesis mode', async ({ page }) => {
  await page.addInitScript(() => {
    window.OfflineAudioContext = class extends OfflineAudioContext {
      override startRendering(): Promise<AudioBuffer> { return Promise.reject(new Error('audio resources exhausted')); }
    };
  });
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  await page.getByRole('button', { name: 'Play success:', exact: false }).click();
  await expect(page.locator('.pad--last')).toContainText('success');
  await expect(page.getByText('Live synth', { exact: true })).toBeVisible();
  await expect(page.getByText('Pre-rendered', { exact: true })).toHaveCount(0);
});

test('leaving the deposit demo cancels its pending result', async ({ page }) => {
  await page.addInitScript(() => {
    const state = { created: 0, canceled: 0, fired: 0 };
    (window as any).depositProof = state;
    const schedule = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window);
    const deposits = new Set<number>();
    window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: any[]) => {
      if (delay !== 700 || typeof callback !== 'function') return schedule(callback, delay, ...args);
      state.created++;
      // Keep matching the 700 ms deposit delay, but schedule far enough out that slow RSC/chunk
      // navigation (including live GitHub Pages smoke runs) cannot race unmount cleanup.
      const id = schedule(() => { deposits.delete(id); state.fired++; callback(...args); }, 60_000);
      deposits.add(id); return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => { if (id !== undefined && deposits.delete(id)) state.canceled++; clear(id); }) as typeof window.clearTimeout;
  });
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  // Start and navigate in the same task so a busy test runner cannot consume the 700 ms window.
  await page.getByRole('button', { name: 'Deposit', exact: true }).evaluate(element => {
    (element as HTMLButtonElement).click();
    const link = [...document.querySelectorAll('a')].find(link => link.textContent?.includes('Use it with React'))!;
    link.click();
  });
  await expect.poll(() => page.evaluate(() => (window as any).depositProof)).toEqual({ created: 1, canceled: 1, fired: 0 });
});


test('visual system: accessible targets, narrow reflow, enlarged text and reduced motion', async ({ page, browser }) => {
  await page.goto(live!);
  await page.locator('html[data-docs-hydrated=true]').waitFor();
  await expectTarget(page.locator('button[data-search-full]'), 44);
  for (const tab of await page.getByRole('tablist', { name: 'Package manager' }).getByRole('tab').all()) await expectTarget(tab, 44);
  await expectTarget(page.getByRole('button', { name: 'Copy install command' }), 44);
  await expectTarget(page.getByRole('button', { name: 'Copy code', exact: true }), 44);
  await expectTarget(page.getByRole('button', { name: 'Play all', exact: true }), 44);
  await expectTarget(page.locator('.board-switch'), 44);
  await expectTarget(page.getByRole('radio', { name: 'Overview', exact: true }), 44);
  await expectTarget(page.locator('.demo-switch').first(), 44);
  await expectTarget(page.locator('.footer-col a').first(), 44);
  await expectTarget(page.locator('.footer-base a').first(), 44);

  await page.goto(new URL('docs/getting-started/', live!).href);
  await expectTarget(page.locator('button[data-search-full]'), 44);
  await expectTarget(page.getByRole('button', { name: 'Copy Anchor Link' }).first(), 44);
  await expectTarget(page.getByRole('button', { name: 'Copy Text' }).first(), 44);
  await expectTarget(page.getByRole('link', { name: 'Edit on GitHub' }), 44);
  await page.goto(new URL('docs/sounds/', live!).href);
  await expectTarget(page.getByRole('button', { name: 'Play chime', exact: true }), 44);

  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  const mobile = await context.newPage();
  await mobile.goto(live!);
  await mobile.locator('html[data-docs-hydrated=true]').waitFor();
  await expectTarget(mobile.getByRole('button', { name: 'Open Search' }), 48);
  await expectTarget(mobile.getByRole('button', { name: 'Toggle Menu' }), 48);
  await expectTarget(mobile.getByRole('button', { name: 'Copy install command' }), 48);
  await expectTarget(mobile.locator('.board-switch'), 48);
  await expectTarget(mobile.getByRole('radio', { name: 'Overview', exact: true }), 48);
  await expectTarget(mobile.locator('.demo-switch').first(), 48);
  await expectTarget(mobile.locator('.footer-base a').first(), 48);
  expect(await mobile.locator('.hero-copy h1').evaluate(element => getComputedStyle(element).animationName)).toBe('none');

  await mobile.goto(new URL('missing-page/', live!).href);
  await expectTarget(mobile.getByRole('link', { name: 'Open documentation' }), 48);
  await expectTarget(mobile.locator('#main-content').getByRole('link', { name: 'llms.txt', exact: true }), 48);
  await expectTarget(mobile.getByRole('link', { name: 'Sitemap', exact: true }), 48);

  await mobile.goto(new URL('docs/getting-started/', live!).href);
  await mobile.locator('html[data-docs-hydrated=true]').waitFor();
  await expectTarget(mobile.getByRole('button', { name: 'Open Search' }), 48);
  await expectTarget(mobile.getByRole('button', { name: 'Open Sidebar' }).first(), 48);
  await expectTarget(mobile.getByRole('button', { name: 'Copy Anchor Link' }).first(), 48);
  await expectTarget(mobile.getByRole('button', { name: 'Copy Text' }).first(), 48);
  await expectTarget(mobile.getByRole('link', { name: 'Edit on GitHub' }), 48);
  const tocTrigger = mobile.locator('[data-toc-popover-trigger]');
  await expectTarget(tocTrigger, 48);
  await tocTrigger.click();
  await expectTarget(mobile.locator('[data-toc-popover-content] a').first(), 48);
  await tocTrigger.click();
  await mobile.getByRole('button', { name: 'Open Sidebar' }).first().click();
  const sidebar = mobile.locator('#nd-sidebar-mobile');
  await expectTarget(sidebar.getByRole('button', { name: 'Close Sidebar' }), 48);
  await expectTarget(sidebar.getByRole('link', { name: 'Quick start', exact: true }), 48);
  await sidebar.getByRole('button', { name: 'Close Sidebar' }).click();
  await mobile.keyboard.press('ControlOrMeta+k');
  const search = mobile.getByRole('dialog');
  await expectTarget(search.getByRole('combobox'), 48);
  await expectTarget(search.getByRole('button', { name: 'Close Search' }), 48);
  await search.getByRole('combobox').focus();
  expect(await mobile.locator('.search-header').evaluate(element => getComputedStyle(element).boxShadow)).not.toBe('none');
  await mobile.keyboard.press('Escape');

  for (const width of [390, 320]) {
    await mobile.setViewportSize({ width, height: 844 });
    for (const path of ['', 'docs/getting-started/', 'docs/sounds/']) {
      await mobile.goto(new URL(path, live!).href);
      await mobile.locator('html[data-docs-hydrated=true]').waitFor();
      await expect.poll(() => mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await mobile.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
      await expect.poll(() => mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
  await context.close();
});
