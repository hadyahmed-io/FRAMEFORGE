import type {
  AnimatableProperty,
  Clip,
  ClipAudioSettings,
  EditTool,
  EffectType,
  MediaAsset,
  Microseconds,
  ProjectDocument,
  TextOverlayConfig,
  TimelineMarker,
  Track,
  TrackType,
  TransformProperties,
  Transition,
  TransitionType,
} from '@shared/types';
import type { TimelineClipboardSnapshot } from '@core/clipboard';

export type ContextTargetKind =
  | 'video-clip'
  | 'audio-clip'
  | 'image-clip'
  | 'text-clip'
  | 'graphic-clip'
  | 'multi-clip'
  | 'track-header'
  | 'empty-timeline'
  | 'ruler'
  | 'playhead'
  | 'marker'
  | 'transition';

export interface TimelineContextTarget {
  readonly kind: ContextTargetKind;
  readonly clip?: Clip;
  readonly track?: Track;
  readonly marker?: TimelineMarker;
  readonly transition?: Transition;
  readonly pointerTimeUs: Microseconds;
}

export type CommandIconName =
  | 'scissors'
  | 'copy'
  | 'clipboard'
  | 'duplicate'
  | 'trash'
  | 'ripple'
  | 'split'
  | 'trimLeft'
  | 'trimRight'
  | 'gap'
  | 'lock'
  | 'unlock'
  | 'eye'
  | 'eyeOff'
  | 'volume'
  | 'volumeMute'
  | 'waveform'
  | 'transform'
  | 'rotateCw'
  | 'rotateCcw'
  | 'flipH'
  | 'flipV'
  | 'speed'
  | 'sparkles'
  | 'wand'
  | 'keyframe'
  | 'link'
  | 'unlink'
  | 'layers'
  | 'track'
  | 'marker'
  | 'play'
  | 'loop'
  | 'zoomIn'
  | 'zoomOut'
  | 'fit'
  | 'magnet'
  | 'rename'
  | 'palette'
  | 'folder'
  | 'replace'
  | 'info'
  | 'settings'
  | 'align'
  | 'arrowUp'
  | 'arrowDown'
  | 'arrowLeft'
  | 'arrowRight'
  | 'type'
  | 'reset'
  | 'check'
  | 'selectAll'
  | 'deselect';

export interface TimelineCommandActions {
  // Selection & Navigation
  setSelectedClipIds: (ids: string[]) => void;
  selectTransition: (id: string | null) => void;
  setSelectedAssetId: (id: string | null) => void;
  revealAssetInLibrary: (assetId: string) => void;
  openInspectorForClip: (clipId: string, tab: 'properties' | 'effects' | 'audio' | 'transitions') => void;
  openGraphEditor: () => void;
  scrollToTimeUs: (timeUs: Microseconds) => void;
  fitTimelineToWindow: () => void;
  resetTimelineView: () => void;

  // Clipboard & Basic
  cutClips: (clipIds: string[]) => void;
  copyClips: (clipIds: string[]) => void;
  pasteClips: (atTimeUs: Microseconds, preferredTrackId: string | null) => void;
  duplicateClips: (clipIds: string[]) => void;
  removeClips: (clipIds: string[], ripple: boolean) => void;
  moveClipsToTrack: (clipIds: string[], targetTrackId: string) => void;
  splitClipsAtTime: (timeUs: Microseconds, targetClipIds?: string[]) => void;
  trimClipStart: (clipId: string, newStartUs: Microseconds) => void;
  trimClipEnd: (clipId: string, newEndUs: Microseconds) => void;
  insertGapAtTime: (trackId: string | null, atTimeUs: Microseconds, durationUs: Microseconds) => void;
  deleteGapAtTime: (trackId: string, atTimeUs: Microseconds) => void;
  reverseClipOrder: (clipIds: string[]) => void;
  alignClipStarts: (clipIds: string[]) => void;
  alignClipEnds: (clipIds: string[]) => void;
  distributeClipsEvenly: (clipIds: string[]) => void;

  // Clip Properties / Transform / Speed / Audio
  updateClipFields: (
    clipId: string,
    patch: Partial<Pick<Clip, 'name' | 'visible' | 'locked' | 'colorTag' | 'showWaveform' | 'waveformScale'>>
  ) => void;
  batchUpdateClipFields: (
    clipIds: string[],
    patch: Partial<Pick<Clip, 'visible' | 'locked' | 'colorTag' | 'showWaveform' | 'waveformScale'>>
  ) => void;
  updateClipTransform: (clipId: string, patch: Partial<TransformProperties>) => void;
  updateClipText: (clipId: string, patch: Partial<TextOverlayConfig>) => void;
  changeClipSpeed: (clipId: string, rate: number) => void;
  updateClipAudio: (clipId: string, patch: Partial<ClipAudioSettings>) => void;
  batchUpdateClipAudio: (clipIds: string[], patch: Partial<ClipAudioSettings>) => void;
  normalizeClipAudio: (clipId: string) => void;
  detachAudio: (clipId: string) => void;
  linkClips: (clipIds: string[]) => void;
  unlinkClips: (clipIds: string[]) => void;
  selectLinkedClips: (clipId: string) => void;
  regenerateAssetWaveform: (assetId: string) => void;
  bringClipLayer: (clipId: string, dir: 'forward' | 'backward' | 'front' | 'back') => void;

  // Effects, Transitions, Keyframes, Attributes
  addEffect: (clipId: string, type: EffectType) => void;
  batchAddEffect: (clipIds: string[], type: EffectType) => void;
  batchSetEffectsEnabled: (clipIds: string[], enabled: boolean) => void;
  batchClearEffects: (clipIds: string[]) => void;
  batchResetEffects: (clipIds: string[]) => void;
  addTransitionForClip: (clipId: string, type: TransitionType, mode: 'between' | 'in' | 'out') => void;
  updateTransition: (transitionId: string, patch: Partial<Pick<Transition, 'type' | 'durationUs' | 'softness'>>) => void;
  removeTransition: (transitionId: string) => void;
  upsertKeyframe: (clipId: string, property: AnimatableProperty, timeUs: Microseconds, value: number) => void;
  removeKeyframeAtTime: (clipId: string, timeUs: Microseconds) => void;
  copyClipKeyframes: (clipId: string) => void;
  pasteClipKeyframes: (clipId: string) => void;
  clearClipKeyframes: (clipId: string, property?: AnimatableProperty) => void;
  copyClipAttributes: (clipId: string) => void;

  // Tracks
  insertTrackAt: (type: TrackType, index: number) => void;
  addTrack: (type: TrackType) => void;
  duplicateTrack: (trackId: string, includeClips: boolean) => void;
  reorderTracks: (fromIdx: number, toIdx: number) => void;
  updateTrack: (
    trackId: string,
    patch: Partial<Pick<Track, 'name' | 'visible' | 'muted' | 'locked' | 'solo' | 'height' | 'volume' | 'pan' | 'colorTag'>>
  ) => void;
  deleteTrackImmediate: (trackId: string) => void;
  removeEmptyGapsOnTrack: (trackId: string) => void;
  deleteAllClipsOnTrack: (trackId: string) => void;
  showAllTracks: () => void;

  // Transport, Ruler, Markers & Timeline Settings
  seek: (timeUs: Microseconds) => void;
  playFrom: (timeUs: Microseconds) => void;
  setLoop: (loop: boolean) => void;
  setInPoint: (timeUs: Microseconds | null) => void;
  setOutPoint: (timeUs: Microseconds | null) => void;
  setSnapEnabled: (enabled: boolean) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  addMarkerAtTime: (timeUs: Microseconds, label?: string, color?: string) => void;
  updateMarker: (markerId: string, patch: Partial<Pick<TimelineMarker, 'label' | 'color' | 'description'>>) => void;
  duplicateMarker: (markerId: string) => void;
  removeMarker: (markerId: string) => void;
  openTimelineSettings: () => void;

  // Interactive Dialogs
  openDialog: (
    dialog:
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
      | { readonly kind: 'adjust-volume'; readonly clipIds: readonly string[] }
  ) => void;
}

export interface TimelineCommandContext {
  readonly project: ProjectDocument;
  readonly target: TimelineContextTarget;
  readonly selectedClipIds: readonly string[];
  readonly selectedClips: readonly Clip[];
  readonly playheadUs: Microseconds;
  readonly inPointUs: Microseconds | null;
  readonly outPointUs: Microseconds | null;
  readonly loop: boolean;
  readonly activeTool: EditTool;
  readonly clipboard: TimelineClipboardSnapshot;
  readonly assetsById: ReadonlyMap<string, MediaAsset>;
  readonly tracksById: ReadonlyMap<string, Track>;
  readonly actions: TimelineCommandActions;
}

export interface ContextMenuItemNode {
  readonly kind: 'item';
  readonly id: string;
  readonly label: string;
  readonly icon?: CommandIconName;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly destructive?: boolean;
  readonly colorDot?: string;
  readonly execute: () => void;
}

export interface ContextMenuCheckboxNode {
  readonly kind: 'checkbox';
  readonly id: string;
  readonly label: string;
  readonly checked: boolean;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly execute: () => void;
}

export interface ContextMenuRadioGroupNode {
  readonly kind: 'radio-group';
  readonly id: string;
  readonly label?: string;
  readonly options: readonly {
    readonly value: string;
    readonly label: string;
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly execute: () => void;
  }[];
}

export interface ContextMenuSubmenuNode {
  readonly kind: 'submenu';
  readonly id: string;
  readonly label: string;
  readonly icon?: CommandIconName;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly items: readonly ContextMenuNode[];
}

export interface ContextMenuSeparatorNode {
  readonly kind: 'separator';
  readonly id: string;
}

export type ContextMenuNode =
  | ContextMenuItemNode
  | ContextMenuCheckboxNode
  | ContextMenuRadioGroupNode
  | ContextMenuSubmenuNode
  | ContextMenuSeparatorNode;

export const LABEL_COLOR_SWATCHES: readonly { readonly name: string; readonly hex: string | undefined }[] = [
  { name: 'Default', hex: undefined },
  { name: 'Cobalt Blue', hex: '#2563eb' },
  { name: 'Teal', hex: '#0d9488' },
  { name: 'Violet', hex: '#7c3aed' },
  { name: 'Amber', hex: '#d97706' },
  { name: 'Rose', hex: '#e11d48' },
  { name: 'Emerald', hex: '#16a34a' },
  { name: 'Slate', hex: '#475569' },
];

export const MARKER_COLOR_SWATCHES: readonly { readonly name: string; readonly hex: string }[] = [
  { name: 'Emerald', hex: '#22c55e' },
  { name: 'Blue', hex: '#3b82f6' },
  { name: 'Amber', hex: '#f59e0b' },
  { name: 'Red', hex: '#ef4444' },
  { name: 'Purple', hex: '#a855f7' },
  { name: 'Cyan', hex: '#06b6d4' },
];
