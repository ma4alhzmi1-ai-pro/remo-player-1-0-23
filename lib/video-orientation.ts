import type { OrientationMode } from "./video-settings";

export type OrientationLockKey = "ALL" | "LANDSCAPE" | "PORTRAIT_UP";

/**
 * Resolves the ScreenOrientation lock key for a given video orientation mode.
 * Using "ALL" maps to Android's FULL_SENSOR, which follows phone posture even
 * when the system Auto-Rotate quick toggle is disabled.
 */
export function resolveOrientationLockKey(mode: OrientationMode): OrientationLockKey {
  if (mode === "landscape") return "LANDSCAPE";
  if (mode === "portrait") return "PORTRAIT_UP";
  return "ALL";
}

/**
 * Returns the target lock key when the user manually flips orientation
 * (works on phones without gyroscope/orientation sensors).
 */
export function nextManualOrientationLock(isLandscape: boolean): OrientationLockKey {
  return isLandscape ? "PORTRAIT_UP" : "LANDSCAPE";
}

/**
 * Human-readable Arabic label for the current orientation state.
 */
export function getOrientationStatusLabel(autoRotateEnabled: boolean, isLandscape: boolean): string {
  if (autoRotateEnabled) return "تلقائي";
  return isLandscape ? "أفقي" : "عمودي";
}
