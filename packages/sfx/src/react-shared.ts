'use client';
import { createContext, createElement, useCallback, useContext, useEffect, useRef, useSyncExternalStore, type Context, type ReactNode } from 'react';
import type { SoundCategory, SoundName } from './catalog.js';
import type { PlayOptions } from './engine.js';
import { defaults, getPreference, overridePreference, setEnabled, setVolume, subscribePreference, type Preference } from './preferences.js';
import { semanticPresets, type FeedbackIntent } from './semantic.js';

declare const process: { env: { NODE_ENV?: string } };
export const EMPTY = /*#__PURE__*/ Object.freeze({});
const getServerPreference = (): Preference => defaults;

export interface SoundPreference extends Preference {
  setEnabled(enabled: boolean): void;
  setVolume(volume: number): void;
  setCategoryVolume(category: SoundCategory, volume: number): void;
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

const settings = {
  setEnabled,
  setVolume: (volume: number): void => setVolume(volume),
  setCategoryVolume: (category: SoundCategory, volume: number): void => setVolume(volume, { category }),
};
const preferenceCache = /*#__PURE__*/ new WeakMap<Preference, SoundPreference>();

function wrapPreference(value: Preference): SoundPreference {
  let wrapped = preferenceCache.get(value);
  if (!wrapped) {
    wrapped = { ...value, ...settings };
    preferenceCache.set(value, wrapped);
  }
  return wrapped;
}

export function usePreferenceValue(): SoundPreference {
  return wrapPreference(useSyncExternalStore(subscribePreference, getPreference, getServerPreference));
}

let ownershipContext: Context<boolean> | undefined;
let warned = false;

export function renderOwnershipProvider(props: SoundProviderProps, useExtra?: (props: SoundProviderProps) => void) {
  const { children, enabled, volume } = props;
  const OwnershipContext = (ownershipContext ??= createContext(false));
  const owner = useRef<object | null>(null);
  owner.current ??= {};
  const nested = useContext(OwnershipContext);
  useExtra?.(props);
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
  return createElement(OwnershipContext.Provider, { value: true }, children);
}

export function useSoundWith(
  play: (name: SoundName, options?: PlayOptions) => void,
  name: SoundName,
  options?: PlayOptions,
): (overrides?: PlayOptions) => void {
  const opts: PlayOptions = options ?? EMPTY;
  return useCallback(
    (overrides?: PlayOptions) => play(name, overrides ? { ...opts, ...overrides } : opts === EMPTY ? undefined : opts),
    [name, opts.volume, opts.rate, opts.pan, opts.delay, opts.category, opts.minInterval, opts.force, opts.signal],
  );
}

export function useSoundHandlerWith<E extends SoundEvent>(
  play: (name: SoundName, options?: PlayOptions) => void,
  name: SoundName,
  handler?: (event: E) => void,
  options?: SoundHandlerOptions,
  ignore?: (event: SoundEvent) => boolean,
): (event: E) => void {
  const opts: SoundHandlerOptions = options ?? EMPTY;
  return useCallback((event: E) => {
    handler?.(event);
    const preference = getPreference();
    if (!event || event.defaultPrevented || opts.disabled || opts.busy || opts.suppressed || !preference.enabled || preference.volume <= 0) return;
    if (ignore?.(event)) return;
    play(name, opts === EMPTY ? undefined : opts);
  }, [name, handler, opts.volume, opts.rate, opts.pan, opts.delay, opts.category, opts.minInterval, opts.force, opts.signal, opts.disabled, opts.busy, opts.suppressed]);
}

export function useSemanticSoundWith(
  play: (name: SoundName, options?: PlayOptions) => void,
  intent: FeedbackIntent,
  reducedMotion = false,
): () => void {
  return useCallback(() => {
    const preset = typeof intent === 'string' && Object.hasOwn(semanticPresets, intent) ? semanticPresets[intent] : undefined;
    const preference = getPreference();
    if (preset?.sound && preference.enabled && preference.volume > 0) play(preset.sound, { minInterval: preset.cooldown, volume: reducedMotion ? 0.5 : 1 });
  }, [intent, reducedMotion]);
}
