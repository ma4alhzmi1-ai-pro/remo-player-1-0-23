import { describe, expect, it } from "vitest";

import { preferredVideoPlaybackEngine, shouldAdvanceAfterCompatibilityStop, shouldAttemptFfmpegExtraction } from "../lib/video-engine";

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
});
