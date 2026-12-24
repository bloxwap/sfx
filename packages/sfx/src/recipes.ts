/**
 * The sound catalog as plain data. Each recipe is a list of layers — band-limited oscillators or
 * filtered noise — shaped by an exponential attack/decay envelope, plus an optional filtered echo.
 * The engine renders a recipe once to a buffer, so this table is read at render time, never per play.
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

const freeze = Object.freeze;
const hasOwn = Object.hasOwn;

const WAVES: readonly Waveform[] = ['sine', 'triangle', 'sawtooth', 'square'];
const FILTERS: readonly NoiseFilter[] = ['lowpass', 'bandpass', 'highpass'];

export const categories = freeze(['hover', 'controls', 'feedback', 'money'] as const);
export type SoundCategory = typeof categories[number];

type LayerTuple = readonly [
  kind: number, freq: number, at: number, attack: number, decay: number, peak: number,
  ...(number | undefined)[],
];
type RepeatTuple = readonly [offsets: readonly number[], layers: readonly LayerTuple[]];
type EchoTuple = readonly [delay: number, feedback: number, wet: number, lowpass: number];
type RecipeTuple = readonly [
  name: BuiltinSoundName, category: number, level: number,
  layers: readonly (LayerTuple | RepeatTuple)[], echo?: EchoTuple,
];

const TONE_KEYS = ['to', 'glide', 'detune', 'pan', 'hold'] as const;
const NOISE_KEYS = ['q', 'pan', 'hold'] as const;

/**
 * Compact catalog table expanded once into frozen Recipe objects (exact property order preserved):
 * `[name, categoryIndex, level, layers, echo?]`
 * Layer tuple: tone `[0..3, freq, at, attack, decay, peak, to?, glide?, detune?, pan?, hold?]`
 *              noise `[4..6, freq, at, attack, decay, peak, q?, pan?, hold?]`
 * Repeated sections use `[offsets, layers]`.
 */
const TABLE: readonly RecipeTuple[] = [
  // A soft rising fifth, C6 → G6, with a light echo. The default sound.
  ['chime', 0, 1.75, [[0, 1046.5, 0, 0.006, 0.22, 0.09], [0, 1568, 0.09, 0.006, 0.26, 0.08]], [0.12, 0.25, 0.18, 4000]],
  // A quick A-major arpeggio, 45 ms apart.
  ['sparkle', 0, 2.9, [[0, 1760, 0, 0.003, 0.09, 0.045], [0, 2217, 0.045, 0.003, 0.09, 0.04], [0, 2637, 0.09, 0.003, 0.1, 0.038], [0, 3520, 0.135, 0.003, 0.12, 0.032]], [0.07, 0.35, 0.22, 6000]],
  // One falling sine, like a drop of water.
  ['droplet', 0, 1.85, [[0, 1200, 0, 0.004, 0.2, 0.075, 550, 0.14]], [0.09, 0.2, 0.15, 3000]],
  // A slow two-sine swell; the 12-cent detune beats gently.
  ['bloom', 0, 1.3, [[0, 528, 0, 0.06, 0.32, 0.06], [0, 528, 0, 0.06, 0.34, 0.05, , , 12]], [0.15, 0.2, 0.12, 2500]],
  // A breathy swell of dark noise, for dense lists.
  ['whisper', 0, 3.75, [[4, 1200, 0, 0.04, 0.16, 0.05, 0.7]]],
  // A crisp band of noise with a tiny high ping.
  ['tick', 1, 2.5, [[5, 5400, 0, 0.001, 0.018, 0.14, 1.8], [0, 2600, 0, 0.001, 0.012, 0.018]]],
  // A muted knock: a key bottoming out.
  ['press', 1, 3.2, [[5, 1700, 0, 0.001, 0.02, 0.13, 1.4]]],
  // A brighter, springier tick: the key coming back up.
  ['release', 1, 2.75, [[5, 4600, 0, 0.001, 0.016, 0.12, 1.8], [0, 3200, 0.006, 0.001, 0.05, 0.02]]],
  // A low click, then a higher clack 24 ms later.
  ['toggle', 1, 3.3, [[5, 2200, 0, 0.001, 0.016, 0.12, 1.6], [5, 3800, 0.024, 0.001, 0.02, 0.1, 1.6]]],
  // A warm rising A-major triad.
  ['success', 2, 2.4, [[0, 880, 0, 0.004, 0.09, 0.06], [0, 1108.73, 0.06, 0.004, 0.1, 0.06], [0, 1318.51, 0.12, 0.004, 0.18, 0.07]], [0.1, 0.22, 0.16, 4500]],
  // A low knock, then a falling major third (A4 → F4).
  ['error', 2, 4.1, [[5, 850, 0, 0.001, 0.035, 0.13, 1.1], [1, 440, 0.025, 0.004, 0.09, 0.045], [1, 349.23, 0.1, 0.004, 0.14, 0.04]]],
  // A papery flick, a brighter swish, and a glass tick.
  ['page', 1, 2.4, [[4, 1800, 0, 0.006, 0.08, 0.11, 0.7], [5, 4200, 0.04, 0.004, 0.065, 0.08, 1.2], [0, 2400, 0.075, 0.002, 0.045, 0.02]]],
  // An unresolved lift: a sine rising a fifth over a breath of noise.
  ['loading', 2, 2.1, [[4, 1400, 0, 0.035, 0.14, 0.035, 0.6], [0, 420, 0, 0.025, 0.18, 0.05, 630, 0.18]], [0.11, 0.18, 0.12, 2800]],
  // A focus tick opening into an E5 + B5 fifth.
  ['ready', 2, 2.6, [[5, 3200, 0, 0.001, 0.018, 0.1, 1.7], [0, 659.25, 0.025, 0.012, 0.2, 0.05], [0, 987.77, 0.025, 0.012, 0.22, 0.035]], [0.13, 0.2, 0.13, 3600]],
  // A two-stage coin: a metallic body, then a stronger strike an octave up 125 ms later.
  ['payout', 3, 0.68, [[0, 1168.75, 0, 0.008, 1.15, 0.1], [0, 2337.5, 0.125, 0.004, 0.575, 0.49], [2, 580, 0, 0.001, 0.055, 0.14, 1168.75, 0.018, , -0.82], [2, 580, 0.00085, 0.001, 0.055, 0.12, 1168.75, 0.018, , 0.82], [2, 1160, 0.125, 0.0005, 0.0275, 0.4, 2337.5, 0.009, , -0.24], [0, 6240, 0, 0.001, 0.065, 0.025, , , , 0.3], [0, 15082, 0, 0.001, 0.065, 0.004, , , , -0.42], [0, 12480, 0.125, 0.0005, 0.0325, 0.055, , , , -0.26], [0, 17836, 0.125, 0.0005, 0.032, 0.01, , , , 0.38], [5, 3205, 0, 0.001, 0.05, 0.22, 0.9, 0.78], [6, 5200, 0, 0.001, 0.035, 0.12, , -0.76], [5, 6410, 0.125, 0.0005, 0.032, 0.18, 1.1, -0.55], [6, 10400, 0.125, 0.0005, 0.018, 0.2, , 0.68], [0, 25, 0, 0.07, 0.55, 0.027, , , , 0.62], [0, 50, 0.125, 0.035, 0.275, 0.09, , , , -0.68], [0, 69, 0.125, 0.02, 0.28, 0.025, , , , 0.52]]],
  // A wide metallic credit shimmer from paired left/right noise resonators.
  ['deposit', 3, 0.63, [[6, 5200, 0, 0.014, 0.11, 0.28, , -0.78], [6, 6000, 0.012, 0.014, 0.12, 0.34, , 0.8], [5, 9100, 0, 0.014, 0.3, 0.18, 4.2, -0.38], [5, 9115, 0.0012, 0.016, 0.34, 0.24, 4.8, 0.68], [5, 6460, 0, 0.016, 0.22, 0.12, 3.5, -0.64], [5, 6507, 0.0018, 0.018, 0.23, 0.14, 3.8, 0.52], [5, 12700, 0, 0.012, 0.11, 0.14, 3.5, 0.25], [5, 14420, 0, 0.014, 0.34, 0.14, 4, -0.72], [5, 14870, 0.012, 0.014, 0.39, 0.16, 3.5, 0.74], [0, 12850, 0, 0.012, 0.09, 0.025, 9112, 0.018, , 0.2], [0, 15050, 0.01, 0.014, 0.16, 0.015, 14420, 0.025, , -0.18], [5, 2600, 0, 0.015, 0.14, 0.04, 1.8, -0.1], [0, 257, 0, 0.016, 0.13, 0.005, , , , -0.45], [0, 437, 0, 0.018, 0.11, 0.004, , , , 0.38]]],
  // A snappy pluck: a square wave dropping an octave, C5 → C4, with odd partials.
  ['pluck', 3, 0.62, [[5, 1500, 0, 0.0095, 0.002, 0.012, 1.1, -0.12], [3, 523.25, 0.011, 0.0012, 0.017, 0.46, 261.63, 0.0082, , -0.04], [0, 1569.75, 0.011, 0.0007, 0.006, 0.28, 784.88, 0.0082, , -0.1], [0, 2616.25, 0.011, 0.0006, 0.005, 0.16, 1308.15, 0.0082, , -0.08], [5, 5350, 0.011, 0.0005, 0.006, 0.2, 3.2, -0.18], [5, 9000, 0.0105, 0.0004, 0.004, 0.1, 1.1, -0.32], [6, 12000, 0.0105, 0.0003, 0.003, 0.035, , -0.46], [5, 1750, 0.012, 0.0005, 0.012, 0.08, 1, 0.08]]],
  // A physical bell: a stereo pre-touch, a broadband strike, and a 12 Hz beating tail.
  ['notification', 2, 0.62, [[5, 2300, 0, 0.0105, 0.006, 0.07, 1.1, -0.75], [5, 5500, 0, 0.0108, 0.006, 0.055, 1.4, 0.75], [2, 440, 0.011, 0.00035, 0.006, 0.62, 880, 0.0012], [0, 880, 0.011, 0.00045, 0.055, 0.24], [5, 1900, 0.011, 0.00035, 0.011, 0.11, 1], [6, 7000, 0.011, 0.0003, 0.007, 0.055], [0, 873, 0.011, 0.0007, 0.78, 0.085, , , , -0.58], [0, 885, 0.0116, 0.0007, 0.8, 0.085, , , , 0.58], [0, 1184, 0.0115, 0.0007, 0.42, 0.014, , , , 0.32], [0, 3485, 0.011, 0.0005, 0.19, 0.075, , , , -0.6], [0, 3575, 0.01135, 0.0005, 0.2, 0.08, , , , 0.62], [0, 6764, 0.011, 0.0004, 0.23, 0.022, , , , 0.72], [0, 8853, 0.011, 0.00035, 0.11, 0.008, , , , -0.65], [0, 11287, 0.0114, 0.00035, 0.17, 0.009, , , , 0.7]]],
  // A heavy two-stage fall; the second stage lands 125 ms later and harder.
  ['loss', 3, 0.54, [[0, 260, 0, 0.0105, 0.18, 0.48, 52, 0.06], [2, 800, 0, 0.0105, 0.085, 0.17, 200, 0.03], [0, 200, 0, 0.0105, 0.115, 0.06], [5, 3200, 0, 0.01, 0.026, 0.055, 1, -0.58], [6, 7600, 0, 0.011, 0.022, 0.04, , 0.58], [0, 400, 0.125, 0.0105, 0.34, 0.68, 52, 0.07], [2, 600, 0.125, 0.0105, 0.13, 0.22, 147, 0.035], [0, 147, 0.125, 0.0105, 0.17, 0.08], [5, 2700, 0.125, 0.0105, 0.05, 0.09, 1, -0.68], [5, 6700, 0.1265, 0.0105, 0.045, 0.07, 1.2, 0.7], [6, 10500, 0.125, 0.01, 0.028, 0.035, , -0.42]]],
  // The block cracks on contact. Smaller chips scatter outward at uneven intervals.
  ['block-break', 2, 1.6, [[1, 315, 0, 0.0008, 0.054, 0.16, 128, 0.023], [5, 1850, 0, 0.0005, 0.038, 0.24, 0.85], [6, 4700, 0.002, 0.0005, 0.012, 0.115, 0.7], [5, 960, 0.013, 0.0007, 0.026, 0.15, 1.15, -0.18], [5, 2700, 0.032, 0.0006, 0.024, 0.15, 1.3, 0.35], [1, 1160, 0.032, 0.0007, 0.018, 0.045, , , , 0.35], [5, 3650, 0.064, 0.0005, 0.019, 0.12, 1.5, -0.56], [5, 4900, 0.105, 0.0005, 0.016, 0.08, 1.3, 0.64], [0, 3380, 0.105, 0.0008, 0.05, 0.028, , , , 0.64]]],
  // Six 25 ms paper flicks, spaced 35 ms apart, fill the 200 ms count; then a steady sine fades in and out.
  ['money-machine', 3, 1.55, [[[0, 0.035, 0.07, 0.105, 0.14, 0.175], [[5, 1460, 0, 0.002, 0.013, 0.15, 0.85, , 0.007], [5, 3340, 0.005, 0.001, 0.019, 0.19, 0.75]]], [0, 2923, 0.223, 0.012, 0.03, 0.098, , , , , 0.306]]],
  // Three strikes on a small brass bell, 240 ms apart; every partial completes whole cycles between strikes.
  ['opening-bell', 3, 0.5, [[[0, 0.24, 0.48], [[5, 5200, 0, 0.0006, 0.02, 0.2, 1], [0, 4512.5, 0, 0.0006, 1, 0.2, , , , -0.5], [0, 4520.83, 0, 0.0006, 1, 0.24, , , , 0.5], [0, 5825, 0, 0.0006, 0.4, 0.2, , , , 0.5], [0, 3325, 0, 0.0006, 0.4, 0.15, , , , -0.5], [0, 2250, 0, 0.02, 1, 0.1], [0, 1287.5, 0, 0.02, 1, 0.1]]]]],
  // Five coins stack onto a desk (78, 68, 62 and 72 ms apart): a sub-ms metal click, crisp flat-disc clack,
  // high-Q modal resonators and slightly detuned flexural modes (7.2 / 12.45 / 16.4 kHz), with varied edge-to-flat
  // slaps and grounded base weight. The unclamped top coin rings with 12-cent split-mode shimmer and rocks to rest.
  ['coin-stack', 3, 1.1, [[[0, 0.078, 0.146, 0.208, 0.28], [[6, 6400, 0, 2e-4, 0.003, 0.24], [5, 3200, 0, 2e-4, 0.006, 0.22, 2], [5, 1850, 0, 2e-4, 0.005, 0.11, 1.8], [5, 7200, 0, 2e-4, 0.11, 0.44, 52, -0.08], [5, 12450, 0, 2e-4, 0.09, 0.36, 52, 0.08]]], [[0.011, 0.092, 0.218, 0.293], [[6, 7000, 0, 2e-4, 0.0025, 0.12, , 0.04], [5, 3700, 0, 2e-4, 0.005, 0.11, 2.3, -0.04]]], [5, 700, 0, 2e-4, 0.01, 0.15, 1.2], [[0.078, 0.28], [[5, 700, 0, 2e-4, 0.01, 0.07, 1.2]]], [0, 7200, 0, 2e-4, 0.1, 0.042, , , -22, 0.08], [0, 12450, 0, 2e-4, 0.07, 0.035, , , -22, -0.08], [0, 7200, 0.078, 2e-4, 0.1, 0.042, , , -55, -0.08], [0, 12450, 0.078, 2e-4, 0.07, 0.035, , , -55, 0.08], [0, 7200, 0.146, 2e-4, 0.1, 0.042, , , 28, 0.08], [0, 12450, 0.146, 2e-4, 0.07, 0.035, , , 28, -0.08], [0, 7200, 0.208, 2e-4, 0.1, 0.042, , , -34, -0.08], [0, 12450, 0.208, 2e-4, 0.07, 0.035, , , -34, 0.08], [5, 7200, 0.28, 2e-4, 0.21, 0.5, 52, -0.08], [5, 12450, 0.28, 2e-4, 0.16, 0.42, 52, 0.08], [5, 16400, 0.28, 2e-4, 0.11, 0.36, 52, -0.08], [0, 7200, 0.28, 2e-4, 0.19, 0.048, , , , 0.1], [0, 7200, 0.28, 2e-4, 0.18, 0.044, , , 12, -0.14], [0, 12450, 0.28, 2e-4, 0.14, 0.038, , , , -0.1], [0, 12450, 0.28, 2e-4, 0.12, 0.035, , , 12, 0.14], [5, 7200, 0.293, 2e-4, 0.07, 0.26, 52, 0.04], [6, 7000, 0.307, 2e-4, 0.0025, 0.1, , -0.04], [5, 7200, 0.307, 2e-4, 0.04, 0.22, 52, 0.04], [6, 8000, 0.319, 2e-4, 0.002, 0.065, , 0.04], [5, 12450, 0.319, 2e-4, 0.025, 0.15, 52, -0.04], [6, 8000, 0.328, 2e-4, 0.002, 0.035, , -0.04]]],
];

function decodeLayer(tuple: LayerTuple, offset: number): Layer {
  const k = tuple[0];
  const layer: Record<string, string | number> = {
    ...(k < 4 ? { wave: WAVES[k]! } : { noise: FILTERS[k - 4]! }),
    freq: tuple[1], at: offset + tuple[2], attack: tuple[3], decay: tuple[4], peak: tuple[5],
  };
  const keys = k < 4 ? TONE_KEYS : NOISE_KEYS;
  for (let i = 0; i < keys.length; i++) {
    const value = tuple[6 + i];
    if (value !== undefined) layer[keys[i]!] = value;
  }
  return freeze(layer as unknown as Layer);
}

const recipeTable = {} as Record<BuiltinSoundName, Recipe>;
const categoryTable: Partial<Record<SoundName, SoundCategory>> = {};
const soundList: BuiltinSoundName[] = [];

for (const [name, catIdx, level, entries, e] of TABLE) {
  soundList.push(name);
  categoryTable[name] = categories[catIdx]!;
  const layers: Layer[] = [];
  for (const item of entries) {
    if (Array.isArray(item[0])) {
      const [offsets, group] = item as RepeatTuple;
      for (const off of offsets) for (const tuple of group) layers.push(decodeLayer(tuple, off));
    } else {
      layers.push(decodeLayer(item as LayerTuple, 0));
    }
  }
  recipeTable[name] = freeze(
    e
      ? { level, echo: freeze({ delay: e[0], feedback: e[1], wet: e[2], lowpass: e[3] }), layers: freeze(layers) }
      : { level, layers: freeze(layers) },
  );
}

/** The recipe for every sound, keyed by name. Frozen; treat as read-only data. */
export const recipes: Readonly<Record<BuiltinSoundName, Recipe>> = freeze(recipeTable);

/** All sound names in catalog order. */
export const sounds: readonly BuiltinSoundName[] = freeze(soundList);

/** True when `value` names a built-in sound (own keys only, so `"toString"` is rejected). */
export function isSound(value: unknown): value is SoundName {
  return typeof value === 'string' && (hasOwn(recipeTable, value) || custom.has(value));
}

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

/** Total audible length of a sound in seconds, including its echo tail. */
export function duration(name: SoundName): number {
  if (!isSound(name)) return 0;
  const recipe = getRecipe(name);
  return sourceEnd(recipe) + echoTail(recipe);
}


const custom = new Map<string, Recipe>();
const recipeListeners = new Set<(name: SoundName) => void>();
/** Internal cache invalidation shared by every registration entry point. */
export function observeRecipes(listener: (name: SoundName) => void): void { recipeListeners.add(listener); }

/** Resolves built-in and registered recipes. Call isSound() before using an untrusted name. */
export function getRecipe(name: SoundName): Recipe {
  return custom.get(name) ?? recipes[name as BuiltinSoundName];
}

/** Registers an immutable recipe. Built-in sounds and prototype-property names are reserved. */
export function registerRecipe<Name extends string>(name: Name, recipe: Recipe): Name {
  const fail = (message: string): never => { throw new RangeError(message); };
  if (typeof name !== 'string' || !name.trim() || name.length > 128 || name in {} || hasOwn(recipeTable, name)) fail('Sound name is empty, too long or already reserved');
  if (!custom.has(name) && custom.size >= 128) fail('At most 128 custom sounds may be registered');
  const f32 = Math.fround;
  const finite = (value: number): boolean => typeof value === 'number' && Number.isFinite(f32(value));
  const positive = (value: number): boolean => finite(value) && value > 0;
  const nonnegative = (value: number): boolean => finite(value) && value >= 0;
  if (!recipe || !positive(recipe.level) || !finite(recipe.level * 2) || !Array.isArray(recipe.layers) || !recipe.layers.length || recipe.layers.length > 64) fail('A recipe needs a positive level and 1–64 layers');
  for (const layer of recipe.layers) {
    if (!layer || !nonnegative(layer.at) || !positive(layer.attack) || !positive(layer.decay) || !nonnegative(layer.peak) || !positive(layer.freq)) fail('Invalid layer timing, gain or frequency');
    if (layer.hold !== undefined && !nonnegative(layer.hold)) fail('Invalid layer hold');
    if (layer.pan !== undefined && (!finite(layer.pan) || Math.abs(layer.pan) > 1)) fail('Invalid layer pan');
    if ('noise' in layer) {
      if (!(FILTERS as readonly string[]).includes(layer.noise) || (layer.q !== undefined && !positive(layer.q))) fail('Invalid noise filter');
    } else {
      if (!(WAVES as readonly string[]).includes(layer.wave) || (layer.to !== undefined && (!positive(layer.to) || f32(layer.to * 0.25) === 0)) || (layer.glide !== undefined && (!positive(layer.glide) || layer.glide > 10)) || (layer.detune !== undefined && !finite(layer.detune))) fail('Invalid tone');
    }
  }
  const echo = recipe.echo;
  if (echo && (!positive(echo.delay) || echo.delay > 1 || !nonnegative(echo.feedback) || echo.feedback >= 1 || !nonnegative(echo.wet) || !positive(echo.lowpass))) fail('Invalid echo');
  if (!(sourceEnd(recipe) + echoTail(recipe) <= 10) || !finite(recipe.level * recipe.layers.reduce((sum, layer) => sum + layer.peak, 0) * Math.max(1, echo?.wet ?? 1))) fail('A recipe must fit within 10 seconds and have finite mixed gain');
  custom.set(name, freeze({
    level: recipe.level,
    layers: freeze(recipe.layers.map(layer => freeze({ ...layer }))),
    ...(echo ? { echo: freeze({ ...echo }) } : {}),
  }));
  for (const listener of recipeListeners) listener(name);
  return name;
}

/** Default groups match the documentation sound board. Custom sounds default to feedback. */
export const soundCategories: Readonly<Partial<Record<SoundName, SoundCategory>>> = freeze(categoryTable);
export function isCategory(value: unknown): value is SoundCategory {
  return typeof value === 'string' && (categories as readonly string[]).includes(value);
}
export function categoryOf(name: SoundName): SoundCategory {
  return typeof name === 'string' && hasOwn(soundCategories, name) ? soundCategories[name]! : 'feedback';
}
