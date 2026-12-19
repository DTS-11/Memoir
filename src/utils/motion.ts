import { Easing, ReduceMotion } from "react-native-reanimated";

export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

export const SPRING_SETTLE = {
  duration: 320,
  dampingRatio: 1,
  reduceMotion: ReduceMotion.System,
} as const;

export const SPRING_SNAP = {
  duration: 340,
  dampingRatio: 0.82,
  reduceMotion: ReduceMotion.System,
} as const;

export const SPRING_SHEET = {
  duration: 300,
  dampingRatio: 0.84,
  reduceMotion: ReduceMotion.System,
} as const;

/**
 * Apple's exponential-decay momentum projection.
 * Tells us where a flick would rest if it kept decelerating.
 */
export function project(velocity: number, decelerationRate = 0.998): number {
  "worklet";
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Rubber-band resistance past a hard edge.
 */
export function rubberband(
  overshoot: number,
  dimension: number,
  constant = 0.55,
): number {
  "worklet";
  const safeDim = Math.max(1, dimension);
  return (overshoot * safeDim * constant) / (safeDim + constant * Math.abs(overshoot));
}

export function clamp(value: number, min: number, max: number): number {
  "worklet";
  return Math.max(min, Math.min(max, value));
}
