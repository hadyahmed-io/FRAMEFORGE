import type {
  Clip,
  ClipAudioSettings,
  EffectInstance,
  Keyframe,
  Microseconds,
  TransformProperties,
} from '@shared/types';
import { createId } from '@shared/utils';

export interface ClipAttributesPayload {
  readonly sourceClipKind: Clip['kind'];
  readonly transform: TransformProperties;
  readonly playbackRate: number;
  readonly effects: readonly EffectInstance[];
  readonly audio: ClipAudioSettings;
  readonly keyframes: readonly Keyframe[];
}

export interface PasteAttributesMask {
  readonly transform: boolean;
  readonly opacity: boolean;
  readonly speed: boolean;
  readonly effects: boolean;
  readonly audio: boolean;
  readonly keyframes: boolean;
}

export const DEFAULT_PASTE_ATTRIBUTES_MASK: PasteAttributesMask = {
  transform: true,
  opacity: true,
  speed: false,
  effects: true,
  audio: true,
  keyframes: false,
};

export interface ClipboardClipEntry {
  readonly clip: Clip;
  /** Offset relative to earliest copied clip start so multi-clip relative timing is preserved */
  readonly relativeStartUs: Microseconds;
}

export interface TimelineClipboardSnapshot {
  readonly hasClips: boolean;
  readonly clipCount: number;
  readonly hasAttributes: boolean;
  readonly hasKeyframes: boolean;
  readonly keyframeCount: number;
}

/**
 * Pure internal timeline clipboard supporting Clips (Cut/Copy/Paste),
 * Clip Attributes (Copy/Paste Attributes), and Keyframes (Copy/Paste Keyframes).
 * Preserves media references without duplicating binary files.
 */
export class TimelineClipboard {
  private copiedClips: ClipboardClipEntry[] = [];
  private copiedAttributes: ClipAttributesPayload | null = null;
  private copiedKeyframes: Keyframe[] = [];

  copyClips(clips: readonly Clip[]): void {
    if (clips.length === 0) return;
    let minStart = Infinity;
    for (const c of clips) {
      if (c.timelineStartUs < minStart) minStart = c.timelineStartUs;
    }
    this.copiedClips = clips.map((clip) => ({
      clip: cloneClipData(clip),
      relativeStartUs: clip.timelineStartUs - minStart,
    }));
  }

  getCopiedClips(): readonly ClipboardClipEntry[] {
    return this.copiedClips;
  }

  copyAttributes(clip: Clip): void {
    this.copiedAttributes = {
      sourceClipKind: clip.kind,
      transform: { ...clip.transform },
      playbackRate: clip.playbackRate,
      effects: clip.effects.map((e) => ({ ...e, params: { ...e.params } })),
      audio: { ...clip.audio },
      keyframes: clip.keyframes.map((k) => ({
        ...k,
        bezier: k.bezier ? { ...k.bezier } : undefined,
      })),
    };
  }

  getCopiedAttributes(): ClipAttributesPayload | null {
    return this.copiedAttributes;
  }

  copyKeyframes(keyframes: readonly Keyframe[]): void {
    if (keyframes.length === 0) return;
    this.copiedKeyframes = keyframes.map((k) => ({
      ...k,
      bezier: k.bezier ? { ...k.bezier } : undefined,
    }));
  }

  getCopiedKeyframes(): readonly Keyframe[] {
    return this.copiedKeyframes;
  }

  getSnapshot(): TimelineClipboardSnapshot {
    return {
      hasClips: this.copiedClips.length > 0,
      clipCount: this.copiedClips.length,
      hasAttributes: this.copiedAttributes !== null,
      hasKeyframes: this.copiedKeyframes.length > 0,
      keyframeCount: this.copiedKeyframes.length,
    };
  }

  clear(): void {
    this.copiedClips = [];
    this.copiedAttributes = null;
    this.copiedKeyframes = [];
  }
}

export function cloneClipWithFreshIds(
  source: Clip,
  overrides: {
    readonly trackId: string;
    readonly timelineStartUs: Microseconds;
    readonly linkedGroupId?: string | null;
  }
): Clip {
  const newClipId = createId('clp');
  const effectIdMap = new Map<string, string>();
  const effects = source.effects.map((e) => {
    const freshId = createId('fx');
    effectIdMap.set(e.id, freshId);
    return { ...e, id: freshId, params: { ...e.params } };
  });

  const keyframes = source.keyframes.map((kf) => {
    let prop = kf.property;
    if (prop.startsWith('effect:')) {
      const parts = prop.split(':');
      const mapped = parts[1] ? effectIdMap.get(parts[1]) : undefined;
      if (mapped && parts[2]) {
        prop = `effect:${mapped}:${parts[2]}` as Keyframe['property'];
      }
    }
    return {
      ...kf,
      id: createId('kf'),
      clipId: newClipId,
      property: prop,
      bezier: kf.bezier ? { ...kf.bezier } : undefined,
    };
  });

  return {
    ...cloneClipData(source),
    id: newClipId,
    trackId: overrides.trackId,
    timelineStartUs: Math.max(0, Math.round(overrides.timelineStartUs)),
    linkedGroupId: overrides.linkedGroupId ?? null,
    effects,
    keyframes,
  };
}

function cloneClipData(clip: Clip): Clip {
  return {
    ...clip,
    transform: { ...clip.transform },
    audio: { ...clip.audio },
    effects: clip.effects.map((e) => ({ ...e, params: { ...e.params } })),
    keyframes: clip.keyframes.map((k) => ({
      ...k,
      bezier: k.bezier ? { ...k.bezier } : undefined,
    })),
    text: clip.text ? { ...clip.text } : undefined,
    graphic: clip.graphic ? { ...clip.graphic } : undefined,
  };
}
