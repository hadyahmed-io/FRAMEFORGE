import {
  DEFAULT_CLIP_AUDIO,
  DEFAULT_GRAPHIC_CONFIG,
  DEFAULT_IMAGE_CLIP_DURATION_US,
  DEFAULT_TEXT_CLIP_DURATION_US,
  DEFAULT_TEXT_CONFIG,
  DEFAULT_TRACK_HEIGHT,
  DEFAULT_TRANSFORM,
  MAX_TRACK_HEIGHT,
  MIN_CLIP_DURATION_US,
  MIN_TRACK_HEIGHT,
} from '@shared/constants';
import type {
  Clip,
  ClipKind,
  EditInsertMode,
  GraphicOverlayConfig,
  MediaAsset,
  Microseconds,
  RationalFrameRate,
  TextOverlayConfig,
  TimelineMarker,
  Track,
  TrackType,
  Transition,
} from '@shared/types';
import { clamp, createId } from '@shared/utils';
import { snapMicrosecondsToFrame } from '@core/time';
import { pruneOrphanedTransitions } from '@core/transitions';

export interface TimelineState {
  readonly tracks: readonly Track[];
  readonly clips: readonly Clip[];
  readonly transitions: readonly Transition[];
  readonly markers: readonly TimelineMarker[];
}

export interface SnapResult {
  readonly snappedUs: Microseconds;
  readonly didSnap: boolean;
  readonly guideUs: Microseconds | null;
}

export function isTrackCompatibleWithClip(trackType: TrackType, clipKind: ClipKind): boolean {
  if (clipKind === 'audio') return trackType === 'audio';
  if (trackType === 'audio') return false;
  if (clipKind === 'text') return trackType === 'text' || trackType === 'overlay' || trackType === 'video';
  if (clipKind === 'graphic') return trackType === 'graphics' || trackType === 'overlay' || trackType === 'video' || trackType === 'text';
  return trackType === 'video' || trackType === 'overlay';
}

export function getClipEndUs(clip: Clip): Microseconds {
  return clip.timelineStartUs + clip.durationUs;
}

export function getTimelineDurationUs(clips: readonly Clip[]): Microseconds {
  let maxEnd = 0;
  for (const clip of clips) {
    const end = clip.timelineStartUs + clip.durationUs;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

/**
 * Queries clips intersecting [rangeStartUs, rangeEndUs] for viewport culling.
 * Complexity: O(N) scan with zero allocations for culled clips (fast for thousands of clips).
 */
export function queryClipsInRange(
  clips: readonly Clip[],
  rangeStartUs: Microseconds,
  rangeEndUs: Microseconds
): Clip[] {
  const result: Clip[] = [];
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i]!;
    if (c.timelineStartUs + c.durationUs >= rangeStartUs && c.timelineStartUs <= rangeEndUs) {
      result.push(c);
    }
  }
  return result;
}

/**
 * Returns all clips active at `timeUs` sorted by their track rendering order (bottom -> top).
 */
export function queryActiveClipsAtTime(
  tracks: readonly Track[],
  clips: readonly Clip[],
  timeUs: Microseconds
): { clip: Clip; track: Track }[] {
  const trackMap = new Map<string, Track>();
  for (const t of tracks) trackMap.set(t.id, t);

  const active: { clip: Clip; track: Track }[] = [];
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]!;
    if (timeUs >= clip.timelineStartUs && timeUs < clip.timelineStartUs + clip.durationUs) {
      const track = trackMap.get(clip.trackId);
      if (track) active.push({ clip, track });
    }
  }

  active.sort((a, b) => a.track.order - b.track.order);
  return active;
}

/**
 * Collects magnetic snap targets (playhead, 0, markers, and clip boundaries excluding moving clip IDs).
 */
export function snapTimestamp(params: {
  targetUs: Microseconds;
  clips: readonly Clip[];
  markers?: readonly TimelineMarker[];
  playheadUs: Microseconds;
  excludeClipIds?: ReadonlySet<string>;
  thresholdUs: Microseconds;
  snapEnabled: boolean;
  frameRate?: RationalFrameRate;
}): SnapResult {
  const raw = Math.max(0, Math.round(params.targetUs));
  if (!params.snapEnabled || params.thresholdUs <= 0) {
    const quantized = params.frameRate ? snapMicrosecondsToFrame(raw, params.frameRate) : raw;
    return { snappedUs: quantized, didSnap: false, guideUs: null };
  }

  let bestDelta = params.thresholdUs + 1;
  let bestPoint: Microseconds | null = null;

  const consider = (pointUs: Microseconds) => {
    const delta = Math.abs(raw - pointUs);
    if (delta < bestDelta) {
      bestDelta = delta;
      bestPoint = pointUs;
    }
  };

  consider(0);
  consider(params.playheadUs);

  if (params.markers) {
    for (const m of params.markers) consider(m.timeUs);
  }

  for (const clip of params.clips) {
    if (params.excludeClipIds?.has(clip.id)) continue;
    consider(clip.timelineStartUs);
    consider(clip.timelineStartUs + clip.durationUs);
  }

  if (bestPoint !== null) {
    return { snappedUs: bestPoint, didSnap: true, guideUs: bestPoint };
  }

  const quantized = params.frameRate ? snapMicrosecondsToFrame(raw, params.frameRate) : raw;
  return { snappedUs: quantized, didSnap: false, guideUs: null };
}

export function createClipFromAsset(params: {
  asset: MediaAsset;
  trackId: string;
  timelineStartUs: Microseconds;
}): Clip {
  const isImage = params.asset.category === 'image';
  const kind: ClipKind =
    params.asset.category === 'audio'
      ? 'audio'
      : isImage
        ? 'image'
        : 'video';
  const sourceDur = isImage
    ? null
    : Math.max(MIN_CLIP_DURATION_US, params.asset.metadata.durationUs ?? DEFAULT_IMAGE_CLIP_DURATION_US);
  const dur = isImage ? DEFAULT_IMAGE_CLIP_DURATION_US : sourceDur!;

  return {
    id: createId('clp'),
    trackId: params.trackId,
    assetId: params.asset.id,
    kind,
    name: params.asset.label,
    timelineStartUs: Math.max(0, Math.round(params.timelineStartUs)),
    durationUs: dur,
    sourceInUs: 0,
    sourceOutUs: dur,
    sourceDurationUs: sourceDur,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO },
    effects: [],
    keyframes: [],
  };
}

export function createTextClip(params: {
  trackId: string;
  timelineStartUs: Microseconds;
  durationUs?: Microseconds;
  name?: string;
  text?: Partial<TextOverlayConfig>;
  positionX?: number;
  positionY?: number;
}): Clip {
  const dur = Math.max(MIN_CLIP_DURATION_US, Math.round(params.durationUs ?? DEFAULT_TEXT_CLIP_DURATION_US));
  return {
    id: createId('clp'),
    trackId: params.trackId,
    assetId: null,
    kind: 'text',
    name: params.name ?? (params.text?.text?.split('\n')[0]?.slice(0, 28) || 'Text Overlay'),
    timelineStartUs: Math.max(0, Math.round(params.timelineStartUs)),
    durationUs: dur,
    sourceInUs: 0,
    sourceOutUs: dur,
    sourceDurationUs: null,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: {
      ...DEFAULT_TRANSFORM,
      positionX: params.positionX ?? 0,
      positionY: params.positionY ?? 0,
    },
    audio: { ...DEFAULT_CLIP_AUDIO, muted: true },
    effects: [],
    keyframes: [],
    text: { ...DEFAULT_TEXT_CONFIG, ...params.text },
  };
}

export function createGraphicClip(params: {
  trackId: string;
  timelineStartUs: Microseconds;
  durationUs?: Microseconds;
  name?: string;
  graphic?: Partial<GraphicOverlayConfig>;
  positionX?: number;
  positionY?: number;
}): Clip {
  const dur = Math.max(MIN_CLIP_DURATION_US, Math.round(params.durationUs ?? DEFAULT_TEXT_CLIP_DURATION_US));
  return {
    id: createId('clp'),
    trackId: params.trackId,
    assetId: null,
    kind: 'graphic',
    name: params.name ?? 'Graphic Shape',
    timelineStartUs: Math.max(0, Math.round(params.timelineStartUs)),
    durationUs: dur,
    sourceInUs: 0,
    sourceOutUs: dur,
    sourceDurationUs: null,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: {
      ...DEFAULT_TRANSFORM,
      positionX: params.positionX ?? 0,
      positionY: params.positionY ?? 0,
    },
    audio: { ...DEFAULT_CLIP_AUDIO, muted: true },
    effects: [],
    keyframes: [],
    graphic: { ...DEFAULT_GRAPHIC_CONFIG, ...params.graphic },
  };
}

export function addTrack(
  state: TimelineState,
  params: { type: TrackType; name?: string }
): { state: TimelineState; track: Track } {
  const sameTypeCount = state.tracks.filter((t) => t.type === params.type).length + 1;
  const prefix =
    params.type === 'video'
      ? 'V'
      : params.type === 'audio'
        ? 'A'
        : params.type === 'text'
          ? 'T'
          : params.type === 'graphics'
            ? 'G'
            : 'OV';
  const track: Track = {
    id: createId('trk'),
    name: params.name?.trim() || `${prefix}${sameTypeCount} ${capitalize(params.type)}`,
    type: params.type,
    order: state.tracks.length,
    visible: true,
    muted: false,
    locked: false,
    solo: false,
    height: DEFAULT_TRACK_HEIGHT,
    volume: 1,
    pan: 0,
  };
  return {
    track,
    state: { ...state, tracks: [...state.tracks, track] },
  };
}

export function deleteTrack(state: TimelineState, trackId: string): TimelineState {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track || track.locked) return state;
  const remainingTracks = state.tracks
    .filter((t) => t.id !== trackId)
    .map((t, idx) => ({ ...t, order: idx }));
  const remainingClips = state.clips.filter((c) => c.trackId !== trackId);
  const remainingTransitions = pruneOrphanedTransitions(
    state.transitions.filter((tr) => tr.trackId !== trackId),
    remainingClips
  );
  return {
    ...state,
    tracks: remainingTracks,
    clips: remainingClips,
    transitions: remainingTransitions,
  };
}

export function reorderTracks(
  state: TimelineState,
  fromIndex: number,
  toIndex: number
): TimelineState {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= state.tracks.length ||
    toIndex >= state.tracks.length
  ) {
    return state;
  }
  const next = [...state.tracks];
  const [moved] = next.splice(fromIndex, 1);
  if (!moved) return state;
  next.splice(toIndex, 0, moved);
  return {
    ...state,
    tracks: next.map((t, idx) => ({ ...t, order: idx })),
  };
}

export function updateTrack(
  state: TimelineState,
  trackId: string,
  patch: Partial<Pick<Track, 'name' | 'visible' | 'muted' | 'locked' | 'solo' | 'height' | 'volume' | 'pan' | 'colorTag'>>
): TimelineState {
  return {
    ...state,
    tracks: state.tracks.map((t) =>
      t.id === trackId
        ? {
            ...t,
            ...patch,
            height: patch.height !== undefined ? clamp(Math.round(patch.height), MIN_TRACK_HEIGHT, MAX_TRACK_HEIGHT) : t.height,
            volume: patch.volume !== undefined ? clamp(patch.volume, 0, 2) : t.volume,
            pan: patch.pan !== undefined ? clamp(patch.pan, -1, 1) : t.pan,
          }
        : t
    ),
  };
}

/**
 * Adds a clip onto a track supporting Overwrite (default) and Insert editing modes.
 * - Overwrite: trims/splits any existing clips on the same track that collide with the new clip.
 * - Insert: pushes existing clips starting at or after the insertion point downstream by `clip.durationUs`.
 */
export function addClipToTimeline(
  state: TimelineState,
  clip: Clip,
  mode: EditInsertMode = 'overwrite'
): TimelineState {
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked || !isTrackCompatibleWithClip(track.type, clip.kind)) {
    return state;
  }

  const start = Math.max(0, Math.round(clip.timelineStartUs));
  const dur = Math.max(MIN_CLIP_DURATION_US, Math.round(clip.durationUs));
  const end = start + dur;
  const normalizedClip: Clip = { ...clip, timelineStartUs: start, durationUs: dur };

  let nextClips: Clip[] = [];

  if (mode === 'insert') {
    for (const existing of state.clips) {
      if (existing.trackId !== clip.trackId) {
        nextClips.push(existing);
        continue;
      }
      const exEnd = existing.timelineStartUs + existing.durationUs;
      if (existing.timelineStartUs >= start) {
        nextClips.push({ ...existing, timelineStartUs: existing.timelineStartUs + dur });
      } else if (exEnd > start) {
        // Split existing clip at insertion point and shift right piece downstream
        const splitRes = splitSingleClip(existing, start);
        if (splitRes) {
          nextClips.push(splitRes.left);
          nextClips.push({ ...splitRes.right, timelineStartUs: splitRes.right.timelineStartUs + dur });
        } else {
          nextClips.push(existing);
        }
      } else {
        nextClips.push(existing);
      }
    }
    nextClips.push(normalizedClip);
  } else {
    // Overwrite: resolve overlaps on same track
    for (const existing of state.clips) {
      if (existing.trackId !== clip.trackId || existing.id === clip.id) {
        nextClips.push(existing);
        continue;
      }
      const exStart = existing.timelineStartUs;
      const exEnd = exStart + existing.durationUs;

      // Disjoint
      if (exEnd <= start || exStart >= end) {
        nextClips.push(existing);
        continue;
      }
      // Completely covered -> drop
      if (exStart >= start && exEnd <= end) {
        continue;
      }
      // Overlaps middle -> keep left & right remnants
      if (exStart < start && exEnd > end) {
        const leftTrim = trimClipEndInternal(existing, start);
        const rightTrim = trimClipStartInternal(existing, end);
        if (leftTrim) nextClips.push(leftTrim);
        if (rightTrim) nextClips.push({ ...rightTrim, id: createId('clp') });
        continue;
      }
      // Overlaps tail -> trim end
      if (exStart < start && exEnd > start) {
        const trimmed = trimClipEndInternal(existing, start);
        if (trimmed) nextClips.push(trimmed);
        continue;
      }
      // Overlaps head -> trim start
      if (exStart < end && exEnd > end) {
        const trimmed = trimClipStartInternal(existing, end);
        if (trimmed) nextClips.push(trimmed);
      }
    }
    nextClips.push(normalizedClip);
  }

  return {
    ...state,
    clips: nextClips,
    transitions: pruneOrphanedTransitions(state.transitions, nextClips),
  };
}

/**
 * Removes one or more clips. When `ripple` is true, shifts downstream clips on the same
 * track(s) leftward to close the removed gap(s).
 */
export function removeClips(
  state: TimelineState,
  clipIds: readonly string[],
  ripple = false
): TimelineState {
  const lockedTrackIds = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const toRemoveSet = new Set(clipIds);
  const removedClips = state.clips.filter(
    (c) => toRemoveSet.has(c.id) && !c.locked && !lockedTrackIds.has(c.trackId)
  );
  if (removedClips.length === 0) return state;

  const actualRemovedIds = new Set(removedClips.map((c) => c.id));
  let remaining = state.clips.filter((c) => !actualRemovedIds.has(c.id));

  if (ripple) {
    // Group removed spans per track and close gaps right-to-left so multiple deletions compose accurately
    const byTrack = new Map<string, Clip[]>();
    for (const rc of removedClips) {
      let arr = byTrack.get(rc.trackId);
      if (!arr) {
        arr = [];
        byTrack.set(rc.trackId, arr);
      }
      arr.push(rc);
    }

    for (const [trackId, trackRemoved] of byTrack) {
      trackRemoved.sort((a, b) => b.timelineStartUs - a.timelineStartUs);
      for (const rc of trackRemoved) {
        const gapEnd = rc.timelineStartUs + rc.durationUs;
        const shift = rc.durationUs;
        remaining = remaining.map((c) =>
          c.trackId === trackId && c.timelineStartUs >= gapEnd
            ? { ...c, timelineStartUs: Math.max(0, c.timelineStartUs - shift) }
            : c
        );
      }
    }
  }

  return {
    ...state,
    clips: remaining,
    transitions: pruneOrphanedTransitions(state.transitions, remaining),
  };
}

/**
 * Moves one or multiple clips by `deltaUs` and optionally reassigns target track.
 * Respects locked tracks/clips and prevents negative timeline positions.
 */
export function moveClips(
  state: TimelineState,
  clipIds: readonly string[],
  deltaUs: Microseconds,
  targetTrackId?: string
): TimelineState {
  const lockedTrackIds = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const trackMap = new Map(state.tracks.map((t) => [t.id, t]));
  const moveSet = new Set(clipIds);

  const movable = state.clips.filter(
    (c) => moveSet.has(c.id) && !c.locked && !lockedTrackIds.has(c.trackId)
  );
  if (movable.length === 0) return state;

  // Clamp group delta so earliest clip in selection cannot go below 0
  let minStart = Infinity;
  for (const c of movable) {
    if (c.timelineStartUs < minStart) minStart = c.timelineStartUs;
  }
  const clampedDelta = Math.max(-minStart, Math.round(deltaUs));

  const targetTrack = targetTrackId ? trackMap.get(targetTrackId) ?? null : null;
  const canMoveToTargetTrack =
    targetTrack !== null &&
    !targetTrack.locked &&
    movable.every((c) => isTrackCompatibleWithClip(targetTrack.type, c.kind));

  const movedIds = new Set(movable.map((c) => c.id));
  const nextClips = state.clips.map((c) => {
    if (!movedIds.has(c.id)) return c;
    return {
      ...c,
      timelineStartUs: Math.max(0, c.timelineStartUs + clampedDelta),
      trackId: canMoveToTargetTrack && targetTrack ? targetTrack.id : c.trackId,
    };
  });

  // Update transition trackId if both endpoints moved together
  const clipById = new Map(nextClips.map((c) => [c.id, c]));
  const nextTransitions = state.transitions.filter((tr) => {
    const f = tr.fromClipId ? clipById.get(tr.fromClipId) : null;
    const t = tr.toClipId ? clipById.get(tr.toClipId) : null;
    if (f && t && f.trackId !== t.trackId) return false;
    return true;
  });

  return {
    ...state,
    clips: nextClips,
    transitions: pruneOrphanedTransitions(nextTransitions, nextClips),
  };
}

function trimClipStartInternal(clip: Clip, newTimelineStartUs: Microseconds): Clip | null {
  const oldEnd = clip.timelineStartUs + clip.durationUs;
  const minStartAllowedBySource =
    clip.sourceDurationUs !== null
      ? clip.timelineStartUs - Math.round(clip.sourceInUs / clip.playbackRate)
      : 0;
  const clampedStart = clamp(
    Math.round(newTimelineStartUs),
    Math.max(0, minStartAllowedBySource),
    oldEnd - MIN_CLIP_DURATION_US
  );

  const deltaTimeline = clampedStart - clip.timelineStartUs;
  const newDuration = oldEnd - clampedStart;
  if (newDuration < MIN_CLIP_DURATION_US) return null;

  const newSourceIn = Math.max(0, Math.round(clip.sourceInUs + deltaTimeline * clip.playbackRate));
  const shiftedKeyframes = clip.keyframes
    .map((kf) => ({ ...kf, timeUs: kf.timeUs - deltaTimeline }))
    .filter((kf) => kf.timeUs >= 0 && kf.timeUs <= newDuration);

  return {
    ...clip,
    timelineStartUs: clampedStart,
    durationUs: newDuration,
    sourceInUs: newSourceIn,
    keyframes: shiftedKeyframes,
  };
}

function trimClipEndInternal(clip: Clip, newTimelineEndUs: Microseconds): Clip | null {
  const maxDurationBySource =
    clip.sourceDurationUs !== null
      ? Math.max(MIN_CLIP_DURATION_US, Math.round((clip.sourceDurationUs - clip.sourceInUs) / clip.playbackRate))
      : Number.MAX_SAFE_INTEGER;
  const desiredDuration = Math.round(newTimelineEndUs) - clip.timelineStartUs;
  const clampedDuration = clamp(desiredDuration, MIN_CLIP_DURATION_US, maxDurationBySource);
  if (clampedDuration < MIN_CLIP_DURATION_US) return null;

  const newSourceOut = Math.round(clip.sourceInUs + clampedDuration * clip.playbackRate);
  const filteredKeyframes = clip.keyframes.filter((kf) => kf.timeUs <= clampedDuration);

  return {
    ...clip,
    durationUs: clampedDuration,
    sourceOutUs: newSourceOut,
    keyframes: filteredKeyframes,
  };
}

export function trimClipStart(
  state: TimelineState,
  clipId: string,
  newTimelineStartUs: Microseconds,
  ripple = false
): TimelineState {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return state;
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return state;

  const trimmed = trimClipStartInternal(clip, newTimelineStartUs);
  if (!trimmed) return state;

  const delta = trimmed.timelineStartUs - clip.timelineStartUs;
  let nextClips = state.clips.map((c) => (c.id === clipId ? trimmed : c));

  if (ripple && delta !== 0) {
    // Ripple trim start shifts the trimmed clip and everything downstream back to original start
    nextClips = nextClips.map((c) => {
      if (c.trackId !== clip.trackId) return c;
      if (c.id === clipId || c.timelineStartUs >= clip.timelineStartUs + clip.durationUs) {
        return { ...c, timelineStartUs: Math.max(0, c.timelineStartUs - delta) };
      }
      return c;
    });
  }

  return { ...state, clips: nextClips };
}

export function trimClipEnd(
  state: TimelineState,
  clipId: string,
  newTimelineEndUs: Microseconds,
  ripple = false
): TimelineState {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return state;
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return state;

  const trimmed = trimClipEndInternal(clip, newTimelineEndUs);
  if (!trimmed) return state;

  const oldEnd = clip.timelineStartUs + clip.durationUs;
  const newEnd = trimmed.timelineStartUs + trimmed.durationUs;
  const delta = newEnd - oldEnd;

  let nextClips = state.clips.map((c) => (c.id === clipId ? trimmed : c));

  if (ripple && delta !== 0) {
    nextClips = nextClips.map((c) => {
      if (c.trackId === clip.trackId && c.id !== clipId && c.timelineStartUs >= oldEnd) {
        return { ...c, timelineStartUs: Math.max(0, c.timelineStartUs + delta) };
      }
      return c;
    });
  }

  return { ...state, clips: nextClips };
}

function splitSingleClip(
  clip: Clip,
  splitTimeUs: Microseconds
): { left: Clip; right: Clip } | null {
  const split = Math.round(splitTimeUs);
  const clipEnd = clip.timelineStartUs + clip.durationUs;
  if (split <= clip.timelineStartUs + MIN_CLIP_DURATION_US || split >= clipEnd - MIN_CLIP_DURATION_US) {
    return null;
  }

  const leftDur = split - clip.timelineStartUs;
  const rightDur = clipEnd - split;
  const midSourceUs = Math.round(clip.sourceInUs + leftDur * clip.playbackRate);
  const rightId = createId('clp');

  const leftKeyframes = clip.keyframes.filter((kf) => kf.timeUs <= leftDur);
  const rightKeyframes = clip.keyframes
    .filter((kf) => kf.timeUs >= leftDur)
    .map((kf) => ({
      ...kf,
      id: createId('kf'),
      clipId: rightId,
      timeUs: kf.timeUs - leftDur,
    }));

  const left: Clip = {
    ...clip,
    durationUs: leftDur,
    sourceOutUs: midSourceUs,
    audio: { ...clip.audio, fadeOutUs: Math.min(clip.audio.fadeOutUs, leftDur) },
    keyframes: leftKeyframes,
  };

  const right: Clip = {
    ...clip,
    id: rightId,
    timelineStartUs: split,
    durationUs: rightDur,
    sourceInUs: midSourceUs,
    audio: { ...clip.audio, fadeInUs: Math.min(clip.audio.fadeInUs, rightDur) },
    effects: clip.effects.map((e) => ({ ...e, id: createId('fx'), params: { ...e.params } })),
    keyframes: rightKeyframes,
  };

  return { left, right };
}

/**
 * Splits a clip at `splitTimeUs` into two contiguous clips preserving exact source frames,
 * effects, and keyframe timing. Updates outgoing transitions referencing the original clip.
 */
export function splitClipAtTime(
  state: TimelineState,
  clipId: string,
  splitTimeUs: Microseconds
): { state: TimelineState; rightClipId: string | null } {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return { state, rightClipId: null };
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return { state, rightClipId: null };

  const res = splitSingleClip(clip, splitTimeUs);
  if (!res) return { state, rightClipId: null };

  const nextClips: Clip[] = [];
  for (const c of state.clips) {
    if (c.id === clipId) {
      nextClips.push(res.left, res.right);
    } else {
      nextClips.push(c);
    }
  }

  // Re-attach transitions where original clip was the outgoing clip to the new right clip
  const nextTransitions = state.transitions.map((tr) =>
    tr.fromClipId === clipId ? { ...tr, fromClipId: res.right.id } : tr
  );

  return {
    rightClipId: res.right.id,
    state: { ...state, clips: nextClips, transitions: nextTransitions },
  };
}

export function duplicateClips(
  state: TimelineState,
  clipIds: readonly string[]
): { state: TimelineState; duplicatedIds: string[] } {
  const lockedTrackIds = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const targets = state.clips.filter(
    (c) => clipIds.includes(c.id) && !lockedTrackIds.has(c.trackId)
  );
  if (targets.length === 0) return { state, duplicatedIds: [] };

  const duplicatedIds: string[] = [];
  const nextClips = [...state.clips];

  for (const src of targets) {
    const newId = createId('clp');
    duplicatedIds.push(newId);
    nextClips.push({
      ...src,
      id: newId,
      name: `${src.name} (Copy)`,
      timelineStartUs: src.timelineStartUs + src.durationUs,
      effects: src.effects.map((e) => ({ ...e, id: createId('fx'), params: { ...e.params } })),
      keyframes: src.keyframes.map((k) => ({ ...k, id: createId('kf'), clipId: newId })),
    });
  }

  return {
    state: { ...state, clips: nextClips },
    duplicatedIds,
  };
}

export function changeClipSpeed(
  state: TimelineState,
  clipId: string,
  newPlaybackRate: number
): TimelineState {
  const rate = clamp(newPlaybackRate, 0.1, 8);
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return state;
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return state;

  const sourceSpan = Math.max(MIN_CLIP_DURATION_US, clip.sourceOutUs - clip.sourceInUs);
  const newDuration = Math.max(MIN_CLIP_DURATION_US, Math.round(sourceSpan / rate));
  const scaleRatio = newDuration / Math.max(1, clip.durationUs);

  return {
    ...state,
    clips: state.clips.map((c) =>
      c.id === clipId
        ? {
            ...c,
            playbackRate: rate,
            durationUs: newDuration,
            keyframes: c.keyframes.map((kf) => ({
              ...kf,
              timeUs: Math.round(kf.timeUs * scaleRatio),
            })),
          }
        : c
    ),
  };
}

export function replaceClipMedia(
  state: TimelineState,
  clipId: string,
  newAsset: MediaAsset
): TimelineState {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return state;
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return state;

  const newSourceDuration =
    newAsset.category === 'image' ? null : newAsset.metadata.durationUs;
  const newDuration =
    newSourceDuration !== null
      ? Math.min(clip.durationUs, Math.max(MIN_CLIP_DURATION_US, newSourceDuration))
      : clip.durationUs;

  return {
    ...state,
    clips: state.clips.map((c) =>
      c.id === clipId
        ? {
            ...c,
            assetId: newAsset.id,
            name: newAsset.label,
            sourceInUs: 0,
            sourceOutUs: Math.round(newDuration * c.playbackRate),
            sourceDurationUs: newSourceDuration,
            durationUs: newDuration,
          }
        : c
    ),
  };
}

/**
 * Finds adjacent or slightly overlapping clips on the same track so transitions can be inserted cleanly.
 */
export function findAdjacentClipForTransition(
  clips: readonly Clip[],
  clipId: string,
  toleranceUs: Microseconds = 100_000
): { fromClip: Clip; toClip: Clip } | null {
  const clip = clips.find((c) => c.id === clipId);
  if (!clip) return null;
  const clipEnd = clip.timelineStartUs + clip.durationUs;

  // Prefer clip immediately following `clip`
  const after = clips.find(
    (other) =>
      other.id !== clip.id &&
      other.trackId === clip.trackId &&
      Math.abs(other.timelineStartUs - clipEnd) <= toleranceUs
  );
  if (after) return { fromClip: clip, toClip: after };

  // Otherwise check clip immediately preceding `clip`
  const before = clips.find(
    (other) =>
      other.id !== clip.id &&
      other.trackId === clip.trackId &&
      Math.abs(other.timelineStartUs + other.durationUs - clip.timelineStartUs) <= toleranceUs
  );
  if (before) return { fromClip: before, toClip: clip };

  return null;
}

function capitalize(str: string): string {
  return str.charAt(0).toUpperCase() + str.slice(1);
}
