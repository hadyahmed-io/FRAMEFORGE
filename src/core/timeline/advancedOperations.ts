import {
  DEFAULT_CLIP_AUDIO,
  DEFAULT_TRACK_HEIGHT,
  DEFAULT_TRANSFORM,
  MIN_CLIP_DURATION_US,
} from '@shared/constants';
import type {
  Clip,
  EditInsertMode,
  Keyframe,
  MediaAsset,
  Microseconds,
  TimelineMarker,
  Track,
  TrackType,
} from '@shared/types';
import { clamp, createId } from '@shared/utils';
import {
  cloneClipWithFreshIds,
  type ClipAttributesPayload,
  type ClipboardClipEntry,
  type PasteAttributesMask,
} from '@core/clipboard';
import { pruneOrphanedTransitions } from '@core/transitions';
import {
  addClipToTimeline,
  isTrackCompatibleWithClip,
  type TimelineState,
} from './operations';

export interface OperationResult {
  readonly state: TimelineState;
  readonly changed: boolean;
  readonly error?: string;
  readonly createdClipIds?: readonly string[];
  readonly createdTrackId?: string;
}

/**
 * Inserts a new track at a specific index (used for Add Track Above / Add Track Below).
 */
export function insertTrackAt(
  state: TimelineState,
  params: { type: TrackType; index: number; name?: string }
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
    name: params.name?.trim() || `${prefix}${sameTypeCount} ${params.type[0]!.toUpperCase()}${params.type.slice(1)}`,
    type: params.type,
    order: params.index,
    visible: true,
    muted: false,
    locked: false,
    solo: false,
    height: DEFAULT_TRACK_HEIGHT,
    volume: 1,
    pan: 0,
  };
  const clampedIdx = clamp(Math.round(params.index), 0, state.tracks.length);
  const nextTracks = [...state.tracks];
  nextTracks.splice(clampedIdx, 0, track);
  const reordered = nextTracks.map((t, i) => ({ ...t, order: i }));
  return {
    track: { ...track, order: clampedIdx },
    state: { ...state, tracks: reordered },
  };
}

/**
 * Duplicates a track (optionally duplicating all clips on it with fresh IDs).
 */
export function duplicateTrack(
  state: TimelineState,
  trackId: string,
  includeClips = true
): OperationResult {
  const idx = state.tracks.findIndex((t) => t.id === trackId);
  if (idx < 0) return { state, changed: false, error: 'Track not found.' };
  const sourceTrack = state.tracks[idx]!;
  const newTrackId = createId('trk');
  const clonedTrack: Track = {
    ...sourceTrack,
    id: newTrackId,
    name: `${sourceTrack.name} (Copy)`,
    locked: false,
  };

  const nextTracks = [...state.tracks];
  nextTracks.splice(idx + 1, 0, clonedTrack);
  const reordered = nextTracks.map((t, i) => ({ ...t, order: i }));

  const createdClipIds: string[] = [];
  let nextClips = [...state.clips];
  if (includeClips) {
    const sourceClips = state.clips.filter((c) => c.trackId === trackId);
    for (const c of sourceClips) {
      const copy = cloneClipWithFreshIds(c, {
        trackId: newTrackId,
        timelineStartUs: c.timelineStartUs,
      });
      createdClipIds.push(copy.id);
      nextClips.push(copy);
    }
  }

  return {
    state: { ...state, tracks: reordered, clips: nextClips },
    changed: true,
    createdTrackId: newTrackId,
    createdClipIds,
  };
}

/**
 * Deletes a track with an optional target track to migrate its clips before removal.
 */
export function deleteTrackWithOptions(
  state: TimelineState,
  trackId: string,
  moveClipsToTrackId?: string
): OperationResult {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track) return { state, changed: false, error: 'Track not found.' };
  if (track.locked) return { state, changed: false, error: 'Unlock track before deleting.' };
  if (state.tracks.length <= 1) {
    return { state, changed: false, error: 'Cannot delete the only remaining track.' };
  }

  let nextClips: Clip[];
  if (moveClipsToTrackId) {
    const dest = state.tracks.find((t) => t.id === moveClipsToTrackId);
    if (!dest || dest.id === trackId || dest.locked) {
      return { state, changed: false, error: 'Destination track is locked or invalid.' };
    }
    const trackClips = state.clips.filter((c) => c.trackId === trackId);
    if (!trackClips.every((c) => isTrackCompatibleWithClip(dest.type, c.kind))) {
      return { state, changed: false, error: `Track "${dest.name}" is incompatible with clips on "${track.name}".` };
    }
    nextClips = state.clips.map((c) =>
      c.trackId === trackId ? { ...c, trackId: dest.id } : c
    );
  } else {
    nextClips = state.clips.filter((c) => c.trackId !== trackId);
  }

  const remainingTracks = state.tracks
    .filter((t) => t.id !== trackId)
    .map((t, i) => ({ ...t, order: i }));

  const remainingTransitions = pruneOrphanedTransitions(
    state.transitions.filter((tr) => tr.trackId !== trackId || Boolean(moveClipsToTrackId)),
    nextClips
  );

  return {
    state: {
      ...state,
      tracks: remainingTracks,
      clips: nextClips,
      transitions: remainingTransitions,
    },
    changed: true,
  };
}

/**
 * Inserts an empty time gap at `atTimeUs` on a single track (or all unlocked tracks if trackId is null).
 */
export function insertGapAtTime(
  state: TimelineState,
  trackId: string | null,
  atTimeUs: Microseconds,
  gapDurationUs: Microseconds
): OperationResult {
  const gap = Math.max(MIN_CLIP_DURATION_US, Math.round(gapDurationUs));
  const at = Math.max(0, Math.round(atTimeUs));
  const lockedTrackIds = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));

  if (trackId && lockedTrackIds.has(trackId)) {
    return { state, changed: false, error: 'Track is locked.' };
  }

  let movedAny = false;
  const nextClips = state.clips.map((c) => {
    if (trackId !== null && c.trackId !== trackId) return c;
    if (c.locked || lockedTrackIds.has(c.trackId)) return c;
    if (c.timelineStartUs >= at) {
      movedAny = true;
      return { ...c, timelineStartUs: c.timelineStartUs + gap };
    }
    return c;
  });

  if (!movedAny) {
    return { state, changed: false, error: 'No unlocked clips at or after this position to shift for a gap.' };
  }
  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Closes an empty gap containing `atTimeUs` on `trackId` by shifting downstream clips left.
 */
export function deleteGapAtTime(
  state: TimelineState,
  trackId: string,
  atTimeUs: Microseconds
): OperationResult {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track || track.locked) {
    return { state, changed: false, error: 'Track is locked or missing.' };
  }

  const at = Math.max(0, Math.round(atTimeUs));
  const trackClips = state.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);

  // Confirm pointer is in an empty gap (not inside a clip)
  for (const c of trackClips) {
    if (at >= c.timelineStartUs && at < c.timelineStartUs + c.durationUs) {
      return { state, changed: false, error: 'Pointer is inside a clip, not an empty gap.' };
    }
  }

  let gapStart = 0;
  let nextClipStart: Microseconds | null = null;
  for (const c of trackClips) {
    const end = c.timelineStartUs + c.durationUs;
    if (end <= at) {
      gapStart = Math.max(gapStart, end);
    } else if (c.timelineStartUs > at && nextClipStart === null) {
      nextClipStart = c.timelineStartUs;
      break;
    }
  }

  if (nextClipStart === null || nextClipStart <= gapStart) {
    return { state, changed: false, error: 'No empty gap to close at this position.' };
  }

  const gapSize = nextClipStart - gapStart;
  const nextClips = state.clips.map((c) => {
    if (c.trackId !== trackId || c.locked) return c;
    if (c.timelineStartUs >= nextClipStart!) {
      return { ...c, timelineStartUs: Math.max(0, c.timelineStartUs - gapSize) };
    }
    return c;
  });

  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Packs all unlocked clips on `trackId` contiguously from 0, removing all empty gaps.
 */
export function removeEmptyGapsOnTrack(state: TimelineState, trackId: string): OperationResult {
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track || track.locked) {
    return { state, changed: false, error: 'Track is locked or not found.' };
  }

  const trackClips = state.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  if (trackClips.length === 0) return { state, changed: false };

  let cursor = 0;
  let changed = false;
  const updatedMap = new Map<string, Microseconds>();

  for (const c of trackClips) {
    if (c.locked) {
      cursor = Math.max(cursor, c.timelineStartUs + c.durationUs);
      continue;
    }
    if (c.timelineStartUs !== cursor) {
      updatedMap.set(c.id, cursor);
      changed = true;
    }
    cursor += c.durationUs;
  }

  if (!changed) return { state, changed: false };

  const nextClips = state.clips.map((c) => {
    const nextStart = updatedMap.get(c.id);
    return nextStart !== undefined ? { ...c, timelineStartUs: nextStart } : c;
  });

  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Reverses the chronological placement order of a valid multi-clip selection (2+ clips).
 */
export function reverseClipOrder(state: TimelineState, clipIds: readonly string[]): OperationResult {
  const lockedTracks = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const selected = state.clips
    .filter((c) => clipIds.includes(c.id) && !c.locked && !lockedTracks.has(c.trackId))
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);

  if (selected.length < 2) {
    return { state, changed: false, error: 'Select at least 2 unlocked clips to reverse their order.' };
  }

  // Re-pack in reversed order starting from the earliest selected clip's start position,
  // preserving gaps between slots when clips were spaced apart.
  const firstStart = selected[0]!.timelineStartUs;
  const gaps: Microseconds[] = [];
  for (let i = 0; i < selected.length - 1; i++) {
    const curEnd = selected[i]!.timelineStartUs + selected[i]!.durationUs;
    gaps.push(Math.max(0, selected[i + 1]!.timelineStartUs - curEnd));
  }

  const reversed = [...selected].reverse();
  const newStartById = new Map<string, Microseconds>();
  let cursor = firstStart;
  for (let i = 0; i < reversed.length; i++) {
    const clip = reversed[i]!;
    newStartById.set(clip.id, cursor);
    cursor += clip.durationUs + (gaps[i] ?? 0);
  }

  const nextClips = state.clips.map((c) => {
    const s = newStartById.get(c.id);
    return s !== undefined ? { ...c, timelineStartUs: s } : c;
  });

  return { state: { ...state, clips: nextClips }, changed: true };
}

export function alignClipStarts(state: TimelineState, clipIds: readonly string[]): OperationResult {
  const lockedTracks = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const selected = state.clips.filter(
    (c) => clipIds.includes(c.id) && !c.locked && !lockedTracks.has(c.trackId)
  );
  if (selected.length < 2) return { state, changed: false, error: 'Select at least 2 unlocked clips.' };

  const targetStart = Math.min(...selected.map((c) => c.timelineStartUs));
  const selectedSet = new Set(selected.map((c) => c.id));
  let changed = false;
  const nextClips = state.clips.map((c) => {
    if (!selectedSet.has(c.id)) return c;
    if (c.timelineStartUs !== targetStart) changed = true;
    return { ...c, timelineStartUs: targetStart };
  });
  return { state: changed ? { ...state, clips: nextClips } : state, changed };
}

export function alignClipEnds(state: TimelineState, clipIds: readonly string[]): OperationResult {
  const lockedTracks = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const selected = state.clips.filter(
    (c) => clipIds.includes(c.id) && !c.locked && !lockedTracks.has(c.trackId)
  );
  if (selected.length < 2) return { state, changed: false, error: 'Select at least 2 unlocked clips.' };

  const targetEnd = Math.max(...selected.map((c) => c.timelineStartUs + c.durationUs));
  const selectedSet = new Set(selected.map((c) => c.id));
  let changed = false;
  const nextClips = state.clips.map((c) => {
    if (!selectedSet.has(c.id)) return c;
    const nextStart = Math.max(0, targetEnd - c.durationUs);
    if (c.timelineStartUs !== nextStart) changed = true;
    return { ...c, timelineStartUs: nextStart };
  });
  return { state: changed ? { ...state, clips: nextClips } : state, changed };
}

export function distributeClipsEvenly(state: TimelineState, clipIds: readonly string[]): OperationResult {
  const lockedTracks = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const selected = state.clips
    .filter((c) => clipIds.includes(c.id) && !c.locked && !lockedTracks.has(c.trackId))
    .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
  if (selected.length < 3) {
    return { state, changed: false, error: 'Select at least 3 unlocked clips to distribute evenly.' };
  }

  const firstStart = selected[0]!.timelineStartUs;
  const lastEnd = selected[selected.length - 1]!.timelineStartUs + selected[selected.length - 1]!.durationUs;
  const totalDur = selected.reduce((sum, c) => sum + c.durationUs, 0);
  const gap = Math.max(0, Math.round((lastEnd - firstStart - totalDur) / (selected.length - 1)));

  const startMap = new Map<string, Microseconds>();
  let cursor = firstStart;
  for (const c of selected) {
    startMap.set(c.id, cursor);
    cursor += c.durationUs + gap;
  }

  const nextClips = state.clips.map((c) => {
    const s = startMap.get(c.id);
    return s !== undefined ? { ...c, timelineStartUs: s } : c;
  });
  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Detaches audio from a video clip containing an audio stream:
 * - References the same media asset (zero binary duplication)
 * - Creates an independent audio clip at identical timelineStartUs/durationUs/sourceIn/sourceOut/speed
 * - Mutes the video clip's embedded audio and links both clips with a shared linkedGroupId
 */
export function detachAudioFromClip(
  state: TimelineState,
  clipId: string,
  assets: readonly MediaAsset[]
): OperationResult {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.kind !== 'video' || !clip.assetId) {
    return { state, changed: false, error: 'Clip is not a video clip with media.' };
  }
  const sourceTrack = state.tracks.find((t) => t.id === clip.trackId);
  if (!sourceTrack || sourceTrack.locked || clip.locked) {
    return { state, changed: false, error: 'Clip or track is locked.' };
  }
  const asset = assets.find((a) => a.id === clip.assetId);
  if (!asset || !asset.metadata.hasAudio) {
    return { state, changed: false, error: 'Video asset does not contain an audio stream.' };
  }

  let nextState = state;
  let audioTrack = nextState.tracks.find((t) => t.type === 'audio' && !t.locked);
  if (!audioTrack) {
    const inserted = insertTrackAt(nextState, { type: 'audio', index: nextState.tracks.length });
    nextState = inserted.state;
    audioTrack = inserted.track;
  }

  const groupId = clip.linkedGroupId ?? createId('lnk');
  const audioClipId = createId('clp');
  const detachedAudioClip: Clip = {
    id: audioClipId,
    trackId: audioTrack.id,
    assetId: clip.assetId,
    kind: 'audio',
    name: `${clip.name} (Audio)`,
    timelineStartUs: clip.timelineStartUs,
    durationUs: clip.durationUs,
    sourceInUs: clip.sourceInUs,
    sourceOutUs: clip.sourceOutUs,
    sourceDurationUs: clip.sourceDurationUs,
    playbackRate: clip.playbackRate,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...clip.audio, muted: false },
    effects: [],
    keyframes: clip.keyframes
      .filter((k) => k.property === 'volume' || k.property === 'pan')
      .map((k) => ({ ...k, id: createId('kf'), clipId: audioClipId })),
    linkedGroupId: groupId,
    showWaveform: true,
    waveformScale: 1,
  };

  const updatedClips = nextState.clips.map((c) =>
    c.id === clip.id
      ? {
          ...c,
          linkedGroupId: groupId,
          audio: { ...c.audio, muted: true },
        }
      : c
  );

  const finalState = addClipToTimeline(
    { ...nextState, clips: updatedClips },
    detachedAudioClip,
    'overwrite'
  );

  return {
    state: finalState,
    changed: true,
    createdClipIds: [audioClipId],
  };
}

export function linkClips(state: TimelineState, clipIds: readonly string[]): OperationResult {
  if (clipIds.length < 2) {
    return { state, changed: false, error: 'Select at least 2 clips to link.' };
  }
  const groupId = createId('lnk');
  const set = new Set(clipIds);
  const nextClips = state.clips.map((c) => (set.has(c.id) ? { ...c, linkedGroupId: groupId } : c));
  return { state: { ...state, clips: nextClips }, changed: true };
}

export function unlinkClips(state: TimelineState, clipIds: readonly string[]): OperationResult {
  const targetGroups = new Set<string>();
  const set = new Set(clipIds);
  for (const c of state.clips) {
    if (set.has(c.id) && c.linkedGroupId) targetGroups.add(c.linkedGroupId);
  }
  if (targetGroups.size === 0) return { state, changed: false };
  const nextClips = state.clips.map((c) =>
    c.linkedGroupId && targetGroups.has(c.linkedGroupId) ? { ...c, linkedGroupId: null } : c
  );
  return { state: { ...state, clips: nextClips }, changed: true };
}

export function getLinkedClipIds(clips: readonly Clip[], clipId: string): string[] {
  const clip = clips.find((c) => c.id === clipId);
  if (!clip) return [];
  if (!clip.linkedGroupId) return [clip.id];
  return clips.filter((c) => c.linkedGroupId === clip.linkedGroupId).map((c) => c.id);
}

/**
 * Moves a visual clip forward/backward/to-front/to-back across compatible tracks
 * in actual compositing order (higher Track.order renders above lower Track.order).
 */
export function bringClipLayer(
  state: TimelineState,
  clipId: string,
  direction: 'forward' | 'backward' | 'front' | 'back'
): OperationResult {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return { state, changed: false, error: 'Clip is locked or missing.' };

  const compatibleTracks = [...state.tracks]
    .filter((t) => !t.locked && isTrackCompatibleWithClip(t.type, clip.kind))
    .sort((a, b) => a.order - b.order);

  const curIdx = compatibleTracks.findIndex((t) => t.id === clip.trackId);
  if (curIdx < 0 || compatibleTracks.length <= 1) {
    return { state, changed: false, error: 'No additional unlocked compatible track available for layer ordering.' };
  }

  let nextIdx = curIdx;
  if (direction === 'forward') nextIdx = Math.min(compatibleTracks.length - 1, curIdx + 1);
  else if (direction === 'backward') nextIdx = Math.max(0, curIdx - 1);
  else if (direction === 'front') nextIdx = compatibleTracks.length - 1;
  else if (direction === 'back') nextIdx = 0;

  if (nextIdx === curIdx) return { state, changed: false };

  const targetTrack = compatibleTracks[nextIdx]!;
  const nextClips = state.clips.map((c) =>
    c.id === clipId ? { ...c, trackId: targetTrack.id } : c
  );
  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Adjusts a clip's timeline duration directly, clamping bounded video/audio sources
 * while allowing arbitrary duration on images, text, and graphics.
 */
export function setClipCustomDuration(
  state: TimelineState,
  clipId: string,
  newDurationUs: Microseconds
): OperationResult {
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return { state, changed: false, error: 'Clip is locked or missing.' };
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return { state, changed: false, error: 'Track is locked.' };

  const maxDur =
    clip.sourceDurationUs !== null
      ? Math.max(MIN_CLIP_DURATION_US, Math.round((clip.sourceDurationUs - clip.sourceInUs) / clip.playbackRate))
      : Number.MAX_SAFE_INTEGER;

  const clamped = clamp(Math.round(newDurationUs), MIN_CLIP_DURATION_US, maxDur);
  if (clamped === clip.durationUs) return { state, changed: false };

  const newSourceOut = Math.round(clip.sourceInUs + clamped * clip.playbackRate);
  const nextClips = state.clips.map((c) =>
    c.id === clipId
      ? {
          ...c,
          durationUs: clamped,
          sourceOutUs: newSourceOut,
          keyframes: c.keyframes.filter((kf) => kf.timeUs <= clamped),
        }
      : c
  );
  return { state: { ...state, clips: nextClips }, changed: true };
}

/**
 * Pastes copied clips from TimelineClipboard at `targetTimeUs`, preserving relative offsets
 * and matching compatible unlocked tracks. Never overwrites existing clips unless `mode === 'overwrite'`.
 */
export function pasteClipsAtTime(
  state: TimelineState,
  entries: readonly ClipboardClipEntry[],
  targetTimeUs: Microseconds,
  preferredTrackId: string | null,
  mode: EditInsertMode = 'insert'
): OperationResult {
  if (entries.length === 0) {
    return { state, changed: false, error: 'Clipboard is empty.' };
  }

  let nextState = state;
  const createdClipIds: string[] = [];
  const preferredTrack = preferredTrackId
    ? state.tracks.find((t) => t.id === preferredTrackId && !t.locked) ?? null
    : null;

  for (const entry of entries) {
    const src = entry.clip;
    let destTrack: Track | null = null;

    // 1. Prefer user's target track if compatible & unlocked
    if (preferredTrack && isTrackCompatibleWithClip(preferredTrack.type, src.kind)) {
      destTrack = preferredTrack;
    }
    // 2. Otherwise prefer original track if still exists & unlocked
    if (!destTrack) {
      const orig = nextState.tracks.find(
        (t) => t.id === src.trackId && !t.locked && isTrackCompatibleWithClip(t.type, src.kind)
      );
      if (orig) destTrack = orig;
    }
    // 3. Otherwise any compatible unlocked track
    if (!destTrack) {
      destTrack =
        nextState.tracks.find(
          (t) => !t.locked && isTrackCompatibleWithClip(t.type, src.kind)
        ) ?? null;
    }

    if (!destTrack) {
      return {
        state,
        changed: false,
        error: `No unlocked compatible track available to paste "${src.name}" (${src.kind}).`,
      };
    }

    const desiredStart = Math.max(0, Math.round(targetTimeUs + entry.relativeStartUs));
    let finalStart = desiredStart;

    // Avoid overwriting existing clips unless explicitly requested
    if (mode !== 'overwrite') {
      const collides = (start: number, dur: number) =>
        nextState.clips.some(
          (c) =>
            c.trackId === destTrack!.id &&
            start < c.timelineStartUs + c.durationUs &&
            start + dur > c.timelineStartUs
        );
      if (collides(finalStart, src.durationUs)) {
        // Place cleanly after colliding clip on same track
        const blocking = nextState.clips
          .filter((c) => c.trackId === destTrack!.id && c.timelineStartUs + c.durationUs > finalStart)
          .sort((a, b) => a.timelineStartUs - b.timelineStartUs);
        for (const b of blocking) {
          if (finalStart < b.timelineStartUs + b.durationUs && finalStart + src.durationUs > b.timelineStartUs) {
            finalStart = b.timelineStartUs + b.durationUs;
          }
        }
      }
    }

    const pasted = cloneClipWithFreshIds(src, {
      trackId: destTrack.id,
      timelineStartUs: finalStart,
    });
    createdClipIds.push(pasted.id);
    nextState = addClipToTimeline(nextState, pasted, mode === 'overwrite' ? 'overwrite' : 'overwrite');
  }

  return { state: nextState, changed: true, createdClipIds };
}

/**
 * Pastes selected attributes from clipboard onto target unlocked clips without altering
 * source media references or timeline position.
 */
export function pasteAttributesToClips(
  state: TimelineState,
  clipIds: readonly string[],
  payload: ClipAttributesPayload,
  mask: PasteAttributesMask
): OperationResult {
  const lockedTracks = new Set(state.tracks.filter((t) => t.locked).map((t) => t.id));
  const set = new Set(clipIds);
  let changed = false;

  const nextClips = state.clips.map((clip) => {
    if (!set.has(clip.id) || clip.locked || lockedTracks.has(clip.trackId)) return clip;
    changed = true;

    let nextTransform = clip.transform;
    if (clip.kind !== 'audio') {
      if (mask.transform && mask.opacity) {
        nextTransform = { ...payload.transform };
      } else if (mask.transform) {
        nextTransform = { ...payload.transform, opacity: clip.transform.opacity };
      } else if (mask.opacity) {
        nextTransform = { ...clip.transform, opacity: payload.transform.opacity };
      }
    }

    const nextEffects =
      mask.effects && clip.kind !== 'audio'
        ? payload.effects.map((e) => ({ ...e, id: createId('fx'), params: { ...e.params } }))
        : clip.effects;

    const nextAudio = mask.audio ? { ...DEFAULT_CLIP_AUDIO, ...payload.audio } : clip.audio;

    let nextRate = clip.playbackRate;
    let nextDur = clip.durationUs;
    if (mask.speed && payload.playbackRate > 0) {
      nextRate = payload.playbackRate;
      const sourceSpan = Math.max(MIN_CLIP_DURATION_US, clip.sourceOutUs - clip.sourceInUs);
      nextDur = Math.max(MIN_CLIP_DURATION_US, Math.round(sourceSpan / nextRate));
    }

    const nextKeyframes = mask.keyframes
      ? payload.keyframes
          .filter((kf) => kf.timeUs <= nextDur)
          .map((kf) => ({
            ...kf,
            id: createId('kf'),
            clipId: clip.id,
            bezier: kf.bezier ? { ...kf.bezier } : undefined,
          }))
      : clip.keyframes;

    return {
      ...clip,
      transform: nextTransform,
      effects: nextEffects,
      audio: nextAudio,
      playbackRate: nextRate,
      durationUs: nextDur,
      keyframes: nextKeyframes,
    };
  });

  if (!changed) return { state, changed: false, error: 'No unlocked clips selected.' };
  return { state: { ...state, clips: nextClips }, changed: true };
}

export function pasteKeyframesToClip(
  state: TimelineState,
  clipId: string,
  copiedKeyframes: readonly Keyframe[]
): OperationResult {
  if (copiedKeyframes.length === 0) return { state, changed: false, error: 'No keyframes on clipboard.' };
  const clip = state.clips.find((c) => c.id === clipId);
  if (!clip || clip.locked) return { state, changed: false, error: 'Clip is locked or missing.' };
  const track = state.tracks.find((t) => t.id === clip.trackId);
  if (!track || track.locked) return { state, changed: false, error: 'Track is locked.' };

  const pasted = copiedKeyframes
    .filter((kf) => kf.timeUs >= 0 && kf.timeUs <= clip.durationUs)
    .map((kf) => ({
      ...kf,
      id: createId('kf'),
      clipId: clip.id,
      bezier: kf.bezier ? { ...kf.bezier } : undefined,
    }));

  const merged = [...clip.keyframes];
  for (const kf of pasted) {
    const idx = merged.findIndex(
      (existing) => existing.property === kf.property && Math.abs(existing.timeUs - kf.timeUs) < 1000
    );
    if (idx >= 0) merged[idx] = kf;
    else merged.push(kf);
  }
  merged.sort((a, b) => a.timeUs - b.timeUs);

  const nextClips = state.clips.map((c) => (c.id === clipId ? { ...c, keyframes: merged } : c));
  return { state: { ...state, clips: nextClips }, changed: true };
}

// --- Navigation Helpers (Edit Points, Markers, Keyframes) ---

export function findPreviousEditPoint(clips: readonly Clip[], currentUs: Microseconds): Microseconds | null {
  const points = new Set<Microseconds>([0]);
  for (const c of clips) {
    points.add(c.timelineStartUs);
    points.add(c.timelineStartUs + c.durationUs);
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  let best: Microseconds | null = null;
  for (const p of sorted) {
    if (p < currentUs - 1000) best = p;
    else break;
  }
  return best;
}

export function findNextEditPoint(clips: readonly Clip[], currentUs: Microseconds): Microseconds | null {
  const points = new Set<Microseconds>();
  for (const c of clips) {
    points.add(c.timelineStartUs);
    points.add(c.timelineStartUs + c.durationUs);
  }
  const sorted = Array.from(points).sort((a, b) => a - b);
  for (const p of sorted) {
    if (p > currentUs + 1000) return p;
  }
  return null;
}

export function findPreviousMarker(markers: readonly TimelineMarker[], currentUs: Microseconds): TimelineMarker | null {
  const sorted = [...markers].sort((a, b) => a.timeUs - b.timeUs);
  let best: TimelineMarker | null = null;
  for (const m of sorted) {
    if (m.timeUs < currentUs - 1000) best = m;
    else break;
  }
  return best;
}

export function findNextMarker(markers: readonly TimelineMarker[], currentUs: Microseconds): TimelineMarker | null {
  const sorted = [...markers].sort((a, b) => a.timeUs - b.timeUs);
  for (const m of sorted) {
    if (m.timeUs > currentUs + 1000) return m;
  }
  return null;
}

export function findPreviousKeyframe(clip: Clip, currentTimelineUs: Microseconds): Microseconds | null {
  const localUs = currentTimelineUs - clip.timelineStartUs;
  const sorted = [...clip.keyframes].sort((a, b) => a.timeUs - b.timeUs);
  let best: Microseconds | null = null;
  for (const kf of sorted) {
    if (kf.timeUs < localUs - 1000) best = clip.timelineStartUs + kf.timeUs;
    else break;
  }
  return best;
}

export function findNextKeyframe(clip: Clip, currentTimelineUs: Microseconds): Microseconds | null {
  const localUs = currentTimelineUs - clip.timelineStartUs;
  const sorted = [...clip.keyframes].sort((a, b) => a.timeUs - b.timeUs);
  for (const kf of sorted) {
    if (kf.timeUs > localUs + 1000) return clip.timelineStartUs + kf.timeUs;
  }
  return null;
}

// --- Marker Operations ---

export function updateMarker(
  state: TimelineState,
  markerId: string,
  patch: Partial<Pick<TimelineMarker, 'label' | 'color' | 'description' | 'timeUs'>>
): TimelineState {
  return {
    ...state,
    markers: state.markers.map((m) =>
      m.id === markerId
        ? {
            ...m,
            ...patch,
            timeUs: patch.timeUs !== undefined ? Math.max(0, Math.round(patch.timeUs)) : m.timeUs,
          }
        : m
    ),
  };
}

export function duplicateMarker(
  state: TimelineState,
  markerId: string,
  offsetUs: Microseconds = 500_000
): TimelineState {
  const src = state.markers.find((m) => m.id === markerId);
  if (!src) return state;
  const copy: TimelineMarker = {
    ...src,
    id: createId('mrk'),
    label: `${src.label} (Copy)`,
    timeUs: src.timeUs + offsetUs,
  };
  return { ...state, markers: [...state.markers, copy] };
}

/**
 * Computes linear normalization multiplier to bring peak amplitude to -1 dBFS (~0.891).
 */
export function computeNormalizedAudioGain(maxPeakAmplitude: number): number | null {
  if (!Number.isFinite(maxPeakAmplitude) || maxPeakAmplitude <= 0.001) return null;
  const targetPeak = 0.89125; // -1.0 dBFS
  return clamp(targetPeak / maxPeakAmplitude, 0.05, 2.0);
}
