import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { DuplicateCleanerModal } from "@/components/duplicate-cleaner-modal";
import { NetworkStreamModal } from "@/components/network-stream-modal";
import { colors } from "@/components/remo-ui";
import { ScreenContainer } from "@/components/screen-container";
import { checkGithubForUpdate, currentAppVersion, openOfficialUpdate } from "@/lib/github-update-checker";
import { useLanguage, APP_LANGUAGE_OPTIONS } from "@/lib/language-provider";
import { useLibrary } from "@/lib/library-context";
import { ACCENT_THEMES } from "@/lib/theme-presets";
import { useThemeContext } from "@/lib/theme-provider";

export default function SettingsScreen() {
  const router = useRouter();
  const { refreshDeviceLibrary, isRefreshing, importFiles, exportPlaylistBackup, importPlaylistBackup } = useLibrary();
  const { accentTheme, setAccentTheme } = useThemeContext();
  const { language, setLanguage, t, isRTL } = useLanguage();
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [cleanerModalOpen, setCleanerModalOpen] = useState(false);

  const refresh = async () => {
    const complete = await refreshDeviceLibrary();
    if (!complete) Alert.alert("REMO PLAYER", "Grant media permission from Android settings or import selected files.");
  };

  const exportBackup = async () => {
    if (!(await exportPlaylistBackup())) {
      Alert.alert("REMO PLAYER", "File sharing is unavailable in this environment. Try the Android build.");
    }
  };

  const importBackup = async () => {
    const count = await importPlaylistBackup();
    Alert.alert("REMO PLAYER", count ? `${count}` : "0");
  };

  const checkForUpdate = async () => {
    const result = await checkGithubForUpdate();
    if (result.status === "available") {
      Alert.alert(`يتوفر REMO PLAYER ${result.release.version}`, result.release.notes, [
        { text: "لاحقاً", style: "cancel" },
        { text: "فتح صفحة الإصدار", onPress: () => { void openOfficialUpdate(result.release.releaseUrl); } },
      ]);
      return;
    }
    Alert.alert(
      "فحص التحديثات",
      result.status === "current"
        ? `أنت تستخدم الإصدار الأحدث (${currentAppVersion()}).`
        : "تعذر الاتصال بخدمة الإصدارات الآن. لن يؤثر ذلك في عمل التطبيق، حاول لاحقاً."
    );
  };

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={[styles.header, !isRTL && styles.leftAligned]}>
          <View style={styles.versionPill}>
            <Text style={styles.versionPillText}>v{currentAppVersion()} · Media3</Text>
          </View>
          <Text style={[styles.title, !isRTL && styles.leftText]}>{t("settings")}</Text>
          <Text style={[styles.subtitle, !isRTL && styles.leftText]}>{t("settingsSubtitle")}</Text>
        </View>

        <View style={styles.languageSection}>
          <Text style={[styles.sectionTitle, !isRTL && styles.leftText]}>{t("language")}</Text>
          <Text style={[styles.sectionDescription, !isRTL && styles.leftText]}>{t("languageDescription")}</Text>
          <View style={styles.languageGrid}>
            {APP_LANGUAGE_OPTIONS.map((option) => (
              <Pressable
                key={option.id}
                onPress={() => setLanguage(option.id)}
                style={({ pressed }) => [styles.languageCard, language === option.id && styles.languageActive, pressed && styles.pressed]}
              >
                <MaterialIcons name={language === option.id ? "check-circle" : "language"} size={19} color={language === option.id ? "#06101A" : colors.cyan} />
                <Text style={[styles.languageNative, language === option.id && styles.languageNativeActive]}>{option.nativeLabel}</Text>
                <Text style={[styles.languageLabel, language === option.id && styles.languageLabelActive]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.themeSection}>
          <Text style={[styles.sectionTitle, !isRTL && styles.leftText]}>{t("colorTheme")}</Text>
          <Text style={[styles.sectionDescription, !isRTL && styles.leftText]}>{t("colorThemeDescription")}</Text>
          <View style={styles.themeGrid}>
            {ACCENT_THEMES.map((theme) => (
              <Pressable
                key={theme.id}
                onPress={() => setAccentTheme(theme.id)}
                style={({ pressed }) => [
                  styles.themeCard,
                  accentTheme === theme.id && { borderColor: theme.color, backgroundColor: `${theme.color}1A` },
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.themeDot, { backgroundColor: theme.color }]}>
                  {accentTheme === theme.id ? <MaterialIcons name="check" size={16} color="#06101A" /> : null}
                </View>
                <Text style={styles.themeName}>{theme.name}</Text>
                <Text style={styles.themeDescription}>{theme.description}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <Text style={[styles.groupHeading, !isRTL && styles.leftText]}>التشغيل والخصوصية</Text>
        <View style={styles.group}>
          <ActionRow icon="movie" title="إعدادات الفيديو" description="التحكم بالتقديم السريع والضغط المطول وشريط الأدوات والذاكرة" onPress={() => router.push("/video-settings" as never)} isRTL={isRTL} />
          <ActionRow icon="equalizer" title="المعادل الصوتي والمعزز" description="تخصيص الترددات وتضخيم الباس والصوت الخارق" onPress={() => router.push("/player/equalizer" as never)} isRTL={isRTL} />
          <ActionRow icon="lock" title="المجلد الآمن" description="حماية وإخفاء ملفات الفيديو والصوت برمز PIN" onPress={() => router.push("/secure-folder" as never)} isRTL={isRTL} />
        </View>

        <Text style={[styles.groupHeading, !isRTL && styles.leftText]}>المكتبة والأدوات</Text>
        <View style={styles.group}>
          <ActionRow icon="wifi-tethering" title="البث الشبكي (Network Stream)" description="فتح روابط HTTP وHLS وDASH وRTSP مع البث إلى Chromecast" onPress={() => setStreamModalOpen(true)} isRTL={isRTL} />
          <ActionRow icon="cleaning-services" title="كاشف التكرارات وتنظيف المساحة" description="فحص الملفات المكررة ومسح الذاكرة المؤقتة بأمان" onPress={() => setCleanerModalOpen(true)} isRTL={isRTL} />
          <ActionRow icon="transform" title="محول الفيديو والصوت" description="تحويل الصيغ إلى MP4 واستخراج الصوت بجودة عالية" onPress={() => router.push("/converter" as never)} isRTL={isRTL} />
          <ActionRow icon="refresh" title={t("rescan")} description={t("rescanDescription")} onPress={() => void refresh()} disabled={isRefreshing} isRTL={isRTL} />
          <ActionRow icon="file-open" title={t("importFiles")} description={t("importFilesDescription")} onPress={() => void importFiles()} isRTL={isRTL} />
          <ActionRow icon="backup" title={t("backup")} description={t("backupDescription")} onPress={() => void exportBackup()} isRTL={isRTL} />
          <ActionRow icon="restore" title={t("restore")} description={t("restoreDescription")} onPress={() => void importBackup()} isRTL={isRTL} />
        </View>

        <Text style={[styles.groupHeading, !isRTL && styles.leftText]}>التطبيق والتحديثات</Text>
        <View style={styles.group}>
          <ActionRow icon="system-update" title="التحقق من التحديثات" description="فحص صفحة إصدار REMO PLAYER الرسمية على GitHub" onPress={() => void checkForUpdate()} isRTL={isRTL} />
          <ActionRow
            icon="subtitles"
            title={t("formats")}
            description={t("formatsDescription")}
            onPress={() => Alert.alert("REMO PLAYER", "MP4, MKV, AVI, MOV, WebM, TS, FLV, MP3, WAV, AAC, FLAC, SRT, VTT, ASS, SSA وجميع الصيغ الشائعة عبر محرك Media3 وFFmpeg.")}
            isRTL={isRTL}
          />
          <ActionRow
            icon="info-outline"
            title={t("about")}
            description={t("aboutDescription")}
            onPress={() => Alert.alert(`REMO PLAYER ${currentAppVersion()}`, "مشغل فيديو وصوت محلي متطور يعتمد بالكامل على محرك Media3 (ExoPlayer) ومعالج FFmpeg، مع Chromecast، المعادل الصوتي، المجلد الآمن، ومحول الصوت والفيديو.\nبرمجة وتطوير محمد الحزمي.")}
            isRTL={isRTL}
          />
        </View>
      </ScrollView>

      <NetworkStreamModal visible={streamModalOpen} onClose={() => setStreamModalOpen(false)} />
      <DuplicateCleanerModal visible={cleanerModalOpen} onClose={() => setCleanerModalOpen(false)} />
    </ScreenContainer>
  );
}

function ActionRow({
  icon,
  title,
  description,
  onPress,
  disabled,
  isRTL,
}: {
  icon: keyof typeof MaterialIcons.glyphMap;
  title: string;
  description: string;
  onPress: () => void;
  disabled?: boolean;
  isRTL: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.row, !isRTL && styles.rowLtr, pressed && styles.pressed, disabled && styles.disabled]}>
      <View style={styles.rowIcon}>
        <MaterialIcons name={icon} size={22} color={colors.cyan} />
      </View>
      <View style={[styles.rowCopy, !isRTL && styles.leftAligned]}>
        <Text style={[styles.rowTitle, !isRTL && styles.leftText]}>{title}</Text>
        <Text style={[styles.rowDescription, !isRTL && styles.leftText]}>{description}</Text>
      </View>
      <MaterialIcons name={isRTL ? "chevron-left" : "chevron-right"} size={22} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 48 },
  header: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 16, alignItems: "flex-end", gap: 4 },
  leftAligned: { alignItems: "flex-start" },
  versionPill: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10, backgroundColor: "#0E2D45", borderWidth: 1, borderColor: "#1D5E87", marginBottom: 4 },
  versionPillText: { color: colors.cyan, fontSize: 10, fontWeight: "900" },
  title: { color: colors.text, fontSize: 25, lineHeight: 32, fontWeight: "900" },
  subtitle: { color: colors.muted, fontSize: 12, lineHeight: 18, textAlign: "right" },
  leftText: { textAlign: "left" },
  languageSection: { marginHorizontal: 16, marginBottom: 14, padding: 16, borderRadius: 20, backgroundColor: "#0D2434", borderWidth: 1, borderColor: "#1C5F84" },
  sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "900", textAlign: "right" },
  sectionDescription: { color: colors.muted, fontSize: 11, lineHeight: 17, textAlign: "right", marginTop: 3 },
  languageGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 12 },
  languageCard: { width: "48%", minHeight: 72, padding: 10, borderRadius: 15, borderWidth: 1, borderColor: colors.border, backgroundColor: "#10263B", alignItems: "flex-end" },
  languageActive: { backgroundColor: colors.cyan, borderColor: colors.cyan },
  languageNative: { color: colors.text, fontSize: 13, fontWeight: "900", marginTop: 4 },
  languageNativeActive: { color: "#06101A" },
  languageLabel: { color: colors.muted, fontSize: 10, marginTop: 1 },
  languageLabelActive: { color: "#0A3044" },
  themeSection: { marginHorizontal: 16, marginBottom: 16, padding: 16, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  themeGrid: { flexDirection: "row-reverse", flexWrap: "wrap", gap: 8, marginTop: 12 },
  themeCard: { width: "48%", minHeight: 94, padding: 10, borderRadius: 15, borderWidth: 1, borderColor: colors.border, backgroundColor: "#10263B", alignItems: "flex-end" },
  themeDot: { width: 25, height: 25, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  themeName: { color: colors.text, fontSize: 12, fontWeight: "900", marginTop: 7, textAlign: "right" },
  themeDescription: { color: colors.muted, fontSize: 9, marginTop: 2, textAlign: "right" },
  groupHeading: { color: colors.cyan, fontSize: 13, fontWeight: "900", paddingHorizontal: 20, marginTop: 6, marginBottom: 8, textAlign: "right" },
  group: { borderRadius: 18, overflow: "hidden", marginHorizontal: 16, marginBottom: 16, borderWidth: 1, borderColor: colors.border },
  row: { minHeight: 74, paddingHorizontal: 13, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row-reverse", alignItems: "center", gap: 11 },
  rowLtr: { flexDirection: "row" },
  rowIcon: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#10263B" },
  rowCopy: { flex: 1, alignItems: "flex-end" },
  rowTitle: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: "800", textAlign: "right" },
  rowDescription: { color: colors.muted, fontSize: 11, lineHeight: 17, textAlign: "right" },
  pressed: { opacity: 0.65 },
  disabled: { opacity: 0.5 },
});
