import { SimpleFilter, SoundTouch, WebAudioBufferSource } from 'soundtouchjs';

/**
 * Audio editing on plain Float32Arrays, with no Angular and no AudioContext in it.
 * Clips are treated as immutable: every operation returns a new clip, which is what
 * makes undo trivial (just keep the old track list).
 *
 * All clips in a project share one sample rate (the AudioContext's), so mixing never resamples.
 */

export interface Clip {
  sampleRate: number;
  /** One Float32Array per channel (1 = mono, 2 = stereo). All the same length. */
  channels: Float32Array[];
}

export interface Track {
  id: number;
  name: string;
  clip: Clip;
  /** Where the clip starts on the timeline, in seconds. */
  offset: number;
  /** Mixer volume in dB (0 = unchanged). */
  gainDb: number;
  muted: boolean;
  solo: boolean;
}

export interface Effects {
  /** Shift pitch by this many semitones without changing speed. */
  semitones: number;
  /** 1 = same speed, 2 = twice as fast, without changing pitch. */
  tempo: number;
  /** Volume change in dB. */
  gainDb: number;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);

export const frames = (c: Clip) => c.channels[0]?.length ?? 0;
export const duration = (c: Clip) => frames(c) / c.sampleRate;

export function trackEnd(t: Track): number {
  return t.offset + duration(t.clip);
}

/** Total length of the timeline: where the last track ends. */
export function timelineLength(tracks: Track[]): number {
  return tracks.reduce((max, t) => Math.max(max, trackEnd(t)), 0);
}

/** Decodes any audio the browser understands into a Clip. */
export async function decodeClip(ctx: BaseAudioContext, data: ArrayBuffer): Promise<Clip> {
  const buffer = await ctx.decodeAudioData(data);
  const channels: Float32Array[] = [];
  for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i).slice());
  return { sampleRate: buffer.sampleRate, channels };
}

/** The part of a clip between two times (seconds, relative to the clip start). */
export function slice(c: Clip, startSec: number, endSec: number): Clip {
  const [a, b] = frameRange(c, startSec, endSec);
  return { sampleRate: c.sampleRate, channels: c.channels.map(ch => ch.slice(a, b)) };
}

/** Removes the range and joins what is left. */
export function removeRange(c: Clip, startSec: number, endSec: number): Clip {
  const [a, b] = frameRange(c, startSec, endSec);
  return {
    sampleRate: c.sampleRate,
    channels: c.channels.map(ch => concat([ch.subarray(0, a), ch.subarray(b)])),
  };
}

/** Applies pitch / speed / loudness to part of a clip and splices the result back in. */
export function applyEffects(c: Clip, startSec: number, endSec: number, fx: Effects): Clip {
  const [a, b] = frameRange(c, startSec, endSec);
  const region = c.channels.map(ch => ch.slice(a, b));

  let processed =
    fx.semitones !== 0 || fx.tempo !== 1 ? stretch(region, c.sampleRate, fx.semitones, fx.tempo) : region;

  if (fx.gainDb !== 0) {
    const g = dbToGain(fx.gainDb);
    processed = processed.map(ch => ch.map(v => clampUnit(v * g)));
  }

  return {
    sampleRate: c.sampleRate,
    channels: c.channels.map((ch, i) => concat([ch.subarray(0, a), processed[i], ch.subarray(b)])),
  };
}

/** Scales the range so its loudest sample reaches `targetDb` (e.g. -1 dBFS). */
export function normalize(c: Clip, startSec: number, endSec: number, targetDb = -1): Clip {
  const [a, b] = frameRange(c, startSec, endSec);
  let peak = 0;
  for (const ch of c.channels) for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(ch[i]));
  if (peak === 0) return c;
  return applyEffects(c, startSec, endSec, { semitones: 0, tempo: 1, gainDb: targetDb - 20 * Math.log10(peak) });
}

/** The loudest sample in the range, 0 to 1. */
export function peakOf(c: Clip, startSec: number, endSec: number): number {
  const [a, b] = frameRange(c, startSec, endSec);
  let peak = 0;
  for (const ch of c.channels) for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(ch[i]));
  return peak;
}

/** Which tracks you hear: if any are soloed, only those; otherwise everything not muted. */
export function audibleTracks(tracks: Track[]): Track[] {
  return tracks.some(t => t.solo) ? tracks.filter(t => t.solo) : tracks.filter(t => !t.muted);
}

/** Adds all audible tracks together into one stereo clip. */
export function mixdown(tracks: Track[], sampleRate: number): Clip {
  const audible = audibleTracks(tracks);
  const total = Math.ceil(timelineLength(audible) * sampleRate);
  const left = new Float32Array(total);
  const right = new Float32Array(total);

  for (const t of audible) {
    const gain = dbToGain(t.gainDb);
    const start = Math.round(t.offset * sampleRate);
    const l = t.clip.channels[0];
    const r = t.clip.channels[1] ?? l; // mono plays in both ears
    for (let i = 0; i < l.length && start + i < total; i++) {
      left[start + i] += l[i] * gain;
      right[start + i] += r[i] * gain;
    }
  }
  for (let i = 0; i < total; i++) {
    left[i] = clampUnit(left[i]);
    right[i] = clampUnit(right[i]);
  }
  return { sampleRate, channels: [left, right] };
}

/** 16-bit PCM WAV file. */
export function encodeWav(c: Clip): Blob {
  const channels = c.channels.length;
  const n = frames(c);
  const bytes = n * channels * 2;
  const view = new DataView(new ArrayBuffer(44 + bytes));
  const text = (at: number, s: string) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));

  text(0, 'RIFF');
  view.setUint32(4, 36 + bytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, c.sampleRate, true);
  view.setUint32(28, c.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, bytes, true);

  let at = 44;
  for (let i = 0; i < n; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const s = clampUnit(c.channels[ch][i]);
      view.setInt16(at, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      at += 2;
    }
  }
  return new Blob([view], { type: 'audio/wav' });
}

/** Loudest absolute sample per pixel column, for drawing a waveform. */
export function waveformPeaks(c: Clip, columns: number, secondsPerColumn: number): Float32Array {
  const out = new Float32Array(columns);
  const perColumn = secondsPerColumn * c.sampleRate;
  for (let x = 0; x < columns; x++) {
    const from = Math.floor(x * perColumn);
    const to = Math.min(frames(c), Math.ceil((x + 1) * perColumn));
    let peak = 0;
    for (const ch of c.channels) for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(ch[i]));
    out[x] = peak;
  }
  return out;
}

// --- internals ---------------------------------------------------------------

function frameRange(c: Clip, startSec: number, endSec: number): [number, number] {
  const n = frames(c);
  const a = Math.max(0, Math.min(n, Math.round(startSec * c.sampleRate)));
  const b = Math.max(a, Math.min(n, Math.round(endSec * c.sampleRate)));
  return [a, b];
}

const clampUnit = (v: number) => Math.max(-1, Math.min(1, v));

function concat(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Pitch shift and time stretch using SoundTouch.
 * The stretcher holds back its last samples, so we feed it a second of silence after the
 * audio and cut the result to the expected length (frames / tempo).
 */
function stretch(region: Float32Array[], sampleRate: number, semitones: number, tempo: number): Float32Array[] {
  const n = region[0].length;
  if (n === 0) return region;

  const padded = region.map(ch => {
    const p = new Float32Array(n + sampleRate);
    p.set(ch);
    return p;
  });

  const soundTouch = new SoundTouch();
  soundTouch.tempo = tempo;
  soundTouch.pitchSemitones = semitones;
  const source = new WebAudioBufferSource({
    length: padded[0].length,
    numberOfChannels: padded.length,
    sampleRate,
    getChannelData: i => padded[Math.min(i, padded.length - 1)],
  });
  const filter = new SimpleFilter(source, soundTouch);

  const want = Math.max(1, Math.round(n / tempo));
  const out = padded.map(() => new Float32Array(want));
  const chunk = new Float32Array(8192 * 2); // interleaved stereo
  let written = 0;

  while (written < want) {
    const got = filter.extract(chunk, 8192);
    if (got === 0) break;
    const take = Math.min(got, want - written);
    for (let i = 0; i < take; i++) {
      out[0][written + i] = chunk[i * 2];
      if (out.length > 1) out[1][written + i] = chunk[i * 2 + 1];
    }
    written += take;
  }
  return out;
}
