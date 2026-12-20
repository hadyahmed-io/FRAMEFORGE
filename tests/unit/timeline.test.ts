import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIP_AUDIO, DEFAULT_TRANSFORM } from '@shared/constants';
import type { Clip, Track } from '@shared/types';
import {
  addClipToTimeline,
  addTrack,
  changeClipSpeed,
  moveClips,
  removeClips,
  snapTimestamp,
  splitClipAtTime,
  trimClipEnd,
  trimClipStart,
  updateTrack,
  type TimelineState,
} from '@core/timeline';

function makeBaseState(): TimelineState {
  const v1: Track = {
    id: 'trk_v1',
    name: 'V1',
    type: 'video',
    order: 0,
    visible: true,
    muted: false,
    locked: false,
    solo: false,
    height: 64,
    volume: 1,
    pan: 0,
  };
  const v2: Track = { ...v1, id: 'trk_v2', name: 'V2', type: 'overlay', order: 1 };
  const a1: Track = { ...v1, id: 'trk_a1', name: 'A1', type: 'audio', order: 2 };

  return { tracks: [v1, v2, a1], clips: [], transitions: [], markers: [] };
}

function makeClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: overrides.id ?? 'clp_1',
    trackId: overrides.trackId ?? 'trk_v1',
    assetId: 'ast_1',
    kind: overrides.kind ?? 'video',
    name: overrides.name ?? 'Clip 1',
    timelineStartUs: overrides.timelineStartUs ?? 0,
    durationUs: overrides.durationUs ?? 4_000_000,
    sourceInUs: overrides.sourceInUs ?? 0,
    sourceOutUs: overrides.sourceOutUs ?? 4_000_000,
    sourceDurationUs: overrides.sourceDurationUs === undefined ? 10_000_000 : overrides.sourceDurationUs,
    playbackRate: overrides.playbackRate ?? 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO },
    effects: [],
    keyframes: overrides.keyframes ?? [],
  };
}

describe('Timeline Engine', () => {
  it('supports overwrite and insert editing modes accurately', () => {
    let state = makeBaseState();
    state = addClipToTimeline(state, makeClip({ id: 'c1', timelineStartUs: 0, durationUs: 4_000_000 }), 'overwrite');
    // Insert 2s clip at 2s -> splits c1 and pushes right half to 4s
    state = addClipToTimeline(state, makeClip({ id: 'c2', timelineStartUs: 2_000_000, durationUs: 2_000_000 }), 'insert');

    expect(state.clips).toHaveLength(3);
    const sorted = [...state.clips].sort((a, b) => a.timelineStartUs - b.timelineStartUs);
    expect(sorted[0]!.timelineStartUs).toBe(0);
    expect(sorted[0]!.durationUs).toBe(2_000_000);
    expect(sorted[1]!.id).toBe('c2');
    expect(sorted[1]!.timelineStartUs).toBe(2_000_000);
    expect(sorted[2]!.timelineStartUs).toBe(4_000_000);
    expect(sorted[2]!.sourceInUs).toBe(2_000_000);
  });

  it('trims clip start & end respecting source in/out points and clamps keyframes', () => {
    let state = makeBaseState();
    state = addClipToTimeline(
      state,
      makeClip({
        id: 'c1',
        timelineStartUs: 1_000_000,
        durationUs: 4_000_000,
        sourceInUs: 500_000,
        sourceOutUs: 4_500_000,
        sourceDurationUs: 6_000_000,
        keyframes: [
          { id: 'k1', clipId: 'c1', property: 'opacity', timeUs: 200_000, value: 0, interpolation: 'linear' },
          { id: 'k2', clipId: 'c1', property: 'opacity', timeUs: 2_000_000, value: 1, interpolation: 'linear' },
        ],
      })
    );

    // Trim start forward by 1s -> sourceIn increases by 1s, k1 falls outside and is pruned, k2 shifts to 1s
    state = trimClipStart(state, 'c1', 2_000_000);
    let c1 = state.clips[0]!;
    expect(c1.timelineStartUs).toBe(2_000_000);
    expect(c1.durationUs).toBe(3_000_000);
    expect(c1.sourceInUs).toBe(1_500_000);
    expect(c1.keyframes).toHaveLength(1);
    expect(c1.keyframes[0]!.timeUs).toBe(1_000_000);

    // Trim end beyond sourceDuration (6s total - 1.5s sourceIn = 4.5s max) -> clamped
    state = trimClipEnd(state, 'c1', 20_000_000);
    c1 = state.clips[0]!;
    expect(c1.durationUs).toBe(4_500_000);
    expect(c1.sourceOutUs).toBe(6_000_000);
  });

  it('splits a clip preserving source continuity and partitioning keyframes', () => {
    let state = makeBaseState();
    state = addClipToTimeline(
      state,
      makeClip({
        id: 'c1',
        timelineStartUs: 1_000_000,
        durationUs: 4_000_000,
        sourceInUs: 0,
        sourceOutUs: 4_000_000,
        keyframes: [
          { id: 'k1', clipId: 'c1', property: 'opacity', timeUs: 500_000, value: 0, interpolation: 'linear' },
          { id: 'k2', clipId: 'c1', property: 'opacity', timeUs: 3_000_000, value: 1, interpolation: 'linear' },
        ],
      })
    );

    const { state: afterSplit, rightClipId } = splitClipAtTime(state, 'c1', 2_500_000);
    expect(rightClipId).not.toBeNull();
    expect(afterSplit.clips).toHaveLength(2);
    const left = afterSplit.clips.find((c) => c.id === 'c1')!;
    const right = afterSplit.clips.find((c) => c.id === rightClipId)!;

    expect(left.durationUs).toBe(1_500_000);
    expect(left.sourceOutUs).toBe(1_500_000);
    expect(left.keyframes).toHaveLength(1);

    expect(right.timelineStartUs).toBe(2_500_000);
    expect(right.durationUs).toBe(2_500_000);
    expect(right.sourceInUs).toBe(1_500_000);
    expect(right.keyframes).toHaveLength(1);
    expect(right.keyframes[0]!.timeUs).toBe(1_500_000);
  });

  it('performs ripple delete and ripple trim accurately', () => {
    let state = makeBaseState();
    state = addClipToTimeline(state, makeClip({ id: 'c1', timelineStartUs: 0, durationUs: 2_000_000 }));
    state = addClipToTimeline(state, makeClip({ id: 'c2', timelineStartUs: 2_000_000, durationUs: 3_000_000 }));
    state = addClipToTimeline(state, makeClip({ id: 'c3', timelineStartUs: 5_000_000, durationUs: 2_000_000 }));

    // Ripple delete c2 -> c3 closes the 3s gap and moves to 2s
    const afterRippleDel = removeClips(state, ['c2'], true);
    expect(afterRippleDel.clips.find((c) => c.id === 'c3')!.timelineStartUs).toBe(2_000_000);

    // Ripple trim c1 end from 2s -> 1s pulls c2 & c3 left by 1s
    const afterRippleTrim = trimClipEnd(state, 'c1', 1_000_000, true);
    expect(afterRippleTrim.clips.find((c) => c.id === 'c2')!.timelineStartUs).toBe(1_000_000);
    expect(afterRippleTrim.clips.find((c) => c.id === 'c3')!.timelineStartUs).toBe(4_000_000);
  });

  it('prevents moving, trimming, splitting, or deleting clips on locked tracks', () => {
    let state = makeBaseState();
    state = addClipToTimeline(state, makeClip({ id: 'c1', timelineStartUs: 1_000_000, durationUs: 3_000_000 }));
    state = updateTrack(state, 'trk_v1', { locked: true });

    expect(moveClips(state, ['c1'], 2_000_000)).toEqual(state);
    expect(trimClipEnd(state, 'c1', 2_000_000)).toEqual(state);
    expect(splitClipAtTime(state, 'c1', 2_000_000).rightClipId).toBeNull();
    expect(removeClips(state, ['c1'])).toEqual(state);
  });

  it('snaps timestamps magnetically to playhead and clip boundaries', () => {
    let state = makeBaseState();
    state = addClipToTimeline(state, makeClip({ id: 'c1', timelineStartUs: 3_000_000, durationUs: 2_000_000 }));

    const snapEdge = snapTimestamp({
      targetUs: 4_940_000,
      clips: state.clips,
      playheadUs: 1_000_000,
      thresholdUs: 100_000,
      snapEnabled: true,
    });
    expect(snapEdge.didSnap).toBe(true);
    expect(snapEdge.snappedUs).toBe(5_000_000);

    const snapPlayhead = snapTimestamp({
      targetUs: 1_050_000,
      clips: state.clips,
      playheadUs: 1_000_000,
      thresholdUs: 100_000,
      snapEnabled: true,
    });
    expect(snapPlayhead.didSnap).toBe(true);
    expect(snapPlayhead.snappedUs).toBe(1_000_000);
  });

  it('changes playback speed and updates clip duration proportionally', () => {
    let state = makeBaseState();
    state = addClipToTimeline(state, makeClip({ id: 'c1', timelineStartUs: 0, durationUs: 4_000_000, sourceOutUs: 4_000_000 }));
    state = changeClipSpeed(state, 'c1', 2.0);
    expect(state.clips[0]!.playbackRate).toBe(2.0);
    expect(state.clips[0]!.durationUs).toBe(2_000_000);

    const added = addTrack(state, { type: 'text' });
    expect(added.state.tracks).toHaveLength(4);
  });
});
