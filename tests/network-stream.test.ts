import { describe, expect, it } from "vitest";
import { createNetworkMediaItem, detectStreamProtocol, inferStreamMediaType, validateStreamUrl } from "../lib/network-stream";

describe("network stream helper", () => {
  it("validates and normalizes stream urls", () => {
    expect(validateStreamUrl("").valid).toBe(false);
    const res = validateStreamUrl("example.com/live/stream.m3u8");
    expect(res.valid).toBe(true);
    expect(res.normalizedUrl).toBe("https://example.com/live/stream.m3u8");
    expect(detectStreamProtocol(res.normalizedUrl)).toBe("HLS");
  });

  it("infers audio vs video stream media types and builds media item", () => {
    expect(inferStreamMediaType("https://cdn.site/song.mp3")).toBe("audio");
    expect(inferStreamMediaType("https://cdn.site/movie.mp4")).toBe("video");
    const item = createNetworkMediaItem("https://cdn.site/channel.m3u8", "القناة الرياضية");
    expect(item.mediaType).toBe("video");
    expect(item.title).toBe("القناة الرياضية");
    expect(item.artist).toContain("HLS");
  });
});
