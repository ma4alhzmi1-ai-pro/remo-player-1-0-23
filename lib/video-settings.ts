import AsyncStorage from "@react-native-async-storage/async-storage";

export type ToolbarPosition = "center" | "top" | "bottom" | "left" | "right";
export type ProgressPosition = "top" | "center" | "bottom";
export type ProgressDirection = "rtl" | "ltr";
export type ProgressStyle = "line" | "thick" | "glow" | "dashed";
export type ProgressThumbStyle = "circle" | "square" | "diamond";
export type OrientationMode = "auto" | "landscape" | "portrait";
export type ResumeMode = "ask" | "auto" | "restart";

export const VIDEO_TOOL_IDS = [
  "memory",
  "focus",
  "back",
  "rewind",
  "previous",
  "play",
  "next",
  "forward",
  "background",
  "cast",
  "display",
  "enhance",
  "speed",
  "rotate",
  "lock",
  "night",
  "mute",
  "mirror",
  "repeat",
  "ab",
  "boost",
] as const;

export type VideoToolId = (typeof VIDEO_TOOL_IDS)[number];

export type VideoSettings = {
  decoderMode: "auto" | "hardware" | "software";
  orientationMode: OrientationMode;
  autoUpscaleLowResEnabled: boolean;
  autoPlayNext: boolean;
  resumeMode: ResumeMode;
  qualityEnhancementEnabled: boolean;
  preferredAudioLanguage: string;
  seekInterval: number;
  doubleTapSeekEnabled: boolean;
  longPressSpeedEnabled: boolean;
  longPressSpeed: number;
  longPressVibrationEnabled: boolean;
  directAspectSwitchEnabled: boolean;
  rememberBackgroundPlayback: boolean;
  rememberAspectRatio: boolean;
  toolbarPosition: ToolbarPosition;
  toolbarButtons: VideoToolId[];
  toolbarButtonColor: string;
  toolbarBorderColor: string;
  progressPosition: ProgressPosition;
  progressStyle: ProgressStyle;
  progressThumbStyle: ProgressThumbStyle;
  progressDirection: ProgressDirection;
  progressDragDirection: ProgressDirection;
  progressScrubSpeed: number;
};

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  decoderMode: "auto",
  orientationMode: "auto",
  autoUpscaleLowResEnabled: true,
  autoPlayNext: true,
  resumeMode: "ask",
  qualityEnhancementEnabled: true,
  preferredAudioLanguage: "system",
  seekInterval: 10,
  doubleTapSeekEnabled: true,
  longPressSpeedEnabled: true,
  longPressSpeed: 1.5,
  longPressVibrationEnabled: true,
  directAspectSwitchEnabled: false,
  rememberBackgroundPlayback: false,
  rememberAspectRatio: false,
  toolbarPosition: "center",
  toolbarButtons: [...VIDEO_TOOL_IDS],
  toolbarButtonColor: "rgba(8,17,31,0.79)",
  toolbarBorderColor: "rgba(255,255,255,0.18)",
  progressPosition: "bottom",
  progressStyle: "line",
  progressThumbStyle: "circle",
  progressDirection: "rtl",
  progressDragDirection: "rtl",
  progressScrubSpeed: 1,
};

const STORAGE_KEY = "remo.video.settings.v1";

export function normalizeVideoSettings(value: Partial<VideoSettings> | null | undefined): VideoSettings {
  const seekInterval =
    value?.seekInterval === 5 || value?.seekInterval === 10 || value?.seekInterval === 15 || value?.seekInterval === 30
      ? value.seekInterval
      : DEFAULT_VIDEO_SETTINGS.seekInterval;
  const longPressSpeed =
    value?.longPressSpeed === 1.25 || value?.longPressSpeed === 1.5 || value?.longPressSpeed === 2
      ? value.longPressSpeed
      : DEFAULT_VIDEO_SETTINGS.longPressSpeed;
  const progressScrubSpeed =
    value?.progressScrubSpeed === 0.5 ||
    value?.progressScrubSpeed === 1 ||
    value?.progressScrubSpeed === 1.5 ||
    value?.progressScrubSpeed === 2
      ? value.progressScrubSpeed
      : DEFAULT_VIDEO_SETTINGS.progressScrubSpeed;
  const toolbarButtons = Array.isArray(value?.toolbarButtons)
    ? value.toolbarButtons.filter((id): id is VideoToolId => (VIDEO_TOOL_IDS as readonly string[]).includes(id))
    : DEFAULT_VIDEO_SETTINGS.toolbarButtons;
  return {
    decoderMode:
      value?.decoderMode === "hardware" || value?.decoderMode === "software"
        ? value.decoderMode
        : DEFAULT_VIDEO_SETTINGS.decoderMode,
    orientationMode:
      value?.orientationMode === "landscape" || value?.orientationMode === "portrait"
        ? value.orientationMode
        : DEFAULT_VIDEO_SETTINGS.orientationMode,
    autoUpscaleLowResEnabled: value?.autoUpscaleLowResEnabled ?? DEFAULT_VIDEO_SETTINGS.autoUpscaleLowResEnabled,
    autoPlayNext: value?.autoPlayNext ?? DEFAULT_VIDEO_SETTINGS.autoPlayNext,
    resumeMode:
      value?.resumeMode === "auto" || value?.resumeMode === "restart"
        ? value.resumeMode
        : DEFAULT_VIDEO_SETTINGS.resumeMode,
    qualityEnhancementEnabled: value?.qualityEnhancementEnabled ?? DEFAULT_VIDEO_SETTINGS.qualityEnhancementEnabled,
    preferredAudioLanguage:
      typeof value?.preferredAudioLanguage === "string" && value.preferredAudioLanguage.trim()
        ? value.preferredAudioLanguage
        : DEFAULT_VIDEO_SETTINGS.preferredAudioLanguage,
    seekInterval,
    doubleTapSeekEnabled: value?.doubleTapSeekEnabled ?? DEFAULT_VIDEO_SETTINGS.doubleTapSeekEnabled,
    longPressSpeedEnabled: value?.longPressSpeedEnabled ?? DEFAULT_VIDEO_SETTINGS.longPressSpeedEnabled,
    longPressSpeed,
    longPressVibrationEnabled: value?.longPressVibrationEnabled ?? DEFAULT_VIDEO_SETTINGS.longPressVibrationEnabled,
    directAspectSwitchEnabled: value?.directAspectSwitchEnabled ?? DEFAULT_VIDEO_SETTINGS.directAspectSwitchEnabled,
    rememberBackgroundPlayback: value?.rememberBackgroundPlayback ?? DEFAULT_VIDEO_SETTINGS.rememberBackgroundPlayback,
    rememberAspectRatio: value?.rememberAspectRatio ?? DEFAULT_VIDEO_SETTINGS.rememberAspectRatio,
    toolbarPosition:
      value?.toolbarPosition === "top" ||
      value?.toolbarPosition === "bottom" ||
      value?.toolbarPosition === "left" ||
      value?.toolbarPosition === "right"
        ? value.toolbarPosition
        : DEFAULT_VIDEO_SETTINGS.toolbarPosition,
    toolbarButtons: toolbarButtons.length ? [...new Set(toolbarButtons)] : DEFAULT_VIDEO_SETTINGS.toolbarButtons,
    toolbarButtonColor:
      typeof value?.toolbarButtonColor === "string" && value.toolbarButtonColor
        ? value.toolbarButtonColor
        : DEFAULT_VIDEO_SETTINGS.toolbarButtonColor,
    toolbarBorderColor:
      typeof value?.toolbarBorderColor === "string" && value.toolbarBorderColor
        ? value.toolbarBorderColor
        : DEFAULT_VIDEO_SETTINGS.toolbarBorderColor,
    progressPosition: value?.progressPosition === "top" || value?.progressPosition === "center" ? value.progressPosition : DEFAULT_VIDEO_SETTINGS.progressPosition,
    progressStyle:
      value?.progressStyle === "thick" || value?.progressStyle === "glow" || value?.progressStyle === "dashed"
        ? value.progressStyle
        : DEFAULT_VIDEO_SETTINGS.progressStyle,
    progressThumbStyle:
      value?.progressThumbStyle === "square" || value?.progressThumbStyle === "diamond"
        ? value.progressThumbStyle
        : DEFAULT_VIDEO_SETTINGS.progressThumbStyle,
    progressDirection: value?.progressDirection === "ltr" ? "ltr" : DEFAULT_VIDEO_SETTINGS.progressDirection,
    progressDragDirection:
      value?.progressDragDirection === "ltr" ? "ltr" : DEFAULT_VIDEO_SETTINGS.progressDragDirection,
    progressScrubSpeed,
  };
}

const LANGUAGE_ALIASES: Record<string, string[]> = {
  ar: ["ar", "ara", "arb", "arabic", "العربية", "عربي"],
  en: ["en", "eng", "english", "الإنجليزية", "انجليزي"],
  fr: ["fr", "fre", "fra", "french", "français", "الفرنسية"],
  es: ["es", "spa", "spanish", "español", "الإسبانية"],
  tr: ["tr", "tur", "turkish", "türkçe", "التركية"],
};

export function matchPreferredAudioTrack<T extends { language?: string | null; label?: string | null; name?: string | null }>(
  tracks: T[],
  preferredLanguage: string,
  systemLanguage = "ar",
): T | null {
  if (!tracks.length) return null;
  const normalizedTarget = (preferredLanguage === "system" ? systemLanguage : preferredLanguage).trim().toLowerCase();
  if (!normalizedTarget) return null;
  const aliases = LANGUAGE_ALIASES[normalizedTarget] ?? [normalizedTarget];
  return (
    tracks.find((track) => {
      const lang = (track.language ?? "").trim().toLowerCase();
      const label = `${track.label ?? ""} ${track.name ?? ""}`.trim().toLowerCase();
      return aliases.some(
        (alias) =>
          lang === alias ||
          lang.startsWith(`${alias}-`) ||
          lang.startsWith(`${alias}_`) ||
          label.includes(alias),
      );
    }) ?? null
  );
}

let cachedVideoSettings: VideoSettings | null = null;

export function getCachedVideoSettings(): VideoSettings | null {
  return cachedVideoSettings;
}

export async function loadVideoSettings(): Promise<VideoSettings> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    cachedVideoSettings = normalizeVideoSettings(raw ? (JSON.parse(raw) as Partial<VideoSettings>) : null);
    return cachedVideoSettings;
  } catch {
    return cachedVideoSettings ?? DEFAULT_VIDEO_SETTINGS;
  }
}

export async function saveVideoSettings(value: Partial<VideoSettings>): Promise<VideoSettings> {
  const next = normalizeVideoSettings(value);
  cachedVideoSettings = next;
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}
