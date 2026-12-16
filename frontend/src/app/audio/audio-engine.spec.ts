import {
  audibleTracks,
  Clip,
  dbToGain,
  duration,
  encodeWav,
  mixdown,
  normalize,
  peakOf,
  removeRange,
  slice,
  timelineLength,
  Track,
} from './audio-engine';

const RATE = 10; // samples per second, so times in the specs are easy to read

/** Mono clip of `seconds` seconds where every sample has the same value. */
function flat(seconds: number, value: number): Clip {
  return { sampleRate: RATE, channels: [new Float32Array(seconds * RATE).fill(value)] };
}

function track(id: number, clip: Clip, extra: Partial<Track> = {}): Track {
  return { id, name: `t${id}`, clip, offset: 0, gainDb: 0, muted: false, solo: false, ...extra };
}

describe('audio-engine', () => {
  describe('duration', () => {
    it('is the frame count divided by the sample rate', () => {
      expect(duration(flat(2, 0))).toBe(2);
    });

    it('is zero for a clip with no channels', () => {
      expect(duration({ sampleRate: RATE, channels: [] })).toBe(0);
    });
  });

  describe('slice', () => {
    const clip: Clip = { sampleRate: RATE, channels: [Float32Array.from({ length: 20 }, (_, i) => i / 100)] };

    it('keeps only the frames between the two times', () => {
      const out = slice(clip, 0.5, 1.5);

      expect(out.channels[0].length).toBe(10);
      expect(out.channels[0][0]).toBe(clip.channels[0][5]);
    });

    it('clamps times that fall outside the clip', () => {
      expect(slice(clip, -1, 100).channels[0].length).toBe(20);
    });

    it('does not change the original clip', () => {
      slice(clip, 0.5, 1.5);

      expect(clip.channels[0].length).toBe(20);
    });
  });

  describe('removeRange', () => {
    const clip: Clip = { sampleRate: RATE, channels: [Float32Array.from({ length: 20 }, (_, i) => i / 100)] };

    it('removes the frames in the range and joins the rest', () => {
      const out = removeRange(clip, 0.5, 1.5);

      expect(out.channels[0].length).toBe(10);
      expect(out.channels[0][5]).toBe(clip.channels[0][15]);
    });

    it('keeps the samples before and after the range in order', () => {
      const out = removeRange(clip, 0.5, 1.5);

      expect(out.channels[0][4]).toBe(clip.channels[0][4]);
    });
  });

  describe('normalize', () => {
    it('scales the loudest sample to the target dB', () => {
      const clip = flat(2, 0.5);

      const out = normalize(clip, 0, 2, -1);

      expect(peakOf(out, 0, 2)).toBeCloseTo(dbToGain(-1), 4);
    });

    it('defaults the target to -1 dBFS', () => {
      const out = normalize(flat(2, 0.5), 0, 2);

      expect(peakOf(out, 0, 2)).toBeCloseTo(dbToGain(-1), 4);
    });

    it('leaves samples outside the range alone', () => {
      const clip: Clip = { sampleRate: RATE, channels: [new Float32Array(20).fill(0.5)] };

      const out = normalize(clip, 0, 1, -1);

      expect(out.channels[0][15]).toBe(0.5);
    });

    it('returns the same clip when it is silent', () => {
      const clip = flat(1, 0);

      expect(normalize(clip, 0, 1)).toBe(clip);
    });
  });

  describe('dbToGain', () => {
    it('maps 0 dB to a gain of 1', () => {
      expect(dbToGain(0)).toBe(1);
    });

    it('maps -6 dB to about 0.501', () => {
      expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    });
  });

  describe('mixdown', () => {
    // Track A: 1 s of 0.25 starting at 0. Track B: 1 s of 0.5 starting at 0.5 s.
    const tracks = [
      track(1, flat(1, 0.25)),
      track(2, flat(1, 0.5), { offset: 0.5 }),
    ];

    it('produces a stereo clip at the given sample rate', () => {
      const out = mixdown(tracks, RATE);

      expect(out.sampleRate).toBe(RATE);
      expect(out.channels.length).toBe(2);
    });

    it('is as long as the timeline: 1.5 s at 10 Hz is 15 frames', () => {
      expect(mixdown(tracks, RATE).channels[0].length).toBe(15);
    });

    it('plays track A alone before track B starts', () => {
      expect(mixdown(tracks, RATE).channels[0][0]).toBeCloseTo(0.25, 6);
    });

    it('adds the two tracks where they overlap', () => {
      expect(mixdown(tracks, RATE).channels[0][7]).toBeCloseTo(0.75, 6);
    });

    it('plays track B alone after track A ends', () => {
      expect(mixdown(tracks, RATE).channels[0][14]).toBeCloseTo(0.5, 6);
    });

    it('plays a mono track in both channels', () => {
      const out = mixdown([track(1, flat(1, 0.25))], RATE);

      expect(out.channels[1][3]).toBeCloseTo(0.25, 6);
    });
  });

  describe('audibleTracks', () => {
    const a = track(1, flat(1, 0));
    const b = track(2, flat(1, 0));
    const c = track(3, flat(1, 0));

    it('returns every track when none are muted or soloed', () => {
      expect(audibleTracks([a, b, c])).toEqual([a, b, c]);
    });

    it('leaves out muted tracks', () => {
      const muted = { ...b, muted: true };

      expect(audibleTracks([a, muted, c])).toEqual([a, c]);
    });

    it('returns only the soloed tracks when any track is soloed', () => {
      const soloed = { ...a, solo: true };
      const muted = { ...c, muted: true };

      expect(audibleTracks([soloed, b, muted])).toEqual([soloed]);
    });
  });

  describe('timelineLength', () => {
    it('is where the last track ends', () => {
      const tracks = [
        track(1, flat(1, 0)),
        track(2, flat(1, 0), { offset: 0.5 }),
      ];

      expect(timelineLength(tracks)).toBe(1.5);
    });

    it('is zero with no tracks', () => {
      expect(timelineLength([])).toBe(0);
    });
  });

  describe('encodeWav', () => {
    const stereo: Clip = {
      sampleRate: RATE,
      channels: [Float32Array.from([1, 0, 0, 0]), Float32Array.from([0, 0, 0, 0])],
    };

    it('returns a Blob typed audio/wav', () => {
      expect(encodeWav(stereo).type).toBe('audio/wav');
    });

    it('is 44 header bytes plus 2 bytes per sample per channel', () => {
      // 4 frames * 2 channels * 2 bytes = 16 data bytes; 44 + 16 = 60
      expect(encodeWav(stereo).size).toBe(44 + 4 * 2 * 2);
    });

    it('starts with the RIFF and WAVE markers', async () => {
      const bytes = new Uint8Array(await encodeWav(stereo).arrayBuffer());
      const text = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));

      expect(text(0, 4)).toBe('RIFF');
      expect(text(8, 12)).toBe('WAVE');
    });

    it('writes the sample rate into the format header', async () => {
      const view = new DataView(await encodeWav(stereo).arrayBuffer());

      expect(view.getUint32(24, true)).toBe(RATE);
    });

    it('writes full-scale positive samples as 16-bit integers', async () => {
      const view = new DataView(await encodeWav(stereo).arrayBuffer());

      expect(view.getInt16(44, true)).toBe(0x7fff);
    });
  });
});
