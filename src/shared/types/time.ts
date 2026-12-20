/**
 * Canonical internal time unit: integer microseconds (1 second = 1,000,000 µs).
 * Safe integer range covers ~285 years without floating-point precision loss.
 */
export type Microseconds = number;

export const MICROSECONDS_PER_SECOND = 1_000_000;
export const MICROSECONDS_PER_MILLISECOND = 1_000;

/**
 * Exact rational frame rate representation supporting integer and NTSC fractional rates.
 * Examples:
 *  - 24 fps     => { numerator: 24, denominator: 1 }
 *  - 23.976 fps => { numerator: 24000, denominator: 1001 }
 *  - 29.97 fps  => { numerator: 30000, denominator: 1001 }
 *  - 30 fps     => { numerator: 30, denominator: 1 }
 *  - 59.94 fps  => { numerator: 60000, denominator: 1001 }
 *  - 60 fps     => { numerator: 60, denominator: 1 }
 */
export interface RationalFrameRate {
  readonly numerator: number;
  readonly denominator: number;
}

export interface TimeRange {
  readonly startUs: Microseconds;
  readonly endUs: Microseconds;
}
