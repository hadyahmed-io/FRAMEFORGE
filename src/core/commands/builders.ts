import {
  DEFAULT_TEXT_CONFIG,
  DEFAULT_TRANSFORM,
  FALLBACK_FONT_FAMILIES,
  MIN_CLIP_DURATION_US,
} from '@shared/constants';
import type { Clip, EffectType, Microseconds, Track, TransitionType } from '@shared/types';
import { EFFECT_DEFINITIONS } from '@core/effects';
import { computeProjectDurationUs } from '@core/project';
import {
  findAdjacentClipForTransition,
  findNextEditPoint,
  findNextKeyframe,
  findNextMarker,
  findPreviousEditPoint,
  findPreviousKeyframe,
  findPreviousMarker,
  isTrackCompatibleWithClip,
  type TimelineHitResult,
} from '@core/timeline';
import { TRANSITION_DEFINITIONS } from '@core/transitions';
import {
  LABEL_COLOR_SWATCHES,
  MARKER_COLOR_SWATCHES,
  type ContextMenuNode,
  type TimelineCommandContext,
  type TimelineContextTarget,
} from './types';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

/**
 * Pure context resolver converting a Canvas 2D timeline hit-test result + current selection
 * into the exact contextual menu target and updated selection (preserving multi-selection).
 */
export function resolveTimelineContextTarget(params: {
  hit: TimelineHitResult;
  selectedClipIds: readonly string[];
  pointerTimeUs?: Microseconds;
}): {
  target: TimelineContextTarget;
  nextSelectedClipIds: string[] | null;
} {
  const { hit, selectedClipIds } = params;
  const fallbackPtrUs = params.pointerTimeUs ?? 0;

  switch (hit.kind) {
    case 'marker':
      return {
        target: { kind: 'marker', marker: hit.marker, pointerTimeUs: hit.timeUs },
        nextSelectedClipIds: null,
      };
    case 'playhead':
      return {
        target: { kind: 'playhead', pointerTimeUs: hit.timeUs },
        nextSelectedClipIds: null,
      };
    case 'ruler':
      return {
        target: { kind: 'ruler', pointerTimeUs: hit.timeUs },
        nextSelectedClipIds: null,
      };
    case 'transition':
      return {
        target: { kind: 'transition', transition: hit.transition, pointerTimeUs: fallbackPtrUs },
        nextSelectedClipIds: null,
      };
    case 'clip-body':
    case 'clip-trim-left':
    case 'clip-trim-right': {
      const clicked = hit.clip;
      const alreadySelected = selectedClipIds.includes(clicked.id);
      if (alreadySelected && selectedClipIds.length > 1) {
        // Preserve multi-clip selection!
        return {
          target: {
            kind: 'multi-clip',
            clip: clicked,
            track: hit.track,
            pointerTimeUs: fallbackPtrUs,
          },
          nextSelectedClipIds: null,
        };
      }
      const nextSel = alreadySelected ? null : [clicked.id];
      const kind: TimelineContextTarget['kind'] =
        clicked.kind === 'video'
          ? 'video-clip'
          : clicked.kind === 'audio'
            ? 'audio-clip'
            : clicked.kind === 'image'
              ? 'image-clip'
              : clicked.kind === 'text'
                ? 'text-clip'
                : 'graphic-clip';
      return {
        target: { kind, clip: clicked, track: hit.track, pointerTimeUs: fallbackPtrUs },
        nextSelectedClipIds: nextSel,
      };
    }
    case 'track-empty':
      return {
        target: { kind: 'empty-timeline', track: hit.track, pointerTimeUs: hit.timeUs },
        nextSelectedClipIds: null,
      };
    case 'empty':
      return {
        target: { kind: 'empty-timeline', pointerTimeUs: hit.timeUs },
        nextSelectedClipIds: null,
      };
  }
}

/**
 * Top-level dispatcher building the exact menu tree for any right-clicked timeline context.
 */
export function buildTimelineContextMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  switch (ctx.target.kind) {
    case 'video-clip':
      return buildVideoClipMenu(ctx);
    case 'audio-clip':
      return buildAudioClipMenu(ctx);
    case 'image-clip':
      return buildImageClipMenu(ctx);
    case 'text-clip':
    case 'graphic-clip':
      return buildTextOrGraphicClipMenu(ctx);
    case 'multi-clip':
      return buildMultiClipMenu(ctx);
    case 'track-header':
      return buildTrackHeaderMenu(ctx);
    case 'empty-timeline':
      return buildEmptyTimelineMenu(ctx);
    case 'ruler':
    case 'playhead':
      return buildRulerOrPlayheadMenu(ctx);
    case 'marker':
      return buildMarkerMenu(ctx);
    case 'transition':
      return buildTransitionMenu(ctx);
  }
}

// ---------------------------------------------------------------------------
// SHARED SUBMENU BUILDERS (DRY across Video / Audio / Image / Text / Multi)
// ---------------------------------------------------------------------------

function isClipLocked(clip: Clip, track?: Track): boolean {
  return clip.locked || Boolean(track?.locked);
}

function canSplitAt(clip: Clip, timeUs: number): boolean {
  return (
    timeUs > clip.timelineStartUs + MIN_CLIP_DURATION_US &&
    timeUs < clip.timelineStartUs + clip.durationUs - MIN_CLIP_DURATION_US
  );
}

function buildMoveToTrackSubmenu(ctx: TimelineCommandContext, clips: readonly Clip[]): ContextMenuNode {
  const locked = clips.every((c) => isClipLocked(c, ctx.tracksById.get(c.trackId)));
  const currentTrackId = clips.length === 1 ? clips[0]!.trackId : null;
  const eligibleTracks = ctx.project.tracks.filter(
    (t) => !t.locked && clips.every((c) => isTrackCompatibleWithClip(t.type, c.kind))
  );

  return {
    kind: 'submenu',
    id: 'clip.moveToTrack',
    label: 'Move to Track',
    icon: 'track',
    disabled: locked || eligibleTracks.length === 0,
    disabledReason: locked ? 'Clip or track is locked' : 'No compatible unlocked destination tracks',
    items: eligibleTracks.map((t) => ({
      kind: 'item',
      id: `clip.moveToTrack.${t.id}`,
      label: t.name,
      icon: currentTrackId === t.id ? 'check' : 'track',
      disabled: currentTrackId === t.id,
      execute: () => ctx.actions.moveClipsToTrack(clips.map((c) => c.id), t.id),
    })),
  };
}

function buildColorLabelSubmenu(ctx: TimelineCommandContext, clips: readonly Clip[]): ContextMenuNode {
  const locked = clips.every((c) => isClipLocked(c, ctx.tracksById.get(c.trackId)));
  return {
    kind: 'submenu',
    id: 'clip.labelColor',
    label: 'Change Label Color',
    icon: 'palette',
    disabled: locked,
    disabledReason: locked ? 'Clip or track is locked' : undefined,
    items: LABEL_COLOR_SWATCHES.map((swatch) => ({
      kind: 'item',
      id: `clip.color.${swatch.name.toLowerCase().replace(/\s+/g, '_')}`,
      label: swatch.name,
      colorDot: swatch.hex ?? '#3b82f6',
      execute: () => ctx.actions.batchUpdateClipFields(clips.map((c) => c.id), { colorTag: swatch.hex }),
    })),
  };
}

function buildTransformSubmenu(ctx: TimelineCommandContext, clip: Clip, locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  const t = clip.transform;
  return {
    kind: 'submenu',
    id: 'clip.transform',
    label: 'Transform',
    icon: 'transform',
    disabled: locked,
    disabledReason: locked ? 'Unlock clip/track to edit Transform' : undefined,
    items: [
      { kind: 'item', id: 'transform.reset', label: 'Reset Transform', icon: 'reset', execute: () => a.updateClipTransform(clip.id, { ...DEFAULT_TRANSFORM }) },
      { kind: 'separator', id: 'sep.tr1' },
      { kind: 'item', id: 'transform.fit', label: 'Fit to Frame', icon: 'fit', execute: () => a.updateClipTransform(clip.id, { aspectMode: 'contain', scaleX: 1, scaleY: 1, positionX: 0, positionY: 0 }) },
      { kind: 'item', id: 'transform.fill', label: 'Fill Frame', icon: 'fit', execute: () => a.updateClipTransform(clip.id, { aspectMode: 'cover', scaleX: 1, scaleY: 1, positionX: 0, positionY: 0 }) },
      { kind: 'item', id: 'transform.centerH', label: 'Center Horizontally', icon: 'align', execute: () => a.updateClipTransform(clip.id, { positionX: 0 }) },
      { kind: 'item', id: 'transform.centerV', label: 'Center Vertically', icon: 'align', execute: () => a.updateClipTransform(clip.id, { positionY: 0 }) },
      { kind: 'separator', id: 'sep.tr2' },
      { kind: 'item', id: 'transform.rotCw', label: 'Rotate 90° Clockwise', icon: 'rotateCw', execute: () => a.updateClipTransform(clip.id, { rotation: (t.rotation + 90) % 360 }) },
      { kind: 'item', id: 'transform.rotCcw', label: 'Rotate 90° Counterclockwise', icon: 'rotateCcw', execute: () => a.updateClipTransform(clip.id, { rotation: (t.rotation - 90) % 360 }) },
      { kind: 'item', id: 'transform.flipH', label: 'Flip Horizontally', icon: 'flipH', execute: () => a.updateClipTransform(clip.id, { scaleX: -t.scaleX }) },
      { kind: 'item', id: 'transform.flipV', label: 'Flip Vertically', icon: 'flipV', execute: () => a.updateClipTransform(clip.id, { scaleY: -t.scaleY }) },
      { kind: 'separator', id: 'sep.tr3' },
      { kind: 'item', id: 'transform.resetPos', label: 'Reset Position', execute: () => a.updateClipTransform(clip.id, { positionX: 0, positionY: 0 }) },
      { kind: 'item', id: 'transform.resetScale', label: 'Reset Scale', execute: () => a.updateClipTransform(clip.id, { scaleX: 1, scaleY: 1 }) },
      { kind: 'item', id: 'transform.resetRot', label: 'Reset Rotation', execute: () => a.updateClipTransform(clip.id, { rotation: 0 }) },
      { kind: 'item', id: 'transform.resetOpacity', label: 'Reset Opacity', execute: () => a.updateClipTransform(clip.id, { opacity: 1 }) },
    ],
  };
}

function buildSpeedDurationSubmenu(ctx: TimelineCommandContext, clip: Clip, locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  return {
    kind: 'submenu',
    id: 'clip.speedDuration',
    label: 'Speed & Duration',
    icon: 'speed',
    disabled: locked,
    disabledReason: locked ? 'Unlock clip/track to change speed or duration' : undefined,
    items: [
      { kind: 'item', id: 'speed.custom', label: `Change Speed… (${Math.round(clip.playbackRate * 100)}%)`, icon: 'speed', execute: () => a.openDialog({ kind: 'custom-speed', clipId: clip.id }) },
      { kind: 'item', id: 'speed.duration', label: 'Set Custom Duration…', execute: () => a.openDialog({ kind: 'custom-duration', clipId: clip.id }) },
      { kind: 'separator', id: 'sep.sp1' },
      { kind: 'item', id: 'speed.inc', label: 'Increase Speed (+25%)', execute: () => a.changeClipSpeed(clip.id, Math.min(8, Number((clip.playbackRate + 0.25).toFixed(2)))) },
      { kind: 'item', id: 'speed.dec', label: 'Decrease Speed (-25%)', execute: () => a.changeClipSpeed(clip.id, Math.max(0.25, Number((clip.playbackRate - 0.25).toFixed(2)))) },
      { kind: 'item', id: 'speed.reset', label: 'Reset Speed (100%)', icon: 'reset', disabled: Math.abs(clip.playbackRate - 1) < 0.01, execute: () => a.changeClipSpeed(clip.id, 1) },
      { kind: 'separator', id: 'sep.sp2' },
      {
        kind: 'item',
        id: 'speed.reverse',
        label: 'Reverse Playback',
        disabled: true,
        disabledReason: 'Reverse clip frame/audio playback is not yet supported by the browser media pipeline.',
        execute: () => {},
      },
    ],
  };
}

function buildEffectsSubmenu(ctx: TimelineCommandContext, clips: readonly Clip[], locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  const clipIds = clips.map((c) => c.id);
  const firstClip = clips[0]!;
  const hasAnyEffects = clips.some((c) => c.effects.length > 0);
  const allEnabled = clips.some((c) => c.effects.some((e) => e.enabled));

  const byCategory = (cat: 'color' | 'blur' | 'image' | 'geometry') =>
    EFFECT_DEFINITIONS.filter((d) => d.category === cat).map((def) => ({
      kind: 'item' as const,
      id: `fx.add.${def.type}`,
      label: def.name,
      execute: () =>
        clips.length === 1
          ? a.addEffect(firstClip.id, def.type as EffectType)
          : a.batchAddEffect(clipIds, def.type as EffectType),
    }));

  return {
    kind: 'submenu',
    id: 'clip.effects',
    label: 'Effects',
    icon: 'sparkles',
    disabled: locked,
    disabledReason: locked ? 'Unlock clip/track to manage effects' : undefined,
    items: [
      {
        kind: 'submenu',
        id: 'fx.add',
        label: 'Add Effect',
        icon: 'sparkles',
        items: [
          { kind: 'submenu', id: 'fx.cat.color', label: 'Color Adjustments', items: byCategory('color') },
          { kind: 'submenu', id: 'fx.cat.blur', label: 'Blur & Focus', items: byCategory('blur') },
          { kind: 'submenu', id: 'fx.cat.image', label: 'Visual & Image', items: byCategory('image') },
          { kind: 'submenu', id: 'fx.cat.geometry', label: 'Geometry & Crop', items: byCategory('geometry') },
        ],
      },
      { kind: 'separator', id: 'sep.fx1' },
      ...(clips.length === 1
        ? [{ kind: 'item' as const, id: 'fx.openInspector', label: 'Open Effects Inspector', icon: 'settings' as const, execute: () => a.openInspectorForClip(firstClip.id, 'effects') }]
        : []),
      {
        kind: 'item',
        id: 'fx.toggleAll',
        label: allEnabled ? 'Disable All Effects' : 'Enable All Effects',
        disabled: !hasAnyEffects,
        disabledReason: !hasAnyEffects ? 'No effects on clip' : undefined,
        execute: () => a.batchSetEffectsEnabled(clipIds, !allEnabled),
      },
      {
        kind: 'item',
        id: 'fx.resetAll',
        label: 'Reset Effect Parameters',
        icon: 'reset',
        disabled: !hasAnyEffects,
        execute: () => a.batchResetEffects(clipIds),
      },
      {
        kind: 'item',
        id: 'fx.clearAll',
        label: 'Remove All Effects',
        icon: 'trash',
        destructive: true,
        disabled: !hasAnyEffects,
        execute: () => a.batchClearEffects(clipIds),
      },
    ],
  };
}

function buildTransitionsSubmenu(ctx: TimelineCommandContext, clip: Clip, locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  const adjacent = findAdjacentClipForTransition(ctx.project.clips, clip.id);
  const attachedTransitions = ctx.project.transitions.filter(
    (tr) => tr.fromClipId === clip.id || tr.toClipId === clip.id
  );
  const firstTr = attachedTransitions[0] ?? null;

  return {
    kind: 'submenu',
    id: 'clip.transitions',
    label: 'Transitions',
    icon: 'wand',
    disabled: locked,
    disabledReason: locked ? 'Unlock clip/track to manage transitions' : undefined,
    items: [
      {
        kind: 'item',
        id: 'tr.crossfade',
        label: 'Add Crossfade',
        icon: 'wand',
        disabled: !adjacent,
        disabledReason: !adjacent ? 'Requires an adjacent neighboring clip on the same track' : undefined,
        execute: () => a.addTransitionForClip(clip.id, 'crossfade', 'between'),
      },
      {
        kind: 'item',
        id: 'tr.dissolve',
        label: 'Add Film Dissolve',
        disabled: !adjacent,
        disabledReason: !adjacent ? 'Requires an adjacent neighboring clip on the same track' : undefined,
        execute: () => a.addTransitionForClip(clip.id, 'dissolve', 'between'),
      },
      { kind: 'separator', id: 'sep.trn1' },
      { kind: 'item', id: 'tr.fadeIn', label: 'Add Fade In (Crossfade)', execute: () => a.addTransitionForClip(clip.id, 'crossfade', 'in') },
      { kind: 'item', id: 'tr.fadeOut', label: 'Add Fade Out (Crossfade)', execute: () => a.addTransitionForClip(clip.id, 'crossfade', 'out') },
      { kind: 'item', id: 'tr.fadeToBlack', label: 'Add Fade to Black', execute: () => a.addTransitionForClip(clip.id, 'fadeToBlack', 'out') },
      { kind: 'item', id: 'tr.fadeFromBlack', label: 'Add Fade from Black', execute: () => a.addTransitionForClip(clip.id, 'fadeFromBlack', 'in') },
      { kind: 'separator', id: 'sep.trn2' },
      {
        kind: 'item',
        id: 'tr.editDuration',
        label: 'Edit Transition Duration…',
        disabled: !firstTr,
        disabledReason: !firstTr ? 'No transition attached to this clip' : undefined,
        execute: () => firstTr && a.openDialog({ kind: 'edit-transition-duration', transitionId: firstTr.id }),
      },
      {
        kind: 'item',
        id: 'tr.openInspector',
        label: 'Open Transition Inspector',
        disabled: !firstTr,
        execute: () => firstTr && a.selectTransition(firstTr.id),
      },
      {
        kind: 'item',
        id: 'tr.remove',
        label: 'Remove Attached Transition',
        icon: 'trash',
        destructive: true,
        disabled: !firstTr,
        disabledReason: !firstTr ? 'No transition attached to this clip' : undefined,
        execute: () => {
          for (const tr of attachedTransitions) a.removeTransition(tr.id);
        },
      },
    ],
  };
}

function buildKeyframesSubmenu(ctx: TimelineCommandContext, clip: Clip, locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  const playheadInside =
    ctx.playheadUs >= clip.timelineStartUs && ctx.playheadUs <= clip.timelineStartUs + clip.durationUs;
  const localUs = Math.max(0, Math.min(clip.durationUs, ctx.playheadUs - clip.timelineStartUs));
  const hasKfAtPlayhead = clip.keyframes.some((kf) => Math.abs(kf.timeUs - localUs) < 25_000);
  const prevKf = findPreviousKeyframe(clip, ctx.playheadUs);
  const nextKf = findNextKeyframe(clip, ctx.playheadUs);

  const addPropItems: ContextMenuNode[] =
    clip.kind === 'audio'
      ? [
          { kind: 'item', id: 'kf.add.volume', label: 'Volume', execute: () => a.upsertKeyframe(clip.id, 'volume', localUs, clip.audio.volume) },
          { kind: 'item', id: 'kf.add.pan', label: 'Stereo Pan', execute: () => a.upsertKeyframe(clip.id, 'pan', localUs, clip.audio.pan) },
        ]
      : [
          { kind: 'item', id: 'kf.add.opacity', label: 'Opacity', execute: () => a.upsertKeyframe(clip.id, 'opacity', localUs, clip.transform.opacity) },
          {
            kind: 'item',
            id: 'kf.add.position',
            label: 'Position (X & Y)',
            execute: () => {
              a.upsertKeyframe(clip.id, 'positionX', localUs, clip.transform.positionX);
              a.upsertKeyframe(clip.id, 'positionY', localUs, clip.transform.positionY);
            },
          },
          {
            kind: 'item',
            id: 'kf.add.scale',
            label: 'Scale (X & Y)',
            execute: () => {
              a.upsertKeyframe(clip.id, 'scaleX', localUs, clip.transform.scaleX);
              a.upsertKeyframe(clip.id, 'scaleY', localUs, clip.transform.scaleY);
            },
          },
          { kind: 'item', id: 'kf.add.rotation', label: 'Rotation', execute: () => a.upsertKeyframe(clip.id, 'rotation', localUs, clip.transform.rotation) },
          ...(clip.kind === 'video'
            ? [{ kind: 'item' as const, id: 'kf.add.volume', label: 'Audio Volume', execute: () => a.upsertKeyframe(clip.id, 'volume', localUs, clip.audio.volume) }]
            : []),
        ];

  return {
    kind: 'submenu',
    id: 'clip.keyframes',
    label: 'Keyframes',
    icon: 'keyframe',
    items: [
      {
        kind: 'submenu',
        id: 'kf.add',
        label: 'Add Keyframe at Playhead',
        icon: 'keyframe',
        disabled: locked || !playheadInside,
        disabledReason: locked ? 'Clip is locked' : !playheadInside ? 'Move playhead inside clip to add a keyframe' : undefined,
        items: addPropItems,
      },
      {
        kind: 'item',
        id: 'kf.removeAtPlayhead',
        label: 'Remove Keyframe at Playhead',
        disabled: locked || !hasKfAtPlayhead,
        disabledReason: !hasKfAtPlayhead ? 'No keyframe at current playhead' : undefined,
        execute: () => a.removeKeyframeAtTime(clip.id, localUs),
      },
      { kind: 'separator', id: 'sep.kf1' },
      { kind: 'item', id: 'kf.prev', label: 'Previous Keyframe', icon: 'arrowLeft', disabled: prevKf === null, execute: () => prevKf !== null && a.seek(prevKf) },
      { kind: 'item', id: 'kf.next', label: 'Next Keyframe', icon: 'arrowRight', disabled: nextKf === null, execute: () => nextKf !== null && a.seek(nextKf) },
      { kind: 'separator', id: 'sep.kf2' },
      { kind: 'item', id: 'kf.copy', label: 'Copy Keyframes', icon: 'copy', disabled: clip.keyframes.length === 0, execute: () => a.copyClipKeyframes(clip.id) },
      {
        kind: 'item',
        id: 'kf.paste',
        label: 'Paste Keyframes',
        icon: 'clipboard',
        disabled: locked || !ctx.clipboard.hasKeyframes,
        disabledReason: !ctx.clipboard.hasKeyframes ? 'No keyframes copied' : undefined,
        execute: () => a.pasteClipKeyframes(clip.id),
      },
      {
        kind: 'item',
        id: 'kf.clearAll',
        label: 'Clear All Clip Keyframes',
        icon: 'trash',
        destructive: true,
        disabled: locked || clip.keyframes.length === 0,
        execute: () => a.clearClipKeyframes(clip.id),
      },
      { kind: 'separator', id: 'sep.kf3' },
      { kind: 'item', id: 'kf.openGraph', label: 'Open Graph Editor', icon: 'keyframe', execute: () => a.openGraphEditor() },
    ],
  };
}

function buildAudioSubmenu(ctx: TimelineCommandContext, clip: Clip, locked: boolean): ContextMenuNode {
  const a = ctx.actions;
  const asset = clip.assetId ? ctx.assetsById.get(clip.assetId) : null;
  const hasAudioStream = clip.kind === 'audio' || Boolean(asset?.metadata.hasAudio);
  const canDetach = clip.kind === 'video' && hasAudioStream && !locked;

  return {
    kind: 'submenu',
    id: 'clip.audio',
    label: 'Audio',
    icon: 'volume',
    items: [
      { kind: 'item', id: 'aud.volume', label: `Adjust Volume… (${Math.round(clip.audio.volume * 100)}%)`, icon: 'volume', disabled: locked, execute: () => a.openDialog({ kind: 'adjust-volume', clipIds: [clip.id] }) },
      {
        kind: 'item',
        id: 'aud.muteToggle',
        label: clip.audio.muted ? 'Unmute Clip' : 'Mute Clip',
        icon: clip.audio.muted ? 'volume' : 'volumeMute',
        disabled: locked,
        execute: () => a.updateClipAudio(clip.id, { muted: !clip.audio.muted }),
      },
      { kind: 'separator', id: 'sep.aud1' },
      { kind: 'item', id: 'aud.fadeIn', label: 'Apply Fade In (0.5s)', disabled: locked, execute: () => a.updateClipAudio(clip.id, { fadeInUs: Math.min(500_000, Math.floor(clip.durationUs / 2)) }) },
      { kind: 'item', id: 'aud.fadeOut', label: 'Apply Fade Out (0.5s)', disabled: locked, execute: () => a.updateClipAudio(clip.id, { fadeOutUs: Math.min(500_000, Math.floor(clip.durationUs / 2)) }) },
      { kind: 'item', id: 'aud.resetVol', label: 'Reset Volume & Fades', icon: 'reset', disabled: locked, execute: () => a.updateClipAudio(clip.id, { volume: 1, pan: 0, fadeInUs: 0, fadeOutUs: 0, muted: false }) },
      { kind: 'item', id: 'aud.normalize', label: 'Normalize Audio (-1 dBFS)', disabled: locked || !hasAudioStream, execute: () => a.normalizeClipAudio(clip.id) },
      ...(clip.kind === 'video'
        ? [
            { kind: 'separator' as const, id: 'sep.aud2' },
            {
              kind: 'item' as const,
              id: 'aud.detach',
              label: 'Detach Audio to Audio Track',
              icon: 'unlink' as const,
              disabled: !canDetach,
              disabledReason: !hasAudioStream ? 'Video file contains no audio track' : locked ? 'Clip is locked' : undefined,
              execute: () => a.detachAudio(clip.id),
            },
          ]
        : []),
      { kind: 'separator', id: 'sep.aud3' },
      {
        kind: 'item',
        id: 'aud.unlink',
        label: 'Unlink Audio & Video',
        icon: 'unlink',
        disabled: !clip.linkedGroupId,
        disabledReason: !clip.linkedGroupId ? 'Clip is not linked to another clip' : undefined,
        execute: () => a.unlinkClips([clip.id]),
      },
      { kind: 'item', id: 'aud.openInspector', label: 'Open Audio Inspector', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'audio') },
    ],
  };
}

// ---------------------------------------------------------------------------
// MENU A — VIDEO CLIP CONTEXT MENU
// ---------------------------------------------------------------------------

function buildVideoClipMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const clip = ctx.target.clip!;
  const track = ctx.target.track;
  const locked = isClipLocked(clip, track);
  const a = ctx.actions;
  const splitAtPlayheadOk = !locked && canSplitAt(clip, ctx.playheadUs);
  const splitAtPointerOk = !locked && canSplitAt(clip, ctx.target.pointerTimeUs);
  const asset = clip.assetId ? ctx.assetsById.get(clip.assetId) : null;
  const hasAudio = Boolean(asset?.metadata.hasAudio);

  return [
    // A. Basic Editing
    { kind: 'item', id: 'vid.cut', label: 'Cut', icon: 'scissors', shortcut: `${MOD}+X`, disabled: locked, disabledReason: locked ? 'Clip or track is locked' : undefined, execute: () => a.cutClips([clip.id]) },
    { kind: 'item', id: 'vid.copy', label: 'Copy', icon: 'copy', shortcut: `${MOD}+C`, execute: () => a.copyClips([clip.id]) },
    { kind: 'item', id: 'vid.paste', label: 'Paste', icon: 'clipboard', shortcut: `${MOD}+V`, disabled: !ctx.clipboard.hasClips, disabledReason: !ctx.clipboard.hasClips ? 'Clipboard is empty' : undefined, execute: () => a.pasteClips(ctx.playheadUs, clip.trackId) },
    { kind: 'item', id: 'vid.duplicate', label: 'Duplicate', icon: 'duplicate', shortcut: `${MOD}+D`, disabled: Boolean(track?.locked), execute: () => a.duplicateClips([clip.id]) },
    { kind: 'item', id: 'vid.selectTrack', label: 'Select All Clips on Track', icon: 'selectAll', execute: () => a.setSelectedClipIds(ctx.project.clips.filter((c) => c.trackId === clip.trackId).map((c) => c.id)) },
    { kind: 'item', id: 'vid.deselect', label: 'Deselect', icon: 'deselect', shortcut: `${MOD}+Shift+A`, execute: () => a.setSelectedClipIds([]) },
    { kind: 'separator', id: 'sep.v1' },

    // B. Timeline Editing
    { kind: 'item', id: 'vid.splitPlayhead', label: 'Split at Playhead', icon: 'split', shortcut: 'S', disabled: !splitAtPlayheadOk, disabledReason: !splitAtPlayheadOk ? 'Playhead must be inside an unlocked clip' : undefined, execute: () => a.splitClipsAtTime(ctx.playheadUs, [clip.id]) },
    { kind: 'item', id: 'vid.splitPointer', label: 'Split at Pointer', icon: 'split', disabled: !splitAtPointerOk, disabledReason: !splitAtPointerOk ? 'Pointer is too close to clip boundary or clip is locked' : undefined, execute: () => a.splitClipsAtTime(ctx.target.pointerTimeUs, [clip.id]) },
    { kind: 'item', id: 'vid.trimStart', label: 'Trim Start to Playhead', icon: 'trimLeft', disabled: !splitAtPlayheadOk, disabledReason: !splitAtPlayheadOk ? 'Position playhead inside clip to trim' : undefined, execute: () => a.trimClipStart(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'vid.trimEnd', label: 'Trim End to Playhead', icon: 'trimRight', disabled: !splitAtPlayheadOk, disabledReason: !splitAtPlayheadOk ? 'Position playhead inside clip to trim' : undefined, execute: () => a.trimClipEnd(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'vid.rippleDelete', label: 'Ripple Delete', icon: 'ripple', shortcut: 'Shift+Del', disabled: locked, execute: () => a.removeClips([clip.id], true) },
    { kind: 'item', id: 'vid.lift', label: 'Lift (Delete Leaving Gap)', icon: 'trash', shortcut: 'Del', disabled: locked, execute: () => a.removeClips([clip.id], false) },
    { kind: 'item', id: 'vid.createGap', label: 'Create Gap Here…', icon: 'gap', disabled: Boolean(track?.locked), execute: () => a.openDialog({ kind: 'create-gap', trackId: clip.trackId, timeUs: clip.timelineStartUs }) },
    { kind: 'separator', id: 'sep.v2' },

    // D / E / F / G / H / I Submenus
    buildTransformSubmenu(ctx, clip, locked),
    buildSpeedDurationSubmenu(ctx, clip, locked),
    ...(hasAudio ? [buildAudioSubmenu(ctx, clip, locked)] : []),
    buildEffectsSubmenu(ctx, [clip], locked),
    buildTransitionsSubmenu(ctx, clip, locked),
    buildKeyframesSubmenu(ctx, clip, locked),
    { kind: 'separator', id: 'sep.v3' },

    // C. Clip Organization
    {
      kind: 'submenu',
      id: 'vid.organize',
      label: 'Clip Organization',
      icon: 'layers',
      items: [
        { kind: 'item', id: 'vid.rename', label: 'Rename Clip…', icon: 'rename', disabled: locked, execute: () => a.openDialog({ kind: 'rename-clip', clipId: clip.id }) },
        buildColorLabelSubmenu(ctx, [clip]),
        buildMoveToTrackSubmenu(ctx, [clip]),
        { kind: 'separator', id: 'sep.vorg1' },
        { kind: 'item', id: 'vid.lockToggle', label: clip.locked ? 'Unlock Clip' : 'Lock Clip', icon: clip.locked ? 'unlock' : 'lock', disabled: Boolean(track?.locked), execute: () => a.updateClipFields(clip.id, { locked: !clip.locked }) },
        { kind: 'item', id: 'vid.enableToggle', label: clip.visible ? 'Disable Clip' : 'Enable Clip', icon: clip.visible ? 'eyeOff' : 'eye', disabled: locked, execute: () => a.updateClipFields(clip.id, { visible: !clip.visible }) },
        { kind: 'item', id: 'vid.selectLinked', label: 'Select Linked Clips', icon: 'link', disabled: !clip.linkedGroupId, disabledReason: !clip.linkedGroupId ? 'Clip has no linked clips' : undefined, execute: () => a.selectLinkedClips(clip.id) },
        { kind: 'item', id: 'vid.compound', label: 'Create Compound Clip', disabled: true, disabledReason: 'Nested compound clips are scheduled for a post-v1 release.' , execute: () => {} },
      ],
    },

    // J. Advanced
    { kind: 'item', id: 'vid.copyAttrs', label: 'Copy Attributes', icon: 'copy', execute: () => a.copyClipAttributes(clip.id) },
    { kind: 'item', id: 'vid.pasteAttrs', label: 'Paste Attributes…', icon: 'clipboard', disabled: locked || !ctx.clipboard.hasAttributes, disabledReason: !ctx.clipboard.hasAttributes ? 'Copy attributes from a clip first' : undefined, execute: () => a.openDialog({ kind: 'paste-attributes', clipIds: [clip.id] }) },
    { kind: 'item', id: 'vid.replaceMedia', label: 'Replace Media…', icon: 'replace', disabled: locked, execute: () => a.openDialog({ kind: 'replace-media', clipId: clip.id }) },
    { kind: 'item', id: 'vid.revealMedia', label: 'Reveal Media in Project Library', icon: 'folder', disabled: !clip.assetId, execute: () => clip.assetId && a.revealAssetInLibrary(clip.assetId) },
    { kind: 'item', id: 'vid.showInTimeline', label: 'Center Clip in Timeline', icon: 'fit', execute: () => a.scrollToTimeUs(clip.timelineStartUs) },
    { kind: 'item', id: 'vid.properties', label: 'Open Clip Properties', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'properties') },
    { kind: 'item', id: 'vid.metadata', label: 'Clip Metadata…', icon: 'info', execute: () => a.openDialog({ kind: 'clip-metadata', clipId: clip.id }) },
    { kind: 'separator', id: 'sep.v4' },
    { kind: 'item', id: 'vid.delete', label: 'Delete', icon: 'trash', shortcut: 'Del', destructive: true, disabled: locked, execute: () => a.removeClips([clip.id], false) },
  ];
}

// ---------------------------------------------------------------------------
// MENU B — AUDIO CLIP CONTEXT MENU
// ---------------------------------------------------------------------------

function buildAudioClipMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const clip = ctx.target.clip!;
  const track = ctx.target.track;
  const locked = isClipLocked(clip, track);
  const a = ctx.actions;
  const splitAtPlayheadOk = !locked && canSplitAt(clip, ctx.playheadUs);
  const splitAtPointerOk = !locked && canSplitAt(clip, ctx.target.pointerTimeUs);
  const wfVisible = clip.showWaveform !== false;
  const wfScale = clip.waveformScale ?? 1;

  return [
    { kind: 'item', id: 'audm.cut', label: 'Cut', icon: 'scissors', shortcut: `${MOD}+X`, disabled: locked, execute: () => a.cutClips([clip.id]) },
    { kind: 'item', id: 'audm.copy', label: 'Copy', icon: 'copy', shortcut: `${MOD}+C`, execute: () => a.copyClips([clip.id]) },
    { kind: 'item', id: 'audm.paste', label: 'Paste', icon: 'clipboard', shortcut: `${MOD}+V`, disabled: !ctx.clipboard.hasClips, execute: () => a.pasteClips(ctx.playheadUs, clip.trackId) },
    { kind: 'item', id: 'audm.duplicate', label: 'Duplicate', icon: 'duplicate', shortcut: `${MOD}+D`, disabled: Boolean(track?.locked), execute: () => a.duplicateClips([clip.id]) },
    { kind: 'separator', id: 'sep.a1' },

    { kind: 'item', id: 'audm.splitPlayhead', label: 'Split at Playhead', icon: 'split', shortcut: 'S', disabled: !splitAtPlayheadOk, disabledReason: !splitAtPlayheadOk ? 'Playhead must be inside clip' : undefined, execute: () => a.splitClipsAtTime(ctx.playheadUs, [clip.id]) },
    { kind: 'item', id: 'audm.splitPointer', label: 'Split at Pointer', icon: 'split', disabled: !splitAtPointerOk, execute: () => a.splitClipsAtTime(ctx.target.pointerTimeUs, [clip.id]) },
    { kind: 'item', id: 'audm.trimStart', label: 'Trim Start to Playhead', icon: 'trimLeft', disabled: !splitAtPlayheadOk, execute: () => a.trimClipStart(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'audm.trimEnd', label: 'Trim End to Playhead', icon: 'trimRight', disabled: !splitAtPlayheadOk, execute: () => a.trimClipEnd(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'audm.rippleDelete', label: 'Ripple Delete', icon: 'ripple', shortcut: 'Shift+Del', disabled: locked, execute: () => a.removeClips([clip.id], true) },
    { kind: 'item', id: 'audm.lift', label: 'Lift (Leave Gap)', icon: 'trash', shortcut: 'Del', disabled: locked, execute: () => a.removeClips([clip.id], false) },
    { kind: 'separator', id: 'sep.a2' },

    // Audio Controls
    {
      kind: 'submenu',
      id: 'audm.controls',
      label: 'Audio Controls',
      icon: 'volume',
      items: [
        { kind: 'item', id: 'audm.vol', label: `Adjust Volume… (${Math.round(clip.audio.volume * 100)}%)`, icon: 'volume', disabled: locked, execute: () => a.openDialog({ kind: 'adjust-volume', clipIds: [clip.id] }) },
        { kind: 'item', id: 'audm.mute', label: clip.audio.muted ? 'Unmute Clip' : 'Mute Clip', icon: clip.audio.muted ? 'volume' : 'volumeMute', disabled: locked, execute: () => a.updateClipAudio(clip.id, { muted: !clip.audio.muted }) },
        { kind: 'item', id: 'audm.fadeIn', label: 'Fade In (0.5s)', disabled: locked, execute: () => a.updateClipAudio(clip.id, { fadeInUs: Math.min(500_000, Math.floor(clip.durationUs / 2)) }) },
        { kind: 'item', id: 'audm.fadeOut', label: 'Fade Out (0.5s)', disabled: locked, execute: () => a.updateClipAudio(clip.id, { fadeOutUs: Math.min(500_000, Math.floor(clip.durationUs / 2)) }) },
        {
          kind: 'item',
          id: 'audm.volKf',
          label: 'Add Volume Keyframe at Playhead',
          icon: 'keyframe',
          disabled: locked || ctx.playheadUs < clip.timelineStartUs || ctx.playheadUs > clip.timelineStartUs + clip.durationUs,
          execute: () => a.upsertKeyframe(clip.id, 'volume', ctx.playheadUs - clip.timelineStartUs, clip.audio.volume),
        },
        { kind: 'item', id: 'audm.resetVol', label: 'Reset Volume & Fades', icon: 'reset', disabled: locked, execute: () => a.updateClipAudio(clip.id, { volume: 1, pan: 0, fadeInUs: 0, fadeOutUs: 0, muted: false }) },
        { kind: 'item', id: 'audm.normalize', label: 'Normalize Audio (-1 dBFS)', disabled: locked, execute: () => a.normalizeClipAudio(clip.id) },
        { kind: 'separator', id: 'sep.ac1' },
        { kind: 'item', id: 'audm.speed', label: `Change Playback Speed… (${Math.round(clip.playbackRate * 100)}%)`, icon: 'speed', disabled: locked, execute: () => a.openDialog({ kind: 'custom-speed', clipId: clip.id }) },
        { kind: 'item', id: 'audm.reverse', label: 'Reverse Audio', disabled: true, disabledReason: 'Offline reversed audio rendering is not yet supported.', execute: () => {} },
        { kind: 'item', id: 'audm.openInspector', label: 'Open Audio Inspector', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'audio') },
      ],
    },

    // Waveform Controls
    {
      kind: 'submenu',
      id: 'audm.waveform',
      label: 'Waveform',
      icon: 'waveform',
      items: [
        { kind: 'checkbox', id: 'wf.show', label: 'Show Waveform', checked: wfVisible, execute: () => a.updateClipFields(clip.id, { showWaveform: !wfVisible }) },
        { kind: 'item', id: 'wf.regen', label: 'Regenerate Waveform', icon: 'reset', disabled: !clip.assetId, execute: () => clip.assetId && a.regenerateAssetWaveform(clip.assetId) },
        { kind: 'separator', id: 'sep.wf1' },
        {
          kind: 'radio-group',
          id: 'wf.scale',
          label: 'Display Scale',
          options: [0.5, 1, 1.5, 2].map((s) => ({
            value: String(s),
            label: `${Math.round(s * 100)}% Height`,
            checked: Math.abs(wfScale - s) < 0.05,
            execute: () => a.updateClipFields(clip.id, { waveformScale: s }),
          })),
        },
      ],
    },
    buildKeyframesSubmenu(ctx, clip, locked),
    { kind: 'separator', id: 'sep.a3' },

    // Organization & Advanced
    { kind: 'item', id: 'audm.rename', label: 'Rename Clip…', icon: 'rename', disabled: locked, execute: () => a.openDialog({ kind: 'rename-clip', clipId: clip.id }) },
    buildColorLabelSubmenu(ctx, [clip]),
    buildMoveToTrackSubmenu(ctx, [clip]),
    { kind: 'item', id: 'audm.lockToggle', label: clip.locked ? 'Unlock Clip' : 'Lock Clip', icon: clip.locked ? 'unlock' : 'lock', disabled: Boolean(track?.locked), execute: () => a.updateClipFields(clip.id, { locked: !clip.locked }) },
    { kind: 'separator', id: 'sep.a4' },
    { kind: 'item', id: 'audm.copyAttrs', label: 'Copy Attributes', icon: 'copy', execute: () => a.copyClipAttributes(clip.id) },
    { kind: 'item', id: 'audm.pasteAttrs', label: 'Paste Attributes…', icon: 'clipboard', disabled: locked || !ctx.clipboard.hasAttributes, execute: () => a.openDialog({ kind: 'paste-attributes', clipIds: [clip.id] }) },
    { kind: 'item', id: 'audm.replaceMedia', label: 'Replace Media…', icon: 'replace', disabled: locked, execute: () => a.openDialog({ kind: 'replace-media', clipId: clip.id }) },
    { kind: 'item', id: 'audm.revealMedia', label: 'Reveal Media in Library', icon: 'folder', disabled: !clip.assetId, execute: () => clip.assetId && a.revealAssetInLibrary(clip.assetId) },
    { kind: 'item', id: 'audm.properties', label: 'Clip Properties', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'audio') },
    { kind: 'separator', id: 'sep.a5' },
    { kind: 'item', id: 'audm.delete', label: 'Delete', icon: 'trash', shortcut: 'Del', destructive: true, disabled: locked, execute: () => a.removeClips([clip.id], false) },
  ];
}

// ---------------------------------------------------------------------------
// MENU C — IMAGE CLIP CONTEXT MENU
// ---------------------------------------------------------------------------

function buildImageClipMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const clip = ctx.target.clip!;
  const track = ctx.target.track;
  const locked = isClipLocked(clip, track);
  const a = ctx.actions;
  const splitAtPlayheadOk = !locked && canSplitAt(clip, ctx.playheadUs);

  return [
    { kind: 'item', id: 'img.cut', label: 'Cut', icon: 'scissors', shortcut: `${MOD}+X`, disabled: locked, execute: () => a.cutClips([clip.id]) },
    { kind: 'item', id: 'img.copy', label: 'Copy', icon: 'copy', shortcut: `${MOD}+C`, execute: () => a.copyClips([clip.id]) },
    { kind: 'item', id: 'img.duplicate', label: 'Duplicate', icon: 'duplicate', shortcut: `${MOD}+D`, disabled: Boolean(track?.locked), execute: () => a.duplicateClips([clip.id]) },
    { kind: 'separator', id: 'sep.i1' },
    { kind: 'item', id: 'img.splitPlayhead', label: 'Split at Playhead', icon: 'split', shortcut: 'S', disabled: !splitAtPlayheadOk, execute: () => a.splitClipsAtTime(ctx.playheadUs, [clip.id]) },
    { kind: 'item', id: 'img.trimStart', label: 'Trim Start to Playhead', icon: 'trimLeft', disabled: !splitAtPlayheadOk, execute: () => a.trimClipStart(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'img.trimEnd', label: 'Trim End to Playhead', icon: 'trimRight', disabled: !splitAtPlayheadOk, execute: () => a.trimClipEnd(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'img.duration', label: 'Set Image Duration…', icon: 'speed', disabled: locked, execute: () => a.openDialog({ kind: 'custom-duration', clipId: clip.id }) },
    { kind: 'item', id: 'img.rippleDelete', label: 'Ripple Delete', icon: 'ripple', shortcut: 'Shift+Del', disabled: locked, execute: () => a.removeClips([clip.id], true) },
    { kind: 'item', id: 'img.lift', label: 'Lift (Leave Gap)', icon: 'trash', shortcut: 'Del', disabled: locked, execute: () => a.removeClips([clip.id], false) },
    { kind: 'separator', id: 'sep.i2' },
    buildTransformSubmenu(ctx, clip, locked),
    buildEffectsSubmenu(ctx, [clip], locked),
    buildTransitionsSubmenu(ctx, clip, locked),
    buildKeyframesSubmenu(ctx, clip, locked),
    { kind: 'separator', id: 'sep.i3' },
    { kind: 'item', id: 'img.rename', label: 'Rename Clip…', icon: 'rename', disabled: locked, execute: () => a.openDialog({ kind: 'rename-clip', clipId: clip.id }) },
    buildColorLabelSubmenu(ctx, [clip]),
    buildMoveToTrackSubmenu(ctx, [clip]),
    { kind: 'item', id: 'img.lock', label: clip.locked ? 'Unlock Clip' : 'Lock Clip', icon: clip.locked ? 'unlock' : 'lock', disabled: Boolean(track?.locked), execute: () => a.updateClipFields(clip.id, { locked: !clip.locked }) },
    { kind: 'item', id: 'img.enable', label: clip.visible ? 'Disable Clip' : 'Enable Clip', icon: clip.visible ? 'eyeOff' : 'eye', disabled: locked, execute: () => a.updateClipFields(clip.id, { visible: !clip.visible }) },
    { kind: 'separator', id: 'sep.i4' },
    { kind: 'item', id: 'img.copyAttrs', label: 'Copy Attributes', icon: 'copy', execute: () => a.copyClipAttributes(clip.id) },
    { kind: 'item', id: 'img.pasteAttrs', label: 'Paste Attributes…', icon: 'clipboard', disabled: locked || !ctx.clipboard.hasAttributes, execute: () => a.openDialog({ kind: 'paste-attributes', clipIds: [clip.id] }) },
    { kind: 'item', id: 'img.replace', label: 'Replace Image…', icon: 'replace', disabled: locked, execute: () => a.openDialog({ kind: 'replace-media', clipId: clip.id }) },
    { kind: 'item', id: 'img.reveal', label: 'Reveal Media in Library', icon: 'folder', disabled: !clip.assetId, execute: () => clip.assetId && a.revealAssetInLibrary(clip.assetId) },
    { kind: 'item', id: 'img.props', label: 'Open Properties', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'properties') },
    { kind: 'separator', id: 'sep.i5' },
    { kind: 'item', id: 'img.delete', label: 'Delete', icon: 'trash', shortcut: 'Del', destructive: true, disabled: locked, execute: () => a.removeClips([clip.id], false) },
  ];
}

// ---------------------------------------------------------------------------
// MENU D — TEXT & GRAPHICS OVERLAY CONTEXT MENU
// ---------------------------------------------------------------------------

function buildTextOrGraphicClipMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const clip = ctx.target.clip!;
  const track = ctx.target.track;
  const locked = isClipLocked(clip, track);
  const a = ctx.actions;
  const splitAtPlayheadOk = !locked && canSplitAt(clip, ctx.playheadUs);
  const isText = clip.kind === 'text' && Boolean(clip.text);

  const textSubmenu: ContextMenuNode[] = isText
    ? [
        {
          kind: 'submenu',
          id: 'txt.edit',
          label: 'Text & Typography',
          icon: 'type',
          disabled: locked,
          items: [
            { kind: 'item', id: 'txt.openInspector', label: 'Edit Text in Inspector', icon: 'type', execute: () => a.openInspectorForClip(clip.id, 'properties') },
            {
              kind: 'submenu',
              id: 'txt.font',
              label: 'Change Font',
              items: FALLBACK_FONT_FAMILIES.map((font) => ({
                kind: 'item',
                id: `txt.font.${font}`,
                label: font.split(',')[0]?.replace(/"/g, '') || font,
                icon: clip.text?.fontFamily === font ? 'check' : undefined,
                execute: () => a.updateClipText(clip.id, { fontFamily: font }),
              })),
            },
            {
              kind: 'submenu',
              id: 'txt.size',
              label: 'Change Font Size',
              items: [28, 38, 48, 64, 84, 110].map((sz) => ({
                kind: 'item',
                id: `txt.size.${sz}`,
                label: `${sz} px`,
                icon: clip.text?.fontSize === sz ? 'check' : undefined,
                execute: () => a.updateClipText(clip.id, { fontSize: sz }),
              })),
            },
            {
              kind: 'radio-group',
              id: 'txt.align',
              label: 'Alignment',
              options: (['left', 'center', 'right'] as const).map((al) => ({
                value: al,
                label: `Align ${al[0]!.toUpperCase()}${al.slice(1)}`,
                checked: clip.text?.align === al,
                execute: () => a.updateClipText(clip.id, { align: al }),
              })),
            },
            { kind: 'separator', id: 'sep.txt1' },
            {
              kind: 'checkbox',
              id: 'txt.bg',
              label: 'Background Panel',
              checked: (clip.text?.backgroundOpacity ?? 0) > 0.05,
              execute: () =>
                a.updateClipText(clip.id, {
                  backgroundOpacity: (clip.text?.backgroundOpacity ?? 0) > 0.05 ? 0 : 0.78,
                }),
            },
            {
              kind: 'item',
              id: 'txt.resetStyle',
              label: 'Reset Text Appearance',
              icon: 'reset',
              execute: () =>
                a.updateClipText(clip.id, {
                  ...DEFAULT_TEXT_CONFIG,
                  text: clip.text?.text ?? DEFAULT_TEXT_CONFIG.text,
                }),
            },
          ],
        },
      ]
    : [];

  return [
    { kind: 'item', id: 'ov.cut', label: 'Cut', icon: 'scissors', shortcut: `${MOD}+X`, disabled: locked, execute: () => a.cutClips([clip.id]) },
    { kind: 'item', id: 'ov.copy', label: 'Copy', icon: 'copy', shortcut: `${MOD}+C`, execute: () => a.copyClips([clip.id]) },
    { kind: 'item', id: 'ov.duplicate', label: 'Duplicate', icon: 'duplicate', shortcut: `${MOD}+D`, disabled: Boolean(track?.locked), execute: () => a.duplicateClips([clip.id]) },
    { kind: 'separator', id: 'sep.ov1' },
    { kind: 'item', id: 'ov.splitPlayhead', label: 'Split at Playhead', icon: 'split', shortcut: 'S', disabled: !splitAtPlayheadOk, execute: () => a.splitClipsAtTime(ctx.playheadUs, [clip.id]) },
    { kind: 'item', id: 'ov.trimStart', label: 'Trim Start to Playhead', icon: 'trimLeft', disabled: !splitAtPlayheadOk, execute: () => a.trimClipStart(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'ov.trimEnd', label: 'Trim End to Playhead', icon: 'trimRight', disabled: !splitAtPlayheadOk, execute: () => a.trimClipEnd(clip.id, ctx.playheadUs) },
    { kind: 'item', id: 'ov.duration', label: 'Set Custom Duration…', disabled: locked, execute: () => a.openDialog({ kind: 'custom-duration', clipId: clip.id }) },
    { kind: 'item', id: 'ov.rippleDelete', label: 'Ripple Delete', icon: 'ripple', shortcut: 'Shift+Del', disabled: locked, execute: () => a.removeClips([clip.id], true) },
    { kind: 'item', id: 'ov.lift', label: 'Lift (Leave Gap)', icon: 'trash', shortcut: 'Del', disabled: locked, execute: () => a.removeClips([clip.id], false) },
    { kind: 'separator', id: 'sep.ov2' },
    ...textSubmenu,
    buildTransformSubmenu(ctx, clip, locked),
    buildEffectsSubmenu(ctx, [clip], locked),
    buildTransitionsSubmenu(ctx, clip, locked),
    buildKeyframesSubmenu(ctx, clip, locked),
    {
      kind: 'submenu',
      id: 'ov.layering',
      label: 'Layering (Compositing Order)',
      icon: 'layers',
      disabled: locked,
      items: [
        { kind: 'item', id: 'layer.front', label: 'Bring to Front (Top Track)', icon: 'arrowUp', execute: () => a.bringClipLayer(clip.id, 'front') },
        { kind: 'item', id: 'layer.forward', label: 'Bring Forward', icon: 'arrowUp', execute: () => a.bringClipLayer(clip.id, 'forward') },
        { kind: 'item', id: 'layer.backward', label: 'Send Backward', icon: 'arrowDown', execute: () => a.bringClipLayer(clip.id, 'backward') },
        { kind: 'item', id: 'layer.back', label: 'Send to Back (Bottom Track)', icon: 'arrowDown', execute: () => a.bringClipLayer(clip.id, 'back') },
      ],
    },
    { kind: 'separator', id: 'sep.ov3' },
    { kind: 'item', id: 'ov.rename', label: 'Rename Clip…', icon: 'rename', disabled: locked, execute: () => a.openDialog({ kind: 'rename-clip', clipId: clip.id }) },
    buildColorLabelSubmenu(ctx, [clip]),
    { kind: 'item', id: 'ov.lock', label: clip.locked ? 'Unlock Clip' : 'Lock Clip', icon: clip.locked ? 'unlock' : 'lock', disabled: Boolean(track?.locked), execute: () => a.updateClipFields(clip.id, { locked: !clip.locked }) },
    { kind: 'item', id: 'ov.enable', label: clip.visible ? 'Disable Clip' : 'Enable Clip', icon: clip.visible ? 'eyeOff' : 'eye', disabled: locked, execute: () => a.updateClipFields(clip.id, { visible: !clip.visible }) },
    { kind: 'item', id: 'ov.openInspector', label: isText ? 'Open Text Inspector' : 'Open Graphic Inspector', icon: 'settings', execute: () => a.openInspectorForClip(clip.id, 'properties') },
    { kind: 'separator', id: 'sep.ov4' },
    { kind: 'item', id: 'ov.delete', label: 'Delete', icon: 'trash', shortcut: 'Del', destructive: true, disabled: locked, execute: () => a.removeClips([clip.id], false) },
  ];
}

// ---------------------------------------------------------------------------
// MENU E — MULTIPLE SELECTED CLIPS CONTEXT MENU
// ---------------------------------------------------------------------------

function buildMultiClipMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const clips = ctx.selectedClips;
  const clipIds = clips.map((c) => c.id);
  const a = ctx.actions;
  const allLocked = clips.every((c) => isClipLocked(c, ctx.tracksById.get(c.trackId)));
  const hasVisual = clips.some((c) => c.kind !== 'audio');
  const audioCapableClips = clips.filter(
    (c) => c.kind === 'audio' || (c.assetId && ctx.assetsById.get(c.assetId)?.metadata.hasAudio)
  );
  const hasAnyLinked = clips.some((c) => Boolean(c.linkedGroupId));
  const clickedTrackId = ctx.target.track?.id ?? clips[0]?.trackId;

  return [
    { kind: 'item', id: 'mul.cut', label: `Cut ${clips.length} Clips`, icon: 'scissors', shortcut: `${MOD}+X`, disabled: allLocked, execute: () => a.cutClips(clipIds) },
    { kind: 'item', id: 'mul.copy', label: `Copy ${clips.length} Clips`, icon: 'copy', shortcut: `${MOD}+C`, execute: () => a.copyClips(clipIds) },
    { kind: 'item', id: 'mul.duplicate', label: `Duplicate ${clips.length} Clips`, icon: 'duplicate', shortcut: `${MOD}+D`, disabled: allLocked, execute: () => a.duplicateClips(clipIds) },
    { kind: 'item', id: 'mul.rippleDelete', label: 'Ripple Delete Selection', icon: 'ripple', shortcut: 'Shift+Del', disabled: allLocked, execute: () => a.removeClips(clipIds, true) },
    { kind: 'item', id: 'mul.lift', label: 'Lift Selection (Leave Gaps)', icon: 'trash', shortcut: 'Del', disabled: allLocked, execute: () => a.removeClips(clipIds, false) },
    { kind: 'separator', id: 'sep.m1' },

    // Arrangement
    {
      kind: 'submenu',
      id: 'mul.arrange',
      label: 'Arrangement & Timing',
      icon: 'align',
      disabled: allLocked,
      items: [
        buildMoveToTrackSubmenu(ctx, clips),
        { kind: 'separator', id: 'sep.ma1' },
        { kind: 'item', id: 'mul.alignStarts', label: 'Align Starts', icon: 'align', execute: () => a.alignClipStarts(clipIds) },
        { kind: 'item', id: 'mul.alignEnds', label: 'Align Ends', icon: 'align', execute: () => a.alignClipEnds(clipIds) },
        { kind: 'item', id: 'mul.distribute', label: 'Distribute Evenly', icon: 'align', disabled: clips.length < 3, disabledReason: clips.length < 3 ? 'Select at least 3 clips to distribute' : undefined, execute: () => a.distributeClipsEvenly(clipIds) },
        { kind: 'item', id: 'mul.reverseOrder', label: 'Reverse Clip Order', icon: 'reset', execute: () => a.reverseClipOrder(clipIds) },
        { kind: 'separator', id: 'sep.ma2' },
        { kind: 'item', id: 'mul.link', label: 'Link Selected Clips', icon: 'link', execute: () => a.linkClips(clipIds) },
        { kind: 'item', id: 'mul.unlink', label: 'Unlink Selected Clips', icon: 'unlink', disabled: !hasAnyLinked, execute: () => a.unlinkClips(clipIds) },
      ],
    },

    // Batch Editing
    ...(hasVisual ? [buildEffectsSubmenu(ctx, clips.filter((c) => c.kind !== 'audio'), allLocked)] : []),
    ...(audioCapableClips.length > 0
      ? [
          {
            kind: 'submenu' as const,
            id: 'mul.audio',
            label: `Audio Batch (${audioCapableClips.length})`,
            icon: 'volume' as const,
            disabled: allLocked,
            items: [
              { kind: 'item' as const, id: 'mula.mute', label: 'Mute Selected', icon: 'volumeMute' as const, execute: () => a.batchUpdateClipAudio(audioCapableClips.map((c) => c.id), { muted: true }) },
              { kind: 'item' as const, id: 'mula.unmute', label: 'Unmute Selected', icon: 'volume' as const, execute: () => a.batchUpdateClipAudio(audioCapableClips.map((c) => c.id), { muted: false }) },
              { kind: 'item' as const, id: 'mula.vol', label: 'Adjust Volume…', icon: 'volume' as const, execute: () => a.openDialog({ kind: 'adjust-volume', clipIds: audioCapableClips.map((c) => c.id) }) },
              { kind: 'item' as const, id: 'mula.fadeIn', label: 'Apply Fade In (0.5s)', execute: () => a.batchUpdateClipAudio(audioCapableClips.map((c) => c.id), { fadeInUs: 500_000 }) },
              { kind: 'item' as const, id: 'mula.fadeOut', label: 'Apply Fade Out (0.5s)', execute: () => a.batchUpdateClipAudio(audioCapableClips.map((c) => c.id), { fadeOutUs: 500_000 }) },
            ],
          },
        ]
      : []),
    { kind: 'item', id: 'mul.pasteAttrs', label: 'Paste Attributes to Selection…', icon: 'clipboard', disabled: allLocked || !ctx.clipboard.hasAttributes, execute: () => a.openDialog({ kind: 'paste-attributes', clipIds }) },
    buildColorLabelSubmenu(ctx, clips),
    { kind: 'separator', id: 'sep.m2' },

    { kind: 'item', id: 'mul.lock', label: 'Lock Selected Clips', icon: 'lock', execute: () => a.batchUpdateClipFields(clipIds, { locked: true }) },
    { kind: 'item', id: 'mul.unlock', label: 'Unlock Selected Clips', icon: 'unlock', execute: () => a.batchUpdateClipFields(clipIds, { locked: false }) },
    { kind: 'item', id: 'mul.enable', label: 'Enable Selected Clips', icon: 'eye', execute: () => a.batchUpdateClipFields(clipIds, { visible: true }) },
    { kind: 'item', id: 'mul.disable', label: 'Disable Selected Clips', icon: 'eyeOff', execute: () => a.batchUpdateClipFields(clipIds, { visible: false }) },
    { kind: 'separator', id: 'sep.m3' },
    ...(clickedTrackId
      ? [{ kind: 'item' as const, id: 'mul.selectTrack', label: 'Select All on Current Track', icon: 'selectAll' as const, execute: () => a.setSelectedClipIds(ctx.project.clips.filter((c) => c.trackId === clickedTrackId).map((c) => c.id)) }]
      : []),
    { kind: 'item', id: 'mul.deselect', label: 'Deselect All', icon: 'deselect', shortcut: `${MOD}+Shift+A`, execute: () => a.setSelectedClipIds([]) },
    { kind: 'separator', id: 'sep.m4' },
    { kind: 'item', id: 'mul.delete', label: `Delete ${clips.length} Clips`, icon: 'trash', shortcut: 'Del', destructive: true, disabled: allLocked, execute: () => a.removeClips(clipIds, false) },
  ];
}

// ---------------------------------------------------------------------------
// MENU F — TRACK HEADER CONTEXT MENU
// ---------------------------------------------------------------------------

function buildTrackHeaderMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const track = ctx.target.track!;
  const a = ctx.actions;
  const idx = ctx.project.tracks.findIndex((t) => t.id === track.id);
  const trackClips = ctx.project.clips.filter((c) => c.trackId === track.id);
  const isAudio = track.type === 'audio';

  return [
    // Track Management
    { kind: 'item', id: 'trk.addAbove', label: 'Add Track Above', icon: 'track', execute: () => a.insertTrackAt(track.type, idx) },
    { kind: 'item', id: 'trk.addBelow', label: 'Add Track Below', icon: 'track', execute: () => a.insertTrackAt(track.type, idx + 1) },
    { kind: 'item', id: 'trk.addVideo', label: 'Add Video Track', icon: 'track', execute: () => a.addTrack('video') },
    { kind: 'item', id: 'trk.addAudio', label: 'Add Audio Track', icon: 'track', execute: () => a.addTrack('audio') },
    { kind: 'separator', id: 'sep.t1' },
    { kind: 'item', id: 'trk.rename', label: 'Rename Track…', icon: 'rename', execute: () => a.openDialog({ kind: 'rename-track', trackId: track.id }) },
    { kind: 'item', id: 'trk.dup', label: 'Duplicate Track (Empty)', icon: 'duplicate', execute: () => a.duplicateTrack(track.id, false) },
    { kind: 'item', id: 'trk.dupContents', label: 'Duplicate Track & Contents', icon: 'duplicate', execute: () => a.duplicateTrack(track.id, true) },
    { kind: 'item', id: 'trk.moveUp', label: 'Move Track Up', icon: 'arrowUp', disabled: idx <= 0, execute: () => a.reorderTracks(idx, idx - 1) },
    { kind: 'item', id: 'trk.moveDown', label: 'Move Track Down', icon: 'arrowDown', disabled: idx >= ctx.project.tracks.length - 1, execute: () => a.reorderTracks(idx, idx + 1) },
    { kind: 'separator', id: 'sep.t2' },

    // Track Controls (type-aware)
    { kind: 'checkbox', id: 'trk.lock', label: track.locked ? 'Unlock Track' : 'Lock Track', checked: track.locked, execute: () => a.updateTrack(track.id, { locked: !track.locked }) },
    ...(!isAudio
      ? [{ kind: 'checkbox' as const, id: 'trk.vis', label: track.visible ? 'Hide Track' : 'Show Track', checked: !track.visible, execute: () => a.updateTrack(track.id, { visible: !track.visible }) }]
      : []),
    { kind: 'checkbox', id: 'trk.mute', label: track.muted ? 'Unmute Track' : 'Mute Track', checked: track.muted, execute: () => a.updateTrack(track.id, { muted: !track.muted }) },
    ...(isAudio
      ? [{ kind: 'checkbox' as const, id: 'trk.solo', label: track.solo ? 'Disable Solo' : 'Solo Track', checked: track.solo, execute: () => a.updateTrack(track.id, { solo: !track.solo }) }]
      : []),
    { kind: 'separator', id: 'sep.t3' },

    // Track Content
    {
      kind: 'submenu',
      id: 'trk.content',
      label: `Track Content (${trackClips.length})`,
      icon: 'layers',
      items: [
        { kind: 'item', id: 'trkc.selectAll', label: 'Select All Clips on Track', icon: 'selectAll', disabled: trackClips.length === 0, execute: () => a.setSelectedClipIds(trackClips.map((c) => c.id)) },
        { kind: 'item', id: 'trkc.copyAll', label: 'Copy All Clips on Track', icon: 'copy', disabled: trackClips.length === 0, execute: () => a.copyClips(trackClips.map((c) => c.id)) },
        { kind: 'item', id: 'trkc.removeGaps', label: 'Remove Empty Gaps', icon: 'gap', disabled: track.locked || trackClips.length === 0, execute: () => a.removeEmptyGapsOnTrack(track.id) },
        { kind: 'separator', id: 'sep.tc1' },
        { kind: 'item', id: 'trkc.deleteAll', label: 'Delete All Clips on Track', icon: 'trash', destructive: true, disabled: track.locked || trackClips.length === 0, execute: () => a.deleteAllClipsOnTrack(track.id) },
      ],
    },

    // Track Appearance
    {
      kind: 'submenu',
      id: 'trk.height',
      label: 'Track Height & Color',
      icon: 'palette',
      items: [
        { kind: 'item', id: 'trkh.inc', label: 'Increase Track Height (+16px)', icon: 'arrowUp', execute: () => a.updateTrack(track.id, { height: track.height + 16 }) },
        { kind: 'item', id: 'trkh.dec', label: 'Decrease Track Height (-16px)', icon: 'arrowDown', execute: () => a.updateTrack(track.id, { height: track.height - 16 }) },
        { kind: 'separator', id: 'sep.th1' },
        {
          kind: 'radio-group',
          id: 'trkh.preset',
          options: [
            { value: '44', label: 'Small (44px)', checked: track.height <= 48, execute: () => a.updateTrack(track.id, { height: 44 }) },
            { value: '68', label: 'Medium (68px)', checked: track.height > 48 && track.height <= 88, execute: () => a.updateTrack(track.id, { height: 68 }) },
            { value: '112', label: 'Large (112px)', checked: track.height > 88, execute: () => a.updateTrack(track.id, { height: 112 }) },
          ],
        },
        { kind: 'separator', id: 'sep.th2' },
        {
          kind: 'submenu',
          id: 'trk.color',
          label: 'Track Color Label',
          icon: 'palette',
          items: LABEL_COLOR_SWATCHES.map((sw) => ({
            kind: 'item',
            id: `trkc.${sw.name}`,
            label: sw.name,
            colorDot: sw.hex ?? '#3b82f6',
            execute: () => a.updateTrack(track.id, { colorTag: sw.hex }),
          })),
        },
      ],
    },
    { kind: 'item', id: 'trk.props', label: 'Track Properties…', icon: 'settings', execute: () => a.openDialog({ kind: 'track-properties', trackId: track.id }) },
    { kind: 'separator', id: 'sep.t4' },
    {
      kind: 'item',
      id: 'trk.delete',
      label: 'Delete Track…',
      icon: 'trash',
      destructive: true,
      disabled: track.locked || ctx.project.tracks.length <= 1,
      disabledReason: track.locked ? 'Unlock track before deleting' : ctx.project.tracks.length <= 1 ? 'Cannot delete the last track' : undefined,
      execute: () => {
        if (trackClips.length > 0) {
          a.openDialog({ kind: 'delete-track-confirm', trackId: track.id });
        } else {
          a.deleteTrackImmediate(track.id);
        }
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// MENU G — EMPTY TIMELINE CONTEXT MENU
// ---------------------------------------------------------------------------

function buildEmptyTimelineMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const a = ctx.actions;
  const track = ctx.target.track ?? null;
  const ptrUs = ctx.target.pointerTimeUs;
  const trackIdx = track ? ctx.project.tracks.findIndex((t) => t.id === track.id) : ctx.project.tracks.length;
  const prevEdit = findPreviousEditPoint(ctx.project.clips, ctx.playheadUs);
  const nextEdit = findNextEditPoint(ctx.project.clips, ctx.playheadUs);
  const prevMarker = findPreviousMarker(ctx.project.markers, ctx.playheadUs);
  const nextMarker = findNextMarker(ctx.project.markers, ctx.playheadUs);
  const durUs = computeProjectDurationUs(ctx.project);

  return [
    { kind: 'item', id: 'emp.paste', label: 'Paste at Pointer', icon: 'clipboard', shortcut: `${MOD}+V`, disabled: !ctx.clipboard.hasClips, disabledReason: !ctx.clipboard.hasClips ? 'Clipboard is empty' : undefined, execute: () => a.pasteClips(ptrUs, track?.id ?? null) },
    { kind: 'item', id: 'emp.selectAll', label: 'Select All Clips', icon: 'selectAll', shortcut: `${MOD}+A`, disabled: ctx.project.clips.length === 0, execute: () => a.setSelectedClipIds(ctx.project.clips.filter((c) => !c.locked).map((c) => c.id)) },
    { kind: 'item', id: 'emp.deselectAll', label: 'Deselect All', icon: 'deselect', shortcut: `${MOD}+Shift+A`, disabled: ctx.selectedClipIds.length === 0, execute: () => a.setSelectedClipIds([]) },
    { kind: 'separator', id: 'sep.e1' },
    { kind: 'item', id: 'emp.deleteGap', label: 'Delete Gap Here', icon: 'gap', disabled: !track || track.locked, execute: () => track && a.deleteGapAtTime(track.id, ptrUs) },
    { kind: 'item', id: 'emp.addGap', label: 'Add Gap Here…', icon: 'gap', disabled: Boolean(track?.locked), execute: () => a.openDialog({ kind: 'create-gap', trackId: track?.id ?? null, timeUs: ptrUs }) },
    { kind: 'item', id: 'emp.splitAll', label: 'Split All Active Clips at Playhead', icon: 'split', shortcut: 'S', execute: () => a.splitClipsAtTime(ctx.playheadUs) },
    { kind: 'item', id: 'emp.addMarker', label: 'Add Marker Here', icon: 'marker', shortcut: 'M', execute: () => a.addMarkerAtTime(ptrUs) },
    { kind: 'separator', id: 'sep.e2' },
    { kind: 'item', id: 'emp.setIn', label: 'Set In Point Here', shortcut: 'I', execute: () => a.setInPoint(ptrUs) },
    { kind: 'item', id: 'emp.setOut', label: 'Set Out Point Here', shortcut: 'O', execute: () => a.setOutPoint(ptrUs) },
    { kind: 'item', id: 'emp.clearInOut', label: 'Clear In / Out Points', disabled: ctx.inPointUs === null && ctx.outPointUs === null, execute: () => { a.setInPoint(null); a.setOutPoint(null); } },
    { kind: 'separator', id: 'sep.e3' },

    // Track Management
    {
      kind: 'submenu',
      id: 'emp.tracks',
      label: 'Track Management',
      icon: 'track',
      items: [
        { kind: 'item', id: 'empt.addVideo', label: 'Add Video Track', icon: 'track', execute: () => a.addTrack('video') },
        { kind: 'item', id: 'empt.addAudio', label: 'Add Audio Track', icon: 'track', execute: () => a.addTrack('audio') },
        ...(track
          ? [
              { kind: 'item' as const, id: 'empt.above', label: 'Add Track Above', execute: () => a.insertTrackAt(track.type, trackIdx) },
              { kind: 'item' as const, id: 'empt.below', label: 'Add Track Below', execute: () => a.insertTrackAt(track.type, trackIdx + 1) },
            ]
          : []),
        { kind: 'item', id: 'empt.showAll', label: 'Show All Tracks', icon: 'eye', execute: () => a.showAllTracks() },
      ],
    },

    // Timeline Controls
    {
      kind: 'submenu',
      id: 'emp.controls',
      label: 'Timeline View & Controls',
      icon: 'settings',
      items: [
        { kind: 'checkbox', id: 'empc.snap', label: 'Magnetic Snapping', shortcut: 'N', checked: ctx.project.preferences.snapEnabled, execute: () => a.setSnapEnabled(!ctx.project.preferences.snapEnabled) },
        { kind: 'separator', id: 'sep.ec1' },
        { kind: 'item', id: 'empc.zoomIn', label: 'Zoom In', icon: 'zoomIn', shortcut: '+', execute: () => a.zoomIn() },
        { kind: 'item', id: 'empc.zoomOut', label: 'Zoom Out', icon: 'zoomOut', shortcut: '-', execute: () => a.zoomOut() },
        { kind: 'item', id: 'empc.fit', label: 'Fit Timeline to Window', icon: 'fit', execute: () => a.fitTimelineToWindow() },
        { kind: 'item', id: 'empc.resetView', label: 'Reset Timeline View', icon: 'reset', execute: () => a.resetTimelineView() },
        { kind: 'separator', id: 'sep.ec2' },
        { kind: 'item', id: 'empc.settings', label: 'Open Sequence Settings…', icon: 'settings', execute: () => a.openTimelineSettings() },
      ],
    },

    // Navigation
    {
      kind: 'submenu',
      id: 'emp.nav',
      label: 'Navigation',
      icon: 'play',
      items: [
        { kind: 'item', id: 'nav.ptr', label: 'Move Playhead to Pointer', execute: () => a.seek(ptrUs) },
        { kind: 'item', id: 'nav.start', label: 'Go to Timeline Start', shortcut: 'Home', execute: () => a.seek(0) },
        { kind: 'item', id: 'nav.end', label: 'Go to Timeline End', shortcut: 'End', execute: () => a.seek(durUs) },
        { kind: 'separator', id: 'sep.nav1' },
        { kind: 'item', id: 'nav.prevEdit', label: 'Previous Edit Point', icon: 'arrowLeft', disabled: prevEdit === null, execute: () => prevEdit !== null && a.seek(prevEdit) },
        { kind: 'item', id: 'nav.nextEdit', label: 'Next Edit Point', icon: 'arrowRight', disabled: nextEdit === null, execute: () => nextEdit !== null && a.seek(nextEdit) },
        { kind: 'separator', id: 'sep.nav2' },
        { kind: 'item', id: 'nav.prevMarker', label: 'Previous Marker', icon: 'marker', disabled: !prevMarker, execute: () => prevMarker && a.seek(prevMarker.timeUs) },
        { kind: 'item', id: 'nav.nextMarker', label: 'Next Marker', icon: 'marker', disabled: !nextMarker, execute: () => nextMarker && a.seek(nextMarker.timeUs) },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// MENU H — RULER & PLAYHEAD CONTEXT MENU
// ---------------------------------------------------------------------------

function buildRulerOrPlayheadMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const a = ctx.actions;
  const ptrUs = ctx.target.pointerTimeUs;
  const prevMarker = findPreviousMarker(ctx.project.markers, ptrUs);
  const nextMarker = findNextMarker(ctx.project.markers, ptrUs);

  return [
    { kind: 'item', id: 'rul.setPlayhead', label: 'Set Playhead Here', execute: () => a.seek(ptrUs) },
    { kind: 'item', id: 'rul.playFromHere', label: 'Play from Here', icon: 'play', execute: () => a.playFrom(ptrUs) },
    { kind: 'item', id: 'rul.addMarker', label: 'Add Marker Here', icon: 'marker', shortcut: 'M', execute: () => a.addMarkerAtTime(ptrUs) },
    { kind: 'separator', id: 'sep.r1' },
    { kind: 'item', id: 'rul.setIn', label: 'Set In Point', shortcut: 'I', execute: () => a.setInPoint(ptrUs) },
    { kind: 'item', id: 'rul.setOut', label: 'Set Out Point', shortcut: 'O', execute: () => a.setOutPoint(ptrUs) },
    { kind: 'item', id: 'rul.clearIn', label: 'Clear In Point', disabled: ctx.inPointUs === null, execute: () => a.setInPoint(null) },
    { kind: 'item', id: 'rul.clearOut', label: 'Clear Out Point', disabled: ctx.outPointUs === null, execute: () => a.setOutPoint(null) },
    { kind: 'item', id: 'rul.clearBoth', label: 'Clear In / Out Points', disabled: ctx.inPointUs === null && ctx.outPointUs === null, execute: () => { a.setInPoint(null); a.setOutPoint(null); } },
    { kind: 'separator', id: 'sep.r2' },
    { kind: 'checkbox', id: 'rul.loop', label: 'Loop Playback / Selection', checked: ctx.loop, execute: () => a.setLoop(!ctx.loop) },
    { kind: 'item', id: 'rul.splitAll', label: 'Split All Active Tracks at Playhead', icon: 'split', shortcut: 'S', execute: () => a.splitClipsAtTime(ctx.playheadUs) },
    { kind: 'separator', id: 'sep.r3' },
    { kind: 'item', id: 'rul.prevMarker', label: 'Go to Previous Marker', icon: 'arrowLeft', disabled: !prevMarker, execute: () => prevMarker && a.seek(prevMarker.timeUs) },
    { kind: 'item', id: 'rul.nextMarker', label: 'Go to Next Marker', icon: 'arrowRight', disabled: !nextMarker, execute: () => nextMarker && a.seek(nextMarker.timeUs) },
  ];
}

// ---------------------------------------------------------------------------
// MENU I — MARKER CONTEXT MENU
// ---------------------------------------------------------------------------

function buildMarkerMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const marker = ctx.target.marker!;
  const a = ctx.actions;

  return [
    { kind: 'item', id: 'mrk.edit', label: 'Edit Marker…', icon: 'rename', execute: () => a.openDialog({ kind: 'edit-marker', markerId: marker.id }) },
    { kind: 'item', id: 'mrk.rename', label: 'Rename / Add Description…', icon: 'marker', execute: () => a.openDialog({ kind: 'edit-marker', markerId: marker.id }) },
    {
      kind: 'submenu',
      id: 'mrk.color',
      label: 'Change Marker Color',
      icon: 'palette',
      items: MARKER_COLOR_SWATCHES.map((sw) => ({
        kind: 'item',
        id: `mrkc.${sw.name}`,
        label: sw.name,
        colorDot: sw.hex,
        execute: () => a.updateMarker(marker.id, { color: sw.hex }),
      })),
    },
    { kind: 'separator', id: 'sep.mk1' },
    { kind: 'item', id: 'mrk.nav', label: 'Navigate to Marker', icon: 'play', execute: () => a.seek(marker.timeUs) },
    { kind: 'item', id: 'mrk.dup', label: 'Duplicate Marker', icon: 'duplicate', execute: () => a.duplicateMarker(marker.id) },
    { kind: 'separator', id: 'sep.mk2' },
    { kind: 'item', id: 'mrk.delete', label: 'Delete Marker', icon: 'trash', destructive: true, execute: () => a.removeMarker(marker.id) },
    { kind: 'item', id: 'mrk.deleteAll', label: `Delete All Markers (${ctx.project.markers.length})…`, icon: 'trash', destructive: true, disabled: ctx.project.markers.length === 0, execute: () => a.openDialog({ kind: 'delete-all-markers-confirm' }) },
  ];
}

// ---------------------------------------------------------------------------
// TRANSITION REGION CONTEXT MENU
// ---------------------------------------------------------------------------

function buildTransitionMenu(ctx: TimelineCommandContext): ContextMenuNode[] {
  const tr = ctx.target.transition!;
  const a = ctx.actions;

  return [
    { kind: 'item', id: 'trm.duration', label: 'Edit Transition Duration…', icon: 'speed', execute: () => a.openDialog({ kind: 'edit-transition-duration', transitionId: tr.id }) },
    {
      kind: 'submenu',
      id: 'trm.type',
      label: 'Change Transition Type',
      icon: 'wand',
      items: TRANSITION_DEFINITIONS.map((def) => ({
        kind: 'item',
        id: `trmt.${def.type}`,
        label: def.name,
        icon: tr.type === def.type ? 'check' : undefined,
        execute: () => a.updateTransition(tr.id, { type: def.type as TransitionType }),
      })),
    },
    { kind: 'item', id: 'trm.inspector', label: 'Open Transition Inspector', icon: 'settings', execute: () => a.selectTransition(tr.id) },
    { kind: 'separator', id: 'sep.trm1' },
    { kind: 'item', id: 'trm.remove', label: 'Remove Transition', icon: 'trash', destructive: true, execute: () => a.removeTransition(tr.id) },
  ];
}
