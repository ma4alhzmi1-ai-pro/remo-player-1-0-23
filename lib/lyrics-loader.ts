import * as FileSystem from "expo-file-system/legacy";

export type LyricsSourceKind = "saved" | "lrc" | "embedded";

export type LoadedTrackLyrics = {
  raw: string;
  source: LyricsSourceKind;
  sourceUri?: string;
};

/**
 * Generates candidate companion .lrc / .txt file URIs next to a local audio URI.
 */
export function getCompanionLyricsCandidates(audioUri: string, title?: string): string[] {
  if (!audioUri || !/^file:\/\//i.test(audioUri)) return [];
  const cleanUri = audioUri.split(/[?#]/, 1)[0] ?? audioUri;
  const lastSlash = cleanUri.lastIndexOf("/");
  if (lastSlash < 0) return [];
  const folder = cleanUri.slice(0, lastSlash);
  const filename = cleanUri.slice(lastSlash + 1);
  const baseName = filename.replace(/\.[^/.]+$/, "");
  const candidates = new Set<string>();
  const exts = [".lrc", ".LRC", ".txt"];

  for (const ext of exts) {
    if (baseName) {
      candidates.add(`${folder}/${baseName}${ext}`);
      candidates.add(`${folder}/Lyrics/${baseName}${ext}`);
    }
    const cleanTitle = title?.trim();
    if (cleanTitle && cleanTitle !== baseName && !/[\/\\]/.test(cleanTitle)) {
      candidates.add(`${folder}/${cleanTitle}${ext}`);
      candidates.add(`${folder}/Lyrics/${cleanTitle}${ext}`);
    }
  }
  return Array.from(candidates);
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const globalAtob = (globalThis as unknown as { atob?: (s: string) => string }).atob;
  if (typeof globalAtob === "function") {
    const bin = globalAtob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i) & 0xff;
    return out;
  }
  const BufferRef = (globalThis as unknown as { Buffer?: { from: (s: string, enc: string) => Uint8Array } }).Buffer;
  if (BufferRef) {
    return new Uint8Array(BufferRef.from(base64, "base64"));
  }
  return new Uint8Array(0);
}

function readSyncsafeInt(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    ((bytes[offset + 1] << 16) >>> 0) +
    ((bytes[offset + 2] << 8) >>> 0) +
    (bytes[offset + 3] >>> 0)
  );
}

function decodeTextSlice(bytes: Uint8Array, encoding: number): string {
  if (!bytes.length) return "";
  try {
    if (encoding === 1 || encoding === 2) {
      // UTF-16 with BOM (1) or UTF-16BE (2)
      let start = 0;
      let littleEndian = encoding === 1;
      if (bytes.length >= 2) {
        if (bytes[0] === 0xff && bytes[1] === 0xfe) {
          littleEndian = true;
          start = 2;
        } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
          littleEndian = false;
          start = 2;
        }
      }
      let result = "";
      for (let i = start; i + 1 < bytes.length; i += 2) {
        const codeUnit = littleEndian
          ? bytes[i] | (bytes[i + 1] << 8)
          : (bytes[i] << 8) | bytes[i + 1];
        if (codeUnit === 0) break;
        result += String.fromCharCode(codeUnit);
      }
      return result;
    }
    if (encoding === 3 && typeof TextDecoder !== "undefined") {
      return new TextDecoder("utf-8").decode(bytes);
    }
    // ISO-8859-1 or UTF-8 fallback
    if (typeof TextDecoder !== "undefined") {
      const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      if (!utf8.includes("\uFFFD")) return utf8;
    }
    let out = "";
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0) break;
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  } catch {
    return "";
  }
}

function skipNullTerminated(bytes: Uint8Array, start: number, encoding: number): number {
  if (encoding === 1 || encoding === 2) {
    let i = start;
    while (i + 1 < bytes.length) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) return i + 2;
      i += 2;
    }
    return bytes.length;
  }
  let i = start;
  while (i < bytes.length) {
    if (bytes[i] === 0) return i + 1;
    i += 1;
  }
  return bytes.length;
}

/**
 * Extracts embedded USLT (Unsynchronised Lyrics) text from ID3v2.3 / ID3v2.4 header bytes.
 */
export function extractId3LyricsFromBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null; // "ID3"
  const versionMajor = bytes[3];
  if (versionMajor !== 3 && versionMajor !== 4) return null;

  const flags = bytes[5];
  const tagSize = readSyncsafeInt(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  let pos = 10;

  // Skip extended header if present
  if ((flags & 0x40) !== 0 && pos + 4 <= tagEnd) {
    const extSize = versionMajor === 4 ? readSyncsafeInt(bytes, pos) : readUint32BE(bytes, pos);
    pos += versionMajor === 4 ? extSize : 4 + extSize;
  }

  while (pos + 10 <= tagEnd) {
    const id =
      String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const frameSize =
      versionMajor === 4 ? readSyncsafeInt(bytes, pos + 4) : readUint32BE(bytes, pos + 4);
    const frameStart = pos + 10;
    const frameEnd = frameStart + frameSize;
    if (frameSize <= 0 || frameEnd > tagEnd) break;

    if (id === "USLT" && frameSize > 4) {
      const encoding = bytes[frameStart];
      // Skip 1 byte encoding + 3 bytes ISO-639-2 language code
      const descStart = frameStart + 4;
      const textStart = skipNullTerminated(bytes, descStart, encoding);
      if (textStart < frameEnd) {
        const raw = decodeTextSlice(bytes.subarray(textStart, frameEnd), encoding)
          .replace(/\u0000/g, "")
          .trim();
        if (raw.length > 0) return raw;
      }
    }

    pos = frameEnd;
  }

  return null;
}

/**
 * Splits plain (non-timestamped) lyrics into readable lines.
 */
export function parsePlainLyricsLines(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g, "").trim())
    .filter((line) => line.length > 0 && !/^\[(ti|ar|al|by|offset|length):/i.test(line));
}

/**
 * Loads lyrics automatically from:
 * 1. Saved manual/user lyrics on the media item
 * 2. Companion .lrc / .txt file next to the audio file (or Lyrics/ subfolder)
 * 3. Embedded ID3v2 USLT lyrics inside local MP3 files (first 128 KB only)
 */
export async function loadTrackLyrics(item: {
  id: string;
  uri: string;
  title: string;
  lyrics?: string;
}): Promise<LoadedTrackLyrics | null> {
  if (item.lyrics?.trim()) {
    return { raw: item.lyrics.trim(), source: "saved" };
  }

  const candidates = getCompanionLyricsCandidates(item.uri, item.title);
  for (const candidateUri of candidates) {
    try {
      const info = await FileSystem.getInfoAsync(candidateUri);
      if (info.exists && (info.size ?? 0) > 0 && (info.size ?? 0) < 512_000) {
        const text = await FileSystem.readAsStringAsync(candidateUri, {
          encoding: FileSystem.EncodingType.UTF8,
        });
        if (text?.trim()) {
          return { raw: text.trim(), source: "lrc", sourceUri: candidateUri };
        }
      }
    } catch {
      // continue checking next candidate
    }
  }

  // Try extracting embedded ID3v2 USLT lyrics from the first 128 KB of local MP3 files
  if (/^file:\/\//i.test(item.uri) && /\.mp3(\?|$)/i.test(item.uri)) {
    try {
      const base64Chunk = await FileSystem.readAsStringAsync(item.uri, {
        encoding: FileSystem.EncodingType.Base64,
        position: 0,
        length: 131_072,
      });
      if (base64Chunk) {
        const bytes = decodeBase64ToBytes(base64Chunk);
        const embedded = extractId3LyricsFromBytes(bytes);
        if (embedded) {
          return { raw: embedded, source: "embedded", sourceUri: item.uri };
        }
      }
    } catch {
      // ignore unreadable/remote URIs
    }
  }

  return null;
}

export function getLyricsSourceLabel(source: LyricsSourceKind | null, hasSyncedTimestamps: boolean): string {
  if (source === "lrc") return hasSyncedTimestamps ? "متزامنة LRC" : "ملف كلمات مرفق";
  if (source === "embedded") return hasSyncedTimestamps ? "مضمّنة ومتزامنة" : "مضمّنة داخل الملف";
  if (source === "saved") return hasSyncedTimestamps ? "متزامنة" : "مضافة يدوياً";
  return "";
}
