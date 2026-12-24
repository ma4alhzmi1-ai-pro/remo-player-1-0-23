import AsyncStorage from "@react-native-async-storage/async-storage";
import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "@/components/remo-ui";
import { checkGithubForUpdate, openOfficialUpdate, type ReleaseFeed } from "@/lib/github-update-checker";

const DISMISSED_UPDATE_KEY = "remo.update.dismissedVersion.v1";

/**
 * Online update notification banner shown ONLY when a strictly newer release
 * is published to the official update feed (never pops up on current version).
 */
export function UpdateBanner() {
  const [release, setRelease] = useState<ReleaseFeed | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    let active = true;
    const run = async () => {
      const result = await checkGithubForUpdate();
      if (!active || result.status !== "available") return;
      try {
        const dismissedVersion = await AsyncStorage.getItem(DISMISSED_UPDATE_KEY);
        if (dismissedVersion === result.release.version) return;
      } catch {
        // show banner if storage unavailable
      }
      if (active) setRelease(result.release);
    };
    void run();
    return () => {
      active = false;
    };
  }, []);

  if (!release || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    void AsyncStorage.setItem(DISMISSED_UPDATE_KEY, release.version).catch(() => undefined);
  };

  const downloadUrl = release.apkUrl || release.releaseUrl;

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <Pressable
          onPress={handleDismiss}
          style={({ pressed }) => [styles.dismissBtn, pressed && styles.pressed]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="إخفاء إشعار التحديث"
        >
          <MaterialIcons name="close" size={18} color={colors.muted} />
          <Text style={styles.dismissText}>إخفاء</Text>
        </Pressable>
        <View style={styles.badge}>
          <MaterialIcons name="system-update" size={16} color="#06101A" />
          <Text style={styles.badgeText}>تحديث جديد v{release.version}</Text>
        </View>
      </View>

      <Text style={styles.title}>يتوفر إصدار أحدث من REMO PLAYER</Text>
      <Text numberOfLines={3} style={styles.notes}>
        {release.notes || "اضغط أدناه لتحميل أحدث نسخة من التطبيق مباشرةً."}
      </Text>

      <Pressable
        onPress={() => void openOfficialUpdate(downloadUrl)}
        style={({ pressed }) => [styles.downloadBtn, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="تحميل التحديث الجديد"
      >
        <MaterialIcons name="download" size={18} color="#06101A" />
        <Text style={styles.downloadText}>تحميل التحديث الآن</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 14,
    borderRadius: 18,
    backgroundColor: "rgba(12, 34, 52, 0.96)",
    borderWidth: 1,
    borderColor: "rgba(46, 197, 255, 0.55)",
    gap: 8,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  badge: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.cyan,
  },
  badgeText: {
    color: "#06101A",
    fontSize: 11,
    fontWeight: "900",
  },
  dismissBtn: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.08)",
  },
  dismissText: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: "800",
  },
  title: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "900",
    textAlign: "right",
  },
  notes: {
    color: "#CBD5E1",
    fontSize: 12,
    lineHeight: 18,
    textAlign: "right",
  },
  downloadBtn: {
    marginTop: 4,
    minHeight: 42,
    borderRadius: 13,
    backgroundColor: colors.cyan,
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  downloadText: {
    color: "#06101A",
    fontSize: 13,
    fontWeight: "900",
  },
  pressed: { opacity: 0.78 },
});
