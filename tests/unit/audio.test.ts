import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIP_AUDIO, DEFAULT_TRANSFORM } from '@shared/constants';
import type { Clip, Track } from '@shared/types';
import {
  evaluateClipEffectiveGain,
  evaluateClipEffectivePan,
  evaluateFadeCurve,
} from '@core/audio';
import { synthesizeAmbientScoreWav } from '@media/demo/demoProjectGenerator';
import { computeWaveformLevelsSync, selectWaveformMipLevel } from '@media/waveform';

describe('Audio & Waveform Engine', () => {
  const track: Track = {
    id: 'trk_a1',
    name: 'A1',
    type: 'audio',
    order: 0,
    visible: true,
    muted: false,
    locked: false,
    solo: false,
    height: 64,
    volume: 1,
    pan: 0,
  };

  const clip: Clip = {
    id: 'clp_a1',
    trackId: 'trk_a1',
    assetId: 'ast_a1',
    kind: 'audio',
    name: 'Audio',
    timelineStartUs: 1_000_000,
    durationUs: 4_000_000,
    sourceInUs: 0,
    sourceOutUs: 4_000_000,
    sourceDurationUs: 4_000_000,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: {
      ...DEFAULT_CLIP_AUDIO,
      volume: 1.0,
      fadeInUs: 1_000_000,
      fadeOutUs: 1_000_000,
      fadeInCurve: 'linear',
      fadeOutCurve: 'exponential',
    },
    effects: [],
    keyframes: [
      { id: 'k1', clipId: 'clp_a1', property: 'volume', timeUs: 0, value: 1, interpolation: 'linear' },
      { id: 'k2', clipId: 'clp_a1', property: 'volume', timeUs: 2_000_000, value: 0.5, interpolation: 'linear' },
      { id: 'k3', clipId: 'clp_a1', property: 'pan', timeUs: 0, value: -1, interpolation: 'linear' },
      { id: 'k4', clipId: 'clp_a1', property: 'pan', timeUs: 4_000_000, value: 1, interpolation: 'linear' },
    ],
  };

  it('computes all four audio fade curves deterministically', () => {
    expect(evaluateFadeCurve(0.5, 'linear')).toBeCloseTo(0.5);
    expect(evaluateFadeCurve(0.5, 'exponential')).toBeCloseTo(0.25);
    expect(evaluateFadeCurve(0.25, 'logarithmic')).toBeCloseTo(0.5);
    expect(evaluateFadeCurve(0.5, 'sCurve')).toBeCloseTo(0.5);
  });

  it('evaluates clip gain with fades, keyframe automation, mute, and track solo rules', () => {
    // Outside clip -> 0
    expect(evaluateClipEffectiveGain(clip, track, false, 500_000)).toBe(0);

    // At 1.5s (0.5s into clip): volume kf interpolates 1.0->0.5 over 2s -> 0.875 at 0.5s; linear fadeIn = 0.5 => 0.4375
    expect(evaluateClipEffectiveGain(clip, track, false, 1_500_000)).toBeCloseTo(0.4375);

    // At 3.0s (2.0s into clip): volume kf = 0.5, no fade => 0.5
    expect(evaluateClipEffectiveGain(clip, track, false, 3_000_000)).toBeCloseTo(0.5);

    // Track muted -> 0
    expect(evaluateClipEffectiveGain(clip, { ...track, muted: true }, false, 3_000_000)).toBe(0);

    // Another track soloed -> 0; this track soloed -> 0.5
    expect(evaluateClipEffectiveGain(clip, track, true, 3_000_000)).toBe(0);
    expect(evaluateClipEffectiveGain(clip, { ...track, solo: true }, true, 3_000_000)).toBeCloseTo(0.5);

    // Animated stereo pan at midpoint (3.0s) is 0
    expect(evaluateClipEffectivePan(clip, track, 3_000_000)).toBeCloseTo(0);
  });

  it('generates valid RIFF/WAVE binary headers and multi-resolution waveform mip pyramids', async () => {
    const wav = synthesizeAmbientScoreWav(1.0, 48000);
    expect(wav.type).toBe('audio/wav');
    // 44 byte header + 48000 samples * 2 channels * 2 bytes
    expect(wav.size).toBe(44 + 48000 * 4);
    const header = new TextDecoder().decode(new Uint8Array(await wav.slice(0, 12).arrayBuffer()));
    expect(header.slice(0, 4)).toBe('RIFF');
    expect(header.slice(8, 12)).toBe('WAVE');

    // Waveform mip pyramid
    const pcm = new Float32Array(4096);
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin((i / 4096) * Math.PI * 16);
    const levels = computeWaveformLevelsSync(pcm, [64, 256, 1024]);
    expect(levels).toHaveLength(3);
    expect(levels[0]!.peaks.length).toBe((4096 / 64) * 2);
    const chosen = selectWaveformMipLevel(
      { assetId: 'a', sampleRate: 48000, durationUs: 1_000_000, channels: 1, levels },
      300
    );
    expect(chosen.samplesPerBin).toBe(256);
  });
});
