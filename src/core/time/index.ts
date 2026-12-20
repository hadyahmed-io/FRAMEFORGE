import {
  MICROSECONDS_PER_SECOND,
  type Microseconds,
  type RationalFrameRate,
} from '@shared/types';

/**
 * Greatest common divisor for rational frame rate normalization.
 */
export function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function normalizeFrameRate(fps: RationalFrameRate): RationalFrameRate {
  const num = Math.max(1, Math.round(fps.numerator));
  const den = Math.max(1, Math.round(fps.denominator));
  const d = gcd(num, den);
  return { numerator: num / d, denominator: den / d };
}

export function frameRateToNumber(fps: RationalFrameRate): number {
  return fps.numerator / fps.denominator;
}

export function formatFrameRate(fps: RationalFrameRate): string {
  const val = frameRateToNumber(fps);
  if (Number.isInteger(val)) return `${val}`;
  return val.toFixed(3).replace(/\.?0+$/, '');
}

/**
 * Exact duration of a single frame in integer microseconds.
 */
export function frameDurationUs(fps: RationalFrameRate): Microseconds {
  return Math.round((MICROSECONDS_PER_SECOND * fps.denominator) / fps.numerator);
}

/**
 * Drift-free conversion from integer frame index to integer microseconds.
 * Always computes directly from the frame index rather than accumulating additions.
 */
export function frameToMicroseconds(frameIndex: number, fps: RationalFrameRate): Microseconds {
  const safeFrame = Math.trunc(frameIndex);
  return Math.round((safeFrame * MICROSECONDS_PER_SECOND * fps.denominator) / fps.numerator);
}

/**
 * Converts integer microseconds to the containing (floor) frame index.
 */
export function microsecondsToFrameFloor(us: Microseconds, fps: RationalFrameRate): number {
  return Math.floor((Math.round(us) * fps.numerator) / (MICROSECONDS_PER_SECOND * fps.denominator));
}

/**
 * Converts integer microseconds to the nearest frame index.
 */
export function microsecondsToFrameNearest(us: Microseconds, fps: RationalFrameRate): number {
  return Math.round((Math.round(us) * fps.numerator) / (MICROSECONDS_PER_SECOND * fps.denominator));
}

/**
 * Quantizes any microsecond timestamp onto the exact frame grid for the given rational FPS.
 */
export function snapMicrosecondsToFrame(us: Microseconds, fps: RationalFrameRate): Microseconds {
  const frame = microsecondsToFrameNearest(us, fps);
  return frameToMicroseconds(frame, fps);
}

/**
 * Step forward or backward by `deltaFrames` on the exact frame grid without cumulative drift.
 */
export function stepFrame(
  currentUs: Microseconds,
  deltaFrames: number,
  fps: RationalFrameRate,
  minUs: Microseconds = 0,
  maxUs: Microseconds = Number.MAX_SAFE_INTEGER
): Microseconds {
  const currentFrame = microsecondsToFrameNearest(currentUs, fps);
  const nextFrame = Math.max(0, currentFrame + Math.trunc(deltaFrames));
  const nextUs = frameToMicroseconds(nextFrame, fps);
  return Math.min(maxUs, Math.max(minUs, nextUs));
}

/**
 * Converts timeline timestamp into clip source media timestamp accounting for in-point and speed.
 */
export function timelineToSourceTimeUs(
  timelineTimeUs: Microseconds,
  clipTimelineStartUs: Microseconds,
  clipSourceInUs: Microseconds,
  playbackRate: number
): Microseconds {
  const localDelta = timelineTimeUs - clipTimelineStartUs;
  return Math.round(clipSourceInUs + localDelta * playbackRate);
}

/**
 * Converts source media timestamp into timeline timestamp for a clip.
 */
export function sourceToTimelineTimeUs(
  sourceTimeUs: Microseconds,
  clipTimelineStartUs: Microseconds,
  clipSourceInUs: Microseconds,
  playbackRate: number
): Microseconds {
  const safeRate = playbackRate > 0 ? playbackRate : 1;
  return Math.round(clipTimelineStartUs + (sourceTimeUs - clipSourceInUs) / safeRate);
}

/**
 * Converts microseconds to floating-point seconds for browser media APIs (Web Audio / HTMLMediaElement).
 */
export function usToSeconds(us: Microseconds): number {
  return us / MICROSECONDS_PER_SECOND;
}

/**
 * Converts floating-point seconds to integer microseconds.
 */
export function secondsToUs(seconds: number): Microseconds {
  if (!Number.isFinite(seconds)) return 0;
  return Math.round(seconds * MICROSECONDS_PER_SECOND);
}

/**
 * Converts microseconds to integer audio sample offset at the given sample rate.
 */
export function usToAudioSample(us: Microseconds, sampleRate: number): number {
  return Math.round((us * sampleRate) / MICROSECONDS_PER_SECOND);
}

/**
 * Converts integer audio sample offset to integer microseconds.
 */
export function audioSampleToUs(sampleIndex: number, sampleRate: number): Microseconds {
  return Math.round((sampleIndex * MICROSECONDS_PER_SECOND) / sampleRate);
}

/**
 * Determines whether a rational frame rate uses SMPTE drop-frame notation (29.97 or 59.94).
 */
export function isDropFrameRate(fps: RationalFrameRate): boolean {
  const norm = normalizeFrameRate(fps);
  return (
    (norm.numerator === 30000 && norm.denominator === 1001) ||
    (norm.numerator === 60000 && norm.denominator === 1001)
  );
}

/**
 * Formats integer microseconds as SMPTE Timecode:
 *  - Non-Drop-Frame: HH:MM:SS:FF
 *  - Drop-Frame (29.97 / 59.94): HH:MM:SS;FF
 */
export function formatTimecode(us: Microseconds, fps: RationalFrameRate): string {
  const clampedUs = Math.max(0, Math.round(us));
  const totalFrames = microsecondsToFrameNearest(clampedUs, fps);
  const nominalFps = Math.round(frameRateToNumber(fps));
  const dropFrame = isDropFrameRate(fps);

  let displayFrameNumber = totalFrames;
  if (dropFrame && (nominalFps === 30 || nominalFps === 60)) {
    const dropFrames = nominalFps === 30 ? 2 : 4;
    const framesPerMin = nominalFps * 60 - dropFrames;
    const framesPer10Min = framesPerMin * 10 + dropFrames;
    const tenMinBlocks = Math.floor(totalFrames / framesPer10Min);
    const rem = totalFrames % framesPer10Min;
    const extraMinutes = rem > dropFrames ? Math.floor((rem - dropFrames) / framesPerMin) : 0;
    displayFrameNumber = totalFrames + dropFrames * (9 * tenMinBlocks + extraMinutes);
  }

  const frames = displayFrameNumber % nominalFps;
  const totalSeconds = Math.floor(displayFrameNumber / nominalFps);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);

  const pad = (n: number) => String(n).padStart(2, '0');
  const sep = dropFrame ? ';' : ':';
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${sep}${pad(frames)}`;
}

/**
 * Formats duration concisely for asset cards and status readouts (e.g., 01:24.5 or 00:08.2).
 */
export function formatDurationShort(us: Microseconds | null): string {
  if (us === null || !Number.isFinite(us) || us < 0) return '--:--';
  const totalSec = us / MICROSECONDS_PER_SECOND;
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${seconds.toFixed(1).padStart(4, '0')}`;
}
