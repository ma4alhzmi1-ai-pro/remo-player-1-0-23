import { describe, expect, it, vi } from "vitest";

vi.mock("expo-file-system/legacy", () => ({
  getInfoAsync: vi.fn(async () => ({ exists: false })),
  readAsStringAsync: vi.fn(async () => ""),
  EncodingType: { UTF8: "utf8", Base64: "base64" },
}));

import {
  extractId3LyricsFromBytes,
  getCompanionLyricsCandidates,
  parsePlainLyricsLines,
} from "../lib/lyrics-loader";

function buildId3WithUslt(lyrics: string, encoding: 0 | 3 = 3): Uint8Array {
  const enc = new TextEncoder();
  const textBytes = enc.encode(lyrics);
  const lang = enc.encode("ara");
  const frameBody = new Uint8Array(1 + 3 + 1 + textBytes.length);
  frameBody[0] = encoding;
  frameBody.set(lang, 1);
  frameBody[4] = 0; // empty content descriptor null terminator
  frameBody.set(textBytes, 5);

  const frameHeader = new Uint8Array(10);
  frameHeader.set(enc.encode("USLT"), 0);
  const fs = frameBody.length;
  frameHeader[4] = (fs >>> 21) & 0x7f;
  frameHeader[5] = (fs >>> 14) & 0x7f;
  frameHeader[6] = (fs >>> 7) & 0x7f;
  frameHeader[7] = fs & 0x7f;

  const totalTagBody = frameHeader.length + frameBody.length;
  const header = new Uint8Array(10);
  header.set(enc.encode("ID3"), 0);
  header[3] = 4; // ID3v2.4
  header[4] = 0;
  header[5] = 0;
  header[6] = (totalTagBody >>> 21) & 0x7f;
  header[7] = (totalTagBody >>> 14) & 0x7f;
  header[8] = (totalTagBody >>> 7) & 0x7f;
  header[9] = totalTagBody & 0x7f;

  const result = new Uint8Array(header.length + totalTagBody);
  result.set(header, 0);
  result.set(frameHeader, 10);
  result.set(frameBody, 20);
  return result;
}

describe("lyrics loader helpers", () => {
  it("generates companion .lrc and .txt candidates next to the audio file", () => {
    const candidates = getCompanionLyricsCandidates("file:///storage/emulated/0/Music/Song.mp3", "My Song");
    expect(candidates).toContain("file:///storage/emulated/0/Music/Song.lrc");
    expect(candidates).toContain("file:///storage/emulated/0/Music/Lyrics/Song.lrc");
    expect(candidates).toContain("file:///storage/emulated/0/Music/My Song.lrc");
  });

  it("extracts UTF-8 Arabic embedded USLT lyrics from ID3v2.4 tags", () => {
    const bytes = buildId3WithUslt("[00:01.00]أهلاً وسهلاً\n[00:04.50]سطر ثاني");
    expect(extractId3LyricsFromBytes(bytes)).toBe("[00:01.00]أهلاً وسهلاً\n[00:04.50]سطر ثاني");
  });

  it("parses plain lyrics cleanly without empty or metadata rows", () => {
    expect(parsePlainLyricsLines("[ti:Test]\nالسطر الأول\n\nالسطر الثاني")).toEqual([
      "السطر الأول",
      "السطر الثاني",
    ]);
  });
});
