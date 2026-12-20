import type { MediaAsset } from './media';
import type { Microseconds, RationalFrameRate } from './time';
import type { Clip, TimelineMarker, Track, Transition } from './timeline';

export const PROJECT_FORMAT_IDENTIFIER = 'FRAMEFORGE' as const;
export const PROJECT_SCHEMA_VERSION = 1 as const;

export type ColorSpaceSetting = 'srgb' | 'display-p3' | 'rec709';
export type PreviewQuality = 'full' | 'half' | 'quarter';

export interface Resolution {
  readonly width: number;
  readonly height: number;
}

export interface ProjectSettings {
  readonly frameRate: RationalFrameRate;
  readonly resolution: Resolution;
  readonly audioSampleRate: number;
  readonly audioChannels: 1 | 2;
  readonly colorSpace: ColorSpaceSetting;
  readonly backgroundColor: string;
}

export interface ProjectPreferences {
  readonly snapEnabled: boolean;
  readonly snapThresholdPx: number;
  readonly rippleMode: boolean;
  readonly defaultTransitionDurationUs: Microseconds;
  readonly previewQuality: PreviewQuality;
  readonly autosaveIntervalMs: number;
}

export interface ProjectPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly resolution: Resolution;
  readonly frameRate: RationalFrameRate;
  readonly aspectLabel: string;
}

export interface ProjectDocument {
  readonly format: typeof PROJECT_FORMAT_IDENTIFIER;
  readonly version: number;
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly isDemoProject?: boolean;
  readonly settings: ProjectSettings;
  readonly preferences: ProjectPreferences;
  readonly assets: readonly MediaAsset[];
  readonly tracks: readonly Track[];
  readonly clips: readonly Clip[];
  readonly transitions: readonly Transition[];
  readonly markers: readonly TimelineMarker[];
}

export interface ProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly isDemoProject?: boolean;
  readonly resolution: Resolution;
  readonly frameRate: RationalFrameRate;
  readonly clipCount: number;
  readonly assetCount: number;
  readonly durationUs: Microseconds;
}

export interface PortableProjectPackage {
  readonly format: 'FRAMEFORGE_PACKAGE';
  readonly version: number;
  readonly exportedAt: string;
  readonly includesMedia: boolean;
  readonly project: ProjectDocument;
  /** Optional base64-encoded media blobs when bundled */
  readonly bundledMedia?: Record<
    string,
    {
      readonly mimeType: string;
      readonly fileName: string;
      readonly base64: string;
    }
  >;
}
