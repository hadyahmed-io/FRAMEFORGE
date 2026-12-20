import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIP_AUDIO, DEFAULT_TEXT_CONFIG, DEFAULT_TRANSFORM } from '@shared/constants';
import type { Clip, MediaAsset, ProjectDocument, Track, Transition } from '@shared/types';
import { TimelineClipboard } from '@core/clipboard';
import {
  buildTimelineContextMenu,
  resolveTimelineContextTarget,
  type ContextMenuNode,
  type TimelineCommandActions,
  type TimelineCommandContext,
} from '@core/commands';
import { HistoryEngine } from '@core/history';
import { createEmptyProject } from '@core/project';
import {
  alignClipEnds,
  alignClipStarts,
  bringClipLayer,
  deleteGapAtTime,
  deleteTrackWithOptions,
  detachAudioFromClip,
  distributeClipsEvenly,
  duplicateMarker,
  duplicateTrack,
  findNextEditPoint,
  findNextMarker,
  findPreviousEditPoint,
  findPreviousMarker,
  insertGapAtTime,
  insertTrackAt,
  linkClips,
  moveClips,
  pasteAttributesToClips,
  pasteClipsAtTime,
  pasteKeyframesToClip,
  removeClips,
  removeEmptyGapsOnTrack,
  replaceClipMedia,
  reverseClipOrder,
  splitClipAtTime,
  trimClipEnd,
  trimClipStart,
  unlinkClips,
  updateMarker,
  updateTrack,
  type TimelineState,
} from '@core/timeline';
import { createEffectInstance } from '@core/effects';

function findMenuItem(nodes: readonly ContextMenuNode[], id: string): ContextMenuNode | undefined {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.kind === 'submenu') {
      const found = findMenuItem(n.items, id);
      if (found) return found;
    }
  }
  return undefined;
}

function makeStubActions(): TimelineCommandActions {
  return {
    setSelectedClipIds: vi.fn(),
    selectTransition: vi.fn(),
    setSelectedAssetId: vi.fn(),
    revealAssetInLibrary: vi.fn(),
    openInspectorForClip: vi.fn(),
    openGraphEditor: vi.fn(),
    scrollToTimeUs: vi.fn(),
    fitTimelineToWindow: vi.fn(),
    resetTimelineView: vi.fn(),
    cutClips: vi.fn(),
    copyClips: vi.fn(),
    pasteClips: vi.fn(),
    duplicateClips: vi.fn(),
    removeClips: vi.fn(),
    moveClipsToTrack: vi.fn(),
    splitClipsAtTime: vi.fn(),
    trimClipStart: vi.fn(),
    trimClipEnd: vi.fn(),
    insertGapAtTime: vi.fn(),
    deleteGapAtTime: vi.fn(),
    reverseClipOrder: vi.fn(),
    alignClipStarts: vi.fn(),
    alignClipEnds: vi.fn(),
    distributeClipsEvenly: vi.fn(),
    updateClipFields: vi.fn(),
    batchUpdateClipFields: vi.fn(),
    updateClipTransform: vi.fn(),
    updateClipText: vi.fn(),
    changeClipSpeed: vi.fn(),
    updateClipAudio: vi.fn(),
    batchUpdateClipAudio: vi.fn(),
    normalizeClipAudio: vi.fn(),
    detachAudio: vi.fn(),
    linkClips: vi.fn(),
    unlinkClips: vi.fn(),
    selectLinkedClips: vi.fn(),
    regenerateAssetWaveform: vi.fn(),
    bringClipLayer: vi.fn(),
    addEffect: vi.fn(),
    batchAddEffect: vi.fn(),
    batchSetEffectsEnabled: vi.fn(),
    batchClearEffects: vi.fn(),
    batchResetEffects: vi.fn(),
    addTransitionForClip: vi.fn(),
    updateTransition: vi.fn(),
    removeTransition: vi.fn(),
    upsertKeyframe: vi.fn(),
    removeKeyframeAtTime: vi.fn(),
    copyClipKeyframes: vi.fn(),
    pasteClipKeyframes: vi.fn(),
    clearClipKeyframes: vi.fn(),
    copyClipAttributes: vi.fn(),
    insertTrackAt: vi.fn(),
    addTrack: vi.fn(),
    duplicateTrack: vi.fn(),
    reorderTracks: vi.fn(),
    updateTrack: vi.fn(),
    deleteTrackImmediate: vi.fn(),
    removeEmptyGapsOnTrack: vi.fn(),
    deleteAllClipsOnTrack: vi.fn(),
    showAllTracks: vi.fn(),
    seek: vi.fn(),
    playFrom: vi.fn(),
    setLoop: vi.fn(),
    setInPoint: vi.fn(),
    setOutPoint: vi.fn(),
    setSnapEnabled: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    addMarkerAtTime: vi.fn(),
    updateMarker: vi.fn(),
    duplicateMarker: vi.fn(),
    removeMarker: vi.fn(),
    openTimelineSettings: vi.fn(),
    openDialog: vi.fn(),
  };
}

function buildFixtureProject(): {
  project: ProjectDocument;
  vTrack: Track;
  v2Track: Track;
  tTrack: Track;
  aTrack: Track;
  videoClip: Clip;
  videoNoAudioClip: Clip;
  audioClip: Clip;
  imageClip: Clip;
  textClip: Clip;
  transition: Transition;
} {
  const base = createEmptyProject({ name: 'Context Test Project' });
  const vTrack = base.tracks.find((t) => t.type === 'video')!;
  const v2Track = base.tracks.find((t) => t.type === 'overlay')!;
  const tTrack = base.tracks.find((t) => t.type === 'text')!;
  const aTrack = base.tracks.find((t) => t.type === 'audio')!;

  const videoAsset: MediaAsset = {
    id: 'ast_vid',
    projectId: base.id,
    label: 'Scene_01.mp4',
    category: 'video',
    status: 'ready',
    storageKey: 'k1',
    storageBackend: 'indexeddb',
    isDemoAsset: false,
    posterDataUrl: null,
    posterTimeUs: 0,
    hasWaveform: false,
    errorMessage: null,
    importedAt: new Date().toISOString(),
    metadata: {
      fileName: 'Scene_01.mp4',
      fileSize: 5_000_000,
      mimeType: 'video/mp4',
      containerFormat: 'mp4',
      durationUs: 10_000_000,
      width: 1920,
      height: 1080,
      frameRate: 30,
      videoCodec: 'avc1',
      audioCodec: 'mp4a',
      audioSampleRate: 48000,
      audioChannels: 2,
      hasVideo: true,
      hasAudio: true,
    },
  };

  const silentVideoAsset: MediaAsset = {
    ...videoAsset,
    id: 'ast_vid_silent',
    label: 'Silent_Broll.mp4',
    metadata: { ...videoAsset.metadata, fileName: 'Silent_Broll.mp4', hasAudio: false, audioCodec: null },
  };

  const audioAsset: MediaAsset = {
    ...videoAsset,
    id: 'ast_aud',
    label: 'Dialogue.wav',
    category: 'audio',
    metadata: {
      ...videoAsset.metadata,
      fileName: 'Dialogue.wav',
      mimeType: 'audio/wav',
      containerFormat: 'wav',
      width: null,
      height: null,
      hasVideo: false,
      hasAudio: true,
    },
  };

  const imageAsset: MediaAsset = {
    ...videoAsset,
    id: 'ast_img',
    label: 'Logo.png',
    category: 'image',
    metadata: {
      ...videoAsset.metadata,
      fileName: 'Logo.png',
      mimeType: 'image/png',
      containerFormat: 'png',
      durationUs: null,
      hasVideo: false,
      hasAudio: false,
    },
  };

  const videoClip: Clip = {
    id: 'clp_vid',
    trackId: vTrack.id,
    assetId: videoAsset.id,
    kind: 'video',
    name: 'Scene 01',
    timelineStartUs: 0,
    durationUs: 5_000_000,
    sourceInUs: 0,
    sourceOutUs: 5_000_000,
    sourceDurationUs: 10_000_000,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO },
    effects: [],
    keyframes: [],
  };

  const videoNoAudioClip: Clip = {
    ...videoClip,
    id: 'clp_vid_silent',
    assetId: silentVideoAsset.id,
    name: 'Silent B-Roll',
    timelineStartUs: 5_000_000,
    durationUs: 4_000_000,
    sourceOutUs: 4_000_000,
  };

  const audioClip: Clip = {
    id: 'clp_aud',
    trackId: aTrack.id,
    assetId: audioAsset.id,
    kind: 'audio',
    name: 'Dialogue Track',
    timelineStartUs: 1_000_000,
    durationUs: 4_000_000,
    sourceInUs: 0,
    sourceOutUs: 4_000_000,
    sourceDurationUs: 10_000_000,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO },
    effects: [],
    keyframes: [],
  };

  const imageClip: Clip = {
    id: 'clp_img',
    trackId: v2Track.id,
    assetId: imageAsset.id,
    kind: 'image',
    name: 'Brand Logo',
    timelineStartUs: 2_000_000,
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

  const textClip: Clip = {
    id: 'clp_txt',
    trackId: tTrack.id,
    assetId: null,
    kind: 'text',
    name: 'Opening Title',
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
    text: { ...DEFAULT_TEXT_CONFIG, text: 'HELLO' },
  };

  const transition: Transition = {
    id: 'trn_1',
    type: 'crossfade',
    trackId: vTrack.id,
    fromClipId: videoClip.id,
    toClipId: videoNoAudioClip.id,
    position: 'between',
    durationUs: 600_000,
    softness: 0.2,
  };

  const project: ProjectDocument = {
    ...base,
    assets: [videoAsset, silentVideoAsset, audioAsset, imageAsset],
    clips: [videoClip, videoNoAudioClip, audioClip, imageClip, textClip],
    transitions: [transition],
    markers: [
      { id: 'mrk_1', timeUs: 2_500_000, label: 'Beat Drop', color: '#22c55e', description: 'Sync cut' },
    ],
  };

  return {
    project,
    vTrack,
    v2Track,
    tTrack,
    aTrack,
    videoClip,
    videoNoAudioClip,
    audioClip,
    imageClip,
    textClip,
    transition,
  };
}

function makeCommandContext(
  project: ProjectDocument,
  target: TimelineCommandContext['target'],
  overrides: Partial<TimelineCommandContext> = {}
): TimelineCommandContext {
  const selectedClipIds = overrides.selectedClipIds ?? (target.clip ? [target.clip.id] : []);
  const selSet = new Set(selectedClipIds);
  return {
    project,
    target,
    selectedClipIds,
    selectedClips: project.clips.filter((c) => selSet.has(c.id)),
    playheadUs: overrides.playheadUs ?? 2_000_000,
    inPointUs: overrides.inPointUs ?? null,
    outPointUs: overrides.outPointUs ?? null,
    loop: overrides.loop ?? false,
    activeTool: overrides.activeTool ?? 'select',
    clipboard: overrides.clipboard ?? new TimelineClipboard().getSnapshot(),
    assetsById: new Map(project.assets.map((a) => [a.id, a])),
    tracksById: new Map(project.tracks.map((t) => [t.id, t])),
    actions: overrides.actions ?? makeStubActions(),
  };
}

describe('Context Menu Target Resolution & Dynamic Menu Builders', () => {
  it('resolves video, audio, image, text, marker, ruler, playhead, transition, empty, and preserves multi-selection', () => {
    const f = buildFixtureProject();

    // Unselected video clip -> selects it and resolves video-clip
    const vidRes = resolveTimelineContextTarget({
      hit: { kind: 'clip-body', clip: f.videoClip, track: f.vTrack },
      selectedClipIds: [],
      pointerTimeUs: 1_500_000,
    });
    expect(vidRes.target.kind).toBe('video-clip');
    expect(vidRes.target.pointerTimeUs).toBe(1_500_000);
    expect(vidRes.nextSelectedClipIds).toEqual([f.videoClip.id]);

    // Audio clip
    const audRes = resolveTimelineContextTarget({
      hit: { kind: 'clip-body', clip: f.audioClip, track: f.aTrack },
      selectedClipIds: [f.audioClip.id],
      pointerTimeUs: 2_000_000,
    });
    expect(audRes.target.kind).toBe('audio-clip');
    expect(audRes.nextSelectedClipIds).toBeNull();

    // Image clip
    const imgRes = resolveTimelineContextTarget({
      hit: { kind: 'clip-body', clip: f.imageClip, track: f.v2Track },
      selectedClipIds: [],
      pointerTimeUs: 2_500_000,
    });
    expect(imgRes.target.kind).toBe('image-clip');

    // Text clip
    const txtRes = resolveTimelineContextTarget({
      hit: { kind: 'clip-body', clip: f.textClip, track: f.tTrack },
      selectedClipIds: [],
      pointerTimeUs: 1_000_000,
    });
    expect(txtRes.target.kind).toBe('text-clip');

    // Right-clicking an ALREADY selected clip in multi-selection preserves the multi-selection!
    const multiRes = resolveTimelineContextTarget({
      hit: { kind: 'clip-body', clip: f.videoClip, track: f.vTrack },
      selectedClipIds: [f.videoClip.id, f.videoNoAudioClip.id],
      pointerTimeUs: 1_200_000,
    });
    expect(multiRes.target.kind).toBe('multi-clip');
    expect(multiRes.nextSelectedClipIds).toBeNull();

    // Marker, ruler, playhead, transition, empty timeline
    expect(
      resolveTimelineContextTarget({
        hit: { kind: 'marker', marker: f.project.markers[0]!, timeUs: 2_500_000 },
        selectedClipIds: [f.videoClip.id],
      }).target.kind
    ).toBe('marker');

    expect(
      resolveTimelineContextTarget({
        hit: { kind: 'ruler', timeUs: 3_000_000 },
        selectedClipIds: [],
      }).target.kind
    ).toBe('ruler');

    expect(
      resolveTimelineContextTarget({
        hit: { kind: 'playhead', timeUs: 2_000_000 },
        selectedClipIds: [],
      }).target.kind
    ).toBe('playhead');

    expect(
      resolveTimelineContextTarget({
        hit: { kind: 'transition', transition: f.transition },
        selectedClipIds: [],
      }).target.kind
    ).toBe('transition');

    expect(
      resolveTimelineContextTarget({
        hit: { kind: 'empty', timeUs: 8_000_000 },
        selectedClipIds: [f.videoClip.id],
      }).target.kind
    ).toBe('empty-timeline');
  });

  it('builds context-accurate menus and properly disables unavailable or unsupported commands with explanations', () => {
    const f = buildFixtureProject();

    // Menu A: Video clip with audio, playhead OUTSIDE clip (at 9s), empty clipboard
    const vidMenu = buildTimelineContextMenu(
      makeCommandContext(
        f.project,
        { kind: 'video-clip', clip: f.videoClip, track: f.vTrack, pointerTimeUs: 2_000_000 },
        { playheadUs: 9_000_000 }
      )
    );
    const splitPlayhead = findMenuItem(vidMenu, 'vid.splitPlayhead');
    const splitPointer = findMenuItem(vidMenu, 'vid.splitPointer');
    const pasteItem = findMenuItem(vidMenu, 'vid.paste');
    const detachItem = findMenuItem(vidMenu, 'aud.detach');
    const reverseItem = findMenuItem(vidMenu, 'speed.reverse');
    const compoundItem = findMenuItem(vidMenu, 'vid.compound');

    expect(splitPlayhead?.kind === 'item' && splitPlayhead.disabled).toBe(true);
    expect(splitPointer?.kind === 'item' && splitPointer.disabled).toBe(false);
    expect(pasteItem?.kind === 'item' && pasteItem.disabled).toBe(true);
    expect(detachItem?.kind === 'item' && detachItem.disabled).toBe(false);
    expect(reverseItem?.kind === 'item' && reverseItem.disabled).toBe(true);
    expect(reverseItem?.kind === 'item' && Boolean(reverseItem.disabledReason)).toBe(true);
    expect(compoundItem?.kind === 'item' && compoundItem.disabled).toBe(true);

    // Menu B: Audio clip omits Transform & Effects, includes Waveform controls
    const audMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'audio-clip', clip: f.audioClip, track: f.aTrack, pointerTimeUs: 2_000_000 })
    );
    expect(findMenuItem(audMenu, 'clip.transform')).toBeUndefined();
    expect(findMenuItem(audMenu, 'audm.waveform')).toBeDefined();
    expect(findMenuItem(audMenu, 'audm.normalize')).toBeDefined();

    // Menu C: Image clip has Transform, no Audio submenu
    const imgMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'image-clip', clip: f.imageClip, track: f.v2Track, pointerTimeUs: 2_500_000 })
    );
    expect(findMenuItem(imgMenu, 'clip.transform')).toBeDefined();
    expect(findMenuItem(imgMenu, 'clip.audio')).toBeUndefined();

    // Menu D: Text clip has Text Editing & Layering
    const txtMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'text-clip', clip: f.textClip, track: f.tTrack, pointerTimeUs: 1_000_000 })
    );
    expect(findMenuItem(txtMenu, 'txt.edit')).toBeDefined();
    expect(findMenuItem(txtMenu, 'ov.layering')).toBeDefined();

    // Menu E: Multi-clip selection exposes batch alignment & reverse clip order
    const multiMenu = buildTimelineContextMenu(
      makeCommandContext(
        f.project,
        { kind: 'multi-clip', clip: f.videoClip, track: f.vTrack, pointerTimeUs: 1_000_000 },
        { selectedClipIds: [f.videoClip.id, f.videoNoAudioClip.id] }
      )
    );
    expect(findMenuItem(multiMenu, 'mul.alignStarts')).toBeDefined();
    expect(findMenuItem(multiMenu, 'mul.reverseOrder')).toBeDefined();

    // Menu F: Track header exposes track-type-appropriate controls
    const audioTrackMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'track-header', track: f.aTrack, pointerTimeUs: 0 })
    );
    expect(findMenuItem(audioTrackMenu, 'trk.solo')).toBeDefined();
    expect(findMenuItem(audioTrackMenu, 'trk.vis')).toBeUndefined();

    const videoTrackMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'track-header', track: f.vTrack, pointerTimeUs: 0 })
    );
    expect(findMenuItem(videoTrackMenu, 'trk.vis')).toBeDefined();
    expect(findMenuItem(videoTrackMenu, 'trk.solo')).toBeUndefined();

    // Menu G, H, I: Empty timeline, Ruler, Marker
    const emptyMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'empty-timeline', track: f.vTrack, pointerTimeUs: 4_000_000 })
    );
    expect(findMenuItem(emptyMenu, 'empc.fit')).toBeDefined();
    expect(findMenuItem(emptyMenu, 'emp.addMarker')).toBeDefined();

    const rulerMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'ruler', pointerTimeUs: 3_000_000 })
    );
    expect(findMenuItem(rulerMenu, 'rul.playFromHere')).toBeDefined();
    expect(findMenuItem(rulerMenu, 'rul.setIn')).toBeDefined();

    const markerMenu = buildTimelineContextMenu(
      makeCommandContext(f.project, { kind: 'marker', marker: f.project.markers[0]!, pointerTimeUs: 2_500_000 })
    );
    expect(findMenuItem(markerMenu, 'mrk.edit')).toBeDefined();
    expect(findMenuItem(markerMenu, 'mrk.deleteAll')).toBeDefined();
  });
});

describe('Timeline Commands, Clipboard, and Full Undo / Redo Verification', () => {
  let state: TimelineState;
  let history: HistoryEngine;
  let clipboard: TimelineClipboard;
  let vTrack: Track;
  let v2Track: Track;
  let aTrack: Track;
  let videoClip: Clip;
  let videoClip2: Clip;
  let audioClip: Clip;

  function applyCommand(label: string, fn: (cur: TimelineState) => TimelineState): void {
    const before = state;
    const after = fn(before);
    if (after === before) return;
    history.execute({
      id: `cmd_${Math.random()}`,
      label,
      timestamp: Date.now(),
      affectedIds: [],
      execute: () => {
        state = after;
      },
      undo: () => {
        state = before;
      },
      redo: () => {
        state = after;
      },
    });
  }

  beforeEach(() => {
    const f = buildFixtureProject();
    vTrack = f.vTrack;
    v2Track = f.v2Track;
    aTrack = f.aTrack;
    videoClip = f.videoClip;
    videoClip2 = f.videoNoAudioClip;
    audioClip = f.audioClip;
    state = {
      tracks: f.project.tracks,
      clips: f.project.clips,
      transitions: f.project.transitions,
      markers: f.project.markers,
    };
    history = new HistoryEngine();
    clipboard = new TimelineClipboard();
  });

  it('distinguishes Lift vs Ripple Delete with full Undo / Redo', () => {
    // Lift removes clip 1 WITHOUT moving clip 2
    applyCommand('Lift', (s) => removeClips(s, [videoClip.id], false));
    expect(state.clips.find((c) => c.id === videoClip.id)).toBeUndefined();
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(5_000_000);

    history.undo();
    expect(state.clips.find((c) => c.id === videoClip.id)).toBeDefined();

    // Ripple Delete removes clip 1 AND shifts clip 2 backward to close the 5s gap!
    applyCommand('Ripple Delete', (s) => removeClips(s, [videoClip.id], true));
    expect(state.clips.find((c) => c.id === videoClip.id)).toBeUndefined();
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(0);

    history.undo();
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(5_000_000);
    history.redo();
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(0);
  });

  it('executes Cut, Copy, and Paste preserving relative multi-clip timing, fresh IDs, and Undo/Redo', () => {
    clipboard.copyClips([videoClip, videoClip2]);
    expect(clipboard.getSnapshot().clipCount).toBe(2);

    applyCommand('Cut', (s) => removeClips(s, [videoClip.id], false));
    expect(state.clips.some((c) => c.id === videoClip.id)).toBe(false);

    const payload = clipboard.getCopiedClips();
    let pastedIds: readonly string[] = [];
    applyCommand('Paste', (s) => {
      const res = pasteClipsAtTime(s, payload, 12_000_000, vTrack.id, 'overwrite');
      pastedIds = res.createdClipIds ?? [];
      return res.state;
    });

    expect(pastedIds).toHaveLength(2);
    expect(pastedIds[0]).not.toBe(videoClip.id);
    const p1 = state.clips.find((c) => c.id === pastedIds[0])!;
    const p2 = state.clips.find((c) => c.id === pastedIds[1])!;
    expect(p1.timelineStartUs).toBe(12_000_000);
    expect(p2.timelineStartUs).toBe(17_000_000); // preserved 5s relative offset!

    // Incompatible track check: pasting video clips onto audio-only track falls back to compatible video track
    const fallbackRes = pasteClipsAtTime(state, payload, 25_000_000, aTrack.id, 'overwrite');
    const pastedFallback = fallbackRes.state.clips.find((c) => c.id === fallbackRes.createdClipIds![0])!;
    expect(pastedFallback.trackId).not.toBe(aTrack.id);

    history.undo();
    expect(state.clips.find((c) => c.id === pastedIds[0])).toBeUndefined();
    history.redo();
    expect(state.clips.find((c) => c.id === pastedIds[0])).toBeDefined();
  });

  it('splits, trims, moves between compatible tracks, and replaces media with Undo/Redo', () => {
    // Split at 2s
    applyCommand('Split', (s) => splitClipAtTime(s, videoClip.id, 2_000_000).state);
    const vTrackClips = state.clips.filter((c) => c.trackId === vTrack.id);
    expect(vTrackClips).toHaveLength(3);
    history.undo();
    expect(state.clips.filter((c) => c.trackId === vTrack.id)).toHaveLength(2);
    history.redo();
    expect(state.clips.filter((c) => c.trackId === vTrack.id)).toHaveLength(3);
    history.undo();

    // Trim Start & Trim End
    applyCommand('Trim Start', (s) => trimClipStart(s, videoClip.id, 1_000_000));
    expect(state.clips.find((c) => c.id === videoClip.id)?.timelineStartUs).toBe(1_000_000);
    expect(state.clips.find((c) => c.id === videoClip.id)?.sourceInUs).toBe(1_000_000);
    applyCommand('Trim End', (s) => trimClipEnd(s, videoClip.id, 3_500_000));
    expect(state.clips.find((c) => c.id === videoClip.id)?.durationUs).toBe(2_500_000);
    history.undo();
    expect(state.clips.find((c) => c.id === videoClip.id)?.durationUs).toBe(4_000_000);

    // Move to Track (compatible vs incompatible)
    applyCommand('Move to V2', (s) => moveClips(s, [videoClip.id], 0, v2Track.id));
    expect(state.clips.find((c) => c.id === videoClip.id)?.trackId).toBe(v2Track.id);
    // Attempting to move video clip onto audio track leaves it unchanged
    const badMove = moveClips(state, [videoClip.id], 0, aTrack.id);
    expect(badMove.clips.find((c) => c.id === videoClip.id)?.trackId).toBe(v2Track.id);

    // Replace Media with shorter asset clamps sourceOut/duration cleanly
    const shortAsset: MediaAsset = {
      id: 'ast_short',
      projectId: 'prj_test',
      label: 'Short.mp4',
      category: 'video',
      status: 'ready',
      storageKey: 'ks',
      storageBackend: 'indexeddb',
      isDemoAsset: false,
      posterDataUrl: null,
      posterTimeUs: 0,
      hasWaveform: false,
      errorMessage: null,
      importedAt: new Date().toISOString(),
      metadata: {
        fileName: 'Short.mp4',
        fileSize: 1000,
        mimeType: 'video/mp4',
        containerFormat: 'mp4',
        durationUs: 1_500_000,
        width: 1280,
        height: 720,
        frameRate: 30,
        videoCodec: 'avc1',
        audioCodec: null,
        audioSampleRate: null,
        audioChannels: null,
        hasVideo: true,
        hasAudio: false,
      },
    };
    applyCommand('Replace Media', (s) => replaceClipMedia(s, videoClip.id, shortAsset));
    const replaced = state.clips.find((c) => c.id === videoClip.id)!;
    expect(replaced.assetId).toBe('ast_short');
    expect(replaced.durationUs).toBe(1_500_000);
    history.undo();
    expect(state.clips.find((c) => c.id === videoClip.id)?.assetId).toBe('ast_vid');
  });

  it('detaches audio into linked audio clip, links/unlinks clips, and copies/pastes attributes & keyframes', () => {
    const f = buildFixtureProject();

    // Detach Audio
    let detachedId: string | null = null;
    applyCommand('Detach Audio', (s) => {
      const res = detachAudioFromClip(s, videoClip.id, f.project.assets);
      detachedId = res.createdClipIds?.[0] ?? null;
      return res.state;
    });
    expect(detachedId).toBeTruthy();
    const updatedVid = state.clips.find((c) => c.id === videoClip.id)!;
    const newAud = state.clips.find((c) => c.id === detachedId)!;
    expect(updatedVid.audio.muted).toBe(true);
    expect(newAud.kind).toBe('audio');
    expect(newAud.assetId).toBe(videoClip.assetId); // shared asset ref, no duplicated blob!
    expect(newAud.timelineStartUs).toBe(videoClip.timelineStartUs);
    expect(newAud.sourceInUs).toBe(videoClip.sourceInUs);
    expect(newAud.linkedGroupId).toBeTruthy();
    expect(newAud.linkedGroupId).toBe(updatedVid.linkedGroupId);

    // Unlink & Re-link
    applyCommand('Unlink', (s) => unlinkClips(s, [videoClip.id, newAud.id]).state);
    expect(state.clips.find((c) => c.id === videoClip.id)?.linkedGroupId).toBeNull();
    applyCommand('Link', (s) => linkClips(s, [videoClip.id, videoClip2.id]).state);
    expect(state.clips.find((c) => c.id === videoClip.id)?.linkedGroupId).toBe(
      state.clips.find((c) => c.id === videoClip2.id)?.linkedGroupId
    );

    // Copy & Paste Attributes selectively without touching destination media or timelineStartUs
    const styledSource: Clip = {
      ...videoClip,
      transform: { ...DEFAULT_TRANSFORM, rotation: 90, opacity: 0.5 },
      effects: [createEffectInstance('grayscale')],
      keyframes: [
        { id: 'kf1', clipId: videoClip.id, property: 'opacity', timeUs: 500_000, value: 0.25, interpolation: 'linear' },
      ],
    };
    clipboard.copyAttributes(styledSource);
    const attrs = clipboard.getCopiedAttributes()!;
    applyCommand('Paste Attributes', (s) =>
      pasteAttributesToClips(s, [videoClip2.id], attrs, {
        transform: true,
        opacity: true,
        effects: true,
        audio: false,
        speed: false,
        keyframes: false,
      }).state
    );
    const targetAfter = state.clips.find((c) => c.id === videoClip2.id)!;
    expect(targetAfter.transform.rotation).toBe(90);
    expect(targetAfter.transform.opacity).toBe(0.5);
    expect(targetAfter.effects).toHaveLength(1);
    expect(targetAfter.assetId).toBe('ast_vid_silent'); // preserved!
    expect(targetAfter.timelineStartUs).toBe(5_000_000); // preserved!

    // Copy / Paste Keyframes
    clipboard.copyKeyframes(styledSource.keyframes);
    applyCommand('Paste Keyframes', (s) =>
      pasteKeyframesToClip(s, videoClip2.id, clipboard.getCopiedKeyframes()).state
    );
    expect(state.clips.find((c) => c.id === videoClip2.id)?.keyframes).toHaveLength(1);
    history.undo();
    expect(state.clips.find((c) => c.id === videoClip2.id)?.keyframes).toHaveLength(0);
  });

  it('handles Gaps, Batch Arrangement (Reverse/Align/Distribute), Layering, Markers, and Track Delete/Lock with Undo/Redo', () => {
    // Create & Delete Gap
    applyCommand('Create Gap', (s) => insertGapAtTime(s, vTrack.id, 5_000_000, 2_000_000).state);
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(7_000_000);
    applyCommand('Delete Gap', (s) => deleteGapAtTime(s, vTrack.id, 5_500_000).state);
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(5_000_000);

    // Reverse Clip Order
    applyCommand('Reverse Order', (s) => reverseClipOrder(s, [videoClip.id, videoClip2.id]).state);
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(0);
    expect(state.clips.find((c) => c.id === videoClip.id)?.timelineStartUs).toBe(4_000_000);
    history.undo();
    expect(state.clips.find((c) => c.id === videoClip.id)?.timelineStartUs).toBe(0);

    // Align Starts & Align Ends & Distribute Evenly
    applyCommand('Align Starts', (s) => alignClipStarts(s, [videoClip.id, audioClip.id]).state);
    expect(state.clips.find((c) => c.id === audioClip.id)?.timelineStartUs).toBe(0);
    applyCommand('Align Ends', (s) => alignClipEnds(s, [videoClip.id, audioClip.id]).state);
    expect(state.clips.find((c) => c.id === audioClip.id)?.timelineStartUs).toBe(1_000_000);

    // Remove Empty Gaps
    applyCommand('Move clip2 right', (s) => moveClips(s, [videoClip2.id], 3_000_000));
    applyCommand('Remove Empty Gaps', (s) => removeEmptyGapsOnTrack(s, vTrack.id).state);
    expect(state.clips.find((c) => c.id === videoClip2.id)?.timelineStartUs).toBe(5_000_000);

    // Distribute Evenly across 3 clips
    const distRes = distributeClipsEvenly(state, [videoClip.id, audioClip.id, videoClip2.id]);
    expect(distRes.state.clips.length).toBe(state.clips.length);

    // Edit Point & Marker Navigation helpers
    expect(findNextEditPoint(state.clips, 0)).toBe(1_000_000);
    expect(findPreviousEditPoint(state.clips, 5_000_000)).toBe(3_000_000);
    expect(findNextMarker(state.markers, 0)?.id).toBe('mrk_1');
    expect(findPreviousMarker(state.markers, 5_000_000)?.id).toBe('mrk_1');

    // Marker update & duplicate
    applyCommand('Update Marker', (s) => updateMarker(s, 'mrk_1', { label: 'Chorus', color: '#3b82f6' }));
    expect(state.markers[0]?.label).toBe('Chorus');
    applyCommand('Duplicate Marker', (s) => duplicateMarker(s, 'mrk_1'));
    expect(state.markers).toHaveLength(2);
    history.undo();
    expect(state.markers).toHaveLength(1);

    // Track lock prevents deleting clip on locked track
    applyCommand('Lock V1', (s) => updateTrack(s, vTrack.id, { locked: true }));
    const blockedRemove = removeClips(state, [videoClip.id], false);
    expect(blockedRemove.clips.some((c) => c.id === videoClip.id)).toBe(true);
    applyCommand('Unlock V1', (s) => updateTrack(s, vTrack.id, { locked: false }));

    // Insert Track Above, Duplicate Track, Layering, and Delete Track migrating clips
    applyCommand('Insert Track', (s) => insertTrackAt(s, { type: 'video', index: 0 }).state);
    expect(state.tracks).toHaveLength(6);
    const dupRes = duplicateTrack(state, vTrack.id, true);
    expect(dupRes.state.tracks).toHaveLength(7);

    // Bring clip layer forward/back
    const layered = bringClipLayer(state, videoClip.id, 'front');
    expect(layered.state.clips.find((c) => c.id === videoClip.id)).toBeDefined();

    // Delete Track migrating clips to v2Track
    applyCommand('Delete V1 migrating clips', (s) => deleteTrackWithOptions(s, vTrack.id, v2Track.id).state);
    expect(state.tracks.some((t) => t.id === vTrack.id)).toBe(false);
    expect(state.clips.find((c) => c.id === videoClip.id)?.trackId).toBe(v2Track.id);
    history.undo();
    expect(state.tracks.some((t) => t.id === vTrack.id)).toBe(true);
    expect(state.clips.find((c) => c.id === videoClip.id)?.trackId).toBe(vTrack.id);
  });
});
