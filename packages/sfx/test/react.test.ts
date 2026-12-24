import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { createElement, useRef, act, memo, StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { useBindSounds, useSound, useSoundPreference, SoundProvider, useSoundHandler, useSemanticSound, type SoundPreference } from '../dist/react.js';
import { configure, dispose, getVolume, getOutput, unlock, isEnabled, preload, setEnabled, setVolume } from '../dist/index.js';
import { FakeAudioContext, asReal, globals, installAudio, setActivation } from './fake-audio.ts';
const dom = new Window({ url: 'https://example.test' });
let root: Root | undefined;
function setup() {
  installAudio(); setActivation(true); setEnabled(true); setVolume(1); configure({ minInterval: 0 });
  globals.window = dom;
  globals.document = dom.document;
  globals.localStorage = dom.localStorage;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  (dom as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;
  const container = dom.document.createElement('div');
  dom.document.body.append(container);
  root = createRoot(asReal<HTMLElement>(container));
}
afterEach(async () => { if (root) await act(async () => root!.unmount()); root = undefined; await dispose(); dom.document.body.innerHTML = ''; dom.localStorage.clear(); });

test('the React subpath renders on the server without creating audio', () => {
  function Preference() { const value = useSoundPreference(); return createElement('span', null, String(value.enabled)); }
  const html = renderToString(createElement(SoundProvider, null, createElement(Preference)));
  assert.equal(html, '<span>true</span>');
});

test('preferences hydrate after mount, synchronize consumers and tabs, clamp and persist', async () => {
  setup();
  dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: false, volume: 0.25 }));
  const seen: SoundPreference[] = [];
  function Preference({ index }: { index: number }) { seen[index] = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(StrictMode, null, createElement(Preference, { index: 0 }), createElement(Preference, { index: 1 }))));
  assert.equal(isEnabled(), false); assert.equal(getVolume(), 0.25);
  await act(async () => { seen[0].setEnabled(true); seen[0].setVolume(2); });
  assert.equal(seen[1].enabled, true); assert.equal(seen[1].volume, 1);
  assert.deepEqual(JSON.parse(dom.localStorage.getItem('bloxwap:sfx')!), { enabled: true, volume: 1 });
  await act(async () => { seen[0].setVolume(NaN); seen[0].setVolume(1); });
  assert.equal(getVolume(), 1);
  const event = (key: string | null, newValue: string | null) => dom.dispatchEvent(new dom.StorageEvent('storage', asReal({ key, newValue })));
  await act(async () => { event('other', '{"enabled":false,"volume":0}'); });
  assert.equal(isEnabled(), true);
  await act(async () => { event('bloxwap:sfx', '{"enabled":false,"volume":-1}'); });
  assert.equal(isEnabled(), false); assert.equal(getVolume(), 0);
  await act(async () => { event(null, null); });
  assert.equal(isEnabled(), true); assert.equal(getVolume(), 1);
  for (const value of ['{', '{}', '{"enabled":"no","volume":1}', '{"enabled":true,"volume":"bad"}', '{"enabled":true,"volume":1e999}']) {
    await act(async () => { event('bloxwap:sfx', value); });
    assert.equal(getVolume(), 1);
  }
});

test('provider overrides persisted settings and restores them on unmount', async () => {
  setup();
  let seen!: SoundPreference;
  function Preference() { seen = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(SoundProvider, { enabled: false, volume: 0.3 }, createElement(Preference))));
  assert.equal(seen.enabled, false); assert.equal(seen.volume, 0.3);
  assert.equal(isEnabled(), false); assert.equal(getVolume(), 0.3);
  await act(async () => { seen.setVolume(0.8); });
  assert.equal(seen.volume, 0.3); assert.equal(getVolume(), 0.3);
  await act(async () => root!.render(createElement(SoundProvider, null, createElement(Preference))));
  assert.equal(getVolume(), 0.8);
  await act(async () => root!.render(null));
  assert.equal(getVolume(), 0.8);
});

test('provider keeps memoized consumers stable across parent renders and updates once per preference change', async () => {
  setup();
  let seen!: SoundPreference;
  let renders = 0;
  const Preference = memo(function Preference() { renders++; seen = useSoundPreference(); return null; });
  function Parent({ enabled, volume }: { enabled?: boolean; volume?: number }) {
    return createElement(SoundProvider, { enabled, volume }, createElement(Preference));
  }
  await act(async () => root!.render(createElement(Parent)));
  const initial = seen;
  const mounted = renders;
  for (let i = 0; i < 10; i++) {
    await act(async () => root!.render(createElement(Parent)));
  }
  assert.equal(renders, mounted);
  assert.equal(seen, initial);

  async function change(update: () => void) {
    const before = renders;
    await act(async () => { update(); });
    assert.equal(renders, before + 1);
  }
  await change(() => seen.setEnabled(false));
  assert.equal(seen.enabled, false);
  await change(() => seen.setVolume(0.4));
  assert.equal(seen.volume, 0.4);
  await change(() => seen.setCategoryVolume('controls', 0.2));
  assert.equal(seen.categoryVolumes?.controls, 0.2);
  await change(() => root!.render(createElement(Parent, { enabled: true })));
  assert.equal(seen.enabled, true);
  await change(() => root!.render(createElement(Parent, { enabled: true, volume: 0.7 })));
  assert.equal(seen.volume, 0.7);
  await change(() => root!.render(createElement(Parent)));
  assert.equal(seen.enabled, false);
  assert.equal(seen.volume, 0.4);

  const before = renders;
  await act(async () => {
    seen.setEnabled(false); seen.setVolume(0.4); seen.setCategoryVolume('controls', 0.2);
  });
  assert.equal(renders, before);
});

test('preferences without a provider retain identity until the store changes', async () => {
  setup();
  let seen!: SoundPreference;
  function Preference() { seen = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(Preference)));
  const initial = seen;
  await act(async () => root!.render(createElement(Preference)));
  assert.equal(seen, initial);
  await act(async () => { seen.setVolume(0.5); });
  assert.notEqual(seen, initial);
  assert.equal(seen.volume, 0.5);
  assert.equal(seen.setVolume, initial.setVolume);
});

test('unavailable storage does not break effects or preference changes', async () => {
  setup();
  globals.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  let seen!: SoundPreference;
  function Preference() { seen = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(Preference)));
  await act(async () => { seen.setEnabled(false); seen.setVolume(0.4); });
  assert.equal(isEnabled(), false); assert.equal(getVolume(), 0.4);
});

test('binding cleans up on options changes and unmount, and useSound plays', async () => {
  setup();
  function Control({ keyboard, hoverInterval }: { keyboard?: boolean; hoverInterval?: number }) {
    const ref = useRef<HTMLElement | null>(null);
    useBindSounds(ref, { keyboard, hoverInterval });
    const trigger = useSound('success', { minInterval: 0 });
    return createElement('button', { ref, 'data-sound-press': '', onClick: () => trigger({ volume: 0.5 }) }, 'Play');
  }
  await preload(['success', 'press']);
  await act(async () => root!.render(createElement(Control)));
  const button = dom.document.querySelector('button')!;
  await act(async () => { button.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0 })); button.click(); });
  assert.ok(FakeAudioContext.instances.at(-1)!.of('source').length >= 2);
  await act(async () => root!.render(createElement(Control, { keyboard: false, hoverInterval: 20 })));
  await act(async () => root!.render(createElement(Control, { keyboard: false, hoverInterval: 20 })));
  await act(async () => root!.render(createElement(Control, { keyboard: false, hoverInterval: 30 })));
  const context = FakeAudioContext.instances.at(-1)!;
  const before = context.of('source').length;
  await act(async () => root!.render(null));
  button.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  assert.equal(context.of('source').length, before);
  function NoElement() { const ref = useRef<HTMLElement | null>(null); useBindSounds(ref); return null; }
  await act(async () => root!.render(createElement(NoElement)));
});


test('binding follows elements that mount later and removes listeners from swapped or hidden elements', async (t) => {
  setup();
  await unlock(); await preload(['press']);
  const added = t.mock.method(dom.HTMLElement.prototype, 'addEventListener');
  const removed = t.mock.method(dom.HTMLElement.prototype, 'removeEventListener');
  function Control({ id }: { id: string | null }) {
    const ref = useRef<HTMLElement | null>(null);
    useBindSounds(ref);
    return id === null ? null : createElement('button', { key: id, ref, 'data-sound-press': '' }, id);
  }
  const render = async (id: string | null) => { await act(async () => root!.render(createElement(Control, { id }))); };
  await render(null);
  await render(null);
  await render('first');
  const first = dom.document.querySelector('button')!;
  const context = FakeAudioContext.instances.at(-1)!;
  const before = context.of('source').length;
  first.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  assert.equal(context.of('source').length, before + 1, 'late-mounted element plays');
  await render('second');
  const second = dom.document.querySelector('button')!;
  assert.notEqual(second, first);
  const assertRemoved = (element: typeof first) => {
    const listeners = added.mock.calls.filter(call => call.this === element && call.arguments[2] === true);
    assert.equal(listeners.length, 10);
    for (const call of listeners) assert.ok(removed.mock.calls.some(removal => removal.this === element && removal.arguments[0] === call.arguments[0] && removal.arguments[1] === call.arguments[1]), 'old listener removed');
  };
  assertRemoved(first);
  const swapped = context.of('source').length;
  first.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  assert.equal(context.of('source').length, swapped);
  assert.equal(added.mock.calls.filter(call => call.this === second && call.arguments[2] === true).length, 10, 'replacement element bound');
  await render(null);
  assertRemoved(second);
});

test('binding moves on a direct element swap', async (t) => {
  setup();
  const removed = t.mock.method(dom.HTMLElement.prototype, 'removeEventListener');
  function Control({ id }: { id: number }) {
    const ref = useRef<HTMLElement | null>(null);
    useBindSounds(ref);
    return createElement('button', { ref, key: id });
  }
  await act(async () => root!.render(createElement(Control, { id: 0 })));
  const first = dom.document.querySelector('button')!;
  await act(async () => root!.render(createElement(Control, { id: 1 })));
  assert.equal(removed.mock.calls.filter(call => call.this === first).length, 10, 'swapped element listeners removed');
});

test('StrictMode leaves one binding and unrelated renders do not rebind; option changes do', async (t) => {
  setup();
  const added = t.mock.method(dom.HTMLElement.prototype, 'addEventListener');
  const removed = t.mock.method(dom.HTMLElement.prototype, 'removeEventListener');
  function Control({ keyboard, hoverInterval }: { keyboard?: boolean; hoverInterval?: number }) {
    const ref = useRef<HTMLElement | null>(null);
    useBindSounds(ref, { keyboard, hoverInterval });
    return createElement('button', { ref });
  }
  const render = async (options = {}) => { await act(async () => root!.render(createElement(StrictMode, null, createElement(Control, options)))); };
  await render();
  const button = dom.document.querySelector('button')!;
  const additions = () => added.mock.calls.filter(call => call.this === button && call.arguments[2] === true).length;
  const removals = () => removed.mock.calls.filter(call => call.this === button).length;
  assert.equal(additions(), 20);
  assert.equal(removals(), 10);
  await render();
  assert.equal(additions(), 20);
  assert.equal(removals(), 10);
  await render({ hoverInterval: 20 });
  assert.equal(additions(), 30);
  assert.equal(removals(), 20);
  await render({ keyboard: false, hoverInterval: 20 });
  assert.equal(additions(), 40);
  assert.equal(removals(), 30);
  await act(async () => root!.render(null));
  assert.equal(removals(), additions());
});


test('useSound keeps inline options stable and plays with changed field values', async () => {
  setup();
  await unlock(); await preload(['tick']);
  let trigger!: ReturnType<typeof useSound>;
  function Control({ volume }: { volume: number }) {
    trigger = useSound('tick', { volume, minInterval: 0 });
    return null;
  }
  await act(async () => root!.render(createElement(Control, { volume: 0.5 })));
  const initial = trigger;
  await act(async () => root!.render(createElement(Control, { volume: 0.5 })));
  assert.equal(trigger, initial);
  await act(async () => root!.render(createElement(Control, { volume: 0.25 })));
  assert.notEqual(trigger, initial);
  trigger();
  assert.equal(FakeAudioContext.instances.at(-1)!.of('gain').at(-1)!.gain.value, 0.25);
  trigger({ volume: 0.75 });
  assert.equal(FakeAudioContext.instances.at(-1)!.of('gain').at(-1)!.gain.value, 0.75);
});

test('useSoundHandler keeps a stable handler with no options across renders', async () => {
  setup();
  let trigger!: ReturnType<typeof useSoundHandler>;
  let sound!: ReturnType<typeof useSound>;
  let actions = 0;
  const handler = () => { actions++; };
  function Control() { trigger = useSoundHandler('tick', handler); sound = useSound('tick'); return null; }
  await act(async () => root!.render(createElement(Control)));
  const initial = trigger;
  const initialSound = sound;
  await act(async () => root!.render(createElement(Control)));
  assert.equal(trigger, initial);
  assert.equal(sound, initialSound);
  trigger(asReal({ defaultPrevented: true }));
  assert.equal(actions, 1);
});

test('useSoundHandler keeps inline options stable and uses changed playback and suppression fields', async () => {
  setup();
  await unlock(); await preload(['tick']);
  let trigger!: ReturnType<typeof useSoundHandler>;
  function Control({ volume, disabled = false }: { volume: number; disabled?: boolean }) {
    trigger = useSoundHandler('tick', undefined, { volume, disabled, minInterval: 0 });
    return null;
  }
  const button = dom.document.createElement('button');
  const event = asReal<Parameters<typeof trigger>[0]>({ target: button, currentTarget: button, defaultPrevented: false });
  await act(async () => root!.render(createElement(Control, { volume: 0.5 })));
  const initial = trigger;
  await act(async () => root!.render(createElement(Control, { volume: 0.5 })));
  assert.equal(trigger, initial);
  await act(async () => root!.render(createElement(Control, { volume: 0.25 })));
  assert.notEqual(trigger, initial);
  trigger(event);
  const context = FakeAudioContext.instances.at(-1)!;
  assert.equal(context.of('gain').at(-1)!.gain.value, 0.25);
  const changed = trigger;
  const before = context.of('source').length;
  await act(async () => root!.render(createElement(Control, { volume: 0.25, disabled: true })));
  assert.notEqual(trigger, changed);
  trigger(event);
  assert.equal(context.of('source').length, before);
});

test('category preferences migrate, persist, synchronize and restore policy overrides', async () => {
  setup();
  dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: true, volume: 0.6, categoryVolumes: { controls: 0.2, money: -1, hover: 4, feedback: 'bad', alien: 1 } }));
  let seen!: SoundPreference;
  function Preference() { seen = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(SoundProvider, { unlockOnInteraction: false }, createElement(Preference))));
  assert.equal(getVolume({ category: 'controls' }), 0.2);
  assert.equal(getVolume({ category: 'money' }), 0);
  assert.equal(getVolume({ category: 'hover' }), 1);
  assert.equal(getVolume({ category: 'feedback' }), 1);
  await act(async () => { seen.setCategoryVolume('feedback', 0.4); seen.setCategoryVolume('controls', NaN); seen.setCategoryVolume('alien' as 'hover', 0.2); });
  assert.equal(getVolume({ category: 'feedback' }), 0.4);
  assert.equal(JSON.parse(dom.localStorage.getItem('bloxwap:sfx')!).categoryVolumes.feedback, 0.4);
  assert.equal(getOutput(), null);
});

test('provider unlock only accepts trusted interactions and removes capture listeners', async (t) => {
  setup();
  const added = t.mock.method(dom.document, 'addEventListener');
  const removed = t.mock.method(dom.document, 'removeEventListener');
  await act(async () => root!.render(createElement(SoundProvider)));
  const calls = added.mock.calls.filter(call => ['pointerdown', 'keydown'].includes(String(call.arguments[0])));
  assert.ok(calls.length >= 2);
  const listener = calls.at(-1)!.arguments[1] as unknown as (event: { isTrusted: boolean }) => void;
  listener({ isTrusted: false }); assert.equal(getOutput(), null);
  await act(async () => listener({ isTrusted: true })); assert.ok(getOutput());
  await act(async () => root!.render(createElement(SoundProvider, { volume: 0 })));
  assert.equal(removed.mock.calls.filter(call => ['pointerdown', 'keydown'].includes(String(call.arguments[0]))).length, calls.length);
  await act(async () => root!.render(createElement(SoundProvider, { enabled: false })));
  assert.equal(added.mock.calls.filter(call => ['pointerdown', 'keydown'].includes(String(call.arguments[0]))).length, calls.length);
});

test('composed handler preserves actions, cancellation and nested controls; semantic outcomes are quiet', async () => {
  setup();
  await unlock(); await preload(['tick', 'toggle', 'success', 'error']);
  let trigger!: (event: any) => void;
  let semantic!: () => void;
  let actions = 0;
  const button = dom.document.createElement('button');
  const span = dom.document.createElement('span'); button.append(span);
  const nested = dom.document.createElement('button'); button.append(nested);
  function Control({ handler, options, intent = 'activate', reduced = false }: any) {
    trigger = useSoundHandler('tick', handler, options);
    semantic = useSemanticSound(intent, reduced);
    return null;
  }
  const host = () => { actions++; };
  const event = (target: typeof button | typeof span = button, prevented = false) => ({ target, currentTarget: button, defaultPrevented: prevented });
  const count = () => FakeAudioContext.instances.at(-1)!.of('source').length;
  await act(async () => root!.render(createElement(Control)));
  let before = count(); trigger(event()); assert.equal(count(), before + 1);
  await act(async () => root!.render(createElement(Control, { handler: host, options: { minInterval: 0 } })));
  before = count(); trigger(event(span)); assert.equal(count(), before + 1); assert.equal(actions, 1);
  before = count(); trigger(event(nested)); trigger(event(button, true)); assert.equal(count(), before); assert.equal(actions, 3);
  for (const flag of ['disabled', 'busy', 'suppressed']) {
    await act(async () => root!.render(createElement(Control, { handler: host, options: { [flag]: true } })));
    before = count(); trigger(event()); assert.equal(count(), before);
  }
  await act(async () => root!.render(createElement(Control, { handler: (e: any) => { e.defaultPrevented = true; } })));
  before = count(); trigger(event()); assert.equal(count(), before);
  await act(async () => root!.render(createElement(SoundProvider, { enabled: false }, createElement(Control))));
  before = count(); trigger(event()); semantic(); assert.equal(count(), before);
  await act(async () => root!.render(createElement(SoundProvider, { volume: 0 }, createElement(Control))));
  before = count(); trigger(event()); semantic(); assert.equal(count(), before);
  for (const intent of ['press', 'activate', 'release', 'cancel', 'selection', 'toggle', 'disclosure', 'success', 'warning', 'error', 'notification']) {
    await act(async () => root!.render(createElement(SoundProvider, { volume: 1, enabled: true }, createElement(Control, { intent, reduced: true }))));
    semantic();
  }
  await act(async () => root!.render(createElement(SoundProvider, { volume: 1, enabled: true }, createElement(Control, { intent: 'error' })))); semantic();
  assert.ok(FakeAudioContext.instances.at(-1)!.of('gain').some(node => node.gain.value === 0.5));
});

test('providers retain ownership until the last owner unmounts and imperative writes synchronize', async () => {
  setup();
  let seen!: SoundPreference;
  function Consumer() { seen = useSoundPreference(); return null; }
  function Owners({ second }: { second: boolean }) {
    return createElement('div', null,
      createElement(SoundProvider, { key: 'first', enabled: false, volume: 0.4 }, createElement(Consumer)),
      second ? createElement(SoundProvider, { key: 'second', enabled: false, volume: 0.2 }) : null);
  }
  await act(async () => root!.render(createElement(Owners, { second: true })));
  assert.equal(isEnabled(), false); assert.equal(seen.volume, 0.2);
  await act(async () => { setVolume(0.7); setEnabled(true); });
  assert.equal(getVolume(), 0.2); assert.equal(seen.enabled, false);
  await act(async () => root!.render(createElement(Owners, { second: false })));
  assert.equal(isEnabled(), false); assert.equal(seen.volume, 0.4);
  await act(async () => root!.render(createElement(Consumer)));
  assert.equal(seen.enabled, true); assert.equal(seen.volume, 0.7);
  assert.equal(JSON.parse(dom.localStorage.getItem('bloxwap:sfx')!).volume, 0.7);
});

test('binding follows a conditionally mounted or replaced ref target', async () => {
  setup();
  function Control({ show, identity }: { show: boolean; identity: string }) {
    const ref = useRef<HTMLElement | null>(null);
    useBindSounds(ref);
    return show ? createElement('button', { key: identity, ref, 'data-sound-press': '' }, identity) : null;
  }
  await act(async () => root!.render(createElement(Control, { show: false, identity: 'first' })));
  await act(async () => root!.render(createElement(Control, { show: true, identity: 'first' })));
  const first = dom.document.querySelector('button')!;
  const down = () => new dom.PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' });
  first.dispatchEvent(down());
  assert.equal(FakeAudioContext.instances.length, 1);
  const ctx = FakeAudioContext.instances[0]!;
  await act(async () => root!.render(createElement(Control, { show: true, identity: 'second' })));
  const before = ctx.nodes.length;
  first.dispatchEvent(down());
  assert.equal(ctx.nodes.length, before, 'old element was unbound');
  dom.document.querySelector('button')!.dispatchEvent(down());
  assert.ok(ctx.nodes.length > before);
});

test('composed handlers accept a tab child while suppressing a nested actionable control', async () => {
  setup(); await unlock(); await preload(['tick']);
  let trigger!: (event: { target: Element; currentTarget: Element; defaultPrevented: boolean }) => void;
  function Control() { trigger = useSoundHandler('tick', undefined, { minInterval: 0 }); return null; }
  await act(async () => root!.render(createElement(Control)));
  const tab = dom.document.createElement('div'); tab.setAttribute('role', 'tab');
  const text = dom.document.createElement('span'); tab.append(text);
  const nested = dom.document.createElement('span'); nested.setAttribute('role', 'checkbox'); tab.append(nested);
  const ctx = FakeAudioContext.instances[0]!;
  const event = (target: unknown) => asReal<{ target: Element; currentTarget: Element; defaultPrevented: boolean }>({ target, currentTarget: tab, defaultPrevented: false });
  const before = ctx.of('source').length;
  trigger(event(text)); trigger(event(nested));
  assert.equal(ctx.of('source').length, before + 1);
});

test('sessionStorage events cannot overwrite sound preferences', async () => {
  setup();
  function Consumer() { useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(Consumer)));
  const event = (storageArea: unknown) => dom.dispatchEvent(new dom.StorageEvent('storage', asReal({
    key: 'bloxwap:sfx', newValue: '{"enabled":false,"volume":0.4}', storageArea,
  })));
  await act(async () => { event(dom.sessionStorage); });
  assert.equal(isEnabled(), true);
  await act(async () => { event(dom.localStorage); });
  assert.equal(isEnabled(), false);
});

for (const [input, expected] of [[5, 1], [-1, 0], [NaN, 0.4], [Infinity, 0.4], ['bad', 0.4]] as const) {
  test(`provider normalizes volume ${input} to ${expected}`, async () => {
    setup();
    dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: false, volume: 0.4 }));
    let seen!: SoundPreference;
    function Preference() { seen = useSoundPreference(); return null; }
    await act(async () => root!.render(createElement(SoundProvider, { volume: input as number }, createElement(Preference))));
    assert.equal(seen.volume, expected);
    assert.equal(seen.volume, getVolume());
  });
}

test('provider rejects non-boolean enabled overrides', async () => {
  setup();
  dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: false, volume: 0.4 }));
  let seen!: SoundPreference;
  function Preference() { seen = useSoundPreference(); return null; }
  await act(async () => root!.render(createElement(SoundProvider, { enabled: 'no' as unknown as boolean }, createElement(Preference))));
  assert.equal(seen.enabled, false);
  assert.equal(seen.enabled, isEnabled());
});

test('nested providers warn once in development and stay silent in production or without process', async (t) => {
  setup();
  const warn = t.mock.method(console, 'warn', () => {});
  const original = process.env.NODE_ENV;
  const nodeProcess = process;
  const tree = () => createElement(StrictMode, null, createElement(SoundProvider, null, createElement(SoundProvider)));
  try {
    process.env.NODE_ENV = 'production';
    await act(async () => root!.render(tree()));
    assert.equal(warn.mock.callCount(), 0);
    await act(async () => root!.render(null));
    globals.process = undefined;
    await act(async () => root!.render(tree()));
    assert.equal(warn.mock.callCount(), 0);
    await act(async () => root!.render(null));
    globals.process = nodeProcess;
    process.env.NODE_ENV = 'development';
    await act(async () => root!.render(tree()));
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0].arguments[0]), /only one.*provider.*own.*engine/i);
    await act(async () => root!.render(null));
    await act(async () => root!.render(tree()));
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    globals.process = nodeProcess;
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
});

test('nested provider restores the latest enclosing policy on unmount', async () => {
  setup();
  dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: true, volume: 0.9, categoryVolumes: { controls: 0.2 } }));
  const tree = (inner: boolean, volume = 0.3) => createElement(SoundProvider, { enabled: false, volume }, inner ? createElement(SoundProvider, { enabled: true, volume: 0.8 }) : null);
  await act(async () => root!.render(tree(true)));
  assert.equal(isEnabled(), false);
  await act(async () => root!.render(tree(true, 0.5)));
  await act(async () => setVolume(0.7, { category: 'controls' }));
  await act(async () => root!.render(tree(false, 0.5)));
  assert.equal(isEnabled(), false);
  assert.equal(getVolume(), 0.5);
  assert.equal(getVolume({ category: 'controls' }), 0.7);
  await act(async () => root!.render(null));
  assert.equal(isEnabled(), true);
  assert.equal(getVolume(), 0.9);
});

test('provider reapplication preserves imperative category volume', async () => {
  setup();
  dom.localStorage.setItem('bloxwap:sfx', JSON.stringify({ enabled: true, volume: 1, categoryVolumes: { controls: 0.2 } }));
  await act(async () => root!.render(createElement(SoundProvider)));
  await act(async () => setVolume(0.7, { category: 'controls' }));
  assert.equal(getVolume({ category: 'controls' }), 0.7);
  await act(async () => root!.render(createElement(SoundProvider, { volume: 0.5 })));
  assert.equal(getVolume({ category: 'controls' }), 0.7);
});

test('volume changes neither churn provider unlock listeners nor re-render handler/semantic consumers', async (t) => {
  setup();
  const added = t.mock.method(dom.document, 'addEventListener');
  const removed = t.mock.method(dom.document, 'removeEventListener');
  let renders = 0;
  let handle!: ReturnType<typeof useSoundHandler>;
  let semantic!: ReturnType<typeof useSemanticSound>;
  const Consumer = memo(function Consumer() {
    renders++;
    handle = useSoundHandler('tick');
    semantic = useSemanticSound('success');
    return null;
  });
  await act(async () => root!.render(createElement(SoundProvider, null, createElement(Consumer))));
  const initialRenders = renders;
  const initialHandle = handle;
  const initialSemantic = semantic;
  const unlockCalls = (mock: typeof added) => mock.mock.calls.filter(call => ['pointerdown', 'keydown'].includes(String(call.arguments[0]))).length;
  const beforeAdd = unlockCalls(added);
  const beforeRemove = unlockCalls(removed);
  await act(async () => { setVolume(0.75); });
  await act(async () => { setVolume(0.5); });
  await act(async () => { setVolume(0.25, { category: 'controls' }); });
  assert.equal(unlockCalls(added), beforeAdd, 'continuous non-zero volume changes do not reattach unlock listeners');
  assert.equal(unlockCalls(removed), beforeRemove, 'continuous non-zero volume changes do not detach unlock listeners');
  await act(async () => { setEnabled(false); });
  await act(async () => { setEnabled(true); });
  assert.equal(renders, initialRenders, 'handler and semantic consumers do not re-render on preference changes');
  assert.equal(handle, initialHandle, 'useSoundHandler identity stays stable across preference changes');
  assert.equal(semantic, initialSemantic, 'useSemanticSound identity stays stable across preference changes');
  assert.equal(unlockCalls(added), beforeAdd + 2);
  assert.equal(unlockCalls(removed), beforeRemove + 2);
});

test('SoundProvider cleans up document unlock listeners on unmount, detaches after unlock, and ref-counts shared providers', async (t) => {
  setup();
  const added = t.mock.method(dom.document, 'addEventListener');
  const removed = t.mock.method(dom.document, 'removeEventListener');
  const unlockCalls = (mock: typeof added) => mock.mock.calls.filter(call => ['pointerdown', 'keydown'].includes(String(call.arguments[0])) && call.arguments[2] === true);

  // 1. Multiple providers share one listener pair; listeners stay until the last provider unmounts.
  await act(async () => root!.render(createElement('div', null, createElement(SoundProvider, { key: 'a' }), createElement(SoundProvider, { key: 'b' }))));
  assert.equal(unlockCalls(added).length, 2, 'two providers attach only one capture listener pair');
  assert.equal(unlockCalls(removed).length, 0);
  await act(async () => root!.render(createElement('div', null, createElement(SoundProvider, { key: 'a' }))));
  assert.equal(unlockCalls(removed).length, 0, 'unmounting one provider keeps listeners while another remains');
  await act(async () => root!.render(null));
  assert.equal(unlockCalls(removed).length, 2, 'unmounting the last provider cleans up document capture listeners');

  // 2. Failed unlock keeps listeners attached until a subsequent gesture succeeds, then detaches immediately.
  FakeAudioContext.next = { throws: true };
  await act(async () => root!.render(createElement(SoundProvider)));
  assert.equal(unlockCalls(added).length, 4);
  const listener = unlockCalls(added).at(-1)!.arguments[1] as unknown as (event: { isTrusted: boolean }) => void;
  await act(async () => { listener({ isTrusted: true }); });
  assert.equal(getOutput(), null);
  assert.equal(unlockCalls(removed).length, 2, 'failed unlock leaves listeners attached for retry');
  FakeAudioContext.next = {};
  await act(async () => { listener({ isTrusted: true }); });
  assert.ok(getOutput(), 'retry unlocks audio');
  assert.equal(unlockCalls(removed).length, 4, 'successful unlock immediately detaches document capture listeners');
  await act(async () => root!.render(null));
  assert.equal(unlockCalls(removed).length, 4, 'unmount after unlock does not double-remove listeners');
});

test('useSoundPreference shares one object reference across consumers for the same snapshot and useSound without options plays', async () => {
  setup();
  await unlock(); await preload(['tick']);
  const seen: SoundPreference[] = [];
  let trigger!: ReturnType<typeof useSound>;
  function Consumer({ index }: { index: number }) {
    seen[index] = useSoundPreference();
    if (index === 0) trigger = useSound('tick');
    return null;
  }
  await act(async () => root!.render(createElement('div', null, createElement(Consumer, { index: 0 }), createElement(Consumer, { index: 1 }))));
  assert.equal(seen[0], seen[1], 'consumers share one cached SoundPreference per Preference snapshot');
  const before = FakeAudioContext.instances.at(-1)!.of('source').length;
  trigger();
  assert.equal(FakeAudioContext.instances.at(-1)!.of('source').length, before + 1);
});

test('hooks and storage listener tolerate null options, non-Node currentTarget, unknown semantic intents and SecurityError storage getters', async () => {
  setup();
  await unlock(); await preload(['tick']);
  let handler!: ReturnType<typeof useSoundHandler>;
  let trigger!: () => void;
  let unknownSemantic!: () => void;
  let nonStringSemantic!: () => void;
  function Guarded() {
    const ref = useRef<HTMLElement | null>(null);
    useSoundPreference();
    useBindSounds(ref, null as never);
    trigger = useSound('tick', null as never);
    handler = useSoundHandler('tick', undefined, null as never);
    unknownSemantic = useSemanticSound('unknown-intent' as never);
    nonStringSemantic = useSemanticSound(Object.create(null) as never);
    return createElement('button', { ref, 'data-sound-press': '' }, 'Go');
  }

  const savedStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('The operation is insecure.', 'SecurityError'); },
  });
  try {
    await act(async () => root!.render(createElement(SoundProvider, null, createElement(Guarded))));
    const button = dom.document.querySelector('button')!;
    const ctx = FakeAudioContext.instances.at(-1)!;
    const before = ctx.of('source').length;

    assert.doesNotThrow(() => trigger());
    assert.equal(ctx.of('source').length, before + 1);

    assert.doesNotThrow(() => handler(null as never));
    assert.doesNotThrow(() => handler({ defaultPrevented: false, target: button, currentTarget: null }));
    assert.doesNotThrow(() => handler({ defaultPrevented: false, target: button, currentTarget: dom }));
    assert.equal(ctx.of('source').length, before + 3);

    assert.doesNotThrow(() => unknownSemantic());
    assert.doesNotThrow(() => nonStringSemantic());
    assert.equal(ctx.of('source').length, before + 3);

    let storageError: unknown = null;
    const onError = asReal<Parameters<typeof dom.addEventListener>[1]>((e: { error?: unknown }) => { storageError = e.error ?? e; });
    dom.addEventListener('error', onError);
    const ev = new dom.StorageEvent('storage', { key: 'bloxwap:sfx', newValue: '{"enabled":false,"volume":0.5}' });
    Object.defineProperty(ev, 'storageArea', { value: {} });
    dom.dispatchEvent(ev);
    dom.removeEventListener('error', onError);
    assert.equal(storageError, null);
  } finally {
    if (savedStorage) Object.defineProperty(globalThis, 'localStorage', savedStorage);
    else delete globals.localStorage;
  }
});
