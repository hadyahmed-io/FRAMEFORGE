/// <reference lib="webworker" />

export interface WaveformWorkerRequest {
  readonly type: 'extract';
  readonly taskId: string;
  readonly assetId: string;
  readonly sampleRate: number;
  readonly durationUs: number;
  readonly channels: number;
  /** Mixed mono Float32Array transferred zero-copy */
  readonly pcm: Float32Array;
  readonly binSizes: readonly number[];
}

export interface WaveformWorkerCancel {
  readonly type: 'cancel';
  readonly taskId: string;
}

export interface WaveformWorkerResponse {
  readonly type: 'result' | 'error';
  readonly taskId: string;
  readonly assetId: string;
  readonly levels?: { readonly samplesPerBin: number; readonly peaks: number[] }[];
  readonly error?: string;
}

const cancelledTasks = new Set<string>();

self.onmessage = (event: MessageEvent<WaveformWorkerRequest | WaveformWorkerCancel>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    cancelledTasks.add(msg.taskId);
    return;
  }

  try {
    const levels: { samplesPerBin: number; peaks: number[] }[] = [];
    const pcm = msg.pcm;
    const len = pcm.length;

    for (const samplesPerBin of msg.binSizes) {
      if (cancelledTasks.has(msg.taskId)) {
        cancelledTasks.delete(msg.taskId);
        return;
      }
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
      levels.push({ samplesPerBin, peaks });
    }

    const res: WaveformWorkerResponse = {
      type: 'result',
      taskId: msg.taskId,
      assetId: msg.assetId,
      levels,
    };
    self.postMessage(res);
  } catch (err) {
    const res: WaveformWorkerResponse = {
      type: 'error',
      taskId: msg.taskId,
      assetId: msg.assetId,
      error: err instanceof Error ? err.message : 'Waveform worker failed.',
    };
    self.postMessage(res);
  }
};
