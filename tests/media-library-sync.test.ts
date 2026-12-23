import { describe, expect, it } from "vitest";
import {
  computeDeviceLibrarySignature,
  reconcileDeviceLibraryItems,
  type DeviceAssetSnapshot,
} from "../lib/media-library-sync";
import type { MediaItem } from "../types/media";

const snap = (partial: Partial<DeviceAssetSnapshot> & { id: string }): DeviceAssetSnapshot => ({
  filename: "Clip.mp4",
  mediaType: "video",
  uri: `file:///storage/emulated/0/Download/${partial.id}.mp4`,
  duration: 30,
  modificationTime: 1000,
  albumId: "1",
  albumTitle: "Download",
  ...partial,
});

describe("media library live sync reconciliation", () => {
  it("adds new files, drops deleted files, and preserves favorites/thumbnails for unchanged files", () => {
    const existing: MediaItem[] = [
      {
        id: "device:a",
        title: "Old Keep",
        artist: "فيديو محلي",
        album: "Download",
        uri: "file:///storage/emulated/0/Download/a.mp4",
        duration: 30,
        mediaType: "video",
        addedAt: 1000,
        thumbnailUri: "file:///cache/thumb-a.jpg",
        isFavorite: true,
      },
      {
        id: "device:deleted",
        title: "Deleted",
        artist: "فيديو محلي",
        album: "Download",
        uri: "file:///storage/emulated/0/Download/deleted.mp4",
        duration: 10,
        mediaType: "video",
        addedAt: 900,
      },
    ];

    const res = reconcileDeviceLibraryItems(existing, [
      snap({ id: "a", filename: "Old Keep.mp4", modificationTime: 1000 }),
      snap({ id: "new1", filename: "New Clip.mp4", modificationTime: 2000 }),
    ]);

    expect(res.items.map((i) => i.id)).toEqual(["device:new1", "device:a"]);
    const kept = res.items.find((i) => i.id === "device:a")!;
    expect(kept.thumbnailUri).toBe("file:///cache/thumb-a.jpg");
    expect(kept.isFavorite).toBe(true);
    expect(res.assetsNeedingInfo.map((a) => a.id)).toEqual(["new1"]);
    expect(res.assetsNeedingThumbnail.map((a) => a.id)).toEqual(["new1"]);
  });

  it("detects moved files when folder/album or uri changes even if duration is unchanged", () => {
    const existing: MediaItem[] = [
      {
        id: "device:m1",
        title: "Movie",
        artist: "فيديو محلي",
        album: "Download",
        uri: "file:///storage/emulated/0/Download/Movie.mp4",
        duration: 120,
        mediaType: "video",
        addedAt: 1000,
        thumbnailUri: "file:///cache/thumb-m1.jpg",
        isFavorite: true,
      },
    ];

    const movedSnapshot = snap({
      id: "m1",
      filename: "Movie.mp4",
      uri: "file:///storage/emulated/0/Movies/Movie.mp4",
      albumId: "2",
      albumTitle: "Movies",
      modificationTime: 1000,
    });

    const sig1 = computeDeviceLibrarySignature([snap({ id: "m1", filename: "Movie.mp4" })]);
    const sig2 = computeDeviceLibrarySignature([movedSnapshot]);
    expect(sig1).not.toBe(sig2);

    const res = reconcileDeviceLibraryItems(existing, [movedSnapshot]);
    expect(res.items).toHaveLength(1);
    expect(res.items[0].album).toBe("Movies");
    expect(res.items[0].uri).toBe("file:///storage/emulated/0/Movies/Movie.mp4");
    expect(res.items[0].isFavorite).toBe(true);
    expect(res.assetsNeedingInfo.map((a) => a.id)).toEqual(["m1"]);
  });
});
