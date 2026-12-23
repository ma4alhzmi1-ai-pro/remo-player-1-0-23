import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { DuplicateCleanerModal } from "@/components/duplicate-cleaner-modal";
import { NetworkStreamModal } from "@/components/network-stream-modal";
import { Artwork, colors, EmptyState, formatDuration, MediaRow } from "@/components/remo-ui";
import { ScreenContainer } from "@/components/screen-container";
import { checkGithubForUpdate, currentAppVersion, openOfficialUpdate } from "@/lib/github-update-checker";
import { useLibrary } from "@/lib/library-context";
import { usePlayer } from "@/lib/player-context";

export default function HomeScreen() {
  const router = useRouter();
  const { items, playlists, secureItemIds, isReady, importFiles, isRefreshing, refreshDeviceLibrary } = useLibrary();
  const { currentItem, playItem, isPlaying } = usePlayer();
  const updateCheckStarted = useRef(false);
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [cleanerModalOpen, setCleanerModalOpen] = useState(false);

  const latest = useMemo(() => items.slice(0, 5), [items]);
  const recentVideos = useMemo(() => items.filter((item) => item.mediaType === "video").slice(0, 6), [items]);
  const audioCount = useMemo(() => items.filter((item) => item.mediaType === "audio").length, [items]);
  const videoCount = useMemo(() => items.filter((item) => item.mediaType === "video").length, [items]);

  useFocusEffect(
    useCallback(() => {
      void refreshDeviceLibrary({ silent: true });
    }, [refreshDeviceLibrary])
  );
  const openItem = (item: (typeof items)[number]) => {
    void playItem(item, items.filter((candidate) => candidate.mediaType === item.mediaType));
    router.push(item.mediaType === "video" ? ("/player/video" as never) : ("/player/audio" as never));
  };

  useEffect(() => {
    if (updateCheckStarted.current) return;
    updateCheckStarted.current = true;
    void checkGithubForUpdate().then((result) => {
      if (result.status !== "available") return;
      Alert.alert(`يتوفر REMO PLAYER ${result.release.version}`, result.release.notes, [
        { text: "لاحقاً", style: "cancel" },
        { text: "فتح صفحة الإصدار", onPress: () => { void openOfficialUpdate(result.release.releaseUrl); } },
      ]);
    });
  }, []);

  return (
    <ScreenContainer className="px-0" safeAreaClassName="bg-background">
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <HomeHeader
          onOpenStream={() => setStreamModalOpen(true)}
          onOpenCleaner={() => setCleanerModalOpen(true)}
        />

        {/* Hero / Active Playback Banner */}
        <Pressable
          onPress={() => {
            if (currentItem) void openItem(currentItem);
            else router.push("/video" as never);
          }}
          style={({ pressed }) => [styles.hero, pressed && styles.pressed]}
        >
          <View style={styles.heroGlowTop} />
          <View style={styles.heroGlowBottom} />
          <View style={styles.heroCopy}>
            <View style={styles.heroBadgeRow}>
              <View style={styles.engineBadge}>
                <MaterialIcons name="bolt" size={12} color="#06101A" />
                <Text style={styles.engineBadgeText}>Media3 · {currentAppVersion()}</Text>
              </View>
              <Text style={styles.heroEyebrow}>REMO PLAYER PRO</Text>
            </View>
            <Text style={styles.heroTitle}>
              {currentItem ? (isPlaying ? "يعمل الآن" : "استمر من حيث توقفت") : "مركز الوسائط الاحترافي"}
            </Text>
            <Text numberOfLines={2} style={styles.heroSubtitle}>
              {currentItem
                ? `${currentItem.title} · ${formatDuration(currentItem.duration)}`
                : "تشغيل فائق الوضوح 4K/HDR، بث شبكي مع Chromecast، معادل صوتي، ومجلد آمن."}
            </Text>
            <View style={styles.heroCtaRow}>
              <View style={styles.heroCta}>
                <MaterialIcons name={currentItem ? "play-arrow" : "movie"} size={17} color="#06101A" />
                <Text style={styles.heroCtaText}>{currentItem ? "فتح المشغل" : "تصفح الفيديوهات"}</Text>
              </View>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  void importFiles();
                }}
                style={styles.heroGhostCta}
              >
                <MaterialIcons name="add" size={16} color={colors.cyan} />
                <Text style={styles.heroGhostCtaText}>استيراد</Text>
              </Pressable>
            </View>
          </View>
          {currentItem ? (
            <Artwork item={currentItem} size={84} isCurrent={isPlaying} />
          ) : (
            <Image source={require("@/assets/images/icon.png")} style={styles.appIcon} />
          )}
        </Pressable>

        {/* Primary Library 2x2 Grid */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>المكتبة والأقسام</Text>
          <Text style={styles.sectionHint}>{items.length} ملف مفهرس</Text>
        </View>
        <View style={styles.grid2x2}>
          <LibraryTile
            icon="movie"
            title="مشغل الفيديو"
            subtitle={`${videoCount} مقطع`}
            accent="#2EC5FF"
            onPress={() => router.push("/video" as never)}
          />
          <LibraryTile
            icon="library-music"
            title="مشغل الموسيقى"
            subtitle={`${audioCount} مقطع صوتي`}
            accent="#EC4899"
            onPress={() => router.push("/music" as never)}
          />
          <LibraryTile
            icon="queue-music"
            title="قوائم التشغيل"
            subtitle={`${playlists.length} قائمة`}
            accent="#39D353"
            onPress={() => router.push("/playlists" as never)}
          />
          <LibraryTile
            icon="lock"
            title="المجلد الآمن"
            subtitle={`${secureItemIds.length} ملف محمي`}
            accent="#F59E0B"
            onPress={() => router.push("/secure-folder" as never)}
          />
        </View>

        {/* Pro Tools Quick Strip */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>الأدوات المتقدمة</Text>
          <Text style={styles.sectionHint}>أدوات حقيقية فورية</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolsStrip}>
          <ToolTile
            icon="wifi-tethering"
            label="البث الشبكي"
            sub="URL / HLS / Cast"
            color="#38BDF8"
            onPress={() => setStreamModalOpen(true)}
          />
          <ToolTile
            icon="transform"
            label="محول الوسائط"
            sub="MP4 & استخراج صوت"
            color="#10B981"
            onPress={() => router.push("/converter" as never)}
          />
          <ToolTile
            icon="graphic-eq"
            label="المعادل الصوتي"
            sub="Bass & Amplifier"
            color="#A855F7"
            onPress={() => router.push("/player/equalizer" as never)}
          />
          <ToolTile
            icon="cleaning-services"
            label="كاشف التكرارات"
            sub="تنظيف المساحة"
            color="#F97316"
            onPress={() => setCleanerModalOpen(true)}
          />
          <ToolTile
            icon="tune"
            label="إعدادات الفيديو"
            sub="الشريط والإيماءات"
            color="#2EC5FF"
            onPress={() => router.push("/video-settings" as never)}
          />
        </ScrollView>

        {isReady && items.length === 0 ? (
          <EmptyState
            icon="perm-media"
            title="مكتبتك جاهزة للفهرسة"
            description="امنح الإذن لفهرسة فيديوهاتك وموسيقاك تلقائياً أو استورد ملفات محددة أو شغّل رابط بث شبكي."
            actionLabel={isRefreshing ? "جارِ الفهرسة..." : "فهرسة وسائط الجهاز"}
            onAction={() => void refreshDeviceLibrary()}
          />
        ) : (
          <>
            {recentVideos.length > 0 ? (
              <>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>أحدث الفيديوهات</Text>
                  <Pressable onPress={() => router.push("/video" as never)}>
                    <Text style={styles.seeAllLink}>عرض الكل</Text>
                  </Pressable>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.videoRail}>
                  {recentVideos.map((video) => {
                    const active = Boolean(currentItem && (currentItem.id === video.id || currentItem.uri === video.uri));
                    return (
                      <Pressable
                        key={video.id}
                        onPress={() => void openItem(video)}
                        style={({ pressed }) => [styles.videoRailCard, active && styles.videoRailCardActive, pressed && styles.pressed]}
                      >
                        <View style={styles.videoThumbBox}>
                          {video.thumbnailUri ? (
                            <Image source={{ uri: video.thumbnailUri }} style={styles.videoThumb} resizeMode="cover" />
                          ) : (
                            <MaterialIcons name="movie" size={30} color={colors.cyan} />
                          )}
                          <View style={styles.videoDurationBadge}>
                            <Text style={styles.videoDurationText}>{formatDuration(video.duration)}</Text>
                          </View>
                        </View>
                        <Text numberOfLines={1} style={[styles.videoRailTitle, active && { color: colors.cyan }]}>{video.title}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}

            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>أُضيفت مؤخراً</Text>
              <Pressable onPress={() => void refreshDeviceLibrary()}>
                <Text style={styles.seeAllLink}>{isRefreshing ? "جارِ التحديث..." : "تحديث المكتبة"}</Text>
              </Pressable>
            </View>
            <View style={styles.recentList}>
              {latest.map((item) => (
                <MediaRow
                  key={item.id}
                  item={item}
                  isCurrent={Boolean(currentItem && (currentItem.id === item.id || currentItem.uri === item.uri))}
                  isPlaying={isPlaying}
                  onPress={() => void openItem(item)}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <NetworkStreamModal visible={streamModalOpen} onClose={() => setStreamModalOpen(false)} />
      <DuplicateCleanerModal visible={cleanerModalOpen} onClose={() => setCleanerModalOpen(false)} />
    </ScreenContainer>
  );
}

function HomeHeader({
  onOpenStream,
  onOpenCleaner,
}: {
  onOpenStream: () => void;
  onOpenCleaner: () => void;
}) {
  const router = useRouter();
  return (
    <View style={styles.header}>
      <View style={styles.brand}>
        <Image source={require("@/assets/images/icon.png")} style={styles.brandIcon} />
        <View>
          <Text style={styles.brandName}>REMO PLAYER</Text>
          <Text style={styles.brandTagline}>Media3 · مشغل احترافي شامل</Text>
        </View>
      </View>
      <View style={styles.headerActions}>
        <Pressable onPress={onOpenStream} style={styles.headerActionBtn} hitSlop={6} accessibilityLabel="بث شبكي">
          <MaterialIcons name="wifi-tethering" size={20} color={colors.cyan} />
        </Pressable>
        <Pressable onPress={onOpenCleaner} style={styles.headerActionBtn} hitSlop={6} accessibilityLabel="تنظيف التكرارات">
          <MaterialIcons name="cleaning-services" size={19} color={colors.text} />
        </Pressable>
        <Pressable onPress={() => router.push("/settings" as never)} style={styles.headerActionBtn} hitSlop={6} accessibilityLabel="الإعدادات">
          <MaterialIcons name="settings" size={21} color={colors.text} />
        </Pressable>
      </View>
    </View>
  );
}

function LibraryTile({
  icon,
  title,
  subtitle,
  accent,
  onPress,
}: {
  icon: keyof typeof MaterialIcons.glyphMap;
  title: string;
  subtitle: string;
  accent: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.libTile, pressed && styles.pressed]}>
      <View style={[styles.libIconBox, { backgroundColor: `${accent}1E`, borderColor: `${accent}55` }]}>
        <MaterialIcons name={icon} size={23} color={accent} />
      </View>
      <View style={styles.libTileCopy}>
        <Text style={styles.libTileTitle}>{title}</Text>
        <Text style={styles.libTileSub}>{subtitle}</Text>
      </View>
    </Pressable>
  );
}

function ToolTile({
  icon,
  label,
  sub,
  color,
  onPress,
}: {
  icon: keyof typeof MaterialIcons.glyphMap;
  label: string;
  sub: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.toolTile, pressed && styles.pressed]}>
      <View style={[styles.toolIconCircle, { backgroundColor: `${color}20` }]}>
        <MaterialIcons name={icon} size={21} color={color} />
      </View>
      <Text numberOfLines={1} style={styles.toolLabel}>{label}</Text>
      <Text numberOfLines={1} style={styles.toolSub}>{sub}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 96 },
  header: { height: 70, paddingHorizontal: 16, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" },
  brand: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
  brandIcon: { width: 38, height: 38, borderRadius: 12 },
  brandName: { color: colors.text, fontSize: 15, lineHeight: 19, fontWeight: "900", letterSpacing: 0.6 },
  brandTagline: { color: colors.muted, fontSize: 10, lineHeight: 15, textAlign: "right" },
  headerActions: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  headerActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  hero: {
    minHeight: 160,
    marginHorizontal: 16,
    padding: 18,
    borderRadius: 24,
    overflow: "hidden",
    backgroundColor: "#0C253D",
    borderWidth: 1,
    borderColor: "#1E5B82",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  heroGlowTop: { position: "absolute", width: 170, height: 170, borderRadius: 85, backgroundColor: "#0EA5E9", opacity: 0.18, right: -45, top: -65 },
  heroGlowBottom: { position: "absolute", width: 190, height: 190, borderRadius: 95, backgroundColor: "#6366F1", opacity: 0.22, left: -55, bottom: -85 },
  heroCopy: { flex: 1, alignItems: "flex-end", gap: 5 },
  heroBadgeRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  heroEyebrow: { color: colors.cyan, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  engineBadge: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: colors.cyan,
  },
  engineBadgeText: { color: "#06101A", fontSize: 9, fontWeight: "900" },
  heroTitle: { color: colors.text, fontSize: 21, lineHeight: 28, fontWeight: "900", textAlign: "right" },
  heroSubtitle: { color: "#C5D6E8", fontSize: 11.5, lineHeight: 17, textAlign: "right" },
  heroCtaRow: { flexDirection: "row-reverse", alignItems: "center", gap: 8, marginTop: 4 },
  heroCta: {
    minHeight: 34,
    paddingHorizontal: 13,
    borderRadius: 11,
    backgroundColor: colors.cyan,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 4,
  },
  heroCtaText: { color: "#06101A", fontSize: 12, fontWeight: "900" },
  heroGhostCta: {
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: "#266D96",
    backgroundColor: "rgba(9, 24, 41, 0.72)",
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 3,
  },
  heroGhostCtaText: { color: colors.cyan, fontSize: 12, fontWeight: "800" },
  appIcon: { width: 80, height: 80, borderRadius: 22 },
  sectionHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 18, marginTop: 20, marginBottom: 10 },
  sectionTitle: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: "900" },
  sectionHint: { color: colors.muted, fontSize: 11 },
  seeAllLink: { color: colors.cyan, fontSize: 12, fontWeight: "800" },
  grid2x2: { flexDirection: "row-reverse", flexWrap: "wrap", paddingHorizontal: 16, gap: 10 },
  libTile: {
    width: "48.3%",
    minHeight: 74,
    padding: 12,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
  },
  libIconBox: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  libTileCopy: { flex: 1, alignItems: "flex-end" },
  libTileTitle: { color: colors.text, fontSize: 13.5, fontWeight: "900", textAlign: "right" },
  libTileSub: { color: colors.muted, fontSize: 11, marginTop: 2, textAlign: "right" },
  toolsStrip: { paddingHorizontal: 16, gap: 10, flexDirection: "row-reverse" },
  toolTile: {
    width: 114,
    padding: 12,
    borderRadius: 18,
    backgroundColor: "#0D1E31",
    borderWidth: 1,
    borderColor: "#173754",
    alignItems: "center",
    gap: 6,
  },
  toolIconCircle: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  toolLabel: { color: colors.text, fontSize: 12, fontWeight: "900", textAlign: "center" },
  toolSub: { color: colors.muted, fontSize: 9.5, textAlign: "center" },
  videoRail: { paddingHorizontal: 16, gap: 10, flexDirection: "row-reverse" },
  videoRailCard: { width: 144, gap: 6 },
  videoRailCardActive: { opacity: 0.98 },
  videoThumbBox: {
    height: 92,
    borderRadius: 14,
    backgroundColor: "#0C3147",
    borderWidth: 1,
    borderColor: "#1D5A7A",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  videoThumb: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" },
  videoDurationBadge: {
    position: "absolute",
    bottom: 6,
    right: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(0,0,0,0.75)",
  },
  videoDurationText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  videoRailTitle: { color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "right" },
  recentList: { marginHorizontal: 16, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: colors.border },
  pressed: { opacity: 0.72 },
});
