import type { MediaItem } from "../types/media";

export type DuplicateGroup = {
  key: string;
  title: string;
  mediaType: MediaItem["mediaType"];
  keeper: MediaItem;
  duplicates: MediaItem[];
};

export function normalizeDuplicateTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/\s*\(\d+\)\s*$/g, "")
    .replace(/\s*[-_]?\s*(copy|نسخة)\s*\d*$/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function findDuplicateMediaGroups(items: MediaItem[]): DuplicateGroup[] {
  const buckets = new Map<string, MediaItem[]>();

  for (const item of items) {
    if (!item.uri || item.id.startsWith("stream:") || item.id.startsWith("secure:")) continue;
    const normTitle = normalizeDuplicateTitle(item.title);
    if (!normTitle) continue;
    const roundedDuration = item.duration > 0 ? Math.round(item.duration / 2) * 2 : 0;
    const key = `${item.mediaType}::${normTitle}::${roundedDuration}`;
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, list] of buckets.entries()) {
    if (list.length < 2) continue;
    // Prefer keeping device assets with thumbnail or earliest added copy
    const sorted = [...list].sort((a, b) => {
      const aDevice = a.id.startsWith("device:") ? 0 : 1;
      const bDevice = b.id.startsWith("device:") ? 0 : 1;
      if (aDevice !== bDevice) return aDevice - bDevice;
      const aThumb = a.thumbnailUri ? 0 : 1;
      const bThumb = b.thumbnailUri ? 0 : 1;
      if (aThumb !== bThumb) return aThumb - bThumb;
      return a.addedAt - b.addedAt;
    });
    const [keeper, ...duplicates] = sorted;
    groups.push({
      key,
      title: keeper.title,
      mediaType: keeper.mediaType,
      keeper,
      duplicates,
    });
  }

  return groups.sort((a, b) => b.duplicates.length - a.duplicates.length);
}
