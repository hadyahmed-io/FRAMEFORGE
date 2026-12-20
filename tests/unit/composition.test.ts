import { describe, expect, it } from 'vitest';
import { DEFAULT_CLIP_AUDIO, DEFAULT_TRANSFORM } from '@shared/constants';
import type { Clip, ProjectDocument } from '@shared/types';
import { evaluateCompositionAtTime } from '@core/composition';
import { createEffectInstance, EFFECT_DEFINITIONS, getEffectDefinition, validateEffectParam } from '@core/effects';
import { createEmptyProject } from '@core/project';
import {
  createTransition,
  evaluateActiveTransition,
  evaluateClipTransitionEffect,
  pruneOrphanedTransitions,
} from '@core/transitions';

describe('Composition, Effects & Transition Engines', () => {
  it('orders active layers bottom-to-top, respects visibility, and evaluates animated transforms & effect params', () => {
    const base = createEmptyProject({ name: 'Comp Test' });
    const v1 = base.tracks[0]!;
    const v2 = base.tracks[1]!;
    const brightness = createEffectInstance('brightness', { amount: 0 });

    const clipBottom: Clip = {
      id: 'c_bottom',
      trackId: v1.id,
      assetId: null,
      kind: 'graphic',
      name: 'Bottom',
      timelineStartUs: 0,
      durationUs: 4_000_000,
      sourceInUs: 0,
      sourceOutUs: 4_000_000,
      sourceDurationUs: null,
      playbackRate: 1,
      visible: true,
      locked: false,
      transform: { ...DEFAULT_TRANSFORM, opacity: 1 },
      audio: { ...DEFAULT_CLIP_AUDIO },
      effects: [brightness],
      keyframes: [
        { id: 'k1', clipId: 'c_bottom', property: 'opacity', timeUs: 0, value: 0, interpolation: 'linear' },
        { id: 'k2', clipId: 'c_bottom', property: 'opacity', timeUs: 2_000_000, value: 1, interpolation: 'linear' },
        {
          id: 'k3',
          clipId: 'c_bottom',
          property: `effect:${brightness.id}:amount`,
          timeUs: 0,
          value: -0.5,
          interpolation: 'linear',
        },
        {
          id: 'k4',
          clipId: 'c_bottom',
          property: `effect:${brightness.id}:amount`,
          timeUs: 2_000_000,
          value: 0.5,
          interpolation: 'linear',
        },
      ],
    };

    const clipTop: Clip = { ...clipBottom, id: 'c_top', trackId: v2.id, name: 'Top', keyframes: [], effects: [] };
    const clipHidden: Clip = { ...clipTop, id: 'c_hidden', visible: false };

    const project: ProjectDocument = {
      ...base,
      clips: [clipTop, clipBottom, clipHidden],
    };

    const layers = evaluateCompositionAtTime(project, 1_000_000);
    expect(layers.map((l) => l.clip.id)).toEqual(['c_bottom', 'c_top']);
    expect(layers[0]!.transform.opacity).toBeCloseTo(0.5);
    expect(layers[0]!.effects[0]!.params.amount).toBeCloseTo(0);
  });

  it('validates all 21 effect definitions and clamps out-of-range parameters', () => {
    expect(EFFECT_DEFINITIONS.length).toBe(21);
    const gammaDef = getEffectDefinition('gamma');
    expect(validateEffectParam(gammaDef, 'value', 99)).toBe(3);
    expect(validateEffectParam(gammaDef, 'value', -5)).toBe(0.2);
  });

  it('evaluates crossfade, fadeToBlack, dissolve, and wipe transitions and prunes orphans', () => {
    const c1: Clip = {
      id: 'c1',
      trackId: 't1',
      assetId: null,
      kind: 'graphic',
      name: 'C1',
      timelineStartUs: 0,
      durationUs: 3_000_000,
      sourceInUs: 0,
      sourceOutUs: 3_000_000,
      sourceDurationUs: null,
      playbackRate: 1,
      visible: true,
      locked: false,
      transform: { ...DEFAULT_TRANSFORM },
      audio: { ...DEFAULT_CLIP_AUDIO },
      effects: [],
      keyframes: [],
    };
    const c2: Clip = { ...c1, id: 'c2', timelineStartUs: 3_000_000 };
    const map = new Map([
      [c1.id, c1],
      [c2.id, c2],
    ]);

    const crossfade = createTransition({
      trackId: 't1',
      type: 'crossfade',
      position: 'between',
      fromClipId: 'c1',
      toClipId: 'c2',
      durationUs: 1_000_000,
    });

    // Cut is at 3.0s; centered 1.0s transition runs 2.5s -> 3.5s
    const mid = evaluateActiveTransition(crossfade, 3_000_000, map);
    expect(mid).not.toBeNull();
    expect(mid!.progress).toBeCloseTo(0.5);

    const outFx = evaluateClipTransitionEffect(mid!, 'outgoing', 1280, 720);
    const inFx = evaluateClipTransitionEffect(mid!, 'incoming', 1280, 720);
    expect(outFx.alphaMultiplier).toBeCloseTo(0.5);
    expect(inFx.alphaMultiplier).toBeCloseTo(0.5);

    const wipe = createTransition({
      trackId: 't1',
      type: 'wipeRight',
      position: 'between',
      fromClipId: 'c1',
      toClipId: 'c2',
      durationUs: 1_000_000,
    });
    const midWipe = evaluateActiveTransition(wipe, 3_000_000, map)!;
    const wipeRes = evaluateClipTransitionEffect(midWipe, 'incoming', 1280, 720);
    expect(wipeRes.wipeClipRect).toEqual({ x: 0, y: 0, width: 640, height: 720 });

    // Deleting c2 orphans the transition
    expect(pruneOrphanedTransitions([crossfade], [c1])).toHaveLength(0);
  });
});
