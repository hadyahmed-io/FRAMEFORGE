import type { Microseconds, RationalFrameRate } from '@shared/types';
import { MICROSECONDS_PER_SECOND } from '@shared/types';
import { stepFrame } from '@core/time';

export interface PlaybackClockState {
  readonly isPlaying: boolean;
  readonly currentTimeUs: Microseconds;
  readonly playbackRate: number;
  readonly loop: boolean;
  readonly durationUs: Microseconds;
  readonly inPointUs: Microseconds | null;
  readonly outPointUs: Microseconds | null;
}

export type PlaybackClockListener = (state: PlaybackClockState) => void;

/**
 * Central drift-free playback clock coordinating video preview, audio graph,
 * timeline playhead, animation evaluation, and transitions.
 *
 * Uses monotonic wall clock anchored at play/seek time (with optional AudioContext
 * clock provider) so frame jitter never accumulates drift over long playback sessions.
 */
export class PlaybackClock {
  private isPlaying = false;
  private currentTimeUs: Microseconds = 0;
  private playbackRate = 1;
  private loop = false;
  private durationUs: Microseconds = 10_000_000;
  private inPointUs: Microseconds | null = null;
  private outPointUs: Microseconds | null = null;
  private frameRate: RationalFrameRate = { numerator: 30, denominator: 1 };

  private anchorTimelineUs: Microseconds = 0;
  private anchorClockSec = 0;
  private rafId: number | null = null;
  private externalClockSec: (() => number | null) | null = null;
  private readonly listeners = new Set<PlaybackClockListener>();

  setExternalClockProvider(provider: (() => number | null) | null): void {
    this.externalClockSec = provider;
    if (this.isPlaying) {
      this.reanchor();
    }
  }

  configure(params: {
    durationUs?: Microseconds;
    frameRate?: RationalFrameRate;
    inPointUs?: Microseconds | null;
    outPointUs?: Microseconds | null;
  }): void {
    if (params.durationUs !== undefined) {
      this.durationUs = Math.max(0, Math.round(params.durationUs));
    }
    if (params.frameRate !== undefined) {
      this.frameRate = params.frameRate;
    }
    if (params.inPointUs !== undefined) {
      this.inPointUs = params.inPointUs;
    }
    if (params.outPointUs !== undefined) {
      this.outPointUs = params.outPointUs;
    }
    this.emit();
  }

  getState(): PlaybackClockState {
    return {
      isPlaying: this.isPlaying,
      currentTimeUs: this.currentTimeUs,
      playbackRate: this.playbackRate,
      loop: this.loop,
      durationUs: this.durationUs,
      inPointUs: this.inPointUs,
      outPointUs: this.outPointUs,
    };
  }

  play(rate?: number): void {
    if (rate !== undefined && rate !== 0) {
      this.playbackRate = rate;
    } else if (this.playbackRate === 0) {
      this.playbackRate = 1;
    }

    const { startUs, endUs } = this.getBounds();
    if (this.playbackRate > 0 && this.currentTimeUs >= endUs && endUs > startUs) {
      this.currentTimeUs = startUs;
    } else if (this.playbackRate < 0 && this.currentTimeUs <= startUs && endUs > startUs) {
      this.currentTimeUs = endUs;
    }

    this.isPlaying = true;
    this.reanchor();
    this.startLoop();
    this.emit();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.syncCurrentTime();
    this.isPlaying = false;
    this.stopLoop();
    this.emit();
  }

  togglePlay(): void {
    if (this.isPlaying) this.pause();
    else this.play(1);
  }

  stop(): void {
    this.isPlaying = false;
    this.stopLoop();
    this.playbackRate = 1;
    this.currentTimeUs = this.inPointUs ?? 0;
    this.emit();
  }

  seek(timeUs: Microseconds): void {
    const maxBound = Math.max(this.durationUs, 0);
    this.currentTimeUs = Math.max(0, Math.min(Math.round(timeUs), maxBound > 0 ? maxBound : Math.round(timeUs)));
    if (this.isPlaying) {
      this.reanchor();
    }
    this.emit();
  }

  stepFrames(deltaFrames: number): void {
    this.pause();
    const maxUs = Math.max(this.durationUs, this.currentTimeUs + 1_000_000);
    this.currentTimeUs = stepFrame(this.currentTimeUs, deltaFrames, this.frameRate, 0, maxUs);
    this.emit();
  }

  setPlaybackRate(rate: number): void {
    if (rate === 0) {
      this.pause();
      return;
    }
    this.syncCurrentTime();
    this.playbackRate = rate;
    if (this.isPlaying) {
      this.reanchor();
    }
    this.emit();
  }

  /** J-K-L professional shuttle control */
  shuttle(direction: 'reverse' | 'stop' | 'forward'): void {
    if (direction === 'stop') {
      this.pause();
      this.playbackRate = 1;
      this.emit();
      return;
    }
    const speeds = [1, 2, 4];
    if (direction === 'forward') {
      if (!this.isPlaying || this.playbackRate < 0) {
        this.play(1);
      } else {
        const idx = speeds.indexOf(this.playbackRate);
        const next = speeds[Math.min(speeds.length - 1, idx + 1)] ?? 2;
        this.setPlaybackRate(next);
      }
    } else {
      if (!this.isPlaying || this.playbackRate > 0) {
        this.play(-1);
      } else {
        const idx = speeds.indexOf(Math.abs(this.playbackRate));
        const next = -(speeds[Math.min(speeds.length - 1, idx + 1)] ?? 2);
        this.setPlaybackRate(next);
      }
    }
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
    this.emit();
  }

  subscribe(listener: PlaybackClockListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.stopLoop();
    this.listeners.clear();
  }

  private getClockSeconds(): number {
    const ext = this.externalClockSec?.();
    if (typeof ext === 'number' && Number.isFinite(ext)) {
      return ext;
    }
    return performance.now() / 1000;
  }

  private reanchor(): void {
    this.anchorTimelineUs = this.currentTimeUs;
    this.anchorClockSec = this.getClockSeconds();
  }

  private getBounds(): { startUs: Microseconds; endUs: Microseconds } {
    const startUs = this.inPointUs ?? 0;
    const endUs =
      this.outPointUs !== null && this.outPointUs > startUs
        ? this.outPointUs
        : Math.max(startUs, this.durationUs);
    return { startUs, endUs };
  }

  private syncCurrentTime(): void {
    if (!this.isPlaying) return;
    const nowSec = this.getClockSeconds();
    const elapsedUs = Math.round((nowSec - this.anchorClockSec) * MICROSECONDS_PER_SECOND * this.playbackRate);
    const nextUs = this.anchorTimelineUs + elapsedUs;
    const { startUs, endUs } = this.getBounds();

    if (this.playbackRate > 0 && endUs > startUs && nextUs >= endUs) {
      if (this.loop) {
        const span = endUs - startUs;
        this.currentTimeUs = startUs + ((nextUs - startUs) % span);
        this.reanchor();
      } else {
        this.currentTimeUs = endUs;
        this.isPlaying = false;
        this.stopLoop();
      }
      return;
    }

    if (this.playbackRate < 0 && nextUs <= startUs) {
      if (this.loop && endUs > startUs) {
        this.currentTimeUs = endUs;
        this.reanchor();
      } else {
        this.currentTimeUs = startUs;
        this.isPlaying = false;
        this.stopLoop();
      }
      return;
    }

    this.currentTimeUs = Math.max(0, nextUs);
  }

  private startLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame === 'undefined') return;
    const tick = () => {
      if (!this.isPlaying) {
        this.rafId = null;
        return;
      }
      this.syncCurrentTime();
      this.emit();
      if (this.isPlaying) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  private emit(): void {
    const snap = this.getState();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
