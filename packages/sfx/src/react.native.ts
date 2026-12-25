'use client';
import type { RefObject } from 'react';
import type { BindOptions } from './bind.js';
import type { SoundName } from './catalog.js';
import type { PlayOptions } from './engine.js';
import { play } from './native-engine.js';
import {
  renderOwnershipProvider, usePreferenceValue, useSemanticSoundWith, useSoundHandlerWith, useSoundWith,
  type SoundEvent, type SoundHandlerOptions, type SoundProviderProps,
} from './react-shared.js';
import type { FeedbackIntent } from './semantic.js';

export type { SoundPreference, SoundProviderProps, SoundHandlerOptions, SoundEvent } from './react-shared.js';
export { usePreferenceValue as useSoundPreference };

export function SoundProvider(props: SoundProviderProps) {
  return renderOwnershipProvider(props);
}

export const useBindSounds: (ref: RefObject<HTMLElement | null>, options?: BindOptions) => void = () => {};

export function useSound(name: SoundName, options?: PlayOptions): (overrides?: PlayOptions) => void {
  return useSoundWith(play, name, options);
}

export function useSoundHandler<E extends SoundEvent>(
  name: SoundName,
  handler?: (event: E) => void,
  options?: SoundHandlerOptions,
): (event: E) => void {
  return useSoundHandlerWith(play, name, handler, options);
}

export function useSemanticSound(intent: FeedbackIntent, reducedMotion = false): () => void {
  return useSemanticSoundWith(play, intent, reducedMotion);
}
