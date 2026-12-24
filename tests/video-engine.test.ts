import { describe, expect, it } from "vitest";

import { analyzeVideoResolutionQuality, preferredVideoPlaybackEngine, shouldAdvanceAfterCompatibilityStop, shouldAttemptFfmpegExtraction } from "../lib/video-engine";

describe("video playback engine selection", () => {
  it("routes every file through Media3, including legacy extensions", () => {
    expect(preferredVideoPlaybackEngine("camera-recording.MVR")).toBe("media3");
    expect(preferredVideoPlaybackEngine("archive.mp5", "software")).toBe("media3");
  });

  it("keeps common MP4 and FLV files on Media3 before a decoder error", () => {
    expect(preferredVideoPlaybackEngine("movie.mp4")).toBe("media3");
    expect(preferredVideoPlaybackEngine("legacy.flv")).toBe("media3");
  });

  it("requests FFmpeg preparation only for legacy/source errors", () => {
    expect(shouldAttemptFfmpegExtraction("archive.mvr")).toBe(true);
    expect(shouldAttemptFfmpegExtraction("movie.mp4", "Source error: extractor failed")).toBe(true);
    expect(shouldAttemptFfmpegExtraction("movie.mp4", "Network is slow")).toBe(false);
  });

  it("does not advance after a compatibility stop before first play", () => {
    expect(shouldAdvanceAfterCompatibilityStop({ hasStarted: false, hasError: true, isNavigating: false, isRepeatingOne: false, isAutoAdvancing: false })).toBe(false);
    expect(shouldAdvanceAfterCompatibilityStop({ hasStarted: false, hasError: false, isNavigating: false, isRepeatingOne: false, isAutoAdvancing: false })).toBe(false);
    expect(shouldAdvanceAfterCompatibilityStop({ hasStarted: true, hasError: false, isNavigating: false, isRepeatingOne: false, isAutoAdvancing: false })).toBe(true);
  });
  it("detects low-res 144p/240p videos and selects higher adaptive tracks when available", () => {
    const fixedLow = analyzeVideoResolutionQuality([{ size: { width: 426, height: 240 }, isSupported: true }]);
    expect(fixedLow.currentLabel).toBe("240p");
    expect(fixedLow.isLowRes).toBe(true);
    expect(fixedLow.needsUpscale).toBe(true);

    const adaptive = analyzeVideoResolutionQuality(
      [
        { id: "low", size: { width: 256, height: 144 }, isSupported: true },
        { id: "hd", size: { width: 1280, height: 720 }, isSupported: true },
      ],
      { id: "low", size: { width: 256, height: 144 }, isSupported: true }
    );
    expect(adaptive.currentLabel).toBe("144p");
    expect(adaptive.betterTrack?.id).toBe("hd");
    expect(adaptive.needsUpscale).toBe(false);
  });

  it("classifies 2K QHD, 4K UHD, and 8K UHD high-resolution tracks accurately", () => {
    expect(analyzeVideoResolutionQuality([{ size: { width: 2560, height: 1440 }, isSupported: true }]).currentLabel).toBe("2K QHD");
    expect(analyzeVideoResolutionQuality([{ size: { width: 3840, height: 2160 }, isSupported: true }]).currentLabel).toBe("4K UHD");
    expect(analyzeVideoResolutionQuality([{ size: { width: 7680, height: 4320 }, isSupported: true }]).currentLabel).toBe("8K UHD");
  });
});
