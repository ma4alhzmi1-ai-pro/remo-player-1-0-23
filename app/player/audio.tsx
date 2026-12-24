import {
  View,
  Text,
  Image,
  ImageBackground,
  Pressable,
  Animated,
  StyleSheet,
  Modal,
  BackHandler,
  Alert,
  PanResponder,
  LayoutChangeEvent,
  ScrollView,
  TextInput,
  Platform,
  Linking,
} from "react-native";
import { useFocusEffect, useRouter, useLocalSearchParams } from "expo-router";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { LinearGradient } from "expo-linear-gradient";
import { useRef, useState, useEffect, useMemo, useCallback } from "react";
import * as DocumentPicker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import * as MediaLibrary from "expo-media-library";

import { formatDuration } from "@/components/remo-ui";
import { ScreenContainer } from "@/components/screen-container";
import { usePlayer } from "@/lib/player-context";
import { useLibrary } from "@/lib/library-context";
import { resolveAudioThumbnail, saveCustomAudioArtwork } from "@/lib/audio-artwork";
import { resolveAudioProgressSeek } from "@/lib/audio-progress";
import { applyAbsoluteAudioBoost, applyNativeAudioEffects, getSystemMusicVolume, setActiveMediaAudioSessionId, setSystemMusicVolume } from "@/lib/native-audio-controls";
import { loadEqualizerSettings } from "@/lib/equalizer-storage";
import { resolveLocalVolume } from "@/lib/video-gesture";
import { activeLyricIndex, loadChromaShape, parseSyncedLyrics, saveChromaShape, type ChromaShape } from "@/lib/audio-visualizer";
import { getLyricsSourceLabel, loadTrackLyrics, parsePlainLyricsLines, type LyricsSourceKind } from "@/lib/lyrics-loader";
import {
  getStoredPlayerTheme,
  savePlayerThemeId,
  saveCustomPlayerBg,
  pickPlayerBackgroundImage,
  PRESET_THEMES,
  type PlayerThemePreset,
} from "@/lib/player-theme";

export default function AudioPlayerScreen() {
  const router = useRouter();
  const { folderPath } = useLocalSearchParams<{ folderPath?: string }>();
  const musicLibraryRoute = folderPath
    ? `/(tabs)/music?folderPath=${encodeURIComponent(folderPath)}`
    : "/(tabs)/music";

  const {
    currentItem,
    isPlaying,
    currentTime,
    duration,
    togglePlayback,
    seekTo,
    playNext,
    playPrevious,
    stop,
    repeatMode,
    toggleRepeat,
    shuffle,
    toggleShuffle,
    playbackQueue,
    playItem,
    speed,
    setSpeed,
    showMiniPlayer,
  } = usePlayer();

  const { playlists, addItemToPlaylist, createPlaylist, updateMediaItem } = useLibrary();

  // Dialog / Menu States
  const [popupMenuVisible, setPopupMenuVisible] = useState(false);
  const [themeModalVisible, setThemeModalVisible] = useState(false);
  const [sleepModalVisible, setSleepModalVisible] = useState(false);
  const [playlistModalVisible, setPlaylistModalVisible] = useState(false);
  const [lyricsModalVisible, setLyricsModalVisible] = useState(false);
  const [propertiesModalVisible, setPropertiesModalVisible] = useState(false);
  const [speedModalVisible, setSpeedModalVisible] = useState(false);
  const [queueModalVisible, setQueueModalVisible] = useState(false);
  const [abStart, setAbStart] = useState<number | null>(null);
  const [abEnd, setAbEnd] = useState<number | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [editedLyrics, setEditedLyrics] = useState("");
  const [fileDetails, setFileDetails] = useState<{ sizeStr: string; path: string }>({
    sizeStr: "جارِ الحساب...",
    path: "",
  });

  // Theme & Background States
  const [activeThemeId, setActiveThemeId] = useState<string>("anime-violet");
  const [customBgUri, setCustomBgUri] = useState<string | null>(null);

  // Scrubber & Sleep States
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubbingTime, setScrubbingTime] = useState(0);
  const [showLyricsOnDisc, setShowLyricsOnDisc] = useState(false);
  const [chromaShape, setChromaShape] = useState<ChromaShape>("halo");
  const chromaPulse = useRef(new Animated.Value(0)).current;
  const [sleepTimer, setSleepTimer] = useState<number | null>(null);
  const [absoluteBoostEnabled, setAbsoluteBoostEnabled] = useState(false);
  const [progressBarWidth, setProgressBarWidth] = useState(0);
  const progressBarRef = useRef<View>(null);
  const progressLayout = useRef({ pageX: 0, width: 0 });
  const scrubCooldownRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrubbingTimeRef = useRef(0);
  const pendingAudioSeekRef = useRef<{ target: number; expiresAt: number } | null>(null);
  const audioInitialTouchRef = useRef<{ startX: number; width: number; startTime: number }>({ startX: 0, width: 280, startTime: 0 });
  const navigationBusyRef = useRef(false);
  const sleepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [resolvedCoverArt, setResolvedCoverArt] = useState<string | null>(currentItem?.thumbnailUri || null);
  const [coverImageFailed, setCoverImageFailed] = useState(false);
  const [systemVolume, setSystemVolume] = useState(1);
  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const systemVolumeStartRef = useRef(1);
  const systemVolumeRef = useRef(1);
  const volumeGestureActiveRef = useRef(false);
  const volumeGestureMovedRef = useRef(false);
  const lastVolumeWriteRef = useRef(0);
  const volumeHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeInitializedRef = useRef(false);
  const lastObservedVolumeRef = useRef<number | null>(null);
  const [fullLyricsModalVisible, setFullLyricsModalVisible] = useState(false);
  const [resolvedLyricsRaw, setResolvedLyricsRaw] = useState<string>(currentItem?.lyrics ?? "");
  const [lyricsSource, setLyricsSource] = useState<LyricsSourceKind | null>(currentItem?.lyrics?.trim() ? "saved" : null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const discLyricsScrollRef = useRef<ScrollView>(null);
  const modalLyricsScrollRef = useRef<ScrollView>(null);

  const syncAudioEqualizer = useCallback(() => {
    if (Platform.OS !== "android") return;
    setActiveMediaAudioSessionId(undefined);
    void loadEqualizerSettings().then((eq) => {
      void applyNativeAudioEffects(eq);
    });
  }, []);
  useFocusEffect(
    useCallback(() => {
      syncAudioEqualizer();
    }, [syncAudioEqualizer]),
  );
  useEffect(() => {
    if (!currentItem?.id) return;
    syncAudioEqualizer();
    if (!isPlaying) return;
    const timer = setTimeout(() => syncAudioEqualizer(), 350);
    return () => clearTimeout(timer);
  }, [currentItem?.id, isPlaying, syncAudioEqualizer]);
  useEffect(() => {
    let active = true;
    if (!currentItem) {
      setResolvedLyricsRaw("");
      setLyricsSource(null);
      return;
    }
    if (currentItem.lyrics?.trim()) {
      setResolvedLyricsRaw(currentItem.lyrics.trim());
      setLyricsSource("saved");
      return;
    }
    setLyricsLoading(true);
    setResolvedLyricsRaw("");
    setLyricsSource(null);
    void loadTrackLyrics(currentItem)
      .then((loaded) => {
        if (!active) return;
        if (loaded) {
          setResolvedLyricsRaw(loaded.raw);
          setLyricsSource(loaded.source);
        } else {
          setResolvedLyricsRaw("");
          setLyricsSource(null);
        }
      })
      .finally(() => {
        if (active) setLyricsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentItem?.id, currentItem?.uri, currentItem?.lyrics, currentItem?.title]);

  const syncedLyrics = useMemo(() => parseSyncedLyrics(resolvedLyricsRaw), [resolvedLyricsRaw]);
  const plainLyricsLines = useMemo(() => parsePlainLyricsLines(resolvedLyricsRaw), [resolvedLyricsRaw]);
  const hasAnyLyrics = syncedLyrics.length > 0 || plainLyricsLines.length > 0;
  const pendingAudioSeek = pendingAudioSeekRef.current;
  const effectiveTime = isScrubbing
    ? scrubbingTime
    : pendingAudioSeek && Date.now() < pendingAudioSeek.expiresAt && Math.abs(currentTime - pendingAudioSeek.target) > 1.2
      ? pendingAudioSeek.target
      : currentTime;
  useEffect(() => {
    const pending = pendingAudioSeekRef.current;
    if (!pending) return;
    if (Math.abs(currentTime - pending.target) <= 1.2 || Date.now() >= pending.expiresAt) {
      pendingAudioSeekRef.current = null;
    }
  }, [currentTime]);

  const activeSyncedLyric = activeLyricIndex(syncedLyrics, effectiveTime);
  useEffect(() => {
    if (activeSyncedLyric < 0) return;
    if (showLyricsOnDisc) {
      discLyricsScrollRef.current?.scrollTo({
        y: Math.max(0, activeSyncedLyric * 34 - 52),
        animated: true,
      });
    }
    if (fullLyricsModalVisible) {
      modalLyricsScrollRef.current?.scrollTo({
        y: Math.max(0, activeSyncedLyric * 48 - 140),
        animated: true,
      });
    }
  }, [activeSyncedLyric, showLyricsOnDisc, fullLyricsModalVisible]);

  const handleImportLyricsFile = async () => {
    if (!currentItem) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/plain", "application/octet-stream", "*/*"],
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const text = await FileSystem.readAsStringAsync(result.assets[0].uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      const trimmed = text?.trim();
      if (!trimmed) {
        Alert.alert("ملف فارغ", "لم يتم العثور على نص داخل ملف الكلمات المختار.");
        return;
      }
      setResolvedLyricsRaw(trimmed);
      setLyricsSource("lrc");
      setEditedLyrics(trimmed);
      await updateMediaItem(currentItem.id, { lyrics: trimmed });
      Alert.alert("تم استيراد الكلمات", "تم ربط ملف الكلمات بالأغنية وحفظه بنجاح.");
    } catch {
      Alert.alert("تعذر استيراد الملف", "اختر ملف كلمات بصيغة .lrc أو .txt وحاول مجدداً.");
    }
  };

  useEffect(() => {
    let isMounted = true;
    setCoverImageFailed(false);
    if (!currentItem) {
      setResolvedCoverArt(null);
      return;
    }
    if (currentItem.id) {
      void resolveAudioThumbnail(currentItem.id, currentItem.uri).then((found) => {
        if (isMounted) {
          setResolvedCoverArt(found || currentItem.thumbnailUri || null);
        }
      });
    } else {
      setResolvedCoverArt(currentItem.thumbnailUri || null);
    }
    return () => {
      isMounted = false;
    };
  }, [currentItem, currentItem?.id, currentItem?.thumbnailUri, currentItem?.uri]);

  // Load saved theme and custom background on mount
  useEffect(() => {
    void getStoredPlayerTheme().then(({ themeId, customImageUri }) => {
      setActiveThemeId(themeId);
      setCustomBgUri(customImageUri);
    });
  }, []);
  useEffect(() => { void loadChromaShape().then(setChromaShape); }, []);
  useEffect(() => {
    chromaPulse.stopAnimation();
    if (!isPlaying) {
      chromaPulse.setValue(0);
      return;
    }
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(chromaPulse, { toValue: 1, duration: 420, useNativeDriver: true }),
      Animated.timing(chromaPulse, { toValue: 0, duration: 420, useNativeDriver: true }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [chromaPulse, isPlaying]);

  const activeThemePreset: PlayerThemePreset = useMemo(() => {
    return (
      PRESET_THEMES.find((theme) => theme.id === activeThemeId) ?? PRESET_THEMES[0]
    );
  }, [activeThemeId]);

  const effectiveBgUri = useMemo(() => {
    if (customBgUri) return customBgUri;
    return activeThemePreset.imageUri ?? null;
  }, [customBgUri, activeThemePreset]);

  // Track Index in Playback Queue
  const currentIndex = useMemo(() => {
    if (!currentItem || !playbackQueue.length) return -1;
    return playbackQueue.findIndex((item) => item.uri === currentItem.uri);
  }, [currentItem, playbackQueue]);

  const hasPrevious = currentIndex > 0 || repeatMode === "all" || shuffle;
  const hasNext =
    (currentIndex >= 0 && currentIndex < playbackQueue.length - 1) ||
    repeatMode === "all" ||
    shuffle;
  const navigateNext = useCallback(async () => {
    if (navigationBusyRef.current) return;
    navigationBusyRef.current = true;
    try {
      await playNext();
    } finally {
      navigationBusyRef.current = false;
    }
  }, [playNext]);
  const navigatePrevious = useCallback(async () => {
    if (navigationBusyRef.current) return;
    navigationBusyRef.current = true;
    try {
      await playPrevious();
    } finally {
      navigationBusyRef.current = false;
    }
  }, [playPrevious]);

  const isFavorite = Boolean(currentItem?.isFavorite);

  const toggleAbsoluteBoost = () => {
    const next = !absoluteBoostEnabled;
    setAbsoluteBoostEnabled(next);
    const targetVol = next ? 1.5 : 1.0;
    systemVolumeRef.current = targetVol;
    setSystemVolume(targetVol);
    setVolumeHudVisible(true);
    if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
    volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 1200);
    void applyAbsoluteAudioBoost({ enabled: next, gainLevel: next ? 100 : 0, clarityBoost: next });
    void setSystemMusicVolume(targetVol, true);
    Alert.alert(
      "معالج تعزيز الصوت البرمجي (Volume Booster)",
      next
        ? "تم تفعيل وحدة معالجة الصوت (LoudnessEnhancer) برمجياً عبر Android Audio Manager لرفع الصوت الفعلي للنظام إلى 150% مع ربطه بأزرار الهاتف."
        : "تم إيقاف تعزيز الصوت وإعادة مستوى صوت النظام إلى المستوى القياسي 100%."
    );
  };

  const applyDirectVolumeBoost = (level: number) => {
    const safe = Math.max(0, Math.min(2.0, level));
    systemVolumeRef.current = safe;
    setSystemVolume(safe);
    setAbsoluteBoostEnabled(safe > 1.0);
    setVolumeHudVisible(true);
    if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
    volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 1200);
    void setSystemMusicVolume(safe, true);
  };

  const exitAudio = useCallback(() => {
    showMiniPlayer();
    if (popupMenuVisible) {
      setPopupMenuVisible(false);
      return;
    }
    if (themeModalVisible) {
      setThemeModalVisible(false);
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(musicLibraryRoute as never);
    }
  }, [popupMenuVisible, themeModalVisible, router, musicLibraryRoute, showMiniPlayer]);

  // Android hardware back handler
  useEffect(() => {
    const backHandler = BackHandler.addEventListener("hardwareBackPress", () => {
      exitAudio();
      return true;
    });
    return () => backHandler.remove();
  }, [exitAudio]);

  // A-B loop reset & enforcement
  useEffect(() => {
    setAbStart(null);
    setAbEnd(null);
  }, [currentItem?.id]);

  useEffect(() => {
    if (abStart === null || abEnd === null || isScrubbing) return;
    if (currentTime >= abEnd) {
      void seekTo(abStart);
    }
  }, [abStart, abEnd, currentTime, isScrubbing, seekTo]);

  const toggleAbLoop = () => {
    if (abStart === null) {
      setAbStart(effectiveTime);
      setAbEnd(null);
      return;
    }
    if (abEnd === null) {
      const targetEnd = Math.max(effectiveTime, abStart + 1);
      setAbEnd(targetEnd);
      return;
    }
    setAbStart(null);
    setAbEnd(null);
  };

  // Sleep timer manager
  useEffect(() => {
    if (sleepTimer === null || sleepTimer <= 0) return;

    sleepTimerRef.current = setTimeout(() => {
      setSleepTimer((prev) => {
        if (prev === null || prev <= 1) {
          stop();
          Alert.alert("مؤقت النوم", "تم إيقاف التشغيل تلقائياً بواسطة مؤقت النوم.");
          return null;
        }
        return prev - 1;
      });
    }, 60000);

    return () => {
      if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
      if (scrubCooldownRef.current) clearTimeout(scrubCooldownRef.current);
    };
  }, [sleepTimer, stop]);

  // Progress Bar Layout & Scrubber Gesture
  const updateProgressLayout = useCallback(() => {
    progressBarRef.current?.measure((_x, _y, width, _height, pageX) => {
      if (width > 0) {
        progressLayout.current = { pageX, width };
        setProgressBarWidth(width);
      }
    });
  }, []);

  const progressResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          if (scrubCooldownRef.current) {
            clearTimeout(scrubCooldownRef.current);
            scrubCooldownRef.current = null;
          }
          pendingAudioSeekRef.current = null;
          setIsScrubbing(true);
          const barW = progressBarWidth > 0 ? progressBarWidth : 280;
          const localX = Math.max(0, Math.min(barW, evt.nativeEvent.locationX));
          const targetTime = resolveAudioProgressSeek(localX, barW, duration || 0) ?? 0;

          audioInitialTouchRef.current = { startX: localX, width: barW, startTime: targetTime };
          scrubbingTimeRef.current = targetTime;
          setScrubbingTime(targetTime);
        },
        onPanResponderMove: (_evt, gestureState) => {
          const { width: barW, startX } = audioInitialTouchRef.current;
          const total = duration || 0;
          // Track RTL is locked via direction: "ltr": finger moves right -> localX increases -> time decreases; finger moves left -> localX decreases -> time increases.
          const currentLocalX = Math.max(0, Math.min(barW, startX + gestureState.dx));
          const targetTime = resolveAudioProgressSeek(currentLocalX, barW, total) ?? 0;

          scrubbingTimeRef.current = targetTime;
          setScrubbingTime(targetTime);
        },
        onPanResponderRelease: (_evt, gestureState) => {
          const { width: barW, startX } = audioInitialTouchRef.current;
          const total = duration || 0;
          const currentLocalX = Math.max(0, Math.min(barW, startX + gestureState.dx));
          const targetTime = resolveAudioProgressSeek(currentLocalX, barW, total) ?? 0;

          scrubbingTimeRef.current = targetTime;
          setScrubbingTime(targetTime);
          pendingAudioSeekRef.current = { target: targetTime, expiresAt: Date.now() + 950 };
          void seekTo(targetTime);

          if (scrubCooldownRef.current) clearTimeout(scrubCooldownRef.current);
          scrubCooldownRef.current = setTimeout(() => {
            setIsScrubbing(false);
          }, 120);
        },
        onPanResponderTerminate: () => {
          const targetTime = scrubbingTimeRef.current;
          pendingAudioSeekRef.current = { target: targetTime, expiresAt: Date.now() + 950 };
          void seekTo(targetTime);
          if (scrubCooldownRef.current) clearTimeout(scrubCooldownRef.current);
          scrubCooldownRef.current = setTimeout(() => {
            setIsScrubbing(false);
          }, 120);
        },
      }),
    [duration, progressBarWidth, seekTo]
  );

  const volumeResponder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dy) > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onMoveShouldSetPanResponderCapture: (_, gesture) => Math.abs(gesture.dy) > 10 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderGrant: () => {
      volumeGestureActiveRef.current = true;
      volumeGestureMovedRef.current = false;
      systemVolumeStartRef.current = systemVolumeRef.current;
      void getSystemMusicVolume().then((value) => {
        if (value === null || volumeGestureMovedRef.current) return;
        systemVolumeStartRef.current = value;
        systemVolumeRef.current = value;
        setSystemVolume(value);
      });
    },
    onPanResponderMove: (_, gesture) => {
      if (Math.abs(gesture.dy) > 6) volumeGestureMovedRef.current = true;
      const next = resolveLocalVolume(systemVolumeStartRef.current, gesture.dy, 360, 2.0);
      if (next === null) return;
      systemVolumeRef.current = next;
      setSystemVolume(next);
      setVolumeHudVisible(true);
      if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
      volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 950);
      const now = Date.now();
      if (now - lastVolumeWriteRef.current >= 70) {
        lastVolumeWriteRef.current = now;
        void setSystemMusicVolume(next, true).then((applied) => {
          if (applied === null) return;
          systemVolumeRef.current = applied;
          setSystemVolume(applied);
        });
      }
    },
    onPanResponderRelease: () => {
      void setSystemMusicVolume(systemVolumeRef.current, true).then((applied) => {
        if (applied === null) return;
        systemVolumeRef.current = applied;
        setSystemVolume(applied);
      });
      lastObservedVolumeRef.current = systemVolumeRef.current;
      if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
      volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 850);
      volumeGestureActiveRef.current = false;
      volumeGestureMovedRef.current = false;
    },
    onPanResponderTerminate: () => {
      if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
      volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 600);
      volumeGestureActiveRef.current = false;
      volumeGestureMovedRef.current = false;
    },
  }), []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    let cancelled = false;
    const sync = async () => {
      if (volumeGestureActiveRef.current) return;
      const value = await getSystemMusicVolume();
      if (cancelled || value === null) return;
      const prev = lastObservedVolumeRef.current;
      lastObservedVolumeRef.current = value;
      systemVolumeRef.current = value;
      setSystemVolume(value);
      setAbsoluteBoostEnabled(value > 1.01);
      if (volumeInitializedRef.current && prev !== null && Math.abs(value - prev) >= 0.01) {
        setVolumeHudVisible(true);
        if (volumeHudTimerRef.current) clearTimeout(volumeHudTimerRef.current);
        volumeHudTimerRef.current = setTimeout(() => setVolumeHudVisible(false), 1100);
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
  }, []);

  const onProgressBarLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    if (width > 0) {
      setProgressBarWidth(width);
      progressLayout.current.width = width;
    }
    updateProgressLayout();
  };

  // Jump forwards or backwards 10 seconds
  const seekRelative = (secondsDelta: number) => {
    if (!duration || duration <= 0) return;
    const current = isScrubbing ? scrubbingTime : currentTime;
    const target = Math.max(0, Math.min(duration, current + secondsDelta));
    seekTo(target);
  };

  // Share track
  const shareTrack = async () => {
    if (!currentItem?.uri) return;
    try {
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(currentItem.uri, {
          dialogTitle: `مشاركة ${currentItem.title || "المسار"}`,
          mimeType: "audio/*",
        });
      } else {
        Alert.alert("المشاركة غير متاحة", "لا يمكن المشاركة على هذا الجهاز.");
      }
    } catch {
      Alert.alert("تعذرت المشاركة", "حدث خطأ أثناء محاولة المشاركة.");
    }
  };

  // Toggle Favorite
  const handleToggleFavorite = async () => {
    if (!currentItem) return;
    const nextState = !isFavorite;
    await updateMediaItem(currentItem.id, { isFavorite: nextState });
    Alert.alert(
      nextState ? "أُضيفت إلى المفضلة" : "أُزيلت من المفضلة",
      nextState ? "تمت إضافة الأغنية إلى قائمة المفضلة بنجاح." : "تمت إزالة الأغنية من المفضلة."
    );
  };

  // Change Album Artwork
  const handleChangeCoverArt = async () => {
    if (!currentItem) return;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert("إذن الوصول", "يرجى منح الإذن للوصول للصور لتغيير صورة الغلاف.");
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const pickedUri = result.assets[0].uri;
      await updateMediaItem(currentItem.id, { thumbnailUri: pickedUri });
      await saveCustomAudioArtwork(currentItem.id, pickedUri);
      setResolvedCoverArt(pickedUri);
      setCoverImageFailed(false);
      Alert.alert("تم تغيير الغلاف", "تم تحديث صورة الغلاف بنجاح.");
    } catch {
      Alert.alert("خطأ", "تعذر تغيير صورة الغلاف.");
    }
  };

  // Use as Ringtone
  const handleSetAsRingtone = async () => {
    if (!currentItem) return;
    try {
      const perm = await MediaLibrary.getPermissionsAsync();
      const granted = perm.granted ? true : (await MediaLibrary.requestPermissionsAsync()).granted;
      if (granted && currentItem.uri.startsWith("file://")) {
        const asset = await MediaLibrary.createAssetAsync(currentItem.uri).catch(() => null);
        if (asset) {
          const album = await MediaLibrary.getAlbumAsync("Ringtones").catch(() => null);
          if (album) await MediaLibrary.addAssetsToAlbumAsync([asset], album, false).catch(() => undefined);
          else await MediaLibrary.createAlbumAsync("Ringtones", asset, false).catch(() => undefined);
        }
      }
    } catch {
      // Optional copy to Ringtones album
    }
    Alert.alert(
      "استخدام كنغمة رنين",
      `المسار جاهز: "${currentItem.title || "الأغنية"}". اضغط "فتح إعدادات الصوت" لاختياره فوراً كنغمة رنين في نظام Android.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "فتح إعدادات الصوت",
          onPress: () => {
            if (Platform.OS === "android") {
              void IntentLauncher.startActivityAsync("android.settings.SOUND_SETTINGS").catch(() => void Linking.openSettings());
            } else {
              void Linking.openSettings();
            }
          },
        },
      ]
    );
  };

  // Open Properties Dialog
  const handleOpenProperties = async () => {
    if (!currentItem) return;
    let sizeStr = "غير متاح";
    const path = currentItem.uri || "";
    try {
      if (path.startsWith("file://")) {
        const info = await FileSystem.getInfoAsync(path);
        if (info.exists && info.size) {
          sizeStr = `${(info.size / (1024 * 1024)).toFixed(2)} ميجابايت`;
        }
      }
    } catch {
      // Ignore
    }
    setFileDetails({ sizeStr, path });
    setPropertiesModalVisible(true);
  };

  // Pick Custom Background from Device Gallery
  const handlePickCustomBackground = async () => {
    const pickedUri = await pickPlayerBackgroundImage();
    if (pickedUri) {
      setCustomBgUri(pickedUri);
      setActiveThemeId("custom");
      setThemeModalVisible(false);
      Alert.alert("تم تعيين الثيم", "تم ضبط صورتك الخاصة كخلفية لمشغل الموسيقى بنجاح.");
    }
  };

  // Select Preset Theme
  const handleSelectPresetTheme = async (presetId: string) => {
    setActiveThemeId(presetId);
    setCustomBgUri(null);
    await saveCustomPlayerBg(null);
    await savePlayerThemeId(presetId);
    setThemeModalVisible(false);
  };

  // Save Edited Lyrics
  const handleSaveLyrics = async () => {
    if (!currentItem) return;
    const cleaned = editedLyrics.trim();
    setResolvedLyricsRaw(cleaned);
    setLyricsSource(cleaned ? "saved" : null);
    await updateMediaItem(currentItem.id, { lyrics: cleaned });
    setLyricsModalVisible(false);
    Alert.alert("تم الحفظ", "تم حفظ الكلمات بنجاح.");
  };

  // Add Track to Selected Playlist
  const handleAddToPlaylist = async (playlistId: string) => {
    if (!currentItem) return;
    await addItemToPlaylist(playlistId, currentItem.id);
    setPlaylistModalVisible(false);
    Alert.alert("تمت الإضافة", "تمت إضافة الأغنية إلى قائمة التشغيل بنجاح.");
  };

  // Create New Playlist & Add
  const handleCreateNewPlaylist = async () => {
    if (!newPlaylistName.trim() || !currentItem) return;
    const created = await createPlaylist(newPlaylistName.trim());
    if (created) {
      await addItemToPlaylist(created.id, currentItem.id);
      setNewPlaylistName("");
      setPlaylistModalVisible(false);
      Alert.alert("تمت الإضافة", `تم إنشاء قائمة "${created.name}" وإضافة الأغنية إليها.`);
    }
  };

  if (!currentItem) {
    return (
      <ScreenContainer>
        <View style={styles.centerContainer}>
          <Text style={styles.errorText}>لا يوجد مقطع صوتي قيد التشغيل حالياً.</Text>
          <Pressable onPress={() => router.push("/(tabs)/music")} style={styles.backButton}>
            <Text style={styles.backButtonText}>الذهاب للمكتبة الموسيقية</Text>
          </Pressable>
        </View>
      </ScreenContainer>
    );
  }

  const progressPercent = duration > 0 ? Math.min(100, (effectiveTime / duration) * 100) : 0;

  return (
    <ScreenContainer>
      <View style={styles.container}>
        {/* Background Image or Gradient */}
        {effectiveBgUri ? (
          <ImageBackground
            source={{ uri: effectiveBgUri }}
            style={StyleSheet.absoluteFillObject}
            resizeMode="cover"
          >
            {/* Deep translucent overlay veil matching the screenshot */}
            <LinearGradient
              colors={["rgba(10, 2, 25, 0.45)", "rgba(18, 5, 36, 0.82)", "rgba(10, 1, 20, 0.96)"]}
              style={StyleSheet.absoluteFillObject}
            />
          </ImageBackground>
        ) : (
          <LinearGradient
            colors={activeThemePreset.gradientColors}
            style={StyleSheet.absoluteFillObject}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
          />
        )}

        {/* Top Header Bar */}
        <View style={styles.topHeader}>
          {/* Left Action Buttons */}
          <View style={styles.headerLeftIcons}>
            {/* 3 Vertical Dots (Popup Menu) */}
            <Pressable
              onPress={() => setPopupMenuVisible(true)}
              style={({ pressed }) => [styles.topIconButton, pressed && styles.pressedIcon]}
              accessibilityLabel="خيارات إضافية"
            >
              <MaterialIcons name="more-vert" size={24} color="#FFFFFF" />
            </Pressable>

            {/* Sleep Timer */}
            <Pressable
              onPress={() => setSleepModalVisible(true)}
              style={({ pressed }) => [styles.topIconButton, pressed && styles.pressedIcon]}
              accessibilityLabel="مؤقت النوم"
            >
              <MaterialIcons
                name="schedule"
                size={22}
                color={sleepTimer !== null ? "#FF007F" : "#FFFFFF"}
              />
            </Pressable>

            {/* Settings */}
            <Pressable
              onPress={() => router.push("/(tabs)/settings")}
              style={({ pressed }) => [styles.topIconButton, pressed && styles.pressedIcon]}
              accessibilityLabel="الإعدادات"
            >
              <MaterialIcons name="settings" size={22} color="#FFFFFF" />
            </Pressable>

            {/* Theme & Wallpaper Gallery */}
            <Pressable
              onPress={() => setThemeModalVisible(true)}
              style={({ pressed }) => [styles.topIconButton, pressed && styles.pressedIcon]}
              accessibilityLabel="تغيير الثيم وخلفية المشغل"
            >
              <MaterialIcons name="image" size={22} color="#FFFFFF" />
            </Pressable>
          </View>

          {/* Right Action Button (Back Arrow) */}
          <Pressable
            onPress={exitAudio}
            style={({ pressed }) => [styles.topIconButton, pressed && styles.pressedIcon]}
            accessibilityLabel="رجوع"
          >
            <MaterialIcons name="arrow-forward" size={26} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Floating White Popup Menu (Exact match to the user screenshot) */}
        <Modal
          visible={popupMenuVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPopupMenuVisible(false)}
        >
          <Pressable style={styles.popupOverlay} onPress={() => setPopupMenuVisible(false)}>
            <View style={styles.popupCard} onStartShouldSetResponder={() => true}>
              {/* Item 1: إضافة إلى قائمة التشغيل */}
              <PopupMenuItem
                label="إضافة إلى قائمة التشغيل"
                iconName="add-circle-outline"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  setPlaylistModalVisible(true);
                }}
              />

              {/* Item 2: إضافة إلى المفضلة */}
              <PopupMenuItem
                label={isFavorite ? "إزالة من المفضلة" : "إضافة إلى المفضلة"}
                iconName={isFavorite ? "favorite" : "favorite-border"}
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  void handleToggleFavorite();
                }}
              />

              {/* Item 3: تغيير صورة الغلاف */}
              <PopupMenuItem
                label="تغيير صورة الغلاف"
                iconName="local-offer"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  void handleChangeCoverArt();
                }}
              />

              {/* Item 4: تحرير كلمات */}
              <PopupMenuItem
                label="تحرير كلمات"
                iconName="local-offer"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  setEditedLyrics(currentItem.lyrics || "");
                  setLyricsModalVisible(true);
                }}
              />

              {/* Item 5: استخدام كنغمة رنين */}
              <PopupMenuItem
                label="استخدام كنغمة رنين"
                iconName="notifications-active"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  void handleSetAsRingtone();
                }}
              />

              {/* Item 5.5: الصوت المطلق المعزز */}
              <PopupMenuItem
                label={absoluteBoostEnabled ? "إيقاف الصوت المطلق" : "الصوت المطلق المعزز"}
                iconName="volume-up"
                iconColor="#00F2FE"
                onPress={() => {
                  setPopupMenuVisible(false);
                  toggleAbsoluteBoost();
                }}
              />
                            {/* Item 6: مؤثرات صوتية */}
              <PopupMenuItem
                label="مؤثرات صوتية"
                iconName="tune"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  router.push("/player/equalizer");
                }}
              />

              {/* Item 7: مشاركة */}
              <PopupMenuItem
                label="مشاركة"
                iconName="share"
                iconColor="#E91E63"
                onPress={() => {
                  setPopupMenuVisible(false);
                  void shareTrack();
                }}
              />

              {/* Item 8: الخصائص */}
              <PopupMenuItem
                label="الخصائص"
                iconName="info-outline"
                iconColor="#00BCD4"
                isLast
                onPress={() => {
                  setPopupMenuVisible(false);
                  void handleOpenProperties();
                }}
              />
            </View>
          </Pressable>
        </Modal>

        {/* Main Body */}
        <View style={styles.body}>
          {/* Circular Vinyl / Album Disc Artwork */}
          <View {...volumeResponder.panHandlers} style={styles.discSection} accessibilityLabel={`مستوى صوت النظام ${Math.round(systemVolume * 100)} بالمئة`}>
            {volumeHudVisible ? (
              <View pointerEvents="none" style={[styles.volumeToast, systemVolume > 1.0 && styles.volumeToastBoost]}>
                <MaterialIcons name={systemVolume > 1.0 ? "bolt" : "volume-up"} size={18} color={systemVolume > 1.0 ? "#F59E0B" : "#00F2FE"} />
                <Text style={[styles.volumeToastText, systemVolume > 1.0 && styles.volumeToastTextBoost]}>
                  {systemVolume > 1.0 ? `⚡ تعزيز الصوت (Booster): ${Math.round(systemVolume * 100)}%` : `صوت النظام: ${Math.round(systemVolume * 100)}%`}
                </Text>
              </View>
            ) : null}
            <Animated.View pointerEvents="none" style={[styles.chromaPulse, chromaShape === "bars" && styles.chromaBars, chromaShape === "rings" && styles.chromaRings, { transform: [{ scale: chromaPulse.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1.08] }) }], opacity: chromaPulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] }) }]} />
            <Pressable
              onPress={() => setShowLyricsOnDisc((prev) => !prev)}
              style={({ pressed }) => [styles.circularDiscWrapper, pressed && { opacity: 0.95 }]}
            >
              {showLyricsOnDisc ? (
                <View style={styles.lyricsDiscContainer}>
                  <Text style={styles.lyricsDiscTitle}>
                    {hasAnyLyrics ? getLyricsSourceLabel(lyricsSource, syncedLyrics.length > 0) : "كلمات الأغنية"}
                  </Text>
                  <ScrollView
                    ref={discLyricsScrollRef}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={styles.lyricsScrollContent}
                  >
                    {lyricsLoading ? (
                      <Text style={styles.lyricsBodyText}>جارٍ البحث عن الكلمات...</Text>
                    ) : syncedLyrics.length > 0 ? (
                      syncedLyrics.map((line, index) => (
                        <Pressable key={`${line.time}-${index}`} onPress={() => void seekTo(line.time)}>
                          <Text style={[styles.lyricsBodyText, index === activeSyncedLyric && styles.lyricsActiveLine]}>
                            {line.text}
                          </Text>
                        </Pressable>
                      ))
                    ) : plainLyricsLines.length > 0 ? (
                      plainLyricsLines.map((line, index) => (
                        <Text key={`plain-${index}`} style={styles.lyricsBodyText}>
                          {line}
                        </Text>
                      ))
                    ) : (
                      <Text style={styles.lyricsBodyText}>
                        لا توجد كلمات مرفقة حالياً.{"\n"}استورد ملف .lrc أو أضفها يدوياً من الأسفل.
                      </Text>
                    )}
                  </ScrollView>
                  <Text style={styles.lyricsBackHint}>انقر للعودة لصورة الغلاف</Text>
                </View>
              ) : (resolvedCoverArt || currentItem.thumbnailUri) && !coverImageFailed ? (
                <Image
                  source={{ uri: (resolvedCoverArt || currentItem.thumbnailUri)! }}
                  style={styles.circularDiscImage}
                  resizeMode="cover"
                  onError={() => setCoverImageFailed(true)}
                />
              ) : (
                <View style={styles.circularDiscFallback}>
                  <View style={styles.circularDiscRingOuter} />
                  <View style={styles.circularDiscRingInner} />
                  <MaterialIcons name="music-note" size={54} color="#FFFFFF" />
                </View>
              )}
            </Pressable>

            {/* Sub-disc Action Buttons: Lyrics and Change Cover Art */}
            <View style={styles.discButtonsRow}>
              <Pressable
                onPress={() => setFullLyricsModalVisible(true)}
                onLongPress={() => setShowLyricsOnDisc((prev) => !prev)}
                style={({ pressed }) => [styles.lyricsPillButton, hasAnyLyrics && styles.lyricsPillButtonActive, pressed && { opacity: 0.85 }]}
              >
                <Text style={[styles.lyricsPillText, hasAnyLyrics && styles.lyricsPillTextActive]}>
                  {hasAnyLyrics ? "عرض الكلمات كاملة" : "كلمات الأغنية"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleChangeCoverArt()}
                style={({ pressed }) => [styles.changeCoverBadgeButton, pressed && { opacity: 0.85 }]}
                accessibilityLabel="تغيير صورة الغلاف"
              >
                <MaterialIcons name="image" size={16} color="#00F2FE" />
                <Text style={styles.changeCoverBadgeText}>تغيير الغلاف</Text>
              </Pressable>
            </View>
          </View>

          {/* Track Info Row */}
          <View style={styles.metaContainer}>
            <View style={styles.metaRow}>
              {/* Quick Add To Playlist Button (+) on the left */}
              <Pressable
                onPress={() => setPlaylistModalVisible(true)}
                style={({ pressed }) => [styles.quickActionIcon, pressed && styles.pressedIcon]}
                accessibilityLabel="إضافة لقائمة التشغيل"
              >
                <MaterialIcons name="add" size={28} color="#FFFFFF" />
              </Pressable>

              {/* Title & Artist Signature */}
              <View style={styles.metaCenter}>
                <Text style={styles.songTitle} numberOfLines={1}>
                  {currentItem.title || "Over the Horizon"}
                </Text>
                <Text style={styles.developerSignature} numberOfLines={1}>
                  {currentItem.artist || "برمجه وتطوير المطور محمد الحزمي"}
                </Text>
              </View>

              {/* Favorite Heart Button (♡/♥) on the right */}
              <Pressable
                onPress={handleToggleFavorite}
                style={({ pressed }) => [styles.quickActionIcon, pressed && styles.pressedIcon]}
                accessibilityLabel="المفضلة"
              >
                <MaterialIcons
                  name={isFavorite ? "favorite" : "favorite-border"}
                  size={26}
                  color={isFavorite ? "#FF007F" : "#FFFFFF"}
                />
              </Pressable>
            </View>
          </View>

          {/* Live Synced Lyric Preview Strip */}
          {hasAnyLyrics ? (
            <Pressable
              onPress={() => setFullLyricsModalVisible(true)}
              style={({ pressed }) => [styles.liveLyricStrip, pressed && { opacity: 0.82 }]}
              accessibilityLabel="فتح عرض الكلمات الكاملة"
            >
              <MaterialIcons name="lyrics" size={16} color="#00F2FE" />
              <View style={styles.liveLyricTextWrap}>
                <Text numberOfLines={1} style={styles.liveLyricCurrent}>
                  {syncedLyrics.length > 0
                    ? syncedLyrics[Math.max(0, activeSyncedLyric)]?.text
                    : plainLyricsLines[0]}
                </Text>
                {(syncedLyrics.length > 1 && syncedLyrics[Math.max(0, activeSyncedLyric) + 1]) || plainLyricsLines[1] ? (
                  <Text numberOfLines={1} style={styles.liveLyricNext}>
                    {syncedLyrics.length > 1
                      ? syncedLyrics[Math.max(0, activeSyncedLyric) + 1]?.text
                      : plainLyricsLines[1]}
                  </Text>
                ) : null}
              </View>
              <MaterialIcons name="open-in-full" size={15} color="#A098B2" />
            </Pressable>
          ) : null}

          {/* Quick Pro Audio Strip: Speed, Booster, Equalizer, A-B, Queue */}
          <View style={styles.proStrip}>
            <Pressable
              onPress={() => setSpeedModalVisible(true)}
              style={({ pressed }) => [styles.proChip, speed !== 1 && styles.proChipActive, pressed && styles.pressedIcon]}
              accessibilityLabel="سرعة التشغيل"
            >
              <MaterialIcons name="speed" size={16} color={speed !== 1 ? "#06101A" : "#00F2FE"} />
              <Text style={[styles.proChipText, speed !== 1 && styles.proChipTextActive]}>{speed}×</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const next = systemVolume < 1.2 ? 1.5 : systemVolume < 1.75 ? 2.0 : 1.0;
                applyDirectVolumeBoost(next);
                void applyAbsoluteAudioBoost({ enabled: next > 1.0, gainLevel: next >= 1.9 ? 100 : next > 1.0 ? 60 : 0, clarityBoost: next > 1.0 });
              }}
              style={({ pressed }) => [styles.proChip, systemVolume > 1.0 && styles.proChipBoost, pressed && styles.pressedIcon]}
              accessibilityLabel="تعزيز الصوت"
            >
              <MaterialIcons name="bolt" size={16} color={systemVolume > 1.0 ? "#06101A" : "#F59E0B"} />
              <Text style={[styles.proChipText, systemVolume > 1.0 && styles.proChipTextActive]}>
                {Math.round(systemVolume * 100)}%
              </Text>
            </Pressable>

            <Pressable
              onPress={() => router.push("/player/equalizer")}
              style={({ pressed }) => [styles.proChip, pressed && styles.pressedIcon]}
              accessibilityLabel="المعادل الصوتي"
            >
              <MaterialIcons name="graphic-eq" size={16} color="#00F2FE" />
              <Text style={styles.proChipText}>المعادل</Text>
            </Pressable>

            <Pressable
              onPress={toggleAbLoop}
              style={({ pressed }) => [styles.proChip, abStart !== null && styles.proChipActive, pressed && styles.pressedIcon]}
              accessibilityLabel="تكرار A-B"
            >
              <MaterialIcons name="loop" size={16} color={abStart !== null ? "#06101A" : "#FFFFFF"} />
              <Text style={[styles.proChipText, abStart !== null && styles.proChipTextActive]}>
                {abStart === null ? "A-B" : abEnd === null ? "حدد B" : "A↔B"}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setQueueModalVisible(true)}
              style={({ pressed }) => [styles.proChip, pressed && styles.pressedIcon]}
              accessibilityLabel="قائمة الانتظار"
            >
              <MaterialIcons name="queue-music" size={16} color="#00F2FE" />
              <Text style={styles.proChipText}>{playbackQueue.length}</Text>
            </Pressable>
          </View>

          {/* Scrubber & Progress Bar */}
          <View style={styles.progressSection}>
            <View style={styles.timeRow}>
              {/* RTL: يبدأ الزمن من اليمين ويتقدم المؤشر بصرياً نحو اليسار. */}
              <Text style={styles.timeText}>{formatDuration(effectiveTime)}</Text>

              {/* Scrubber Line - Smooth, Jitter-Free Seeking */}
              <View
                ref={progressBarRef}
                style={styles.progressTouch}
                onLayout={onProgressBarLayout}
                hitSlop={{ top: 16, bottom: 16, left: 12, right: 12 }}
                {...progressResponder.panHandlers}
              >
                <View style={styles.progressTrack} pointerEvents="none">
                  <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
                  {isScrubbing ? (
                    <View
                      style={[
                        styles.scrubbingTooltip,
                        { right: `${Math.max(4, Math.min(92, progressPercent))}%` },
                      ]}
                    >
                      <Text style={styles.scrubbingTooltipText}>{formatDuration(effectiveTime)}</Text>
                    </View>
                  ) : null}
                  <View
                    style={[
                      styles.progressThumb,
                      isScrubbing && styles.progressThumbActive,
                      { right: `${Math.max(0, Math.min(100, progressPercent))}%` },
                    ]}
                  />
                </View>
              </View>

              {/* Total Duration on the Right */}
              <Text style={styles.timeText}>{formatDuration(duration)}</Text>
            </View>
          </View>

          {/* Bottom Playback Controls Row (Exact sequence from screenshot) */}
          <View style={styles.playbackControlsRow}>
            {/* 1. Rewind 10 Seconds */}
            <Pressable
              onPress={() => seekRelative(-10)}
              style={({ pressed }) => [styles.controlSmallButton, pressed && styles.pressedIcon]}
              accessibilityLabel="ترجيع 10 ثوان"
            >
              <MaterialIcons name="replay-10" size={28} color="#FFFFFF" />
            </Pressable>

            {/* 2. Shuffle Toggle */}
            <Pressable
              onPress={toggleShuffle}
              style={({ pressed }) => [styles.controlSmallButton, pressed && styles.pressedIcon]}
              accessibilityLabel="خلط عشوائي"
            >
              <MaterialIcons
                name="shuffle"
                size={24}
                color={shuffle ? "#00F2FE" : "#FFFFFF"}
              />
            </Pressable>

            {/* 3. Previous Track */}
            <Pressable
              onPress={() => void navigatePrevious()}
              disabled={!hasPrevious}
              style={({ pressed }) => [
                styles.controlButton,
                !hasPrevious && { opacity: 0.35 },
                pressed && styles.pressedIcon,
              ]}
              accessibilityLabel="المسار السابق"
            >
              <MaterialIcons name="skip-previous" size={38} color="#FFFFFF" />
            </Pressable>

            {/* 4. Big Round Hot Pink Play/Pause Button */}
            <Pressable
              onPress={togglePlayback}
              style={({ pressed }) => [styles.playPauseRoundButton, pressed && { transform: [{ scale: 0.94 }] }]}
              accessibilityLabel={isPlaying ? "إيقاف مؤقت" : "تشغيل"}
            >
              <MaterialIcons
                name={isPlaying ? "pause" : "play-arrow"}
                size={40}
                color="#FFFFFF"
              />
            </Pressable>

            {/* 5. Next Track */}
            <Pressable
              onPress={() => void navigateNext()}
              disabled={!hasNext}
              style={({ pressed }) => [
                styles.controlButton,
                !hasNext && { opacity: 0.35 },
                pressed && styles.pressedIcon,
              ]}
              accessibilityLabel="المسار التالي"
            >
              <MaterialIcons name="skip-next" size={38} color="#FFFFFF" />
            </Pressable>

            {/* 6. Repeat Toggle */}
            <Pressable
              onPress={toggleRepeat}
              style={({ pressed }) => [styles.controlSmallButton, pressed && styles.pressedIcon]}
              accessibilityLabel="تكرار"
            >
              <MaterialIcons
                name={repeatMode === "one" ? "repeat-one" : "repeat"}
                size={24}
                color={repeatMode !== "off" ? "#00F2FE" : "#FFFFFF"}
              />
            </Pressable>

            {/* 7. Forward 10 Seconds */}
            <Pressable
              onPress={() => seekRelative(10)}
              style={({ pressed }) => [styles.controlSmallButton, pressed && styles.pressedIcon]}
              accessibilityLabel="تقديم 10 ثوان"
            >
              <MaterialIcons name="forward-10" size={28} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>

        {/* Theme & Background Image Picker Modal */}
        <Modal
          visible={themeModalVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setThemeModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setThemeModalVisible(false)}>
            <View style={styles.themeSheet} onStartShouldSetResponder={() => true}>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>ثيم وخلفية مشغل الموسيقى</Text>
                <Pressable onPress={() => setThemeModalVisible(false)}>
                  <MaterialIcons name="close" size={24} color="#FFFFFF" />
                </Pressable>
              </View>

              {/* Prominent Custom Image Upload Button */}
              <Pressable
                onPress={() => void handlePickCustomBackground()}
                style={({ pressed }) => [styles.pickCustomImageButton, pressed && { opacity: 0.9 }]}
              >
                <LinearGradient
                  colors={["#E91E63", "#9C27B0"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.pickCustomGradient}
                >
                  <MaterialIcons name="add-photo-alternate" size={24} color="#FFFFFF" />
                  <View style={styles.pickCustomTextWrap}>
                    <Text style={styles.pickCustomTitle}>رفع صورة من الجهاز</Text>
                    <Text style={styles.pickCustomSubtitle}>
                      اضبط أي صورة من هاتفك كثيم وخلفية لمشغل الموسيقى
                    </Text>
                  </View>
                </LinearGradient>
              </Pressable>

              {/* Preset Themes List */}
              <Text style={styles.presetsLabel}>أو اختر من الثيمات الجاهزة:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.presetsScroll}>
                {PRESET_THEMES.map((theme) => (
                  <Pressable
                    key={theme.id}
                    onPress={() => void handleSelectPresetTheme(theme.id)}
                    style={[
                      styles.presetThemeCard,
                      activeThemeId === theme.id && !customBgUri && styles.presetThemeActive,
                    ]}
                  >
                    <LinearGradient
                      colors={theme.gradientColors}
                      style={styles.presetThemeGradient}
                    >
                      {theme.imageUri ? (
                        <Image source={{ uri: theme.imageUri }} style={styles.presetThemeThumb} />
                      ) : (
                        <MaterialIcons name="palette" size={28} color="#FFFFFF" />
                      )}
                      <Text style={styles.presetThemeName} numberOfLines={1}>
                        {theme.name}
                      </Text>
                      {activeThemeId === theme.id && !customBgUri && (
                        <View style={styles.activeCheckBadge}>
                          <MaterialIcons name="check" size={14} color="#FFFFFF" />
                        </View>
                      )}
                    </LinearGradient>
                  </Pressable>
                ))}
              </ScrollView>
              <Text style={styles.presetsLabel}>شكل كروما النبض أثناء التشغيل:</Text>
              <View style={styles.chromaChoiceRow}>{([{ id: "halo", label: "هالة", icon: "blur-on" }, { id: "bars", label: "أعمدة", icon: "equalizer" }, { id: "rings", label: "حلقات", icon: "radio-button-unchecked" }] as const).map((choice) => <Pressable key={choice.id} onPress={() => { setChromaShape(choice.id); void saveChromaShape(choice.id); }} style={[styles.chromaChoice, chromaShape === choice.id && styles.chromaChoiceActive]}><MaterialIcons name={choice.icon as keyof typeof MaterialIcons.glyphMap} size={20} color={chromaShape === choice.id ? "#050505" : "#00F2FE"} /><Text style={[styles.chromaChoiceText, chromaShape === choice.id && styles.chromaChoiceTextActive]}>{choice.label}</Text></Pressable>)}</View>

              {customBgUri && (
                <Pressable
                  onPress={() => void handleSelectPresetTheme("anime-violet")}
                  style={styles.resetThemeButton}
                >
                  <MaterialIcons name="restart-alt" size={18} color="#FF5252" />
                  <Text style={styles.resetThemeText}>إلغاء الصورة المخصصة والعودة للافتراضي</Text>
                </Pressable>
              )}
            </View>
          </Pressable>
        </Modal>

        {/* Add to Playlist Modal */}
        <Modal
          visible={playlistModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPlaylistModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setPlaylistModalVisible(false)}>
            <View style={styles.dialogCard} onStartShouldSetResponder={() => true}>
              <Text style={styles.dialogTitle}>إضافة إلى قائمة التشغيل</Text>

              {/* Create New Playlist Input */}
              <View style={styles.newPlaylistRow}>
                <TextInput
                  value={newPlaylistName}
                  onChangeText={setNewPlaylistName}
                  placeholder="اسم قائمة تشغيل جديدة..."
                  placeholderTextColor="#8E8E93"
                  style={styles.newPlaylistInput}
                />
                <Pressable
                  onPress={() => void handleCreateNewPlaylist()}
                  style={styles.newPlaylistAddBtn}
                >
                  <MaterialIcons name="add" size={22} color="#FFFFFF" />
                </Pressable>
              </View>

              {/* Playlists List */}
              <ScrollView style={styles.playlistsScrollView}>
                {playlists.length > 0 ? (
                  playlists.map((playlist) => (
                    <Pressable
                      key={playlist.id}
                      onPress={() => void handleAddToPlaylist(playlist.id)}
                      style={styles.playlistItem}
                    >
                      <MaterialIcons name="queue-music" size={24} color="#E91E63" />
                      <Text style={styles.playlistItemName}>{playlist.name}</Text>
                    </Pressable>
                  ))
                ) : (
                  <Text style={styles.noPlaylistsText}>لا توجد قوائم تشغيل. اكتب اسماً وأنشئ واحدة الآن!</Text>
                )}
              </ScrollView>

              <Pressable onPress={() => setPlaylistModalVisible(false)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancelText}>إلغاء</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>

        {/* Full-Screen Synced Lyrics Modal */}
        <Modal
          visible={fullLyricsModalVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setFullLyricsModalVisible(false)}
        >
          <View style={styles.fullLyricsBackdrop}>
            <View style={styles.fullLyricsSheet}>
              <View style={styles.fullLyricsHeader}>
                <View style={styles.fullLyricsHeaderCopy}>
                  <Text numberOfLines={1} style={styles.fullLyricsTitle}>{currentItem.title}</Text>
                  <Text style={styles.fullLyricsSubtitle}>
                    {hasAnyLyrics
                      ? `${getLyricsSourceLabel(lyricsSource, syncedLyrics.length > 0)} · ${syncedLyrics.length || plainLyricsLines.length} سطر`
                      : "لا توجد كلمات محفوظة لهذا المقطع"}
                  </Text>
                </View>
                <Pressable onPress={() => setFullLyricsModalVisible(false)} style={styles.fullLyricsClose} accessibilityLabel="إغلاق الكلمات">
                  <MaterialIcons name="close" size={22} color="#FFFFFF" />
                </Pressable>
              </View>

              <ScrollView
                ref={modalLyricsScrollRef}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.fullLyricsScroll}
              >
                {lyricsLoading ? (
                  <Text style={styles.fullLyricsEmptyText}>جارٍ قراءة الكلمات من الملف أو المجلد...</Text>
                ) : syncedLyrics.length > 0 ? (
                  syncedLyrics.map((line, index) => {
                    const isActive = index === activeSyncedLyric;
                    return (
                      <Pressable
                        key={`full-${line.time}-${index}`}
                        onPress={() => void seekTo(line.time)}
                        style={[styles.fullLyricLineRow, isActive && styles.fullLyricLineRowActive]}
                      >
                        <Text style={[styles.fullLyricLineText, isActive && styles.fullLyricLineTextActive]}>
                          {line.text}
                        </Text>
                        <Text style={[styles.fullLyricTimestamp, isActive && styles.fullLyricTimestampActive]}>
                          {formatDuration(line.time)}
                        </Text>
                      </Pressable>
                    );
                  })
                ) : plainLyricsLines.length > 0 ? (
                  plainLyricsLines.map((line, index) => (
                    <Text key={`full-plain-${index}`} style={styles.fullLyricPlainText}>
                      {line}
                    </Text>
                  ))
                ) : (
                  <View style={styles.fullLyricsEmptyWrap}>
                    <MaterialIcons name="lyrics" size={44} color="#00F2FE" />
                    <Text style={styles.fullLyricsEmptyText}>
                      ضع ملف كلمات بنفس اسم الأغنية بصيغة .lrc في نفس المجلد ليظهر تلقائياً، أو استورده/اكتبه الآن:
                    </Text>
                  </View>
                )}
              </ScrollView>

              <View style={styles.fullLyricsActions}>
                <Pressable onPress={() => void handleImportLyricsFile()} style={styles.fullLyricsActionBtn}>
                  <MaterialIcons name="file-open" size={18} color="#06101A" />
                  <Text style={styles.fullLyricsActionBtnText}>استيراد .lrc / .txt</Text>
                </Pressable>
                <Pressable
                  onPress={() => {
                    setEditedLyrics(resolvedLyricsRaw || currentItem.lyrics || "");
                    setFullLyricsModalVisible(false);
                    setLyricsModalVisible(true);
                  }}
                  style={[styles.fullLyricsActionBtn, styles.fullLyricsActionBtnSecondary]}
                >
                  <MaterialIcons name="edit" size={18} color="#FFFFFF" />
                  <Text style={[styles.fullLyricsActionBtnText, { color: "#FFFFFF" }]}>تحرير الكلمات</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>

        {/* Edit Lyrics Modal */}
        <Modal
          visible={lyricsModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setLyricsModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setLyricsModalVisible(false)}>
            <View style={styles.dialogCard} onStartShouldSetResponder={() => true}>
              <Text style={styles.dialogTitle}>تحرير كلمات الأغنية</Text>
              <TextInput
                value={editedLyrics}
                onChangeText={setEditedLyrics}
                placeholder="ألصق أو اكتب كلمات الأغنية هنا..."
                placeholderTextColor="#8E8E93"
                multiline
                style={styles.lyricsTextInput}
              />
              <View style={styles.dialogActionRow}>
                <Pressable onPress={() => setLyricsModalVisible(false)} style={styles.dialogBtnCancel}>
                  <Text style={styles.dialogBtnCancelText}>إلغاء</Text>
                </Pressable>
                <Pressable onPress={() => void handleSaveLyrics()} style={styles.dialogBtnSave}>
                  <Text style={styles.dialogBtnSaveText}>حفظ الكلمات</Text>
                </Pressable>
              </View>
            </View>
          </Pressable>
        </Modal>

        {/* Track Properties Modal */}
        <Modal
          visible={propertiesModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setPropertiesModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setPropertiesModalVisible(false)}>
            <View style={styles.dialogCard} onStartShouldSetResponder={() => true}>
              <View style={styles.propertiesHead}>
                <MaterialIcons name="info-outline" size={26} color="#00BCD4" />
                <Text style={styles.dialogTitle}>خصائص الملف الصوتي</Text>
              </View>

              <View style={styles.propRow}>
                <Text style={styles.propLabel}>العنوان:</Text>
                <Text style={styles.propValue} numberOfLines={1}>{currentItem.title || "غير معروف"}</Text>
              </View>
              <View style={styles.propRow}>
                <Text style={styles.propLabel}>الفنان:</Text>
                <Text style={styles.propValue} numberOfLines={1}>{currentItem.artist || "فنان غير معروف"}</Text>
              </View>
              <View style={styles.propRow}>
                <Text style={styles.propLabel}>الألبوم:</Text>
                <Text style={styles.propValue} numberOfLines={1}>{currentItem.album || "المكتبة الموسيقية"}</Text>
              </View>
              <View style={styles.propRow}>
                <Text style={styles.propLabel}>المدة:</Text>
                <Text style={styles.propValue}>{formatDuration(duration)}</Text>
              </View>
              <View style={styles.propRow}>
                <Text style={styles.propLabel}>الحجم:</Text>
                <Text style={styles.propValue}>{fileDetails.sizeStr}</Text>
              </View>
              <View style={styles.propRow}>
                <Text style={styles.propLabel}>المسار:</Text>
                <Text style={[styles.propValue, styles.propPath]} numberOfLines={2}>{fileDetails.path}</Text>
              </View>

              <Pressable onPress={() => setPropertiesModalVisible(false)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancelText}>إغلاق</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>

        {/* Sleep Timer Modal */}
        <Modal
          visible={sleepModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setSleepModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setSleepModalVisible(false)}>
            <View style={styles.dialogCard} onStartShouldSetResponder={() => true}>
              <Text style={styles.dialogTitle}>مؤقت النوم</Text>
              <Text style={styles.sleepDialogDesc}>
                {sleepTimer !== null
                  ? `مؤقت النوم نشط: سيتوقف التشغيل بعد ${sleepTimer} دقيقة.`
                  : "حدد مدة الإيقاف التلقائي للمشغل:"}
              </Text>

              <View style={styles.sleepOptionsGrid}>
                {[5, 15, 30, 45, 60].map((minutes) => (
                  <Pressable
                    key={minutes}
                    onPress={() => {
                      setSleepTimer(minutes);
                      setSleepModalVisible(false);
                      Alert.alert("مؤقت النوم", `تم ضبط مؤقت النوم على ${minutes} دقيقة.`);
                    }}
                    style={[
                      styles.sleepButton,
                      sleepTimer === minutes && styles.sleepButtonActive,
                    ]}
                  >
                    <Text style={[styles.sleepButtonText, sleepTimer === minutes && styles.sleepButtonTextActive]}>
                      {minutes} دقيقة
                    </Text>
                  </Pressable>
                ))}
              </View>

              {sleepTimer !== null && (
                <Pressable
                  onPress={() => {
                    setSleepTimer(null);
                    if (sleepTimerRef.current) clearTimeout(sleepTimerRef.current);
                    setSleepModalVisible(false);
                    Alert.alert("مؤقت النوم", "تم إلغاء مؤقت النوم.");
                  }}
                  style={styles.cancelSleepBtn}
                >
                  <Text style={styles.cancelSleepBtnText}>إلغاء المؤقت</Text>
                </Pressable>
              )}

              <Pressable onPress={() => setSleepModalVisible(false)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancelText}>إغلاق</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>

        {/* Playback Speed Modal */}
        <Modal
          visible={speedModalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setSpeedModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setSpeedModalVisible(false)}>
            <View style={styles.dialogCard} onStartShouldSetResponder={() => true}>
              <Text style={styles.dialogTitle}>سرعة تشغيل الصوت ({speed}×)</Text>
              <View style={styles.sleepOptionsGrid}>
                {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5].map((rate) => (
                  <Pressable
                    key={rate}
                    onPress={() => {
                      setSpeed(rate);
                      setSpeedModalVisible(false);
                    }}
                    style={[styles.sleepButton, speed === rate && styles.sleepButtonActive]}
                  >
                    <Text style={[styles.sleepButtonText, speed === rate && styles.sleepButtonTextActive]}>
                      {rate}×
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => setSpeedModalVisible(false)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancelText}>إغلاق</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>

        {/* Active Queue Modal */}
        <Modal
          visible={queueModalVisible}
          transparent
          animationType="slide"
          onRequestClose={() => setQueueModalVisible(false)}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setQueueModalVisible(false)}>
            <View style={[styles.dialogCard, { maxHeight: "75%", width: "92%" }]} onStartShouldSetResponder={() => true}>
              <View style={styles.propertiesHead}>
                <MaterialIcons name="queue-music" size={24} color="#00F2FE" />
                <Text style={styles.dialogTitle}>قائمة التشغيل الحالية ({playbackQueue.length})</Text>
              </View>
              <ScrollView style={{ maxHeight: 340 }} showsVerticalScrollIndicator={false}>
                {playbackQueue.map((track, idx) => {
                  const active = track.id === currentItem.id || track.uri === currentItem.uri;
                  return (
                    <Pressable
                      key={`${track.id}-${idx}`}
                      onPress={() => {
                        setQueueModalVisible(false);
                        void playItem(track, playbackQueue);
                      }}
                      style={[styles.queueRow, active && styles.queueRowActive]}
                    >
                      <Text style={styles.queueDuration}>{formatDuration(track.duration)}</Text>
                      <View style={{ flex: 1, alignItems: "flex-end" }}>
                        <Text numberOfLines={1} style={[styles.queueTitle, active && { color: "#00F2FE" }]}>
                          {track.title}
                        </Text>
                        <Text numberOfLines={1} style={styles.queueArtist}>
                          {track.artist || "فنان غير معروف"}
                        </Text>
                      </View>
                      <MaterialIcons
                        name={active ? "graphic-eq" : "music-note"}
                        size={20}
                        color={active ? "#00F2FE" : "#9FAAB8"}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
              <Pressable onPress={() => setQueueModalVisible(false)} style={styles.dialogCancelButton}>
                <Text style={styles.dialogCancelText}>إغلاق</Text>
              </Pressable>
            </View>
          </Pressable>
        </Modal>
      </View>
    </ScreenContainer>
  );
}

/**
 * Single Row for the Floating White Popup Menu (Exact layout from user screenshot)
 */
function PopupMenuItem({
  label,
  iconName,
  iconColor,
  isLast = false,
  onPress,
}: {
  label: string;
  iconName: keyof typeof MaterialIcons.glyphMap;
  iconColor: string;
  isLast?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.popupMenuItem,
        !isLast && styles.popupMenuItemBorder,
        pressed && styles.popupMenuItemPressed,
      ]}
    >
      <Text style={styles.popupMenuItemLabel}>{label}</Text>
      <View style={[styles.popupMenuIconCircle, { borderColor: `${iconColor}66` }]}>
        <MaterialIcons name={iconName} size={20} color={iconColor} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#0F031C",
  },
  centerContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    backgroundColor: "#0B1119",
  },
  errorText: {
    color: "#FFFFFF",
    fontSize: 16,
    marginBottom: 16,
    textAlign: "center",
  },
  backButton: {
    backgroundColor: "#2EC5FF",
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
  },
  backButtonText: {
    color: "#06101A",
    fontWeight: "bold",
  },

  // Top Header Bar
  topHeader: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    zIndex: 10,
  },
  headerLeftIcons: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  topIconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  pressedIcon: {
    opacity: 0.6,
  },

  // Floating White Popup Menu (Exact styling from screenshot)
  popupOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    paddingTop: 54,
    paddingLeft: 14,
  },
  popupCard: {
    width: 250,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    overflow: "hidden",
    elevation: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  popupMenuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: "#FFFFFF",
  },
  popupMenuItemBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#E0E0E0",
  },
  popupMenuItemPressed: {
    backgroundColor: "#F5F5F5",
  },
  popupMenuItemLabel: {
    color: "#212121",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "right",
    flex: 1,
    marginRight: 12,
  },
  popupMenuIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#FFFFFF",
  },

  // Main Body
  body: {
    flex: 1,
    justifyContent: "space-between",
    paddingBottom: 46, // Raised upwards comfortably from the bottom edge
  },

  // Circular Vinyl / Disc Artwork
  discSection: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 10,
  },
  chromaPulse: { position: "absolute", width: 246, height: 246, borderRadius: 123, borderWidth: 4, borderColor: "#00F2FE", backgroundColor: "rgba(0,242,254,0.08)" },
  chromaBars: { width: 260, height: 210, borderRadius: 24, borderWidth: 0, backgroundColor: "rgba(233,30,99,0.16)" },
  chromaRings: { width: 270, height: 270, borderRadius: 135, borderWidth: 9, borderColor: "#E91E63", backgroundColor: "transparent" },
  circularDiscWrapper: {
    width: 260,
    height: 260,
    borderRadius: 130,
    overflow: "hidden",
    elevation: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 14,
    backgroundColor: "#160728",
    borderWidth: 3,
    borderColor: "rgba(255, 255, 255, 0.15)",
  },
  circularDiscImage: {
    width: "100%",
    height: "100%",
  },
  circularDiscFallback: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1C0D30",
  },
  circularDiscRingOuter: {
    position: "absolute",
    width: 200,
    height: 200,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.12)",
  },
  circularDiscRingInner: {
    position: "absolute",
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.08)",
  },
  lyricsDiscContainer: {
    flex: 1,
    padding: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(20, 5, 35, 0.95)",
  },
  lyricsDiscTitle: {
    color: "#00F2FE",
    fontSize: 14,
    fontWeight: "bold",
    marginBottom: 8,
  },
  lyricsScrollContent: {
    paddingVertical: 10,
  },
  lyricsBodyText: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
  },
  lyricsActiveLine: { color: "#00F2FE", fontSize: 20, fontWeight: "900", textShadowColor: "rgba(0,242,254,0.55)", textShadowRadius: 10 },
  chromaChoiceRow: { flexDirection: "row-reverse", gap: 8, paddingHorizontal: 18, marginBottom: 12 },
  chromaChoice: { minHeight: 42, flex: 1, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.08)", alignItems: "center", justifyContent: "center", gap: 4 },
  chromaChoiceActive: { backgroundColor: "#00F2FE" },
  chromaChoiceText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  chromaChoiceTextActive: { color: "#050505" },
  lyricsBackHint: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 11,
    marginTop: 6,
  },

  // Sub-disc action row: Lyrics & Change Cover
  discButtonsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    marginTop: 16,
  },
  lyricsPillButton: {
    paddingVertical: 7,
    paddingHorizontal: 18,
    borderRadius: 20,
    backgroundColor: "rgba(42, 18, 68, 0.75)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  lyricsPillText: {
    color: "#E2D9F3",
    fontSize: 13,
    fontWeight: "600",
  },
  changeCoverBadgeButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: "rgba(0, 242, 254, 0.12)",
    borderWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.35)",
  },
  changeCoverBadgeText: {
    color: "#00F2FE",
    fontSize: 13,
    fontWeight: "600",
  },

  // Track Info Row
  metaContainer: {
    paddingHorizontal: 22,
    marginTop: 10,
    marginBottom: 8,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  quickActionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  metaCenter: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 12,
  },
  songTitle: {
    color: "#FFFFFF",
    fontSize: 22,
    fontWeight: "bold",
    textAlign: "center",
    marginBottom: 4,
    letterSpacing: 0.3,
  },
  developerSignature: {
    color: "#D1C4E9",
    fontSize: 15,
    fontWeight: "bold",
    textAlign: "center",
    textShadowColor: "rgba(0, 0, 0, 0.8)",
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },

  // Scrubber & Progress Bar
  progressSection: {
    paddingHorizontal: 20,
    marginVertical: 12,
  },
  timeRow: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  timeText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontFamily: "monospace",
    fontWeight: "500",
    minWidth: 46,
    textAlign: "center",
  },
  progressTouch: {
    flex: 1,
    height: 44,
    justifyContent: "center",
    position: "relative",
    direction: "ltr",
  },
  progressTrack: {
    height: 5,
    backgroundColor: "rgba(255, 255, 255, 0.28)",
    borderRadius: 3,
    position: "relative",
    direction: "ltr",
  },
  progressFill: {
    position: "absolute",
    right: 0,
    height: "100%",
    backgroundColor: "#00F2FE",
    borderRadius: 3,
  },
  progressThumb: {
    position: "absolute",
    top: -6.5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "#00F2FE",
    marginRight: -9,
    elevation: 6,
    shadowColor: "#00F2FE",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.8,
    shadowRadius: 4,
    borderWidth: 2,
    borderColor: "#FFFFFF",
  },
  progressThumbActive: {
    top: -9.5,
    width: 24,
    height: 24,
    borderRadius: 12,
    marginRight: -12,
    borderWidth: 3,
    borderColor: "#FFFFFF",
    elevation: 8,
    backgroundColor: "#00F2FE",
  },
  volumeToastBoost: { backgroundColor: "rgba(35, 20, 5, 0.95)", borderColor: "#F59E0B" },
  volumeToastTextBoost: { color: "#FBBF24", fontWeight: "900" },
  volumeToast: {
    position: "absolute",
    top: 8,
    zIndex: 20,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: "rgba(10, 5, 22, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.45)",
  },
  volumeToastText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
  },
  scrubbingTooltip: {
    position: "absolute",
    top: -34,
    marginRight: -24,
    backgroundColor: "rgba(0, 242, 254, 0.95)",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
  },
  scrubbingTooltipText: {
    color: "#08111F",
    fontSize: 11,
    fontWeight: "900",
  },

  // Bottom Playback Controls Row (Exact sequence from screenshot)
  playbackControlsRow: {
    flexDirection: "row",
    direction: "ltr",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 16, // Lifted higher from the bottom edge
  },
  controlSmallButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  controlButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  playPauseRoundButton: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "#E91E63", // Hot Pink / Magenta from screenshot
    alignItems: "center",
    justifyContent: "center",
    elevation: 8,
    shadowColor: "#E91E63",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 8,
  },

  // Modals & Bottom Sheets
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.7)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  themeSheet: {
    width: "100%",
    maxWidth: 420,
    backgroundColor: "#1B0D2E",
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 18,
  },
  sheetTitle: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "bold",
  },
  pickCustomImageButton: {
    borderRadius: 16,
    overflow: "hidden",
    marginBottom: 20,
  },
  pickCustomGradient: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    gap: 14,
  },
  pickCustomTextWrap: {
    flex: 1,
  },
  pickCustomTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "bold",
  },
  pickCustomSubtitle: {
    color: "rgba(255,255,255,0.8)",
    fontSize: 12,
    marginTop: 2,
  },
  presetsLabel: {
    color: "#E2D9F3",
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 12,
    textAlign: "right",
  },
  presetsScroll: {
    marginBottom: 16,
  },
  presetThemeCard: {
    width: 100,
    height: 120,
    borderRadius: 14,
    overflow: "hidden",
    marginRight: 12,
    borderWidth: 2,
    borderColor: "transparent",
  },
  presetThemeActive: {
    borderColor: "#00F2FE",
  },
  presetThemeGradient: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 8,
  },
  presetThemeThumb: {
    width: 54,
    height: 54,
    borderRadius: 27,
    marginBottom: 8,
  },
  presetThemeName: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  activeCheckBadge: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#00F2FE",
    alignItems: "center",
    justifyContent: "center",
  },
  resetThemeButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 10,
  },
  resetThemeText: {
    color: "#FF5252",
    fontSize: 13,
  },

  // General Dialog Card
  dialogCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#1A1028",
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  dialogTitle: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "bold",
    textAlign: "center",
    marginBottom: 16,
  },
  newPlaylistRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 14,
  },
  newPlaylistInput: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    paddingHorizontal: 12,
    color: "#FFFFFF",
    fontSize: 14,
    textAlign: "right",
  },
  newPlaylistAddBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    backgroundColor: "#E91E63",
    alignItems: "center",
    justifyContent: "center",
  },
  playlistsScrollView: {
    maxHeight: 200,
    marginBottom: 14,
  },
  playlistItem: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255, 255, 255, 0.1)",
  },
  playlistItemName: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "500",
  },
  noPlaylistsText: {
    color: "#A098B2",
    fontSize: 13,
    textAlign: "center",
    paddingVertical: 16,
  },
  dialogCancelButton: {
    alignItems: "center",
    paddingVertical: 10,
  },
  dialogCancelText: {
    color: "#A098B2",
    fontSize: 15,
  },

  // Lyrics Input
  lyricsPillButtonActive: {
    backgroundColor: "rgba(0, 242, 254, 0.16)",
    borderColor: "rgba(0, 242, 254, 0.55)",
  },
  lyricsPillTextActive: {
    color: "#00F2FE",
    fontWeight: "800",
  },
  liveLyricStrip: {
    marginHorizontal: 20,
    marginTop: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: "rgba(18, 10, 34, 0.78)",
    borderWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.28)",
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
  },
  liveLyricTextWrap: {
    flex: 1,
    alignItems: "center",
  },
  liveLyricCurrent: {
    color: "#00F2FE",
    fontSize: 13.5,
    fontWeight: "800",
    textAlign: "center",
  },
  liveLyricNext: {
    color: "rgba(255,255,255,0.52)",
    fontSize: 11.5,
    marginTop: 2,
    textAlign: "center",
  },
  fullLyricsBackdrop: {
    flex: 1,
    backgroundColor: "rgba(4, 4, 12, 0.92)",
    justifyContent: "flex-end",
  },
  fullLyricsSheet: {
    height: "84%",
    backgroundColor: "#0E091B",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.3)",
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 22,
  },
  fullLyricsHeader: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
  },
  fullLyricsHeaderCopy: {
    flex: 1,
    alignItems: "flex-end",
  },
  fullLyricsTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "900",
  },
  fullLyricsSubtitle: {
    color: "#00F2FE",
    fontSize: 11.5,
    marginTop: 2,
    fontWeight: "700",
  },
  fullLyricsClose: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.09)",
  },
  fullLyricsScroll: {
    paddingVertical: 18,
    gap: 6,
  },
  fullLyricLineRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
  },
  fullLyricLineRowActive: {
    backgroundColor: "rgba(0, 242, 254, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(0, 242, 254, 0.45)",
  },
  fullLyricLineText: {
    flex: 1,
    color: "rgba(255,255,255,0.68)",
    fontSize: 15,
    lineHeight: 24,
    textAlign: "right",
    fontWeight: "600",
  },
  fullLyricLineTextActive: {
    color: "#00F2FE",
    fontSize: 18,
    fontWeight: "900",
  },
  fullLyricTimestamp: {
    color: "rgba(255,255,255,0.36)",
    fontSize: 11,
    fontWeight: "700",
  },
  fullLyricTimestampActive: {
    color: "#00F2FE",
  },
  fullLyricPlainText: {
    color: "#FFFFFF",
    fontSize: 16,
    lineHeight: 28,
    textAlign: "center",
    paddingVertical: 4,
  },
  fullLyricsEmptyWrap: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 48,
    gap: 12,
    paddingHorizontal: 20,
  },
  fullLyricsEmptyText: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
  },
  fullLyricsActions: {
    flexDirection: "row-reverse",
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.08)",
  },
  fullLyricsActionBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#00F2FE",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  fullLyricsActionBtnSecondary: {
    backgroundColor: "rgba(255,255,255,0.12)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
  },
  fullLyricsActionBtnText: {
    color: "#06101A",
    fontSize: 13,
    fontWeight: "900",
  },
  lyricsTextInput: {
    minHeight: 140,
    maxHeight: 220,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    padding: 12,
    color: "#FFFFFF",
    fontSize: 14,
    textAlign: "right",
    textAlignVertical: "top",
    marginBottom: 16,
  },
  dialogActionRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
  },
  dialogBtnCancel: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
  },
  dialogBtnCancelText: {
    color: "#A098B2",
    fontSize: 14,
  },
  dialogBtnSave: {
    backgroundColor: "#E91E63",
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: 10,
  },
  dialogBtnSaveText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "bold",
  },

  // Properties Dialog
  propertiesHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginBottom: 16,
  },
  propRow: {
    flexDirection: "row-reverse",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255, 255, 255, 0.08)",
  },
  propLabel: {
    color: "#A098B2",
    fontSize: 13,
    fontWeight: "500",
  },
  propValue: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
    flex: 1,
    textAlign: "left",
    marginLeft: 8,
  },
  propPath: {
    fontSize: 11,
    color: "#00BCD4",
  },

  // Sleep Timer Dialog
  sleepDialogDesc: {
    color: "#D1C4E9",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 16,
  },
  sleepOptionsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    justifyContent: "center",
    marginBottom: 16,
  },
  sleepButton: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.1)",
  },
  sleepButtonActive: {
    backgroundColor: "#E91E63",
    borderColor: "#E91E63",
  },
  sleepButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "500",
  },
  sleepButtonTextActive: {
    color: "#FFFFFF",
    fontWeight: "bold",
  },
  cancelSleepBtn: {
    alignItems: "center",
    paddingVertical: 10,
    marginBottom: 8,
  },
  cancelSleepBtnText: {
    color: "#FF5252",
    fontSize: 14,
  },
  proStrip: {
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    marginHorizontal: 18,
    marginBottom: 10,
  },
  proChip: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: "rgba(10, 22, 38, 0.72)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.14)",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  proChipActive: {
    backgroundColor: "#00F2FE",
    borderColor: "#00F2FE",
  },
  proChipBoost: {
    backgroundColor: "#F59E0B",
    borderColor: "#F59E0B",
  },
  proChipText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  proChipTextActive: {
    color: "#06101A",
    fontWeight: "900",
  },
  queueRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.07)",
  },
  queueRowActive: {
    backgroundColor: "rgba(0, 242, 254, 0.12)",
  },
  queueTitle: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
    textAlign: "right",
  },
  queueArtist: {
    color: "#A098B2",
    fontSize: 11,
    textAlign: "right",
  },
  queueDuration: {
    color: "#A098B2",
    fontSize: 11,
  },
});
