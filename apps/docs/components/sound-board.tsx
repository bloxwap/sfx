'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX, Zap } from 'lucide-react';
import { getOutput, play, preload, sounds, type BuiltinSoundName as SoundName } from '@bloxwap/sfx';
import { useSoundPreference } from '@bloxwap/sfx/react';
import { CopyButton } from './copy-button';
import { GROUPS, KEYS, describe } from '@/lib/catalog';

/** Keyboard key → sound, in pad order (QWERTY rows), so the board plays like a sampler. */
const ALL_SOUNDS: readonly SoundName[] = GROUPS.flatMap((group) => group.sounds);
const KEY_TO_SOUND = new Map<string, SoundName>();
ALL_SOUNDS.forEach((name, index) => { if (KEYS[index]) KEY_TO_SOUND.set(KEYS[index], name); });
const SOUND_TO_KEY = new Map([...KEY_TO_SOUND].map(([key, name]) => [name, key]));

/** Point cloud: log-spaced frequency bands × frames of history, and the fixed camera angle (radians). */
const CLOUD_COLS = 64;
const CLOUD_ROWS = 48;
const CLOUD_VIEW = { yaw: -0.1, pitch: 0.35 };
const COS_YAW = Math.cos(CLOUD_VIEW.yaw), SIN_YAW = Math.sin(CLOUD_VIEW.yaw);
const COS_PITCH = Math.cos(CLOUD_VIEW.pitch), SIN_PITCH = Math.sin(CLOUD_VIEW.pitch);
const LEVEL_LUT = Float32Array.from({ length: 256 }, (_, peak) => (peak / 255) ** 1.4);
const COL_X_COS_YAW = Float32Array.from({ length: CLOUD_COLS }, (_, c) => (((c / (CLOUD_COLS - 1)) * 2 - 1) * 1.8) * COS_YAW);
const COL_X_SIN_YAW = Float32Array.from({ length: CLOUD_COLS }, (_, c) => (((c / (CLOUD_COLS - 1)) * 2 - 1) * 1.8) * SIN_YAW);
const ROW_Z_SIN_YAW = Float32Array.from({ length: CLOUD_ROWS }, (_, age) => ((age / (CLOUD_ROWS - 1)) * 2 - 1) * SIN_YAW);
const ROW_Z_COS_YAW = Float32Array.from({ length: CLOUD_ROWS }, (_, age) => ((age / (CLOUD_ROWS - 1)) * 2 - 1) * COS_YAW);
const ROW_FADE = Float32Array.from({ length: CLOUD_ROWS }, (_, age) => 1 - (age / CLOUD_ROWS) * 0.75);

/** Slider defaults; Reset returns every slider here. */
const DEFAULTS = { master: 0.8, gain: 1, rate: 1, pan: 0 };

function snippet(name: SoundName, volume: number, rate: number, pan: number): string {
  const options = [
    volume !== 1 && `volume: ${volume}`,
    rate !== 1 && `rate: ${rate}`,
    pan !== 0 && `pan: ${pan}`,
  ].filter(Boolean);
  return `play('${name}'${options.length ? `, { ${options.join(', ')} }` : ''});`;
}

const SoundPad = memo(function SoundPad({ name, color, selected, flash, hoverPlay, onTrigger }: {
  name: SoundName;
  color: string;
  selected: boolean;
  flash: number;
  hoverPlay: boolean;
  onTrigger: (name: SoundName) => void;
}) {
  const key = SOUND_TO_KEY.get(name);
  return <button
    type="button"
    className={`pad${selected ? ' pad--last' : ''}`}
    style={{ '--pad': color } as React.CSSProperties}
    onClick={() => onTrigger(name)}
    onPointerEnter={(event) => { if (hoverPlay && event.pointerType === 'mouse' && event.buttons === 0) onTrigger(name); }}
    aria-label={`Play ${name}: ${describe(name)}`}
    aria-keyshortcuts={key}
  >
    {flash > 0 ? <span key={flash} className="pad-flash" aria-hidden="true" /> : null}
    <span className="pad-name">{name}</span>
    <span className="pad-description">{describe(name)}</span>
    {key && <kbd className="pad-key">{key.toUpperCase()}</kbd>}
  </button>;
});

export function SoundBoard() {
  const [last, setLast] = useState<SoundName>('chime');
  const [flash, setFlash] = useState<Record<string, number>>({});
  const { volume: master, enabled, setVolume: setMaster, setEnabled } = useSoundPreference();
  const muted = !enabled;
  const setMuted = (value: boolean) => setEnabled(!value);
  const [hoverPlay, setHoverPlay] = useState(true);
  const [rate, setRate] = useState(DEFAULTS.rate);
  const [pan, setPan] = useState(DEFAULTS.pan);
  const [gain, setGain] = useState(DEFAULTS.gain);
  const changed = master !== DEFAULTS.master || gain !== DEFAULTS.gain || rate !== DEFAULTS.rate || pan !== DEFAULTS.pan;

  function reset() {
    setMaster(DEFAULTS.master);
    setGain(DEFAULTS.gain);
    setRate(DEFAULTS.rate);
    setPan(DEFAULTS.pan);
  }
  const [sequence, setSequence] = useState(false);
  const [ready, setReady] = useState(false);
  const boardRoot = useRef<HTMLDivElement>(null);
  const scope = useRef<HTMLCanvasElement>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const analyserOutput = useRef<AudioNode | null>(null);
  const sequenceController = useRef<AbortController | null>(null);
  const detachAnalyser = useCallback(() => {
    if (analyser.current) {
      try { analyserOutput.current?.disconnect(analyser.current); } catch { /* output was disposed */ }
      analyser.current.disconnect();
    }
    analyser.current = null;
    analyserOutput.current = null;
  }, []);
  const wakeScope = useRef<(() => void) | null>(null);
  const timers = useRef<number[]>([]);


  const trigger = useCallback((name: SoundName, signal?: AbortSignal) => {
    play(name, { volume: gain, rate, pan, ...(signal ? { signal } : {}) });
    setLast(name);
    setFlash((current) => ({ ...current, [name]: (current[name] ?? 0) + 1 }));
    // The master output exists once the first sound has created the audio context.
    const output = getOutput();
    if (analyserOutput.current !== output) detachAnalyser();
    if (!analyser.current) {
      if (output) {
        const node = output.context.createAnalyser();
        node.fftSize = 2048;
        output.connect(node);
        analyser.current = node;
        analyserOutput.current = output;
      }
    }
    wakeScope.current?.();
  }, [gain, rate, pan, detachAnalyser]);
  const latestTrigger = useRef(trigger);
  latestTrigger.current = trigger;

  // Render all sounds ahead of time after the first gesture, so every later play is one buffer node.
  const warming = useRef<Promise<void> | null>(null);
  const warm = useCallback(() => {
    if (warming.current) return;
    warming.current = preload().then(loaded => {
      setReady(loaded);
      if (!loaded) warming.current = null;
    }, () => { warming.current = null; });
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (!boardRoot.current?.contains(document.activeElement)) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      const name = KEY_TO_SOUND.get(event.key.toLowerCase());
      if (!name) return;
      event.preventDefault();
      warm();
      latestTrigger.current(name);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [warm]);

  // Point cloud: a spectrum waterfall drawn in perspective. Runs only while sound is audible and
  // visible with full motion; reduced motion keeps a static grid, and silence schedules no rAF.
  useEffect(() => {
    const canvas = scope.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const color = getComputedStyle(canvas).color;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const history = new Float32Array(CLOUD_COLS * CLOUD_ROWS);
    let head = 0;
    let frame = 0;
    let quiet = CLOUD_ROWS;
    let inView = true;
    let bins: Uint8Array<ArrayBuffer> | null = null;
    let edges: Int32Array | null = null;
    let sampled: AnalyserNode | null = null;
    let renderedWidth = -1;
    let renderedHeight = -1;

    // Pushes one row of log-spaced band peaks (60 Hz–16 kHz) and returns the loudest band.
    function sample(node: AnalyserNode): number {
      if (sampled !== node) { sampled = node; bins = null; edges = null; }
      bins ??= new Uint8Array(node.frequencyBinCount);
      if (!edges) {
        const binHz = node.context.sampleRate / 2 / node.frequencyBinCount;
        edges = new Int32Array(CLOUD_COLS + 1);
        for (let c = 0; c <= CLOUD_COLS; c++) {
          const bin = Math.floor((60 * (16000 / 60) ** (c / CLOUD_COLS)) / binHz);
          edges[c] = Math.min(Math.max(bin, c ? edges[c - 1] + 1 : 0), node.frequencyBinCount);
        }
      }
      node.getByteFrequencyData(bins);
      head = (head + 1) % CLOUD_ROWS;
      const row = head * CLOUD_COLS;
      let loudest = 0;
      for (let c = 0; c < CLOUD_COLS; c++) {
        let peak = 0;
        for (let b = edges[c]; b < edges[c + 1]; b++) peak = Math.max(peak, bins[b]);
        const level = LEVEL_LUT[peak]!;
        history[row + c] = level;
        loudest = Math.max(loudest, level);
      }
      return loudest;
    }

    function render() {
      if (!canvas || !context) return;
      const { width, height } = canvas;
      context.clearRect(0, 0, width, height);
      context.fillStyle = color;
      const halfWidth = width / 2;
      // Fit the front row to the width, and the front peaks plus the grid's front edge to the height.
      const focal = Math.min(width * 0.8, height * 2.4);
      const horizon = height * 0.9 - focal * 0.112;
      // Oldest row (back) first, so nearer points paint over farther ones.
      for (let age = CLOUD_ROWS - 1; age >= 0; age--) {
        const row = ((head - age + CLOUD_ROWS) % CLOUD_ROWS) * CLOUD_COLS;
        const zSinYaw = ROW_Z_SIN_YAW[age]!;
        const zCosYaw = ROW_Z_COS_YAW[age]!;
        const fade = ROW_FADE[age]!;
        const baseAlpha = Math.min(1, 0.32 * fade);
        let alpha = baseAlpha;
        context.globalAlpha = baseAlpha;
        for (let c = 0; c < CLOUD_COLS; c++) {
          const level = history[row + c]!;
          const y = level * 1.3;
          const rx = COL_X_COS_YAW[c]! + zSinYaw;
          const rz = zCosYaw - COL_X_SIN_YAW[c]!;
          const ry = y * COS_PITCH + rz * SIN_PITCH;
          const depth = 4 + rz * COS_PITCH - y * SIN_PITCH;
          const scale = focal / depth;
          const size = Math.max(ratio, scale * (0.012 + level * 0.02));
          const nextAlpha = level > 0 ? Math.min(1, (0.32 + level * 0.9) * fade) : baseAlpha;
          if (nextAlpha !== alpha) {
            alpha = nextAlpha;
            context.globalAlpha = nextAlpha;
          }
          context.fillRect(halfWidth + rx * scale - size / 2, horizon - ry * scale - size / 2, size, size);
        }
      }
      context.globalAlpha = 1;
    }

    function tick() {
      frame = 0;
      const node = analyser.current;
      const loudest = node ? sample(node) : 0;
      render();
      quiet = loudest > 0.002 ? 0 : quiet + 1;
      // Keep scrolling until the last audible row has left the back of the cloud.
      schedule();
    }
    function schedule() {
      if (inView && !reducedMotion.matches && quiet < CLOUD_ROWS && !frame) frame = requestAnimationFrame(tick);
    }
    function wake() {
      quiet = 0;
      schedule();
    }
    function onMotionChange() {
      if (!reducedMotion.matches) { schedule(); return; }
      cancelAnimationFrame(frame);
      frame = 0;
      history.fill(0);
      render();
    }
    wakeScope.current = wake;

    function resize() {
      if (!canvas) return;
      const width = canvas.clientWidth * ratio;
      const height = canvas.clientHeight * ratio;
      if (width === renderedWidth && height === renderedHeight) return;
      renderedWidth = width;
      renderedHeight = height;
      canvas.width = width;
      canvas.height = height;
      render();
    }
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(canvas);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      inView = entry?.isIntersecting ?? true;
      if (!inView) { cancelAnimationFrame(frame); frame = 0; }
      else schedule();
    });
    visibilityObserver.observe(canvas);
    reducedMotion.addEventListener('change', onMotionChange);
    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      reducedMotion.removeEventListener('change', onMotionChange);
      wakeScope.current = null;
    };
  }, []);

  useEffect(() => () => { timers.current.forEach(clearTimeout); sequenceController.current?.abort(); detachAnalyser(); }, [detachAnalyser]);

  function playAll() {
    timers.current.forEach(clearTimeout);
    sequenceController.current?.abort();
    if (sequence) { timers.current = []; setSequence(false); return; }
    warm();
    setSequence(true);
    const controller = new AbortController();
    sequenceController.current = controller;
    timers.current = ALL_SOUNDS.map((name, index) => window.setTimeout(() => {
      latestTrigger.current(name, controller.signal);
      if (index === ALL_SOUNDS.length - 1) setSequence(false);
    }, index * 650));
  }

  const call = snippet(last, gain, rate, pan);

  return <div ref={boardRoot} className="board" onPointerDownCapture={warm}>
    <div className="board-toolbar">
      <canvas ref={scope} className="board-scope" role="img" aria-label="Live frequency spectrum of the current sound" />
      <div className="board-controls">
        <label className="board-slider"><span>Master</span><input type="range" min={0} max={1} step={0.01} value={master} onChange={(e) => setMaster(Number(e.target.value))} aria-label="Master volume" /><output>{Math.round(master * 100)}%</output></label>
        <label className="board-slider"><span>Voice</span><input type="range" min={0} max={1.5} step={0.05} value={gain} onChange={(e) => setGain(Number(e.target.value))} aria-label="Per-sound volume" /><output>{gain.toFixed(2)}</output></label>
        <label className="board-slider"><span>Rate</span><input type="range" min={0.5} max={2} step={0.05} value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="Playback rate" /><output>{rate.toFixed(2)}×</output></label>
        <label className="board-slider"><span>Pan</span><input type="range" min={-1} max={1} step={0.1} value={pan} onChange={(e) => setPan(Number(e.target.value))} aria-label="Stereo pan" /><output>{pan > 0 ? 'R' : pan < 0 ? 'L' : 'C'}{pan ? Math.abs(pan).toFixed(1) : ''}</output></label>
        <div className="board-buttons" data-hig-density="compact">
          <button type="button" className="hig-button" data-intent="secondary" onClick={playAll}>{sequence ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}{sequence ? 'Stop' : 'Play all'}</button>
          <button type="button" className="hig-button" data-intent="secondary" aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}Mute sounds</button>
          <button type="button" className="hig-button" data-intent="secondary" onClick={reset} disabled={!changed} title="Reset master, voice, rate and pan to their defaults"><RotateCcw aria-hidden="true" />Reset</button>
          <label className="board-switch">
            <button type="button" role="switch" aria-checked={hoverPlay} onClick={() => setHoverPlay((on) => !on)}><i /></button>
            Play on hover
          </label>
          <span className="board-status" role="status" title="Sounds are rendered once, then every play is a single buffer node"><Zap aria-hidden="true" />{ready ? 'Pre-rendered' : 'Live synth'}</span>
        </div>
      </div>
    </div>
    <div className="board-groups">
      {GROUPS.map((group) => <section key={group.title} className="board-group" aria-label={group.title}>
        <h3>{group.title}</h3>
        <div className="board-pads">
          {group.sounds.map((name) => <SoundPad
            key={name}
            name={name}
            color={group.color}
            selected={last === name}
            flash={flash[name] ?? 0}
            hoverPlay={hoverPlay}
            onTrigger={trigger}
          />)}
        </div>
      </section>)}
    </div>
    <div className="board-snippet">
      <code>{call}</code>
      <CopyButton text={call} label="Copy play call" />
    </div>
    <p className="board-hint">Tip: while focus is inside the board, press the keys on the pads to play. {sounds.length} sounds, no audio files.</p>
  </div>;
}
