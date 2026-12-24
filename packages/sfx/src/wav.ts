/**
 * WAV export, so native apps can bundle files rendered from the same recipes. Pure and
 * dependency-free: runs in browsers and Node, and is kept out of the main entry (import "@bloxwap/sfx/wav").
 */

/** Anything shaped like an AudioBuffer: a Web Audio buffer, or the result of trimSilence(). */
export interface AudioBufferLike {
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  /** Sample frames per channel. */
  readonly length: number;
  getChannelData(channel: number): Float32Array;
}

/** Output format for encodeWav(). */
export interface WavOptions {
  /** 16 or 24 for integer PCM, 32 for IEEE float. Default 16. */
  bitDepth?: 16 | 24 | 32;
  /** 1 averages every channel into mono; 2 copies a mono source to both sides or keeps the first two. Default: the buffer's. */
  channels?: 1 | 2;
}

/** Options for trimSilence(). */
export interface TrimOptions {
  /** Audio this far below the peak counts as silence. Default -60 (dB). */
  thresholdDb?: number;
  /** Milliseconds kept after the last audible sample. Default 20. */
  padMs?: number;
}

/** Trimmed audio: plain channel arrays that also satisfy AudioBufferLike. */
export interface TrimmedAudio extends AudioBufferLike {
  readonly channels: Float32Array[];
}

const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

const describe = (value: unknown): string => {
  try { return String(value); } catch { return Object.prototype.toString.call(value); }
};

function validateBuffer(buffer: AudioBufferLike): { sources: number; frames: number } {
  if (!buffer || typeof buffer.getChannelData !== 'function') throw new RangeError('buffer must be an AudioBufferLike');
  const { numberOfChannels: sources, length: frames } = buffer;
  if (!Number.isInteger(sources) || sources < 1 || sources > 32) throw new RangeError(`numberOfChannels must be 1–32, got ${describe(sources)}`);
  if (!Number.isInteger(frames) || frames < 0) throw new RangeError(`length must be a whole number of frames, got ${describe(frames)}`);
  return { sources, frames };
}

function readChannels(buffer: AudioBufferLike, count: number): Float32Array[] {
  return Array.from({ length: count }, (_, c) => {
    const data = buffer.getChannelData(c);
    if (!data || typeof data.length !== 'number') throw new RangeError(`channel ${c} data is invalid`);
    return data;
  });
}

/** Clamps to [-1, 1]; NaN (and a short channel's missing samples) become silence. */
const clamp = (x: number): number => (x > 1 ? 1 : x < -1 ? -1 : x || 0);

/** Asymmetric scaling so -1 and 1 hit the integer range's ends exactly. */
function quantize(x: number, neg: number): number {
  const s = clamp(x);
  return Math.floor((s < 0 ? s * neg : s * (neg - 1)) + 0.5);
}

function writeStereo(a: Float32Array, b: Float32Array, view: DataView, p: number, frames: number, bitDepth: 16 | 24 | 32): void {
  if (bitDepth === 32) {
    for (let i = 0; i < frames; i++, p += 8) {
      view.setFloat32(p, clamp(a[i]!), true);
      view.setFloat32(p + 4, clamp(b[i]!), true);
    }
  } else if (bitDepth === 16) {
    for (let i = 0; i < frames; i++, p += 4) {
      view.setUint32(p, (quantize(a[i]!, 32768) & 0xffff) | (quantize(b[i]!, 32768) << 16), true);
    }
  } else {
    for (let i = 0; i < frames; i++, p += 6) {
      const l = quantize(a[i]!, 8388608);
      const r = quantize(b[i]!, 8388608);
      view.setUint32(p, (l & 0xffffff) | (r << 24), true);
      view.setUint16(p + 4, (r >> 8) & 0xffff, true);
    }
  }
}

function writeDownmix2(a: Float32Array, b: Float32Array, view: DataView, p: number, limit: number, bitDepth: 16 | 24 | 32): void {
  if (bitDepth === 32) {
    for (let i = 0; i < limit; i++, p += 4) view.setFloat32(p, clamp((a[i]! + b[i]!) * 0.5), true);
  } else if (bitDepth === 16) {
    const even = limit & ~1;
    for (let i = 0; i < even; i += 2, p += 4) {
      view.setUint32(p, (quantize((a[i]! + b[i]!) * 0.5, 32768) & 0xffff) | (quantize((a[i + 1]! + b[i + 1]!) * 0.5, 32768) << 16), true);
    }
    if (limit & 1) view.setInt16(p, quantize((a[even]! + b[even]!) * 0.5, 32768), true);
  } else {
    const even = limit & ~1;
    for (let i = 0; i < even; i += 2, p += 6) {
      const v0 = quantize((a[i]! + b[i]!) * 0.5, 8388608);
      const v1 = quantize((a[i + 1]! + b[i + 1]!) * 0.5, 8388608);
      view.setUint32(p, (v0 & 0xffffff) | (v1 << 24), true);
      view.setUint16(p + 4, (v1 >> 8) & 0xffff, true);
    }
    if (limit & 1) {
      const v = quantize((a[even]! + b[even]!) * 0.5, 8388608);
      view.setUint16(p, v & 0xffff, true);
      view.setUint8(p + 2, (v >> 16) & 0xff);
    }
  }
}

function writeChannel(data: Float32Array, view: DataView, p: number, limit: number, stride: number, bitDepth: 16 | 24 | 32): void {
  if (bitDepth === 32) {
    for (let i = 0; i < limit; i++, p += stride) view.setFloat32(p, clamp(data[i]!), true);
  } else if (bitDepth === 16) {
    for (let i = 0; i < limit; i++, p += stride) view.setInt16(p, quantize(data[i]!, 32768), true);
  } else {
    for (let i = 0; i < limit; i++, p += stride) {
      const v = quantize(data[i]!, 8388608);
      view.setUint16(p, v & 0xffff, true);
      view.setUint8(p + 2, (v >> 16) & 0xff);
    }
  }
}

/**
 * Encodes audio as a RIFF/WAVE file: little-endian, interleaved, samples clamped to [-1, 1]. 16/24-bit
 * are integer PCM (format 1); 32-bit is IEEE float (format 3, with the fact chunk the spec requires).
 * Throws a RangeError for an invalid format or a buffer too large for WAV's 4 GiB limit.
 */
export function encodeWav(buffer: AudioBufferLike, options?: WavOptions): ArrayBuffer {
  const { sources, frames } = validateBuffer(buffer);
  const opts = options ?? {};
  const bitDepth = opts.bitDepth ?? 16;
  const channels = opts.channels ?? sources;
  if (bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) throw new RangeError(`bitDepth must be 16, 24 or 32, got ${describe(bitDepth)}`);
  if (opts.channels !== undefined && channels !== 1 && channels !== 2) throw new RangeError(`channels must be 1 or 2, got ${describe(channels)}`);
  const bytes = bitDepth / 8;
  const blockAlign = channels * bytes;
  const sampleRate = Math.round(buffer.sampleRate);
  if (!(sampleRate >= 1 && sampleRate * blockAlign <= 0xffffffff)) throw new RangeError(`sampleRate out of range: ${describe(buffer.sampleRate)}`);
  const float = bitDepth === 32;
  const fmtSize = float ? 18 : 16;
  // RIFF + fmt + (float: fact) + data chunk headers: 44 bytes for PCM, 58 for float.
  const header = 12 + 8 + fmtSize + (float ? 12 : 0) + 8;
  const dataSize = frames * blockAlign;
  // Chunks are word aligned: an odd-sized data chunk (24-bit mono, odd length) gets a pad byte.
  const pad = dataSize & 1;
  if (header - 8 + dataSize + pad > 0xffffffff) throw new RangeError('audio is too long for a WAV file (4 GiB limit)');

  const inputs = readChannels(buffer, sources);

  const out = new ArrayBuffer(header + dataSize + pad);
  const view = new DataView(out);
  let p = 0;
  const text = (value: string) => { for (let i = 0; i < 4; i++) view.setUint8(p++, value.charCodeAt(i)); };
  const u16 = (value: number) => { view.setUint16(p, value, true); p += 2; };
  const u32 = (value: number) => { view.setUint32(p, value, true); p += 4; };
  text('RIFF'); u32(header - 8 + dataSize + pad); text('WAVE');
  text('fmt '); u32(fmtSize); u16(float ? 3 : 1); u16(channels); u32(sampleRate); u32(sampleRate * blockAlign);
  u16(blockAlign); u16(bitDepth);
  if (float) { u16(0); text('fact'); u32(4); u32(frames); }
  text('data'); u32(dataSize);

  if (channels === 1 && sources > 1) {
    // Downmix in double precision, summing in channel order, before clamping and quantization.
    const a = inputs[0]!, b = inputs[1]!;
    if (sources === 2 && a.length >= frames && b.length >= frames) {
      writeDownmix2(a, b, view, header, frames, bitDepth);
    } else {
      const neg = 2 ** (bitDepth - 1);
      p = header;
      for (let i = 0; i < frames; i++, p += bytes) {
        let sum = 0;
        for (let c = 0; c < sources; c++) {
          const ch = inputs[c]!;
          if (i < ch.length) sum += ch[i]!;
        }
        const s = sum / sources;
        if (float) view.setFloat32(p, clamp(s), true);
        else {
          const v = quantize(s, neg);
          view.setUint16(p, v & 0xffff, true);
          if (bitDepth === 24) view.setUint8(p + 2, (v >> 16) & 0xff);
        }
      }
    }
    return out;
  }
  if (channels === 2) {
    const a = inputs[0]!, b = inputs[sources > 1 ? 1 : 0]!;
    if (a.length >= frames && b.length >= frames) {
      // Single-pass sequential stereo interleaving touches every output cache line once.
      writeStereo(a, b, view, header, frames, bitDepth);
      return out;
    }
  }
  // Each channel is written at an interleaved stride with monomorphic Float32Array loads.
  for (let c = 0; c < channels; c++) {
    const data = inputs[Math.min(c, sources - 1)]!;
    writeChannel(data, view, header + c * bytes, Math.min(frames, data.length), blockAlign, bitDepth);
  }
  return out;
}

/**
 * Cuts the tail once audio stays below `thresholdDb` relative to the buffer's peak, keeping `padMs`
 * after the last audible sample. Never lengthens the buffer; copies the kept samples.
 */
export function trimSilence(buffer: AudioBufferLike, options?: TrimOptions): TrimmedAudio {
  const { sources: numberOfChannels, frames: length } = validateBuffer(buffer);
  const { sampleRate } = buffer;
  if (!(sampleRate > 0 && Number.isFinite(sampleRate))) throw new RangeError(`sampleRate out of range: ${describe(sampleRate)}`);
  const opts = options ?? {};
  const data = readChannels(buffer, numberOfChannels);
  let peak = 0;
  for (const samples of data) {
    const limit = Math.min(length, samples.length);
    for (let i = 0; i < limit; i++) {
      const a = Math.abs(samples[i]!);
      if (a > peak) {
        if (a >= 1) { peak = 1; break; }
        peak = a;
      }
    }
    if (peak === 1) break;
  }
  const threshold = Math.max(Number.MIN_VALUE, peak * 10 ** (Math.min(0, finite(opts.thresholdDb, -60)) / 20));
  let end = 0;
  if (peak > 0) {
    const negThreshold = -threshold;
    for (const samples of data) {
      for (let i = Math.min(length, samples.length) - 1; i >= end; i--) {
        const x = samples[i]!;
        if (x >= threshold || x <= negThreshold) { end = i + 1; break; }
      }
    }
  }
  const kept = Math.min(length, end + Math.round((Math.max(0, finite(opts.padMs, 20)) * sampleRate) / 1000));
  const channels = data.map((samples) => {
    if (samples.length >= kept) return samples.slice(0, kept);
    const copy = new Float32Array(kept);
    copy.set(samples);
    return copy;
  });
  return { channels, sampleRate, length: kept, numberOfChannels: channels.length, getChannelData: (c) => channels[c] as Float32Array };
}
