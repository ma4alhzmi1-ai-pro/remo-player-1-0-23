import { isExoPlayerSourceError, isLegacyExtractionFormat } from "./ffmpeg-extractor";

export type VideoPlaybackEngine = "media3";

export type VideoTrackLike = {
  id?: string;
  size: { width: number; height: number };
  bitrate?: number | null;
  isSupported?: boolean;
};

export type VideoQualityAnalysis = {
  currentLabel: string;
  shortestSide: number;
  isLowRes: boolean;
  needsUpscale: boolean;
  bestTrack: VideoTrackLike | null;
  betterTrack: VideoTrackLike | null;
  enhancementLabel: string | null;
};

export function preferredVideoPlaybackEngine(uriOrName: string, decoderMode: "auto" | "hardware" | "software" = "auto"): VideoPlaybackEngine {
  void uriOrName;
  void decoderMode;
  return "media3";
}

export function classifyResolutionLabel(width: number, height: number): { label: string; shortestSide: number; isLowRes: boolean } {
  const shortestSide = Math.min(width || 0, height || 0);
  if (shortestSide <= 0) return { label: "تلقائي", shortestSide: 0, isLowRes: false };
  if (shortestSide <= 180) return { label: "144p", shortestSide, isLowRes: true };
  if (shortestSide <= 280) return { label: "240p", shortestSide, isLowRes: true };
  if (shortestSide <= 380) return { label: "360p", shortestSide, isLowRes: true };
  if (shortestSide <= 540) return { label: "480p", shortestSide, isLowRes: false };
  if (shortestSide <= 760) return { label: "720p HD", shortestSide, isLowRes: false };
  if (shortestSide <= 1150) return { label: "1080p FHD", shortestSide, isLowRes: false };
  if (shortestSide <= 1600) return { label: "2K QHD", shortestSide, isLowRes: false };
  if (shortestSide <= 2400) return { label: "4K UHD", shortestSide, isLowRes: false };
  return { label: "8K UHD", shortestSide, isLowRes: false };
}

export function analyzeVideoResolutionQuality(
  tracks: VideoTrackLike[],
  currentTrack?: VideoTrackLike | null
): VideoQualityAnalysis {
  const supported = tracks.filter(
    (t) => t.isSupported !== false && t.size && t.size.width > 0 && t.size.height > 0
  );
  const sorted = [...supported].sort(
    (a, b) =>
      b.size.width * b.size.height - a.size.width * a.size.height ||
      (b.bitrate ?? 0) - (a.bitrate ?? 0)
  );
  const bestTrack = sorted[0] ?? null;
  const active = currentTrack && currentTrack.size?.width > 0 ? currentTrack : bestTrack;

  if (!active) {
    return {
      currentLabel: "تلقائي",
      shortestSide: 0,
      isLowRes: false,
      needsUpscale: false,
      bestTrack: null,
      betterTrack: null,
      enhancementLabel: null,
    };
  }

  const info = classifyResolutionLabel(active.size.width, active.size.height);
  const activeArea = active.size.width * active.size.height;
  const bestArea = bestTrack ? bestTrack.size.width * bestTrack.size.height : activeArea;
  const betterTrack = bestTrack && bestArea > activeArea ? bestTrack : null;

  if (betterTrack) {
    const betterInfo = classifyResolutionLabel(betterTrack.size.width, betterTrack.size.height);
    return {
      currentLabel: info.label,
      shortestSide: info.shortestSide,
      isLowRes: info.isLowRes,
      needsUpscale: false,
      bestTrack,
      betterTrack,
      enhancementLabel: `ترقية تلقائية إلى ${betterInfo.label}`,
    };
  }

  return {
    currentLabel: info.label,
    shortestSide: info.shortestSide,
    isLowRes: info.isLowRes,
    needsUpscale: info.isLowRes,
    bestTrack,
    betterTrack: null,
    enhancementLabel: info.isLowRes ? `تحسين الوضوح (${info.label} ← HD+)` : null,
  };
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
