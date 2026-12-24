import { AudioPlayer, createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, Platform } from "react-native";
import { useVideoPlayer, type VideoPlayer } from "expo-video";

import { savePlaybackMemory } from "@/lib/playback-memory";
import { loadVideoSettings } from "@/lib/video-settings";
import { loadEqualizerSettings } from "@/lib/equalizer-storage";
import { resolveMediaSessionPolicy } from "@/lib/media-session-policy";
import { applyNativeAudioEffects } from "@/lib/native-audio-controls";
import { useLibrary } from "@/lib/library-context";
import { buildPlaybackQueue, nextQueueItem, previousQueueItem } from "@/lib/playback-queue";
import type { MediaItem } from "@/types/media";

export type RepeatMode = "off" | "one" | "all";

type PlayerContextValue = {
  currentItem: MediaItem | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  speed: number;
  repeatMode: RepeatMode;
  shuffle: boolean;
  playbackQueue: MediaItem[];
  playItem: (item: MediaItem, queue?: MediaItem[]) => Promise<void>;
  setCurrentItem: (item: MediaItem | null) => void;
  togglePlayback: () => void;
  seekTo: (seconds: number) => Promise<void>;
  skipBy: (seconds: number) => Promise<void>;
  playNext: (wrap?: boolean) => Promise<boolean>;
  playPrevious: () => Promise<boolean>;
  setSpeed: (speed: number) => void;
  toggleRepeat: () => void;
  toggleShuffle: () => void;
  stop: () => void;
  dismissMediaSession: () => void;
  videoPlayer: VideoPlayer;
  videoBackgroundUri: string | null;
  miniPlayerVisible: boolean;
  miniPlayerHidden: boolean;
  showMiniPlayer: () => void;
  hideMiniPlayer: () => void;
  restoreMiniPlayer: () => void;
  dismissMiniPlayer: () => void;
};

const PlayerContext = createContext<PlayerContextValue | null>(null);

const lockScreenOptions = {
  // نثبت التخطيط الأساسي بثلاثة أزرار حتى لا تخفي Android السابق/التالي
  // عندما تحدد مساحة الإشعار أو شاشة القفل عدد الأزرار المعروضة.
  showSeekBackward: false,
  showSeekForward: false,
  showSkipPrevious: true,
  showSkipNext: true,
};

function getLockScreenMetadata(item: MediaItem) {
  return {
    title: item.title,
    artist: item.artist || "REMO PLAYER",
    albumTitle: item.album || "REMO PLAYER",
  };
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { items } = useLibrary();
  const playerRef = useRef<AudioPlayer | null>(null);
  const statusSubscriptionRef = useRef<{ remove: () => void } | null>(null);
  const [currentItem, setCurrentItem] = useState<MediaItem | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeedState] = useState(1);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [shuffle, setShuffle] = useState(false);
  const [playbackQueue, setPlaybackQueue] = useState<MediaItem[]>([]);
  const [videoBackgroundUri, setVideoBackgroundUri] = useState<string | null>(null);
  const [miniPlayerVisible, setMiniPlayerVisible] = useState(false);
  const [miniPlayerHidden, setMiniPlayerHidden] = useState(false);
  const videoPlayer = useVideoPlayer(null, (player) => {
    // يجب تجهيز مشغل الفيديو لجلسة الخلفية منذ إنشائه؛ تفعيله بعد قفل الشاشة
    // قد يكون متأخراً على بعض إصدارات Android فيتوقف التشغيل فجأة.
    player.staysActiveInBackground = true;
    player.showNowPlayingNotification = true;
    player.audioMixingMode = "duckOthers";
    player.preservesPitch = true;
    player.timeUpdateEventInterval = 0.1;
  });
  const repeatModeRef = useRef<RepeatMode>("off");
  const autoAdvanceRef = useRef<(wrap: boolean) => Promise<boolean>>(async () => false);
  const remoteQueueActionRef = useRef<(action: "next" | "previous") => void>(() => undefined);
  const queueTransitionInFlightRef = useRef(false);
  const isAutoAdvancingRef = useRef(false);
  const playRequestSerialRef = useRef(0);
  const currentItemRef = useRef<MediaItem | null>(null);
  const lastSnapshotSecondRef = useRef(0);

  useEffect(() => {
    currentItemRef.current = currentItem;
  }, [currentItem, videoPlayer]);

  useEffect(() => {
    const subscription = videoPlayer.addListener("playToEnd", () => {
      const item = currentItemRef.current;
      if (item?.mediaType !== "video" || repeatModeRef.current === "one" || isAutoAdvancingRef.current) return;
      isAutoAdvancingRef.current = true;
      void autoAdvanceRef.current(repeatModeRef.current === "all")
        .then((advanced) => { if (!advanced) setIsPlaying(false); })
        .finally(() => { isAutoAdvancingRef.current = false; });
    });
    return () => subscription.remove();
  }, [videoPlayer]);

  useEffect(() => {
    repeatModeRef.current = repeatMode;
  }, [repeatMode]);

  useEffect(() => {
    void loadVideoSettings();
    return () => {
      statusSubscriptionRef.current?.remove();
      playerRef.current?.remove();
    };
  }, []);

  const prepareAudioSession = useCallback(async (allowBackground = true) => {
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: "doNotMix",
        shouldPlayInBackground: Platform.OS !== "web" && allowBackground,
        shouldRouteThroughEarpiece: false,
      });
    } catch (error) {
      console.warn("تعذر تهيئة جلسة الصوت", error);
    }
  }, []);

  const releaseVideoPlayer = useCallback(() => {
    setVideoBackgroundUri(null);
    try {
      videoPlayer.pause();
      videoPlayer.replace(null);
    } catch {
      // The native player may already be releasing.
    }
  }, [videoPlayer]);
  const releaseAudioPlayer = useCallback(() => {
    const player = playerRef.current;
    statusSubscriptionRef.current?.remove();
    statusSubscriptionRef.current = null;
    playerRef.current = null;
    try {
      // جلسة شاشة القفل تخص الموسيقى فقط. يجب إخلاؤها قبل تشغيل أي فيديو.
      player?.clearLockScreenControls();
      player?.pause();
      player?.remove();
    } catch (error) {
      console.warn("تعذر تحرير مشغل الصوت", error);
    }
  }, []);

  const attachStatusListener = useCallback((player: AudioPlayer) => {
    statusSubscriptionRef.current?.remove();
    const statusSubscription = player.addListener("playbackStatusUpdate", (status) => {
      setIsPlaying(status.playing);
      setCurrentTime(status.currentTime || 0);
      setDuration(status.duration || 0);
      const item = currentItemRef.current;
      const roundedSecond = Math.floor(status.currentTime || 0);
      if (item?.mediaType === "audio" && roundedSecond >= 4 && roundedSecond - lastSnapshotSecondRef.current >= 4) {
        lastSnapshotSecondRef.current = roundedSecond;
        void savePlaybackMemory({ itemId: item.id, position: status.currentTime || 0, updatedAt: Date.now() });
      }
      const reachedEnd = Boolean(status.duration && status.currentTime >= Math.max(0, status.duration - 0.15));
      if ((status.didJustFinish || reachedEnd) && !player.loop) {
        const shouldWrap = repeatModeRef.current === "all";
        if (isAutoAdvancingRef.current) return;
        isAutoAdvancingRef.current = true;
        void autoAdvanceRef.current(shouldWrap).then((advanced) => {
          if (!advanced) setIsPlaying(false);
        }).finally(() => { isAutoAdvancingRef.current = false; });
      }
    });
    const nativeControlPlayer = player as unknown as {
      addListener: (event: string, listener: (event: { action?: string }) => void) => { remove: () => void };
    };
    const controlSubscription = nativeControlPlayer.addListener("mediaControlAction", ({ action }) => {
      if (action === "next" || action === "previous") remoteQueueActionRef.current(action);
    });
    statusSubscriptionRef.current = {
      remove: () => {
        statusSubscription.remove();
        controlSubscription.remove();
      },
    };
  }, []);

  const playItem = useCallback(async (item: MediaItem, sourceQueue?: MediaItem[]) => {
    const requestSerial = ++playRequestSerialRef.current;
    const queue = buildPlaybackQueue(item, sourceQueue, items);
    currentItemRef.current = item;
    setCurrentItem(item);
    setPlaybackQueue(queue);
    setMiniPlayerVisible(false);
    setCurrentTime(0);
    setDuration(item.duration);

    if (item.mediaType === "video") {
      try {
        releaseAudioPlayer();
        setVideoBackgroundUri(null);
        setIsPlaying(true);
        // خيار المستخدم يقرر الإيقاف عند انتقال التطبيق للخلفية، لكن جلسة
        // الصوت نفسها يجب أن تبقى مهيأة بدون حجب الانتقال الفوري لشاشة الفيديو.
        void prepareAudioSession(true);
      } catch {
        Alert.alert("تعذّر تشغيل الفيديو", "تحقق من أن الفيديو ما زال متاحاً على جهازك ثم حاول مرة أخرى.");
      }
      return;
    }

    try {
      const audioSession = resolveMediaSessionPolicy("audio");
      releaseVideoPlayer();
      const sessionPromise = prepareAudioSession(audioSession.allowBackgroundPlayback);
      let player = playerRef.current;
      const isNewPlayer = !player;
      if (!player) {
        player = createAudioPlayer({ uri: item.uri }, { updateInterval: 100, keepAudioSessionActive: true });
        playerRef.current = player;
        attachStatusListener(player);
      } else {
        player.replace({ uri: item.uri });
      }
      if (requestSerial !== playRequestSerialRef.current) return;
      if (audioSession.enableLockScreenControls) {
        player.setActiveForLockScreen(true, getLockScreenMetadata(item), lockScreenOptions);
      }
      player.loop = repeatMode === "one";
      player.setPlaybackRate(speed);
      lastSnapshotSecondRef.current = 0;
      setIsPlaying(true);
      if (!isNewPlayer && (player.currentTime || 0) > 0.2) {
        void player.seekTo(0).catch(() => undefined);
      }
      player.play();
      void sessionPromise;
      setTimeout(() => {
        void loadEqualizerSettings().then((settings) => applyNativeAudioEffects(settings));
      }, 220);
    } catch {
      Alert.alert("تعذّر تشغيل الملف", "تحقق من أن الملف ما زال متاحاً على جهازك ثم حاول مرة أخرى.");
    }
  }, [attachStatusListener, items, prepareAudioSession, releaseAudioPlayer, releaseVideoPlayer, repeatMode, speed, videoPlayer]);

  const togglePlayback = useCallback(() => {
    const player = playerRef.current;
    if (!currentItem) return;
    if (currentItem.mediaType === "video") {
      if (videoPlayer.playing) videoPlayer.pause(); else videoPlayer.play();
      setIsPlaying(videoPlayer.playing);
      return;
    }
    if (!player) return;
    if (player.playing) {
      player.pause();
      setIsPlaying(false);
    } else {
      player.play();
      setIsPlaying(true);
    }
  }, [currentItem]);

  const seekTo = useCallback(async (seconds: number) => {
    const player = playerRef.current;
    if (!player) return;
    const nextTime = Math.max(0, Math.min(seconds, duration || seconds));
    await player.seekTo(nextTime);
    setCurrentTime(nextTime);
  }, [duration]);

  const skipBy = useCallback(async (seconds: number) => {
    await seekTo(currentTime + seconds);
  }, [currentTime, seekTo]);

  const playNext = useCallback(async (wrap = true) => {
    if (!currentItem) return false;
    if (queueTransitionInFlightRef.current) return false;
    queueTransitionInFlightRef.current = true;
    const queue = playbackQueue.length ? playbackQueue : items.filter((item) => item.mediaType === currentItem.mediaType);
    try {
      const nextItem = nextQueueItem(queue, currentItem.id, shuffle, Math.random, wrap);
      if (!nextItem) return false;
      await playItem(nextItem, queue);
      return true;
    } finally {
      queueTransitionInFlightRef.current = false;
    }
  }, [currentItem, items, playbackQueue, playItem, shuffle]);

  useEffect(() => {
    autoAdvanceRef.current = playNext;
  }, [playNext]);

  const playPrevious = useCallback(async () => {
    if (!currentItem) return false;
    if (queueTransitionInFlightRef.current) return false;
    queueTransitionInFlightRef.current = true;
    const queue = playbackQueue.length ? playbackQueue : items.filter((item) => item.mediaType === currentItem.mediaType);
    try {
      const previousItem = previousQueueItem(queue, currentItem.id);
      if (!previousItem) return false;
      await playItem(previousItem, queue);
      return true;
    } finally {
      queueTransitionInFlightRef.current = false;
    }
  }, [currentItem, items, playbackQueue, playItem]);

  useEffect(() => {
    remoteQueueActionRef.current = (action) => {
      if (action === "next") {
        void playNext(repeatModeRef.current === "all");
      } else if (action === "previous") {
        void playPrevious();
      }
    };
  }, [playNext, playPrevious]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextAppState) => {
      const item = currentItemRef.current;
      const player = playerRef.current;
      const isLeavingForeground = nextAppState === "background" || nextAppState === "inactive";
      if (!isLeavingForeground || item?.mediaType !== "audio" || !player?.playing) return;
      void prepareAudioSession(true).then(() => {
        // لا يعاد تفعيل فيديو الخلفية أو إشعاره؛ هذا المسار للموسيقى فقط.
        player.setActiveForLockScreen(true, getLockScreenMetadata(item), lockScreenOptions);
      });
    });
    return () => subscription.remove();
  }, [prepareAudioSession]);

  const setSpeed = useCallback((nextSpeed: number) => {
    const safeSpeed = Math.max(0.25, Math.min(nextSpeed, 3));
    playerRef.current?.setPlaybackRate(safeSpeed);
    setSpeedState(safeSpeed);
  }, []);

  const toggleRepeat = useCallback(() => {
    setRepeatMode((current) => {
      const next: RepeatMode = current === "off" ? "one" : current === "one" ? "all" : "off";
      if (playerRef.current) playerRef.current.loop = next === "one";
      return next;
    });
  }, []);

  const toggleShuffle = useCallback(() => setShuffle((current) => !current), []);

  const stop = useCallback(() => {
    playerRef.current?.pause();
    setIsPlaying(false);
    setCurrentTime(0);
  }, []);

  const showMiniPlayer = useCallback(() => {
    if (!currentItemRef.current) return;
    if (currentItemRef.current.mediaType === "video") {
      setVideoBackgroundUri(currentItemRef.current.uri);
      // لا تُطفئ جلسة الفيديو عند مغادرة شاشة المشغل؛ يستمر التشغيل
      // وتبقى أدوات الإشعار وشاشة القفل متاحة مثل سلوك 1.0.60.
      videoPlayer.staysActiveInBackground = true;
      videoPlayer.showNowPlayingNotification = true;
    }
    setMiniPlayerHidden(false);
    setMiniPlayerVisible(true);
  }, [videoPlayer]);
  const hideMiniPlayer = useCallback(() => {
    setMiniPlayerHidden(true);
  }, []);
  const restoreMiniPlayer = useCallback(() => {
    setMiniPlayerHidden(false);
  }, []);
  const dismissMiniPlayer = useCallback(() => {
    setMiniPlayerVisible(false);
    setMiniPlayerHidden(false);
    if (currentItemRef.current?.mediaType === "video") {
      releaseVideoPlayer();
    } else {
      releaseAudioPlayer();
      void prepareAudioSession(false);
    }
    currentItemRef.current = null;
    setCurrentItem(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
  }, [prepareAudioSession, releaseAudioPlayer, releaseVideoPlayer]);

  const dismissMediaSession = useCallback(() => {
    releaseAudioPlayer();
    releaseVideoPlayer();
    setMiniPlayerVisible(false);
    currentItemRef.current = null;
    setCurrentItem(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    void prepareAudioSession(false);
  }, [prepareAudioSession, releaseAudioPlayer, releaseVideoPlayer]);

  const value = useMemo<PlayerContextValue>(() => ({
    currentItem,
    playbackQueue,
    isPlaying,
    currentTime,
    duration,
    speed,
    repeatMode,
    shuffle,
    playItem,
    setCurrentItem,
    togglePlayback,
    seekTo,
    skipBy,
    playNext,
    playPrevious,
    setSpeed,
    toggleRepeat,
    toggleShuffle,
    stop,
    dismissMediaSession,
    videoPlayer,
    videoBackgroundUri,
    miniPlayerVisible,
    miniPlayerHidden,
    showMiniPlayer,
    hideMiniPlayer,
    restoreMiniPlayer,
    dismissMiniPlayer,
  }), [currentItem, playbackQueue, isPlaying, currentTime, duration, speed, repeatMode, shuffle, videoPlayer, videoBackgroundUri, miniPlayerVisible, miniPlayerHidden, showMiniPlayer, hideMiniPlayer, restoreMiniPlayer, dismissMiniPlayer, playItem, togglePlayback, seekTo, skipBy, playNext, playPrevious, setSpeed, toggleRepeat, toggleShuffle, stop, dismissMediaSession]);

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  const context = useContext(PlayerContext);
  if (!context) throw new Error("usePlayer must be used within PlayerProvider");
  return context;
}
