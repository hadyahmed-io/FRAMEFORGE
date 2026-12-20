import type { Microseconds } from './time';

export type MediaCategory = 'video' | 'audio' | 'image' | 'graphic' | 'text' | 'generated';

export type MediaStorageBackend = 'opfs' | 'indexeddb' | 'memory' | 'missing';

export type MediaAssetStatus = 'ready' | 'processing' | 'missing' | 'error';

export interface MediaMetadata {
  readonly fileName: string;
  readonly fileSize: number;
  readonly mimeType: string;
  readonly durationUs: Microseconds | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly frameRate: number | null;
  readonly audioSampleRate: number | null;
  readonly audioChannels: number | null;
  readonly videoCodec: string | null;
  readonly audioCodec: string | null;
  readonly containerFormat: string | null;
  readonly hasVideo: boolean;
  readonly hasAudio: boolean;
}

export interface WaveformMipLevel {
  readonly samplesPerBin: number;
  /** Interleaved [min, max, min, max, ...] normalized in [-1, 1] */
  readonly peaks: number[];
}

export interface WaveformData {
  readonly assetId: string;
  readonly sampleRate: number;
  readonly durationUs: Microseconds;
  readonly channels: number;
  readonly levels: WaveformMipLevel[];
}

export interface ThumbnailFrame {
  readonly timeUs: Microseconds;
  readonly dataUrl: string;
}

export interface ThumbnailStrip {
  readonly assetId: string;
  readonly width: number;
  readonly height: number;
  readonly frames: ThumbnailFrame[];
}

export interface MediaAsset {
  readonly id: string;
  readonly projectId: string;
  readonly label: string;
  readonly category: MediaCategory;
  readonly status: MediaAssetStatus;
  readonly storageBackend: MediaStorageBackend;
  readonly storageKey: string | null;
  readonly isDemoAsset: boolean;
  readonly importedAt: string;
  readonly metadata: MediaMetadata;
  readonly posterDataUrl: string | null;
  readonly posterTimeUs: Microseconds;
  readonly hasWaveform: boolean;
  readonly errorMessage: string | null;
}
