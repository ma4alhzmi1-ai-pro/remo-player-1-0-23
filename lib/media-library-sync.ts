import { parseArtistAndTitle } from "./media-utils";
import type { MediaItem } from "../types/media";

export type DeviceAssetSnapshot = {
  id: string;
  filename: string;
  mediaType: "audio" | "video";
  uri: string;
  duration?: number;
  modificationTime?: number;
  creationTime?: number;
  albumId?: string;
  albumTitle?: string;
};

export function computeDeviceLibrarySignature(
  snapshots: DeviceAssetSnapshot[],
  removedLocalIds: string[] = []
): string {
  const assetSig = [...snapshots]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((asset) => {
      const mod = Math.round(asset.modificationTime || asset.creationTime || 0);
      const dur = Math.round((asset.duration || 0) * 10);
      return `${asset.id}|${asset.uri}|${asset.filename}|${mod}|${dur}|${asset.albumId ?? ""}|${asset.albumTitle ?? ""}`;
    })
    .join(";");
  const localSig = removedLocalIds.length ? `::removed:${[...removedLocalIds].sort().join(",")}` : "";
  return `${snapshots.length}::${assetSig}${localSig}`;
}

export type ReconcileDeviceResult = {
  items: MediaItem[];
  assetsNeedingInfo: DeviceAssetSnapshot[];
  assetsNeedingThumbnail: DeviceAssetSnapshot[];
};

export function reconcileDeviceLibraryItems(
  currentItems: MediaItem[],
  snapshots: DeviceAssetSnapshot[],
  options: { removedLocalIds?: string[]; forceLocalUriRefresh?: boolean } = {}
): ReconcileDeviceResult {
  const removedLocalSet = new Set(options.removedLocalIds ?? []);
  const existingDeviceById = new Map<string, MediaItem>();
  const nonDeviceItems: MediaItem[] = [];

  for (const item of currentItems) {
    if (item.id.startsWith("device:")) {
      existingDeviceById.set(item.id, item);
    } else if (!removedLocalSet.has(item.id)) {
      nonDeviceItems.push(item);
    }
  }

  const assetsNeedingInfo: DeviceAssetSnapshot[] = [];
  const assetsNeedingThumbnail: DeviceAssetSnapshot[] = [];
  const nextDeviceItems: MediaItem[] = [];

  for (const asset of snapshots) {
    const id = `device:${asset.id}`;
    const existing = existingDeviceById.get(id);
    const isVideo = asset.mediaType === "video";
    const parsed = parseArtistAndTitle(asset.filename);
    const modifiedAt = asset.modificationTime || asset.creationTime || existing?.addedAt || Date.now();
    const duration = Math.max(0, asset.duration ?? 0);
    const album = asset.albumTitle?.trim() || (isVideo ? "مقاطع الفيديو" : "الموسيقى المحلية");

    if (existing) {
      const albumChanged = Boolean(asset.albumTitle?.trim() && existing.album !== asset.albumTitle.trim());
      const modChanged = Boolean(asset.modificationTime && existing.addedAt !== asset.modificationTime);
      const uriChanged = Boolean(asset.uri && asset.uri.startsWith("file://") && existing.uri !== asset.uri);
      const titleChanged = existing.title !== parsed.title;
      const unresolvedContentUri = existing.uri.startsWith("content://");
      const movedOrUpdated = Boolean(
        options.forceLocalUriRefresh || albumChanged || modChanged || uriChanged || titleChanged || unresolvedContentUri
      );

      if (movedOrUpdated) {
        assetsNeedingInfo.push(asset);
      }
      if (!existing.thumbnailUri || modChanged) {
        assetsNeedingThumbnail.push(asset);
      }

      nextDeviceItems.push({
        ...existing,
        title: parsed.title,
        artist: isVideo ? "فيديو محلي" : parsed.artist,
        album,
        uri: uriChanged ? asset.uri : existing.uri || asset.uri,
        duration,
        addedAt: modifiedAt,
        thumbnailUri: modChanged ? undefined : existing.thumbnailUri,
      });
    } else {
      assetsNeedingInfo.push(asset);
      assetsNeedingThumbnail.push(asset);
      nextDeviceItems.push({
        id,
        title: parsed.title,
        artist: isVideo ? "فيديو محلي" : parsed.artist,
        album,
        uri: asset.uri,
        duration,
        mediaType: isVideo ? "video" : "audio",
        addedAt: modifiedAt,
      });
    }
  }

  const byUri = new Map<string, MediaItem>();
  for (const item of nonDeviceItems) {
    byUri.set(item.uri, item);
  }
  for (const item of nextDeviceItems) {
    const prev = byUri.get(item.uri);
    byUri.set(
      item.uri,
      prev
        ? {
            ...item,
            thumbnailUri: item.thumbnailUri ?? prev.thumbnailUri,
            lyrics: item.lyrics ?? prev.lyrics,
            isFavorite: item.isFavorite ?? prev.isFavorite,
          }
        : item
    );
  }

  const sorted = Array.from(byUri.values()).sort((a, b) => b.addedAt - a.addedAt);
  return {
    items: sorted,
    assetsNeedingInfo,
    assetsNeedingThumbnail,
  };
}
