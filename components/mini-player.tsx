import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { usePathname, useRouter } from "expo-router";
import { useMemo, useRef } from "react";
import { Animated, PanResponder, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Artwork, colors } from "@/components/remo-ui";
import { usePlayer } from "@/lib/player-context";

/** Hide the floating mini-player while any full-screen player route is active so it never covers the video surface. */
function isFullScreenPlayerRoute(pathname: string | null | undefined) {
  if (!pathname) return false;
  return (
    pathname === "/player/video" ||
    pathname === "/player/audio" ||
    pathname.startsWith("/player/video") ||
    pathname.startsWith("/player/audio") ||
    pathname.startsWith("/player/edit-") ||
    pathname.startsWith("/player/lyrics") ||
    pathname.startsWith("/player/equalizer")
  );
}

export function MiniPlayer() {
  const router = useRouter();
  const pathname = usePathname();
  const { width, height } = useWindowDimensions();
  const {
    currentItem,
    isPlaying,
    togglePlayback,
    stop,
    miniPlayerVisible,
    miniPlayerHidden,
    hideMiniPlayer,
    restoreMiniPlayer,
    dismissMiniPlayer,
  } = usePlayer();

  // Persistent free-position drag offset clamped inside screen bounds
  const pan = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const offsetRef = useRef({ x: 0, y: 0 });
  const boundsRef = useRef({ width, height });
  boundsRef.current = { width, height };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
        onPanResponderGrant: () => {
          pan.setOffset({ x: offsetRef.current.x, y: offsetRef.current.y });
          pan.setValue({ x: 0, y: 0 });
        },
        onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], {
          useNativeDriver: false,
        }),
        onPanResponderRelease: (_evt, g) => {
          pan.flattenOffset();
          const maxUp = -(boundsRef.current.height - 210);
          const maxDown = 56;
          const maxSide = Math.max(0, Math.round(boundsRef.current.width * 0.14));
          const nextX = Math.max(-maxSide, Math.min(maxSide, offsetRef.current.x + g.dx));
          const nextY = Math.max(maxUp, Math.min(maxDown, offsetRef.current.y + g.dy));
          offsetRef.current = { x: nextX, y: nextY };
          Animated.spring(pan, {
            toValue: { x: nextX, y: nextY },
            useNativeDriver: false,
            friction: 7,
            tension: 90,
          }).start();
        },
      }),
    [pan],
  );

  if (!currentItem || !miniPlayerVisible) return null;
  if (isFullScreenPlayerRoute(pathname)) return null;

  // Compact edge tab when user hides the bar while keeping background playback active
  if (miniPlayerHidden) {
    return (
      <Pressable
        onPress={restoreMiniPlayer}
        style={({ pressed }) => [styles.restorePill, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="إظهار شريط التشغيل"
      >
        <MaterialIcons name="keyboard-arrow-up" size={20} color={colors.cyan} />
        <MaterialIcons
          name={isPlaying ? "graphic-eq" : currentItem.mediaType === "video" ? "movie" : "music-note"}
          size={17}
          color={colors.text}
        />
      </Pressable>
    );
  }

  const handleStopAndClose = () => {
    stop();
    dismissMiniPlayer();
  };

  return (
    <Animated.View
      {...panResponder.panHandlers}
      style={[
        styles.shell,
        {
          transform: pan.getTranslateTransform(),
        },
      ]}
      pointerEvents="box-none"
    >
      <View style={styles.dragHandle} accessibilityLabel="اسحب لتحريك الشريط" />
      <Pressable
        onPress={() =>
          router.push(currentItem.mediaType === "video" ? "/player/video" : "/player/audio")
        }
        style={({ pressed }) => [styles.details, pressed && styles.pressed]}
      >
        <Artwork item={currentItem} size={42} />
        <View style={styles.textWrap}>
          <Text numberOfLines={1} style={styles.title}>
            {currentItem.title}
          </Text>
          <Text numberOfLines={1} style={styles.artist}>
            {currentItem.artist ||
              (currentItem.mediaType === "video" ? "فيديو محلي" : "موسيقى محلية")}
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={handleStopAndClose}
        hitSlop={10}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="إيقاف وإغلاق المشغل المصغر"
      >
        <MaterialIcons name="close" size={20} color="#F87171" />
      </Pressable>
      <Pressable
        onPress={hideMiniPlayer}
        hitSlop={10}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="إخفاء الشريط مع استمرار التشغيل"
      >
        <MaterialIcons name="keyboard-arrow-down" size={23} color={colors.cyan} />
      </Pressable>
      <Pressable
        onPress={togglePlayback}
        hitSlop={10}
        style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? "إيقاف مؤقت" : "تشغيل"}
      >
        <MaterialIcons name={isPlaying ? "pause" : "play-arrow"} size={27} color={colors.text} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  shell: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 76,
    minHeight: 64,
    borderRadius: 18,
    flexDirection: "row-reverse",
    alignItems: "center",
    paddingHorizontal: 9,
    paddingTop: 11,
    paddingBottom: 9,
    backgroundColor: "rgba(18, 36, 62, 0.96)",
    borderWidth: 1,
    borderColor: "rgba(46, 197, 255, 0.36)",
    shadowColor: "#000",
    shadowOpacity: 0.36,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 16,
    zIndex: 90,
  },
  dragHandle: {
    position: "absolute",
    top: 4,
    alignSelf: "center",
    left: "44%",
    right: "44%",
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  details: { flex: 1, flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  textWrap: { flex: 1, alignItems: "flex-end" },
  title: { color: colors.text, fontSize: 13, lineHeight: 18, fontWeight: "800", textAlign: "right" },
  artist: { color: colors.muted, fontSize: 11, lineHeight: 16, textAlign: "right" },
  iconButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 2,
  },
  playButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#243D60",
    borderWidth: 1,
    borderColor: "rgba(46, 197, 255, 0.38)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  restorePill: {
    position: "absolute",
    left: 14,
    bottom: 84,
    height: 40,
    paddingHorizontal: 10,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(18, 36, 62, 0.94)",
    borderWidth: 1,
    borderColor: "rgba(46, 197, 255, 0.55)",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 14,
    zIndex: 90,
  },
  pressed: { opacity: 0.7 },
});
