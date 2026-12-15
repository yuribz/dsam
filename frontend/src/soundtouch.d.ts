// soundtouchjs ships without TypeScript types. This declares only the parts we use.
declare module 'soundtouchjs' {
  export class SoundTouch {
    /** Playback speed without changing pitch (1 = unchanged). */
    tempo: number;
    /** Pitch shift in semitones without changing speed. */
    pitchSemitones: number;
  }

  /** Wraps an AudioBuffer-like object as a source for SimpleFilter. */
  export class WebAudioBufferSource {
    constructor(buffer: {
      length: number;
      numberOfChannels: number;
      sampleRate: number;
      getChannelData(channel: number): Float32Array;
    });
  }

  export class SimpleFilter {
    constructor(source: WebAudioBufferSource, pipe: SoundTouch);
    /** Fills `target` with interleaved stereo frames; returns how many frames were written (0 = done). */
    extract(target: Float32Array, numFrames: number): number;
  }
}
