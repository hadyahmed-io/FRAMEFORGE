import type { Microseconds, RationalFrameRate } from './time';

export type ExportContainer = 'mp4' | 'webm';
export type ExportVideoCodec = 'avc' | 'vp9' | 'vp8' | 'av1';
export type ExportAudioCodec = 'aac' | 'opus';

export interface ExportSettings {
  readonly container: ExportContainer;
  readonly videoCodec: ExportVideoCodec;
  readonly audioCodec: ExportAudioCodec;
  readonly width: number;
  readonly height: number;
  readonly frameRate: RationalFrameRate;
  readonly videoBitrate: number;
  readonly audioBitrate: number;
  readonly audioSampleRate: number;
  readonly audioChannels: 1 | 2;
  readonly includeAudio: boolean;
  readonly rangeStartUs: Microseconds | null;
  readonly rangeEndUs: Microseconds | null;
  readonly fileName: string;
}

export type ExportStage =
  | 'idle'
  | 'validating'
  | 'preparing'
  | 'rendering-audio'
  | 'rendering-video'
  | 'muxing'
  | 'finalizing'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ExportProgress {
  readonly stage: ExportStage;
  readonly percent: number;
  readonly currentFrame: number;
  readonly totalFrames: number;
  readonly encodedFps: number;
  readonly elapsedMs: number;
  readonly estimatedRemainingMs: number | null;
  readonly message: string;
  readonly error?: string;
}

export interface ExportResult {
  readonly blob: Blob;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly durationUs: Microseconds;
  readonly totalFrames: number;
  readonly elapsedMs: number;
  readonly warnings: readonly string[];
}

export interface CodecProbeResult {
  readonly codec: string;
  readonly codecString: string;
  readonly supported: boolean;
  readonly hardwareAccelerated: boolean;
  readonly reason?: string;
}

export interface BrowserCapabilityReport {
  readonly detectedAt: string;
  readonly userAgent: string;
  readonly hardwareConcurrency: number;
  readonly webCodecsAvailable: boolean;
  readonly videoDecoderAvailable: boolean;
  readonly videoEncoderAvailable: boolean;
  readonly audioDecoderAvailable: boolean;
  readonly audioEncoderAvailable: boolean;
  readonly offscreenCanvasAvailable: boolean;
  readonly webgl2Available: boolean;
  readonly webAudioAvailable: boolean;
  readonly audioWorkletAvailable: boolean;
  readonly opfsAvailable: boolean;
  readonly indexedDbAvailable: boolean;
  readonly sharedArrayBufferAvailable: boolean;
  readonly storageQuotaBytes: number | null;
  readonly storageUsageBytes: number | null;
  readonly videoEncoders: readonly CodecProbeResult[];
  readonly audioEncoders: readonly CodecProbeResult[];
  readonly videoDecoders: readonly CodecProbeResult[];
  readonly recommendedExportContainer: ExportContainer | null;
  readonly recommendedVideoCodec: ExportVideoCodec | null;
  readonly recommendedAudioCodec: ExportAudioCodec | null;
}
