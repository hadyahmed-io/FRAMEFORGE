import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import type {
  ExportProgress,
  ExportResult,
  ExportSettings,
  Microseconds,
  ProjectDocument,
} from '@shared/types';
import { MICROSECONDS_PER_SECOND } from '@shared/types';
import { sanitizeFileName } from '@shared/utils';
import { renderProjectAudioMixdown } from '@core/audio';
import { CompositionRenderer } from '@core/composition';
import { createScratchCanvas } from '@core/effects';
import { computeProjectDurationUs } from '@core/project';
import {
  frameDurationUs,
  frameRateToNumber,
  frameToMicroseconds,
  microsecondsToFrameFloor,
} from '@core/time';
import {
  probeAudioEncoderConfig,
  probeVideoEncoderConfig,
  resolveAudioCodecString,
  resolveVideoCodecString,
} from '@media/capabilities';
import { MediaFrameProvider } from '@media/decoding';

export interface ExportFramePlan {
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
  readonly durationUs: Microseconds;
  readonly totalFrames: number;
  readonly frameDurationUs: Microseconds;
  readonly timestampsUs: readonly Microseconds[];
}

export interface ExportValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

const MAX_VIDEO_ENCODE_QUEUE = 6;
const MAX_AUDIO_ENCODE_QUEUE = 12;

/**
 * Computes exact deterministic frame timestamps for the requested timeline export span.
 * Independently testable for integer and fractional frame rates.
 */
export function computeExportFramePlan(
  project: ProjectDocument,
  settings: ExportSettings
): ExportFramePlan {
  const projectDur = computeProjectDurationUs(project);
  const startUs = Math.max(0, Math.round(settings.rangeStartUs ?? 0));
  const rawEnd = settings.rangeEndUs !== null && settings.rangeEndUs > startUs
    ? Math.round(settings.rangeEndUs)
    : projectDur;
  const endUs = Math.max(startUs, rawEnd);
  const durationUs = Math.max(0, endUs - startUs);
  const singleFrameUs = frameDurationUs(settings.frameRate);
  const totalFrames =
    durationUs <= 0 ? 0 : Math.max(1, microsecondsToFrameFloor(durationUs, settings.frameRate));

  const timestampsUs: Microseconds[] = new Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    timestampsUs[i] = startUs + frameToMicroseconds(i, settings.frameRate);
  }

  return {
    startUs,
    endUs,
    durationUs,
    totalFrames,
    frameDurationUs: singleFrameUs,
    timestampsUs,
  };
}

/**
 * Validates container/codec pairing, dimensions, missing assets, and non-zero timeline duration
 * before allocating any encoder or GPU resources.
 */
export function validateExportConfiguration(
  project: ProjectDocument,
  settings: ExportSettings
): ExportValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (settings.width < 64 || settings.height < 64 || settings.width > 7680 || settings.height > 4320) {
    errors.push(`Unsupported export dimensions ${settings.width}×${settings.height}.`);
  }
  if (settings.width % 2 !== 0 || settings.height % 2 !== 0) {
    errors.push('Export width and height must be even numbers for YUV 4:2:0 video codecs.');
  }

  if (settings.container === 'mp4') {
    if (settings.videoCodec === 'vp8') {
      errors.push('VP8 video is not compatible with MP4 container. Choose H.264 (AVC), VP9, or switch container to WebM.');
    }
    if (settings.includeAudio && settings.audioCodec === 'opus') {
      warnings.push('MP4 with Opus has narrower player compatibility than AAC; consider AAC if supported.');
    }
  } else if (settings.container === 'webm') {
    if (settings.videoCodec === 'avc') {
      errors.push('H.264 (AVC) is not valid inside a WebM container. Choose VP9, VP8, AV1, or switch container to MP4.');
    }
    if (settings.includeAudio && settings.audioCodec === 'aac') {
      errors.push('AAC audio is not valid inside a WebM container. Choose Opus audio for WebM.');
    }
  }

  const plan = computeExportFramePlan(project, settings);
  if (plan.totalFrames <= 0) {
    errors.push('Timeline is empty or export range has zero duration. Add clips before exporting.');
  }

  const missingReferenced = new Set<string>();
  const assetMap = new Map(project.assets.map((a) => [a.id, a]));
  for (const clip of project.clips) {
    if (!clip.assetId) continue;
    const asset = assetMap.get(clip.assetId);
    if (!asset || asset.status === 'missing') {
      missingReferenced.add(asset?.label ?? clip.name);
    }
  }
  if (missingReferenced.size > 0) {
    warnings.push(
      `Missing media assets will render blank/silent: ${Array.from(missingReferenced).join(', ')}. Relink them in Media Library for complete output.`
    );
  }

  return { valid: errors.length === 0, errors, warnings };
}

export interface RunExportOptions {
  readonly project: ProjectDocument;
  readonly settings: ExportSettings;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: ExportProgress) => void;
}

/**
 * Full WebCodecs + Mediabunny non-linear export pipeline:
 * 1. Validates project & probes browser VideoEncoder/AudioEncoder capabilities via isConfigSupported().
 * 2. Renders multi-track audio mixdown via OfflineAudioContext and encodes with WebCodecs AudioEncoder.
 * 3. Renders composition frame-by-frame using the exact same CompositionRenderer as Preview,
 *    encodes via WebCodecs VideoEncoder with strict backpressure + VideoFrame.close() lifecycle.
 * 4. Interleaves & muxes encoded packets through Mediabunny into an authentic MP4 or WebM file.
 * 5. Handles cooperative cancellation and cleans up every browser resource deterministically.
 */
export async function exportProjectVideo(options: RunExportOptions): Promise<ExportResult> {
  const { project, settings, signal, onProgress } = options;
  const startedAt = performance.now();
  const warnings: string[] = [];

  const report = (
    stage: ExportProgress['stage'],
    percent: number,
    currentFrame: number,
    totalFrames: number,
    message: string,
    error?: string
  ) => {
    const elapsedMs = performance.now() - startedAt;
    const encodedFps = currentFrame > 0 && elapsedMs > 50 ? (currentFrame / elapsedMs) * 1000 : 0;
    const remainingFrames = Math.max(0, totalFrames - currentFrame);
    const estimatedRemainingMs =
      encodedFps > 0.1 && stage === 'rendering-video'
        ? Math.round((remainingFrames / encodedFps) * 1000)
        : null;
    onProgress?.({
      stage,
      percent: Math.min(100, Math.max(0, percent)),
      currentFrame,
      totalFrames,
      encodedFps,
      elapsedMs,
      estimatedRemainingMs,
      message,
      error,
    });
  };

  const checkAborted = () => {
    if (signal?.aborted) {
      throw new ExportCancelledError();
    }
  };

  // 1. Validate project & export configuration
  report('validating', 0, 0, 0, 'Validating project structure and export settings…');
  const validation = validateExportConfiguration(project, settings);
  warnings.push(...validation.warnings);
  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }
  checkAborted();

  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error(
      'WebCodecs VideoEncoder is not available in this browser. Export requires a WebCodecs-capable desktop browser (Chrome, Edge, Safari 17.4+, or Firefox 130+).'
    );
  }

  const plan = computeExportFramePlan(project, settings);
  const fpsNum = frameRateToNumber(settings.frameRate);

  // 2. Probe actual VideoEncoder capability via isConfigSupported()
  report('preparing', 2, 0, plan.totalFrames, 'Probing browser WebCodecs encoder support…');
  const videoCodecString = resolveVideoCodecString(settings.videoCodec, settings.width, settings.height);
  const baseVideoConfig: VideoEncoderConfig = {
    codec: videoCodecString,
    width: settings.width,
    height: settings.height,
    bitrate: settings.videoBitrate,
    framerate: fpsNum,
    ...(settings.videoCodec === 'avc' ? { avc: { format: 'avc' as const } } : {}),
  };

  const videoProbe = await probeVideoEncoderConfig(baseVideoConfig);
  if (!videoProbe.supported) {
    throw new Error(
      `Browser refused video encoder configuration (${videoCodecString} @ ${settings.width}×${settings.height}): ${videoProbe.reason ?? 'Codec unsupported.'} Try switching container/codec in Export Settings.`
    );
  }

  // Probe AudioEncoder if audio requested
  let encodeAudio = settings.includeAudio;
  const audioCodecString = resolveAudioCodecString(settings.audioCodec);
  const audioConfig: AudioEncoderConfig = {
    codec: audioCodecString,
    sampleRate: settings.audioSampleRate,
    numberOfChannels: settings.audioChannels,
    bitrate: settings.audioBitrate,
  };

  if (encodeAudio) {
    const audioProbe = await probeAudioEncoderConfig(audioConfig);
    if (!audioProbe.supported || typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
      encodeAudio = false;
      warnings.push(
        `Browser does not support WebCodecs ${settings.audioCodec.toUpperCase()} audio encoding (${audioProbe.reason ?? 'unavailable'}). Exporting video-only stream.`
      );
    }
  }
  checkAborted();

  // 3. Prepare renderer, frame provider, and Mediabunny muxer
  const canvas = createScratchCanvas(settings.width, settings.height);
  const ctx = canvas.getContext('2d', { alpha: false }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) {
    throw new Error('Could not acquire 2D composition rendering context for export.');
  }

  const renderer = new CompositionRenderer();
  const frameProvider = new MediaFrameProvider();
  frameProvider.syncAssets(project.assets);

  const target = new BufferTarget();
  const outputFormat =
    settings.container === 'mp4'
      ? new Mp4OutputFormat({ fastStart: 'in-memory' })
      : new WebMOutputFormat();
  const output = new Output({ format: outputFormat, target });

  const videoPacketSource = new EncodedVideoPacketSource(settings.videoCodec);
  output.addVideoTrack(videoPacketSource, { frameRate: fpsNum });

  const audioPacketSource = encodeAudio ? new EncodedAudioPacketSource(settings.audioCodec) : null;
  if (audioPacketSource) {
    output.addAudioTrack(audioPacketSource);
  }

  let videoEncoder: VideoEncoder | null = null;
  let audioEncoder: AudioEncoder | null = null;
  let videoMuxError: Error | null = null;
  let audioMuxError: Error | null = null;
  let videoMuxChain = Promise.resolve();
  let audioMuxChain = Promise.resolve();

  try {
    await output.start();

    // 4. Configure WebCodecs VideoEncoder
    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        const packet = EncodedPacket.fromEncodedChunk(chunk);
        videoMuxChain = videoMuxChain
          .then(() => videoPacketSource.add(packet, meta))
          .catch((err) => {
            videoMuxError = err instanceof Error ? err : new Error(String(err));
          });
      },
      error: (err) => {
        videoMuxError = err instanceof Error ? err : new Error(String(err));
      },
    });
    videoEncoder.configure({
      ...baseVideoConfig,
      hardwareAcceleration: videoProbe.hardwareAccelerated ? 'prefer-hardware' : 'prefer-software',
    });

    // 5. Render & Encode Audio track first (if enabled)
    if (encodeAudio && audioPacketSource) {
      report('rendering-audio', 5, 0, plan.totalFrames, 'Mixing multi-track audio via OfflineAudioContext…');
      const mixedBuffer = await renderProjectAudioMixdown(project, {
        startUs: plan.startUs,
        endUs: plan.endUs,
        sampleRate: settings.audioSampleRate,
        channels: settings.audioChannels,
      });
      checkAborted();

      if (mixedBuffer) {
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            const packet = EncodedPacket.fromEncodedChunk(chunk);
            audioMuxChain = audioMuxChain
              .then(() => audioPacketSource.add(packet, meta))
              .catch((err) => {
                audioMuxError = err instanceof Error ? err : new Error(String(err));
              });
          },
          error: (err) => {
            audioMuxError = err instanceof Error ? err : new Error(String(err));
          },
        });
        audioEncoder.configure(audioConfig);

        const chunkFrames = 1024;
        const channels = mixedBuffer.numberOfChannels;
        const sampleRate = mixedBuffer.sampleRate;
        const totalSamples = mixedBuffer.length;

        for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
          checkAborted();
          if (audioMuxError) throw audioMuxError;

          const framesThisChunk = Math.min(chunkFrames, totalSamples - offset);
          const planar = new Float32Array(framesThisChunk * channels);
          for (let ch = 0; ch < channels; ch++) {
            const chData = mixedBuffer.getChannelData(ch);
            planar.set(chData.subarray(offset, offset + framesThisChunk), ch * framesThisChunk);
          }

          const timestampUs = Math.round((offset / sampleRate) * MICROSECONDS_PER_SECOND);
          const audioData = new AudioData({
            format: 'f32-planar',
            sampleRate,
            numberOfFrames: framesThisChunk,
            numberOfChannels: channels,
            timestamp: timestampUs,
            data: planar,
          });

          try {
            while (audioEncoder.encodeQueueSize > MAX_AUDIO_ENCODE_QUEUE) {
              checkAborted();
              await yieldEventLoop();
            }
            audioEncoder.encode(audioData);
          } finally {
            audioData.close();
          }
        }

        await audioEncoder.flush();
        await audioMuxChain;
        if (audioMuxError) throw audioMuxError;
        audioPacketSource.close();
      }
    }

    // 6. Frame-by-frame Video Composition + Encoding Loop
    const keyframeInterval = Math.max(1, Math.round(fpsNum * 2));
    for (let frameIdx = 0; frameIdx < plan.totalFrames; frameIdx++) {
      checkAborted();
      if (videoMuxError) throw videoMuxError;

      const timelineUs = plan.timestampsUs[frameIdx]!;
      const outputPtsUs = frameToMicroseconds(frameIdx, settings.frameRate);

      await renderer.renderFrame(project, timelineUs, ctx, frameProvider, {
        width: settings.width,
        height: settings.height,
        projectWidth: project.settings.resolution.width,
        projectHeight: project.settings.resolution.height,
        backgroundColor: project.settings.backgroundColor,
        exactExport: true,
      });

      // Backpressure gate prevents GPU / RAM frame queue explosion
      while (videoEncoder.encodeQueueSize > MAX_VIDEO_ENCODE_QUEUE) {
        checkAborted();
        await yieldEventLoop();
      }

      const videoFrame = new VideoFrame(canvas, {
        timestamp: outputPtsUs,
        duration: plan.frameDurationUs,
      });
      try {
        videoEncoder.encode(videoFrame, { keyFrame: frameIdx % keyframeInterval === 0 });
      } finally {
        videoFrame.close();
      }

      const pct = 10 + ((frameIdx + 1) / plan.totalFrames) * 84;
      if (frameIdx % 2 === 0 || frameIdx === plan.totalFrames - 1) {
        report(
          'rendering-video',
          pct,
          frameIdx + 1,
          plan.totalFrames,
          `Encoding frame ${frameIdx + 1} / ${plan.totalFrames}`
        );
        await yieldEventLoop();
      }
    }

    // 7. Flush & Finalize Container
    report('muxing', 95, plan.totalFrames, plan.totalFrames, 'Flushing encoder buffers and interleaving tracks…');
    await videoEncoder.flush();
    await videoMuxChain;
    if (videoMuxError) throw videoMuxError;
    videoPacketSource.close();

    checkAborted();
    report('finalizing', 98, plan.totalFrames, plan.totalFrames, 'Finalizing container headers…');
    await output.finalize();

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0) {
      throw new Error('Container finalization produced an empty file.');
    }

    const mimeType = settings.container === 'mp4' ? 'video/mp4' : 'video/webm';
    const ext = settings.container === 'mp4' ? 'mp4' : 'webm';
    const fileName = `${sanitizeFileName(settings.fileName)}.${ext}`;
    const blob = new Blob([buffer], { type: mimeType });

    const elapsedMs = performance.now() - startedAt;
    report('completed', 100, plan.totalFrames, plan.totalFrames, `Export complete (${(blob.size / (1024 * 1024)).toFixed(2)} MB)`);

    return {
      blob,
      fileName,
      mimeType,
      sizeBytes: blob.size,
      durationUs: plan.durationUs,
      totalFrames: plan.totalFrames,
      elapsedMs,
      warnings,
    };
  } catch (err) {
    if (err instanceof ExportCancelledError || signal?.aborted) {
      await output.cancel().catch(() => {});
      report('cancelled', 0, 0, plan.totalFrames, 'Export cancelled by user.');
      throw new ExportCancelledError();
    }
    await output.cancel().catch(() => {});
    const message = err instanceof Error ? err.message : 'Unexpected export error.';
    report('error', 0, 0, plan.totalFrames, message, message);
    throw err;
  } finally {
    // Guaranteed resource cleanup on success, error, or cancellation
    try {
      if (videoEncoder && videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore
    }
    try {
      if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore
    }
    renderer.dispose();
    frameProvider.dispose();
  }
}

export class ExportCancelledError extends Error {
  constructor() {
    super('Export cancelled.');
    this.name = 'ExportCancelledError';
  }
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
