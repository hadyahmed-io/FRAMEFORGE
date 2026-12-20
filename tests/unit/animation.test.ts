import { describe, expect, it } from 'vitest';
import type { Keyframe } from '@shared/types';
import {
  ClipAnimationTrackIndex,
  evaluateCubicBezier,
  evaluateEasing,
  evaluateProperty,
  removeKeyframe,
  updateKeyframe,
  upsertKeyframe,
} from '@core/animation';

describe('Animation & Keyframe Engine', () => {
  it('evaluates fallback when no keyframes exist and clamps outside boundary timestamps', () => {
    expect(evaluateProperty([], 'opacity', 500_000, 0.75)).toBe(0.75);

    const kfs: Keyframe[] = [
      { id: 'k1', clipId: 'c1', property: 'opacity', timeUs: 1_000_000, value: 0.2, interpolation: 'linear' },
      { id: 'k2', clipId: 'c1', property: 'opacity', timeUs: 3_000_000, value: 0.8, interpolation: 'linear' },
    ];

    expect(evaluateProperty(kfs, 'opacity', 0, 1)).toBeCloseTo(0.2);
    expect(evaluateProperty(kfs, 'opacity', 2_000_000, 1)).toBeCloseTo(0.5);
    expect(evaluateProperty(kfs, 'opacity', 5_000_000, 1)).toBeCloseTo(0.8);
  });

  it('evaluates linear, easeIn, easeOut, easeInOut, step, and cubicBezier curves accurately', () => {
    expect(evaluateEasing(0.5, 'linear')).toBeCloseTo(0.5);
    expect(evaluateEasing(0.5, 'easeIn')).toBeCloseTo(0.125);
    expect(evaluateEasing(0.5, 'easeOut')).toBeCloseTo(0.875);
    expect(evaluateEasing(0.5, 'easeInOut')).toBeCloseTo(0.5);
    expect(evaluateEasing(0.99, 'step')).toBe(0);
    expect(evaluateEasing(1, 'step')).toBe(1);

    // Linear bezier (0,0,1,1) should match identity
    expect(evaluateCubicBezier(0.25, { x1: 0, y1: 0, x2: 1, y2: 1 })).toBeCloseTo(0.25, 4);
    // Symmetric CSS ease-in-out (0.42, 0, 0.58, 1) passes through (0.5, 0.5)
    expect(evaluateCubicBezier(0.5, { x1: 0.42, y1: 0, x2: 0.58, y2: 1 })).toBeCloseTo(0.5, 4);
    expect(evaluateCubicBezier(0.2, { x1: 0.42, y1: 0, x2: 0.58, y2: 1 })).toBeLessThan(0.2);
  });

  it('supports O(log k) binary search via ClipAnimationTrackIndex across 500 keyframes', () => {
    const kfs: Keyframe[] = [];
    for (let i = 0; i < 500; i++) {
      kfs.push({
        id: `kf_${i}`,
        clipId: 'c1',
        property: 'positionX',
        timeUs: i * 100_000,
        value: i * 10,
        interpolation: 'linear',
      });
    }
    const index = new ClipAnimationTrackIndex(kfs);
    expect(index.evaluate('positionX', 25_050_000, 0)).toBeCloseTo(2505, 3);
    expect(index.hasProperty('positionX')).toBe(true);
    expect(index.hasProperty('rotation')).toBe(false);
  });

  it('upserts, updates, and removes keyframes cleanly', () => {
    const first = upsertKeyframe([], {
      clipId: 'c1',
      property: 'scaleX',
      timeUs: 1_000_000,
      value: 1.5,
      interpolation: 'easeOut',
    });
    expect(first.keyframes).toHaveLength(1);

    // Upsert within 1ms replaces existing keyframe
    const updated = upsertKeyframe(first.keyframes, {
      clipId: 'c1',
      property: 'scaleX',
      timeUs: 1_000_200,
      value: 2.0,
    });
    expect(updated.keyframes).toHaveLength(1);
    expect(updated.keyframes[0]!.value).toBe(2.0);

    const edited = updateKeyframe(updated.keyframes, updated.createdOrUpdated.id, {
      timeUs: 500_000,
      interpolation: 'step',
    });
    expect(edited[0]!.timeUs).toBe(500_000);
    expect(edited[0]!.interpolation).toBe('step');

    const removed = removeKeyframe(edited, edited[0]!.id);
    expect(removed).toHaveLength(0);
  });
});
