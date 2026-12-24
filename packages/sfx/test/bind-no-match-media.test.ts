// Runs in its own process: the hover media query is cached on first use, so a page without
// matchMedia needs a fresh module instance.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { FakeAudioContext, asReal, globals, installAudio, setActivation } from './fake-audio.ts';

const dom = new Window();
globals.document = dom.document;
delete globals.matchMedia;
installAudio({ offline: false });
setActivation(true);

const { bind, dispose } = await import('../dist/index.js');
// The fake clock never advances, so the live voice's cleanup timer would keep re-arming without dispose().
afterEach(() => dispose());

test('hover sounds play where matchMedia is unavailable', () => {
  const root = document.createElement('div');
  root.innerHTML = '<a data-sound-hover="tick">x</a>';
  document.body.append(root);
  const unbind = bind(root);
  try {
    root.firstElementChild!.dispatchEvent(asReal<Event>(new dom.PointerEvent('pointerenter', { pointerType: 'mouse' })));
    assert.deepEqual(FakeAudioContext.instances[0].of('oscillator').map((node) => node.frequency.events[0][1]), [2600]);
  } finally {
    unbind();
  }
});
