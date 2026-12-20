import { describe, expect, it } from 'vitest';
import {
  audioSampleToUs,
  formatTimecode,
  frameDurationUs,
  frameToMicroseconds,
  isDropFrameRate,
  microsecondsToFrameFloor,
  microsecondsToFrameNearest,
  normalizeFrameRate,
  sourceToTimelineTimeUs,
  stepFrame,
  timelineToSourceTimeUs,
  usToAudioSample,
} from '@core/time';

describe('Time Engine (Integer Microseconds & Rational Frame Rates)', () => {
  it('normalizes rational frame rates via GCD', () => {
    expect(normalizeFrameRate({ numerator: 60, denominator: 2 })).toEqual({
      numerator: 30,
      denominator: 1,
    });
    expect(normalizeFrameRate({ numerator: 24000, denominator: 1001 })).toEqual({
      numerator: 24000,
      denominator: 1001,
    });
  });

  it('converts frame indices to microseconds without cumulative drift over 100,000 frames', () => {
    const ntsc2997 = { numerator: 30000, denominator: 1001 };
    const usAt100k = frameToMicroseconds(100_000, ntsc2997);
    expect(microsecondsToFrameNearest(usAt100k, ntsc2997)).toBe(100_000);
    expect(microsecondsToFrameFloor(usAt100k + 1000, ntsc2997)).toBe(100_000);
  });

  it('steps frames accurately at fractional 23.976 fps', () => {
    const filmNtsc = { numerator: 24000, denominator: 1001 };
    let t = 0;
    for (let i = 0; i < 240; i++) {
      t = stepFrame(t, 1, filmNtsc);
    }
    expect(microsecondsToFrameNearest(t, filmNtsc)).toBe(240);
    expect(t).toBe(frameToMicroseconds(240, filmNtsc));
  });

  it('formats SMPTE Non-Drop-Frame and Drop-Frame timecodes accurately', () => {
    const fps30 = { numerator: 30, denominator: 1 };
    expect(isDropFrameRate(fps30)).toBe(false);
    expect(formatTimecode(0, fps30)).toBe('00:00:00:00');
    expect(formatTimecode(frameToMicroseconds(30 * 65 + 12, fps30), fps30)).toBe('00:01:05:12');

    const fps2997 = { numerator: 30000, denominator: 1001 };
    expect(isDropFrameRate(fps2997)).toBe(true);
    // At 1800 frames (~1 minute), 29.97 DF skips frames 00 and 01 -> 00:01:00;02
    expect(formatTimecode(frameToMicroseconds(1800, fps2997), fps2997)).toBe('00:01:00;02');
  });

  it('maps timeline <-> source timestamps with playback speed accurately', () => {
    const src = timelineToSourceTimeUs(5_000_000, 2_000_000, 1_000_000, 2.0);
    expect(src).toBe(7_000_000);
    const tl = sourceToTimelineTimeUs(src, 2_000_000, 1_000_000, 2.0);
    expect(tl).toBe(5_000_000);
  });

  it('converts microseconds <-> audio sample offsets at 48 kHz', () => {
    expect(usToAudioSample(1_000_000, 48_000)).toBe(48_000);
    expect(audioSampleToUs(24_000, 48_000)).toBe(500_000);
    expect(frameDurationUs({ numerator: 24, denominator: 1 })).toBe(41_667);
  });
});
