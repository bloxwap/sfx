'use client';
import { createContext, createElement, useContext, useCallback, useEffect, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import type { BindOptions } from './bind.js';
import type { PlayOptions } from './engine.js';
import { categories, type SoundCategory, type SoundName } from './recipes.js';
import { semanticPresets, type FeedbackIntent } from './semantic.js';
import { defaults, getPreference, getSavedPreference, restorePreference, subscribePreference, subscribeSavedPreference, overridePreference, setEnabled, setVolume, type Preference } from './preferences.js';

const STORAGE_KEY = 'bloxwap:sfx';
declare const process: { env: { NODE_ENV?: string } };
const EMPTY = Object.freeze({});
const getServerPreference = (): Preference => defaults;
export interface SoundPreference extends Preference {
  setEnabled(enabled: boolean): void;
  setVolume(volume: number): void;
  setCategoryVolume(category: SoundCategory, volume: number): void;
}
function read(value: string | null): Preference {
  try {
    const data = JSON.parse(value ?? 'null');
    if (typeof data?.enabled === 'boolean' && typeof data.volume === 'number' && Number.isFinite(data.volume)) {
      const categoryVolumes: Partial<Record<SoundCategory, number>> = {};
      for (const category of categories) {
        const value = data.categoryVolumes?.[category];
        if (typeof value === 'number' && Number.isFinite(value)) categoryVolumes[category] = Math.min(1, Math.max(0, value));
      }
      return { enabled: data.enabled, volume: Math.min(1, Math.max(0, data.volume)), ...(Object.keys(categoryVolumes).length ? { categoryVolumes } : {}) };
    }
  } catch { /* corrupted or inaccessible storage keeps the defaults */ }
  return defaults;
}


let persistenceUsers = 0;
let disconnectPersistence: () => void;
/** Hydrate once per mounted app, then keep both imperative and React writes in the same store. */
function persist(): () => void {
  if (persistenceUsers++ === 0) {
    try { restorePreference(read(localStorage.getItem(STORAGE_KEY))); } catch { /* storage is optional */ }
    let reading = false;
    const onStorage = (event: StorageEvent): void => {
      try {
        if (event.storageArea && event.storageArea !== localStorage) return;
      } catch { return; }
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      reading = true;
      try { restorePreference(read(event.newValue)); } finally { reading = false; }
    };
    const unsubscribe = subscribeSavedPreference(() => {
      if (!reading) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(getSavedPreference())); } catch { /* private browsing */ } }
    });
    window.addEventListener('storage', onStorage);
    disconnectPersistence = () => { unsubscribe(); window.removeEventListener('storage', onStorage); };
  }
  return () => { if (--persistenceUsers === 0) disconnectPersistence(); };
}
const settings = {
  setEnabled,
  setVolume: (volume: number): void => setVolume(volume),
  setCategoryVolume: (category: SoundCategory, volume: number): void => setVolume(volume, { category }),
};
const preferenceCache = new WeakMap<Preference, SoundPreference>();
function wrapPreference(value: Preference): SoundPreference {
  let wrapped = preferenceCache.get(value);
  if (!wrapped) {
    wrapped = { ...value, ...settings };
    preferenceCache.set(value, wrapped);
  }
  return wrapped;
}
export interface SoundProviderProps {
  children?: ReactNode;
  /** Overrides saved preferences while mounted. Later mounted providers have precedence. */
  enabled?: boolean;
  volume?: number;
  unlockOnInteraction?: boolean;
}
export interface SoundHandlerOptions extends PlayOptions { disabled?: boolean; busy?: boolean; suppressed?: boolean }
export interface SoundEvent { defaultPrevented: boolean; target: unknown; currentTarget: unknown }
const CONTROLS = 'button,a,input,select,textarea,summary,[contenteditable="true"],[role="button"],[role="switch"],[role="tab"],[role="checkbox"],[role="radio"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="combobox"],[role="slider"],[role="spinbutton"]';
type Backend = Pick<typeof import('./index.js'), 'play' | 'unlock' | 'bind'>;

/** Both entry points share preference policy; only their playback and environment adapters differ. */
export function createBindings(engine: Backend, web: boolean) {
  const OwnershipContext = createContext(false);
  let warned = false;
  let unlockUsers = 0;
  let unlockAttached = false;
  const detachUnlock = (): void => {
    if (!unlockAttached) return;
    unlockAttached = false;
    document.removeEventListener('pointerdown', onInteraction, true);
    document.removeEventListener('keydown', onInteraction, true);
  };
  const onInteraction = (event: Event): void => {
    if (!event.isTrusted) return;
    void engine.unlock().then((running) => { if (running) detachUnlock(); });
  };
  const registerUnlock = (): (() => void) => {
    if (unlockUsers++ === 0) {
      unlockAttached = true;
      document.addEventListener('pointerdown', onInteraction, true);
      document.addEventListener('keydown', onInteraction, true);
    }
    return () => { if (--unlockUsers === 0) detachUnlock(); };
  };
  function useSoundPreference(): SoundPreference {
    const value = useSyncExternalStore(subscribePreference, getPreference, getServerPreference);
    useEffect(() => { if (web) return persist(); }, []);
    return wrapPreference(value);
  }
  function SoundProvider({ children, enabled, volume, unlockOnInteraction = true }: SoundProviderProps) {
    const owner = useRef<object | null>(null);
    owner.current ??= {};
    const nested = useContext(OwnershipContext);
    const preference = useSoundPreference();
    useEffect(() => {
      if (typeof process !== 'undefined' && process.env.NODE_ENV !== 'production' && nested && !warned) {
        warned = true;
        console.warn('Only one SoundProvider should own the engine.');
      }
    }, [nested]);
    useEffect(() => {
      overridePreference(owner.current!, { ...(enabled === undefined ? {} : { enabled }), ...(volume === undefined ? {} : { volume }) });
    }, [enabled, volume]);
    useEffect(() => { const token = owner.current!; return () => overridePreference(token, null); }, []);
    const shouldUnlock = web && unlockOnInteraction && preference.enabled && preference.volume > 0;
    useEffect(() => { if (shouldUnlock) return registerUnlock(); }, [shouldUnlock]);
    return createElement(OwnershipContext.Provider, { value: true }, children);
  }
  function useBindSounds(ref: RefObject<HTMLElement | null>, options?: BindOptions): void {
    const opts: BindOptions = options ?? EMPTY;
    const binding = useRef<{ element: HTMLElement; keyboard: boolean | undefined; hoverInterval: number | undefined; unbind(): void } | null>(null);
    useEffect(() => {
      const previous = binding.current;
      if (previous && previous.element === ref.current && previous.keyboard === opts.keyboard && previous.hoverInterval === opts.hoverInterval) return;
      previous?.unbind();
      binding.current = ref.current ? { element: ref.current, keyboard: opts.keyboard, hoverInterval: opts.hoverInterval, unbind: engine.bind(ref.current, opts) } : null;
    });
    useEffect(() => () => { binding.current?.unbind(); binding.current = null; }, []);
  }
  function useSound(name: SoundName, options?: PlayOptions): (overrides?: PlayOptions) => void {
    const opts: PlayOptions = options ?? EMPTY;
    return useCallback((overrides?: PlayOptions) => engine.play(name, overrides ? { ...opts, ...overrides } : opts === EMPTY ? undefined : opts), [name, opts.volume, opts.rate, opts.pan, opts.delay, opts.category, opts.minInterval, opts.force, opts.signal]);
  }
  function useSoundHandler<E extends SoundEvent>(name: SoundName, handler?: (event: E) => void, options?: SoundHandlerOptions): (event: E) => void {
    const opts: SoundHandlerOptions = options ?? EMPTY;
    return useCallback((event: E) => {
      handler?.(event);
      const preference = getPreference();
      if (!event || event.defaultPrevented || opts.disabled || opts.busy || opts.suppressed || !preference.enabled || preference.volume <= 0) return;
      if (web && event.target !== event.currentTarget) {
        const target = event.target as Element | null;
        const host = event.currentTarget as Element | null;
        const control = target?.closest?.(CONTROLS);
        if (control && control !== host && typeof host?.contains === 'function' && host.contains(control)) return;
      }
      engine.play(name, opts === EMPTY ? undefined : opts);
    }, [name, handler, opts.volume, opts.rate, opts.pan, opts.delay, opts.category, opts.minInterval, opts.force, opts.signal, opts.disabled, opts.busy, opts.suppressed]);
  }
  function useSemanticSound(intent: FeedbackIntent, reducedMotion = false): () => void {
    return useCallback(() => {
      const preset = typeof intent === 'string' && Object.hasOwn(semanticPresets, intent) ? semanticPresets[intent] : undefined;
      const preference = getPreference();
      if (preset?.sound && preference.enabled && preference.volume > 0) engine.play(preset.sound, { minInterval: preset.cooldown, volume: reducedMotion ? 0.5 : 1 });
    }, [intent, reducedMotion]);
  }
  return { SoundProvider, useSoundPreference, useBindSounds, useSound, useSoundHandler, useSemanticSound };
}
