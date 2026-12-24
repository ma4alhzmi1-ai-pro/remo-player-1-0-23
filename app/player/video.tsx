import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library";
import * as Haptics from "expo-haptics";
import * as ScreenOrientation from "expo-screen-orientation";
import { getOrientationStatusLabel, nextManualOrientationLock, resolveOrientationLockKey } from "@/lib/video-orientation";
import * as Sharing from "expo-sharing";
import * as VideoThumbnails from "expo-video-thumbnails";
import { StatusBar } from "expo-status-bar";
import { CastButton, useRemoteMediaClient } from "react-native-google-cast";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Animated, AppState, BackHandler, Modal, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isPictureInPictureSupported, VideoView, type AudioTrack, type SubtitleTrack } from "expo-video";

import { colors, formatDuration } from "@/components/remo-ui";
import { ScreenContainer } from "@/components/screen-container";
import { getPlaybackMemory, resumePosition, savePlaybackMemory } from "@/lib/playback-memory";
import { applyNativeAudioEffects, getSystemMusicVolume, setActiveMediaAudioSessionId, setSystemMusicVolume } from "@/lib/native-audio-controls";
import { loadEqualizerSettings } from "@/lib/equalizer-storage";
import { logPlayerDiagnostic } from "@/lib/player-diagnostics";
import { usePlayer } from "@/lib/player-context";
import { SUBTITLE_STYLE_PRESETS, defaultSubtitleAppearance, loadLocalSubtitles, loadSubtitleAppearance, loadSubtitleOffset, saveLocalSubtitles, saveSubtitleAppearance, saveSubtitleOffset, type LocalSubtitleTrack } from "@/lib/subtitle-store";
import { applySystemOrScreenBrightness, hasSystemBrightnessPermission, readCurrentSystemBrightness, requestSystemBrightnessPermission } from "@/lib/system-brightness";
import { parseSubtitleFile, supportsSubtitleImport } from "@/lib/subtitle-formats";
import { readVideoForTranslation } from "@/lib/translation-upload";
import { trpc } from "@/lib/trpc";
import { resolvePlayableVideoUri } from "@/lib/video-uri";
import { resolveDoubleTapSeekSeconds, resolveLocalBrightness, resolveLocalVolume, resolveVideoGesture, shouldActivateVideoGesture } from "@/lib/video-gesture";
import { getVideoBackgroundPlaybackSetting, setVideoBackgroundPlaybackSetting, nextVideoPlaybackSpeed } from "@/lib/video-playback-settings";
import { resolveVideoProgressSeek } from "@/lib/video-progress";
import { createVideoMemoryCapsule, loadVideoMemoryCapsules, removeVideoMemoryCapsule, saveVideoMemoryCapsules, upsertVideoMemoryCapsule, type VideoMemoryCapsule } from "@/lib/video-memory-capsules";
import { DEFAULT_VIDEO_SETTINGS, getCachedVideoSettings, loadVideoSettings, matchPreferredAudioTrack, type VideoSettings, type VideoToolId } from "@/lib/video-settings";
import { resolveSafeVideoSeek } from "@/lib/video-seek";
import { shouldPauseVideoForBackground } from "@/lib/video-background-policy";
import { analyzeVideoResolutionQuality, shouldAttemptFfmpegExtraction } from "@/lib/video-engine";
import {
  checkExtractedCache,
  extractAndPrepareVideo,
  isExoPlayerSourceError,
  isLegacyExtractionFormat,
  cancelExtraction,
  upscaleLowResVideoWithFfmpeg,
  type ExtractionProgress,
} from "@/lib/ffmpeg-extractor";
import { loadRememberedVideoAspect, nextQuickFrameAspect, resolveFixedFrameLayout, resolveSourceAspect, resolveVideoContentFit, saveRememberedVideoAspect, type FrameAspect, type VideoFitMode } from "@/lib/video-display-settings";
import type { MediaItem } from "@/types/media";

type DisplayMode = "auto" | "cinematic" | "hdr" | "quality";
type TranslationLanguage = "العربية" | "English" | "Français" | "Español" | "Türkçe";

function NetworkCastButton({ uri, title, duration }: { uri: string; title: string; duration?: number }) {
  const client = useRemoteMediaClient();
  const isNetworkUri = /^https?:\/\//i.test(uri);
  const contentType = useMemo(() => {
    const extension = uri.split("?")[0].split(".").pop()?.toLowerCase();
    if (extension === "webm") return "video/webm";
    if (extension === "m3u8") return "application/x-mpegurl";
    if (extension === "mpd") return "application/dash+xml";
    return "video/mp4";
  }, [uri]);

  useEffect(() => {
    if (!client || !isNetworkUri) return;
    void client.loadMedia({
      mediaInfo: {
        contentUrl: uri,
        contentType,
        streamDuration: duration && duration > 0 ? duration : undefined,
        metadata: { type: "movie", title },
      },
    });
  }, [client, contentType, duration, isNetworkUri, title, uri]);

  if (Platform.OS === "web" || !isNetworkUri) return null;
  return <CastButton style={styles.castButton} accessibilityLabel="تشغيل الفيديو على Chromecast" />;
}

const displayModes: { id: DisplayMode; label: string }[] = [
  { id: "auto", label: "تلقائي" },
  { id: "cinematic", label: "سينمائي" },
  { id: "hdr", label: "HDR" },
  { id: "quality", label: "الجودة" },
];
const translationLanguages: TranslationLanguage[] = ["العربية", "English", "Français", "Español", "Türkçe"];
const fitModes: { id: VideoFitMode; label: string; icon: keyof typeof MaterialIcons.glyphMap }[] = [
  { id: "auto", label: "تلقائي", icon: "auto-fix-high" },
  { id: "contain", label: "احتواء", icon: "fit-screen" },
  { id: "cover", label: "ملء", icon: "crop-free" },
  { id: "fill", label: "تمدد", icon: "aspect-ratio" },
];
const frameAspects: { id: FrameAspect; label: string; ratio?: number }[] = [
  { id: "source", label: "الأصل" },
  { id: "screen", label: "الشاشة" },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "21:9", label: "21:9", ratio: 21 / 9 },
];
const subtitleTextColors = [
  { label: "أبيض", value: "#FFFFFF" },
  { label: "أصفر", value: "#FFE66D" },
  { label: "سماوي", value: "#75E6DA" },
  { label: "وردي", value: "#FF9FB2" },
];
const subtitleBackgroundColors = [
  { label: "أسود", value: "rgba(0,0,0,0.78)" },
  { label: "شفاف", value: "rgba(0,0,0,0.34)" },
  { label: "أزرق", value: "rgba(4,28,52,0.88)" },
  { label: "رمادي", value: "rgba(48,48,48,0.88)" },
];

export default function VideoPlayerScreen() {
  const router = useRouter();
  const { folderPath } = useLocalSearchParams<{ folderPath?: string }>();
  const { currentItem, playNext, playPrevious, repeatMode, toggleRepeat, videoPlayer: sharedVideoPlayer, videoBackgroundUri, showMiniPlayer } = usePlayer();
  const viewRef = useRef<any>(null);
  const touchStartX = useRef(0);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const temporarySpeedActiveRef = useRef(false);
  const originalPlaybackRateRef = useRef(1);
  const progressTrackWidth = useRef(0);
  const progressTouchRef = useRef<View>(null);
  const isAutoAdvancingRef = useRef(false);
  const lastAutoAdvancedItemRef = useRef<string | null>(null);
  const isNavigatingVideoRef = useRef(false);
  const brightnessStartRef = useRef(1);
  const localBrightnessRef = useRef(1);
  const volumeStartRef = useRef(1);
  const volumeRef = useRef(1);
  const lastBrightnessUpdateRef = useRef(0);
  const lastVolumeUpdateRef = useRef(0);
  const volumeWriteSerialRef = useRef(0);
  const volumeGestureActiveRef = useRef(false);
  const brightnessGestureActiveRef = useRef(false);
  const gestureMovedRef = useRef(false);
  const lockedGestureModeRef = useRef<"seek" | "volume" | "brightness" | null>(null);
  const seekGestureStartRef = useRef(0);
  const lastSeekGestureUpdateRef = useRef(0);
  const brightnessWriteSerialRef = useRef(0);
  const systemBrightnessPermittedRef = useRef(false);
  const brightnessPermPromptedRef = useRef(false);
  const pendingVideoSeekRef = useRef<{ target: number; expiresAt: number } | null>(null);
  const pipActiveOrRequestedRef = useRef(false);
  const titleHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleMarqueeRef = useRef(new Animated.Value(-32)).current;
  const seekHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedSecondRef = useRef(0);
  const [displayMode, setDisplayMode] = useState<DisplayMode>("auto");
  const [isSharing, setIsSharing] = useState(false);
  const [isCapturingFrame, setIsCapturingFrame] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [volume, setVolume] = useState(1);
  const [volumeHud, setVolumeHud] = useState(false);
  const [seekHud, setSeekHud] = useState<{ seconds: number; direction: "forward" | "backward" } | null>(null);
  const [localBrightness, setLocalBrightness] = useState(1);
  const [brightnessHud, setBrightnessHud] = useState(false);
  const [speedHud, setSpeedHud] = useState(false);
  const [temporarySpeedActive, setTemporarySpeedActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [mirrored, setMirrored] = useState(false);
  const [nightMode, setNightMode] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [memoryCapsules, setMemoryCapsules] = useState<VideoMemoryCapsule[]>([]);
  const [videoFit, setVideoFit] = useState<VideoFitMode>("auto");
  const [selectedFrameAspect, setSelectedFrameAspect] = useState<FrameAspect | null>(null);
  const [sourceAspect, setSourceAspect] = useState<number | null>(null);
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  const [fitPanelOpen, setFitPanelOpen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [videoTitleVisible, setVideoTitleVisible] = useState(true);
  const [controlsActivity, setControlsActivity] = useState(0);
  const [controlsLocked, setControlsLocked] = useState(false);
  const [autoRotateEnabled, setAutoRotateEnabled] = useState(true);
  const [sensorLandscape, setSensorLandscape] = useState<boolean | null>(null);
  const [isBuffering, setIsBuffering] = useState(false);
  const [showRemainingTime, setShowRemainingTime] = useState(false);
  const wantsAutoPlayRef = useRef(true);
  const userPausedRef = useRef(false);
  const isExtractingRef = useRef(false);
  const videoBackgroundUriRef = useRef<string | null>(null);
  const triggerFfmpegExtractionRef = useRef<(targetUri: string, filename?: string) => Promise<void>>(async () => undefined);
  const cancelActiveExtractionRef = useRef<() => void>(() => undefined);
  const [hdEnhanceActive, setHdEnhanceActive] = useState(false);
  const [detectedQualityLabel, setDetectedQualityLabel] = useState<string | null>(null);
  const upscaledAttemptedRef = useRef<Set<string>>(new Set());
  const [repeatStart, setRepeatStart] = useState<number | null>(null);
  const [repeatEnd, setRepeatEnd] = useState<number | null>(null);
  const [subtitleTrack, setSubtitleTrack] = useState<LocalSubtitleTrack | null>(null);
  const [subtitleEnabled, setSubtitleEnabled] = useState(true);
  const [subtitleOffset, setSubtitleOffset] = useState(0);
  const [subtitleAppearance, setSubtitleAppearance] = useState(defaultSubtitleAppearance);
  const [systemBrightnessLinked, setSystemBrightnessLinked] = useState(false);
  const [sleepModalOpen, setSleepModalOpen] = useState(false);
  const [speedModalOpen, setSpeedModalOpen] = useState(false);
  const [infoModalOpen, setInfoModalOpen] = useState(false);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [videoSleepMinutes, setVideoSleepMinutes] = useState<number | null>(null);
  const [sleepOnVideoEnd, setSleepOnVideoEnd] = useState(false);
  const subtitleAppearanceReadyRef = useRef(false);
  const [embeddedSubtitleTracks, setEmbeddedSubtitleTracks] = useState<SubtitleTrack[]>([]);
  const [embeddedSubtitleId, setEmbeddedSubtitleId] = useState<string | null>(null);
  const [audioTracks, setAudioTracks] = useState<AudioTrack[]>([]);
  const [exoTime, setExoTime] = useState(0);
  const [subtitlePanelOpen, setSubtitlePanelOpen] = useState(false);
  const [translationOpen, setTranslationOpen] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState<TranslationLanguage>("العربية");
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const initialCachedSettings = getCachedVideoSettings();
  const [videoSettings, setVideoSettings] = useState<VideoSettings>(initialCachedSettings ?? DEFAULT_VIDEO_SETTINGS);
  const [videoSettingsLoaded, setVideoSettingsLoaded] = useState(Boolean(initialCachedSettings));
  const videoSettingsRef = useRef<VideoSettings>(initialCachedSettings ?? DEFAULT_VIDEO_SETTINGS);
  useEffect(() => {
    videoSettingsRef.current = videoSettings;
  }, [videoSettings]);
  const [actionHudText, setActionHudText] = useState<string | null>(null);
  const volumeHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const brightnessHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeInitializedRef = useRef(false);
  const lastObservedVolumeRef = useRef<number | null>(null);
  const preHdrBrightnessRef = useRef<number | null>(null);
  const showVolumeHud = useCallback((autoHideMs = 1000) => {
    setVolumeHud(true);
    if (volumeHudTimerRef.current) {
      clearTimeout(volumeHudTimerRef.current);
      volumeHudTimerRef.current = null;
    }
    if (autoHideMs > 0) {
      volumeHudTimerRef.current = setTimeout(() => {
        setVolumeHud(false);
        volumeHudTimerRef.current = null;
      }, autoHideMs);
    }
  }, []);
  const showBrightnessHud = useCallback((autoHideMs = 1000) => {
    setBrightnessHud(true);
    if (brightnessHudTimerRef.current) {
      clearTimeout(brightnessHudTimerRef.current);
      brightnessHudTimerRef.current = null;
    }
    if (autoHideMs > 0) {
      brightnessHudTimerRef.current = setTimeout(() => {
        setBrightnessHud(false);
        brightnessHudTimerRef.current = null;
      }, autoHideMs);
    }
  }, []);
  const lastTapRef = useRef<{ time: number; x: number } | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rememberedAspectLoadedRef = useRef(false);
  const rememberedAspectExistsRef = useRef(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubbingTime, setScrubbingTime] = useState(0);
  const [resolvedVideoUri, setResolvedVideoUri] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [extractionProgress, setExtractionProgress] = useState<ExtractionProgress>({
    percent: 0,
    stage: "",
  });
  const extractionCanceledRef = useRef(false);
  const extractionAttemptedUrisRef = useRef<Set<string>>(new Set());
  const [resumePrompt, setResumePrompt] = useState<{ seconds: number; visible: boolean } | null>(null);
  const resumeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoScrubCooldownRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoScrubbingTimeRef = useRef(0);
  const videoInitialTouchRef = useRef<{ startX: number; width: number; startTime: number }>({ startX: 0, width: 320, startTime: 0 });
  const keepVideoAliveRef = useRef(false);
  const playbackErrorRef = useRef<string | null>(null);
  useEffect(() => {
    playbackErrorRef.current = playbackError;
  }, [playbackError]);

  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isLandscape = width > height ? true : width < height ? false : Boolean(sensorLandscape);
  const safeTopInset = Math.max(insets.top, isLandscape ? 12 : 18);
  const portraitBottomInset = !isLandscape
    ? Math.max(insets.bottom, Platform.OS === "android" ? 32 : 14)
    : Math.max(insets.bottom, 6);
  const defaultFrameAspect: FrameAspect = "16:9";
  const frameAspect = selectedFrameAspect ?? defaultFrameAspect;
  const effectiveFit = resolveVideoContentFit(videoFit, isLandscape, displayMode === "cinematic");
  const mediaSurfaceWidth = surfaceSize.width || width;
  const mediaSurfaceHeight = surfaceSize.height || (isLandscape ? height : width / (16 / 9));
  const frameStyle = resolveFixedFrameLayout(frameAspect, mediaSurfaceWidth, mediaSurfaceHeight, sourceAspect ?? 16 / 9) ?? undefined;
  const pipSupported = Platform.OS !== "web" && isPictureInPictureSupported();
  const translateMutation = trpc.media.translateVideo.useMutation();
  const currentVideoUri = currentItem?.mediaType === "video" ? currentItem.uri : null;
  const refreshVideoSettings = useCallback(() => {
    void loadVideoSettings().then((loaded) => {
      setVideoSettings(loaded);
      setVideoSettingsLoaded(true);
    });
  }, []);
  useEffect(() => {
    refreshVideoSettings();
  }, [refreshVideoSettings]);
  useFocusEffect(
    useCallback(() => {
      refreshVideoSettings();
    }, [refreshVideoSettings]),
  );
  useEffect(() => {
    if (!currentVideoUri) {
      setMemoryCapsules([]);
      return;
    }
    void loadVideoMemoryCapsules(currentVideoUri).then(setMemoryCapsules);
  }, [currentVideoUri]);
  const [backgroundPlaybackEnabled, setBackgroundPlaybackEnabled] = useState(true);
  const backgroundPlaybackRef = useRef(true);
  useEffect(() => {
    backgroundPlaybackRef.current = backgroundPlaybackEnabled;
  }, [backgroundPlaybackEnabled]);
  useEffect(() => {
    if (!videoSettingsLoaded) return;
    if (videoSettings.rememberBackgroundPlayback) {
      void getVideoBackgroundPlaybackSetting().then((saved) => {
        setBackgroundPlaybackEnabled(saved);
        backgroundPlaybackRef.current = saved;
      });
    } else {
      setBackgroundPlaybackEnabled(true);
      backgroundPlaybackRef.current = true;
    }
  }, [videoSettingsLoaded, videoSettings.rememberBackgroundPlayback]);
  useEffect(() => {
    if (!videoSettingsLoaded) return;
    if (!videoSettings.rememberAspectRatio) {
      rememberedAspectExistsRef.current = false;
      rememberedAspectLoadedRef.current = false;
      return;
    }
    if (rememberedAspectLoadedRef.current) return;
    rememberedAspectLoadedRef.current = true;
    void loadRememberedVideoAspect().then((saved) => {
      if (!saved) return;
      rememberedAspectExistsRef.current = true;
      setVideoFit(saved.videoFit);
      setSelectedFrameAspect(saved.frameAspect);
    });
  }, [videoSettingsLoaded, videoSettings.rememberAspectRatio]);
  useEffect(() => {
    if (!actionHudText) return;
    const timeout = setTimeout(() => setActionHudText(null), 1000);
    return () => clearTimeout(timeout);
  }, [actionHudText]);

  const player = sharedVideoPlayer;
  const syncVideoAudioSessionAndEq = useCallback(() => {
    if (Platform.OS !== "android") return;
    try {
      const rawSid = Number((player as any).audioSessionId ?? 0);
      const sid = Number.isFinite(rawSid) && rawSid > 0 ? Math.round(rawSid) : undefined;
      setActiveMediaAudioSessionId(sid);
      if (sid) {
        void loadEqualizerSettings().then((eq) => {
          void applyNativeAudioEffects(eq, sid);
        });
      }
    } catch {
      // ignore if native session not exposed yet
    }
  }, [player]);
  useFocusEffect(
    useCallback(() => {
      syncVideoAudioSessionAndEq();
    }, [syncVideoAudioSessionAndEq]),
  );
  useEffect(() => {
    return () => {
      setActiveMediaAudioSessionId(undefined);
    };
  }, []);
  useEffect(() => {
    logPlayerDiagnostic({
      event: "video-layer-config",
      details: { surface: "textureView", overlayZ: 100, overlayElevation: 100, dockZ: 101, dockElevation: 101 },
    });
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    return () => {
      void ScreenOrientation.unlockAsync().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const applyOrientationFromInfo = (orientation: ScreenOrientation.Orientation) => {
      if (
        orientation === ScreenOrientation.Orientation.LANDSCAPE_LEFT ||
        orientation === ScreenOrientation.Orientation.LANDSCAPE_RIGHT
      ) {
        setSensorLandscape(true);
      } else if (
        orientation === ScreenOrientation.Orientation.PORTRAIT_UP ||
        orientation === ScreenOrientation.Orientation.PORTRAIT_DOWN
      ) {
        setSensorLandscape(false);
      }
    };
    void ScreenOrientation.getOrientationAsync()
      .then(applyOrientationFromInfo)
      .catch(() => undefined);
    const sub = ScreenOrientation.addOrientationChangeListener((event) => {
      applyOrientationFromInfo(event.orientationInfo.orientation);
    });
    return () => {
      ScreenOrientation.removeOrientationChangeListener(sub);
    };
  }, []);

  const applyAutoOrientationLock = useCallback(() => {
    if (Platform.OS === "web") return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.ALL)
      .catch(() => ScreenOrientation.unlockAsync().catch(() => undefined));
  }, []);
  useEffect(() => {
    if (Platform.OS === "web" || !videoSettingsLoaded) return;
    const lockKey = resolveOrientationLockKey(videoSettings.orientationMode);
    if (lockKey === "LANDSCAPE") {
      setAutoRotateEnabled(false);
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE)
        .catch(() => ScreenOrientation.unlockAsync().then(() => ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE)).catch(() => undefined));
    } else if (lockKey === "PORTRAIT_UP") {
      setAutoRotateEnabled(false);
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
        .catch(() => ScreenOrientation.unlockAsync().then(() => ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)).catch(() => undefined));
    } else {
      setAutoRotateEnabled(true);
      applyAutoOrientationLock();
    }
  }, [videoSettingsLoaded, videoSettings.orientationMode, applyAutoOrientationLock]);
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === "web" || !autoRotateEnabled) return;
      applyAutoOrientationLock();
    }, [autoRotateEnabled, applyAutoOrientationLock]),
  );

  useEffect(() => {
    if (width > 0 && height > 0 && width !== height) {
      setSensorLandscape(width > height);
    }
  }, [width, height]);
  useEffect(() => {
    if (Platform.OS === "web") return;
    // عند تغيير اتجاه الهاتف نُبقي أدوات المشغل ظاهرة حتى يستطيع المستخدم
    // الوصول إلى زر التدوير وباقي عناصر التحكم في الوضعين الرأسي والأفقي.
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [isLandscape]);

  useEffect(() => {
    // إعادة إظهار شريط الأدوات عند اختيار مقطع جديد داخل نفس شاشة المشغل.
    if (!currentItem?.id) return;
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [currentItem?.id]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    player.volume = 1;
    void hasSystemBrightnessPermission().then((granted) => {
      systemBrightnessPermittedRef.current = granted;
      setSystemBrightnessLinked(granted);
    });
    void readCurrentSystemBrightness().then((safeValue) => {
      brightnessStartRef.current = safeValue;
      localBrightnessRef.current = safeValue;
      setLocalBrightness(safeValue);
    });
    void getSystemMusicVolume().then((value) => {
      if (value === null) return;
      volumeStartRef.current = value;
      volumeRef.current = value;
      setVolume(value);
    });
  }, [player]);

  useEffect(() => {
    setIsPlaying(player.playing);
    const subscription = player.addListener("playingChange", ({ isPlaying: playing }) => {
      setIsPlaying(playing);
    });
    return () => subscription.remove();
  }, [player]);

  useEffect(() => {
    const updateSourceAspect = (track = player.videoTrack) => {
      setSourceAspect(resolveSourceAspect(track?.size?.width ?? 0, track?.size?.height ?? 0));
    };
    updateSourceAspect(player.videoTrack ?? player.availableVideoTracks.find((track) => track.isSupported));
    const subscription = player.addListener("videoTrackChange", ({ videoTrack }) => updateSourceAspect(videoTrack));
    return () => subscription.remove();
  }, [player]);

  useEffect(() => {
    const syncEmbeddedSubtitles = (tracks = player.availableSubtitleTracks, selected = player.subtitleTrack) => {
      setEmbeddedSubtitleTracks(tracks);
      setEmbeddedSubtitleId(selected?.id ?? null);
    };
    syncEmbeddedSubtitles();
    const tracksSubscription = player.addListener("availableSubtitleTracksChange", ({ availableSubtitleTracks }) => syncEmbeddedSubtitles(availableSubtitleTracks));
    const selectedSubscription = player.addListener("subtitleTrackChange", ({ subtitleTrack: selected }) => syncEmbeddedSubtitles(player.availableSubtitleTracks, selected));
    return () => {
      tracksSubscription.remove();
      selectedSubscription.remove();
    };
  }, [player]);

  useEffect(() => {
    const syncAudioTracks = (tracks = player.availableAudioTracks) => setAudioTracks(tracks);
    syncAudioTracks();
    const tracksSubscription = player.addListener("availableAudioTracksChange", ({ availableAudioTracks }) => syncAudioTracks(availableAudioTracks));
    return () => tracksSubscription.remove();
  }, [player]);

  const systemLanguageCode = useMemo(() => {
    try {
      const locale = Intl.DateTimeFormat().resolvedOptions().locale;
      return locale?.split(/[-_]/)[0]?.toLowerCase() || "ar";
    } catch {
      return "ar";
    }
  }, []);

  useEffect(() => {
    setSelectedAudioTrackId(player.audioTrack?.id ?? null);
    if (audioTracks.length === 0) return;
    const selected = matchPreferredAudioTrack(audioTracks, videoSettings.preferredAudioLanguage, systemLanguageCode);
    if (!selected || player.audioTrack?.id === selected.id) return;
    try {
      player.audioTrack = selected;
      setSelectedAudioTrackId(selected.id);
    } catch {
      // ignore unsupported track switching on device
    }
  }, [audioTracks, player, systemLanguageCode, videoSettings.preferredAudioLanguage]);

  useEffect(() => {
    setHdEnhanceActive(false);
    setDetectedQualityLabel(null);
  }, [currentVideoUri]);

  useEffect(() => {
    const evaluateVideoQuality = (tracks: { id?: string; size: { width: number; height: number }; bitrate?: number | null; isSupported: boolean }[]) => {
      const analysis = analyzeVideoResolutionQuality(tracks, player.videoTrack as any);
      if (analysis.currentLabel && analysis.currentLabel !== "تلقائي") {
        setDetectedQualityLabel(analysis.currentLabel);
      }
      if (analysis.bestTrack) {
        setSourceAspect(resolveSourceAspect(analysis.bestTrack.size.width, analysis.bestTrack.size.height));
        if (videoSettings.qualityEnhancementEnabled && (!videoSettings.rememberAspectRatio || !rememberedAspectExistsRef.current)) {
          setVideoFit("contain");
          setSelectedFrameAspect("source");
        }
      }
      if (!videoSettings.autoUpscaleLowResEnabled) return;
      if (analysis.betterTrack && "videoTrack" in player) {
        try {
          (player as any).videoTrack = analysis.betterTrack;
          if (analysis.enhancementLabel) setActionHudText(analysis.enhancementLabel);
        } catch {
          // Adaptive track lock not exposed on all devices
        }
      }
      if (analysis.isLowRes) {
        setHdEnhanceActive(true);
        setActionHudText(analysis.enhancementLabel ?? `تحسين تلقائي للجودة (${analysis.currentLabel} ← HD+)`);
        const sourceUri = resolvedVideoUri || currentVideoUri;
        if (sourceUri && sourceUri.startsWith("file://") && !upscaledAttemptedRef.current.has(sourceUri)) {
          upscaledAttemptedRef.current.add(sourceUri);
          void upscaleLowResVideoWithFfmpeg(sourceUri).then((res) => {
            if (!res.success || !res.outputUri || res.outputUri === sourceUri) return;
            const resumeAt = Math.max(0, player.currentTime || 0);
            void (async () => {
              try {
                if (typeof player.replaceAsync === "function") {
                  await player.replaceAsync({ uri: res.outputUri });
                } else {
                  player.replace({ uri: res.outputUri });
                }
                if (resumeAt > 0.5) player.currentTime = resumeAt;
                player.play();
                setActionHudText("تمت ترقية الدقة إلى 720p HD");
              } catch {
                // Keep instant clarity enhancement active
              }
            })();
          });
        }
      }
    };

    const onSourceLoad = ({ availableVideoTracks }: { availableVideoTracks: { id?: string; size: { width: number; height: number }; bitrate?: number | null; isSupported: boolean }[] }) => {
      evaluateVideoQuality(availableVideoTracks);
    };
    const subLoad = player.addListener("sourceLoad", onSourceLoad);
    if (player.availableVideoTracks?.length) {
      evaluateVideoQuality(player.availableVideoTracks as any);
    }
    return () => subLoad.remove();
  }, [currentVideoUri, player, resolvedVideoUri, videoSettings.autoUpscaleLowResEnabled, videoSettings.qualityEnhancementEnabled, videoSettings.rememberAspectRatio]);

  const cancelActiveExtraction = useCallback(() => {
    extractionCanceledRef.current = true;
    setIsExtracting(false);
    if (currentVideoUri) {
      cancelExtraction(currentVideoUri);
    }
  }, [currentVideoUri]);

  const triggerFfmpegExtraction = useCallback(
    async (targetUri: string, filename?: string) => {
      if (isExtracting) return;
      // Prevent redundant extractions or loops on files already converted to mp4
      if (
        extractionAttemptedUrisRef.current.has(targetUri) ||
        (targetUri.toLowerCase().includes("remo-extracted-") && targetUri.toLowerCase().endsWith(".mp4"))
      ) {
        setPlaybackError("تعذر تشغيل هذا الملف بعد تجهيز نسخة Media3 المتوافقة. قد يكون الملف تالفاً أو أن الترميز غير مدعوم على الجهاز.");
        return;
      }
      extractionAttemptedUrisRef.current.add(targetUri);
      if (currentItem?.id) {
        extractionAttemptedUrisRef.current.add(currentItem.id);
      }

      setIsExtracting(true);
      extractionCanceledRef.current = false;
      setPlaybackError(null);
      try {
        player.pause();
      } catch {
        // ignore
      }

      const result = await extractAndPrepareVideo(targetUri, {
        fileName: filename,
        forceTranscode: true,
        signal: {
          get aborted() {
            return extractionCanceledRef.current;
          },
          set aborted(val: boolean) {
            extractionCanceledRef.current = val;
          },
        },
        onProgress: (p) => {
          setExtractionProgress(p);
        },
      });

      setIsExtracting(false);
      if (extractionCanceledRef.current) return;

      if (result.success && result.outputUri) {
        setResolvedVideoUri(result.outputUri);
        extractionAttemptedUrisRef.current.add(result.outputUri);
        setPlaybackError(null);
        try {
          if (typeof player.replaceAsync === "function") {
            await player.replaceAsync({ uri: result.outputUri });
          } else {
            player.replace({ uri: result.outputUri });
          }
          player.play();
          setIsPlaying(true);
        } catch {
          setPlaybackError("تعذر تشغيل النسخة المجهّزة عبر Media3.");
        }
      } else {
        setPlaybackError(result.error || "تعذر تجهيز هذا الملف للتشغيل عبر Media3 على هذا الجهاز.");
      }
    },
    [isExtracting, player, currentItem?.id]
  );

  useEffect(() => {
    isExtractingRef.current = isExtracting;
  }, [isExtracting]);
  useEffect(() => {
    videoBackgroundUriRef.current = videoBackgroundUri;
  }, [videoBackgroundUri]);
  useEffect(() => {
    triggerFfmpegExtractionRef.current = triggerFfmpegExtraction;
  }, [triggerFfmpegExtraction]);
  useEffect(() => {
    cancelActiveExtractionRef.current = cancelActiveExtraction;
  }, [cancelActiveExtraction]);

  useEffect(() => {
    const subscription = player.addListener("statusChange", ({ status, error }) => {
      if (status === "loading") {
        setIsBuffering(true);
        return;
      }
      if (status === "error") {
        setIsBuffering(false);
        const errorMessage = typeof error === "string" ? error : error?.message;
        const effectiveUri = resolvedVideoUri || currentVideoUri;
        const isAlreadyExtracted = Boolean(
          effectiveUri &&
            (effectiveUri.includes("remo-extracted-") ||
              extractionAttemptedUrisRef.current.has(effectiveUri))
        );
        if (!isAlreadyExtracted && shouldAttemptFfmpegExtraction(effectiveUri || currentVideoUri || currentItem?.title || "", errorMessage)) {
          void triggerFfmpegExtractionRef.current(effectiveUri || currentVideoUri!, currentItem?.title);
          return;
        }
        if (errorMessage) setPlaybackError(errorMessage);
        return;
      }
      if (status === "readyToPlay") {
        setIsBuffering(false);
        setPlaybackError(null);
        syncVideoAudioSessionAndEq();
        // Guarantee instant autoplay once Media3 prepares the video source
        if (wantsAutoPlayRef.current && !userPausedRef.current) {
          try {
            player.staysActiveInBackground = backgroundPlaybackRef.current;
            player.showNowPlayingNotification = backgroundPlaybackRef.current;
            if (!player.playing) player.play();
            setIsPlaying(true);
            wantsAutoPlayRef.current = false;
          } catch {
            // retry handled by first frame / safety timer
          }
        }
      } else {
        setIsBuffering(false);
      }
    });
    return () => subscription.remove();
  }, [player, currentVideoUri, currentItem?.title, resolvedVideoUri]);

  useEffect(() => {
    player.staysActiveInBackground = backgroundPlaybackEnabled;
    player.showNowPlayingNotification = backgroundPlaybackEnabled;
  }, [player, backgroundPlaybackEnabled]);

  // Handle native media control actions (Next / Previous) from notification and lock screen
  useEffect(() => {
    const subscription = (player as any).addListener?.("mediaControlAction", (data: { action?: string }) => {
      if (data?.action === "next") {
        void playNext(repeatMode === "all");
      } else if (data?.action === "previous") {
        void playPrevious();
      }
    });
    return () => subscription?.remove?.();
  }, [player, playNext, playPrevious, repeatMode]);

  useEffect(() => {
    if (!currentVideoUri) return;
    let disposed = false;
    wantsAutoPlayRef.current = true;
    userPausedRef.current = false;
    setIsPlaying(true);
    setIsBuffering(true);
    const retryTimers: Array<ReturnType<typeof setTimeout>> = [];
    const ensurePlaying = () => {
      if (disposed || !wantsAutoPlayRef.current || userPausedRef.current || playbackErrorRef.current) return;
      try {
        if (!player.playing) {
          player.staysActiveInBackground = backgroundPlaybackRef.current;
          player.showNowPlayingNotification = backgroundPlaybackRef.current;
          player.play();
          setIsPlaying(true);
        } else {
          wantsAutoPlayRef.current = false;
          setIsBuffering(false);
        }
      } catch {
        // ignore until native ready
      }
    };

    const loadForegroundVideo = async () => {
      const memoryPromise = currentItem?.id ? getPlaybackMemory(currentItem.id).catch(() => null) : Promise.resolve(null);
      lastSavedSecondRef.current = 0;
      setResumePrompt(null);

      let playableUri = currentVideoUri;
      const isLegacy = isLegacyExtractionFormat(currentItem?.title || currentVideoUri);
      if (isLegacy) {
        try {
          const cachedExtracted = await checkExtractedCache(currentVideoUri);
          if (cachedExtracted) {
            playableUri = cachedExtracted;
          } else {
            playableUri = await resolvePlayableVideoUri(currentVideoUri, currentItem?.title || currentVideoUri);
          }
        } catch {
          playableUri = currentVideoUri;
        }
      }
      if (disposed) return;
      setResolvedVideoUri(playableUri);
      try {
        setPlaybackError(null);
        player.staysActiveInBackground = backgroundPlaybackRef.current;
        player.showNowPlayingNotification = backgroundPlaybackRef.current;
        const sourcePayload = {
          uri: playableUri,
          metadata: {
            title: currentItem?.title || "فيديو",
            artist: currentItem?.artist || "REMO PLAYER",
          },
        };
        if (typeof player.replaceAsync === "function") {
          await player.replaceAsync(sourcePayload);
        } else {
          player.replace(sourcePayload);
        }
        if (disposed) return;
        player.play();
        setIsPlaying(true);
        retryTimers.push(setTimeout(ensurePlaying, 180));
        retryTimers.push(setTimeout(ensurePlaying, 520));
        retryTimers.push(setTimeout(ensurePlaying, 1000));

        const memory = await memoryPromise;
        if (disposed) return;
        const resumeAt = resumePosition(memory, currentItem?.duration);
        const mode = videoSettingsRef.current.resumeMode;
        if (resumeAt > 4 && mode === "auto") {
          player.currentTime = resumeAt;
          ensurePlaying();
          setActionHudText(`استئناف تلقائي عند ${formatDuration(resumeAt)}`);
        } else if (resumeAt > 4 && mode === "ask") {
          setResumePrompt({ seconds: resumeAt, visible: true });
          if (resumeTimeoutRef.current) clearTimeout(resumeTimeoutRef.current);
          resumeTimeoutRef.current = setTimeout(() => {
            setResumePrompt((prev) => (prev ? { ...prev, visible: false } : null));
          }, 8500);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        if (!disposed && !extractionAttemptedUrisRef.current.has(playableUri) && shouldAttemptFfmpegExtraction(currentVideoUri || playableUri, message)) {
          void triggerFfmpegExtractionRef.current(playableUri, currentItem?.title);
          return;
        }
        if (!disposed) {
          setIsBuffering(false);
          setIsPlaying(false);
          setPlaybackError("تعذر فتح هذا الفيديو عبر Media3. قد يكون الترميز غير مدعوم من جهاز Android أو أن الملف لم يعد متاحاً.");
        }
      }
    };
    void loadForegroundVideo();
    return () => {
      disposed = true;
      retryTimers.forEach(clearTimeout);
      if (resumeTimeoutRef.current) clearTimeout(resumeTimeoutRef.current);
      if (videoScrubCooldownRef.current) clearTimeout(videoScrubCooldownRef.current);
      cancelActiveExtractionRef.current();
      try {
        if (keepVideoAliveRef.current || videoBackgroundUriRef.current === currentVideoUri) return;
        player.pause();
        player.staysActiveInBackground = false;
        player.showNowPlayingNotification = false;
        player.replace(null as any);
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVideoUri, currentItem?.id, player]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      player.staysActiveInBackground = backgroundPlaybackEnabled;
      player.showNowPlayingNotification = backgroundPlaybackEnabled;
      if (nextAppState === "active") {
        volumeGestureActiveRef.current = false;
        brightnessGestureActiveRef.current = false;
        lockedGestureModeRef.current = null;
        if (autoRotateEnabled && Platform.OS !== "web") {
          applyAutoOrientationLock();
        }
        setControlsVisible(true);
        setControlsActivity((activity) => activity + 1);
        setVideoTitleVisible(true);
      } else {
        volumeGestureActiveRef.current = false;
        brightnessGestureActiveRef.current = false;
        lockedGestureModeRef.current = null;
        setVolumeHud(false);
        setBrightnessHud(false);
      }
      if (shouldPauseVideoForBackground(nextAppState, pipActiveOrRequestedRef.current, backgroundPlaybackEnabled)) {
        try {
          player.pause();
          setIsPlaying(false);
        } catch {
          // ignore
        }
      }
    });
    return () => subscription.remove();
  }, [player, backgroundPlaybackEnabled, videoBackgroundUri]);

  useEffect(() => {
    if (!videoTitleVisible || !currentItem?.id) return;
    titleMarqueeRef.setValue(-32);
    const marquee = Animated.loop(
      Animated.sequence([
        Animated.timing(titleMarqueeRef, { toValue: 32, duration: 1500, useNativeDriver: true }),
        Animated.delay(250),
        Animated.timing(titleMarqueeRef, { toValue: -32, duration: 1500, useNativeDriver: true }),
        Animated.delay(250),
      ]),
    );
    marquee.start();
    return () => marquee.stop();
  }, [currentItem?.id, titleMarqueeRef, videoTitleVisible]);

  const toggleBackgroundAudio = useCallback(async () => {
    const next = !backgroundPlaybackEnabled;
    backgroundPlaybackRef.current = next;
    setBackgroundPlaybackEnabled(next);
    player.staysActiveInBackground = next;
    player.showNowPlayingNotification = next;
    await setVideoBackgroundPlaybackSetting(next).catch(() => undefined);
    setActionHudText(next ? "التشغيل بالخلفية: مفعل" : "التشغيل بالخلفية: متوقف");
  }, [backgroundPlaybackEnabled, player]);

  useEffect(() => { player.loop = repeatMode === "one"; }, [player, repeatMode]);
  useEffect(() => {
    const subscription = player.addListener("playToEnd", () => {
      if (
        repeatMode === "one" ||
        isAutoAdvancingRef.current ||
        playbackErrorRef.current
      ) {
        return;
      }
      const dur = player.duration;
      const cur = player.currentTime;
      if (dur > 1 && cur >= Math.max(0, dur - 1.5)) {
        if (lastAutoAdvancedItemRef.current === currentItem?.id) return;
        if (sleepOnVideoEnd || !videoSettings.autoPlayNext) {
          if (sleepOnVideoEnd) setSleepOnVideoEnd(false);
          player.pause();
          setIsPlaying(false);
          setActionHudText(sleepOnVideoEnd ? "توقف التشغيل بنهاية الفيديو" : "انتهى التشغيل");
          return;
        }
        lastAutoAdvancedItemRef.current = currentItem?.id ?? null;
        isAutoAdvancingRef.current = true;
        void playNext(repeatMode === "all").then((advanced) => {
          if (!advanced) setIsPlaying(false);
        }).finally(() => { isAutoAdvancingRef.current = false; });
      }
    });
    return () => subscription.remove();
  }, [currentItem?.id, player, playNext, repeatMode]);
  useEffect(() => {
    const sync = () => setExoTime(Math.max(0, player.currentTime || 0));
    sync();
    const interval = setInterval(sync, 100);
    return () => clearInterval(interval);
  }, [player]);
  const playbackTime = exoTime;
  const playbackDuration = player.duration;
  useEffect(() => {
    lastAutoAdvancedItemRef.current = null;
  }, [currentItem?.id]);
  useEffect(() => {
    if (!currentItem?.id || !videoSettings.autoPlayNext || repeatMode === "one" || playbackErrorRef.current || isNavigatingVideoRef.current) return;
    if (playbackDuration <= 1 || playbackTime < playbackDuration - 0.8 || isAutoAdvancingRef.current) return;
    if (lastAutoAdvancedItemRef.current === currentItem.id) return;
    lastAutoAdvancedItemRef.current = currentItem.id;
    isAutoAdvancingRef.current = true;
    void playNext(repeatMode === "all").then((advanced) => {
      if (!advanced) setIsPlaying(false);
    }).finally(() => { isAutoAdvancingRef.current = false; });
  }, [currentItem?.id, playNext, playbackDuration, playbackTime, repeatMode]);
  useEffect(() => {
    if (repeatStart === null || repeatEnd === null) return;
    if (playbackTime >= repeatEnd) {
      player.currentTime = repeatStart;
    }
  }, [playbackTime, player, repeatStart, repeatEnd]);

  useEffect(() => {
    if (!currentItem?.id || playbackTime < 4) return;
    const rounded = Math.floor(playbackTime);
    if (rounded - lastSavedSecondRef.current >= 4) {
      lastSavedSecondRef.current = rounded;
      void savePlaybackMemory({
        itemId: currentItem.id,
        position: playbackTime,
        updatedAt: Date.now(),
      });
    }
  }, [currentItem?.id, playbackTime]);
  const currentVideoId = currentItem?.mediaType === "video" ? currentItem.id : null;
  useEffect(() => {
    if (!currentVideoId) return;
    void loadLocalSubtitles(currentVideoId).then((saved) => {
      setSubtitleTrack(saved);
      setSubtitleEnabled(Boolean(saved));
    });
    void loadSubtitleOffset(currentVideoId).then(setSubtitleOffset);
  }, [currentVideoId]);
  useEffect(() => {
    void loadSubtitleAppearance().then((appearance) => {
      setSubtitleAppearance(appearance);
      subtitleAppearanceReadyRef.current = true;
    }).catch(() => {
      subtitleAppearanceReadyRef.current = true;
    });
  }, []);
  useEffect(() => {
    if (!subtitleAppearanceReadyRef.current) return;
    void saveSubtitleAppearance(subtitleAppearance).catch(() => undefined);
  }, [subtitleAppearance]);
  useEffect(() => {
    if (Platform.OS !== "android") return;
    let cancelled = false;
    const sync = async () => {
      if (volumeGestureActiveRef.current) return;
      const value = await getSystemMusicVolume();
      if (cancelled || value === null) return;
      const prev = lastObservedVolumeRef.current;
      lastObservedVolumeRef.current = value;
      volumeRef.current = value;
      setVolume(value);
      try { (player as any).setVolumeBoost?.(Math.max(0, value - 1.0)); } catch (_) {}
      if (volumeInitializedRef.current && prev !== null && Math.abs(value - prev) >= 0.01) {
        showVolumeHud(1100);
      } else {
        volumeInitializedRef.current = true;
      }
    };
    void sync();
    const interval = setInterval(() => void sync(), 250);
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (volumeHudTimerRef.current) {
        clearTimeout(volumeHudTimerRef.current);
        volumeHudTimerRef.current = null;
      }
    };
  }, [player, showVolumeHud]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    let cancelled = false;
    const syncBrightness = async () => {
      const granted = await hasSystemBrightnessPermission();
      if (cancelled) return;
      systemBrightnessPermittedRef.current = granted;
      setSystemBrightnessLinked(granted);
      if (brightnessGestureActiveRef.current || !granted) return;
      const value = await readCurrentSystemBrightness();
      if (cancelled) return;
      localBrightnessRef.current = value;
      setLocalBrightness(value);
    };
    const interval = setInterval(() => void syncBrightness(), 550);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    if (videoSleepMinutes === null || videoSleepMinutes <= 0) return;
    const timer = setTimeout(() => {
      setVideoSleepMinutes((prev) => {
        if (prev === null || prev <= 1) {
          player.pause();
          setIsPlaying(false);
          setActionHudText("انتهى مؤقت النوم");
          return null;
        }
        return prev - 1;
      });
    }, 60000);
    return () => clearTimeout(timer);
  }, [player, videoSleepMinutes]);

  useEffect(() => {
    return () => {
      if (brightnessHudTimerRef.current) {
        clearTimeout(brightnessHudTimerRef.current);
        brightnessHudTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!speedHud) return;
    const timeout = setTimeout(() => setSpeedHud(false), 1100);
    return () => clearTimeout(timeout);
  }, [speedHud]);

  useEffect(() => {
    if (!controlsVisible || controlsLocked || fitPanelOpen) return;
    const timeout = setTimeout(() => setControlsVisible(false), 3200);
    return () => clearTimeout(timeout);
  }, [controlsActivity, controlsLocked, controlsVisible, fitPanelOpen]);

  useEffect(() => {
    if (!currentItem?.id) return;
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [currentItem?.id]);

  useEffect(() => {
    if (titleHideTimerRef.current) clearTimeout(titleHideTimerRef.current);
    setVideoTitleVisible(true);
    if (!currentItem?.id || !isPlaying) return;
    titleHideTimerRef.current = setTimeout(() => {
      setVideoTitleVisible(false);
      titleHideTimerRef.current = null;
    }, 2400);
    return () => {
      if (titleHideTimerRef.current) clearTimeout(titleHideTimerRef.current);
      titleHideTimerRef.current = null;
    };
  }, [currentItem?.id, isPlaying]);

  const safeSeekBy = useCallback((seconds: number) => {
    const target = resolveSafeVideoSeek(playbackTime, playbackDuration, seconds);
    if (target === null) return false;
    try {
      player.currentTime = target;
      return true;
    } catch {
      return false;
    }
  }, [playbackDuration, playbackTime, player]);
  const seekToMemoryCapsule = useCallback((capsule: VideoMemoryCapsule) => {
    const target = Math.max(0, Math.min(capsule.position, playbackDuration || currentItem?.duration || capsule.position));
    player.currentTime = target;
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [currentItem?.duration, playbackDuration, player]);

  const addMemoryCapsule = useCallback(() => {
    if (!currentVideoUri) return;
    const capsule = createVideoMemoryCapsule(playbackTime, `كبسولة ${formatDuration(playbackTime)}`);
    const next = upsertVideoMemoryCapsule(memoryCapsules, capsule);
    setMemoryCapsules(next);
    void saveVideoMemoryCapsules(currentVideoUri, next);
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [currentVideoUri, memoryCapsules, playbackTime]);

  const deleteMemoryCapsule = useCallback((id: string) => {
    if (!currentVideoUri) return;
    const next = removeVideoMemoryCapsule(memoryCapsules, id);
    setMemoryCapsules(next);
    void saveVideoMemoryCapsules(currentVideoUri, next);
  }, [currentVideoUri, memoryCapsules]);

  const toggleFocusMode = useCallback(() => {
    const next = !focusMode;
    setFocusMode(next);
    setFitPanelOpen(false);
    if (next) {
      setDisplayMode("cinematic");
      setVideoFit("cover");
      setVideoTitleVisible(false);
    } else {
      setDisplayMode("auto");
      setVideoFit("auto");
      setVideoTitleVisible(true);
    }
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, [focusMode]);

  // System MediaSession handlers for Web, Picture-in-Picture, lock-screen & Bluetooth controls
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator) || !currentItem) return;

    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentItem.title,
        artist: currentItem.artist || "REMO PLAYER",
        album: currentItem.album || "فيديو",
      });

      navigator.mediaSession.setActionHandler("previoustrack", () => {
        void playPrevious();
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        void playNext(repeatMode === "all");
      });
      navigator.mediaSession.setActionHandler("play", () => {
        player.play();
        setIsPlaying(true);
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        player.pause();
        setIsPlaying(false);
      });
      navigator.mediaSession.setActionHandler("seekbackward", () => {
        void safeSeekBy(-videoSettings.seekInterval);
      });
      navigator.mediaSession.setActionHandler("seekforward", () => {
        void safeSeekBy(videoSettings.seekInterval);
      });
    } catch {
      // ignore
    }
  }, [currentItem, playNext, playPrevious, repeatMode, player, safeSeekBy, videoSettings.seekInterval]);
  const revealControls = useCallback(() => {
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
  }, []);
  const toggleControls = useCallback(() => {
    if (controlsLocked) return;
    setControlsVisible((visible) => !visible);
    setControlsActivity((activity) => activity + 1);
  }, [controlsLocked]);
  const showSeekHud = useCallback((seconds: number) => {
    if (seekHudTimerRef.current) clearTimeout(seekHudTimerRef.current);
    setSeekHud({ seconds: Math.abs(seconds), direction: seconds >= 0 ? "forward" : "backward" });
    seekHudTimerRef.current = setTimeout(() => {
      setSeekHud(null);
      seekHudTimerRef.current = null;
    }, 900);
  }, []);
  const restoreTemporarySpeed = useCallback(() => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
    if (!temporarySpeedActiveRef.current) return false;
    player.playbackRate = originalPlaybackRateRef.current;
    temporarySpeedActiveRef.current = false;
    setTemporarySpeedActive(false);
    return true;
  }, [player]);
  const scheduleTemporarySpeed = useCallback(() => {
    if (controlsLocked || !videoSettings.longPressSpeedEnabled) return;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      originalPlaybackRateRef.current = player.playbackRate || speed;
      player.playbackRate = videoSettings.longPressSpeed;
      if (videoSettings.longPressVibrationEnabled) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      temporarySpeedActiveRef.current = true;
      setTemporarySpeedActive(true);
      longPressTimerRef.current = null;
    }, 360);
  }, [controlsLocked, player, speed, videoSettings.longPressSpeed, videoSettings.longPressSpeedEnabled, videoSettings.longPressVibrationEnabled]);
  useEffect(() => () => {
    if (seekHudTimerRef.current) clearTimeout(seekHudTimerRef.current);
  }, []);
  useEffect(() => () => { if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current); }, []);
  useEffect(() => () => { restoreTemporarySpeed(); }, [restoreTemporarySpeed]);
  const cycleVolumeBoost = useCallback(() => {
    let next = 1.0;
    if (volume < 0.99) {
      next = 1.25;
    } else if (volume < 1.24) {
      next = 1.25;
    } else if (volume < 1.49) {
      next = 1.5;
    } else if (volume < 1.99) {
      next = 2.0;
    } else {
      next = 1.0;
    }
    volumeRef.current = next;
    lastObservedVolumeRef.current = next;
    setVolume(next);
    showVolumeHud(1200);
    try { (player as any).setVolumeBoost?.(Math.max(0, next - 1.0)); } catch (_) {}
    void setSystemMusicVolume(next, true);
    setActionHudText(next > 1.0 ? `⚡ تعزيز الصوت (Booster): ${Math.round(next * 100)}%` : "الصوت: 100% قياسي");
  }, [player, showVolumeHud, volume]);

  const panResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => !controlsLocked,
    onStartShouldSetPanResponderCapture: () => !controlsLocked,
    onMoveShouldSetPanResponder: (_, gesture) => shouldActivateVideoGesture(gesture.dx, gesture.dy, controlsLocked),
    onMoveShouldSetPanResponderCapture: (_, gesture) => shouldActivateVideoGesture(gesture.dx, gesture.dy, controlsLocked),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => {
      volumeGestureActiveRef.current = true;
      brightnessGestureActiveRef.current = true;
      gestureMovedRef.current = false;
      lockedGestureModeRef.current = null;
      touchStartX.current = Number.isFinite(event.nativeEvent.pageX) ? event.nativeEvent.pageX : event.nativeEvent.locationX;
      seekGestureStartRef.current = playbackTime;
      lastSeekGestureUpdateRef.current = 0;
      brightnessStartRef.current = localBrightnessRef.current;
      volumeStartRef.current = volumeRef.current;
      void getSystemMusicVolume().then((systemVolume) => {
        if (systemVolume === null || gestureMovedRef.current) return;
        volumeStartRef.current = systemVolume;
        volumeRef.current = systemVolume;
        setVolume(systemVolume);
      });
      if (systemBrightnessPermittedRef.current) {
        void readCurrentSystemBrightness().then((sysBrightness) => {
          if (gestureMovedRef.current) return;
          brightnessStartRef.current = sysBrightness;
          localBrightnessRef.current = sysBrightness;
          setLocalBrightness(sysBrightness);
        });
      }
      scheduleTemporarySpeed();
    },
    onPanResponderMove: (_, gesture) => {
      if (Math.abs(gesture.dx) > 8 || Math.abs(gesture.dy) > 8) {
        gestureMovedRef.current = true;
        restoreTemporarySpeed();
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = null;
        }
      }
      const action = resolveVideoGesture(gesture.dx, gesture.dy, touchStartX.current, width, videoSettings.progressDragDirection);
      if (!lockedGestureModeRef.current && action) {
        lockedGestureModeRef.current = action.type;
      }
      const activeMode = lockedGestureModeRef.current ?? action?.type ?? null;
      if (activeMode === "brightness") {
        const nextBrightness = resolveLocalBrightness(brightnessStartRef.current, gesture.dy, mediaSurfaceHeight);
        if (nextBrightness !== null) {
          localBrightnessRef.current = nextBrightness;
          setLocalBrightness(nextBrightness);
          showBrightnessHud(0);
          const now = Date.now();
          if (now - lastBrightnessUpdateRef.current >= 65) {
            lastBrightnessUpdateRef.current = now;
            const request = ++brightnessWriteSerialRef.current;
            void applySystemOrScreenBrightness(nextBrightness, systemBrightnessPermittedRef.current).then((res) => {
              if (request !== brightnessWriteSerialRef.current) return;
              localBrightnessRef.current = res.applied;
              setSystemBrightnessLinked(res.linkedToSystem);
            });
          }
        }
      }
      if (activeMode === "volume") {
        const nextVolume = resolveLocalVolume(volumeStartRef.current, gesture.dy, mediaSurfaceHeight, 2.0);
        if (nextVolume !== null) {
          volumeRef.current = nextVolume;
          lastObservedVolumeRef.current = nextVolume;
          setVolume(nextVolume);
          showVolumeHud(0);
          try { (player as any).setVolumeBoost?.(Math.max(0, nextVolume - 1.0)); } catch (_) {}
          const now = Date.now();
          if (now - lastVolumeUpdateRef.current >= 55) {
            lastVolumeUpdateRef.current = now;
            const request = ++volumeWriteSerialRef.current;
            void setSystemMusicVolume(nextVolume, true).then((systemVolume) => {
              if (request !== volumeWriteSerialRef.current) return;
              if (systemVolume === null) {
                if (Platform.OS === "web") player.volume = nextVolume;
                return;
              }
              player.volume = 1;
              if (!volumeGestureActiveRef.current) {
                volumeRef.current = systemVolume;
                lastObservedVolumeRef.current = systemVolume;
                setVolume(systemVolume);
              }
              logPlayerDiagnostic({ event: "system-volume-write", details: { requested: nextVolume.toFixed(3), applied: systemVolume.toFixed(3), verified: true } });
            });
          }
        }
      }
      if (activeMode === "seek" && action?.type === "seek") {
        const now = Date.now();
        if (now - lastSeekGestureUpdateRef.current >= 24) {
          lastSeekGestureUpdateRef.current = now;
          const target = resolveSafeVideoSeek(seekGestureStartRef.current, playbackDuration, action.seconds);
          if (target !== null) {
            player.currentTime = target;
          }
        }
      }
    },
    onPanResponderRelease: (event, gesture) => {
      if (controlsLocked) {
        volumeGestureActiveRef.current = false;
        brightnessGestureActiveRef.current = false;
        lockedGestureModeRef.current = null;
        return;
      }
      const action = resolveVideoGesture(gesture.dx, gesture.dy, touchStartX.current, width, videoSettings.progressDragDirection);
      const activeMode = lockedGestureModeRef.current ?? action?.type ?? null;
      const wasTemporarySpeed = restoreTemporarySpeed();
      if (activeMode === "seek" && action?.type === "seek") {
        if (safeSeekBy(action.seconds)) {
          showSeekHud(action.seconds);
        }
      }
      if (activeMode === "volume") {
        const finalVolume = volumeRef.current;
        try { (player as any).setVolumeBoost?.(Math.max(0, finalVolume - 1.0)); } catch (_) {}
        const request = ++volumeWriteSerialRef.current;
        void setSystemMusicVolume(finalVolume, true).then((systemVolume) => {
          if (request !== volumeWriteSerialRef.current || systemVolume === null) return;
          player.volume = 1;
          volumeRef.current = systemVolume;
          setVolume(systemVolume);
          logPlayerDiagnostic({ event: "system-volume-release", details: { requested: finalVolume.toFixed(3), applied: systemVolume.toFixed(3), verified: true } });
        });
      }
      if (activeMode === "brightness") {
        const finalBrightness = localBrightnessRef.current;
        const request = ++brightnessWriteSerialRef.current;
        void applySystemOrScreenBrightness(finalBrightness, systemBrightnessPermittedRef.current).then((res) => {
          if (request !== brightnessWriteSerialRef.current) return;
          localBrightnessRef.current = res.applied;
          setSystemBrightnessLinked(res.linkedToSystem);
        });
      }
      volumeGestureActiveRef.current = false;
      brightnessGestureActiveRef.current = false;
      lockedGestureModeRef.current = null;
      if (activeMode === "volume") showVolumeHud(850);
      if (activeMode === "brightness") showBrightnessHud(850);
      if (!activeMode && !wasTemporarySpeed) {
        if (videoSettings.doubleTapSeekEnabled) {
          const now = Date.now();
          const tapX = Number.isFinite(event.nativeEvent.locationX) ? event.nativeEvent.locationX : touchStartX.current;
          const prevTap = lastTapRef.current;
          if (prevTap && now - prevTap.time <= 280) {
            if (singleTapTimerRef.current) {
              clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            lastTapRef.current = null;
            const deltaSeconds = resolveDoubleTapSeekSeconds(tapX, width, videoSettings.seekInterval);
            if (deltaSeconds !== null && safeSeekBy(deltaSeconds)) {
              showSeekHud(deltaSeconds);
            }
            return;
          }
          lastTapRef.current = { time: now, x: tapX };
          if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
          singleTapTimerRef.current = setTimeout(() => {
            lastTapRef.current = null;
            singleTapTimerRef.current = null;
            setVideoTitleVisible(true);
            toggleControls();
          }, 250);
        } else {
          setVideoTitleVisible(true);
          toggleControls();
        }
      }
    },
    onPanResponderTerminate: () => {
      const wasMode = lockedGestureModeRef.current;
      volumeGestureActiveRef.current = false;
      brightnessGestureActiveRef.current = false;
      lockedGestureModeRef.current = null;
      if (wasMode === "volume") showVolumeHud(550);
      if (wasMode === "brightness") showBrightnessHud(550);
      restoreTemporarySpeed();
    },
  }), [controlsLocked, mediaSurfaceHeight, playbackDuration, playbackTime, player, restoreTemporarySpeed, safeSeekBy, scheduleTemporarySpeed, showBrightnessHud, showSeekHud, showVolumeHud, toggleControls, videoSettings.doubleTapSeekEnabled, videoSettings.progressDragDirection, videoSettings.seekInterval, width]);
  const progressResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          if (videoScrubCooldownRef.current) {
            clearTimeout(videoScrubCooldownRef.current);
            videoScrubCooldownRef.current = null;
          }
          pendingVideoSeekRef.current = null;
          setIsScrubbing(true);
          revealControls();

          const trackW = progressTrackWidth.current > 0 ? progressTrackWidth.current : 320;
          const localX = Math.max(0, Math.min(trackW, event.nativeEvent.locationX));
          const dur = playbackDuration || currentItem?.duration || 0;
          const target = resolveVideoProgressSeek(localX, trackW, dur, videoSettings.progressDirection) ?? 0;

          videoInitialTouchRef.current = { startX: localX, width: trackW, startTime: target };
          videoScrubbingTimeRef.current = target;
          setScrubbingTime(target);
        },
        onPanResponderMove: (_event, gestureState) => {
          revealControls();
          const { width: trackW, startX } = videoInitialTouchRef.current;
          const dur = playbackDuration || currentItem?.duration || 0;
          const currentLocalX = Math.max(0, Math.min(trackW, startX + gestureState.dx * videoSettings.progressScrubSpeed));
          const target = resolveVideoProgressSeek(currentLocalX, trackW, dur, videoSettings.progressDirection) ?? 0;

          videoScrubbingTimeRef.current = target;
          setScrubbingTime(target);
        },
        onPanResponderRelease: (_event, gestureState) => {
          const { width: trackW, startX } = videoInitialTouchRef.current;
          const dur = playbackDuration || currentItem?.duration || 0;
          const currentLocalX = Math.max(0, Math.min(trackW, startX + gestureState.dx * videoSettings.progressScrubSpeed));
          const target = resolveVideoProgressSeek(currentLocalX, trackW, dur, videoSettings.progressDirection) ?? 0;

          videoScrubbingTimeRef.current = target;
          setScrubbingTime(target);
          pendingVideoSeekRef.current = { target, expiresAt: Date.now() + 950 };

          player.currentTime = target;

          if (videoScrubCooldownRef.current) clearTimeout(videoScrubCooldownRef.current);
          videoScrubCooldownRef.current = setTimeout(() => {
            setIsScrubbing(false);
          }, 120);
        },
        onPanResponderTerminate: () => {
          const target = videoScrubbingTimeRef.current;
          pendingVideoSeekRef.current = { target, expiresAt: Date.now() + 950 };
          player.currentTime = target;
          if (videoScrubCooldownRef.current) clearTimeout(videoScrubCooldownRef.current);
          videoScrubCooldownRef.current = setTimeout(() => {
            setIsScrubbing(false);
          }, 120);
        },
      }),
    [currentItem?.duration, playbackDuration, player, revealControls, videoSettings.progressDirection, videoSettings.progressScrubSpeed]
  );

  const videoLibraryRoute = folderPath ? `/(tabs)/video?folderPath=${encodeURIComponent(folderPath)}` : "/(tabs)/video";
  const pendingVideoSeek = pendingVideoSeekRef.current;
  if (pendingVideoSeek && (Math.abs(playbackTime - pendingVideoSeek.target) <= 1.2 || Date.now() >= pendingVideoSeek.expiresAt)) {
    pendingVideoSeekRef.current = null;
  }
  const effectivePlaybackTime = isScrubbing
    ? scrubbingTime
    : pendingVideoSeek && Date.now() < pendingVideoSeek.expiresAt && Math.abs(playbackTime - pendingVideoSeek.target) > 1.2
      ? pendingVideoSeek.target
      : playbackTime;
  const shiftedSubtitleTime = Math.max(0, effectivePlaybackTime - subtitleOffset);
  const activeCue = subtitleTrack?.cues.find((cue) => shiftedSubtitleTime >= cue.start && shiftedSubtitleTime <= cue.end);
  const progress = playbackDuration > 0 ? Math.min(100, (effectivePlaybackTime / playbackDuration) * 100) : 0;
  const exitVideo = useCallback(async () => {
    if (isNavigatingVideoRef.current) return;
    isNavigatingVideoRef.current = true;
    cancelActiveExtraction();
    restoreTemporarySpeed();
    setControlsVisible(false);
    volumeGestureActiveRef.current = false;
    brightnessGestureActiveRef.current = false;
    lockedGestureModeRef.current = null;
    if (volumeHudTimerRef.current) { clearTimeout(volumeHudTimerRef.current); volumeHudTimerRef.current = null; }
    if (brightnessHudTimerRef.current) { clearTimeout(brightnessHudTimerRef.current); brightnessHudTimerRef.current = null; }
    setVolumeHud(false);
    setBrightnessHud(false);
    if (currentItem?.id && playbackTime >= 4) {
      void savePlaybackMemory({
        itemId: currentItem.id,
        position: playbackTime,
        updatedAt: Date.now(),
      });
    }
    keepVideoAliveRef.current = true;
    showMiniPlayer();
    if (Platform.OS !== "web") {
      void ScreenOrientation.unlockAsync().catch(() => undefined);
    }
    if (router.canGoBack()) router.back(); else router.replace(videoLibraryRoute as never);
  }, [cancelActiveExtraction, currentItem?.id, playbackTime, restoreTemporarySpeed, router, showMiniPlayer, videoLibraryRoute]);
  
  useEffect(() => {
    const onHardwareBack = () => {
      if (controlsLocked) {
        setControlsLocked(false);
        return true;
      }
      if (subtitlePanelOpen) {
        setSubtitlePanelOpen(false);
        return true;
      }
      if (fitPanelOpen) {
        setFitPanelOpen(false);
        return true;
      }
      if (speedModalOpen) {
        setSpeedModalOpen(false);
        return true;
      }
      if (infoModalOpen) {
        setInfoModalOpen(false);
        return true;
      }
      if (translationOpen) {
        setTranslationOpen(false);
        return true;
      }
      void exitVideo();
      return true;
    };
    const subscription = BackHandler.addEventListener("hardwareBackPress", onHardwareBack);
    return () => subscription.remove();
  }, [controlsLocked, subtitlePanelOpen, fitPanelOpen, speedModalOpen, infoModalOpen, translationOpen, exitVideo]);

  if (!currentItem || currentItem.mediaType !== "video") {
    return <ScreenContainer><View style={styles.empty}><Text style={styles.emptyText}>اختر فيديو من مكتبتك أولاً.</Text><Pressable onPress={() => router.canGoBack() ? router.back() : router.replace(videoLibraryRoute as never)} style={styles.backButton}><Text style={styles.backText}>العودة للفيديوهات</Text></Pressable></View></ScreenContainer>;
  }

  const toggleAutoRotateSensor = () => {
    if (Platform.OS === "web") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    if (autoRotateEnabled) {
      setAutoRotateEnabled(false);
      const lockTarget = isLandscape
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP;
      void ScreenOrientation.lockAsync(lockTarget).catch(() => undefined);
      setActionHudText(isLandscape ? "تم تثبيت الوضع الأفقي" : "تم تثبيت الوضع العمودي");
    } else {
      setAutoRotateEnabled(true);
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.ALL)
        .catch(() => ScreenOrientation.unlockAsync().catch(() => undefined));
      setActionHudText("التدوير التلقائي بحساس الهاتف: مفعل");
    }
  };
  const flipOrientationManually = () => {
    if (Platform.OS === "web") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setAutoRotateEnabled(false);
    const currentlyLandscape = width > height;
    const nextKey = nextManualOrientationLock(currentlyLandscape);
    const primaryTarget =
      nextKey === "LANDSCAPE"
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP;
    const fallbackTarget =
      nextKey === "LANDSCAPE"
        ? ScreenOrientation.OrientationLock.LANDSCAPE_LEFT
        : ScreenOrientation.OrientationLock.PORTRAIT;
    void ScreenOrientation.lockAsync(primaryTarget)
      .then(() => {
        setSensorLandscape(nextKey === "LANDSCAPE");
      })
      .catch(() =>
        ScreenOrientation.unlockAsync()
          .then(() => ScreenOrientation.lockAsync(fallbackTarget))
          .then(() => setSensorLandscape(nextKey === "LANDSCAPE"))
          .catch(() => undefined),
      );
    setActionHudText(nextKey === "LANDSCAPE" ? "تم التدوير للوضع الأفقي" : "تم التدوير للوضع العمودي");
  };
  const rotateVideo = flipOrientationManually;
  const toggleHdEnhance = () => {
    const next = !hdEnhanceActive;
    setHdEnhanceActive(next);
    if (next) {
      const analysis = analyzeVideoResolutionQuality(player.availableVideoTracks as any, player.videoTrack as any);
      if (analysis.betterTrack && "videoTrack" in player) {
        try {
          (player as any).videoTrack = analysis.betterTrack;
        } catch {
          // Adaptive track lock not exposed on all devices
        }
      } else if (analysis.bestTrack && "videoTrack" in player) {
        try {
          (player as any).videoTrack = analysis.bestTrack;
        } catch {
          // ignore
        }
      }
      applyAspectChange("contain", "source");
      setDisplayMode("quality");
      const sourceUri = resolvedVideoUri || currentVideoUri;
      if (analysis.isLowRes && sourceUri && sourceUri.startsWith("file://") && !upscaledAttemptedRef.current.has(sourceUri)) {
        upscaledAttemptedRef.current.add(sourceUri);
        void upscaleLowResVideoWithFfmpeg(sourceUri).then((res) => {
          if (!res.success || !res.outputUri || res.outputUri === sourceUri) return;
          const resumeAt = Math.max(0, player.currentTime || 0);
          void (async () => {
            try {
              if (typeof player.replaceAsync === "function") {
                await player.replaceAsync({ uri: res.outputUri });
              } else {
                player.replace({ uri: res.outputUri });
              }
              if (resumeAt > 0.5) player.currentTime = resumeAt;
              player.play();
              setActionHudText("تمت ترقية الدقة إلى 720p HD");
            } catch {
              // Keep instant enhancement active
            }
          })();
        });
      }
      setActionHudText(
        analysis.enhancementLabel ??
          `تحسين الدقة والوضوح HD+: مفعل${detectedQualityLabel ? ` (${detectedQualityLabel})` : ""}`
      );
    } else {
      setDisplayMode("auto");
      setActionHudText("تحسين الدقة التلقائي: متوقف");
    }
  };
  const handleFirstFrame = () => {
    setIsBuffering(false);
    syncVideoAudioSessionAndEq();
    if (wantsAutoPlayRef.current && !userPausedRef.current && !playbackErrorRef.current) {
      try {
        if (!player.playing) player.play();
        setIsPlaying(true);
        wantsAutoPlayRef.current = false;
      } catch {
        // ignore
      }
    }
    setControlsVisible(true);
    setControlsActivity((activity) => activity + 1);
    if (Platform.OS === "web") return;
    revealControls();
  };
  const applyAspectChange = (nextFit: VideoFitMode, nextAspect: FrameAspect | null) => {
    setVideoFit(nextFit);
    setSelectedFrameAspect(nextAspect);
    if (videoSettings.rememberAspectRatio && nextAspect) {
      rememberedAspectExistsRef.current = true;
      void saveRememberedVideoAspect({ videoFit: nextFit, frameAspect: nextAspect });
    }
  };
  const cycleAspectDirectly = () => {
    const next = nextQuickFrameAspect(selectedFrameAspect ?? defaultFrameAspect);
    applyAspectChange(next.videoFit, next.frameAspect);
    setActionHudText(`نسبة العرض: ${next.label}`);
  };
  const chooseMode = (mode: DisplayMode) => {
    const nextMode: DisplayMode = mode === displayMode && mode !== "auto" ? "auto" : mode;
    const supportedTracks = [...player.availableVideoTracks]
      .filter((track) => track.isSupported)
      .sort((a, b) => (b.size.width * b.size.height) - (a.size.width * a.size.height) || (b.bitrate ?? 0) - (a.bitrate ?? 0));
    const bestTrack = supportedTracks[0];

    if (displayMode === "hdr" && nextMode !== "hdr" && preHdrBrightnessRef.current !== null) {
      const restore = preHdrBrightnessRef.current;
      preHdrBrightnessRef.current = null;
      localBrightnessRef.current = restore;
      setLocalBrightness(restore);
      void applySystemOrScreenBrightness(restore, systemBrightnessPermittedRef.current);
    }

    if (nextMode === "quality") {
      if (bestTrack && "videoTrack" in player) {
        try { (player as any).videoTrack = bestTrack; } catch {}
      }
      setHdEnhanceActive(true);
      applyAspectChange("contain", "source");
      setDisplayMode("quality");
      setActionHudText(
        bestTrack
          ? `وضع الجودة العالية: ${bestTrack.size.width}×${bestTrack.size.height}${bestTrack.bitrate ? ` · ${Math.round(bestTrack.bitrate / 1000)}kbps` : ""}`
          : "وضع الجودة والوضوح HD+ مفعل"
      );
      return;
    }

    if (nextMode === "cinematic") {
      applyAspectChange("cover", "21:9");
      setDisplayMode("cinematic");
      setActionHudText("الوضع السينمائي 21:9 مفعل");
      return;
    }

    if (nextMode === "hdr") {
      if (bestTrack && "videoTrack" in player) {
        try { (player as any).videoTrack = bestTrack; } catch {}
      }
      if (preHdrBrightnessRef.current === null) {
        preHdrBrightnessRef.current = localBrightnessRef.current;
      }
      const hdrBrightness = Math.max(localBrightnessRef.current, 0.96);
      localBrightnessRef.current = hdrBrightness;
      setLocalBrightness(hdrBrightness);
      void applySystemOrScreenBrightness(hdrBrightness, systemBrightnessPermittedRef.current);
      applyAspectChange("contain", "source");
      setDisplayMode("hdr");
      setActionHudText(bestTrack ? "وضع HDR مفعل (سطوع وتباين ديناميكي)" : "وضع HDR الذكي مفعل (سطوع وتباين)");
      return;
    }

    setHdEnhanceActive(false);
    applyAspectChange("auto", null);
    setDisplayMode("auto");
    setActionHudText("وضع العرض: تلقائي قياسي");
  };
  const togglePlay = async () => {
    if (player.playing) {
      userPausedRef.current = true;
      wantsAutoPlayRef.current = false;
      player.pause();
      setIsPlaying(false);
      return;
    }
    userPausedRef.current = false;
    wantsAutoPlayRef.current = false;
    player.staysActiveInBackground = backgroundPlaybackEnabled;
    player.showNowPlayingNotification = backgroundPlaybackEnabled;
    player.play();
    setIsPlaying(true);
  };
  const applyVideoSpeed = (nextSpeed: number) => {
    const clamped = Math.round(Math.max(0.25, Math.min(4.0, nextSpeed)) * 100) / 100;
    try {
      player.preservesPitch = true;
      player.playbackRate = clamped;
      setSpeed(clamped);
      setSpeedHud(true);
    } catch {
      Alert.alert("تعذر تغيير السرعة", "لا يدعم هذا الفيديو تغيير السرعة حالياً.");
    }
  };
  const cycleSpeed = () => {
    applyVideoSpeed(nextVideoPlaybackSpeed(speed));
  };
  const selectAudioTrack = (track: AudioTrack) => {
    try {
      player.audioTrack = track;
      setSelectedAudioTrackId(track.id);
      setActionHudText(`المسار الصوتي: ${track.label || track.language || "مسار صوتي"}`);
    } catch {
      Alert.alert("تعذر تبديل الصوت", "لا يدعم الجهاز تبديل هذا المسار الصوتي حالياً.");
    }
  };
  const toggleMute = () => { const next = !muted; player.muted = next; setMuted(next); };
  const openPip = async () => { if (!pipSupported) { Alert.alert("النافذة العائمة", "وضع النافذة العائمة غير مدعوم على هذا الجهاز أو يحتاج تفعيله من إعدادات النظام."); return; } pipActiveOrRequestedRef.current = true; try { await viewRef.current?.startPictureInPicture(); } catch { pipActiveOrRequestedRef.current = false; Alert.alert("النافذة العائمة", "تعذر بدء النافذة العائمة الآن. تحقق من السماح بها لتطبيق REMO PLAYER في إعدادات Android."); } };
  const setAbPoint = () => { if (repeatStart === null || repeatEnd !== null) { setRepeatStart(playbackTime); setRepeatEnd(null); Alert.alert("تكرار A–B", "تم تحديد النقطة A. انتقل إلى نهاية المقطع واضغط الزر مرة أخرى لتحديد B."); } else { const end = Math.max(playbackTime, repeatStart + 1); setRepeatEnd(end); Alert.alert("تكرار A–B", `سيُكرر المشغل المقطع بين ${formatDuration(repeatStart)} و${formatDuration(end)}.`); } };
  const resetAb = () => { setRepeatStart(null); setRepeatEnd(null); };
  const previousVideo = async () => {
    if (isNavigatingVideoRef.current) return;
    isNavigatingVideoRef.current = true;
    try {
      if (!(await playPrevious())) safeSeekBy(-videoSettings.seekInterval);
    } catch {
      Alert.alert("تعذر تشغيل السابق", "تعذر تبديل الفيديو الآن. حاول بعد لحظة.");
    } finally {
      isNavigatingVideoRef.current = false;
    }
  };
  const nextVideo = async () => {
    if (isNavigatingVideoRef.current) return;
    isNavigatingVideoRef.current = true;
    try {
      if (!(await playNext())) safeSeekBy(videoSettings.seekInterval);
    } catch {
      Alert.alert("تعذر تشغيل التالي", "تعذر تبديل الفيديو الآن. حاول بعد لحظة.");
    } finally {
      isNavigatingVideoRef.current = false;
    }
  };
  const repeatIcon: keyof typeof MaterialIcons.glyphMap = repeatMode === "one" ? "repeat-one" : "repeat";
  const shareVideo = async () => { setIsSharing(true); try { if (!(await Sharing.isAvailableAsync())) { Alert.alert("المشاركة غير متاحة", "لا تتوفر لوحة المشاركة في بيئة المعاينة أو على هذا الجهاز."); return; } await Sharing.shareAsync(currentItem.uri, { dialogTitle: `مشاركة ${currentItem.title}`, mimeType: "video/*" }); } catch { Alert.alert("تعذرت المشاركة", "تحقق من أن الملف ما زال متاحاً ويمكن للتطبيق قراءته."); } finally { setIsSharing(false); } };
  const captureFrame = async () => {
    setIsCapturingFrame(true);
    try {
      const existing = await MediaLibrary.getPermissionsAsync();
      const permission = existing.granted ? existing : await MediaLibrary.requestPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("إذن الصور مطلوب", "اسمح بحفظ الصور لكي يتم حفظ لقطة الفيديو في معرض جهازك.");
        return;
      }
      const frame = await VideoThumbnails.getThumbnailAsync(currentItem.uri, {
        time: Math.max(0, Math.round(playbackTime * 1000)),
        quality: 0.92,
      });
      await MediaLibrary.createAssetAsync(frame.uri);
      Alert.alert("تم حفظ اللقطة", "حُفظت لقطة الإطار الحالي في معرض الصور.");
    } catch {
      Alert.alert("تعذر التقاط لقطة", "تأكد من أن الفيديو متاح محلياً ومن أن Android يسمح بقراءة الملف وحفظ الصور.");
    } finally {
      setIsCapturingFrame(false);
    }
  };
  const selectEmbeddedSubtitle = (track: SubtitleTrack | null) => {
    try {
      player.subtitleTrack = track;
      setEmbeddedSubtitleId(track?.id ?? null);
      setSubtitleEnabled(Boolean(track) || Boolean(subtitleTrack));
    } catch {
      Alert.alert("تعذر اختيار الترجمة", "لا يدعم Android مسار الترجمة المحدد لهذا الفيديو.");
    }
  };
  const retryCurrentVideo = async () => {
    if (!currentVideoUri) return;
    setPlaybackError(null);
    const playableUri = resolvedVideoUri || currentVideoUri;
    try {
      if (typeof player.replaceAsync === "function") {
        await player.replaceAsync({ uri: playableUri });
      } else {
        player.replace({ uri: playableUri });
      }
      player.play();
      setIsPlaying(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!extractionAttemptedUrisRef.current.has(playableUri) && shouldAttemptFfmpegExtraction(currentVideoUri || playableUri, message)) {
        void triggerFfmpegExtraction(playableUri, currentItem?.title);
        return;
      }
      setPlaybackError("تعذر إعادة تشغيل الفيديو عبر Media3. تحقق من دعم الجهاز لترميز الملف.");
    }
  };
  const importSubtitleFile = async () => { try { const result = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: false, copyToCacheDirectory: false }); if (result.canceled) return; const asset = result.assets[0]; if (!supportsSubtitleImport(asset.name)) { Alert.alert("صيغة ترجمة غير مدعومة", "اختر ملف ترجمة نصياً من صيغ SRT أو VTT أو ASS أو SSA أو SAMI أو SUB أو MPL أو PJS أو TXT."); return; } const content = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 }); const cues = parseSubtitleFile(content, asset.name); const extension = asset.name.split(".").pop()?.toUpperCase() ?? "SUB"; const track: LocalSubtitleTrack = { targetLanguage: `ملف ${extension}`, detectedLanguage: "ترجمة محلية", createdAt: Date.now(), cues }; await saveLocalSubtitles(currentItem.id, track); setSubtitleTrack(track); setSubtitleEnabled(true); Alert.alert("تم استيراد الترجمة", `أُضيفت ${cues.length} أسطر من ملف ${asset.name}.`); } catch (error) { const message = error instanceof Error ? error.message : "تعذر قراءة ملف الترجمة."; Alert.alert("تعذر استيراد الترجمة", message); } };
  const generateTranslation = async () => { try { const videoBase64 = await readVideoForTranslation(currentItem.uri); const generated = await translateMutation.mutateAsync({ videoBase64, targetLanguage }); const track: LocalSubtitleTrack = { ...generated, createdAt: Date.now() }; await saveLocalSubtitles(currentItem.id, track); setSubtitleTrack(track); setSubtitleEnabled(true); setTranslationOpen(false); Alert.alert("تم إنشاء الترجمة", `حُفظت ${track.cues.length} أسطر باللغة ${targetLanguage} داخل REMO PLAYER.`); } catch (error) { const message = error instanceof Error ? error.message : "تعذّر إنشاء الترجمة حالياً."; Alert.alert("تعذرت الترجمة", message); } };
  const displayIcon = (mode: DisplayMode): keyof typeof MaterialIcons.glyphMap => mode === "hdr" ? "hdr-on" : mode === "cinematic" ? "movie-filter" : mode === "quality" ? "high-quality" : "auto-awesome";
  const topActions: { icon: keyof typeof MaterialIcons.glyphMap; label: string; active?: boolean; onPress: () => void }[] = [
    { icon: "share", label: isSharing ? "جارٍ المشاركة" : "مشاركة سريعة", active: isSharing, onPress: () => void shareVideo() },
    ...displayModes.map((mode) => ({ icon: displayIcon(mode.id), label: mode.label, active: displayMode === mode.id, onPress: () => chooseMode(mode.id) })),
    { icon: "translate", label: "ترجمة", active: Boolean(subtitleTrack), onPress: () => setTranslationOpen(true) },
    { icon: "subtitles", label: "مسارات", active: Boolean(embeddedSubtitleId), onPress: () => setSubtitlePanelOpen(true) },
    { icon: "subtitles", label: "استيراد", onPress: () => void importSubtitleFile() },
    { icon: "bedtime", label: videoSleepMinutes ? `نوم ${videoSleepMinutes}د` : sleepOnVideoEnd ? "نوم: النهاية" : "مؤقت نوم", active: Boolean(videoSleepMinutes || sleepOnVideoEnd), onPress: () => setSleepModalOpen(true) },
    { icon: "graphic-eq", label: "المعادل", onPress: () => router.push("/player/equalizer" as never) },
    { icon: "edit", label: "تحرير", onPress: () => router.push("/player/edit-video" as never) },
    { icon: "picture-in-picture-alt", label: "نافذة", onPress: () => void openPip() },
    { icon: "photo-camera", label: isCapturingFrame ? "يلتقط" : "لقطة", onPress: () => void captureFrame() },
    { icon: "info-outline", label: "معلومات", active: infoModalOpen, onPress: () => setInfoModalOpen(true) },
  ];
  const showTool = (id: VideoToolId) => videoSettings.toolbarButtons.includes(id);
  const isLtrProgress = videoSettings.progressDirection === "ltr";
  const toolbarPositionStyle =
    videoSettings.toolbarPosition === "top"
      ? styles.toolbarTop
      : videoSettings.toolbarPosition === "bottom"
        ? styles.toolbarBottom
        : videoSettings.toolbarPosition === "left"
          ? styles.toolbarLeft
          : videoSettings.toolbarPosition === "right"
            ? styles.toolbarRight
            : styles.toolbarCenter;
  const progressDirectionStyle = isLtrProgress ? styles.progressLtr : styles.progressRtl;
  const thumbHalfOffset = isScrubbing ? 11 : 9;
  const progressThumbPositionStyle = (
    isLtrProgress
      ? { left: `${progress}%`, right: "auto", marginLeft: -thumbHalfOffset }
      : { right: `${progress}%`, left: "auto", marginRight: -thumbHalfOffset }
  ) as ViewStyle;
  const progressStyle =
    videoSettings.progressStyle === "thick"
      ? styles.progressThick
      : videoSettings.progressStyle === "glow"
        ? styles.progressGlow
        : videoSettings.progressStyle === "dashed"
          ? styles.progressDashed
          : null;
  const progressThumbStyle =
    videoSettings.progressThumbStyle === "square"
      ? styles.progressSquare
      : videoSettings.progressThumbStyle === "diamond"
        ? styles.progressDiamond
        : styles.progressCircle;
  const rewindIconName: keyof typeof MaterialIcons.glyphMap =
    videoSettings.seekInterval === 5 ? "replay-5" : videoSettings.seekInterval === 30 ? "replay-30" : "replay-10";
  const forwardIconName: keyof typeof MaterialIcons.glyphMap =
    videoSettings.seekInterval === 5 ? "forward-5" : videoSettings.seekInterval === 30 ? "forward-30" : "forward-10";
  return <ScreenContainer edges={[]}>
    <StatusBar hidden animated />
    <View style={[styles.root, isLandscape && styles.landscapeRoot]}>
        <View onLayout={(event) => { const { width: nextWidth, height: nextHeight } = event.nativeEvent.layout; if (nextWidth > 0 && nextHeight > 0) setSurfaceSize({ width: nextWidth, height: nextHeight }); }} style={[styles.mediaSurface, isLandscape && styles.landscapeSurface]}>
        <View style={[styles.videoContainer, { overflow: "hidden" }, frameStyle, mirrored && styles.mirrored]}>
          <VideoView ref={viewRef} onFirstFrameRender={handleFirstFrame} onPictureInPictureStart={() => { pipActiveOrRequestedRef.current = true; setControlsVisible(false); }} onPictureInPictureStop={() => { pipActiveOrRequestedRef.current = false; }} style={styles.video} player={player} nativeControls={false} allowsFullscreen allowsPictureInPicture startsPictureInPictureAutomatically={false} contentFit={effectiveFit} contentPosition={{ dx: 0, dy: 0 }} surfaceType="textureView" useExoShutter={false} />
        </View>
        {videoTitleVisible ? (
          <Pressable
            onPress={() => { setVideoTitleVisible((visible) => !visible); toggleControls(); }}
            style={[styles.videoTitleBar, { top: Math.max(12, safeTopInset - 2) }]}
            accessibilityRole="button"
            accessibilityLabel="إظهار أو إخفاء اسم الفيديو"
          >
            <MaterialIcons name="movie" size={18} color={colors.cyan} />
            <View style={styles.videoTitleTextViewport}>
              <Animated.Text numberOfLines={1} ellipsizeMode="middle" style={[styles.videoTitleText, { transform: [{ translateX: titleMarqueeRef }] }]}>{currentItem.title}</Animated.Text>
            </View>
            <MaterialIcons name="expand-less" size={17} color={colors.muted} />
          </Pressable>
        ) : (
          <Pressable
            onPress={() => { setVideoTitleVisible(true); toggleControls(); }}
            style={styles.videoTitleReveal}
            accessibilityRole="button"
            accessibilityLabel="إظهار اسم الفيديو"
          />
        )}
        <View collapsable={false} {...panResponder.panHandlers} style={styles.gestureSurface} />
        <Pressable onPress={exitVideo} style={[styles.persistentBack, { top: safeTopInset }]} accessibilityLabel="العودة إلى مجلد الفيديو"><MaterialIcons name="arrow-forward" size={25} color={colors.text} /></Pressable>
        <Pressable onPress={() => setSubtitlePanelOpen(true)} style={[styles.captionButton, { top: safeTopInset }, subtitlePanelOpen && styles.captionButtonActive]} accessibilityLabel="فتح إعدادات الترجمة"><MaterialIcons name="closed-caption" size={23} color={subtitlePanelOpen ? colors.background : colors.text} /><Text style={[styles.captionButtonText, subtitlePanelOpen && styles.captionButtonTextActive]}>CC</Text></Pressable>
        <Pressable
          onPress={flipOrientationManually}
          onLongPress={toggleAutoRotateSensor}
          style={({ pressed }) => [
            styles.persistentRotate,
            { top: safeTopInset },
            autoRotateEnabled && styles.persistentRotateAuto,
            pressed && styles.dimmed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={autoRotateEnabled ? "تدوير الشاشة (اضغط مطولاً للتحكم بالحساس)" : "تبديل أفقي أو عمودي"}
        >
          <MaterialIcons
            name={autoRotateEnabled ? "screen-rotation" : isLandscape ? "stay-current-portrait" : "stay-current-landscape"}
            size={19}
            color={autoRotateEnabled ? colors.background : colors.cyan}
          />
          <Text style={[styles.persistentRotateText, autoRotateEnabled && styles.persistentRotateTextAuto]}>
            {getOrientationStatusLabel(autoRotateEnabled, isLandscape)}
          </Text>
        </Pressable>
        {hdEnhanceActive || (detectedQualityLabel && /2K|4K|8K/i.test(detectedQualityLabel)) ? (
          <View pointerEvents="none" style={[styles.hdEnhanceBadge, !hdEnhanceActive && styles.uhdQualityBadge]}>
            <MaterialIcons
              name={hdEnhanceActive ? "auto-fix-high" : "hd"}
              size={14}
              color={hdEnhanceActive ? "#06101A" : "#7DF9FF"}
            />
            <Text style={[styles.hdEnhanceBadgeText, !hdEnhanceActive && styles.uhdQualityBadgeText]}>
              {hdEnhanceActive ? `HD+ ${detectedQualityLabel ?? "محسّن"}` : detectedQualityLabel}
            </Text>
          </View>
        ) : null}
        {displayMode === "hdr" ? (
          <>
            <View pointerEvents="none" style={styles.hdrHighlightOverlay} />
            <View pointerEvents="none" style={styles.modeBadge}><MaterialIcons name="hdr-on" size={14} color="#06101A" /><Text style={styles.modeBadgeText}>HDR</Text></View>
          </>
        ) : null}
        {displayMode === "cinematic" ? (
          <>
            <View pointerEvents="none" style={styles.cinematicGradeOverlay} />
            <View pointerEvents="none" style={[styles.cinemaLetterboxBar, { top: 0, height: isLandscape ? 16 : "14%" }]} />
            <View pointerEvents="none" style={[styles.cinemaLetterboxBar, { bottom: 0, height: isLandscape ? 16 : "14%" }]} />
          </>
        ) : null}
        {displayMode === "quality" ? <View pointerEvents="none" style={styles.qualityClarityOverlay} /> : null}
        {nightMode ? <View pointerEvents="none" style={styles.nightOverlay} /> : null}
        {subtitleEnabled && activeCue ? <View pointerEvents="none" style={[styles.subtitleOverlay, { backgroundColor: subtitleAppearance.backgroundColor }]}><Text style={[styles.subtitleText, { color: subtitleAppearance.color, fontSize: subtitleAppearance.fontSize, lineHeight: Math.round(subtitleAppearance.fontSize * 1.4) }]}>{activeCue.text}</Text></View> : null}
        {volumeHud ? (
          <>
            <View pointerEvents="none" style={[styles.gestureMeter, styles.volumeMeter, volume > 1.0 && styles.volumeMeterBoost]}>
              <View style={styles.gestureTrack}>
                <View style={[styles.gestureFill, { height: `${Math.min(100, Math.round(volume * 100))}%` }, volume > 1.0 && styles.gestureFillBoost]} />
              </View>
              <MaterialIcons name={volume > 1.0 ? "bolt" : "volume-up"} size={28} color={volume > 1.0 ? "#F59E0B" : colors.text} />
            </View>
            <View pointerEvents="none" style={[styles.gestureReadout, volume > 1.0 && styles.gestureReadoutBoost]}>
              <Text style={[styles.gestureReadoutText, volume > 1.0 && styles.gestureReadoutTextBoost]}>
                {volume > 1.0 ? `⚡ تعزيز الصوت (Booster): ${Math.round(volume * 100)}%` : `الصوت: ${Math.round(volume * 100)}%`}
              </Text>
            </View>
          </>
        ) : null}
        {brightnessHud ? (
    <>
      <View pointerEvents="none" style={[styles.gestureMeter, styles.brightnessMeter]}>
        <View style={styles.gestureTrack}>
          <View style={[styles.gestureFill, { height: `${Math.round(localBrightness * 100)}%` }]} />
        </View>
        <MaterialIcons name="brightness-high" size={28} color={colors.text} />
      </View>
      <View pointerEvents="box-none" style={styles.gestureReadout}>
        <Text style={styles.gestureReadoutText}>
          {systemBrightnessLinked ? "سطوع النظام" : "سطوع الشاشة"}: {Math.round(localBrightness * 100)}%
        </Text>
        {!systemBrightnessLinked && Platform.OS === "android" ? (
          <Pressable
            onPress={() => {
              brightnessPermPromptedRef.current = true;
              void requestSystemBrightnessPermission().then((granted) => {
                systemBrightnessPermittedRef.current = granted;
                setSystemBrightnessLinked(granted);
                if (granted) {
                  void applySystemOrScreenBrightness(localBrightnessRef.current, true);
                  setActionHudText("تم ربط السطوع بنظام Android");
                }
              });
            }}
            style={styles.brightnessLinkChip}
          >
            <Text style={styles.brightnessLinkChipText}>ربط بنظام الهاتف</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  ) : null}
        {seekHud ? <View pointerEvents="none" style={styles.seekHud}><MaterialIcons name={seekHud.direction === "forward" ? "fast-forward" : "fast-rewind"} size={25} color={colors.cyan} /><Text style={styles.seekHudText}>{seekHud.direction === "forward" ? "تقديم" : "رجوع"} {seekHud.seconds} ث</Text></View> : null}
        {temporarySpeedActive ? <View pointerEvents="none" style={[styles.temporarySpeedHud, { top: 24, minWidth: 250, minHeight: 54, paddingHorizontal: 14, flexDirection: "row-reverse", gap: 8 }]}><MaterialIcons name="fast-forward" size={23} color={colors.text} /><Text style={styles.volumeText}>زيادة سرعة التشغيل <Text style={{ color: "#39D353" }}>{videoSettings.longPressSpeed}×</Text></Text></View> : null}
        {speedHud && !temporarySpeedActive ? <View pointerEvents="none" style={[styles.temporarySpeedHud, { top: 24, minWidth: 130, minHeight: 45, paddingHorizontal: 14 }]}><Text style={styles.volumeText}>السرعة {speed}×</Text></View> : null}
        {actionHudText && !temporarySpeedActive ? <View pointerEvents="none" style={[styles.temporarySpeedHud, { top: 76, minWidth: 150, minHeight: 42, paddingHorizontal: 14 }]}><Text style={styles.volumeText}>{actionHudText}</Text></View> : null}
        {playbackError ? (
          <View style={styles.playbackError}>
            <MaterialIcons name="error-outline" size={24} color="#FECACA" />
            <Text style={styles.playbackErrorText}>{playbackError}</Text>
            <View style={{ flexDirection: "row-reverse", flexWrap: "wrap", gap: 10, marginTop: 8, justifyContent: "center" }}>
              <Pressable onPress={retryCurrentVideo} style={styles.retryButton}>
                <Text style={styles.retryText}>إعادة المحاولة</Text>
              </Pressable>
              {currentVideoUri ? (
                <Pressable
                  onPress={() => void triggerFfmpegExtraction(resolvedVideoUri || currentVideoUri, currentItem?.title)}
                  style={[styles.retryButton, { backgroundColor: "#10B981" }]}
                >
                  <Text style={[styles.retryText, { color: "#FFFFFF" }]}>معالجة عبر FFmpeg</Text>
                </Pressable>
              ) : null}

              <Pressable onPress={exitVideo} style={[styles.retryButton, { backgroundColor: "rgba(255,255,255,0.18)" }]}>
                <Text style={styles.retryText}>العودة للفيديوهات</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
        {isExtracting ? (
          <View style={styles.extractionOverlay} pointerEvents="box-none">
            <View style={styles.extractionCard}>
              <View style={styles.extractionHeaderRow}>
                <ActivityIndicator size="small" color={colors.cyan} />
                <Text style={styles.extractionTitle}>محرك FFmpeg: استخراج وتجهيز الفيديو</Text>
              </View>
              <Text style={styles.extractionStage}>
                {extractionProgress.stage || "جارٍ معالجة الحاوية والترميز المتوافق..."}
              </Text>
              <View style={styles.extractionBarTrack}>
                <View
                  style={[
                    styles.extractionBarFill,
                    { width: `${Math.max(4, Math.min(100, extractionProgress.percent))}%` },
                  ]}
                />
              </View>
              <Text style={styles.extractionPercent}>{Math.round(extractionProgress.percent)}%</Text>
              <View style={{ flexDirection: "row-reverse", gap: 10, marginTop: 10 }}>
                <Pressable
                  onPress={cancelActiveExtraction}
                  style={[styles.retryButton, { backgroundColor: "rgba(255,255,255,0.18)" }]}
                >
                  <Text style={styles.retryText}>إلغاء</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
        {fitPanelOpen && !controlsLocked ? <View style={styles.fitPanel}><View style={styles.fitPanelHeader}><Pressable onPress={() => setFitPanelOpen(false)} style={styles.fitPanelClose}><MaterialIcons name="close" size={20} color={colors.text} /></Pressable><Text style={styles.fitPanelTitle}>الشاشة</Text></View><Text style={styles.fitPanelLabel}>طريقة العرض</Text><View style={styles.fitModeRow}>{fitModes.map((mode) => <Pressable key={mode.id} onPress={() => applyAspectChange(mode.id, frameAspect)} style={[styles.fitModeButton, videoFit === mode.id && styles.fitModeButtonActive]}><MaterialIcons name={mode.icon} size={24} color={videoFit === mode.id ? colors.background : colors.text} /><Text style={[styles.fitModeText, videoFit === mode.id && styles.fitModeTextActive]}>{mode.label}</Text></Pressable>)}</View><Text style={styles.fitPanelLabel}>قياسي</Text><View style={styles.frameAspectRow}>{frameAspects.map((aspect) => <Pressable key={aspect.id} onPress={() => applyAspectChange(videoFit, aspect.id)} style={[styles.frameAspectButton, frameAspect === aspect.id && styles.frameAspectButtonActive]}><Text style={[styles.frameAspectText, frameAspect === aspect.id && styles.frameAspectTextActive]}>{aspect.label}</Text></Pressable>)}</View></View> : null}
        {/* Mini Resume Prompt Card */}
        {resumePrompt?.visible ? (
          <View style={styles.resumePromptFloatingCard}>
            <View style={styles.resumePromptHeader}>
              <View style={styles.resumePromptIconCircle}>
                <MaterialIcons name="history" size={20} color={colors.cyan} />
              </View>
              <View style={styles.resumePromptTextWrap}>
                <Text style={styles.resumePromptTitle}>متابعة المشاهدة؟</Text>
                <Text style={styles.resumePromptSubtitle}>
                  توقفت سابقاً عند <Text style={styles.resumePromptHighlight}>{formatDuration(resumePrompt.seconds)}</Text>
                </Text>
              </View>
              <Pressable
                onPress={() => setResumePrompt((prev) => (prev ? { ...prev, visible: false } : null))}
                style={styles.resumePromptClose}
                hitSlop={8}
                accessibilityLabel="إغلاق الإشعار"
              >
                <MaterialIcons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>
            <View style={styles.resumePromptActions}>
              <Pressable
                onPress={() => {
                  const target = resumePrompt.seconds;
                  setResumePrompt(null);
                  player.currentTime = target;
                }}
                style={({ pressed }) => [styles.resumeButtonPrimary, pressed && { opacity: 0.75 }]}
              >
                <MaterialIcons name="play-arrow" size={19} color="#08111F" />
                <Text style={styles.resumeButtonPrimaryText}>مواصلة ({formatDuration(resumePrompt.seconds)})</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setResumePrompt(null);
                  player.currentTime = 0;
                }}
                style={({ pressed }) => [styles.resumeButtonSecondary, pressed && { opacity: 0.75 }]}
              >
                <MaterialIcons name="replay" size={16} color={colors.text} />
                <Text style={styles.resumeButtonSecondaryText}>من البداية</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {subtitlePanelOpen ? (
          <View style={styles.subtitleMenuOverlay}>
            <Pressable style={styles.subtitleMenuBackdrop} onPress={() => setSubtitlePanelOpen(false)} />
            <View style={styles.subtitleMenuSheet}>
              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 8, gap: 4 }}>
              <View style={styles.subtitleMenuHeader}>
                <Pressable onPress={() => setSubtitleEnabled((enabled) => !enabled)} style={styles.subtitleToggleRow} accessibilityLabel={subtitleEnabled ? "إيقاف الترجمة" : "تشغيل الترجمة"}>
                  <View style={[styles.subtitleToggleTrack, subtitleEnabled && styles.subtitleToggleTrackOn]}>
                    <View style={[styles.subtitleToggleThumb, subtitleEnabled && styles.subtitleToggleThumbOn]} />
                  </View>
                </Pressable>
                <Pressable onPress={() => setSubtitlePanelOpen(false)} style={styles.subtitleMenuTitleRow} accessibilityLabel="إغلاق قائمة الترجمة">
                  <Text style={styles.subtitleMenuTitle}>العنوان الفرعي</Text>
                  <MaterialIcons name="arrow-forward" size={22} color={colors.text} />
                </Pressable>
              </View>

              <Text style={styles.subtitleMenuSection}>الترجمة الحالية</Text>
              {subtitleTrack ? (
                <Pressable onPress={() => setSubtitleEnabled((enabled) => !enabled)} style={styles.subtitleCurrentRow}>
                  <Text numberOfLines={2} style={styles.subtitleCurrentName}>{subtitleTrack.targetLanguage || "ترجمة خارجية"}</Text>
                  <MaterialIcons name={subtitleEnabled ? "check-circle" : "radio-button-unchecked"} size={20} color={subtitleEnabled ? colors.cyan : colors.muted} />
                </Pressable>
              ) : (
                <Text style={styles.subtitleCurrentEmpty}>لا توجد ترجمة خارجية محمّلة لهذا الفيديو</Text>
              )}

              <Pressable onPress={() => { setSubtitlePanelOpen(false); void importSubtitleFile(); }} style={styles.subtitleMenuItem}>
                <Text style={styles.subtitleMenuItemText}>فتح ملف ترجمة (SRT / VTT / ASS)</Text>
              </Pressable>
              <Pressable onPress={() => { setSubtitlePanelOpen(false); setTranslationOpen(true); }} style={styles.subtitleMenuItem}>
                <Text style={styles.subtitleMenuItemText}>ترجمة AI الذكية للفيديو</Text>
              </Pressable>
              <Text style={styles.subtitleMenuSection}>تزامن توقيت الترجمة</Text>
              <View style={styles.subtitleSetting}>
                <Text style={styles.subtitleSettingLabel}>الإزاحة الحالية: {subtitleOffset > 0 ? `+${subtitleOffset}` : subtitleOffset} ثانية</Text>
                <View style={styles.subtitleChoiceRow}>
                  {[-1, -0.5, 0, 0.5, 1].map((step) => (
                    <Pressable
                      key={step}
                      onPress={() => {
                        const next = step === 0 ? 0 : subtitleOffset + step;
                        void saveSubtitleOffset(currentItem.id, next).then(setSubtitleOffset);
                      }}
                      style={[styles.subtitleSizeChoice, step === 0 && subtitleOffset === 0 && styles.subtitleChoiceActive]}
                    >
                      <Text style={[styles.subtitleSizeText, step === 0 && subtitleOffset === 0 && styles.subtitleChoiceTextActive]}>
                        {step === 0 ? "0" : step > 0 ? `+${step}` : String(step)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={styles.subtitleMenuSection}>أنماط سريعة للترجمة</Text>
              <View style={styles.subtitlePresetGrid}>
                {SUBTITLE_STYLE_PRESETS.map((preset) => {
                  const active = subtitleAppearance.fontSize === preset.appearance.fontSize && subtitleAppearance.color === preset.appearance.color && subtitleAppearance.backgroundColor === preset.appearance.backgroundColor;
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => setSubtitleAppearance(preset.appearance)}
                      style={[styles.subtitlePresetChip, active && styles.subtitleChoiceActive]}
                    >
                      <Text style={[styles.subtitlePresetText, active && styles.subtitleChoiceTextActive]}>{preset.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.subtitleMenuSection}>مظهر الترجمة</Text>
              <View style={styles.subtitleSetting}>
                <Text style={styles.subtitleSettingLabel}>حجم الخط: {subtitleAppearance.fontSize}</Text>
                <View style={styles.subtitleChoiceRow}>
                  {[14, 18, 22, 26].map((size) => (
                    <Pressable key={size} onPress={() => setSubtitleAppearance((current) => ({ ...current, fontSize: size }))} style={[styles.subtitleSizeChoice, subtitleAppearance.fontSize === size && styles.subtitleChoiceActive]}>
                      <Text style={[styles.subtitleSizeText, subtitleAppearance.fontSize === size && styles.subtitleChoiceTextActive]}>{size}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={styles.subtitleSetting}>
                <Text style={styles.subtitleSettingLabel}>لون النص</Text>
                <View style={styles.subtitleChoiceRow}>
                  {subtitleTextColors.map((choice) => (
                    <Pressable key={choice.value} onPress={() => setSubtitleAppearance((current) => ({ ...current, color: choice.value }))} style={[styles.subtitleColorChoice, subtitleAppearance.color === choice.value && styles.subtitleChoiceActive]}>
                      <View style={[styles.subtitleColorDot, { backgroundColor: choice.value }]} />
                    </Pressable>
                  ))}
                </View>
              </View>
              <View style={styles.subtitleSetting}>
                <Text style={styles.subtitleSettingLabel}>خلفية النص</Text>
                <View style={styles.subtitleChoiceRow}>
                  {subtitleBackgroundColors.map((choice) => (
                    <Pressable key={choice.value} onPress={() => setSubtitleAppearance((current) => ({ ...current, backgroundColor: choice.value }))} style={[styles.subtitleColorChoice, subtitleAppearance.backgroundColor === choice.value && styles.subtitleChoiceActive]}>
                      <View style={[styles.subtitleColorDot, { backgroundColor: choice.value }]} />
                    </Pressable>
                  ))}
                </View>
              </View>

              {audioTracks.length > 0 ? (
                <>
                  <Text style={styles.subtitleMenuSection}>مسارات الصوت المضمّنة ({audioTracks.length})</Text>
                  {audioTracks.map((track, idx) => {
                    const activeAudio = (selectedAudioTrackId ?? player.audioTrack?.id) === track.id;
                    return (
                      <Pressable
                        key={`audio-${track.id}-${idx}`}
                        onPress={() => selectAudioTrack(track)}
                        style={[styles.subtitleOption, activeAudio && styles.subtitleOptionActive]}
                      >
                        <Text style={[styles.subtitleOptionText, activeAudio && styles.subtitleOptionTextActive]}>
                          {track.label || track.language || `مسار صوت ${idx + 1}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </>
              ) : null}
              <Text style={styles.subtitleMenuSection}>مسارات الترجمة المضمّنة</Text>
              <Pressable onPress={() => selectEmbeddedSubtitle(null)} style={[styles.subtitleOption, embeddedSubtitleId === null && styles.subtitleOptionActive]}>
                <Text style={[styles.subtitleOptionText, embeddedSubtitleId === null && styles.subtitleOptionTextActive]}>إيقاف الترجمة المضمنة</Text>
              </Pressable>
              {embeddedSubtitleTracks.length ? embeddedSubtitleTracks.map((track) => (
                <Pressable key={track.id} onPress={() => selectEmbeddedSubtitle(track)} style={[styles.subtitleOption, embeddedSubtitleId === track.id && styles.subtitleOptionActive]}>
                  <Text style={[styles.subtitleOptionText, embeddedSubtitleId === track.id && styles.subtitleOptionTextActive]}>{track.label || track.language || "مسار ترجمة"}</Text>
                </Pressable>
              )) : <Text style={styles.noSubtitleText}>لا يحتوي هذا الفيديو على مسارات ترجمة مضمّنة.</Text>}
              </ScrollView>
            </View>
          </View>
        ) : null}
        {controlsLocked ? <View style={styles.lockOverlay}><Pressable onPress={() => setControlsLocked(false)} style={styles.unlockButton}><MaterialIcons name="lock" size={24} color={colors.text} /><Text style={styles.unlockText}>المس لفك القفل</Text></Pressable></View> : null}
      </View>
      {/* طبقة مستقلة فوق سطح Media3: تمنع native surface من إخفاء لوحة الأدوات وتفصل خط العداد عن شريط الأدوات. */}
      {controlsVisible && !controlsLocked ? (
        <View style={styles.overlay} pointerEvents="box-none" onTouchStart={revealControls}>
          {(() => {
            const progressDockView = (
              <View style={[styles.progressDock, { borderColor: videoSettings.toolbarBorderColor }]}>
                <View style={styles.overlayBottom}>
                  <View style={[styles.progressHeader, { flexDirection: isLtrProgress ? "row" : "row-reverse" }]}>
                    <View style={styles.progressTimeBadge}>
                      <MaterialIcons name="play-arrow" size={13} color={colors.cyan} />
                      <Text style={styles.progressTimeCurrent}>{formatDuration(effectivePlaybackTime)}</Text>
                    </View>
                    <View style={styles.fineStepGroup}>
                      <Pressable onPress={() => safeSeekBy(-1)} style={styles.fineStepChip} hitSlop={6} accessibilityLabel="ترجيع ثانية واحدة">
                        <Text style={styles.fineStepText}>-1ث</Text>
                      </Pressable>
                      <Text style={styles.progressTitle}>شريط التشغيل</Text>
                      <Pressable onPress={() => safeSeekBy(1)} style={styles.fineStepChip} hitSlop={6} accessibilityLabel="تقديم ثانية واحدة">
                        <Text style={styles.fineStepText}>+1ث</Text>
                      </Pressable>
                    </View>
                    <Pressable onPress={() => setShowRemainingTime((v) => !v)} hitSlop={6} style={styles.progressTimeBadge} accessibilityLabel="تبديل الوقت الكلي والمتبقي">
                      <Text style={styles.progressTimeTotal}>
                        {showRemainingTime
                          ? `-${formatDuration(Math.max(0, (playbackDuration || currentItem.duration) - effectivePlaybackTime))}`
                          : formatDuration(playbackDuration || currentItem.duration)}
                      </Text>
                      <MaterialIcons name="schedule" size={13} color={showRemainingTime ? colors.cyan : colors.muted} />
                    </Pressable>
                  </View>
                  <View
                    ref={progressTouchRef}
                    {...progressResponder.panHandlers}
                    onLayout={(event) => {
                      const nextWidth = event.nativeEvent.layout.width;
                      if (nextWidth > 0) progressTrackWidth.current = nextWidth;
                    }}
                    hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                    style={styles.progressTouchArea}
                    accessibilityLabel={`موضع التشغيل ${formatDuration(effectivePlaybackTime)} من ${formatDuration(playbackDuration || currentItem.duration)}`}
                  >
                    <View
                      style={[
                        styles.progressTrack,
                        progressStyle,
                        isScrubbing && styles.progressTrackActive,
                      ]}
                      pointerEvents="none"
                    >
                      {videoSettings.progressStyle === "dashed" ? (
                        <View style={styles.progressDashedTrack}>
                          {Array.from({ length: 24 }).map((_, index) => (
                            <View key={index} style={styles.progressDashSegment} />
                          ))}
                        </View>
                      ) : (
                        <View style={styles.progressTrackBase} />
                      )}
                      {repeatStart !== null && repeatEnd !== null && (playbackDuration || currentItem.duration) > 0 ? (() => {
                        const totalDur = playbackDuration || currentItem.duration;
                        const aPct = Math.max(0, Math.min(100, (repeatStart / totalDur) * 100));
                        const bPct = Math.max(aPct, Math.min(100, (repeatEnd / totalDur) * 100));
                        const rangeW = Math.max(1, bPct - aPct);
                        return (
                          <View
                            style={[
                              styles.abLoopRange,
                              isLtrProgress ? { left: `${aPct}%`, width: `${rangeW}%` } : { right: `${aPct}%`, width: `${rangeW}%` },
                            ]}
                          />
                        );
                      })() : null}
                      {memoryCapsules.map((capsule) => {
                        const totalDur = playbackDuration || currentItem.duration;
                        if (totalDur <= 0) return null;
                        const pinPct = Math.max(0, Math.min(100, (capsule.position / totalDur) * 100));
                        return (
                          <View
                            key={capsule.id}
                            style={[
                              styles.timelineCapsulePin,
                              isLtrProgress ? { left: `${pinPct}%`, marginLeft: -3 } : { right: `${pinPct}%`, marginRight: -3 },
                            ]}
                          />
                        );
                      })}
                      <View
                        style={[
                          styles.progressFill,
                          progressDirectionStyle,
                          videoSettings.progressStyle === "glow" && styles.progressFillGlow,
                          { width: `${progress}%` },
                        ]}
                      />
                      <View
                        style={[
                          styles.progressThumb,
                          progressThumbStyle,
                          progressThumbPositionStyle,
                          isScrubbing && styles.progressThumbActive,
                        ]}
                      />
                    </View>
                  </View>
                  <View style={[styles.progressWrap, { flexDirection: isLtrProgress ? "row" : "row-reverse" }]}>
                    <Text style={styles.time}>{formatDuration(effectivePlaybackTime)}</Text>
                    <Text style={styles.time}>{formatDuration(playbackDuration || currentItem.duration)}</Text>
                  </View>
                  {memoryCapsules.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.memoryCapsulesRow} accessibilityLabel="كبسولات الذاكرة">
                      <Pressable onPress={addMemoryCapsule} style={styles.memoryCapsuleAdd} accessibilityLabel="حفظ كبسولة ذاكرة">
                        <MaterialIcons name="add-circle-outline" size={18} color={colors.cyan} />
                        <Text style={styles.memoryCapsuleAddText}>حفظ اللحظة</Text>
                      </Pressable>
                      {memoryCapsules.map((capsule) => (
                        <Pressable key={capsule.id} onPress={() => seekToMemoryCapsule(capsule)} onLongPress={() => deleteMemoryCapsule(capsule.id)} style={styles.memoryCapsule} accessibilityLabel={`القفز إلى ${capsule.label}`}>
                          <MaterialIcons name="bookmark" size={15} color={colors.cyan} />
                          <Text style={styles.memoryCapsuleText}>{capsule.label}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : null}
                </View>
              </View>
            );

            const controlDockView = (
              <View style={[styles.controlDock, toolbarPositionStyle, { borderColor: videoSettings.toolbarBorderColor }]}>
                <ScrollView
                  horizontal
                  nestedScrollEnabled
                  directionalLockEnabled
                  scrollEventThrottle={16}
                  decelerationRate="fast"
                  style={styles.quickIconsScroll}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickIcons}
                >
                  <Pressable onPress={addMemoryCapsule} style={[styles.quickIcon, { display: showTool("memory") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel="حفظ كبسولة ذاكرة">
                    <MaterialIcons name="bookmark-add" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={toggleFocusMode} style={[styles.quickIcon, { display: showTool("focus") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, focusMode && styles.quickIconActive]} accessibilityLabel={focusMode ? "إيقاف وضع التركيز السينمائي" : "تفعيل وضع التركيز السينمائي"}>
                    <MaterialIcons name="center-focus-strong" size={20} color={focusMode ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={exitVideo} style={[styles.quickIcon, { display: showTool("back") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel="العودة للفيديوهات">
                    <MaterialIcons name="arrow-forward" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={flipOrientationManually} onLongPress={toggleAutoRotateSensor} style={[styles.quickIcon, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: colors.cyan }]} accessibilityLabel="تدوير أفقي أو عمودي">
                    <MaterialIcons name={isLandscape ? "stay-current-portrait" : "stay-current-landscape"} size={20} color={colors.cyan} />
                  </Pressable>
                  <Pressable onPress={() => safeSeekBy(-videoSettings.seekInterval)} style={[styles.quickIcon, { display: showTool("rewind") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel={`ترجيع ${videoSettings.seekInterval} ثانية`}>
                    <MaterialIcons name={rewindIconName} size={20} color={colors.text} />
                    {videoSettings.seekInterval === 15 ? <Text style={styles.seekBadgeText}>15</Text> : null}
                  </Pressable>
                  <Pressable onPress={() => void previousVideo()} style={[styles.quickIcon, { display: showTool("previous") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel="الفيديو السابق">
                    <MaterialIcons name="skip-previous" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={() => void togglePlay()} style={[styles.quickIcon, { display: showTool("play") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel={isPlaying ? "إيقاف مؤقت" : "تشغيل"}>
                    <MaterialIcons name={isPlaying ? "pause" : "play-arrow"} size={22} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={() => void nextVideo()} style={[styles.quickIcon, { display: showTool("next") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel="الفيديو التالي">
                    <MaterialIcons name="skip-next" size={20} color={colors.text} />
                  </Pressable>
                  <Pressable onPress={() => safeSeekBy(videoSettings.seekInterval)} style={[styles.quickIcon, { display: showTool("forward") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel={`تقديم ${videoSettings.seekInterval} ثانية`}>
                    <MaterialIcons name={forwardIconName} size={20} color={colors.text} />
                    {videoSettings.seekInterval === 15 ? <Text style={styles.seekBadgeText}>15</Text> : null}
                  </Pressable>
                  <Pressable onPress={toggleBackgroundAudio} style={[styles.quickIcon, { display: showTool("background") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, backgroundPlaybackEnabled && styles.quickIconActive]} accessibilityLabel={backgroundPlaybackEnabled ? "تشغيل الفيديو كصوت بالخلفية: مفعل" : "تشغيل الفيديو بالخلفية: معطل"}>
                    <MaterialIcons name="headset" size={20} color={backgroundPlaybackEnabled ? colors.background : colors.text} />
                  </Pressable>
                  <View style={[styles.quickIcon, { display: showTool("cast") ? "flex" : "none", backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }]} accessibilityLabel="Chromecast">
                    <NetworkCastButton uri={currentItem.uri} title={currentItem.title} duration={currentItem.duration} />
                  </View>
                  {topActions.map((action) => (
                    <Pressable key={action.label} onPress={action.onPress} style={({ pressed }) => [styles.topAction, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, action.active && styles.topActionActive, pressed && styles.dimmed]}>
                      <MaterialIcons name={action.icon} size={17} color={action.active ? colors.background : colors.text} />
                      <Text style={[styles.topActionText, action.active && styles.topActionTextActive]}>{action.label}</Text>
                    </Pressable>
                  ))}
                  <Pressable
                    onPress={() => {
                      if (videoSettings.directAspectSwitchEnabled) {
                        cycleAspectDirectly();
                      } else {
                        setFitPanelOpen(true);
                      }
                    }}
                    onLongPress={() => setFitPanelOpen(true)}
                    style={[styles.quickIcon, { display: showTool("display") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, fitPanelOpen && styles.quickIconActive]}
                    accessibilityLabel="احتواء وتمدد ونسب العرض"
                  >
                    <MaterialIcons name="aspect-ratio" size={20} color={fitPanelOpen ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={toggleHdEnhance} style={[styles.quickIcon, { display: showTool("enhance") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, hdEnhanceActive && styles.quickIconActive]} accessibilityLabel="تحسين الدقة التلقائي HD+">
                    <MaterialIcons name="high-quality" size={20} color={hdEnhanceActive ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={() => setSpeedModalOpen(true)} onLongPress={cycleSpeed} style={[styles.quickIcon, { display: showTool("speed") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, speed !== 1 && styles.quickIconActive]} accessibilityLabel="سرعة التشغيل">
                    <Text style={[styles.quickSpeed, speed !== 1 && { color: colors.background }]}>{speed}×</Text>
                  </Pressable>
                  <Pressable onPress={flipOrientationManually} onLongPress={toggleAutoRotateSensor} style={[styles.quickIcon, { display: showTool("rotate") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, !autoRotateEnabled && styles.quickIconActive]} accessibilityLabel={isLandscape ? "تدوير للوضع العمودي (اضغط مطولاً للتلقائي)" : "تدوير للوضع الأفقي (اضغط مطولاً للتلقائي)"}>
                    <MaterialIcons name={autoRotateEnabled ? "screen-rotation" : isLandscape ? "stay-current-portrait" : "stay-current-landscape"} size={20} color={!autoRotateEnabled ? colors.background : colors.cyan} />
                  </Pressable>
                  <Pressable onPress={() => setControlsLocked((locked) => !locked)} style={[styles.quickIcon, { display: showTool("lock") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, controlsLocked && styles.quickIconActive]}>
                    <MaterialIcons name={controlsLocked ? "lock" : "lock-open"} size={20} color={controlsLocked ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={() => setNightMode((enabled) => !enabled)} style={[styles.quickIcon, { display: showTool("night") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, nightMode && styles.quickIconActive]} accessibilityLabel="الوضع الليلي">
                    <MaterialIcons name="dark-mode" size={20} color={nightMode ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={toggleMute} style={[styles.quickIcon, { display: showTool("mute") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, muted && styles.quickIconActive]}>
                    <MaterialIcons name={muted ? "volume-off" : "volume-up"} size={20} color={muted ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={cycleVolumeBoost} style={[styles.quickIcon, { display: showTool("boost") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, volume > 1.0 && styles.quickIconActiveBoost]} accessibilityLabel="تعزيز الصوت الخارق">
                    <MaterialIcons name="bolt" size={20} color={volume > 1.0 ? "#050905" : "#F59E0B"} />
                    {volume > 1.0 ? <Text style={styles.quickBoostBadge}>{Math.round(volume * 100)}%</Text> : null}
                  </Pressable>
                  <Pressable onPress={() => setMirrored((value) => !value)} style={[styles.quickIcon, { display: showTool("mirror") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, mirrored && styles.quickIconActive]}>
                    <MaterialIcons name="flip" size={20} color={mirrored ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={toggleRepeat} style={[styles.quickIcon, { display: showTool("repeat") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, repeatMode !== "off" && styles.quickIconActive]} accessibilityLabel={repeatMode === "off" ? "تكرار متوقف" : repeatMode === "one" ? "تكرار مقطع واحد" : "تكرار الكل"}>
                    <MaterialIcons name={repeatIcon} size={20} color={repeatMode !== "off" ? colors.background : colors.text} />
                  </Pressable>
                  <Pressable onPress={setAbPoint} style={[styles.quickIcon, { display: showTool("ab") ? "flex" : "none" }, { backgroundColor: videoSettings.toolbarButtonColor, borderColor: videoSettings.toolbarBorderColor }, repeatStart !== null && styles.quickIconActive]}>
                    <MaterialIcons name="loop" size={20} color={repeatStart !== null ? colors.background : colors.text} />
                  </Pressable>
                </ScrollView>
              </View>
            );

            const hasBottomStack = videoSettings.toolbarPosition === "bottom" || videoSettings.progressPosition === "bottom";
            const progressAtTop = videoSettings.progressPosition === "top";
            const toolbarAtTop = videoSettings.toolbarPosition === "top";
            return (
              <>
                {progressAtTop ? (
                  <View style={styles.progressTopDock} pointerEvents="box-none">
                    {progressDockView}
                  </View>
                ) : null}
                {toolbarAtTop || videoSettings.toolbarPosition === "left" || videoSettings.toolbarPosition === "right" ? (
                  <View style={toolbarAtTop && progressAtTop ? styles.toolbarTopBelowProgress : undefined} pointerEvents="box-none">
                    {controlDockView}
                  </View>
                ) : null}
                <View
                  style={[
                    styles.centerOverlayStack,
                    toolbarAtTop && progressAtTop ? { top: 196 } : toolbarAtTop ? { top: 130 } : progressAtTop ? { top: 136 } : null,
                    hasBottomStack && { bottom: portraitBottomInset + (memoryCapsules.length > 0 ? 152 : 116) },
                  ]}
                  pointerEvents="box-none"
                >
                  <View style={styles.centerTransport} pointerEvents="box-none">
                    <Pressable onPress={exitVideo} style={styles.centerBack} accessibilityLabel="العودة إلى مجلدات الفيديو">
                      <MaterialIcons name="folder-open" size={22} color={colors.text} />
                    </Pressable>
                    <Pressable onPress={() => void previousVideo()} style={styles.centerControl} accessibilityLabel="الفيديو السابق">
                      <MaterialIcons name="skip-previous" size={28} color={colors.text} />
                    </Pressable>
                    <Pressable onPress={() => safeSeekBy(-videoSettings.seekInterval)} style={styles.centerSeekChip} accessibilityLabel={`رجوع ${videoSettings.seekInterval} ثانية`}>
                      <MaterialIcons name={rewindIconName} size={22} color={colors.text} />
                    </Pressable>
                    <Pressable onPress={() => void togglePlay()} style={[styles.centerControl, styles.centerPlay]} accessibilityLabel={isPlaying ? "إيقاف مؤقت" : "تشغيل"}>
                      {isBuffering ? (
                        <ActivityIndicator size="small" color={colors.background} />
                      ) : (
                        <MaterialIcons name={isPlaying ? "pause" : "play-arrow"} size={38} color={colors.background} />
                      )}
                    </Pressable>
                    <Pressable onPress={() => safeSeekBy(videoSettings.seekInterval)} style={styles.centerSeekChip} accessibilityLabel={`تقديم ${videoSettings.seekInterval} ثانية`}>
                      <MaterialIcons name={forwardIconName} size={22} color={colors.text} />
                    </Pressable>
                    <Pressable onPress={() => void nextVideo()} style={styles.centerControl} accessibilityLabel="الفيديو التالي">
                      <MaterialIcons name="skip-next" size={28} color={colors.text} />
                    </Pressable>
                  </View>
                  {videoSettings.toolbarPosition === "center" ? controlDockView : null}
                  {videoSettings.progressPosition === "center" ? progressDockView : null}
                </View>
                {hasBottomStack ? (
                  <View style={[styles.bottomOverlayStack, { bottom: portraitBottomInset + 8 }]} pointerEvents="box-none">
                    {videoSettings.toolbarPosition === "bottom" ? controlDockView : null}
                    {videoSettings.progressPosition === "bottom" ? progressDockView : null}
                  </View>
                ) : null}
              </>
            );
          })()}
        </View>
      ) : null}
      {!isLandscape && repeatEnd !== null ? <Pressable onPress={resetAb} style={styles.resetAb}><MaterialIcons name="restart-alt" size={19} color={colors.cyan} /><Text style={styles.resetAbText}>إلغاء تكرار A-B</Text></Pressable> : null}
    </View>
    <TranslationSheet visible={translationOpen} item={currentItem} selectedLanguage={targetLanguage} onSelectLanguage={setTargetLanguage} generating={translateMutation.isPending} onClose={() => setTranslationOpen(false)} onGenerate={() => void generateTranslation()} />
    <Modal transparent animationType="fade" visible={sleepModalOpen} onRequestClose={() => setSleepModalOpen(false)}>
      <Pressable onPress={() => setSleepModalOpen(false)} style={sheetStyles.backdrop}>
        <Pressable onPress={() => undefined} style={sheetStyles.sheet}>
          <View style={sheetStyles.sheetHead}>
            <MaterialIcons name="bedtime" size={24} color={colors.cyan} />
            <View style={sheetStyles.headCopy}>
              <Text style={sheetStyles.title}>مؤقت النوم لمشغل الفيديو</Text>
              <Text style={sheetStyles.subtitle}>
                {videoSleepMinutes ? `سيتوقف التشغيل تلقائياً خلال ${videoSleepMinutes} دقيقة` : sleepOnVideoEnd ? "سيتوقف التشغيل عند نهاية هذا الفيديو" : "اختر مدة الإيقاف التلقائي"}
              </Text>
            </View>
          </View>
          <View style={styles.sleepGrid}>
            {[10, 15, 30, 45, 60].map((mins) => (
              <Pressable
                key={mins}
                onPress={() => {
                  setSleepOnVideoEnd(false);
                  setVideoSleepMinutes(mins);
                  setSleepModalOpen(false);
                  setActionHudText(`مؤقت النوم: ${mins} دقيقة`);
                }}
                style={[styles.sleepOption, videoSleepMinutes === mins && styles.sleepOptionActive]}
              >
                <Text style={[styles.sleepOptionText, videoSleepMinutes === mins && styles.sleepOptionTextActive]}>{mins} دقيقة</Text>
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setVideoSleepMinutes(null);
                setSleepOnVideoEnd(true);
                setSleepModalOpen(false);
                setActionHudText("مؤقت النوم: عند نهاية المقطع");
              }}
              style={[styles.sleepOption, sleepOnVideoEnd && styles.sleepOptionActive]}
            >
              <Text style={[styles.sleepOptionText, sleepOnVideoEnd && styles.sleepOptionTextActive]}>نهاية المقطع</Text>
            </Pressable>
          </View>
          {(videoSleepMinutes !== null || sleepOnVideoEnd) ? (
            <Pressable
              onPress={() => {
                setVideoSleepMinutes(null);
                setSleepOnVideoEnd(false);
                setSleepModalOpen(false);
                setActionHudText("تم إلغاء مؤقت النوم");
              }}
              style={sheetStyles.generate}
            >
              <Text style={sheetStyles.generateText}>إلغاء المؤقت الحالي</Text>
            </Pressable>
          ) : null}
          <Pressable onPress={() => setSleepModalOpen(false)} style={sheetStyles.cancel}>
            <Text style={sheetStyles.cancelText}>إغلاق</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal transparent animationType="fade" visible={speedModalOpen} onRequestClose={() => setSpeedModalOpen(false)}>
      <Pressable onPress={() => setSpeedModalOpen(false)} style={sheetStyles.backdrop}>
        <Pressable onPress={() => undefined} style={sheetStyles.sheet}>
          <View style={sheetStyles.sheetHead}>
            <MaterialIcons name="speed" size={24} color={colors.cyan} />
            <View style={sheetStyles.headCopy}>
              <Text style={sheetStyles.title}>سرعة التشغيل ({speed}×)</Text>
              <Text style={sheetStyles.subtitle}>تحكم دقيق من 0.25× إلى 4.0× مع الحفاظ على نقاء الصوت</Text>
            </View>
          </View>
          <View style={styles.speedStepRow}>
            <Pressable onPress={() => applyVideoSpeed(speed - 0.05)} style={styles.speedStepBtn}>
              <Text style={styles.speedStepBtnText}>-0.05×</Text>
            </Pressable>
            <Pressable onPress={() => applyVideoSpeed(1)} style={styles.speedResetBtn}>
              <Text style={styles.speedResetText}>قياسي 1.0×</Text>
            </Pressable>
            <Pressable onPress={() => applyVideoSpeed(speed + 0.05)} style={styles.speedStepBtn}>
              <Text style={styles.speedStepBtnText}>+0.05×</Text>
            </Pressable>
          </View>
          <View style={styles.sleepGrid}>
            {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((rate) => (
              <Pressable
                key={rate}
                onPress={() => {
                  applyVideoSpeed(rate);
                  setSpeedModalOpen(false);
                }}
                style={[styles.sleepOption, speed === rate && styles.sleepOptionActive]}
              >
                <Text style={[styles.sleepOptionText, speed === rate && styles.sleepOptionTextActive]}>{rate}×</Text>
              </Pressable>
            ))}
          </View>
          <Pressable onPress={() => setSpeedModalOpen(false)} style={sheetStyles.cancel}>
            <Text style={sheetStyles.cancelText}>إغلاق</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>

    <Modal transparent animationType="fade" visible={infoModalOpen} onRequestClose={() => setInfoModalOpen(false)}>
      <Pressable onPress={() => setInfoModalOpen(false)} style={sheetStyles.backdrop}>
        <Pressable onPress={() => undefined} style={sheetStyles.sheet}>
          <View style={sheetStyles.sheetHead}>
            <MaterialIcons name="info-outline" size={24} color={colors.cyan} />
            <View style={sheetStyles.headCopy}>
              <Text style={sheetStyles.title}>معلومات الفيديو</Text>
              <Text numberOfLines={1} style={sheetStyles.subtitle}>{currentItem.title}</Text>
            </View>
          </View>
          <View style={styles.infoList}>
            <InfoRow label="المحرك" value="Media3 (ExoPlayer)" />
            <InfoRow label="الدقة" value={player.videoTrack?.size ? `${player.videoTrack.size.width} × ${player.videoTrack.size.height}` : (player.availableVideoTracks[0]?.size ? `${player.availableVideoTracks[0].size.width} × ${player.availableVideoTracks[0].size.height}` : "تلقائي")} />
            <InfoRow label="معدل البت" value={player.videoTrack?.bitrate ? `${Math.round(player.videoTrack.bitrate / 1000)} kbps` : "غير محدد"} />
            <InfoRow label="المدة" value={formatDuration(playbackDuration || currentItem.duration)} />
            <InfoRow label="مسارات الصوت" value={`${audioTracks.length || 1} مسار`} />
            <InfoRow label="المصدر" value={currentItem.uri.startsWith("http") || currentItem.uri.startsWith("rtsp") ? "بث شبكي (Network Stream)" : currentItem.album} />
          </View>
          <Pressable onPress={() => setInfoModalOpen(false)} style={sheetStyles.cancel}>
            <Text style={sheetStyles.cancelText}>إغلاق</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  </ScreenContainer>;
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text numberOfLines={1} style={styles.infoValue}>{value}</Text>
      <Text style={styles.infoLabel}>{label}</Text>
    </View>
  );
}

function TranslationSheet({ visible, item, selectedLanguage, onSelectLanguage, generating, onClose, onGenerate }: { visible: boolean; item: MediaItem; selectedLanguage: TranslationLanguage; onSelectLanguage: (language: TranslationLanguage) => void; generating: boolean; onClose: () => void; onGenerate: () => void }) {
  return <Modal transparent animationType="fade" visible={visible} onRequestClose={onClose}><Pressable onPress={onClose} style={sheetStyles.backdrop}><Pressable onPress={() => undefined} style={sheetStyles.sheet}><View style={sheetStyles.sheetHead}><MaterialIcons name="translate" size={24} color={colors.cyan} /><View style={sheetStyles.headCopy}><Text style={sheetStyles.title}>ترجمة ذكية للفيديو</Text><Text numberOfLines={1} style={sheetStyles.subtitle}>{item.title}</Text></View></View><View style={sheetStyles.privacy}><MaterialIcons name="privacy-tip" size={20} color={colors.cyan} /><Text style={sheetStyles.privacyText}>عند التأكيد، سترفع نسخة الفيديو المحدد إلى خدمة الذكاء الاصطناعي المدمجة لتفريغ الكلام وترجمته. تُحفظ الترجمة الناتجة على جهازك.</Text></View><Text style={sheetStyles.languageLabel}>لغة الترجمة</Text><View style={sheetStyles.languages}>{translationLanguages.map((language) => <Pressable key={language} onPress={() => onSelectLanguage(language)} style={[sheetStyles.language, selectedLanguage === language && sheetStyles.languageActive]}><Text style={[sheetStyles.languageText, selectedLanguage === language && sheetStyles.languageTextActive]}>{language}</Text></Pressable>)}</View><Text style={sheetStyles.limit}>يدعم الإصدار الحالي الفيديوهات القصيرة المتاحة محلياً حتى 6MB.</Text><Pressable disabled={generating} onPress={onGenerate} style={[sheetStyles.generate, generating && styles.dimmed]}>{generating ? <ActivityIndicator color={colors.background} /> : <><MaterialIcons name="auto-awesome" size={20} color={colors.background} /><Text style={sheetStyles.generateText}>أوافق وأنشئ الترجمة</Text></>}</Pressable><Pressable disabled={generating} onPress={onClose} style={sheetStyles.cancel}><Text style={sheetStyles.cancelText}>إلغاء</Text></Pressable></Pressable></Pressable></Modal>;
}

const styles = StyleSheet.create({
  quickIconActiveBoost: { backgroundColor: "#F59E0B", borderColor: "#FBBF24" },
  quickBoostBadge: { position: "absolute", top: -7, right: -6, backgroundColor: "#D97706", borderRadius: 8, paddingHorizontal: 4, paddingVertical: 1, color: "#FFFFFF", fontSize: 9, fontWeight: "900" },
  volumeMeterBoost: { borderColor: "rgba(245,158,11,0.5)", backgroundColor: "rgba(30,20,5,0.85)" },
  gestureFillBoost: { backgroundColor: "#F59E0B" },
  gestureReadoutBoost: { backgroundColor: "rgba(30,20,5,0.9)", borderColor: "#F59E0B", borderWidth: 1 },
  gestureReadoutTextBoost: { color: "#FBBF24", fontWeight: "900" },

  scrubbingTooltip: { position: "absolute", top: -36, transform: [{ translateX: "-50%" }], backgroundColor: "rgba(15, 23, 42, 0.9)", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.2)", zIndex: 30 },
  scrubbingTooltipText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  root: { flex: 1 },
  landscapeRoot: { backgroundColor: "#02060B" },
  header: { height: 58, paddingHorizontal: 16, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  headerIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  headerTitle: { flex: 1, color: colors.text, fontSize: 13, fontWeight: "800", textAlign: "center", marginHorizontal: 8 },
  mediaSurface: { flex: 1, width: "100%", backgroundColor: "#02060B", overflow: "visible", alignItems: "center", justifyContent: "center" },
  landscapeSurface: { flex: 1 },
  cinematicSurface: { aspectRatio: 2.25, marginVertical: 14 },
  videoContainer: { position: "absolute" },
  gestureSurface: { ...StyleSheet.absoluteFillObject, zIndex: 1, elevation: 1 },
  videoTitleBar: { position: "absolute", top: 16, left: 106, right: 126, zIndex: 6, elevation: 6, minHeight: 46, paddingHorizontal: 12, borderRadius: 16, flexDirection: "row-reverse", alignItems: "center", gap: 8, backgroundColor: "rgba(6, 14, 26, 0.88)", borderWidth: 1, borderColor: "rgba(72, 207, 255, 0.38)", shadowColor: "#000", shadowOpacity: 0.42, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  videoTitleTextViewport: { flex: 1, overflow: "hidden" },
  videoTitleText: { color: colors.text, fontSize: 13, fontWeight: "900", textAlign: "right" },
  videoTitleReveal: { position: "absolute", top: 0, left: 0, right: 0, height: 72, zIndex: 4 },
  persistentBack: { position: "absolute", top: 18, right: 16, zIndex: 5, elevation: 5, width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(1, 8, 16, 0.78)", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
  captionButton: { position: "absolute", top: 18, right: 68, zIndex: 5, elevation: 5, minWidth: 52, height: 44, paddingHorizontal: 9, borderRadius: 14, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 3, backgroundColor: "rgba(1, 8, 16, 0.78)", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
  captionButtonActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  captionButtonText: { color: colors.text, fontSize: 12, fontWeight: "900" },
  captionButtonTextActive: { color: colors.background },
  mirrored: { transform: [{ scaleX: -1 }] },
  video: { width: "100%", height: "100%" },
  nightOverlay: { position: "absolute", inset: 0, backgroundColor: "rgba(0,0,0,0.44)" },
  hdrHighlightOverlay: { position: "absolute", inset: 0, backgroundColor: "rgba(255, 245, 224, 0.08)", borderWidth: 0 },
  cinematicGradeOverlay: { position: "absolute", inset: 0, backgroundColor: "rgba(255, 166, 77, 0.07)" },
  cinemaLetterboxBar: { position: "absolute", left: 0, right: 0, backgroundColor: "rgba(0,0,0,0.92)", zIndex: 2 },
  qualityClarityOverlay: { position: "absolute", inset: 0, backgroundColor: "rgba(46, 197, 255, 0.035)" },
  modeBadge: { position: "absolute", top: 72, right: 16, zIndex: 5, elevation: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: "rgba(245, 158, 11, 0.94)", flexDirection: "row", alignItems: "center", gap: 3 },
  modeBadgeText: { color: "#06101A", fontSize: 10, fontWeight: "900", letterSpacing: 0.4 },
  localBrightnessOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: "#000000" },
  subtitleOverlay: { position: "absolute", left: 22, right: 22, bottom: 20, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.78)", alignItems: "center" },
  subtitleText: { color: "#FFFFFF", fontSize: 15, lineHeight: 22, fontWeight: "800", textAlign: "center" },
  gestureMeter: { position: "absolute", top: "30%", zIndex: 3, elevation: 3, width: 78, paddingVertical: 14, borderRadius: 16, backgroundColor: "rgba(0,0,0,0.62)", alignItems: "center", gap: 12 },
  volumeMeter: { left: 22 },
  brightnessMeter: { right: 22 },
  gestureTrack: { width: 8, height: 166, borderRadius: 4, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.28)", justifyContent: "flex-end" },
  gestureFill: { width: "100%", borderRadius: 4, backgroundColor: "#39D353" },
  gestureReadout: { position: "absolute", top: 20, alignSelf: "center", zIndex: 3, elevation: 3, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.70)" },
  brightnessLinkChip: { marginTop: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: "rgba(72,207,255,0.22)", borderWidth: 1, borderColor: "rgba(72,207,255,0.55)" },
  brightnessLinkChipText: { color: colors.cyan, fontSize: 11, fontWeight: "900" },
  abLoopRange: { position: "absolute", top: -1, bottom: -1, backgroundColor: "rgba(250, 204, 21, 0.55)", borderRadius: 4, zIndex: 1 },
  timelineCapsulePin: { position: "absolute", top: -3, width: 6, height: 10, borderRadius: 3, backgroundColor: "#FACC15", borderWidth: 1, borderColor: "#08111F", zIndex: 3 },
  fineStepGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
  fineStepChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: "rgba(255,255,255,0.1)", borderWidth: 1, borderColor: "rgba(255,255,255,0.15)" },
  fineStepText: { color: colors.cyan, fontSize: 9, fontWeight: "900" },
  subtitlePresetGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 6, marginTop: 6 },
  subtitlePresetChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, backgroundColor: "rgba(255,255,255,0.08)" },
  subtitlePresetText: { color: colors.text, fontSize: 11, fontWeight: "800" },
  sleepGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 14 },
  sleepOption: { minWidth: "30%", flexGrow: 1, minHeight: 40, borderRadius: 12, paddingHorizontal: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  sleepOptionActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  sleepOptionText: { color: colors.text, fontSize: 12, fontWeight: "800" },
  sleepOptionTextActive: { color: colors.background },
  gestureReadoutText: { color: colors.text, fontSize: 16, fontWeight: "900" },
  temporarySpeedHud: { position: "absolute", alignSelf: "center", zIndex: 3, elevation: 3, borderRadius: 18, backgroundColor: "rgba(0,0,0,0.68)", alignItems: "center", justifyContent: "center" },
  seekHud: { position: "absolute", top: "42%", alignSelf: "center", zIndex: 4, elevation: 4, minWidth: 128, minHeight: 54, paddingHorizontal: 16, borderRadius: 18, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: "rgba(1,8,16,0.82)", borderWidth: 1, borderColor: "rgba(72,207,255,0.52)" },
  seekHudText: { color: colors.text, fontSize: 15, fontWeight: "900" },
  extractionOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 7,
    elevation: 7,
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  extractionCard: {
    width: "100%",
    maxWidth: 420,
    padding: 20,
    borderRadius: 18,
    backgroundColor: "rgba(15, 23, 42, 0.96)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    gap: 10,
  },
  extractionHeaderRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 8,
  },
  extractionTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "900",
    textAlign: "center",
  },
  extractionStage: {
    color: "#94A3B8",
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
    lineHeight: 18,
  },
  extractionBarTrack: {
    width: "100%",
    height: 6,
    borderRadius: 3,
    backgroundColor: "rgba(255, 255, 255, 0.15)",
    overflow: "hidden",
    marginTop: 6,
  },
  extractionBarFill: {
    height: "100%",
    backgroundColor: colors.cyan,
    borderRadius: 3,
  },
  extractionPercent: {
    color: colors.cyan,
    fontSize: 13,
    fontWeight: "900",
  },
  playbackError: { position: "absolute", zIndex: 6, elevation: 6, left: 20, right: 20, alignSelf: "center", top: "36%", padding: 17, borderRadius: 18, backgroundColor: "rgba(69, 10, 10, 0.96)", borderWidth: 1, borderColor: "#F87171", alignItems: "center", gap: 10 },
  playbackErrorText: { color: "#FEF2F2", fontSize: 13, lineHeight: 20, fontWeight: "800", textAlign: "center" },
  retryButton: { minHeight: 38, paddingHorizontal: 16, borderRadius: 12, backgroundColor: "#FECACA", alignItems: "center", justifyContent: "center" },
  retryText: { color: "#7F1D1D", fontSize: 12, fontWeight: "900" },
  volumeText: { color: colors.text, fontSize: 14, fontWeight: "900" },
  centerOverlayStack: { position: "absolute", left: "2%", right: "2%", top: 68, bottom: 14, justifyContent: "center", alignItems: "center", gap: 10, zIndex: 101, elevation: 101 },
  bottomOverlayStack: { position: "absolute", left: "2%", right: "2%", bottom: 8, gap: 10, zIndex: 102, elevation: 102 },
  centerTransport: { alignSelf: "center", zIndex: 20, elevation: 20, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12 },
  centerControl: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(1, 8, 16, 0.78)", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
  centerPlay: { width: 68, height: 68, borderRadius: 34, backgroundColor: colors.cyan, borderColor: "#FFFFFF", borderWidth: 1.5, shadowColor: colors.cyan, shadowOpacity: 0.55, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 24 },
  centerSeekChip: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(6, 14, 26, 0.8)", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)" },
  centerBack: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(1, 8, 16, 0.78)", borderWidth: 1, borderColor: "rgba(255,255,255,0.28)" },
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 100, elevation: 100, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0, 8, 15, 0.18)", paddingVertical: 10 },
  toolbarCenter: { width: "100%", alignSelf: "center" },
  toolbarTop: { position: "absolute", top: 68, left: "2%", right: "2%", width: "96%", alignSelf: "center" },
  toolbarBottom: { width: "100%", alignSelf: "center" },
  toolbarLeft: { position: "absolute", left: 12, top: 72, width: "44%", alignSelf: "flex-start" },
  toolbarRight: { position: "absolute", right: 12, top: 72, width: "44%", alignSelf: "flex-end" },
  progressTopDock: { position: "absolute", top: 64, left: "2%", right: "2%", zIndex: 102, elevation: 102 },
  toolbarTopBelowProgress: { position: "absolute", top: 66, left: 0, right: 0, zIndex: 101, elevation: 101 },
  progressDock: { width: "100%", direction: "ltr", paddingVertical: 4, paddingHorizontal: 10, borderRadius: 0, backgroundColor: "transparent", borderWidth: 0, borderColor: "transparent", zIndex: 102, elevation: 102 },
  controlDock: { width: "100%", alignSelf: "center", marginHorizontal: 0, paddingVertical: 6, paddingHorizontal: 8, borderRadius: 16, backgroundColor: "rgba(5, 13, 24, 0.94)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", zIndex: 101, elevation: 101 },
  fitPanel: { position: "absolute", zIndex: 4, elevation: 4, left: 12, right: 12, top: 44, padding: 14, borderRadius: 18, backgroundColor: "rgba(7,15,27,0.96)", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)" },
  subtitleMenuOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 8, elevation: 8, justifyContent: "center" },
  subtitleMenuBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.55)" },
  subtitleMenuSheet: { marginHorizontal: 28, maxHeight: "88%", paddingHorizontal: 18, paddingTop: 14, paddingBottom: 18, borderRadius: 18, backgroundColor: "rgba(8, 14, 22, 0.96)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)", gap: 4 },
  subtitleMenuHeader: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  subtitleMenuTitleRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  subtitleMenuTitle: { color: colors.text, fontSize: 18, fontWeight: "900" },
  subtitleToggleRow: { padding: 4 },
  subtitleToggleTrack: { width: 46, height: 26, borderRadius: 13, backgroundColor: "rgba(255,255,255,0.22)", justifyContent: "center", paddingHorizontal: 3 },
  subtitleToggleTrackOn: { backgroundColor: "#34C759" },
  subtitleToggleThumb: { width: 20, height: 20, borderRadius: 10, backgroundColor: "#FFFFFF", alignSelf: "flex-start" },
  subtitleToggleThumbOn: { alignSelf: "flex-end" },
  subtitleMenuSection: { color: "rgba(255,255,255,0.55)", fontSize: 13, fontWeight: "700", textAlign: "right", marginTop: 10, marginBottom: 2 },
  subtitleCurrentRow: { minHeight: 44, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", gap: 10, paddingVertical: 6 },
  subtitleCurrentName: { flex: 1, color: "rgba(255,255,255,0.72)", fontSize: 13, lineHeight: 18, textAlign: "right" },
  subtitleCurrentEmpty: { color: "rgba(255,255,255,0.45)", fontSize: 12, textAlign: "right", paddingVertical: 8 },
  subtitleMenuItem: { minHeight: 48, justifyContent: "center", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: "rgba(255,255,255,0.12)" },
  subtitleMenuItemText: { color: colors.text, fontSize: 16, fontWeight: "600", textAlign: "right" },
  subtitleOption: { minHeight: 42, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.08)", paddingHorizontal: 12, alignItems: "flex-end", justifyContent: "center", marginTop: 4 },
  subtitleOptionActive: { backgroundColor: colors.cyan },
  subtitleOptionText: { color: colors.text, fontSize: 13, fontWeight: "800", textAlign: "right" },
  subtitleOptionTextActive: { color: colors.background },
  subtitleSetting: { paddingVertical: 3, gap: 6 },
  subtitleSettingLabel: { color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "right" },
  subtitleChoiceRow: { flexDirection: "row-reverse", gap: 8 },
  subtitleSizeChoice: { minWidth: 42, height: 34, paddingHorizontal: 9, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  subtitleSizeText: { color: colors.text, fontSize: 12, fontWeight: "900" },
  subtitleColorChoice: { width: 36, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  subtitleColorDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.55)" },
  subtitleChoiceActive: { borderColor: colors.cyan, backgroundColor: "rgba(72,207,255,0.24)" },
  subtitleChoiceTextActive: { color: colors.cyan },
  noSubtitleText: { color: colors.muted, fontSize: 12, lineHeight: 19, textAlign: "right", paddingVertical: 7 },
  fitPanelHeader: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  fitPanelClose: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  fitPanelTitle: { color: colors.text, fontSize: 17, fontWeight: "900", textAlign: "right" },
  fitPanelLabel: { color: colors.text, fontSize: 13, fontWeight: "800", textAlign: "right", marginTop: 12, marginBottom: 7 },
  fitModeRow: { flexDirection: "row-reverse", justifyContent: "space-between", gap: 7 },
  fitModeButton: { flex: 1, minHeight: 64, borderRadius: 13, alignItems: "center", justifyContent: "center", gap: 5, backgroundColor: "rgba(255,255,255,0.08)" },
  fitModeButtonActive: { backgroundColor: colors.cyan },
  fitModeText: { color: colors.text, fontSize: 10, fontWeight: "800" },
  fitModeTextActive: { color: colors.background },
  frameAspectRow: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8 },
  frameAspectButton: { minWidth: 55, minHeight: 36, paddingHorizontal: 9, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  frameAspectButtonActive: { backgroundColor: colors.cyan },
  frameAspectText: { color: colors.text, fontSize: 11, fontWeight: "900" },
  frameAspectTextActive: { color: colors.background },
  lockOverlay: { ...StyleSheet.absoluteFillObject, zIndex: 3, elevation: 3, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.22)" },
  unlockButton: { minHeight: 58, minWidth: 132, paddingHorizontal: 16, borderRadius: 18, backgroundColor: "rgba(0,0,0,0.76)", alignItems: "center", justifyContent: "center", gap: 4 },
  unlockText: { color: colors.text, fontSize: 11, fontWeight: "800" },
  overlayTop: { paddingHorizontal: 14, flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  overlayTitle: { flex: 1, color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "center" },
  overlayCircle: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.36)" },
  topActions: { paddingHorizontal: 14, gap: 7, alignItems: "center" },
  topAction: { minHeight: 31, paddingHorizontal: 9, borderRadius: 10, flexDirection: "row-reverse", alignItems: "center", gap: 4, backgroundColor: "rgba(8,17,31,0.78)", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)" },
  topActionActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  topActionText: { color: colors.text, fontSize: 10, fontWeight: "800" },
  topActionTextActive: { color: colors.background },
  overlayBottom: { paddingHorizontal: 8, direction: "ltr" },
  progressHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 2, direction: "ltr" },
  progressTitle: { color: "rgba(255,255,255,0.86)", fontSize: 10, fontWeight: "800", letterSpacing: 0.2, textShadowColor: "rgba(0,0,0,0.92)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  progressTimeBadge: { minWidth: 52, height: 22, paddingHorizontal: 4, borderRadius: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, backgroundColor: "transparent", borderWidth: 0 },
  progressTimeCurrent: { color: colors.cyan, fontSize: 11, fontWeight: "900", fontVariant: ["tabular-nums"], textShadowColor: "rgba(0,0,0,0.95)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
  progressTimeTotal: { color: colors.text, fontSize: 11, fontWeight: "800", fontVariant: ["tabular-nums"], textShadowColor: "rgba(0,0,0,0.95)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 5 },
  progressWrap: { flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 2, direction: "ltr" },
  memoryCapsulesRow: { minHeight: 32, alignItems: "center", gap: 6, paddingHorizontal: 1, marginTop: 4 },
  memoryCapsuleAdd: { minHeight: 26, paddingHorizontal: 9, borderRadius: 13, flexDirection: "row-reverse", alignItems: "center", gap: 4, backgroundColor: "rgba(72,207,255,0.12)", borderWidth: 1, borderColor: "rgba(72,207,255,0.38)" },
  memoryCapsuleAddText: { color: colors.cyan, fontSize: 10, fontWeight: "900" },
  memoryCapsule: { minHeight: 26, maxWidth: 150, paddingHorizontal: 9, borderRadius: 13, flexDirection: "row-reverse", alignItems: "center", gap: 4, backgroundColor: "rgba(8,17,31,0.86)", borderWidth: 1, borderColor: "rgba(255,255,255,0.16)" },
  memoryCapsuleText: { color: colors.text, fontSize: 10, fontWeight: "800" },
  progressTouchArea: { width: "100%", height: 34, justifyContent: "center", paddingHorizontal: 0, direction: "ltr" },
  time: { color: "rgba(255,255,255,0.82)", fontSize: 9, fontWeight: "700", fontVariant: ["tabular-nums"], textShadowColor: "rgba(0,0,0,0.92)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 },
  progressTrack: { height: 4, borderRadius: 2, position: "relative", justifyContent: "center", direction: "ltr" },
  progressThick: { height: 8, borderRadius: 4 },
  progressGlow: { height: 6, borderRadius: 3, shadowColor: colors.cyan, shadowOpacity: 1, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 8 },
  progressDashed: { height: 5, backgroundColor: "transparent" },
  progressDashedTrack: { ...StyleSheet.absoluteFillObject, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 3 },
  progressDashSegment: { flex: 1, height: "100%", borderRadius: 2, backgroundColor: "rgba(255,255,255,0.34)" },
  progressTrackBase: { ...StyleSheet.absoluteFillObject, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.28)" },
  progressTrackActive: { height: 7, borderRadius: 4 },
  progressFill: { position: "absolute", height: "100%", borderRadius: 5, backgroundColor: colors.cyan },
  progressFillGlow: { backgroundColor: "#7AE4FF", borderWidth: 1, borderColor: "#FFFFFF", shadowColor: colors.cyan, shadowOpacity: 1, shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 9 },
  progressRtl: { right: 0, left: "auto" },
  progressLtr: { left: 0, right: "auto" },
  progressThumb: { position: "absolute", top: -7, width: 18, height: 18, backgroundColor: colors.cyan, borderWidth: 2, borderColor: "#FFFFFF", shadowColor: colors.cyan, shadowOpacity: 0.9, shadowRadius: 6, shadowOffset: { width: 0, height: 0 }, elevation: 7 },
  progressCircle: { borderRadius: 9 },
  progressSquare: { borderRadius: 3 },
  progressDiamond: { borderRadius: 2, transform: [{ rotate: "45deg" }] },
  progressThumbActive: { width: 22, height: 22, top: -9, borderWidth: 3 },
  seekBadgeText: { position: "absolute", bottom: 1, right: 2, fontSize: 8, fontWeight: "900", color: colors.cyan },
  quickIconsScroll: { height: 46, marginTop: 0, flexGrow: 0, flexShrink: 0 },
  quickIcons: { minHeight: 42, height: 42, flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: 6, paddingHorizontal: 1 },
  quickIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: "rgba(8,17,31,0.79)", borderWidth: 1, borderColor: "rgba(255,255,255,0.11)", alignItems: "center", justifyContent: "center" },
  castButton: { width: 23, height: 23, tintColor: colors.text },
  quickIconActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  quickSpeed: { color: colors.text, fontSize: 10, fontWeight: "900" },
  resetAb: { alignSelf: "center", marginTop: 14, paddingHorizontal: 13, minHeight: 38, borderRadius: 13, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row-reverse", alignItems: "center", gap: 5 },
  resetAbText: { color: colors.cyan, fontSize: 12, fontWeight: "800" },
  dimmed: { opacity: 0.6 },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14 },
  emptyText: { color: colors.muted, fontSize: 15 },
  backButton: { height: 42, paddingHorizontal: 16, borderRadius: 13, backgroundColor: colors.cyan, justifyContent: "center" },
  backText: { color: colors.background, fontWeight: "800" },
  resumePromptFloatingCard: {
    position: "absolute",
    bottom: 110,
    alignSelf: "center",
    width: "92%",
    maxWidth: 420,
    backgroundColor: "rgba(11, 22, 38, 0.95)",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1.5,
    borderColor: "rgba(46, 197, 255, 0.45)",
    zIndex: 99,
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
  },
  resumePromptHeader: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
    marginBottom: 10,
  },
  resumePromptIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(46, 197, 255, 0.15)",
    alignItems: "center",
    justifyContent: "center",
  },
  resumePromptTextWrap: {
    flex: 1,
    alignItems: "flex-end",
  },
  resumePromptTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "900",
    textAlign: "right",
  },
  resumePromptSubtitle: {
    color: colors.muted,
    fontSize: 12,
    marginTop: 2,
    textAlign: "right",
  },
  resumePromptHighlight: {
    color: colors.cyan,
    fontWeight: "800",
  },
  resumePromptClose: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.08)",
  },
  resumePromptActions: {
    flexDirection: "row-reverse",
    gap: 8,
  },
  resumeButtonPrimary: {
    flex: 1.3,
    minHeight: 38,
    borderRadius: 12,
    backgroundColor: colors.cyan,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 10,
  },
  resumeButtonPrimaryText: {
    color: "#08111F",
    fontSize: 12,
    fontWeight: "900",
  },
  resumeButtonSecondary: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingHorizontal: 8,
  },
  resumeButtonSecondaryText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: "800",
  },
  speedStepRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 14,
  },
  speedStepBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 12,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  speedStepBtnText: { color: colors.text, fontSize: 13, fontWeight: "800" },
  speedResetBtn: {
    flex: 1.2,
    minHeight: 40,
    borderRadius: 12,
    backgroundColor: "rgba(46, 197, 255, 0.16)",
    borderWidth: 1,
    borderColor: colors.cyan,
    alignItems: "center",
    justifyContent: "center",
  },
  speedResetText: { color: colors.cyan, fontSize: 13, fontWeight: "900" },
  infoList: {
    marginTop: 14,
    borderRadius: 14,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  infoRow: {
    minHeight: 42,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoLabel: { color: colors.muted, fontSize: 12, fontWeight: "700" },
  infoValue: { flex: 1, color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "left" },
  hdEnhanceBadge: {
    position: "absolute",
    top: 72,
    left: 16,
    zIndex: 5,
    elevation: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: "rgba(46, 197, 255, 0.92)",
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
  },
  hdEnhanceBadgeText: { color: "#06101A", fontSize: 10, fontWeight: "900" },
  uhdQualityBadge: { backgroundColor: "rgba(5, 13, 25, 0.86)", borderWidth: 1, borderColor: "rgba(125, 249, 255, 0.55)" },
  uhdQualityBadgeText: { color: "#7DF9FF" },
  persistentRotate: {
    position: "absolute",
    top: 18,
    left: 16,
    zIndex: 7,
    elevation: 7,
    height: 44,
    paddingHorizontal: 11,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    backgroundColor: "rgba(6, 14, 26, 0.88)",
    borderWidth: 1.2,
    borderColor: "rgba(46, 197, 255, 0.55)",
  },
  persistentRotateAuto: {
    backgroundColor: colors.cyan,
    borderColor: colors.cyan,
  },
  persistentRotateText: {
    color: colors.cyan,
    fontSize: 11,
    fontWeight: "900",
  },
  persistentRotateTextAuto: {
    color: "#06101A",
  },
});


const sheetStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" },
  sheet: { padding: 20, paddingBottom: 30, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border },
  sheetHead: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  headCopy: { flex: 1, alignItems: "flex-end" },
  title: { color: colors.text, fontSize: 18, lineHeight: 25, fontWeight: "900", textAlign: "right" },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18, textAlign: "right" },
  privacy: { flexDirection: "row-reverse", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 14, backgroundColor: "#102C3C", marginTop: 16 },
  privacyText: { flex: 1, color: colors.text, fontSize: 11, lineHeight: 18, textAlign: "right" },
  languageLabel: { color: colors.text, fontSize: 13, fontWeight: "800", textAlign: "right", marginTop: 17, marginBottom: 8 },
  languages: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8 },
  language: { minHeight: 36, paddingHorizontal: 12, borderRadius: 11, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  languageActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  languageText: { color: colors.text, fontSize: 12, fontWeight: "800" },
  languageTextActive: { color: colors.background },
  limit: { color: colors.muted, fontSize: 11, lineHeight: 17, textAlign: "right", marginTop: 12 },
  generate: { minHeight: 49, borderRadius: 15, backgroundColor: colors.cyan, marginTop: 17, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 7 },
  generateText: { color: colors.background, fontSize: 13, fontWeight: "900" },
  cancel: { minHeight: 42, alignItems: "center", justifyContent: "center", marginTop: 7 },
  cancelText: { color: colors.cyan, fontSize: 13, fontWeight: "900" },
});
