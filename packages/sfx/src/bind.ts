import { now, play, unlock } from './engine.js';
import { isSound, type SoundName } from './catalog.js';

/** Options for {@link bind}. */
export interface BindOptions {
  /** Map Enter/Space key down/up on press/release elements to their sounds. Default true. */
  keyboard?: boolean;
  /** Milliseconds between hover sounds, shared by every bound root. Default 150. */
  hoverInterval?: number;
}

type Kind = 'hover' | 'press' | 'release' | 'toggle';

const ATTR: Record<Kind, string> = {
  hover: 'data-sound-hover',
  press: 'data-sound-press',
  release: 'data-sound-release',
  toggle: 'data-sound-toggle',
};
const SELECTOR: Record<Kind, string> = {
  hover: `[${ATTR.hover}]`,
  press: `[${ATTR.press}]`,
  release: `[${ATTR.release}]`,
  toggle: `[${ATTR.toggle}]`,
};
const FALLBACK: Record<Kind, SoundName> = { hover: 'chime', press: 'press', release: 'release', toggle: 'toggle' };
const INERT = ':disabled, [aria-disabled="true"], [inert]';

/** An event already turned into a sound by one root is ignored by every other root it reaches. */
const handled = /*#__PURE__*/ new WeakSet<Event>();
const bound = /*#__PURE__*/ new WeakMap<Node, (options: BindOptions) => () => void>();
let lastHover = -Infinity;
let finePointer: MediaQueryList | null | undefined;

function hasFinePointer(): boolean {
  if (finePointer === undefined) {
    // Cached: a MediaQueryList's `matches` stays live, so it is parsed once, not per event.
    finePointer = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  }
  return finePointer ? finePointer.matches : true;
}

const isElement = (value: unknown): value is Element =>
  typeof value === 'object' && value !== null && (value as Node).nodeType === 1 && typeof (value as Element).closest === 'function';

/** The nearest element (target or ancestor) inside `root` carrying the attribute for `kind`. */
function carrier(root: Node, event: Event, kind: Kind): Element | null {
  const target = event.target;
  if (!isElement(target)) return null;
  const element = target.closest(SELECTOR[kind]);
  if (!element || !root.contains(element) || target.closest(INERT)) return null;
  return element;
}

function sound(element: Element, kind: Kind): SoundName {
  const value = element.getAttribute(ATTR[kind]);
  return isSound(value) ? value : FALLBACK[kind];
}

function fire(event: Event, element: Element, kind: Kind): void {
  handled.add(event);
  play(sound(element, kind));
}

const resolveHoverInterval = (interval: unknown): number =>
  Number.isFinite(interval) && (interval as number) >= 0 ? interval as number : 150;

/**
 * Plays sounds for every `data-sound-hover`, `-press`, `-release` and `-toggle` element under `root`
 * (default: the document), including elements added later. Uses one delegated capture listener per
 * event type, and unlocks audio on the first pointer or key press. Binding the same root again is a
 * shared subscription. Each caller must release its own subscription. The latest subscriber owns options.
 */
export function bind(root?: ParentNode | null, options: BindOptions = {}): () => void {
  const target = (root ?? (typeof document === 'undefined' ? null : document)) as (Node & EventTarget) | null;
  if (!target || typeof target.addEventListener !== 'function' || typeof target.contains !== 'function') return () => {};
  const existing = bound.get(target);
  if (existing) return existing(options);

  const owners = new Map<object, BindOptions>();
  let current = options;
  let hoverInterval = 150;
  const held = new Map<string, Element>();
  const reset = () => held.clear();

  const onEnter = (event: Event) => {
    if (handled.has(event)) return;
    const pointer = event as PointerEvent;
    if (pointer.pointerType !== 'mouse' || !hasFinePointer()) return;
    const t = now();
    if (t - lastHover < hoverInterval) return;
    const element = carrier(target, event, 'hover');
    if (!element) return;
    // Moving between an element's own children is not a new hover.
    const from = pointer.relatedTarget as Node | null;
    if (from && typeof from === 'object' && typeof from.nodeType === 'number' && element.contains(from)) return;
    lastHover = t;
    fire(event, element, 'hover');
  };

  const onPointer = (kind: 'press' | 'release') => (event: Event) => {
    if (handled.has(event)) return;
    // Primary button only: no sounds for right-click menus or middle-click.
    const button = (event as PointerEvent).button;
    if (button !== undefined && button > 0) return;
    const element = carrier(target, event, kind);
    if (element) fire(event, element, kind);
  };
  const onDown = onPointer('press');
  const onUp = onPointer('release');

  const onClick = (event: Event) => {
    if (handled.has(event)) return;
    const element = carrier(target, event, 'toggle');
    if (element) fire(event, element, 'toggle');
  };

  const onKey = (event: Event) => {
    if (handled.has(event) || current.keyboard === false) return;
    const key = event as KeyboardEvent;
    if (key.key !== 'Enter' && key.key !== ' ') return;
    const down = event.type === 'keydown';
    if (down && key.repeat) return;
    const pressed = held.get(key.key);
    if (!down) held.delete(key.key);
    const element = carrier(target, event, down ? 'press' : 'release');
    if (!element) return;
    if (down) held.set(key.key, element);
    else if (pressed !== element) return;
    fire(event, element, down ? 'press' : 'release');
  };

  // Resume audio inside the first gesture, so the first real sound is not delayed.
  const onGesture = () => {
    void unlock().then((running) => {
      if (running) {
        target.removeEventListener('pointerdown', onGesture, true);
        target.removeEventListener('keydown', onGesture, true);
      }
    });
  };

  const listeners: [string, (event: Event) => void][] = [
    ['pointerdown', onGesture],
    ['keydown', onGesture],
    ['pointerenter', onEnter],
    ['pointerdown', onDown],
    ['pointerup', onUp],
    ['click', onClick],
    ['keydown', onKey],
    ['keyup', onKey],
    ['focusout', reset],
    ['pointercancel', reset],
  ];
  for (const [type, listener] of listeners) target.addEventListener(type, listener, true);

  const win = target.ownerDocument?.defaultView ?? (target as Document).defaultView;
  win?.addEventListener('blur', reset);
  const acquire = (next: BindOptions): (() => void) => {
    const owner = {};
    const copy = { ...next };
    owners.set(owner, copy);
    current = copy;
    hoverInterval = resolveHoverInterval(copy.hoverInterval);
    return () => {
      if (!owners.delete(owner)) return;
      reset();
      if (owners.size) {
        current = [...owners.values()].at(-1)!;
        hoverInterval = resolveHoverInterval(current.hoverInterval);
        return;
      }
      bound.delete(target);
      for (const [type, listener] of listeners) target.removeEventListener(type, listener, true);
      win?.removeEventListener('blur', reset);
    };
  };
  bound.set(target, acquire);
  return acquire(options);
}
