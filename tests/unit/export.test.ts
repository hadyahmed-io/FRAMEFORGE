import { describe, expect, it } from 'vitest';
import type { ExportSettings } from '@shared/types';
import { computeExportFramePlan, validateExportConfiguration } from '@core/export';
import { createEmptyProject } from '@core/project';
import { createTextClip } from '@core/timeline';

function makeSettings(overrides: Partial<ExportSettings> = {}): ExportSettings {
  return {
    container: 'mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
    width: 1280,
    height: 720,
    frameRate: { numerator: 30, denominator: 1 },
    videoBitrate: 5_000_000,
    audioBitrate: 192_000,
    audioSampleRate: 48_000,
    audioChannels: 2,
    includeAudio: true,
    rangeStartUs: null,
    rangeEndUs: null,
    fileName: 'test_render',
    ...overrides,
  };
}

describe('Export Engine Planning & Validation', () => {
  it('computes monotonically increasing timestamps matching exact project FPS', () => {
    const project = createEmptyProject({ name: 'Export Plan' });
    const textTrack = project.tracks[2]!;
    const clip = createTextClip({
      trackId: textTrack.id,
      timelineStartUs: 0,
      durationUs: 2_000_000,
    });
    const doc = { ...project, clips: [clip] };

    const plan = computeExportFramePlan(doc, makeSettings({ frameRate: { numerator: 30, denominator: 1 } }));
    expect(plan.totalFrames).toBe(60);
    expect(plan.timestampsUs[0]).toBe(0);
    for (let i = 1; i < plan.timestampsUs.length; i++) {
      expect(plan.timestampsUs[i]!).toBeGreaterThan(plan.timestampsUs[i - 1]!);
    }

    // Respects In/Out export sub-range
    const subPlan = computeExportFramePlan(
      doc,
      makeSettings({ rangeStartUs: 500_000, rangeEndUs: 1_500_000 })
    );
    expect(subPlan.totalFrames).toBe(30);
    expect(subPlan.timestampsUs[0]).toBe(500_000);
  });

  it('rejects empty timelines, odd YUV dimensions, and incompatible container/codec pairings', () => {
    const empty = createEmptyProject({ name: 'Empty' });
    const emptyRes = validateExportConfiguration(empty, makeSettings());
    expect(emptyRes.valid).toBe(false);

    const clip = createTextClip({ trackId: empty.tracks[2]!.id, timelineStartUs: 0, durationUs: 1_000_000 });
    const doc = { ...empty, clips: [clip] };

    const oddRes = validateExportConfiguration(doc, makeSettings({ width: 1281 }));
    expect(oddRes.valid).toBe(false);

    const webmAvc = validateExportConfiguration(
      doc,
      makeSettings({ container: 'webm', videoCodec: 'avc', audioCodec: 'opus' })
    );
    expect(webmAvc.valid).toBe(false);

    const webmAac = validateExportConfiguration(
      doc,
      makeSettings({ container: 'webm', videoCodec: 'vp9', audioCodec: 'aac' })
    );
    expect(webmAac.valid).toBe(false);

    const validMp4 = validateExportConfiguration(doc, makeSettings());
    expect(validMp4.valid).toBe(true);
  });
});
