import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, formatDuration } from "@/components/remo-ui";
import { cleanOrphanedCacheFiles, getCacheSizeInfo } from "@/lib/cache-cleaner";
import { findDuplicateMediaGroups } from "@/lib/duplicate-media";
import { useLibrary } from "@/lib/library-context";

export function DuplicateCleanerModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { items, deleteMediaItems } = useLibrary();
  const [cacheSizeText, setCacheSizeText] = useState("...");
  const [busy, setBusy] = useState(false);

  const duplicateGroups = useMemo(() => findDuplicateMediaGroups(items), [items]);
  const duplicateIds = useMemo(
    () => duplicateGroups.flatMap((group) => group.duplicates.map((item) => item.id)),
    [duplicateGroups]
  );

  const refreshCache = async () => {
    const info = await getCacheSizeInfo();
    setCacheSizeText(info.formattedSize);
  };

  useEffect(() => {
    if (visible) void refreshCache();
  }, [visible]);

  const handleCleanCache = async () => {
    setBusy(true);
    try {
      const result = await cleanOrphanedCacheFiles();
      await refreshCache();
      const mb = (result.freedBytes / (1024 * 1024)).toFixed(1);
      Alert.alert(
        "تنظيف الذاكرة المؤقتة",
        result.deletedCount > 0
          ? `تم مسح ${result.deletedCount} ملف مؤقت وتحرير ${mb} MB من مساحة الهاتف.`
          : "الذاكرة المؤقتة نظيفة بالفعل ولا توجد ملفات عالقة."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDuplicates = () => {
    if (!duplicateIds.length) return;
    Alert.alert(
      "حذف النسخ المكررة",
      `سيتم الاحتفاظ بالنسخة الأصلية في كل مجموعة وحذف ${duplicateIds.length} ملف مكرر من الجهاز نهائياً.`,
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "حذف المكررات",
          style: "destructive",
          onPress: async () => {
            setBusy(true);
            try {
              const removed = await deleteMediaItems(duplicateIds);
              Alert.alert("اكتمل التنظيف", `تم حذف ${removed} نسخة مكررة بنجاح.`);
            } finally {
              setBusy(false);
            }
          },
        },
      ]
    );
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
              <Text style={styles.title}>كاشف التكرارات وتنظيف المساحة</Text>
              <Text style={styles.subtitle}>تحرير مساحة التخزين من النسخ المكررة والملفات المؤقتة</Text>
            </View>
            <View style={styles.headerIcon}>
              <MaterialIcons name="cleaning-services" size={23} color={colors.cyan} />
            </View>
          </View>

          <View style={styles.cacheCard}>
            <Pressable
              onPress={() => void handleCleanCache()}
              disabled={busy}
              style={({ pressed }) => [styles.cacheAction, pressed && styles.pressed]}
            >
              {busy ? <ActivityIndicator size="small" color={colors.background} /> : <Text style={styles.cacheActionText}>تنظيف الآن</Text>}
            </Pressable>
            <View style={styles.cacheCopy}>
              <Text style={styles.cacheTitle}>الملفات المؤقتة ({cacheSizeText})</Text>
              <Text style={styles.cacheSub}>تنظيف مخلفات التحويل والنسخ المؤقتة</Text>
            </View>
          </View>

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionCount}>{duplicateIds.length} ملف مكرر</Text>
            <Text style={styles.sectionTitle}>الوسائط المكررة ({duplicateGroups.length} مجموعة)</Text>
          </View>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {duplicateGroups.length === 0 ? (
              <View style={styles.emptyBox}>
                <MaterialIcons name="verified" size={34} color="#39D353" />
                <Text style={styles.emptyTitle}>مكتبتك خالية من التكرارات</Text>
                <Text style={styles.emptySub}>لم يتم العثور على ملفات فيديو أو صوت متكررة بالاسم والمدة نفسها.</Text>
              </View>
            ) : (
              duplicateGroups.map((group) => (
                <View key={group.key} style={styles.groupCard}>
                  <View style={styles.groupHeader}>
                    <View style={styles.countBadge}>
                      <Text style={styles.countBadgeText}>+{group.duplicates.length} مكرر</Text>
                    </View>
                    <Text numberOfLines={1} style={styles.groupTitle}>{group.title}</Text>
                    <MaterialIcons name={group.mediaType === "video" ? "movie" : "music-note"} size={18} color={colors.cyan} />
                  </View>
                  <Text numberOfLines={1} style={styles.groupMeta}>
                    الأصل المحفوظ: {group.keeper.album} · {formatDuration(group.keeper.duration)}
                  </Text>
                </View>
              ))
            )}
          </ScrollView>

          {duplicateIds.length > 0 ? (
            <Pressable
              onPress={handleDeleteDuplicates}
              disabled={busy}
              style={({ pressed }) => [styles.deleteAllButton, pressed && styles.pressed]}
            >
              <MaterialIcons name="delete-sweep" size={21} color="#FFFFFF" />
              <Text style={styles.deleteAllText}>حذف {duplicateIds.length} نسخة مكررة</Text>
            </Pressable>
          ) : null}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.72)", justifyContent: "flex-end" },
  sheet: {
    maxHeight: "86%",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: "#0D1A2B",
    borderTopWidth: 1,
    borderColor: "#1F4B6E",
    padding: 20,
    paddingBottom: 28,
    gap: 12,
  },
  header: { flexDirection: "row-reverse", alignItems: "center", gap: 10 },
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
  cacheCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 12,
  },
  cacheCopy: { flex: 1, alignItems: "flex-end" },
  cacheTitle: { color: colors.text, fontSize: 14, fontWeight: "900", textAlign: "right" },
  cacheSub: { color: colors.muted, fontSize: 11, textAlign: "right", marginTop: 2 },
  cacheAction: {
    minWidth: 94,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: colors.cyan,
    alignItems: "center",
    justifyContent: "center",
  },
  cacheActionText: { color: colors.background, fontSize: 12, fontWeight: "900" },
  sectionHeader: { flexDirection: "row-reverse", justifyContent: "space-between", alignItems: "center", marginTop: 2 },
  sectionTitle: { color: colors.text, fontSize: 14, fontWeight: "900" },
  sectionCount: { color: colors.cyan, fontSize: 12, fontWeight: "800" },
  list: { maxHeight: 250 },
  emptyBox: {
    paddingVertical: 28,
    paddingHorizontal: 18,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: { color: colors.text, fontSize: 15, fontWeight: "900" },
  emptySub: { color: colors.muted, fontSize: 12, textAlign: "center", lineHeight: 18 },
  groupCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 8,
    gap: 4,
  },
  groupHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 8 },
  groupTitle: { flex: 1, color: colors.text, fontSize: 13, fontWeight: "800", textAlign: "right" },
  countBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, backgroundColor: "rgba(239,68,68,0.18)" },
  countBadgeText: { color: "#FCA5A5", fontSize: 10, fontWeight: "900" },
  groupMeta: { color: colors.muted, fontSize: 11, textAlign: "right" },
  deleteAllButton: {
    minHeight: 48,
    borderRadius: 14,
    backgroundColor: "#DC2626",
    flexDirection: "row-reverse",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  deleteAllText: { color: "#FFFFFF", fontSize: 14, fontWeight: "900" },
  pressed: { opacity: 0.72 },
});
