import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { colors } from "@/components/remo-ui";
import {
  createNetworkMediaItem,
  loadRecentNetworkStreams,
  removeRecentNetworkStream,
  saveRecentNetworkStream,
  type SavedNetworkStream,
  validateStreamUrl,
} from "@/lib/network-stream";
import { usePlayer } from "@/lib/player-context";
import type { MediaKind } from "@/types/media";

export function NetworkStreamModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { playItem } = usePlayer();
  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [mediaTypeOverride, setMediaTypeOverride] = useState<MediaKind | null>(null);
  const [recentStreams, setRecentStreams] = useState<SavedNetworkStream[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setErrorText(null);
    void loadRecentNetworkStreams().then(setRecentStreams);
  }, [visible]);

  const pasteFromClipboard = async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip && clip.trim()) {
        setUrlInput(clip.trim());
        setErrorText(null);
      } else {
        Alert.alert("الحافظة فارغة", "انسخ رابط فيديو أو بث أولاً ثم اضغط لصق.");
      }
    } catch {
      Alert.alert("تعذر اللصق", "أدخل الرابط يدوياً في الحقل.");
    }
  };

  const launchStream = async (rawUrl: string, customTitle?: string, explicitType?: MediaKind | null) => {
    const check = validateStreamUrl(rawUrl);
    if (!check.valid) {
      setErrorText(check.error ?? "رابط غير صالح.");
      return;
    }
    const typeChoice = explicitType ?? undefined;
    const item = createNetworkMediaItem(check.normalizedUrl, customTitle, typeChoice);
    const updated = await saveRecentNetworkStream(check.normalizedUrl, item.title, item.mediaType);
    setRecentStreams(updated);
    setErrorText(null);
    onClose();
    await playItem(item, [item]);
    router.push((item.mediaType === "audio" ? "/player/audio" : "/player/video") as never);
  };

  return (
    <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => undefined}>
          <View style={styles.header}>
            <Pressable onPress={onClose} style={styles.closeButton} accessibilityLabel="إغلاق">
              <MaterialIcons name="close" size={22} color={colors.text} />
            </Pressable>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>البث الشبكي (Network Stream)</Text>
              <Text style={styles.subtitle}>تشغيل روابط HTTP وHLS (.m3u8) وDASH وRTSP مع دعم Chromecast</Text>
            </View>
            <View style={styles.headerIcon}>
              <MaterialIcons name="wifi-tethering" size={24} color={colors.cyan} />
            </View>
          </View>

          <Text style={styles.label}>رابط البث المباشر أو الفيديو</Text>
          <View style={styles.urlRow}>
            <Pressable onPress={() => void pasteFromClipboard()} style={styles.pasteButton} accessibilityLabel="لصق من الحافظة">
              <MaterialIcons name="content-paste" size={18} color={colors.background} />
              <Text style={styles.pasteText}>لصق</Text>
            </Pressable>
            <TextInput
              value={urlInput}
              onChangeText={(text) => {
                setUrlInput(text);
                if (errorText) setErrorText(null);
              }}
              placeholder="https://example.com/video.mp4"
              placeholderTextColor={colors.muted}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textAlign="left"
            />
          </View>

          <Text style={styles.label}>عنوان اختياري</Text>
          <TextInput
            value={titleInput}
            onChangeText={setTitleInput}
            placeholder="مثال: البث المباشر أو اسم الفيلم"
            placeholderTextColor={colors.muted}
            style={styles.titleInput}
            textAlign="right"
          />

          <View style={styles.typeRow}>
            {[
              { id: null, label: "تلقائي" },
              { id: "video" as const, label: "فيديو (Media3)" },
              { id: "audio" as const, label: "صوت / إذاعة" },
            ].map((option) => {
              const active = mediaTypeOverride === option.id;
              return (
                <Pressable
                  key={String(option.id)}
                  onPress={() => setMediaTypeOverride(option.id)}
                  style={[styles.typeChip, active && styles.typeChipActive]}
                >
                  <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

          <Pressable
            onPress={() => void launchStream(urlInput, titleInput, mediaTypeOverride)}
            style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
          >
            <MaterialIcons name="play-arrow" size={22} color={colors.background} />
            <Text style={styles.playButtonText}>تشغيل البث الآن</Text>
          </Pressable>

          {recentStreams.length > 0 ? (
            <View style={styles.recentSection}>
              <Text style={styles.recentTitle}>الروابط المحفوظة مؤخراً</Text>
              <ScrollView style={styles.recentList} showsVerticalScrollIndicator={false}>
                {recentStreams.map((stream) => (
                  <View key={stream.id} style={styles.recentRow}>
                    <Pressable
                      onPress={() => void removeRecentNetworkStream(stream.id).then(setRecentStreams)}
                      style={styles.removeRecent}
                      hitSlop={8}
                      accessibilityLabel="حذف الرابط"
                    >
                      <MaterialIcons name="delete-outline" size={19} color={colors.muted} />
                    </Pressable>
                    <Pressable
                      onPress={() => void launchStream(stream.url, stream.title, stream.mediaType)}
                      style={styles.recentCopy}
                    >
                      <View style={styles.recentTop}>
                        <View style={styles.protocolBadge}>
                          <Text style={styles.protocolText}>{stream.protocol}</Text>
                        </View>
                        <Text numberOfLines={1} style={styles.recentName}>{stream.title}</Text>
                      </View>
                      <Text numberOfLines={1} style={styles.recentUrl}>{stream.url}</Text>
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            </View>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: "#0D1A2B",
    borderTopWidth: 1,
    borderColor: "#1F4B6E",
    padding: 20,
    paddingBottom: 28,
    gap: 10,
  },
  header: { flexDirection: "row-reverse", alignItems: "center", gap: 10, marginBottom: 4 },
  headerIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: "#102E47",
    borderWidth: 1,
    borderColor: "#1E5C85",
    alignItems: "center",
    justifyContent: "center",
  },
  headerCopy: { flex: 1, alignItems: "flex-end" },
  title: { color: colors.text, fontSize: 17, fontWeight: "900", textAlign: "right" },
  subtitle: { color: colors.muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  label: { color: "#B8CEE2", fontSize: 12, fontWeight: "800", textAlign: "right", marginTop: 4 },
  urlRow: { flexDirection: "row-reverse", gap: 8, alignItems: "center" },
  input: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 13,
  },
  pasteButton: {
    minHeight: 48,
    paddingHorizontal: 13,
    borderRadius: 14,
    backgroundColor: colors.cyan,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
  },
  pasteText: { color: colors.background, fontSize: 12, fontWeight: "900" },
  titleInput: {
    minHeight: 46,
    borderRadius: 14,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    color: colors.text,
    fontSize: 13,
  },
  typeRow: { flexDirection: "row-reverse", gap: 8, marginTop: 2 },
  typeChip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  typeChipActive: { backgroundColor: "#143E5C", borderColor: colors.cyan },
  typeChipText: { color: colors.muted, fontSize: 12, fontWeight: "800" },
  typeChipTextActive: { color: colors.cyan },
  errorText: { color: "#FCA5A5", fontSize: 12, fontWeight: "700", textAlign: "right" },
  playButton: {
    minHeight: 50,
    borderRadius: 15,
    backgroundColor: colors.cyan,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    marginTop: 4,
  },
  playButtonText: { color: colors.background, fontSize: 15, fontWeight: "900" },
  recentSection: { marginTop: 6, gap: 6 },
  recentTitle: { color: colors.text, fontSize: 13, fontWeight: "900", textAlign: "right" },
  recentList: { maxHeight: 190 },
  recentRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  recentCopy: { flex: 1, alignItems: "flex-end" },
  recentTop: { flexDirection: "row-reverse", alignItems: "center", gap: 6 },
  protocolBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "#113854",
  },
  protocolText: { color: colors.cyan, fontSize: 9, fontWeight: "900" },
  recentName: { color: colors.text, fontSize: 13, fontWeight: "800", flexShrink: 1 },
  recentUrl: { color: colors.muted, fontSize: 10, marginTop: 2 },
  removeRecent: { padding: 6 },
  pressed: { opacity: 0.72 },
});
