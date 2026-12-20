import { create } from 'zustand';
import type {
  AnimatableProperty,
  BrowserCapabilityReport,
  Clip,
  ClipAudioSettings,
  CubicBezierHandles,
  EditInsertMode,
  EditTool,
  EffectType,
  GraphicOverlayConfig,
  InterpolationMode,
  Keyframe,
  MediaAsset,
  Microseconds,
  PreviewQuality,
  ProjectDocument,
  ProjectSettings,
  ProjectSummary,
  TextOverlayConfig,
  Track,
  TrackType,
  TransformProperties,
  Transition,
  TransitionType,
} from '@shared/types';
import { clamp, createId } from '@shared/utils';
import { removeKeyframe, updateKeyframe, upsertKeyframe } from '@core/animation';
import { AudioEngine } from '@core/audio';
import { CompositionRenderer } from '@core/composition';
import { createEffectInstance, getEffectDefinition, resetEffectParams, validateEffectParam } from '@core/effects';
import { createPatchCommand, HistoryEngine, type HistorySnapshot } from '@core/history';
import { PlaybackClock, type PlaybackClockState } from '@core/playback';
import { computeProjectDurationUs, createEmptyProject } from '@core/project';
import {
  DEFAULT_PASTE_ATTRIBUTES_MASK,
  TimelineClipboard,
  type PasteAttributesMask,
  type TimelineClipboardSnapshot,
} from '@core/clipboard';
import {
  addClipToTimeline,
  addTrack as tlAddTrack,
  alignClipEnds as tlAlignClipEnds,
  alignClipStarts as tlAlignClipStarts,
  bringClipLayer as tlBringClipLayer,
  changeClipSpeed as tlChangeClipSpeed,
  computeNormalizedAudioGain,
  createClipFromAsset,
  createGraphicClip,
  createTextClip,
  deleteGapAtTime as tlDeleteGapAtTime,
  deleteTrack as tlDeleteTrack,
  deleteTrackWithOptions as tlDeleteTrackWithOptions,
  detachAudioFromClip as tlDetachAudioFromClip,
  distributeClipsEvenly as tlDistributeClipsEvenly,
  duplicateClips as tlDuplicateClips,
  duplicateMarker as tlDuplicateMarker,
  duplicateTrack as tlDuplicateTrack,
  findAdjacentClipForTransition,
  getLinkedClipIds,
  insertGapAtTime as tlInsertGapAtTime,
  insertTrackAt as tlInsertTrackAt,
  isTrackCompatibleWithClip,
  linkClips as tlLinkClips,
  moveClips as tlMoveClips,
  pasteAttributesToClips as tlPasteAttributesToClips,
  pasteClipsAtTime as tlPasteClipsAtTime,
  pasteKeyframesToClip as tlPasteKeyframesToClip,
  removeClips as tlRemoveClips,
  removeEmptyGapsOnTrack as tlRemoveEmptyGapsOnTrack,
  reorderTracks as tlReorderTracks,
  replaceClipMedia as tlReplaceClipMedia,
  reverseClipOrder as tlReverseClipOrder,
  setClipCustomDuration as tlSetClipCustomDuration,
  splitClipAtTime,
  trimClipEnd as tlTrimClipEnd,
  trimClipStart as tlTrimClipStart,
  unlinkClips as tlUnlinkClips,
  updateMarker as tlUpdateMarker,
  updateTrack as tlUpdateTrack,
  type TimelineState,
} from '@core/timeline';
import { createTransition } from '@core/transitions';
import { detectBrowserCapabilities } from '@media/capabilities';
import { MediaFrameProvider } from '@media/decoding';
import { generateDemoProject } from '@media/demo/demoProjectGenerator';
import { importMediaAsset, relinkMediaAsset } from '@media/import';
import {
  deleteAssetBlob,
  deleteProject as storageDeleteProject,
  getStorageStatus,
  listProjects,
  loadAssetBlob,
  loadProject,
  saveProject,
  type StorageQuotaInfo,
} from '@media/storage';
import { generateWaveformForBlob, getCachedWaveform } from '@media/waveform';
import { loadOrGenerateThumbnails } from '@media/thumbnails';

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

export interface WorkspaceLayout {
  readonly mediaWidth: number;
  readonly inspectorWidth: number;
  readonly timelineHeight: number;
  readonly mediaCollapsed: boolean;
  readonly inspectorCollapsed: boolean;
  readonly graphEditorOpen: boolean;
}

export const DEFAULT_LAYOUT: WorkspaceLayout = {
  mediaWidth: 280,
  inspectorWidth: 320,
  timelineHeight: 300,
  mediaCollapsed: false,
  inspectorCollapsed: false,
  graphEditorOpen: false,
};

const LAYOUT_STORAGE_KEY = 'frameforge.workspace.layout.v1';
const SHORTCUTS_STORAGE_KEY = 'frameforge.shortcuts.v1';

function loadSavedLayout(): WorkspaceLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayout>;
    return {
      mediaWidth: clamp(parsed.mediaWidth ?? DEFAULT_LAYOUT.mediaWidth, 200, 480),
      inspectorWidth: clamp(parsed.inspectorWidth ?? DEFAULT_LAYOUT.inspectorWidth, 240, 520),
      timelineHeight: clamp(parsed.timelineHeight ?? DEFAULT_LAYOUT.timelineHeight, 180, 560),
      mediaCollapsed: Boolean(parsed.mediaCollapsed),
      inspectorCollapsed: Boolean(parsed.inspectorCollapsed),
      graphEditorOpen: Boolean(parsed.graphEditorOpen),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function loadSavedShortcuts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SHORTCUTS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export interface ToastNotice {
  readonly id: string;
  readonly level: 'info' | 'success' | 'warning' | 'error';
  readonly message: string;
}

// Singleton media/editing engines decoupled from React component lifecycle
export const editorHistory = new HistoryEngine({ maxDepth: 200, coalesceWindowMs: 550 });
export const editorClipboard = new TimelineClipboard();
export const editorPlaybackClock = new PlaybackClock();
export const editorAudioEngine = new AudioEngine();
export const editorFrameProvider = new MediaFrameProvider();
export const editorCompositionRenderer = new CompositionRenderer();

export type InspectorTabId = 'properties' | 'effects' | 'audio' | 'transitions';

export type ContextDialogState =
  | null
  | { readonly kind: 'rename-clip'; readonly clipId: string }
  | { readonly kind: 'rename-track'; readonly trackId: string }
  | { readonly kind: 'custom-speed'; readonly clipId: string }
  | { readonly kind: 'custom-duration'; readonly clipId: string }
  | { readonly kind: 'create-gap'; readonly trackId: string | null; readonly timeUs: Microseconds }
  | { readonly kind: 'edit-marker'; readonly markerId: string }
  | { readonly kind: 'paste-attributes'; readonly clipIds: readonly string[] }
  | { readonly kind: 'replace-media'; readonly clipId: string }
  | { readonly kind: 'delete-track-confirm'; readonly trackId: string }
  | { readonly kind: 'delete-all-markers-confirm' }
  | { readonly kind: 'clip-metadata'; readonly clipId: string }
  | { readonly kind: 'track-properties'; readonly trackId: string }
  | { readonly kind: 'edit-transition-duration'; readonly transitionId: string }
  | { readonly kind: 'adjust-volume'; readonly clipIds: readonly string[] };

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

interface EditorStoreState {
  // Project Hub & Active Project
  projects: ProjectSummary[];
  project: ProjectDocument | null;
  loadingProject: boolean;
  demoGeneratingMessage: string | null;
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  saveError: string | null;
  renderRevision: number;

  // History & Clipboard
  history: HistorySnapshot;
  clipboard: TimelineClipboardSnapshot;
  inspectorTab: InspectorTabId;
  activeContextDialog: ContextDialogState;
  timelineScrollRequestUs: Microseconds | null;

  // Playback & Transport
  playback: PlaybackClockState;
  previewQuality: PreviewQuality;
  masterVolume: number;
  masterMuted: boolean;

  // Selection & Editing Tools
  selectedClipIds: string[];
  selectedTransitionId: string | null;
  selectedAssetId: string | null;
  activeTool: EditTool;
  editInsertMode: EditInsertMode;
  pixelsPerSecond: number;
  precisionMode: boolean;

  // Modals & Diagnostics
  activeModal: null | 'export' | 'settings' | 'shortcuts' | 'projectSettings';
  capabilities: BrowserCapabilityReport | null;
  storageInfo: StorageQuotaInfo | null;
  layout: WorkspaceLayout;
  customShortcuts: Record<string, string>;
  toasts: ToastNotice[];
  importingCount: number;

  // Lifecycle & Project Actions
  refreshProjectsList: () => Promise<void>;
  refreshDiagnostics: (force?: boolean) => Promise<void>;
  createAndOpenProject: (params: {
    name: string;
    description?: string;
    width?: number;
    height?: number;
    frameRate?: { numerator: number; denominator: number };
  }) => Promise<ProjectDocument>;
  openProjectById: (projectId: string) => Promise<ProjectDocument | null>;
  closeActiveProject: () => void;
  duplicateProject: (projectId: string) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  openOrCreateDemoProject: (forceReset?: boolean) => Promise<ProjectDocument>;
  renameActiveProject: (name: string) => void;
  updateActiveProjectSettings: (patch: Partial<ProjectSettings>) => void;
  updatePreferences: (patch: Partial<ProjectDocument['preferences']>) => void;
  saveActiveProject: (createBackup?: boolean) => Promise<void>;
  restoreProjectSnapshot: (project: ProjectDocument) => Promise<void>;

  // Media Library
  importMediaFiles: (files: FileList | File[]) => Promise<MediaAsset[]>;
  renameAsset: (assetId: string, label: string) => void;
  removeAsset: (assetId: string) => Promise<void>;
  relinkAsset: (assetId: string, file: File) => Promise<void>;

  // Track Operations
  addTrack: (type: TrackType, name?: string) => void;
  insertTrackAt: (type: TrackType, index: number, name?: string) => void;
  duplicateTrack: (trackId: string, includeClips?: boolean) => void;
  deleteTrack: (trackId: string) => void;
  deleteTrackWithOptions: (trackId: string, moveClipsToTrackId?: string) => void;
  reorderTracks: (fromIndex: number, toIndex: number) => void;
  updateTrack: (
    trackId: string,
    patch: Partial<Pick<Track, 'name' | 'visible' | 'muted' | 'locked' | 'solo' | 'height' | 'volume' | 'pan' | 'colorTag'>>
  ) => void;
  removeEmptyGapsOnTrack: (trackId: string) => void;
  deleteAllClipsOnTrack: (trackId: string) => void;

  // Clipboard & Batch Operations
  cutClips: (clipIds: string[]) => void;
  copyClips: (clipIds: string[]) => void;
  pasteClips: (atTimeUs?: Microseconds, preferredTrackId?: string | null) => void;
  copyClipAttributes: (clipId: string) => void;
  pasteClipAttributes: (clipIds: string[], mask?: PasteAttributesMask) => void;
  copyClipKeyframes: (clipId: string) => void;
  pasteClipKeyframes: (clipId: string) => void;
  clearClipKeyframes: (clipId: string, property?: AnimatableProperty) => void;
  insertGapAtTime: (trackId: string | null, atTimeUs: Microseconds, gapDurationUs: Microseconds) => void;
  deleteGapAtTime: (trackId: string, atTimeUs: Microseconds) => void;
  reverseClipOrder: (clipIds: string[]) => void;
  alignClipStarts: (clipIds: string[]) => void;
  alignClipEnds: (clipIds: string[]) => void;
  distributeClipsEvenly: (clipIds: string[]) => void;
  detachAudio: (clipId: string) => void;
  linkClips: (clipIds: string[]) => void;
  unlinkClips: (clipIds: string[]) => void;
  selectLinkedClips: (clipId: string) => void;
  bringClipLayer: (clipId: string, direction: 'forward' | 'backward' | 'front' | 'back') => void;
  setClipCustomDuration: (clipId: string, durationUs: Microseconds) => void;
  batchUpdateClipFields: (
    clipIds: string[],
    patch: Partial<Pick<Clip, 'visible' | 'locked' | 'colorTag' | 'showWaveform' | 'waveformScale'>>
  ) => void;
  batchUpdateClipAudio: (clipIds: string[], patch: Partial<ClipAudioSettings>) => void;
  batchAddEffect: (clipIds: string[], type: EffectType) => void;
  batchSetEffectsEnabled: (clipIds: string[], enabled: boolean) => void;
  batchClearEffects: (clipIds: string[]) => void;
  batchResetEffects: (clipIds: string[]) => void;
  normalizeClipAudio: (clipId: string) => Promise<void>;
  regenerateAssetWaveform: (assetId: string) => Promise<void>;

  // Clip Operations
  addAssetToTimeline: (assetId: string, trackId?: string, startUs?: Microseconds) => void;
  addTextClipToTimeline: (config?: Partial<TextOverlayConfig>, pos?: { x?: number; y?: number }, name?: string) => void;
  addGraphicClipToTimeline: (config?: Partial<GraphicOverlayConfig>, name?: string) => void;
  removeClips: (clipIds: string[], ripple?: boolean) => void;
  moveClips: (clipIds: string[], deltaUs: Microseconds, targetTrackId?: string) => void;
  trimClipStart: (clipId: string, newStartUs: Microseconds, ripple?: boolean) => void;
  trimClipEnd: (clipId: string, newEndUs: Microseconds, ripple?: boolean) => void;
  splitClipsAtTime: (timeUs?: Microseconds, targetClipIds?: string[]) => void;
  duplicateSelectedClips: (explicitIds?: string[]) => void;
  changeClipSpeed: (clipId: string, playbackRate: number) => void;
  replaceClipMedia: (clipId: string, newAssetId: string) => void;
  updateClipFields: (
    clipId: string,
    patch: Partial<Pick<Clip, 'name' | 'visible' | 'locked' | 'colorTag' | 'showWaveform' | 'waveformScale'>>
  ) => void;
  updateClipTransform: (clipId: string, patch: Partial<TransformProperties>, coalesceKey?: string) => void;
  updateClipAudio: (clipId: string, patch: Partial<ClipAudioSettings>, coalesceKey?: string) => void;
  updateClipText: (clipId: string, patch: Partial<TextOverlayConfig>, coalesceKey?: string) => void;
  updateClipGraphic: (clipId: string, patch: Partial<GraphicOverlayConfig>, coalesceKey?: string) => void;

  // Effects
  addEffect: (clipId: string, type: EffectType) => void;
  removeEffect: (clipId: string, effectId: string) => void;
  reorderEffects: (clipId: string, fromIdx: number, toIdx: number) => void;
  toggleEffect: (clipId: string, effectId: string) => void;
  updateEffectParam: (clipId: string, effectId: string, paramKey: string, value: number | boolean) => void;
  resetEffect: (clipId: string, effectId: string) => void;

  // Transitions
  addTransitionForClip: (clipId: string, type: TransitionType, mode?: 'between' | 'in' | 'out') => void;
  updateTransition: (transitionId: string, patch: Partial<Pick<Transition, 'type' | 'durationUs' | 'softness'>>) => void;
  removeTransition: (transitionId: string) => void;

  // Keyframes
  upsertKeyframe: (params: {
    clipId: string;
    property: AnimatableProperty;
    timeUs: Microseconds;
    value: number;
    interpolation?: InterpolationMode;
    bezier?: CubicBezierHandles;
  }) => void;
  removeKeyframe: (clipId: string, keyframeId: string) => void;
  updateKeyframe: (
    clipId: string,
    keyframeId: string,
    patch: Partial<Pick<Keyframe, 'timeUs' | 'value' | 'interpolation' | 'bezier'>>
  ) => void;

  // Markers
  addMarkerAtPlayhead: (label?: string) => void;
  addMarkerAtTime: (timeUs: Microseconds, label?: string, color?: string) => void;
  updateMarker: (
    markerId: string,
    patch: Partial<Pick<ProjectDocument['markers'][number], 'label' | 'color' | 'description' | 'timeUs'>>
  ) => void;
  duplicateMarker: (markerId: string) => void;
  removeMarker: (markerId: string) => void;
  clearAllMarkers: () => void;

  // History
  undo: () => void;
  redo: () => void;

  // Playback & Transport
  play: (rate?: number) => void;
  pause: () => void;
  togglePlay: () => void;
  stop: () => void;
  seek: (timeUs: Microseconds) => void;
  stepFrames: (delta: number) => void;
  shuttle: (dir: 'reverse' | 'stop' | 'forward') => void;
  setLoop: (loop: boolean) => void;
  setInPoint: (timeUs: Microseconds | null) => void;
  setOutPoint: (timeUs: Microseconds | null) => void;
  setPreviewQuality: (quality: PreviewQuality) => void;
  setMasterVolume: (vol: number) => void;
  setMasterMuted: (muted: boolean) => void;

  // UI & Layout
  setSelectedClipIds: (ids: string[]) => void;
  selectTransition: (id: string | null) => void;
  setSelectedAssetId: (id: string | null) => void;
  setActiveTool: (tool: EditTool) => void;
  setEditInsertMode: (mode: EditInsertMode) => void;
  setPixelsPerSecond: (pps: number) => void;
  setPrecisionMode: (precision: boolean) => void;
  setActiveModal: (modal: EditorStoreState['activeModal']) => void;
  setInspectorTab: (tab: InspectorTabId) => void;
  openInspectorForClip: (clipId: string, tab: InspectorTabId) => void;
  setActiveContextDialog: (dialog: ContextDialogState) => void;
  requestScrollToTimeUs: (timeUs: Microseconds | null) => void;
  updateLayout: (patch: Partial<WorkspaceLayout>) => void;
  resetLayout: () => void;
  setCustomShortcut: (actionId: string, combo: string) => void;
  resetShortcuts: () => void;
  pushToast: (level: ToastNotice['level'], message: string) => void;
  dismissToast: (id: string) => void;
}

export const useEditorStore = create<EditorStoreState>((set, get) => {
  // Wire history & playback engine listeners once
  editorHistory.subscribe((history) => {
    set({ history });
  });

  editorPlaybackClock.subscribe((playback) => {
    set({ playback });
    if (!playback.isPlaying) {
      editorAudioEngine.stopAll();
      editorFrameProvider.pauseAllVideos();
    }
  });

  const scheduleAutosave = () => {
    const project = get().project;
    if (!project) return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    const delay = project.preferences.autosaveIntervalMs || 4000;
    autosaveTimer = setTimeout(() => {
      void get().saveActiveProject(false);
    }, delay);
  };

  const applyProjectMutation = (
    label: string,
    affectedIds: string[],
    transform: (current: ProjectDocument) => ProjectDocument,
    coalesceKey?: string
  ) => {
    const before = get().project;
    if (!before) return;
    const after = transform(before);
    if (after === before) return;

    const commit = (doc: ProjectDocument) => {
      const dur = computeProjectDurationUs(doc);
      editorPlaybackClock.configure({
        durationUs: dur,
        frameRate: doc.settings.frameRate,
      });
      editorFrameProvider.syncAssets(doc.assets);
      set((s) => ({
        project: { ...doc, updatedAt: new Date().toISOString() },
        saveStatus: 'unsaved',
        renderRevision: s.renderRevision + 1,
      }));
      scheduleAutosave();
    };

    editorHistory.execute(
      createPatchCommand({
        label,
        affectedIds,
        coalesceKey,
        before,
        after,
        apply: commit,
      })
    );
  };

  const applyTimelineMutation = (
    label: string,
    affectedIds: string[],
    fn: (tl: TimelineState) => TimelineState,
    coalesceKey?: string
  ) => {
    applyProjectMutation(
      label,
      affectedIds,
      (cur) => {
        const nextTl = fn({
          tracks: cur.tracks,
          clips: cur.clips,
          transitions: cur.transitions,
          markers: cur.markers,
        });
        if (
          nextTl.tracks === cur.tracks &&
          nextTl.clips === cur.clips &&
          nextTl.transitions === cur.transitions &&
          nextTl.markers === cur.markers
        ) {
          return cur;
        }
        return {
          ...cur,
          tracks: nextTl.tracks,
          clips: nextTl.clips,
          transitions: nextTl.transitions,
          markers: nextTl.markers,
        };
      },
      coalesceKey
    );
  };

  const hydrateProjectCaches = async (doc: ProjectDocument) => {
    editorFrameProvider.syncAssets(doc.assets);
    // Warm thumbnail & waveform caches asynchronously without blocking UI
    for (const asset of doc.assets) {
      if (asset.status !== 'ready') continue;
      if (asset.hasWaveform) {
        void getCachedWaveform(asset.id);
      }
      if (asset.category === 'video' || asset.category === 'image') {
        void (async () => {
          const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
          if (blob) {
            await loadOrGenerateThumbnails({
              assetId: asset.id,
              blob,
              category: asset.category === 'image' ? 'image' : 'video',
              durationUs: asset.metadata.durationUs,
            });
            set((s) => ({ renderRevision: s.renderRevision + 1 }));
          }
        })();
      }
    }
  };

  return {
    projects: [],
    project: null,
    loadingProject: false,
    demoGeneratingMessage: null,
    saveStatus: 'saved',
    lastSavedAt: null,
    saveError: null,
    renderRevision: 0,
    history: editorHistory.getSnapshot(),
    clipboard: editorClipboard.getSnapshot(),
    inspectorTab: 'properties',
    activeContextDialog: null,
    timelineScrollRequestUs: null,
    playback: editorPlaybackClock.getState(),
    previewQuality: 'half',
    masterVolume: 1,
    masterMuted: false,
    selectedClipIds: [],
    selectedTransitionId: null,
    selectedAssetId: null,
    activeTool: 'select',
    editInsertMode: 'overwrite',
    pixelsPerSecond: 100,
    precisionMode: false,
    activeModal: null,
    capabilities: null,
    storageInfo: null,
    layout: loadSavedLayout(),
    customShortcuts: loadSavedShortcuts(),
    toasts: [],
    importingCount: 0,

    refreshProjectsList: async () => {
      const projects = await listProjects().catch(() => []);
      set({ projects });
    },

    refreshDiagnostics: async (force = false) => {
      const [capabilities, storageInfo] = await Promise.all([
        detectBrowserCapabilities(force),
        getStorageStatus(),
      ]);
      set({ capabilities, storageInfo });
    },

    createAndOpenProject: async (params) => {
      const doc = createEmptyProject(params);
      await saveProject(doc, true);
      editorHistory.clear();
      editorPlaybackClock.stop();
      editorPlaybackClock.configure({ durationUs: 0, frameRate: doc.settings.frameRate, inPointUs: null, outPointUs: null });
      editorFrameProvider.reset();
      editorFrameProvider.syncAssets(doc.assets);
      set({
        project: doc,
        saveStatus: 'saved',
        lastSavedAt: doc.updatedAt,
        selectedClipIds: [],
        selectedTransitionId: null,
        selectedAssetId: null,
        previewQuality: doc.preferences.previewQuality,
      });
      await get().refreshProjectsList();
      return doc;
    },

    openProjectById: async (projectId) => {
      set({ loadingProject: true });
      try {
        const loaded = await loadProject(projectId);
        if (!loaded) {
          set({ loadingProject: false });
          return null;
        }
        // Verify asset binary availability so missing assets are surfaced explicitly
        const verifiedAssets: MediaAsset[] = [];
        let missingCount = 0;
        for (const asset of loaded.assets) {
          const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
          if (blob) {
            verifiedAssets.push({ ...asset, status: 'ready', errorMessage: null });
          } else {
            missingCount += 1;
            verifiedAssets.push({
              ...asset,
              status: 'missing',
              errorMessage: 'Media binary missing from local storage. Click Relink to restore.',
            });
          }
        }
        const doc: ProjectDocument = { ...loaded, assets: verifiedAssets };

        editorHistory.clear();
        editorPlaybackClock.stop();
        editorAudioEngine.stopAll();
        editorFrameProvider.reset();
        editorFrameProvider.syncAssets(doc.assets);
        editorPlaybackClock.configure({
          durationUs: computeProjectDurationUs(doc),
          frameRate: doc.settings.frameRate,
          inPointUs: null,
          outPointUs: null,
        });

        set({
          project: doc,
          loadingProject: false,
          saveStatus: 'saved',
          lastSavedAt: doc.updatedAt,
          selectedClipIds: [],
          selectedTransitionId: null,
          selectedAssetId: null,
          previewQuality: doc.preferences.previewQuality,
          renderRevision: get().renderRevision + 1,
        });

        void hydrateProjectCaches(doc);
        if (missingCount > 0) {
          get().pushToast('warning', `${missingCount} media asset(s) missing. Use Relink in Media Library.`);
        }
        return doc;
      } catch (err) {
        set({ loadingProject: false });
        get().pushToast('error', err instanceof Error ? err.message : 'Failed to open project.');
        return null;
      }
    },

    closeActiveProject: () => {
      if (autosaveTimer) clearTimeout(autosaveTimer);
      editorPlaybackClock.stop();
      editorAudioEngine.stopAll();
      editorFrameProvider.pauseAllVideos();
      editorHistory.clear();
      set({
        project: null,
        selectedClipIds: [],
        selectedTransitionId: null,
        selectedAssetId: null,
      });
    },

    duplicateProject: async (projectId) => {
      const original = await loadProject(projectId);
      if (!original) return;
      const now = new Date().toISOString();
      const copy: ProjectDocument = {
        ...original,
        id: createId('prj'),
        name: `${original.name} (Copy)`,
        createdAt: now,
        updatedAt: now,
        isDemoProject: false,
      };
      await saveProject(copy, true);
      await get().refreshProjectsList();
      get().pushToast('success', `Duplicated "${original.name}".`);
    },

    deleteProject: async (projectId) => {
      await storageDeleteProject(projectId);
      if (get().project?.id === projectId) {
        get().closeActiveProject();
      }
      await get().refreshProjectsList();
      get().pushToast('info', 'Project deleted.');
    },

    openOrCreateDemoProject: async (forceReset = false) => {
      const list = await listProjects();
      const existingDemo = list.find((p) => p.isDemoProject);
      if (existingDemo && !forceReset) {
        const opened = await get().openProjectById(existingDemo.id);
        if (opened) return opened;
      }
      if (existingDemo && forceReset) {
        await storageDeleteProject(existingDemo.id);
      }

      set({ demoGeneratingMessage: 'Preparing demonstration media…', loadingProject: true });
      try {
        const demo = await generateDemoProject((msg) => set({ demoGeneratingMessage: msg }));
        await get().refreshProjectsList();
        const opened = await get().openProjectById(demo.id);
        set({ demoGeneratingMessage: null, loadingProject: false });
        get().pushToast('success', 'Demo project "THE LAST TRANSMISSION" is ready.');
        return opened ?? demo;
      } catch (err) {
        set({ demoGeneratingMessage: null, loadingProject: false });
        get().pushToast('error', err instanceof Error ? err.message : 'Failed to create demo project.');
        throw err;
      }
    },

    renameActiveProject: (name) => {
      const clean = name.trim();
      if (!clean) return;
      applyProjectMutation('Rename Project', ['project'], (cur) => ({ ...cur, name: clean }));
    },

    updateActiveProjectSettings: (patch) => {
      applyProjectMutation('Update Project Settings', ['project'], (cur) => ({
        ...cur,
        settings: { ...cur.settings, ...patch },
      }));
    },

    updatePreferences: (patch) => {
      const cur = get().project;
      if (!cur) return;
      const next: ProjectDocument = {
        ...cur,
        preferences: { ...cur.preferences, ...patch },
      };
      set({
        project: next,
        previewQuality: next.preferences.previewQuality,
        saveStatus: 'unsaved',
      });
      scheduleAutosave();
    },

    saveActiveProject: async (createBackup = true) => {
      const cur = get().project;
      if (!cur) return;
      if (autosaveTimer) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      set({ saveStatus: 'saving', saveError: null });
      try {
        await saveProject(cur, createBackup);
        const now = new Date().toISOString();
        set({ saveStatus: 'saved', lastSavedAt: now });
        await get().refreshProjectsList();
        const storageInfo = await getStorageStatus();
        set({ storageInfo });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save project.';
        set({ saveStatus: 'error', saveError: msg });
        get().pushToast('error', msg);
      }
    },

    restoreProjectSnapshot: async (restored) => {
      await saveProject(restored, true);
      await get().openProjectById(restored.id);
      get().pushToast('success', `Restored project "${restored.name}".`);
    },

    importMediaFiles: async (fileList) => {
      const project = get().project;
      if (!project) return [];
      const files = Array.from(fileList);
      if (files.length === 0) return [];

      set((s) => ({ importingCount: s.importingCount + files.length }));
      const imported: MediaAsset[] = [];

      for (const file of files) {
        try {
          const asset = await importMediaAsset({
            projectId: project.id,
            file,
          });
          imported.push(asset);
        } catch (err) {
          get().pushToast(
            'error',
            `Could not import "${file.name}": ${err instanceof Error ? err.message : 'Invalid file.'}`
          );
        }
      }

      set((s) => ({ importingCount: Math.max(0, s.importingCount - files.length) }));

      if (imported.length > 0) {
        applyProjectMutation(
          `Import ${imported.length} Media Asset${imported.length > 1 ? 's' : ''}`,
          imported.map((a) => a.id),
          (cur) => ({
            ...cur,
            assets: [...cur.assets, ...imported],
          })
        );
        void get().saveActiveProject(false);
        get().pushToast(
          'success',
          `Imported ${imported.length} media file${imported.length > 1 ? 's' : ''}.`
        );
      }

      return imported;
    },

    renameAsset: (assetId, label) => {
      const trimmed = label.trim();
      if (!trimmed) return;
      applyProjectMutation('Rename Asset', [assetId], (cur) => ({
        ...cur,
        assets: cur.assets.map((a) => (a.id === assetId ? { ...a, label: trimmed } : a)),
      }));
    },

    removeAsset: async (assetId) => {
      const cur = get().project;
      if (!cur) return;
      const target = cur.assets.find((a) => a.id === assetId);
      if (!target) return;

      applyProjectMutation('Remove Media Asset', [assetId], (doc) => {
        const remainingClips = doc.clips.filter((c) => c.assetId !== assetId);
        return {
          ...doc,
          assets: doc.assets.filter((a) => a.id !== assetId),
          clips: remainingClips,
        };
      });

      editorFrameProvider.evictAsset(assetId);
      editorAudioEngine.evictAsset(assetId);
      await deleteAssetBlob(target.storageBackend, target.storageKey).catch(() => {});
      if (get().selectedAssetId === assetId) set({ selectedAssetId: null });
    },

    relinkAsset: async (assetId, file) => {
      const cur = get().project;
      if (!cur) return;
      const existing = cur.assets.find((a) => a.id === assetId);
      if (!existing) return;
      try {
        const updated = await relinkMediaAsset(existing, file);
        editorFrameProvider.evictAsset(assetId);
        editorAudioEngine.evictAsset(assetId);
        applyProjectMutation('Relink Media Asset', [assetId], (doc) => ({
          ...doc,
          assets: doc.assets.map((a) => (a.id === assetId ? updated : a)),
        }));
        get().pushToast('success', `Relinked "${updated.label}".`);
      } catch (err) {
        get().pushToast('error', err instanceof Error ? err.message : 'Failed to relink asset.');
      }
    },

    addTrack: (type, name) => {
      applyTimelineMutation(`Add ${type} Track`, ['tracks'], (tl) => tlAddTrack(tl, { type, name }).state);
    },

    insertTrackAt: (type, index, name) => {
      applyTimelineMutation(`Add ${type} Track`, ['tracks'], (tl) =>
        tlInsertTrackAt(tl, { type, index, name }).state
      );
    },

    duplicateTrack: (trackId, includeClips = true) => {
      let err: string | undefined;
      applyTimelineMutation(
        includeClips ? 'Duplicate Track & Contents' : 'Duplicate Track',
        [trackId],
        (tl) => {
          const res = tlDuplicateTrack(tl, trackId, includeClips);
          err = res.error;
          return res.changed ? res.state : tl;
        }
      );
      if (err) get().pushToast('warning', err);
    },

    deleteTrack: (trackId) => {
      applyTimelineMutation('Delete Track', [trackId], (tl) => tlDeleteTrack(tl, trackId));
    },

    deleteTrackWithOptions: (trackId, moveClipsToTrackId) => {
      let err: string | undefined;
      applyTimelineMutation('Delete Track', [trackId], (tl) => {
        const res = tlDeleteTrackWithOptions(tl, trackId, moveClipsToTrackId);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('error', err);
    },

    reorderTracks: (fromIndex, toIndex) => {
      applyTimelineMutation('Reorder Tracks', ['tracks'], (tl) => tlReorderTracks(tl, fromIndex, toIndex));
    },

    updateTrack: (trackId, patch) => {
      applyTimelineMutation(
        'Update Track',
        [trackId],
        (tl) => tlUpdateTrack(tl, trackId, patch),
        `track_${trackId}`
      );
    },

    removeEmptyGapsOnTrack: (trackId) => {
      let changed = false;
      let err: string | undefined;
      applyTimelineMutation('Remove Empty Gaps', [trackId], (tl) => {
        const res = tlRemoveEmptyGapsOnTrack(tl, trackId);
        changed = res.changed;
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
      else if (!changed) get().pushToast('info', 'No empty gaps on this track.');
    },

    deleteAllClipsOnTrack: (trackId) => {
      const cur = get().project;
      if (!cur) return;
      const ids = cur.clips.filter((c) => c.trackId === trackId).map((c) => c.id);
      if (ids.length === 0) return;
      applyTimelineMutation('Delete All Clips on Track', ids, (tl) => tlRemoveClips(tl, ids, false));
      set((s) => ({ selectedClipIds: s.selectedClipIds.filter((id) => !ids.includes(id)) }));
    },

    cutClips: (clipIds) => {
      const cur = get().project;
      if (!cur || clipIds.length === 0) return;
      const lockedTracks = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
      const targets = cur.clips.filter(
        (c) => clipIds.includes(c.id) && !c.locked && !lockedTracks.has(c.trackId)
      );
      if (targets.length === 0) {
        get().pushToast('warning', 'Cannot cut locked clip(s).');
        return;
      }
      editorClipboard.copyClips(targets);
      set({ clipboard: editorClipboard.getSnapshot() });
      applyTimelineMutation(
        targets.length > 1 ? `Cut ${targets.length} Clips` : 'Cut Clip',
        targets.map((c) => c.id),
        (tl) => tlRemoveClips(tl, targets.map((c) => c.id), false)
      );
      set({ selectedClipIds: [], selectedTransitionId: null });
    },

    copyClips: (clipIds) => {
      const cur = get().project;
      if (!cur || clipIds.length === 0) return;
      const targets = cur.clips.filter((c) => clipIds.includes(c.id));
      if (targets.length === 0) return;
      editorClipboard.copyClips(targets);
      set({ clipboard: editorClipboard.getSnapshot() });
      get().pushToast('info', `Copied ${targets.length} clip${targets.length > 1 ? 's' : ''}.`);
    },

    pasteClips: (atTimeUs, preferredTrackId = null) => {
      const entries = editorClipboard.getCopiedClips();
      if (entries.length === 0) {
        get().pushToast('warning', 'Clipboard is empty.');
        return;
      }
      const targetTime = atTimeUs ?? get().playback.currentTimeUs;
      let createdIds: readonly string[] = [];
      let err: string | undefined;
      applyTimelineMutation('Paste Clips', ['clipboard'], (tl) => {
        const res = tlPasteClipsAtTime(tl, entries, targetTime, preferredTrackId, get().editInsertMode);
        err = res.error;
        createdIds = res.createdClipIds ?? [];
        return res.changed ? res.state : tl;
      });
      if (err) {
        get().pushToast('error', err);
      } else if (createdIds.length > 0) {
        set({ selectedClipIds: [...createdIds], selectedTransitionId: null });
      }
    },

    copyClipAttributes: (clipId) => {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      editorClipboard.copyAttributes(clip);
      set({ clipboard: editorClipboard.getSnapshot() });
      get().pushToast('info', `Copied attributes from "${clip.name}".`);
    },

    pasteClipAttributes: (clipIds, mask = DEFAULT_PASTE_ATTRIBUTES_MASK) => {
      const payload = editorClipboard.getCopiedAttributes();
      if (!payload) {
        get().pushToast('warning', 'No attributes copied yet.');
        return;
      }
      let err: string | undefined;
      applyTimelineMutation('Paste Attributes', clipIds, (tl) => {
        const res = tlPasteAttributesToClips(tl, clipIds, payload, mask);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
      else get().pushToast('success', 'Applied copied attributes.');
    },

    copyClipKeyframes: (clipId) => {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip || clip.keyframes.length === 0) {
        get().pushToast('warning', 'Selected clip has no keyframes to copy.');
        return;
      }
      editorClipboard.copyKeyframes(clip.keyframes);
      set({ clipboard: editorClipboard.getSnapshot() });
      get().pushToast('info', `Copied ${clip.keyframes.length} keyframe(s).`);
    },

    pasteClipKeyframes: (clipId) => {
      const kfs = editorClipboard.getCopiedKeyframes();
      if (kfs.length === 0) {
        get().pushToast('warning', 'No keyframes on clipboard.');
        return;
      }
      let err: string | undefined;
      applyTimelineMutation('Paste Keyframes', [clipId], (tl) => {
        const res = tlPasteKeyframesToClip(tl, clipId, kfs);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    clearClipKeyframes: (clipId, property) => {
      applyProjectMutation(
        property ? `Clear ${property} Keyframes` : 'Clear All Clip Keyframes',
        [clipId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId
              ? {
                  ...c,
                  keyframes: property ? c.keyframes.filter((k) => k.property !== property) : [],
                }
              : c
          ),
        })
      );
    },

    insertGapAtTime: (trackId, atTimeUs, gapDurationUs) => {
      let err: string | undefined;
      applyTimelineMutation('Create Gap', [trackId ?? 'all'], (tl) => {
        const res = tlInsertGapAtTime(tl, trackId, atTimeUs, gapDurationUs);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    deleteGapAtTime: (trackId, atTimeUs) => {
      let err: string | undefined;
      applyTimelineMutation('Delete Gap', [trackId], (tl) => {
        const res = tlDeleteGapAtTime(tl, trackId, atTimeUs);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    reverseClipOrder: (clipIds) => {
      let err: string | undefined;
      applyTimelineMutation('Reverse Clip Order', clipIds, (tl) => {
        const res = tlReverseClipOrder(tl, clipIds);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    alignClipStarts: (clipIds) => {
      let err: string | undefined;
      applyTimelineMutation('Align Clip Starts', clipIds, (tl) => {
        const res = tlAlignClipStarts(tl, clipIds);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    alignClipEnds: (clipIds) => {
      let err: string | undefined;
      applyTimelineMutation('Align Clip Ends', clipIds, (tl) => {
        const res = tlAlignClipEnds(tl, clipIds);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    distributeClipsEvenly: (clipIds) => {
      let err: string | undefined;
      applyTimelineMutation('Distribute Clips Evenly', clipIds, (tl) => {
        const res = tlDistributeClipsEvenly(tl, clipIds);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    detachAudio: (clipId) => {
      const cur = get().project;
      if (!cur) return;
      let err: string | undefined;
      let created: readonly string[] = [];
      applyTimelineMutation('Detach Audio', [clipId], (tl) => {
        const res = tlDetachAudioFromClip(tl, clipId, cur.assets);
        err = res.error;
        created = res.createdClipIds ?? [];
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
      else if (created.length > 0) {
        get().pushToast('success', 'Audio detached to audio track.');
      }
    },

    linkClips: (clipIds) => {
      let err: string | undefined;
      applyTimelineMutation('Link Clips', clipIds, (tl) => {
        const res = tlLinkClips(tl, clipIds);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    unlinkClips: (clipIds) => {
      applyTimelineMutation('Unlink Clips', clipIds, (tl) => tlUnlinkClips(tl, clipIds).state);
    },

    selectLinkedClips: (clipId) => {
      const cur = get().project;
      if (!cur) return;
      const linked = getLinkedClipIds(cur.clips, clipId);
      set({ selectedClipIds: linked, selectedTransitionId: null });
    },

    bringClipLayer: (clipId, direction) => {
      let err: string | undefined;
      applyTimelineMutation(`Layer: ${direction}`, [clipId], (tl) => {
        const res = tlBringClipLayer(tl, clipId, direction);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('info', err);
    },

    setClipCustomDuration: (clipId, durationUs) => {
      let err: string | undefined;
      applyTimelineMutation('Set Custom Duration', [clipId], (tl) => {
        const res = tlSetClipCustomDuration(tl, clipId, durationUs);
        err = res.error;
        return res.changed ? res.state : tl;
      });
      if (err) get().pushToast('warning', err);
    },

    batchUpdateClipFields: (clipIds, patch) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      applyProjectMutation('Update Selected Clips', clipIds, (cur) => {
        const lockedTracks = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
        return {
          ...cur,
          clips: cur.clips.map((c) => {
            if (!setIds.has(c.id) || lockedTracks.has(c.trackId)) return c;
            // Allow unlocking locked clips, block other edits when locked
            if (c.locked && patch.locked !== false) return c;
            return { ...c, ...patch };
          }),
        };
      });
    },

    batchUpdateClipAudio: (clipIds, patch) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      applyProjectMutation('Update Audio on Selected Clips', clipIds, (cur) => {
        const lockedTracks = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
        return {
          ...cur,
          clips: cur.clips.map((c) =>
            setIds.has(c.id) && !c.locked && !lockedTracks.has(c.trackId)
              ? { ...c, audio: { ...c.audio, ...patch } }
              : c
          ),
        };
      });
    },

    batchAddEffect: (clipIds, type) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      const def = getEffectDefinition(type);
      applyProjectMutation(`Apply ${def.name} to Selection`, clipIds, (cur) => {
        const lockedTracks = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
        return {
          ...cur,
          clips: cur.clips.map((c) =>
            setIds.has(c.id) && c.kind !== 'audio' && !c.locked && !lockedTracks.has(c.trackId)
              ? { ...c, effects: [...c.effects, createEffectInstance(type)] }
              : c
          ),
        };
      });
    },

    batchSetEffectsEnabled: (clipIds, enabled) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      applyProjectMutation(enabled ? 'Enable Effects' : 'Disable Effects', clipIds, (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          setIds.has(c.id) && !c.locked
            ? { ...c, effects: c.effects.map((e) => ({ ...e, enabled })) }
            : c
        ),
      }));
    },

    batchClearEffects: (clipIds) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      applyProjectMutation('Remove Effects', clipIds, (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          setIds.has(c.id) && !c.locked
            ? {
                ...c,
                effects: [],
                keyframes: c.keyframes.filter((kf) => !kf.property.startsWith('effect:')),
              }
            : c
        ),
      }));
    },

    batchResetEffects: (clipIds) => {
      if (clipIds.length === 0) return;
      const setIds = new Set(clipIds);
      applyProjectMutation('Reset Effects', clipIds, (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          setIds.has(c.id) && !c.locked
            ? { ...c, effects: c.effects.map((e) => resetEffectParams(e)) }
            : c
        ),
      }));
    },

    normalizeClipAudio: async (clipId) => {
      const cur = get().project;
      if (!cur) return;
      const clip = cur.clips.find((c) => c.id === clipId);
      const asset = clip?.assetId ? cur.assets.find((a) => a.id === clip.assetId) : null;
      if (!clip || !asset) return;

      let maxPeak = 0;
      const wf = await getCachedWaveform(asset.id);
      if (wf && wf.levels.length > 0) {
        const peaks = wf.levels[0]!.peaks;
        for (let i = 0; i < peaks.length; i++) {
          const abs = Math.abs(peaks[i]!);
          if (abs > maxPeak) maxPeak = abs;
        }
      } else {
        const buf = await editorAudioEngine.preloadAssetAudio(asset);
        if (buf) {
          for (let ch = 0; ch < buf.numberOfChannels; ch++) {
            const data = buf.getChannelData(ch);
            for (let i = 0; i < data.length; i += 4) {
              const abs = Math.abs(data[i]!);
              if (abs > maxPeak) maxPeak = abs;
            }
          }
        }
      }

      const targetGain = computeNormalizedAudioGain(maxPeak);
      if (targetGain === null) {
        get().pushToast('warning', 'Could not measure audio peak amplitude for normalization.');
        return;
      }
      get().updateClipAudio(clipId, { volume: Math.round(targetGain * 100) / 100 });
      get().pushToast('success', `Normalized audio gain to ${Math.round(targetGain * 100)}% (-1 dBFS target).`);
    },

    regenerateAssetWaveform: async (assetId) => {
      const asset = get().project?.assets.find((a) => a.id === assetId);
      if (!asset) return;
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob) {
        get().pushToast('warning', 'Media file missing; cannot regenerate waveform.');
        return;
      }
      const wf = await generateWaveformForBlob(asset.id, blob);
      if (wf) {
        set((s) => ({ renderRevision: s.renderRevision + 1 }));
        get().pushToast('success', 'Waveform regenerated.');
      } else {
        get().pushToast('info', 'File exceeds safe waveform decode size limit (80 MB) or lacks audio.');
      }
    },

    addAssetToTimeline: (assetId, trackId, startUs) => {
      const cur = get().project;
      if (!cur) return;
      const asset = cur.assets.find((a) => a.id === assetId);
      if (!asset) return;

      const clipKind = asset.category === 'audio' ? 'audio' : asset.category === 'image' ? 'image' : 'video';
      let targetTrack = trackId ? cur.tracks.find((t) => t.id === trackId) : undefined;
      if (!targetTrack || targetTrack.locked || !isTrackCompatibleWithClip(targetTrack.type, clipKind)) {
        targetTrack = cur.tracks.find((t) => !t.locked && isTrackCompatibleWithClip(t.type, clipKind));
      }
      if (!targetTrack) {
        get().pushToast('warning', `No unlocked compatible track for ${asset.category}. Add or unlock a track.`);
        return;
      }

      const targetStart = startUs ?? get().playback.currentTimeUs;
      const newClip = createClipFromAsset({
        asset,
        trackId: targetTrack.id,
        timelineStartUs: targetStart,
      });

      const mode = get().editInsertMode;
      applyTimelineMutation(`Add "${asset.label}" to Timeline`, [newClip.id], (tl) =>
        addClipToTimeline(tl, newClip, mode)
      );
      set({ selectedClipIds: [newClip.id], selectedTransitionId: null });
    },

    addTextClipToTimeline: (config, pos, name) => {
      const cur = get().project;
      if (!cur) return;
      const targetTrack =
        cur.tracks.find((t) => !t.locked && t.type === 'text') ??
        cur.tracks.find((t) => !t.locked && (t.type === 'overlay' || t.type === 'video'));
      if (!targetTrack) {
        get().pushToast('warning', 'Unlock or add a Text/Overlay track first.');
        return;
      }
      const clip = createTextClip({
        trackId: targetTrack.id,
        timelineStartUs: get().playback.currentTimeUs,
        name,
        text: config,
        positionX: pos?.x,
        positionY: pos?.y,
      });
      applyTimelineMutation('Add Text Overlay', [clip.id], (tl) =>
        addClipToTimeline(tl, clip, get().editInsertMode)
      );
      set({ selectedClipIds: [clip.id], selectedTransitionId: null, inspectorTab: 'properties' });
    },

    addGraphicClipToTimeline: (config, name) => {
      const cur = get().project;
      if (!cur) return;
      const targetTrack =
        cur.tracks.find((t) => !t.locked && (t.type === 'graphics' || t.type === 'overlay')) ??
        cur.tracks.find((t) => !t.locked && t.type !== 'audio');
      if (!targetTrack) {
        get().pushToast('warning', 'Unlock or add an Overlay/Graphics track first.');
        return;
      }
      const clip = createGraphicClip({
        trackId: targetTrack.id,
        timelineStartUs: get().playback.currentTimeUs,
        name,
        graphic: config,
      });
      applyTimelineMutation('Add Graphic Overlay', [clip.id], (tl) =>
        addClipToTimeline(tl, clip, get().editInsertMode)
      );
      set({ selectedClipIds: [clip.id], selectedTransitionId: null, inspectorTab: 'properties' });
    },

    removeClips: (clipIds, ripple) => {
      if (clipIds.length === 0) return;
      const useRipple = ripple ?? get().project?.preferences.rippleMode ?? false;
      applyTimelineMutation(
        useRipple ? 'Ripple Delete Clips' : 'Delete Clips',
        clipIds,
        (tl) => tlRemoveClips(tl, clipIds, useRipple)
      );
      set({ selectedClipIds: [], selectedTransitionId: null });
    },

    moveClips: (clipIds, deltaUs, targetTrackId) => {
      if (clipIds.length === 0) return;
      applyTimelineMutation(
        clipIds.length > 1 ? `Move ${clipIds.length} Clips` : 'Move Clip',
        clipIds,
        (tl) => tlMoveClips(tl, clipIds, deltaUs, targetTrackId)
      );
    },

    trimClipStart: (clipId, newStartUs, ripple) => {
      const useRipple = ripple ?? get().project?.preferences.rippleMode ?? false;
      applyTimelineMutation(
        useRipple ? 'Ripple Trim Start' : 'Trim Clip Start',
        [clipId],
        (tl) => tlTrimClipStart(tl, clipId, newStartUs, useRipple),
        `trim_start_${clipId}`
      );
    },

    trimClipEnd: (clipId, newEndUs, ripple) => {
      const useRipple = ripple ?? get().project?.preferences.rippleMode ?? false;
      applyTimelineMutation(
        useRipple ? 'Ripple Trim End' : 'Trim Clip End',
        [clipId],
        (tl) => tlTrimClipEnd(tl, clipId, newEndUs, useRipple),
        `trim_end_${clipId}`
      );
    },

    splitClipsAtTime: (timeUs, targetClipIds) => {
      const cur = get().project;
      if (!cur) return;
      const splitTime = timeUs ?? get().playback.currentTimeUs;
      const candidates =
        targetClipIds && targetClipIds.length > 0
          ? cur.clips.filter((c) => targetClipIds.includes(c.id))
          : get().selectedClipIds.length > 0
            ? cur.clips.filter((c) => get().selectedClipIds.includes(c.id))
            : cur.clips.filter(
                (c) => splitTime > c.timelineStartUs && splitTime < c.timelineStartUs + c.durationUs
              );

      const splittable = candidates.filter(
        (c) => splitTime > c.timelineStartUs + 40_000 && splitTime < c.timelineStartUs + c.durationUs - 40_000
      );
      if (splittable.length === 0) {
        get().pushToast('info', 'Position the playhead inside a clip to split it.');
        return;
      }

      applyTimelineMutation(
        splittable.length > 1 ? `Split ${splittable.length} Clips` : 'Split Clip',
        splittable.map((c) => c.id),
        (tl) => {
          let state = tl;
          for (const clip of splittable) {
            state = splitClipAtTime(state, clip.id, splitTime).state;
          }
          return state;
        }
      );
    },

    duplicateSelectedClips: (explicitIds) => {
      const ids = explicitIds && explicitIds.length > 0 ? explicitIds : get().selectedClipIds;
      if (ids.length === 0) return;
      let newIds: string[] = [];
      applyTimelineMutation('Duplicate Clips', ids, (tl) => {
        const res = tlDuplicateClips(tl, ids);
        newIds = res.duplicatedIds;
        return res.state;
      });
      if (newIds.length > 0) set({ selectedClipIds: newIds });
    },

    changeClipSpeed: (clipId, playbackRate) => {
      applyTimelineMutation('Change Clip Speed', [clipId], (tl) =>
        tlChangeClipSpeed(tl, clipId, playbackRate)
      );
    },

    replaceClipMedia: (clipId, newAssetId) => {
      const asset = get().project?.assets.find((a) => a.id === newAssetId);
      if (!asset) return;
      applyTimelineMutation('Replace Clip Media', [clipId], (tl) =>
        tlReplaceClipMedia(tl, clipId, asset)
      );
    },

    updateClipFields: (clipId, patch) => {
      applyProjectMutation('Update Clip', [clipId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)),
      }));
    },

    updateClipTransform: (clipId, patch, coalesceKey) => {
      applyProjectMutation(
        'Update Transform',
        [clipId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId ? { ...c, transform: { ...c.transform, ...patch } } : c
          ),
        }),
        coalesceKey ?? `transform_${clipId}`
      );
    },

    updateClipAudio: (clipId, patch, coalesceKey) => {
      applyProjectMutation(
        'Update Clip Audio',
        [clipId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId ? { ...c, audio: { ...c.audio, ...patch } } : c
          ),
        }),
        coalesceKey ?? `audio_${clipId}`
      );
    },

    updateClipText: (clipId, patch, coalesceKey) => {
      applyProjectMutation(
        'Update Text Overlay',
        [clipId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId && c.text ? { ...c, text: { ...c.text, ...patch } } : c
          ),
        }),
        coalesceKey ?? `text_${clipId}`
      );
    },

    updateClipGraphic: (clipId, patch, coalesceKey) => {
      applyProjectMutation(
        'Update Graphic Overlay',
        [clipId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId && c.graphic ? { ...c, graphic: { ...c.graphic, ...patch } } : c
          ),
        }),
        coalesceKey ?? `graphic_${clipId}`
      );
    },

    addEffect: (clipId, type) => {
      const fx = createEffectInstance(type);
      const def = getEffectDefinition(type);
      applyProjectMutation(`Add ${def.name} Effect`, [clipId, fx.id], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          c.id === clipId ? { ...c, effects: [...c.effects, fx] } : c
        ),
      }));
    },

    removeEffect: (clipId, effectId) => {
      applyProjectMutation('Remove Effect', [clipId, effectId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                effects: c.effects.filter((e) => e.id !== effectId),
                keyframes: c.keyframes.filter((kf) => !kf.property.startsWith(`effect:${effectId}:`)),
              }
            : c
        ),
      }));
    },

    reorderEffects: (clipId, fromIdx, toIdx) => {
      applyProjectMutation('Reorder Effects', [clipId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) => {
          if (c.id !== clipId) return c;
          if (fromIdx < 0 || toIdx < 0 || fromIdx >= c.effects.length || toIdx >= c.effects.length) {
            return c;
          }
          const next = [...c.effects];
          const [moved] = next.splice(fromIdx, 1);
          if (!moved) return c;
          next.splice(toIdx, 0, moved);
          return { ...c, effects: next };
        }),
      }));
    },

    toggleEffect: (clipId, effectId) => {
      applyProjectMutation('Toggle Effect', [clipId, effectId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                effects: c.effects.map((e) =>
                  e.id === effectId ? { ...e, enabled: !e.enabled } : e
                ),
              }
            : c
        ),
      }));
    },

    updateEffectParam: (clipId, effectId, paramKey, value) => {
      applyProjectMutation(
        'Adjust Effect Parameter',
        [clipId, effectId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) => {
            if (c.id !== clipId) return c;
            return {
              ...c,
              effects: c.effects.map((e) => {
                if (e.id !== effectId) return e;
                const def = getEffectDefinition(e.type);
                const validated = validateEffectParam(def, paramKey, value);
                return { ...e, params: { ...e.params, [paramKey]: validated } };
              }),
            };
          }),
        }),
        `fx_${effectId}_${paramKey}`
      );
    },

    resetEffect: (clipId, effectId) => {
      applyProjectMutation('Reset Effect', [clipId, effectId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                effects: c.effects.map((e) => (e.id === effectId ? resetEffectParams(e) : e)),
              }
            : c
        ),
      }));
    },

    addTransitionForClip: (clipId, type, mode = 'between') => {
      const cur = get().project;
      if (!cur) return;
      const clip = cur.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const dur = cur.preferences.defaultTransitionDurationUs;

      let tr: Transition;
      if (mode === 'in') {
        tr = createTransition({
          trackId: clip.trackId,
          type,
          position: 'in',
          fromClipId: null,
          toClipId: clip.id,
          durationUs: dur,
        });
      } else if (mode === 'out') {
        tr = createTransition({
          trackId: clip.trackId,
          type,
          position: 'out',
          fromClipId: clip.id,
          toClipId: null,
          durationUs: dur,
        });
      } else {
        const pair = findAdjacentClipForTransition(cur.clips, clip.id);
        if (pair) {
          tr = createTransition({
            trackId: clip.trackId,
            type,
            position: 'between',
            fromClipId: pair.fromClip.id,
            toClipId: pair.toClip.id,
            durationUs: dur,
          });
        } else {
          // If no adjacent clip, cleanly attach as fade-in/out edge transition
          tr = createTransition({
            trackId: clip.trackId,
            type,
            position: type === 'fadeFromBlack' ? 'in' : 'out',
            fromClipId: type === 'fadeFromBlack' ? null : clip.id,
            toClipId: type === 'fadeFromBlack' ? clip.id : null,
            durationUs: dur,
          });
        }
      }

      applyTimelineMutation(`Add ${type} Transition`, [tr.id], (tl) => ({
        ...tl,
        transitions: [...tl.transitions, tr],
      }));
      set({ selectedTransitionId: tr.id, selectedClipIds: [] });
    },

    updateTransition: (transitionId, patch) => {
      applyTimelineMutation(
        'Update Transition',
        [transitionId],
        (tl) => ({
          ...tl,
          transitions: tl.transitions.map((tr) =>
            tr.id === transitionId
              ? {
                  ...tr,
                  ...patch,
                  durationUs:
                    patch.durationUs !== undefined
                      ? Math.max(50_000, Math.round(patch.durationUs))
                      : tr.durationUs,
                }
              : tr
          ),
        }),
        `trn_${transitionId}`
      );
    },

    removeTransition: (transitionId) => {
      applyTimelineMutation('Remove Transition', [transitionId], (tl) => ({
        ...tl,
        transitions: tl.transitions.filter((tr) => tr.id !== transitionId),
      }));
      if (get().selectedTransitionId === transitionId) set({ selectedTransitionId: null });
    },

    upsertKeyframe: (params) => {
      applyProjectMutation(`Set Keyframe (${params.property})`, [params.clipId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) => {
          if (c.id !== params.clipId) return c;
          const res = upsertKeyframe(c.keyframes, params);
          return { ...c, keyframes: res.keyframes };
        }),
      }));
    },

    removeKeyframe: (clipId, keyframeId) => {
      applyProjectMutation('Delete Keyframe', [clipId, keyframeId], (cur) => ({
        ...cur,
        clips: cur.clips.map((c) =>
          c.id === clipId ? { ...c, keyframes: removeKeyframe(c.keyframes, keyframeId) } : c
        ),
      }));
    },

    updateKeyframe: (clipId, keyframeId, patch) => {
      applyProjectMutation(
        'Edit Keyframe',
        [clipId, keyframeId],
        (cur) => ({
          ...cur,
          clips: cur.clips.map((c) =>
            c.id === clipId ? { ...c, keyframes: updateKeyframe(c.keyframes, keyframeId, patch) } : c
          ),
        }),
        `kf_${keyframeId}`
      );
    },

    addMarkerAtPlayhead: (label) => {
      get().addMarkerAtTime(get().playback.currentTimeUs, label);
    },

    addMarkerAtTime: (timeUs, label, color = '#22c55e') => {
      const marker = {
        id: createId('mrk'),
        timeUs: Math.max(0, Math.round(timeUs)),
        label: label?.trim() || 'Marker',
        color,
      };
      applyTimelineMutation('Add Timeline Marker', [marker.id], (tl) => ({
        ...tl,
        markers: [...tl.markers, marker],
      }));
    },

    updateMarker: (markerId, patch) => {
      applyTimelineMutation('Edit Marker', [markerId], (tl) => tlUpdateMarker(tl, markerId, patch));
    },

    duplicateMarker: (markerId) => {
      applyTimelineMutation('Duplicate Marker', [markerId], (tl) => tlDuplicateMarker(tl, markerId));
    },

    removeMarker: (markerId) => {
      applyTimelineMutation('Delete Marker', [markerId], (tl) => ({
        ...tl,
        markers: tl.markers.filter((m) => m.id !== markerId),
      }));
    },

    clearAllMarkers: () => {
      const cur = get().project;
      if (!cur || cur.markers.length === 0) return;
      applyTimelineMutation('Delete All Markers', ['markers'], (tl) => ({
        ...tl,
        markers: [],
      }));
    },

    undo: () => {
      if (editorHistory.undo()) {
        get().pushToast('info', 'Undone.');
      }
    },

    redo: () => {
      if (editorHistory.redo()) {
        get().pushToast('info', 'Redone.');
      }
    },

    play: (rate = 1) => {
      const project = get().project;
      if (!project) return;
      editorPlaybackClock.play(rate);
      const state = editorPlaybackClock.getState();
      void editorAudioEngine.startPlayback(project, state.currentTimeUs, state.playbackRate);
    },

    pause: () => {
      editorPlaybackClock.pause();
      editorAudioEngine.stopAll();
    },

    togglePlay: () => {
      if (editorPlaybackClock.getState().isPlaying) {
        get().pause();
      } else {
        get().play(1);
      }
    },

    stop: () => {
      editorPlaybackClock.stop();
      editorAudioEngine.stopAll();
    },

    seek: (timeUs) => {
      const wasPlaying = editorPlaybackClock.getState().isPlaying;
      const rate = editorPlaybackClock.getState().playbackRate;
      editorPlaybackClock.seek(timeUs);
      const project = get().project;
      if (wasPlaying && project) {
        void editorAudioEngine.startPlayback(project, editorPlaybackClock.getState().currentTimeUs, rate);
      } else {
        editorAudioEngine.stopAll();
      }
    },

    stepFrames: (delta) => {
      editorAudioEngine.stopAll();
      editorPlaybackClock.stepFrames(delta);
    },

    shuttle: (dir) => {
      const project = get().project;
      editorPlaybackClock.shuttle(dir);
      const state = editorPlaybackClock.getState();
      if (state.isPlaying && project && state.playbackRate > 0) {
        void editorAudioEngine.startPlayback(project, state.currentTimeUs, state.playbackRate);
      } else {
        editorAudioEngine.stopAll();
      }
    },

    setLoop: (loop) => {
      editorPlaybackClock.setLoop(loop);
    },

    setInPoint: (timeUs) => {
      editorPlaybackClock.configure({ inPointUs: timeUs });
    },

    setOutPoint: (timeUs) => {
      editorPlaybackClock.configure({ outPointUs: timeUs });
    },

    setPreviewQuality: (quality) => {
      set({ previewQuality: quality });
      get().updatePreferences({ previewQuality: quality });
    },

    setMasterVolume: (vol) => {
      const clamped = clamp(vol, 0, 2);
      editorAudioEngine.setMasterVolume(clamped);
      set({ masterVolume: clamped });
    },

    setMasterMuted: (muted) => {
      editorAudioEngine.setMasterMuted(muted);
      set({ masterMuted: muted });
    },

    setSelectedClipIds: (ids) => set({ selectedClipIds: ids, selectedTransitionId: ids.length > 0 ? null : get().selectedTransitionId }),
    selectTransition: (id) => set({ selectedTransitionId: id, selectedClipIds: id ? [] : get().selectedClipIds }),
    setSelectedAssetId: (id) => set({ selectedAssetId: id }),
    setActiveTool: (tool) => set({ activeTool: tool }),
    setEditInsertMode: (mode) => set({ editInsertMode: mode }),
    setPixelsPerSecond: (pps) => set({ pixelsPerSecond: clamp(pps, 0.5, 600) }),
    setPrecisionMode: (precision) => set({ precisionMode: precision }),
    setActiveModal: (modal) => set({ activeModal: modal }),
    setInspectorTab: (tab) => set({ inspectorTab: tab }),
    openInspectorForClip: (clipId, tab) => {
      const layout = get().layout;
      if (layout.inspectorCollapsed) {
        get().updateLayout({ inspectorCollapsed: false });
      }
      set({ selectedClipIds: [clipId], selectedTransitionId: null, inspectorTab: tab });
    },
    setActiveContextDialog: (dialog) => set({ activeContextDialog: dialog }),
    requestScrollToTimeUs: (timeUs) => set({ timelineScrollRequestUs: timeUs }),

    updateLayout: (patch) => {
      const next = { ...get().layout, ...patch };
      set({ layout: next });
      try {
        localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    },

    resetLayout: () => {
      set({ layout: DEFAULT_LAYOUT });
      try {
        localStorage.removeItem(LAYOUT_STORAGE_KEY);
      } catch {
        // ignore
      }
    },

    setCustomShortcut: (actionId, combo) => {
      const next = { ...get().customShortcuts, [actionId]: combo };
      set({ customShortcuts: next });
      try {
        localStorage.setItem(SHORTCUTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    },

    resetShortcuts: () => {
      set({ customShortcuts: {} });
      try {
        localStorage.removeItem(SHORTCUTS_STORAGE_KEY);
      } catch {
        // ignore
      }
    },

    pushToast: (level, message) => {
      const id = createId('tst');
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, level, message }] }));
      setTimeout(() => {
        get().dismissToast(id);
      }, 4200);
    },

    dismissToast: (id) => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },
  };
});
