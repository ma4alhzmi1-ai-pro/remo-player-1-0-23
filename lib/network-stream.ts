import AsyncStorage from "@react-native-async-storage/async-storage";
import type { MediaItem, MediaKind } from "../types/media";

const NETWORK_STREAMS_KEY = "remo-player.network-streams.v1";
const MAX_RECENT_STREAMS = 15;

export type SavedNetworkStream = {
  id: string;
  url: string;
  title: string;
  mediaType: MediaKind;
  protocol: "HTTP" | "HTTPS" | "HLS" | "DASH" | "RTSP";
  addedAt: number;
};

const AUDIO_ONLY_EXTENSIONS = [".mp3", ".aac", ".m4a", ".flac", ".wav", ".ogg", ".opus"];

export function validateStreamUrl(rawUrl: string): { valid: boolean; normalizedUrl: string; error?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, normalizedUrl: "", error: "أدخل رابط البث أولاً." };
  }
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!["http:", "https:", "rtsp:", "rtmp:"].includes(parsed.protocol)) {
      return { valid: false, normalizedUrl: "", error: "البروتوكول غير مدعوم. استخدم HTTP أو HTTPS أو RTSP." };
    }
    if (!parsed.hostname) {
      return { valid: false, normalizedUrl: "", error: "الرابط لا يحتوي على عنوان خادم صالح." };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, normalizedUrl: "", error: "صيغة الرابط غير صحيحة." };
  }
}

export function detectStreamProtocol(url: string): SavedNetworkStream["protocol"] {
  const lower = url.toLowerCase();
  if (lower.startsWith("rtsp://")) return "RTSP";
  if (lower.includes(".m3u8")) return "HLS";
  if (lower.includes(".mpd")) return "DASH";
  return lower.startsWith("http://") ? "HTTP" : "HTTPS";
}

export function inferStreamMediaType(url: string, explicit?: MediaKind): MediaKind {
  if (explicit) return explicit;
  const cleanPath = url.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  return AUDIO_ONLY_EXTENSIONS.some((ext) => cleanPath.endsWith(ext)) ? "audio" : "video";
}

export function deriveStreamTitle(url: string, customTitle?: string): string {
  const cleanCustom = customTitle?.trim();
  if (cleanCustom) return cleanCustom;
  try {
    const parsed = new URL(url);
    const segment = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).pop() ?? "").trim();
    if (segment && segment.length > 2) return segment;
    return parsed.hostname || "بث شبكي";
  } catch {
    return "بث شبكي";
  }
}

export function createNetworkMediaItem(url: string, customTitle?: string, explicitType?: MediaKind): MediaItem {
  const mediaType = inferStreamMediaType(url, explicitType);
  const protocol = detectStreamProtocol(url);
  const title = deriveStreamTitle(url, customTitle);
  return {
    id: `stream:${Date.now()}:${Math.abs(hashString(url))}`,
    title,
    artist: `بث شبكي · ${protocol}`,
    album: "البث الشبكي",
    uri: url,
    duration: 0,
    mediaType,
    addedAt: Date.now(),
  };
}

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0;
  }
  return hash;
}

export async function loadRecentNetworkStreams(): Promise<SavedNetworkStream[]> {
  try {
    const raw = await AsyncStorage.getItem(NETWORK_STREAMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedNetworkStream[];
    return Array.isArray(parsed) ? parsed.filter((s) => s && typeof s.url === "string") : [];
  } catch {
    return [];
  }
}

export async function saveRecentNetworkStream(url: string, customTitle?: string, explicitType?: MediaKind): Promise<SavedNetworkStream[]> {
  const mediaType = inferStreamMediaType(url, explicitType);
  const entry: SavedNetworkStream = {
    id: `stream:${Math.abs(hashString(url))}`,
    url,
    title: deriveStreamTitle(url, customTitle),
    mediaType,
    protocol: detectStreamProtocol(url),
    addedAt: Date.now(),
  };
  const current = await loadRecentNetworkStreams();
  const next = [entry, ...current.filter((item) => item.url !== url)].slice(0, MAX_RECENT_STREAMS);
  await AsyncStorage.setItem(NETWORK_STREAMS_KEY, JSON.stringify(next));
  return next;
}

export async function removeRecentNetworkStream(id: string): Promise<SavedNetworkStream[]> {
  const current = await loadRecentNetworkStreams();
  const next = current.filter((item) => item.id !== id);
  await AsyncStorage.setItem(NETWORK_STREAMS_KEY, JSON.stringify(next));
  return next;
}
