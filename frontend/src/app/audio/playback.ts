import { Clip, Track, dbToGain, duration, frames } from './audio-engine';

/**
 * Plays tracks through the Web Audio API. The AudioContext is made on first use, because browsers
 * only let audio start after a user action. Decoded buffers are cached per clip, so replaying is cheap.
 */
export class Player {
  private audio?: AudioContext;
  private buffers = new WeakMap<Clip, AudioBuffer>();
  private sources: AudioBufferSourceNode[] = [];
  private frame = 0;
  private from = 0;
  private to = 0;
  private startedAt = 0;
  private onTick: (time: number) => void = () => {};
  private onEnd: (time: number) => void = () => {};

  get context(): AudioContext {
    return (this.audio ??= new AudioContext());
  }

  /**
   * Plays the tracks from `from` to `to` (seconds on the timeline). `onTick` receives the playhead
   * every animation frame; `onEnd` receives `to` once the range has played out.
   */
  async play(
    tracks: Track[],
    from: number,
    to: number,
    onTick: (time: number) => void,
    onEnd: (time: number) => void,
  ): Promise<void> {
    this.stop();
    const ctx = this.context;
    await ctx.resume();

    const startAt = ctx.currentTime + 0.05; // a short lead so the first samples are not clipped
    for (const track of tracks) {
      const node = ctx.createBufferSource();
      node.buffer = this.bufferFor(track.clip);
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(track.gainDb);
      node.connect(gain).connect(ctx.destination);

      const wait = track.offset - from; // seconds from "now" until this track begins
      if (wait >= 0) node.start(startAt + wait);
      else if (-wait < duration(track.clip)) node.start(startAt, -wait);
      else continue; // this track has already ended before `from`
      node.stop(startAt + (to - from));
      this.sources.push(node);
    }

    this.from = from;
    this.to = to;
    this.startedAt = startAt;
    this.onTick = onTick;
    this.onEnd = onEnd;
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Silences everything. Does not call `onEnd`: the caller stopped on purpose. */
  stop() {
    cancelAnimationFrame(this.frame);
    for (const source of this.sources) {
      try { source.stop(); } catch { /* already stopped */ }
    }
    this.sources = [];
  }

  close() {
    this.stop();
    void this.audio?.close();
  }

  private tick = () => {
    const time = this.from + (this.context.currentTime - this.startedAt);
    if (time >= this.to) {
      this.stop();
      this.onEnd(this.to);
      return;
    }
    this.onTick(Math.max(this.from, time));
    this.frame = requestAnimationFrame(this.tick);
  };

  private bufferFor(clip: Clip): AudioBuffer {
    let buffer = this.buffers.get(clip);
    if (!buffer) {
      buffer = this.context.createBuffer(clip.channels.length, frames(clip), clip.sampleRate);
      clip.channels.forEach((channel, i) => buffer!.getChannelData(i).set(channel));
      this.buffers.set(clip, buffer);
    }
    return buffer;
  }
}
