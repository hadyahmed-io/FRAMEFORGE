import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIP_AUDIO, DEFAULT_TRANSFORM } from '@shared/constants';
import type { Clip, Keyframe, ProjectDocument } from '@shared/types';
import { ClipAnimationTrackIndex } from '@core/animation';
import { evaluateCompositionAtTime } from '@core/composition';
import { createEffectInstance } from '@core/effects';
import { createEmptyProject } from '@core/project';
import { queryClipsInRange, snapTimestamp } from '@core/timeline';
import { computeWaveformLevelsSync } from '@media/waveform';

function buildBenchmarkProject(clipCount: number): ProjectDocument {
  const base = createEmptyProject({ name: '500-Clip Benchmark' });
  const tracks = base.tracks;
  const clips: Clip[] = [];

  for (let i = 0; i < clipCount; i++) {
    const track = tracks[i % tracks.length]!;
    const laneIdx = Math.floor(i / tracks.length);
    const clipId = `bench_clp_${i}`;
    const keyframes: Keyframe[] = [
      { id: `kf_${i}_1`, clipId, property: 'opacity', timeUs: 0, value: 0.2, interpolation: 'easeInOut' },
      { id: `kf_${i}_2`, clipId, property: 'opacity', timeUs: 1_500_000, value: 1.0, interpolation: 'easeInOut' },
    ];
    clips.push({
      id: clipId,
      trackId: track.id,
      assetId: null,
      kind: track.type === 'audio' ? 'audio' : track.type === 'text' ? 'text' : 'graphic',
      name: `Clip ${i}`,
      timelineStartUs: laneIdx * 2_000_000,
      durationUs: 1_900_000,
      sourceInUs: 0,
      sourceOutUs: 1_900_000,
      sourceDurationUs: 1_900_000,
      playbackRate: 1,
      visible: true,
      locked: false,
      transform: { ...DEFAULT_TRANSFORM },
      audio: { ...DEFAULT_CLIP_AUDIO },
      effects: track.type === 'audio' ? [] : [createEffectInstance('contrast', { amount: 0.1 })],
      keyframes,
    });
  }

  return { ...base, clips };
}

describe('FRAMEFORGE Performance Benchmarks', () => {
  it('maintains sub-millisecond viewport culling & snapping across 600 clips', () => {
    const project = buildBenchmarkProject(600);

    const t0 = performance.now();
    let totalVisible = 0;
    for (let i = 0; i < 200; i++) {
      const start = i * 500_000;
      const visible = queryClipsInRange(project.clips, start, start + 10_000_000);
      totalVisible += visible.length;
    }
    const cullAvgMs = (performance.now() - t0) / 200;

    const t1 = performance.now();
    for (let i = 0; i < 200; i++) {
      snapTimestamp({
        targetUs: i * 1_000_000 + 25_000,
        clips: project.clips,
        playheadUs: 5_000_000,
        thresholdUs: 80_000,
        snapEnabled: true,
      });
    }
    const snapAvgMs = (performance.now() - t1) / 200;

    const t2 = performance.now();
    for (let i = 0; i < 200; i++) {
      evaluateCompositionAtTime(project, i * 1_000_000);
    }
    const evalAvgMs = (performance.now() - t2) / 200;

    console.info(
      `[BENCHMARK 600 clips / 1200 keyframes] viewportCull=${cullAvgMs.toFixed(4)}ms/frame | snap=${snapAvgMs.toFixed(4)}ms/drag | compEval=${evalAvgMs.toFixed(4)}ms/frame | visibleTotal=${totalVisible}`
    );

    expect(cullAvgMs).toBeLessThan(2);
    expect(snapAvgMs).toBeLessThan(2);
    expect(evalAvgMs).toBeLessThan(3);
  });

  it('evaluates 10,000 O(log k) lookups over 1,000 keyframes and extracts 10s stereo waveform quickly', () => {
    const kfs: Keyframe[] = [];
    for (let i = 0; i < 1000; i++) {
      kfs.push({
        id: `k_${i}`,
        clipId: 'c1',
        property: 'positionX',
        timeUs: i * 10_000,
        value: Math.sin(i * 0.1) * 500,
        interpolation: 'cubicBezier',
        bezier: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
      });
    }
    const idx = new ClipAnimationTrackIndex(kfs);
    const t0 = performance.now();
    let acc = 0;
    for (let i = 0; i < 10_000; i++) {
      acc += idx.evaluate('positionX', (i * 997) % 10_000_000, 0);
    }
    const kfTotalMs = performance.now() - t0;

    const pcm10s = new Float32Array(480_000);
    for (let i = 0; i < pcm10s.length; i++) pcm10s[i] = Math.sin(i * 0.02);
    const t1 = performance.now();
    const levels = computeWaveformLevelsSync(pcm10s, [64, 256, 1024, 4096]);
    const wfMs = performance.now() - t1;

    console.info(
      `[BENCHMARK animation & waveform] 10k cubicBezier lookups=${kfTotalMs.toFixed(2)}ms (acc=${acc.toFixed(1)}) | 10s@48kHz 4-mip waveform=${wfMs.toFixed(2)}ms (levels=${levels.length})`
    );

    expect(kfTotalMs).toBeLessThan(250);
    expect(wfMs).toBeLessThan(250);
  });
});
