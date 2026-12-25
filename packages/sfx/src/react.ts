'use client';
import { useEffect, useRef, type RefObject } from 'react';
import { bind, type BindOptions } from './bind.js';
import { categories, type SoundCategory, type SoundName } from './catalog.js';
import { play, unlock, type PlayOptions } from './engine.js';
import { defaults, getSavedPreference, restorePreference, subscribeSavedPreference, type Preference } from './preferences.js';
import {
  EMPTY, renderOwnershipProvider, usePreferenceValue, useSemanticSoundWith, useSoundHandlerWith, useSoundWith,
  type SoundEvent, type SoundHandlerOptions, type SoundPreference, type SoundProviderProps,
} from './react-shared.js';
import type { FeedbackIntent } from './semantic.js';

export type { SoundPreference, SoundProviderProps, SoundHandlerOptions, SoundEvent } from './react-shared.js';

const STORAGE_KEY = 'bloxwap:sfx';
const CONTROLS = 'button,a,input,select,textarea,summary,[contenteditable="true"],[role="button"],[role="switch"],[role="tab"],[role="checkbox"],[role="radio"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="combobox"],[role="slider"],[role="spinbutton"]';

function read(value: string | null): Preference {
  try {
    const data = JSON.parse(value ?? 'null');
    if (typeof data?.enabled === 'boolean' && typeof data.volume === 'number' && Number.isFinite(data.volume)) {
      const categoryVolumes: Partial<Record<SoundCategory, number>> = {};
      for (const category of categories) {
        const entry = data.categoryVolumes?.[category];
        if (typeof entry === 'number' && Number.isFinite(entry)) categoryVolumes[category] = Math.min(1, Math.max(0, entry));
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
  void unlock().then((running) => { if (running) detachUnlock(); });
};
const registerUnlock = (): (() => void) => {
  if (unlockUsers++ === 0) {
    unlockAttached = true;
    document.addEventListener('pointerdown', onInteraction, true);
    document.addEventListener('keydown', onInteraction, true);
  }
  return () => { if (--unlockUsers === 0) detachUnlock(); };
};

function useWebProvider({ unlockOnInteraction = true }: SoundProviderProps): void {
  const preference = useSoundPreference();
  const shouldUnlock = unlockOnInteraction && preference.enabled && preference.volume > 0;
  useEffect(() => { if (shouldUnlock) return registerUnlock(); }, [shouldUnlock]);
}

function isNestedControl(event: SoundEvent): boolean {
  if (event.target === event.currentTarget) return false;
  const target = event.target as Element | null;
  const host = event.currentTarget as Element | null;
  const control = target?.closest?.(CONTROLS);
  return Boolean(control && control !== host && typeof host?.contains === 'function' && host.contains(control));
}

export function useSoundPreference(): SoundPreference {
  const value = usePreferenceValue();
  useEffect(() => persist(), []);
  return value;
}

export function SoundProvider(props: SoundProviderProps) {
  return renderOwnershipProvider(props, useWebProvider);
}

export function useBindSounds(ref: RefObject<HTMLElement | null>, options?: BindOptions): void {
  const opts: BindOptions = options ?? EMPTY;
  const binding = useRef<{ element: HTMLElement; keyboard: boolean | undefined; hoverInterval: number | undefined; unbind(): void } | null>(null);
  useEffect(() => {
    const previous = binding.current;
    if (previous && previous.element === ref.current && previous.keyboard === opts.keyboard && previous.hoverInterval === opts.hoverInterval) return;
    previous?.unbind();
    binding.current = ref.current ? { element: ref.current, keyboard: opts.keyboard, hoverInterval: opts.hoverInterval, unbind: bind(ref.current, opts) } : null;
  });
  useEffect(() => () => { binding.current?.unbind(); binding.current = null; }, []);
}

export function useSound(name: SoundName, options?: PlayOptions): (overrides?: PlayOptions) => void {
  return useSoundWith(play, name, options);
}

export function useSoundHandler<E extends SoundEvent>(
  name: SoundName,
  handler?: (event: E) => void,
  options?: SoundHandlerOptions,
): (event: E) => void {
  return useSoundHandlerWith(play, name, handler, options, isNestedControl);
}

export function useSemanticSound(intent: FeedbackIntent, reducedMotion = false): () => void {
  return useSemanticSoundWith(play, intent, reducedMotion);
}
