<h1 align="center">Bloxwap SFX</h1>

<p align="center"><strong>Interface sounds for the web (Web Audio) and React Native from one set of recipes, with zero runtime dependencies. <a href="https://bloxwap.github.io/sfx/">Try the sound board</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/sfx"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/sfx?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/sfx"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/sfx?style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/sfx/actions/workflows/tests.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/bloxwap/sfx/tests.yml?branch=main&amp;label=CI&amp;style=flat-square"></a>
  <a href="https://codecov.io/gh/bloxwap/sfx"><img alt="Codecov coverage" src="https://img.shields.io/codecov/c/github/bloxwap/sfx?branch=main&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/sfx"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Fsfx&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/sfx?style=flat-square&amp;color=blue"></a>
</p>

## Features

- **23 sounds.** Hovers, presses, toggles, confirmations, errors, loading, and money moments.
- **Zero files, zero dependencies.** Every sound is a small recipe of oscillators and filtered noise, with zero runtime JavaScript dependencies.
- **One node per play.** Each sound is rendered once with an `OfflineAudioContext` and cached. After that, a play is a single `AudioBufferSourceNode`, 5–75× cheaper on the main thread than building the synth graph each time.
- **A mixed output.** One master bus with volume control and a limiter, so overlapping sounds don't clip. Voice stealing and retrigger guards stop sounds from piling up.
- **Declarative binding.** Add `data-sound-*` attributes and call `bind()` once. It uses delegated listeners with no MutationObserver, handles keyboard press and release, skips disabled controls, and returns an unbind function.
- **Safe everywhere.** Importing is SSR-safe. `play()` never throws, and it waits for the browser's first user gesture before touching audio. Audio resumes on its own when the page comes back from the background or an iOS interruption.
- **React Native too.** The same import plays the same recipes on iOS and Android through a tiny built-in Expo module: baked PCM on one `AVAudioEngine` / `SoundPool`, one synchronous native call per play, decoded only for the sounds you use.
- **Native and video export.** The `sfx-wav` CLI and `@bloxwap/sfx/wav` render the same sounds to WAV files for native apps, and `renderTo()` bakes them into a video soundtrack.
- **Tested.** 100% line, branch, and function coverage, including real offline renders of every sound.

## Installation

```sh
npm install @bloxwap/sfx
```

ESM only. Works in all modern browsers, requires Node.js 18+ on the server (where it is a silent no-op), and supports optional peer dependencies for React 18/19, Expo 52+, and `node-web-audio-api` (`^2.0.0`).

## Release status

`@bloxwap/sfx` `0.8.1` is an early developer preview; expect breaking changes before `1.0`. See the [changelog](packages/sfx/CHANGELOG.md) for release history.

## Usage

Declarative: add attributes, then call `bind()` once.

```html
<button data-sound-press data-sound-release>Save</button>
<a href="/docs" data-sound-hover="tick">Docs</a>
<button role="switch" data-sound-toggle>Dark mode</button>
```

```ts
import { bind } from '@bloxwap/sfx';

const unbind = bind(); // the whole document, including elements added later
```

Imperative: play a sound from your own code.

```ts
import { play, preload, setVolume } from '@bloxwap/sfx';

preload(); // optional: render every sound now so the first play is as cheap as the rest
setVolume(0.6);

try {
  await save();
  play('success');
} catch {
  play('error');
}

play('tick', { volume: 0.5, rate: 1.25, pan: -0.3 });

const loading = new AbortController();
play('loading', { signal: loading.signal });
loading.abort(); // stops this play only; other voices keep going

// A tap: release 90 ms after press, scheduled on the audio clock.
play('press');
play('release', { delay: 0.09 });
```

## React Native

```sh
npx expo install @bloxwap/sfx && npx expo prebuild
```

```ts
import { play } from '@bloxwap/sfx'; // Metro resolves the native entry automatically
play('success');
```

Same API and recipes as the web, played from PCM baked at build time by the package's Expo module (a development build, not Expo Go). Metro resolves the `react-native` export condition automatically, or you can import `@bloxwap/sfx/native` explicitly. iOS mixes through one `AVAudioEngine` with an ambient audio session; Android uses one `SoundPool`. See the [React Native guide](https://bloxwap.github.io/sfx/docs/guides/native/).

## React

Optional React 18/19 bindings live at `@bloxwap/sfx/react`: `useBindSounds(ref, options)`, `useSound(name, options)`, `useSoundPreference()`, `useSoundHandler(name, hostHandler, options)`, `useSemanticSound(intent, reducedMotion)`, and `<SoundProvider enabled volume>`. Mute and volume preferences persist in `localStorage` and synchronize across tabs. The core bundle has no React imports. See the [React guide](https://bloxwap.github.io/sfx/docs/guides/react/).

## Attributes

| Attribute | Plays on | Default sound |
| --- | --- | --- |
| `data-sound-hover` | mouse `pointerenter` | `chime` |
| `data-sound-press` | primary `pointerdown`, Enter/Space down | `press` |
| `data-sound-release` | primary `pointerup`, Enter/Space up | `release` |
| `data-sound-toggle` | `click` (including keyboard) | `toggle` |

Set the value to a sound name to choose a different sound (`data-sound-hover="tick"`). Hover sounds play only for a mouse on a fine pointer, at most one every 150 ms. Controls that are disabled, `aria-disabled="true"`, or `inert` stay silent.

## Sounds

| Sound | Character | Good for |
| --- | --- | --- |
| `chime` | soft rising two-note bell | default hover |
| `sparkle` | quick four-note twinkle | playful accents |
| `droplet` | single note gliding down | dismiss, collapse |
| `bloom` | warm slow swell | reveal, expand |
| `whisper` | breathy quiet texture | dense lists |
| `tick` | crisp instant tick | navigation hover |
| `press` | dull muted knock | pointer down |
| `release` | bright springy tick | pointer up |
| `toggle` | mechanical click-clack | switches, tabs |
| `success` | warm three-note confirmation | completed actions |
| `error` | soft descending refusal | recoverable errors |
| `page` | papery flick and glass tick | pages, carousels |
| `loading` | brief unresolved rise | work starting |
| `ready` | focus tick and open fifth | content ready |
| `payout` | deep two-stage coin | payouts, rewards |
| `deposit` | wide metallic shimmer | deposits, credits |
| `money-machine` | rapid banknote flicks followed by one steady high beep | completed cash-outs |
| `opening-bell` | three bright strikes on a small brass bell | market open, session start |
| `coin-stack` | coins clinking onto a stack, bouncing, then ringing and rattling to rest | balance growth, streaks, earnings ticking up |
| `pluck` | tight falling pluck | pickups, selections |
| `notification` | bright physical bell | messages, activity |
| `loss` | heavy two-stage fall | losses, negative outcomes |
| `block-break` | dry crack followed by scattered bright ticks | a line breaking through a block |

## API

```ts
import {
  play, preload, bind, unlock, define,
  setEnabled, isEnabled, setVolume, getVolume, configure,
  stopAll, activeVoices, getOutput, dispose,
  renderTo, renderBuffer,
  sounds, isSound, duration,
  categories, categoryOf, soundCategories, isCategory,
  type SoundName, type BuiltinSoundName, type SoundCategory,
  type PlayOptions, type BindOptions, type EngineOptions, type RenderOptions, type VolumeOptions,
  type Recipe, type Layer, type ToneLayer, type NoiseLayer, type Echo,
} from '@bloxwap/sfx';
```

| Function | Description |
| --- | --- |
| `play(name = 'chime', options?)` | Plays a sound now. `options`: `category` (overrides the default group), `volume` (0–2), `rate` (0.25–4), `pan` (-1 to 1), `delay` (seconds, 0–10), `minInterval` (ms, overrides `configure()`), `force` (skip the user-gesture check), and `signal` (AbortSignal that stops this play only). Never throws. |
| `define(name, recipe)` | Registers or replaces an immutable custom recipe. Up to 128 custom names, 64 layers per sound, and 10 seconds including echo; invalid or over-budget data throws `RangeError`. Built-in names are reserved. |
| `preload(names?)` | Renders sounds (all of them by default) to buffers. Resolves `true` only when every requested sound is cached; `false` on failure or disposal. Safe before any gesture; devices not running at 48 kHz re-render once after the first gesture. |
| `bind(root = document, options?)` | Wires `data-sound-*` attributes under `root`. Each call owns a subscription and returns its own `unbind()`; listeners remain until all subscribers release them. The latest subscriber supplies options. Options: `keyboard`, `hoverInterval`. |
| `unlock()` | Creates and resumes audio from inside a gesture. `bind()` calls it on the first press. |
| `setEnabled(on)` / `isEnabled()` | Global mute. Sounds already playing finish; sounds waiting on a suspended context are dropped. |
| `setVolume(0–1, options?)` / `getVolume(options?)` | Master volume (with a short glide to avoid clicks), or a category multiplier when passed `{ category }`. |
| `configure({ maxVoices, minInterval, resume, respectReducedMotion, audioSession })` | Voice cap (1–64, default 24; lowering it stops excess voices immediately), per-sound retrigger guard (default 16 ms), suspended-context behavior (`'queue'` default or `'eager'`), opt-in reduced-motion startup preset (`respectReducedMotion`), and iOS React Native audio session (`audioSession`: `'ambient'` default or `'manual'`). |
| `stopAll()` / `activeVoices()` | Stops every playing sound / counts them. |
| `getOutput()` | The last node before the speakers, for an `AnalyserNode` or a recorder. |
| `dispose()` | Closes the audio context, removes its page listeners, and clears caches. |
| `renderTo(context, name, options?)` | Schedules a sound onto any `BaseAudioContext`, such as an `OfflineAudioContext`. `options`: `volume`, `rate`, `pan`, `delay`, `destination`. Returns `false` instead of throwing. |
| `renderBuffer(name, { sampleRate }?)` | Renders one sound to a new stereo `AudioBuffer` (3000–768000 Hz). Resolves `null` if it can't. |
| `sounds` / `isSound(value)` / `duration(name)` | The catalog, a type guard, and each sound's length in seconds (`0` for an unknown name). |
| `categories` / `categoryOf(name)` / `soundCategories` / `isCategory(value)` | The four sound categories (`hover`, `controls`, `feedback`, and `money`), category lookup (custom sounds default to `feedback`), catalog-to-category map, and category type guard. |

Define custom sounds with `define('coin', { level: 0.6, layers: [{ wave: 'sine', freq: 880, at: 0, attack: 0.006, decay: 0.15, peak: 0.2 }] })`. Then `play('coin')` and `data-sound-press="coin"` use the recipe.

The raw recipe data is available from `@bloxwap/sfx/recipes`.

With the default `resume: 'queue'`, sounds requested while the audio context is suspended play once it resumes, and requests older than 250 ms are dropped. `'eager'` schedules them at once for the lowest latency, at the cost of stacking up during a long suspension. The engine also resumes the context when the page becomes visible, is shown, or regains focus, as long as it has had a user gesture.

### Category volume and reduced-motion preferences

```ts
import { configure, setVolume, getVolume, play } from '@bloxwap/sfx';

configure({ respectReducedMotion: true }); // opt-in startup master volume of 0.5
setVolume(0.8);                            // an explicit master setting takes priority
setVolume(0.4, { category: 'hover' });
setVolume(0.7, { category: 'money' });
getVolume({ category: 'hover' });          // 0.4
play('tick', { category: 'hover' });       // override its default control group
```

The defaults match the sound board: hover/ambience, controls, feedback, and money. Every category starts at 1; category volume multiplies the per-play volume before the shared master volume. Category changes affect subsequent plays; sounds already playing finish at their original gain. Custom sounds default to feedback. `categoryOf(name)`, `categories`, and `soundCategories` expose the group assignments. Offline exports ignore preference and category volumes.

Reduced-motion handling is off by default. Call `configure({ respectReducedMotion: true })` before setting a master volume to start at 0.5 when `prefers-reduced-motion: reduce` matches. An explicitly chosen master volume is preserved. This is a startup preset; it does not track later media-query changes or override a user's volume choice.

### HIG semantic integration

`@bloxwap/sfx/semantic` is a framework/browser-free, pinned HIG 0.1.0 intent table. Activation/selection → tick; toggle → toggle; completed success/error → matching cue. Other intents are silent. `useSemanticSound(intent, reducedMotion)` on the optional React entry offers an explicit half-gain preset; it preserves stored master/mute choices and does not change motion/haptics. `useSoundHandler(name, hostHandler, options)` composes accepted clicks after the host, honors cancellation/state suppression, and avoids nested feedback. Attach only to `onClick` to preserve native keyboard activation without pointer duplication.

`SoundProvider` unlocks on trusted pointer/key interactions (opt out with `unlockOnInteraction={false}`); muted/zero-volume providers attach no capture listeners. `useSoundPreference` persists category multipliers with `setCategoryVolume`, retaining old `bloxwap:sfx` records. Mount one root provider; the engine is shared, so hosts own final `dispose()` when the application/audio adapter is removed. A HIG host should use its existing `FeedbackController`/`createWebSoundAdapter` and preferences instead of mounting a second SFX preference owner. Sound, haptics, and motion remain independently controllable.

React and imperative setters share the same persisted preferences. A provider temporarily overrides the enabled/volume fields it specifies; removing it reveals the remaining owners, then the saved preferences. Category updates survive provider reapplication. Later registered providers own overlapping fields, so mount one provider near the root. Nested providers warn once per page in development; all consumers observe the engine's effective preferences. Provider overrides accept boolean enabled values and clamp finite numeric volumes to 0–1; invalid values fall back to the saved preference.

The approved native subset is available at `@bloxwap/sfx/assets/hig/*`, with a manifest. Regenerate from a repository checkout with `bun install --frozen-lockfile && bun run export:hig` (Node.js 24+). The lockfile pins the optional offline renderer. Only four 48 kHz mono PCM16 WAVs ship; native hosts import assets, never Web Audio or the offline renderer. Recipes with noise are not byte-identical across regenerations; provenance, hashes, format, durations, peak/RMS, and envelope bounds make generated changes reviewable. Physical iOS/Android latency, audio-session, and haptic observations remain host/device work; no Linux result certifies those behaviors.

## WAV export and native apps

Render the same sounds to WAV files for iOS, Android, or desktop apps. The CLI needs the optional peer dependency `node-web-audio-api`:

```sh
npm install --save-dev @bloxwap/sfx node-web-audio-api
npx sfx-wav --out assets/sfx --sounds tick,toggle,success --combo tap=press@0,release@0.09 --trim
```

| Flag | Default | Description |
| --- | --- | --- |
| `--out <dir>` | `./sfx` | Output directory |
| `--sounds <a,b,c>` | all | Sounds to render (`""` for only combos) |
| `--sample-rate <hz>` | `48000` | 3000–768000 |
| `--bit-depth <16\|24\|32>` | `16` | 16/24-bit PCM or 32-bit float |
| `--channels <1\|2>` | `2` | Mono is an average of both channels |
| `--trim` | off | Cut the tail below -60 dB, keeping 20 ms |
| `--combo <name=sound@s,...>` | | Mix sounds into one file (repeatable) |

It exits with 0 on success, 1 when rendering or writing fails, and 2 for bad flags.

The encoder is also a separate, dependency-free entry point that works on any `AudioBuffer`:

```ts
import { renderBuffer } from '@bloxwap/sfx';
import { encodeWav, trimSilence } from '@bloxwap/sfx/wav';

// In a browser. In Node, use renderTo() with node-web-audio-api's OfflineAudioContext.
const buffer = await renderBuffer('success', { sampleRate: 44100 });
if (buffer) {
  const wav = encodeWav(trimSilence(buffer), { bitDepth: 24, channels: 1 }); // an ArrayBuffer
  const file = new Blob([wav], { type: 'audio/wav' });
}
```

`encodeWav(buffer, { bitDepth: 16 | 24 | 32, channels: 1 | 2 })` throws a `RangeError` for an invalid format. `trimSilence(buffer, { thresholdDb = -60, padMs = 20 })` cuts the tail relative to the peak. See [Native apps and WAV export](https://bloxwap.github.io/sfx/docs/guides/native/), which also covers baking sounds into a video soundtrack.

## Documentation

Read the full [documentation and API reference](https://bloxwap.github.io/sfx/docs/), explore the [live sound board](https://bloxwap.github.io/sfx/), or jump to the [React guide](https://bloxwap.github.io/sfx/docs/guides/react/), [React Native and WAV export guide](https://bloxwap.github.io/sfx/docs/guides/native/), and [package README](packages/sfx/README.md).

## Development

This repository is a Bun workspace:

| Directory | Purpose |
| --- | --- |
| [`packages/sfx`](packages/sfx) | Library, React bindings, Expo module, CLI, and HIG assets (`@bloxwap/sfx`) |
| [`apps/docs`](apps/docs) | Documentation site and live sound board |

```sh
bun install --frozen-lockfile
bun run test        # build and run the test suite
bun run coverage    # tests with 100% line, branch, and function coverage enforcement
bun run bench       # play() cost: live synthesis vs. pre-rendered buffers
bun run size        # gzip bundle-size budget
bun run dev         # docs and sound board at http://localhost:3903
```

Type checking and the library build go through [`packages/sfx/scripts/tsc-or-tsrs.mjs`](packages/sfx/scripts/tsc-or-tsrs.mjs). It runs [`tsrs`](https://github.com/oxc-project/tsrs), a Rust port of the TypeScript 7 compiler with byte-identical output, where `tsrs` ships a native binary (macOS on Apple Silicon, Linux x64/arm64), and falls back to the regular `tsc` automatically everywhere else (Windows, Intel Mac), so every command above works on any platform. It logs which compiler it used. To force `tsc`, set `TYPECHECK=tsc` or run the aliases:

```sh
bun run build:tsc       # library build with tsc
bun run typecheck:tsc   # build plus test/bench/script type check with tsc
bun run docs:check:tsc  # docs type check with tsc
```

Workspace development requires Node.js 24+ (the published `@bloxwap/sfx` package targets Node.js 18+ at runtime). The local documentation server runs at `http://localhost:3903`. CI runs on self-hosted Apple Silicon Mac minis, except for the npm publish job on GitHub-hosted `ubuntu-24.04` (required by npm trusted publishing). See [docs/ci-runners.md](docs/ci-runners.md) for runner labels and tools.

A GitHub release tagged `v<version>` publishes with provenance through the `npm-release` environment, which must have required reviewers configured. Publishing uses the npm Trusted Publisher for organization `bloxwap`, repository `sfx`, workflow `publish_npm.yml`, environment `npm-release`. See [Releasing](https://bloxwap.github.io/sfx/docs/releasing/).

## License

[MIT](LICENSE)
