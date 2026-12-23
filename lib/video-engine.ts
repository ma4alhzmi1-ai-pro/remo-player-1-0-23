import { isExoPlayerSourceError, isLegacyExtractionFormat } from "./ffmpeg-extractor";

export type VideoPlaybackEngine = "media3";

export function preferredVideoPlaybackEngine(uriOrName: string, decoderMode: "auto" | "hardware" | "software" = "auto"): VideoPlaybackEngine {
  void uriOrName;
  void decoderMode;
  return "media3";
}

/** Compatibility predicate retained for the legacy extraction test/API surface. */
export function shouldAttemptFfmpegExtraction(uriOrName?: string | null, errorMessage?: string | null): boolean {
  return isLegacyExtractionFormat(uriOrName) || isExoPlayerSourceError(errorMessage);
}

export function shouldAdvanceAfterCompatibilityStop(input: {
  hasStarted: boolean;
  hasError: boolean;
  isNavigating: boolean;
  isRepeatingOne: boolean;
  isAutoAdvancing: boolean;
}): boolean {
  return input.hasStarted && !input.hasError && !input.isNavigating && !input.isRepeatingOne && !input.isAutoAdvancing;
}
