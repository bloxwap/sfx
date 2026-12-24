/**
 * Sound catalog metadata, types, and custom recipe registry.
 * Kept separate from the synthesis table in recipes.ts so React Native and metadata-only consumers
 * never bundle Web Audio oscillator/noise definitions.
 */

/** Oscillator shapes a tone layer can use. */
export type Waveform = 'sine' | 'triangle' | 'sawtooth' | 'square';
/** Biquad responses a noise layer can use. */
export type NoiseFilter = 'lowpass' | 'bandpass' | 'highpass';

interface LayerTiming {
  /** Start offset from the trigger, in seconds. */
  readonly at: number;
  /** Seconds from silence to `peak` (exponential). */
  readonly attack: number;
  /** Seconds to hold the peak before decay. Defaults to zero. */
  readonly hold?: number;
  /** Seconds from `peak` back to silence (exponential). */
  readonly decay: number;
  /** Linear envelope peak, before the recipe level. */
  readonly peak: number;
  /** Stereo position from -1 (left) to 1 (right). Omitted means centered. */
  readonly pan?: number;
}

/** An oscillator layer, optionally gliding exponentially from `freq` to `to`. */
export interface ToneLayer extends LayerTiming {
  readonly wave: Waveform;
  readonly freq: number;
  readonly to?: number;
  /** Glide duration in seconds; defaults to the envelope length. */
  readonly glide?: number;
  /** Static detune in cents. */
  readonly detune?: number;
}

/** A white-noise layer through one biquad filter. */
export interface NoiseLayer extends LayerTiming {
  readonly noise: NoiseFilter;
  readonly freq: number;
  readonly q?: number;
}

export type Layer = ToneLayer | NoiseLayer;

/** A lowpassed feedback delay that trails the dry sound. */
export interface Echo {
  readonly delay: number;
  readonly feedback: number;
  readonly wet: number;
  readonly lowpass: number;
}

export interface Recipe {
  /** Output level applied to the summed layers (and fed to the echo). */
  readonly level: number;
  readonly layers: readonly Layer[];
  readonly echo?: Echo;
}

/** Every built-in sound name. */
export type BuiltinSoundName =
  | 'chime' | 'sparkle' | 'droplet' | 'bloom' | 'whisper'
  | 'tick' | 'press' | 'release' | 'toggle' | 'success'
  | 'error' | 'page' | 'loading' | 'ready' | 'payout'
  | 'deposit' | 'pluck' | 'notification' | 'loss'
  | 'block-break' | 'money-machine' | 'opening-bell' | 'coin-stack';
/** Built-in or user-defined name; use isSound() to validate strings at runtime. */
export type SoundName = BuiltinSoundName | (string & {});

export const WAVES: readonly Waveform[] = ['sine', 'triangle', 'sawtooth', 'square'];
export const FILTERS: readonly NoiseFilter[] = ['lowpass', 'bandpass', 'highpass'];

/** Seconds from the trigger until the last layer's envelope ends. */
export function sourceEnd(recipe: Recipe): number {
  let end = 0;
  for (const layer of recipe.layers) end = Math.max(end, layer.at + layer.attack + (layer.hold ?? 0) + layer.decay);
  return end;
}

/** Seconds of echo after the dry sound, until repeats fall below -60 dB. */
export function echoTail(recipe: Recipe): number {
  const e = recipe.echo;
  if (!e || e.wet === 0) return 0;
  if (e.feedback <= 0 || e.feedback >= 1) return e.delay;
  return e.delay * (1 + Math.ceil(Math.log(0.001) / Math.log(e.feedback)));
}

export const categories = /*#__PURE__*/ Object.freeze(['hover', 'controls', 'feedback', 'money'] as const);
export type SoundCategory = typeof categories[number];

/** Default groups match the documentation sound board. Custom sounds default to feedback. */
export const soundCategories: Readonly<Partial<Record<SoundName, SoundCategory>>> = /*#__PURE__*/ Object.freeze({
  chime: 'hover',
  sparkle: 'hover',
  droplet: 'hover',
  bloom: 'hover',
  whisper: 'hover',
  tick: 'controls',
  press: 'controls',
  release: 'controls',
  toggle: 'controls',
  success: 'feedback',
  error: 'feedback',
  page: 'controls',
  loading: 'feedback',
  ready: 'feedback',
  payout: 'money',
  deposit: 'money',
  pluck: 'money',
  notification: 'feedback',
  loss: 'money',
  'block-break': 'feedback',
  'money-machine': 'money',
  'opening-bell': 'money',
  'coin-stack': 'money',
});

/** All sound names in catalog order. */
export const sounds: readonly BuiltinSoundName[] = /*#__PURE__*/ Object.freeze(
  /*#__PURE__*/ Object.keys(soundCategories) as BuiltinSoundName[],
);

export const custom = /*#__PURE__*/ new Map<string, Recipe>();
export const recipeListeners = /*#__PURE__*/ new Set<(name: SoundName) => void>();

/** Internal cache invalidation shared by every registration entry point. */
export function observeRecipes(listener: (name: SoundName) => void): void {
  recipeListeners.add(listener);
}

/** True when `value` names a built-in or registered sound (own keys only, so `"toString"` is rejected). */
export function isSound(value: unknown): value is SoundName {
  return typeof value === 'string' && (Object.hasOwn(soundCategories, value) || custom.has(value));
}

export function isCategory(value: unknown): value is SoundCategory {
  return typeof value === 'string' && (categories as readonly string[]).includes(value);
}

export function categoryOf(name: SoundName): SoundCategory {
  return typeof name === 'string' && Object.hasOwn(soundCategories, name) ? soundCategories[name]! : 'feedback';
}
