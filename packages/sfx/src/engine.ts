import { echoTail, isSound, observeRecipes, sounds, sourceEnd, type Recipe, type SoundCategory, type SoundName } from './catalog.js';
import { getRecipe } from './recipes.js';

import { getCategoryVolume, getVolume, isEnabled, setEnabled, setVolume, hasExplicitVolume, subscribePreference, type VolumeOptions } from './preferences.js';
export { getVolume, isEnabled, setEnabled, setVolume, type VolumeOptions };

/** Per-play adjustments. All are optional and cheap: they add at most two nodes to a voice. */
export interface PlayOptions {
  /** Override the default group for this play (custom sounds default to feedback). */
  category?: SoundCategory;
  /** Linear gain for this play, 0–2. Default 1. */
  volume?: number;
  /** Playback rate: 2 is an octave up and twice as fast. Clamped to 0.25–4. Default 1. */
  rate?: number;
  /** Stereo position from -1 (left) to 1 (right). Default 0. */
  pan?: number;
  /**
   * Seconds to wait before the sound starts, scheduled on the audio clock so main-thread jank cannot
   * shift it. Clamped to 0–10. Default 0. For a key tap: `play('press'); play('release', { delay: 0.09 })`.
   */
  delay?: number;
  /** Overrides configure({ minInterval }) for this call: milliseconds within which a repeat of this sound is dropped. */
  minInterval?: number;
  /**
   * Plays even before the page has seen a user gesture, for capture or kiosk browsers (OBS, CEF) that
   * never get one. Muting, invalid names and the retrigger guard still apply.
   */
  force?: boolean;
  /**
   * Stops this play, and only this play, when the signal aborts: a request waiting for a suspended context
   * is dropped and a sounding voice stops at once. Other voices keep playing. An already aborted signal makes
   * play() a no-op. Share one signal across plays to cancel everything one caller (a view, a widget) started.
   */
  signal?: AbortSignal;
}

/** Options for renderTo(): the per-play adjustments plus where to connect the sound. */
export interface RenderOptions extends Pick<PlayOptions, 'volume' | 'rate' | 'pan' | 'delay'> {
  /** Node the sound connects to. Default: the context's destination. */
  destination?: AudioNode;
}

/** Engine tuning. Every field is optional; call once at startup or whenever you need. */
export interface EngineOptions {
  /** Opt-in startup volume of 0.5 for reduced-motion users, unless a master volume was set explicitly. */
  respectReducedMotion?: boolean;
  /** Most voices sounding at once; the oldest is cut when a new one starts. Default 24. */
  maxVoices?: number;
  /** Milliseconds within which a repeat of the same sound is dropped. Default 16 (one frame). */
  minInterval?: number;
  /**
   * What play() does while the context is suspended. 'queue' (default) waits for the resume, plays each
   * sound once and drops requests older than 250 ms. 'eager' schedules the sound at once and resumes
   * alongside it, for the lowest first-sound latency; sounds requested during a long suspension then
   * play together when it ends.
   */
  resume?: 'queue' | 'eager';
  /**
   * React Native only (ignored on the web). 'ambient' (default) sets the iOS audio session to the ambient
   * category: respects the silent switch and mixes with other apps' audio. 'manual' leaves the session to
   * the app, for apps that also play media. Android's SoundPool never takes audio focus either way.
   */
  audioSession?: 'ambient' | 'manual';
}

type Ctx = BaseAudioContext;
interface Voice { stop(): void }
type ContextConstructor = new (options?: AudioContextOptions) => AudioContext;
type OfflineConstructor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

const NOOP = (): void => {};
let activationSeen = false;

const FLOOR = 0.0001;
const PAD = 0.05;
const NOISE_SECONDS = 1;
const FALLBACK_RATE = 48000;
/** Requests that waited longer than this for a suspended context are dropped, not played late. */
const STALE_MS = 250;

let maxVoices = 24;
let minInterval = 16;
let eager = false;

let context: AudioContext | null = null;
let bus: GainNode | null = null;
let output: AudioNode | null = null;
let resuming: Promise<void> | null = null;
let queued: { name: SoundName; options: PlayOptions | undefined; at: number }[] = [];
let listeners: (() => void)[] = [];

const voices = /*#__PURE__*/ new Set<Voice>();
const lastPlayed = /*#__PURE__*/ new Map<SoundName, number>();
const rendered = /*#__PURE__*/ new Map<SoundName, AudioBuffer>();
let renderedBytes = 0;
let renderingBytes = 0;
const bufferBytes = (buffer: AudioBuffer): number => buffer.length * buffer.numberOfChannels * 4;
function clearCache(): void {
  rendered.clear();
  renderedBytes = 0;
  rendering.clear();
  deferred.clear();
}
const rendering = /*#__PURE__*/ new Map<SoundName, Promise<AudioBuffer | null>>();
const deferred = /*#__PURE__*/ new Map<SoundName, () => void>();
let renderRate = FALLBACK_RATE;
let noiseBuffers = /*#__PURE__*/ new WeakMap<Ctx, AudioBuffer>();
const noiseSamples = /*#__PURE__*/ new Map<number, Float32Array>();
let subscribedPreferences = false;
let observingRecipes = false;

/** Milliseconds from a monotonic clock where available. */
export const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());
const finite = Number.isFinite;
const fn = (value: unknown): value is (...args: never[]) => unknown => typeof value === 'function';
/** Clamps a number into range; anything non-finite (including undefined) becomes `fallback`. */
const clamp = (value: unknown, min: number, max: number, fallback: number): number =>
  finite(value) ? Math.min(max, Math.max(min, value as number)) : fallback;
/** Neither running nor closed: suspended, or WebKit's 'interrupted'. */
const asleep = (ctx: AudioContext): boolean => ctx.state !== 'running' && ctx.state !== 'closed';

/** False only when the browser reports that the page has not seen a user gesture yet. */
function activated(): boolean {
  if (activationSeen || typeof navigator === 'undefined') return true;
  const active = (navigator as { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive;
  activationSeen = active === true;
  return active !== false;
}

/** The shared context and its master bus (volume → limiter → speakers), created on first need. */
function audio(): AudioContext | null {
  if (context?.state === 'closed') void dispose();
  if (context) return context;
  const w = typeof window === 'undefined' ? undefined : window as unknown as { AudioContext?: ContextConstructor; webkitAudioContext?: ContextConstructor };
  const Constructor = w?.AudioContext ?? w?.webkitAudioContext;
  if (!Constructor) return null;
  let ctx: AudioContext | undefined;
  const nodes: AudioNode[] = [];
  let gain: GainNode;
  let last: AudioNode;
  try {
    ctx = new Constructor({ latencyHint: 'interactive' });
    gain = ctx.createGain();
    nodes.push(gain);
    gain.gain.value = getVolume();
    last = gain;
    // A fast, hard-knee limiter keeps overlapping sounds from clipping. Feature-detected.
    if (fn(ctx.createDynamicsCompressor)) {
      const limiter = ctx.createDynamicsCompressor();
      nodes.push(limiter);
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.1;
      gain.connect(limiter);
      last = limiter;
    }
    last.connect(ctx.destination);
  } catch {
    disconnect(nodes);
    try { void ctx?.close().catch(NOOP); } catch { /* a partially created context */ }
    return null;
  }
  context = ctx;
  if (renderRate !== ctx.sampleRate) {
    clearCache();
    renderRate = ctx.sampleRate;
  }
  bus = gain;
  output = last;
  if (!subscribedPreferences) {
    subscribedPreferences = true;
    // One store owns effective settings, including provider overrides and imperative setters.
    subscribePreference(() => {
      if (!isEnabled()) {
        if (context && asleep(context)) stopAll();
        else queued = [];
      }
      if (context && bus) {
        const param = bus.gain;
        if (fn(param.setTargetAtTime)) param.setTargetAtTime(getVolume(), context.currentTime, 0.01);
        else param.value = getVolume();
      }
    });
  }
  listeners = [
    listen(typeof document === 'undefined' ? undefined : document, 'visibilitychange', onVisibility),
    listen(window, 'pageshow', wake),
    listen(window, 'focus', wake),
  ];
  return ctx;
}

/** Resumes a context the browser suspended or interrupted (backgrounding, a phone call) once the page is back. */
function wake(): void {
  if (context && asleep(context) && activated()) void resume(context);
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') wake();
}

/** Adds a listener where the target supports it; returns its remover. */
function listen(target: EventTarget | undefined, type: string, listener: () => void): () => void {
  if (!fn(target?.addEventListener)) return NOOP;
  target!.addEventListener(type, listener);
  return () => target!.removeEventListener(type, listener);
}

/** One second of white noise per context, shared by every noise layer (each reads from a random offset). */
function noiseFor(ctx: Ctx): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    let samples = noiseSamples.get(ctx.sampleRate);
    if (!samples) {
      samples = new Float32Array(Math.max(1, Math.floor(NOISE_SECONDS * ctx.sampleRate)));
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      // Keep only the two most recently generated rates; arbitrary render rates must not grow memory.
      if (noiseSamples.size === 2) noiseSamples.delete(noiseSamples.keys().next().value!);
      noiseSamples.set(ctx.sampleRate, samples);
    }
    // Buffers belong to their context: share samples, never an AudioBuffer across contexts.
    buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.getChannelData(0).set(samples);
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

function envelope(param: AudioParam, start: number, attack: number, hold: number, end: number, peak: number): void {
  const amplitude = Math.max(FLOOR, peak);
  param.setValueAtTime(FLOOR, start);
  param.exponentialRampToValueAtTime(amplitude, start + attack);
  if (hold > 0) param.setValueAtTime(amplitude, start + attack + hold);
  param.exponentialRampToValueAtTime(FLOOR, end);
}

function detach(node: AudioNode | undefined): void {
  if (node) { try { node.disconnect(); } catch { /* already detached */ } }
}

/** Disconnect even partially constructed graphs, stopping scheduled sources as well. */
function disconnect(nodes: readonly AudioNode[]): void {
  for (const node of nodes) {
    const source = node as AudioScheduledSourceNode;
    if (fn(source.stop)) { try { source.stop(); } catch { /* not started or already stopped */ } }
    detach(node);
  }
}

/**
 * Schedules a recipe's layers and echo into `ctx`, starting at `t0`. Used for both the one-time
 * offline render and the live path; `rate` stretches time and pitch like a buffer's playbackRate.
 * Returns every AudioNode created for the recipe (with the level node already connected to `out`)
 * so the caller can stop and disconnect the graph.
 */
export function synthesize(ctx: Ctx, recipe: Recipe, out: AudioNode, t0: number, rate = 1, gain = 1): AudioNode[] {
  const nodes: AudioNode[] = [];
  const own = <T extends AudioNode>(node: T): T => { nodes.push(node); return node; };
  try {
    const level = own(ctx.createGain());
    level.gain.value = recipe.level * gain;
    level.connect(out);
    const nyquist = ctx.sampleRate / 2;
    const e = recipe.echo;
    if (e) {
      // Echo: level → delay → lowpass → (feedback → delay) + (wet → out)
      const delay = own(ctx.createDelay(Math.max(1, e.delay / rate)));
      const lowpass = own(ctx.createBiquadFilter());
      const feedback = own(ctx.createGain());
      const wet = own(ctx.createGain());
      delay.delayTime.value = e.delay / rate;
      lowpass.type = 'lowpass';
      lowpass.frequency.value = Math.min(e.lowpass * rate, nyquist);
      feedback.gain.value = e.feedback;
      wet.gain.value = e.wet;
      level.connect(delay).connect(lowpass);
      lowpass.connect(feedback).connect(delay);
      lowpass.connect(wet).connect(out);
    }
    const panners = fn((ctx as { createStereoPanner?: unknown }).createStereoPanner);
    let noise: AudioBuffer | undefined;
    for (const layer of recipe.layers) {
      const start = t0 + layer.at / rate;
      const attack = layer.attack / rate;
      const hold = (layer.hold ?? 0) / rate;
      const end = start + attack + hold + layer.decay / rate;
      const env = own(ctx.createGain());
      envelope(env.gain, start, attack, hold, end, layer.peak);
      let source: AudioScheduledSourceNode;
      if ('noise' in layer) {
        const buffer = (noise ??= noiseFor(ctx));
        const player = own(ctx.createBufferSource());
        player.buffer = buffer;
        player.loop = true;
        const filter = own(ctx.createBiquadFilter());
        filter.type = layer.noise;
        filter.frequency.value = Math.min(layer.freq * rate, nyquist);
        if (layer.q !== undefined) filter.Q.value = layer.q;
        player.connect(filter).connect(env);
        player.start(start, Math.random() * buffer.duration);
        source = player;
      } else {
        const osc = own(ctx.createOscillator());
        osc.type = layer.wave;
        osc.frequency.setValueAtTime(Math.min(layer.freq * rate, nyquist), start);
        if (layer.to !== undefined) {
          const glide = (layer.glide ?? layer.attack + (layer.hold ?? 0) + layer.decay) / rate;
          osc.frequency.exponentialRampToValueAtTime(Math.max(FLOOR, Math.min(layer.to * rate, nyquist)), start + glide);
        }
        if (layer.detune) osc.detune.value = layer.detune;
        osc.connect(env);
        osc.start(start);
        source = osc;
      }
      source.stop(end + PAD);
      if (layer.pan && panners) {
        const panner = own(ctx.createStereoPanner());
        panner.pan.setValueAtTime(clamp(layer.pan, -1, 1, 0), start);
        env.connect(panner).connect(level);
      } else {
        env.connect(level);
      }
    }
    return nodes;
  } catch (error) {
    disconnect(nodes);
    throw error;
  }
}

/** Seconds a sound rings for, including its echo and scheduling pad. */
function length(recipe: Recipe): number {
  return sourceEnd(recipe) + PAD + echoTail(recipe) + PAD;
}

/** Renders a sound to a fresh buffer. Resolves null where offline rendering is unavailable or fails. */
async function bake(name: SoundName, sampleRate: number, channels = 2): Promise<AudioBuffer | null> {
  const Offline = (globalThis as { OfflineAudioContext?: OfflineConstructor }).OfflineAudioContext;
  if (!Offline) return null;
  const recipe = getRecipe(name);
  const frames = Math.ceil(length(recipe) * sampleRate);
  const bytes = frames * channels * 4;
  if (!finite(bytes) || bytes > 32 * 1024 * 1024 || renderingBytes + bytes > 64 * 1024 * 1024) return null;
  renderingBytes += bytes;
  let result: AudioBuffer | null = null;
  try {
    const offline = new Offline(channels, frames, sampleRate);
    synthesize(offline, recipe, offline.destination, 0);
    result = await offline.startRendering();
  } catch { /* unsupported format or exhausted audio resources */ }
  finally {
    renderingBytes -= bytes;
  }
  return result;
}

/** Renders a sound once for playback at the live context's rate, sharing a render already in flight. */
function render(name: SoundName): Promise<AudioBuffer | null> {
  watchRecipes();
  const done = rendered.get(name);
  if (done) return Promise.resolve(done);
  let pending = rendering.get(name);
  if (!pending) {
    pending = bake(name, renderRate, getRecipe(name).layers.some((layer) => layer.pan) ? 2 : 1).then((buffer) => {
      // Skip stale renders after disposal, a rate change or recipe replacement.
      if (rendering.get(name) === pending) {
        rendering.delete(name);
        if (buffer) {
          rendered.set(name, buffer);
          renderedBytes += bufferBytes(buffer);
          while (renderedBytes > 64 * 1024 * 1024) {
            const [oldest, evicted] = rendered.entries().next().value!;
            rendered.delete(oldest);
            renderedBytes -= bufferBytes(evicted);
          }
        }
      }
      return buffer;
    });
    rendering.set(name, pending);
  }
  return pending;
}

/** Keep offline graph construction off the input handler's stack. */
function deferRender(name: SoundName): void {
  if (deferred.has(name)) return;
  const run = (): void => {
    // A dispose or recipe replacement invalidates callbacks the browser still holds.
    if (deferred.get(name) !== run) return;
    deferred.delete(name);
    void render(name);
  };
  deferred.set(name, run);
  const idle = (globalThis as { requestIdleCallback?: (callback: () => void, options: { timeout: number }) => void }).requestIdleCallback;
  if (fn(idle)) idle.call(globalThis, run, { timeout: 100 });
  else setTimeout(run, 0);
}

/** Adds the per-play panner only when it changes something. */
function route(ctx: Ctx, source: AudioNode, options: PlayOptions | undefined, destination: AudioNode): StereoPannerNode | undefined {
  const pan = options ? clamp(options.pan, -1, 1, 0) : 0;
  if (pan !== 0 && fn((ctx as { createStereoPanner?: unknown }).createStereoPanner)) {
    const panner = ctx.createStereoPanner();
    // Preserve the stereo pan law even when the cached source is mono.
    panner.channelCount = 2;
    panner.channelCountMode = 'explicit';
    panner.pan.value = pan;
    source.connect(panner).connect(destination);
    return panner;
  }
  source.connect(destination);
  return undefined;
}

/** Stops `voice` when `signal` aborts. Returns the remover, called once the voice is gone. */
function watch(voice: Voice, signal: AbortSignal): () => void {
  const abort = (): void => voice.stop();
  signal.addEventListener('abort', abort, { once: true });
  return () => { try { signal.removeEventListener('abort', abort); } catch { /* detached */ } };
}

class BufferedVoice implements Voice {
  release: (() => void) | undefined;
  gain: GainNode | undefined;
  panner: StereoPannerNode | undefined;
  constructor(readonly source: AudioBufferSourceNode) {}
  stop(stopSources = true): void {
    voices.delete(this);
    this.release?.();
    this.source.onended = null;
    if (stopSources) { try { this.source.stop(); } catch { /* not started or already stopped */ } }
    detach(this.source);
    detach(this.gain);
    detach(this.panner);
  }
}

function trimVoices(limit: number): void {
  while (voices.size > limit) {
    const oldest = voices.values().next().value!;
    voices.delete(oldest);
    oldest.stop();
  }
}

function register(voice: Voice): void {
  trimVoices(maxVoices - 1);
  voices.add(voice);
}

/**
 * Synthesizes a sound into `destination`, starting `delay` seconds after the context's current time.
 * Returns every node it created (for teardown) and the seconds until it has rung out.
 */
function schedule(ctx: Ctx, name: SoundName, options: PlayOptions | undefined, destination: AudioNode): [AudioNode[], number] {
  const recipe = getRecipe(name);
  const rate = clamp(options?.rate, 0.25, 4, 1);
  const delay = clamp(options?.delay, 0, 10, 0);
  const nodes: AudioNode[] = [];
  try {
    const mix = ctx.createGain();
    nodes.push(mix);
    const panner = route(ctx, mix, options, destination);
    if (panner) nodes.push(panner);
    nodes.push(...synthesize(ctx, recipe, mix, ctx.currentTime + delay, rate, clamp(options?.volume, 0, 2, 1)));
    return [nodes, delay + length(recipe) / rate];
  } catch (error) {
    disconnect(nodes);
    throw error;
  }
}

/** Retirement follows the audio clock, including suspension, rather than wall time. */
function retire(ctx: Ctx, seconds: number, cleanup: () => void): () => void {
  const end = ctx.currentTime + seconds;
  const done = (): void => {
    const left = end - ctx.currentTime;
    if (left > 0 && ctx.state !== 'closed') timer = setTimeout(done, left * 1000);
    else cleanup();
  };
  let timer = setTimeout(done, seconds * 1000);
  return () => clearTimeout(timer);
}

function start(ctx: AudioContext, name: SoundName, options: PlayOptions | undefined): void {
  const destination = bus as GainNode;
  const multiplier = getCategoryVolume(name, options?.category);
  const gain = (options ? clamp(options.volume, 0, 2, 1) : 1) * multiplier;
  if (gain === 0) return;
  const buffer = rendered.get(name);
  if (buffer) {
    // Hot path: one buffer source per play (plus a gain/panner only when asked for).
    const source = ctx.createBufferSource();
    const voice = new BufferedVoice(source);
    try {
      source.buffer = buffer;
      let head: AudioNode = source;
      if (gain !== 1) {
        const level = voice.gain = ctx.createGain();
        level.gain.value = gain;
        head = source.connect(level);
      }
      let delay = 0;
      if (options) {
        const rate = clamp(options.rate, 0.25, 4, 1);
        if (rate !== 1) source.playbackRate.value = rate;
        voice.panner = route(ctx, head, options, destination);
        if (options.signal) voice.release = watch(voice, options.signal);
        delay = clamp(options.delay, 0, 10, 0);
      } else {
        head.connect(destination);
      }
      source.onended = () => voice.stop(false);
      register(voice);
      if (delay) source.start(ctx.currentTime + delay);
      else source.start();
    } catch (error) {
      voice.stop();
      throw error;
    }
    return;
  }
  if (multiplier !== 1) options = { ...options, volume: gain };
  // First play of this sound: synthesize it live now, and render its buffer for next time.
  const [nodes, seconds] = schedule(ctx, name, options, destination);
  let cancel = NOOP;
  let release: (() => void) | undefined;
  const voice: Voice = {
    stop() {
      cancel();
      voices.delete(voice);
      disconnect(nodes);
      release?.();
    },
  };
  try {
    if (options?.signal) release = watch(voice, options.signal);
    cancel = retire(ctx, seconds, () => voice.stop());
    register(voice);
    deferRender(name);
  } catch (error) {
    voice.stop();
    throw error;
  }
}

function flush(): void {
  const ctx = context;
  const pending = queued;
  queued = [];
  if (!ctx || !isEnabled() || ctx.state !== 'running') return;
  const cutoff = now() - STALE_MS;
  const seen = new Set<SoundName>();
  for (const request of pending) {
    // Play each sound at most once per resume, and only if the user is still waiting for it.
    if (request.at < cutoff || request.options?.signal?.aborted || seen.has(request.name)) continue;
    seen.add(request.name);
    try { start(ctx, request.name, request.options); } catch { /* see play() */ }
  }
}

function resume(ctx: AudioContext): Promise<void> {
  if (!resuming) {
    let promise: Promise<void>;
    try {
      promise = Promise.resolve(ctx.resume());
    } catch (error) {
      promise = Promise.reject(error);
    }
    const pending = promise.then(
      () => { if (context === ctx) flush(); },
      () => { if (context === ctx) queued = []; },
    ).finally(() => { if (resuming === pending) resuming = null; });
    resuming = pending;
  }
  return resuming;
}

/**
 * Plays a sound now (or after `options.delay`). Never throws: unknown names, a muted engine, an aborted
 * `options.signal`, a page without a user gesture yet (unless `options.force`), or a browser without Web
 * Audio all make it a silent no-op.
 */
export function play(name: SoundName = 'chime', options?: PlayOptions): void {
  if ((!context && typeof window === 'undefined') || !isEnabled() || !isSound(name) || options?.signal?.aborted || !(options?.force || activated())) return;
  const gap = options?.minInterval;
  const interval = finite(gap) && (gap as number) >= 0 ? gap as number : minInterval;
  const t = now();
  if (interval > 0) {
    const last = lastPlayed.get(name);
    if (last !== undefined && t - last < interval) return;
  }
  const ctx = audio();
  if (!ctx) return;
  watchRecipes();
  lastPlayed.set(name, t);
  if (ctx.state !== 'running') {
    const wait = !eager || !asleep(ctx);
    if (wait) {
      queued = queued.filter(request => request.at >= t - STALE_MS && !request.options?.signal?.aborted);
      if (queued.length === 16) queued.shift();
      queued.push({ name, options: options ? { ...options } : undefined, at: t });
    }
    void resume(ctx);
    if (wait) return;
  }
  try {
    start(ctx, name, options);
  } catch {
    // A browser that rejects a node or parameter must not break the caller's event handler.
  }
}

/**
 * Renders sounds to buffers ahead of time (all of them by default), so their first play is as cheap
 * as every other. Works before any user gesture: rendering is offline and makes no sound.
 * Devices not running at 48 kHz re-render once after the first gesture.
 */
export async function preload(names: readonly SoundName[] = sounds): Promise<boolean> {
  if (!Array.isArray(names)) return false;
  const unique = [...new Set(names)];
  const results = await Promise.all(unique.map(name => isSound(name) ? render(name) : null));
  return results.every((buffer, index) => buffer !== null && rendered.get(unique[index]!) === buffer);
}

/**
 * Schedules a sound onto any context, such as an OfflineAudioContext baking a video soundtrack, at its
 * current time plus `options.delay`. Ignores muting, activation, voices and caches. Returns false for
 * an unknown name or when the context rejects the graph; never throws.
 */
export function renderTo(target: BaseAudioContext, name: SoundName, options?: RenderOptions): boolean {
  if (!isSound(name)) return false;
  let nodes: AudioNode[] = [];
  try {
    const scheduled = schedule(target, name, options, options?.destination ?? target.destination);
    nodes = scheduled[0];
    if (fn((target as AudioContext).resume) && fn((target as AudioContext).close)) {
      // A silent one-frame source supplies an audio-clock completion, including suspension.
      const tail = target.createBufferSource();
      nodes.push(tail);
      tail.buffer = target.createBuffer(1, 1, target.sampleRate);
      tail.onended = () => { tail.onended = null; disconnect(nodes); };
      tail.start(target.currentTime + scheduled[1]);
    }
    return true;
  } catch {
    disconnect(nodes);
    return false;
  }
}

/**
 * Renders one sound to a new stereo AudioBuffer, separate from play()'s cache. `sampleRate` is clamped
 * to 3000–768000 Hz and defaults to the live context's rate, else 48 kHz. Resolves null for an unknown
 * name or where offline rendering is unavailable or fails.
 */
export async function renderBuffer(name: SoundName, options?: { sampleRate?: number }): Promise<AudioBuffer | null> {
  if (!isSound(name)) return null;
  return bake(name, clamp(options?.sampleRate, 3000, 768000, context?.sampleRate ?? FALLBACK_RATE));
}

/**
 * Creates and resumes the audio context. Call it from a user gesture (bind() does this for you on the
 * first pointer or key press) so the first sound starts without delay. Resolves true when running.
 */
export async function unlock(): Promise<boolean> {
  if (!isEnabled() || !activated()) return false;
  const ctx = audio();
  if (!ctx) return false;
  if (ctx.state !== 'running') await resume(ctx);
  return ctx.state === 'running';
}

function watchRecipes(): void {
  if (observingRecipes) return;
  observingRecipes = true;
  observeRecipes(name => {
    const cached = rendered.get(name);
    if (cached) { renderedBytes -= bufferBytes(cached); rendered.delete(name); }
    rendering.delete(name);
    deferred.delete(name);
    lastPlayed.delete(name);
  });
}

/** Tunes voice limits and resume behavior. Unknown or invalid fields are ignored. */
export function configure(options: EngineOptions): void {
  if (!options || typeof options !== 'object') return;
  if (options.respectReducedMotion === true && !hasExplicitVolume() && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)')?.matches) setVolume(0.5);
  if (finite(options.maxVoices) && options.maxVoices! >= 1) maxVoices = Math.min(64, Math.floor(options.maxVoices!));
  trimVoices(maxVoices);
  if (finite(options.minInterval) && options.minInterval! >= 0) minInterval = options.minInterval!;
  if (options.resume === 'queue' || options.resume === 'eager') eager = options.resume === 'eager';
}

/** Stops every sound that is currently playing. */
export function stopAll(): void {
  queued = [];
  for (const voice of [...voices]) voice.stop();
  voices.clear();
}

/** Number of sounds currently playing. */
export function activeVoices(): number {
  return voices.size;
}

/**
 * The last node before the speakers, or null before the first sound. Connect an AnalyserNode or a
 * MediaStreamDestination to it to visualize or record the output.
 */
export function getOutput(): AudioNode | null {
  return output;
}

/**
 * Stops everything, closes the audio context, removes its page listeners and forgets rendered buffers.
 * The next play starts fresh.
 */
export async function dispose(): Promise<void> {
  stopAll();
  activationSeen = false;
  for (const remove of listeners) remove();
  listeners = [];
  const ctx = context;
  context = null;
  bus = null;
  output = null;
  resuming = null;
  clearCache();
  renderRate = FALLBACK_RATE;
  noiseSamples.clear();
  noiseBuffers = new WeakMap();
  lastPlayed.clear();
  if (ctx && fn(ctx.close)) {
    try { await ctx.close(); } catch { /* already closed */ }
  }
}
