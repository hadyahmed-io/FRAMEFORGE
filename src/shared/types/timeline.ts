import type { Keyframe } from './animation';
import type { Microseconds } from './time';
import type {
  EffectInstance,
  GraphicOverlayConfig,
  TextOverlayConfig,
  TransformProperties,
} from './visual';

export type TrackType = 'video' | 'audio' | 'overlay' | 'text' | 'graphics';

export interface Track {
  readonly id: string;
  readonly name: string;
  readonly type: TrackType;
  /** Lower order renders beneath higher order for visual tracks (0 = bottom V1) */
  readonly order: number;
  readonly visible: boolean;
  readonly muted: boolean;
  readonly locked: boolean;
  readonly solo: boolean;
  readonly height: number;
  readonly volume: number;
  readonly pan: number;
  readonly colorTag?: string;
}

export type AudioFadeCurve = 'linear' | 'exponential' | 'logarithmic' | 'sCurve';

export interface ClipAudioSettings {
  /** Linear gain multiplier (0 = -inf, 1 = 0 dB, 2 = +6 dB) */
  readonly volume: number;
  /** Stereo pan (-1 left .. 0 center .. +1 right) */
  readonly pan: number;
  readonly muted: boolean;
  readonly fadeInUs: Microseconds;
  readonly fadeOutUs: Microseconds;
  readonly fadeInCurve: AudioFadeCurve;
  readonly fadeOutCurve: AudioFadeCurve;
}

export type ClipKind = 'video' | 'audio' | 'image' | 'text' | 'graphic';

export interface Clip {
  readonly id: string;
  readonly trackId: string;
  readonly assetId: string | null;
  readonly kind: ClipKind;
  readonly name: string;
  readonly timelineStartUs: Microseconds;
  readonly durationUs: Microseconds;
  /** In-point within the underlying source media in microseconds */
  readonly sourceInUs: Microseconds;
  /** Out-point within the underlying source media in microseconds */
  readonly sourceOutUs: Microseconds;
  /** Total intrinsic source duration (null for infinite sources like images/text/graphics) */
  readonly sourceDurationUs: Microseconds | null;
  readonly playbackRate: number;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly transform: TransformProperties;
  readonly audio: ClipAudioSettings;
  readonly effects: readonly EffectInstance[];
  readonly keyframes: readonly Keyframe[];
  readonly text?: TextOverlayConfig;
  readonly graphic?: GraphicOverlayConfig;
  readonly colorTag?: string;
  /** Shared group ID connecting linked audio & video clips */
  readonly linkedGroupId?: string | null;
  /** Whether to draw audio waveform inside this clip on timeline (defaults true) */
  readonly showWaveform?: boolean;
  /** Visual amplitude multiplier for waveform rendering (default 1.0) */
  readonly waveformScale?: number;
}

export type TransitionType =
  | 'crossfade'
  | 'fadeToBlack'
  | 'fadeFromBlack'
  | 'dissolve'
  | 'wipeLeft'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown';

export type TransitionPosition = 'between' | 'in' | 'out';

export interface Transition {
  readonly id: string;
  readonly trackId: string;
  readonly type: TransitionType;
  readonly position: TransitionPosition;
  readonly fromClipId: string | null;
  readonly toClipId: string | null;
  readonly durationUs: Microseconds;
  /** Feathering softness (0..1) for directional wipes */
  readonly softness: number;
}

export interface TimelineMarker {
  readonly id: string;
  readonly timeUs: Microseconds;
  readonly label: string;
  readonly color: string;
  readonly description?: string;
}

export type EditTool = 'select' | 'razor' | 'trim' | 'ripple';
export type EditInsertMode = 'overwrite' | 'insert';
