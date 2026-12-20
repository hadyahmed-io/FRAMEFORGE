import type {
  BrowserCapabilityReport,
  CodecProbeResult,
  ExportAudioCodec,
  ExportContainer,
  ExportVideoCodec,
} from '@shared/types';
import { getStorageQuotaInfo } from '../storage/opfs';

const VIDEO_ENCODER_CANDIDATES: readonly {
  readonly codec: ExportVideoCodec;
  readonly codecString: string;
}[] = [
  { codec: 'avc', codecString: 'avc1.42001f' }, // H.264 Baseline L3.1
  { codec: 'avc', codecString: 'avc1.4d002a' }, // H.264 Main L4.2 (1080p)
  { codec: 'avc', codecString: 'avc1.640028' }, // H.264 High L4.0
  { codec: 'vp9', codecString: 'vp09.00.10.08' },
  { codec: 'vp8', codecString: 'vp8' },
  { codec: 'av1', codecString: 'av01.0.04M.08' },
];

const AUDIO_ENCODER_CANDIDATES: readonly {
  readonly codec: ExportAudioCodec;
  readonly codecString: string;
}[] = [
  { codec: 'aac', codecString: 'mp4a.40.2' },
  { codec: 'opus', codecString: 'opus' },
];

const VIDEO_DECODER_CANDIDATES: readonly {
  readonly codec: string;
  readonly codecString: string;
}[] = [
  { codec: 'H.264 (AVC)', codecString: 'avc1.640028' },
  { codec: 'VP9', codecString: 'vp09.00.10.08' },
  { codec: 'VP8', codecString: 'vp8' },
  { codec: 'AV1', codecString: 'av01.0.04M.08' },
];

export function resolveVideoCodecString(
  codec: ExportVideoCodec,
  width: number,
  height: number
): string {
  switch (codec) {
    case 'avc': {
      // Pick appropriate H.264 level for resolution (L3.1 <= 720p, L4.2 <= 1080p60, L5.1 <= 4K)
      const pixels = width * height;
      if (pixels > 2_073_600) return 'avc1.640033'; // High L5.1
      if (pixels > 921_600) return 'avc1.64002a'; // High L4.2
      return 'avc1.4d001f'; // Main L3.1
    }
    case 'vp9':
      return 'vp09.00.10.08';
    case 'vp8':
      return 'vp8';
    case 'av1':
      return 'av01.0.04M.08';
  }
}

export function resolveAudioCodecString(codec: ExportAudioCodec): string {
  return codec === 'aac' ? 'mp4a.40.2' : 'opus';
}

export async function probeVideoEncoderConfig(config: VideoEncoderConfig): Promise<CodecProbeResult> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: false,
      hardwareAccelerated: false,
      reason: 'VideoEncoder API is unavailable in this browser.',
    };
  }
  try {
    const hwSupport = await VideoEncoder.isConfigSupported({
      ...config,
      hardwareAcceleration: 'prefer-hardware',
    });
    if (hwSupport.supported) {
      return {
        codec: config.codec,
        codecString: config.codec,
        supported: true,
        hardwareAccelerated: true,
      };
    }
    const swSupport = await VideoEncoder.isConfigSupported({
      ...config,
      hardwareAcceleration: 'prefer-software',
    });
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: Boolean(swSupport.supported),
      hardwareAccelerated: false,
      reason: swSupport.supported ? undefined : 'Encoder rejected configuration.',
    };
  } catch (err) {
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: false,
      hardwareAccelerated: false,
      reason: err instanceof Error ? err.message : 'Probe threw error.',
    };
  }
}

export async function probeAudioEncoderConfig(config: AudioEncoderConfig): Promise<CodecProbeResult> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioEncoder.isConfigSupported !== 'function') {
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: false,
      hardwareAccelerated: false,
      reason: 'AudioEncoder API is unavailable in this browser.',
    };
  }
  try {
    const res = await AudioEncoder.isConfigSupported(config);
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: Boolean(res.supported),
      hardwareAccelerated: false,
      reason: res.supported ? undefined : 'Audio encoder configuration unsupported.',
    };
  } catch (err) {
    return {
      codec: config.codec,
      codecString: config.codec,
      supported: false,
      hardwareAccelerated: false,
      reason: err instanceof Error ? err.message : 'Probe threw error.',
    };
  }
}

let cachedReport: BrowserCapabilityReport | null = null;

export async function detectBrowserCapabilities(forceRefresh = false): Promise<BrowserCapabilityReport> {
  if (cachedReport && !forceRefresh) return cachedReport;

  const videoDecoderAvailable = typeof VideoDecoder !== 'undefined';
  const videoEncoderAvailable = typeof VideoEncoder !== 'undefined';
  const audioDecoderAvailable = typeof AudioDecoder !== 'undefined';
  const audioEncoderAvailable = typeof AudioEncoder !== 'undefined';
  const webCodecsAvailable = videoDecoderAvailable && videoEncoderAvailable;

  const offscreenCanvasAvailable = typeof OffscreenCanvas !== 'undefined';
  const webAudioAvailable =
    typeof AudioContext !== 'undefined' ||
    typeof (globalThis as unknown as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined';
  const audioWorkletAvailable = typeof AudioWorkletNode !== 'undefined';
  const indexedDbAvailable = typeof indexedDB !== 'undefined';
  const sharedArrayBufferAvailable = typeof SharedArrayBuffer !== 'undefined';

  let webgl2Available = false;
  try {
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      webgl2Available = Boolean(c.getContext('webgl2'));
    }
  } catch {
    webgl2Available = false;
  }

  const storage = await getStorageQuotaInfo();

  const videoEncoders: CodecProbeResult[] = [];
  const seenEnc = new Set<string>();
  for (const cand of VIDEO_ENCODER_CANDIDATES) {
    if (seenEnc.has(cand.codec)) continue;
    const res = await probeVideoEncoderConfig({
      codec: cand.codecString,
      width: 1280,
      height: 720,
      bitrate: 3_000_000,
      framerate: 30,
    });
    if (res.supported) {
      seenEnc.add(cand.codec);
      videoEncoders.push({ ...res, codec: cand.codec });
    } else if (cand.codec !== 'avc' || cand.codecString === 'avc1.640028') {
      if (!seenEnc.has(cand.codec)) {
        seenEnc.add(cand.codec);
        videoEncoders.push({ ...res, codec: cand.codec });
      }
    }
  }

  const audioEncoders: CodecProbeResult[] = [];
  for (const cand of AUDIO_ENCODER_CANDIDATES) {
    const res = await probeAudioEncoderConfig({
      codec: cand.codecString,
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
    audioEncoders.push({ ...res, codec: cand.codec });
  }

  const videoDecoders: CodecProbeResult[] = [];
  for (const cand of VIDEO_DECODER_CANDIDATES) {
    if (!videoDecoderAvailable || typeof VideoDecoder.isConfigSupported !== 'function') {
      videoDecoders.push({
        codec: cand.codec,
        codecString: cand.codecString,
        supported: false,
        hardwareAccelerated: false,
        reason: 'VideoDecoder API unavailable.',
      });
      continue;
    }
    try {
      const res = await VideoDecoder.isConfigSupported({ codec: cand.codecString });
      videoDecoders.push({
        codec: cand.codec,
        codecString: cand.codecString,
        supported: Boolean(res.supported),
        hardwareAccelerated: false,
      });
    } catch {
      videoDecoders.push({
        codec: cand.codec,
        codecString: cand.codecString,
        supported: false,
        hardwareAccelerated: false,
      });
    }
  }

  const canAvc = videoEncoders.some((e) => e.codec === 'avc' && e.supported);
  const canVp9 = videoEncoders.some((e) => e.codec === 'vp9' && e.supported);
  const canVp8 = videoEncoders.some((e) => e.codec === 'vp8' && e.supported);
  const canAac = audioEncoders.some((e) => e.codec === 'aac' && e.supported);
  const canOpus = audioEncoders.some((e) => e.codec === 'opus' && e.supported);

  let recommendedExportContainer: ExportContainer | null = null;
  let recommendedVideoCodec: ExportVideoCodec | null = null;
  let recommendedAudioCodec: ExportAudioCodec | null = null;

  if (canAvc) {
    recommendedExportContainer = 'mp4';
    recommendedVideoCodec = 'avc';
    recommendedAudioCodec = canAac ? 'aac' : canOpus ? 'opus' : null;
  } else if (canVp9 || canVp8) {
    recommendedExportContainer = 'webm';
    recommendedVideoCodec = canVp9 ? 'vp9' : 'vp8';
    recommendedAudioCodec = canOpus ? 'opus' : null;
  }

  const report: BrowserCapabilityReport = {
    detectedAt: new Date().toISOString(),
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    hardwareConcurrency: typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 1 : 1,
    webCodecsAvailable,
    videoDecoderAvailable,
    videoEncoderAvailable,
    audioDecoderAvailable,
    audioEncoderAvailable,
    offscreenCanvasAvailable,
    webgl2Available,
    webAudioAvailable,
    audioWorkletAvailable,
    opfsAvailable: storage.opfsSupported,
    indexedDbAvailable,
    sharedArrayBufferAvailable,
    storageQuotaBytes: storage.quotaBytes,
    storageUsageBytes: storage.usageBytes,
    videoEncoders,
    audioEncoders,
    videoDecoders,
    recommendedExportContainer,
    recommendedVideoCodec,
    recommendedAudioCodec,
  };

  cachedReport = report;
  return report;
}
