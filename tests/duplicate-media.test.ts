import { describe, expect, it } from "vitest";
import { findDuplicateMediaGroups, normalizeDuplicateTitle } from "../lib/duplicate-media";
import type { MediaItem } from "../types/media";

const makeItem = (overrides: Partial<MediaItem>): MediaItem => ({
  id: "device:1",
  title: "Movie Clip",
  artist: "Unknown",
  album: "Movies",
  uri: "file:///storage/Movie.mp4",
  duration: 120,
  mediaType: "video",
  addedAt: 1000,
  ...overrides,
});

describe("duplicate media detector", () => {
  it("normalizes copy suffixes and extensions", () => {
    expect(normalizeDuplicateTitle("Clip Name (1).mp4")).toBe("clip name");
    expect(normalizeDuplicateTitle("Track - copy")).toBe("track");
  });

  it("groups duplicate videos while preserving the best keeper", () => {
    const items: MediaItem[] = [
      makeItem({ id: "import:2", title: "Vacation (1)", addedAt: 2000 }),
      makeItem({ id: "device:1", title: "Vacation", thumbnailUri: "file:///thumb.jpg", addedAt: 1000 }),
      makeItem({ id: "device:3", title: "Unique Video", duration: 95 }),
    ];
    const groups = findDuplicateMediaGroups(items);
    expect(groups).toHaveLength(1);
    expect(groups[0].keeper.id).toBe("device:1");
    expect(groups[0].duplicates.map((d) => d.id)).toEqual(["import:2"]);
  });
});
