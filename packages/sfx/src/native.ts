/**
 * The React Native engine: the same API and the same recipes as the web entry, played from PCM baked at
 * build time from those recipes (native/assets/bloxwap-sfx) by the package's own Expo module. iOS mixes
 * in-memory buffers through one AVAudioEngine; Android plays them from one SoundPool. A play is one
 * synchronous native call with no seek, no bridge round trip and no per-voice media player.
 *
 * Metro picks this file through the package's "react-native" export condition, so app code keeps
 * importing "@bloxwap/sfx". Without the native module (Expo Go, Jest, a binary built before the package
 * was installed) every call is a silent no-op, exactly like the web entry on a server.
 *
 * Differences from the web entry: sounds registered with define() are validated but stay silent (there is
 * no synthesizer on device); renderTo(), renderBuffer() and getOutput() have nothing to render into; bind()
 * returns a no-op because there is no DOM; and `rate` is limited to 0.5–2 on Android.
 */
import { custom, echoTail, isSound, sounds, sourceEnd, type BuiltinSoundName, type SoundName } from './catalog.js';

/** Precomputed audible lengths in catalog (`sounds`) order so native never imports the synthesis table. */
const DURATIONS: readonly number[] = [
  1.076, 0.8180000000000001, 0.744, 1.2999999999999998, 0.2,
  0.019, 0.021, 0.057, 0.045, 0.9040000000000001,
  0.24400000000000002, 0.122, 0.865, 1.037, 1.158,
  0.41600000000000004, 0.0292, 0.8123, 0.47550000000000003,
  0.1558, 0.5710000000000001, 1.5, 0.49019999999999997,
];

/** Total audible length of a sound in seconds, including its echo tail. */
export function duration(name: SoundName): number {
  if (!isSound(name)) return 0;
  const recipe = custom.get(name);
  return recipe ? sourceEnd(recipe) + echoTail(recipe) : DURATIONS[sounds.indexOf(name as BuiltinSoundName)]!;
}

export {
  play,
  define,
  preload,
  unlock,
  configure,
  stopAll,
  activeVoices,
  getOutput,
  dispose,
  renderTo,
  renderBuffer,
  bind,
  type NativeSfxModule,
} from './native-engine.js';
export { getVolume, isEnabled, setEnabled, setVolume, type VolumeOptions } from './preferences.js';
export type { PlayOptions, RenderOptions, EngineOptions } from './engine.js';
export type { BindOptions } from './bind.js';
export {
  sounds, isSound, categories, categoryOf, soundCategories, isCategory,
  type SoundName, type BuiltinSoundName, type SoundCategory,
  type Recipe, type Layer, type ToneLayer, type NoiseLayer, type Echo,
} from './catalog.js';
