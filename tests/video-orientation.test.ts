import { describe, expect, it } from "vitest";
import {
  getOrientationStatusLabel,
  nextManualOrientationLock,
  resolveOrientationLockKey,
} from "../lib/video-orientation";

describe("video orientation helper", () => {
  it("uses FULL_SENSOR (ALL) for auto mode so rotation works even when system auto-rotate is off", () => {
    expect(resolveOrientationLockKey("auto")).toBe("ALL");
    expect(resolveOrientationLockKey("landscape")).toBe("LANDSCAPE");
    expect(resolveOrientationLockKey("portrait")).toBe("PORTRAIT_UP");
  });

  it("flips cleanly between portrait and landscape for phones without sensors", () => {
    expect(nextManualOrientationLock(false)).toBe("LANDSCAPE");
    expect(nextManualOrientationLock(true)).toBe("PORTRAIT_UP");
  });

  it("returns crisp Arabic labels for the top-bar rotate button", () => {
    expect(getOrientationStatusLabel(true, false)).toBe("تلقائي");
    expect(getOrientationStatusLabel(false, true)).toBe("أفقي");
    expect(getOrientationStatusLabel(false, false)).toBe("عمودي");
  });
});
