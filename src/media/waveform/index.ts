import type { WaveformData, WaveformMipLevel } from '@shared/types';
import { secondsToUs } from '@core/time';
import { createId } from '@shared/utils';
import { loadWaveformCache, saveWaveformCache } from '../storage';
import type { WaveformWorkerRequest, WaveformWorkerResponse } from '../workers/waveform.worker';

const DEFAULT_BIN_SIZES = [64, 256, 1024, 4096] as const;
const MAX_AUDIO_DECODE_BYTES = 80 * 1024 * 1024; // Avoid OOM decoding gigantic raw files at once

const inMemoryWaveformCache = new Map<string, WaveformData>();

let sharedWaveformWorker: Worker | null = null;
const pendingWorkerTasks = new Map<
  string,
  { resolve: (levels: WaveformMipLevel[]) => void; reject: (err: Error) => void }
>();

function getWaveformWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!sharedWaveformWorker) {
    try {
      sharedWaveformWorker = new Worker(
        new URL('../workers/waveform.worker.ts', import.meta.url),
        { type: 'module' }
      );
      sharedWaveformWorker.onmessage = (e: MessageEvent<WaveformWorkerResponse>) => {
        const pending = pendingWorkerTasks.get(e.data.taskId);
        if (!pending) return;
        pendingWorkerTasks.delete(e.data.taskId);
        if (e.data.type === 'result' && e.data.levels) {
          pending.resolve(e.data.levels);
        } else {
          pending.reject(new Error(e.data.error ?? 'Waveform worker error.'));
        }
      };
      sharedWaveformWorker.onerror = () => {
        for (const pending of pendingWorkerTasks.values()) {
          pending.reject(new Error('Waveform worker terminated unexpectedly.'));
        }
        pendingWorkerTasks.clear();
        sharedWaveformWorker = null;
      };
    } catch {
      return null;
    }
  }
  return sharedWaveformWorker;
}

export function disposeWaveformWorker(): void {
  if (sharedWaveformWorker) {
    sharedWaveformWorker.terminate();
    sharedWaveformWorker = null;
  }
  pendingWorkerTasks.clear();
}

/**
 * Pure synchronous peak pyramid calculation (used directly in unit tests & workerless fallback).
 */
export function computeWaveformLevelsSync(
  pcm: Float32Array,
  binSizes: readonly number[] = DEFAULT_BIN_SIZES
): WaveformMipLevel[] {
  const len = pcm.length;
  return binSizes.map((samplesPerBin) => {
    const binCount = Math.max(1, Math.ceil(len / samplesPerBin));
    const peaks = new Array<number>(binCount * 2);
    for (let b = 0; b < binCount; b++) {
      const start = b * samplesPerBin;
      const end = Math.min(len, start + samplesPerBin);
      let min = 0;
      let max = 0;
      for (let i = start; i < end; i++) {
        const s = pcm[i]!;
        if (s < min) min = s;
        if (s > max) max = s;
      }
      peaks[b * 2] = Math.round(min * 1000) / 1000;
      peaks[b * 2 + 1] = Math.round(max * 1000) / 1000;
    }
    return { samplesPerBin, peaks };
  });
}

function downmixToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const channels = buffer.numberOfChannels;
  const mono = new Float32Array(len);
  if (channels === 1) {
    mono.set(buffer.getChannelData(0));
    return mono;
  }
  const scale = 1 / channels;
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] = mono[i]! + data[i]! * scale;
    }
  }
  return mono;
}

export async function generateWaveformForBlob(
  assetId: string,
  blob: Blob
): Promise<WaveformData | null> {
  const cached = inMemoryWaveformCache.get(assetId) ?? (await loadWaveformCache(assetId).catch(() => null));
  if (cached) {
    inMemoryWaveformCache.set(assetId, cached);
    return cached;
  }

  if (blob.size > MAX_AUDIO_DECODE_BYTES) {
    return null;
  }

  const AudioCtx =
    typeof AudioContext !== 'undefined'
      ? AudioContext
      : (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
    const mono = downmixToMono(audioBuffer);
    const sampleRate = audioBuffer.sampleRate;
    const durationUs = secondsToUs(audioBuffer.duration);
    const channels = audioBuffer.numberOfChannels;

    const worker = getWaveformWorker();
    let levels: WaveformMipLevel[];
    if (worker) {
      try {
        levels = await new Promise<WaveformMipLevel[]>((resolve, reject) => {
          const taskId = createId('wf');
          pendingWorkerTasks.set(taskId, { resolve, reject });
          const req: WaveformWorkerRequest = {
            type: 'extract',
            taskId,
            assetId,
            sampleRate,
            durationUs,
            channels,
            pcm: mono,
            binSizes: DEFAULT_BIN_SIZES,
          };
          worker.postMessage(req, [mono.buffer]);
        });
      } catch {
        // Fallback if worker failed after transfer isn't possible on detached mono, re-downmix
        levels = computeWaveformLevelsSync(downmixToMono(audioBuffer));
      }
    } else {
      levels = computeWaveformLevelsSync(mono);
    }

    const result: WaveformData = {
      assetId,
      sampleRate,
      durationUs,
      channels,
      levels,
    };

    inMemoryWaveformCache.set(assetId, result);
    await saveWaveformCache(result).catch(() => {});
    return result;
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function getCachedWaveform(assetId: string): Promise<WaveformData | null> {
  const mem = inMemoryWaveformCache.get(assetId);
  if (mem) return mem;
  const stored = await loadWaveformCache(assetId).catch(() => null);
  if (stored) {
    inMemoryWaveformCache.set(assetId, stored);
  }
  return stored;
}

export function getCachedWaveformSync(assetId: string): WaveformData | null {
  return inMemoryWaveformCache.get(assetId) ?? null;
}

/**
 * Selects the optimal precomputed mip level for the current timeline pixel density.
 */
export function selectWaveformMipLevel(
  waveform: WaveformData,
  samplesPerPixel: number
): WaveformMipLevel {
  const sorted = waveform.levels;
  let chosen = sorted[0]!;
  for (const level of sorted) {
    if (level.samplesPerBin <= samplesPerPixel) {
      chosen = level;
    } else {
      break;
    }
  }
  return chosen;
}
