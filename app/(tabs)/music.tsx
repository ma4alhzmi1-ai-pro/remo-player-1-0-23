import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Alert, BackHandler, FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { colors, EmptyState, MediaRow, ActivePlayingBadge } from "@/components/remo-ui";
import { DuplicateCleanerModal } from "@/components/duplicate-cleaner-modal";
import { SelectionToolbar } from "@/components/media-selection";
import { ScreenContainer } from "@/components/screen-container";
import { useLibrary } from "@/lib/library-context";
import { groupMediaFolders } from "@/lib/media-folder-utils";
import { filterMediaItems, nextMediaSort, sortMediaItems, type MediaSort } from "@/lib/media-library-tools";
import { usePlayer } from "@/lib/player-context";
import type { MediaItem } from "@/types/media";

type MusicView = "tracks" | "albums" | "artists" | "folders";
type Collection = MediaItem & { name: string; count: number; items: MediaItem[]; icon: keyof typeof MaterialIcons.glyphMap };
type Folder = MediaItem & { name: string; path: string; items: MediaItem[] };

const views: { id: MusicView; label: string }[] = [
  { id: "tracks", label: "الأغاني" },
  { id: "albums", label: "الألبومات" },
  { id: "artists", label: "الفنانون" },
  { id: "folders", label: "مجلدات" },
];

export default function MusicScreen() {
  const router = useRouter();
  const { folderPath } = useLocalSearchParams<{ folderPath?: string }>();
  const { items, importFiles, isRefreshing, refreshDeviceLibrary, deleteMediaItems, secureItemIds, hideSecureFolder } = useLibrary();
  const { playItem, currentItem, isPlaying } = usePlayer();
  const [activeView, setActiveView] = useState<MusicView>("tracks");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<MediaSort>("recent");
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null);
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [cleanerModalOpen, setCleanerModalOpen] = useState(false);
  const tracks = useMemo(() => sortMediaItems(items.filter((item) => item.mediaType === "audio" && (!hideSecureFolder || !secureItemIds.includes(item.id))), sort), [items, sort, secureItemIds, hideSecureFolder]);
  const artists = useMemo(() => groupTracks(tracks, "artist", "person-outline"), [tracks]);
  const albums = useMemo(() => groupTracks(tracks, "album", "album"), [tracks]);
  const folders = useMemo(() => groupFolders(tracks), [tracks]);
  const visibleTracks = useMemo(() => filterMediaItems(tracks, query), [query, tracks]);
  const visibleFolders = useMemo(() => folders.filter((folder) => !query.trim() || `${folder.title} ${folder.path}`.toLocaleLowerCase("ar").includes(query.trim().toLocaleLowerCase("ar"))), [folders, query]);
  const visibleAlbums = useMemo(() => albums.filter((album) => !query.trim() || album.name.toLocaleLowerCase("ar").includes(query.trim().toLocaleLowerCase("ar"))), [albums, query]);
  const visibleArtists = useMemo(() => artists.filter((artist) => !query.trim() || artist.name.toLocaleLowerCase("ar").includes(query.trim().toLocaleLowerCase("ar"))), [artists, query]);
  const selectedCollection = useMemo(() => {
    if (!selectedCollectionId) return null;
    return [...albums, ...artists].find((c) => c.id === selectedCollectionId) ?? null;
  }, [albums, artists, selectedCollectionId]);
  const selectedFolder = useMemo(() => (selectedFolderPath ? folders.find((f) => f.path === selectedFolderPath) ?? null : null), [folders, selectedFolderPath]);
  useFocusEffect(
    useCallback(() => {
      void refreshDeviceLibrary({ silent: true });
    }, [refreshDeviceLibrary])
  );

  useEffect(() => {
    if (!selectedCollectionId && !selectedFolderPath) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selectedCollectionId) { setSelectedCollectionId(null); return true; }
      if (selectedFolderPath) { setSelectedFolderPath(null); return true; }
      return false;
    });
    return () => sub.remove();
  }, [selectedCollectionId, selectedFolderPath]);
  useEffect(() => {
    if (!folderPath) return;
    const folder = folders.find((candidate) => candidate.path === folderPath);
    if (!folder) return;
    setActiveView("folders");
    setSelectedCollectionId(null);
    setSelectedFolderPath(folder.path);
  }, [folderPath, folders]);
  const openTrack = async (item: MediaItem, sourceQueue: MediaItem[] = tracks, originFolderPath?: string) => {
    void playItem(item, sourceQueue);
    const route = originFolderPath ? `/player/audio?folderPath=${encodeURIComponent(originFolderPath)}` : "/player/audio";
    router.push(route as never);
  };
  const toggleSelection = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const beginSelection = (id: string) => setSelectedIds(new Set([id]));
  const shareSelected = async () => { const selected = visibleTracks.filter((item) => selectedIds.has(item.id)); if (!selected.length || !(await Sharing.isAvailableAsync())) return; if (selected.length > 1) Alert.alert("مشاركة متعددة", "سيتم فتح المشاركة للملف الأول المحدد لأن مشاركة عدة ملفات تعتمد على دعم مزوّد الملفات في Android."); await Sharing.shareAsync(selected[0].uri, { dialogTitle: `مشاركة ${selected[0].title}`, mimeType: "audio/*" }); };
  const deleteSelected = () => Alert.alert("حذف الملفات", `هل تريد حذف ${selectedIds.size} ملف؟`, [{ text: "إلغاء", style: "cancel" }, { text: "حذف", style: "destructive", onPress: async () => { await deleteMediaItems([...selectedIds]); setSelectedIds(new Set()); } }]);

  if (selectedCollection) return <CollectionDetail title={selectedCollection.name} subtitle={`${selectedCollection.count} أغنيات`} items={selectedCollection.items} onBack={() => setSelectedCollectionId(null)} onOpenTrack={(item) => openTrack(item, selectedCollection.items)} />;
  if (selectedFolder) return <CollectionDetail title={selectedFolder.title} subtitle={`${selectedFolder.items.length} أغنيات · ${selectedFolder.path}`} items={selectedFolder.items} backLabel="العودة إلى المجلدات" onBack={() => setSelectedFolderPath(null)} onOpenTrack={(item) => openTrack(item, selectedFolder.items, selectedFolder.path)} />;

  return <ScreenContainer className="px-0">{selectedIds.size ? <SelectionToolbar count={selectedIds.size} onClose={() => setSelectedIds(new Set())} onShare={() => void shareSelected()} onDelete={deleteSelected} /> : null}<FlatList data={activeView === "tracks" ? visibleTracks : activeView === "folders" ? visibleFolders : activeView === "albums" ? visibleAlbums : visibleArtists} keyExtractor={(item) => "items" in item ? (item as unknown as Folder | Collection).name : (item as MediaItem).id} renderItem={({ item }) => {
    if ("items" in item && activeView === "folders") {
      const folder = item as unknown as Folder;
      const isCurrent = Boolean(currentItem && folder.items.some((it) => it.id === currentItem.id || it.uri === currentItem.uri));
      return <FolderRow folder={folder} isCurrent={isCurrent} onPress={() => setSelectedFolderPath(folder.path)} />;
    }
    if ("items" in item) {
      const collection = item as unknown as Collection;
      const isCurrent = Boolean(currentItem && collection.items.some((it) => it.id === currentItem.id || it.uri === currentItem.uri));
      return <CollectionRow collection={collection} isCurrent={isCurrent} onPress={() => setSelectedCollectionId(collection.id)} />;
    }
    const track = item as MediaItem;
    const isCurrentTrack = Boolean(currentItem && (currentItem.id === track.id || currentItem.uri === track.uri));
    return <MediaRow item={track} selected={selectedIds.has(track.id)} selectionMode={selectedIds.size > 0} isCurrent={isCurrentTrack} isPlaying={isPlaying} onLongPress={() => beginSelection(track.id)} onPress={() => selectedIds.size ? toggleSelection(track.id) : void openTrack(track, visibleTracks)} trailing={<MaterialIcons name="more-vert" size={22} color={colors.muted} />} />;
  }} ListHeaderComponent={<><View style={styles.header}><View style={styles.headerActions}><Pressable onPress={() => router.canGoBack() ? router.back() : router.replace("/" as never)} style={styles.headerButton} accessibilityLabel="رجوع"><MaterialIcons name="arrow-forward" size={25} color={colors.text} /></Pressable><Pressable onPress={() => router.push("/settings" as never)} style={styles.headerButton}><MaterialIcons name="more-vert" size={25} color={colors.text} /></Pressable></View><View style={styles.headerActions}><Pressable onPress={() => router.push("/player/equalizer" as never)} style={styles.headerButton} accessibilityLabel="المعادل الصوتي"><MaterialIcons name="graphic-eq" size={22} color={colors.cyan} /></Pressable><Pressable onPress={() => setCleanerModalOpen(true)} style={styles.headerButton} accessibilityLabel="كاشف التكرارات"><MaterialIcons name="cleaning-services" size={20} color={colors.text} /></Pressable><Pressable onPress={() => router.push("/playlists" as never)} style={styles.headerButton} accessibilityLabel="قوائم التشغيل"><MaterialIcons name="queue-music" size={24} color={colors.text} /></Pressable><Pressable onPress={() => void importFiles()} style={styles.headerButton} accessibilityLabel="استيراد صوت"><MaterialIcons name="add-circle-outline" size={25} color={colors.text} /></Pressable></View></View><View style={styles.search}><MaterialIcons name="search" size={23} color={colors.muted} /><TextInput value={query} onChangeText={setQuery} placeholder="ابحث في الموسيقى والمجلدات" placeholderTextColor={colors.muted} style={styles.searchInput} textAlign="right" returnKeyType="search" /></View><View style={styles.tabs}>{views.map((view) => <Pressable key={view.id} onPress={() => setActiveView(view.id)} style={styles.tab}><Text style={[styles.tabText, activeView === view.id && styles.tabTextActive]}>{view.label}</Text>{activeView === view.id ? <View style={styles.tabLine} /> : null}</Pressable>)}</View><View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{activeView === "folders" ? `المجلدات · ${visibleFolders.length}` : activeView === "artists" ? `الفنانون · ${visibleArtists.length}` : activeView === "albums" ? `الألبومات · ${visibleAlbums.length}` : `الأغاني · ${visibleTracks.length}`}</Text><Pressable onPress={() => setSort((current) => nextMediaSort(current))} style={styles.sortButton} accessibilityLabel="تغيير ترتيب الموسيقى"><MaterialIcons name="sort" size={17} color={colors.cyan} /><Text style={styles.sortText}>{sort === "recent" ? "الأحدث" : sort === "title" ? "العنوان" : "المدة"}</Text></Pressable><Text style={styles.sectionHint}>مكتبتك المحلية</Text></View></>} ListEmptyComponent={<EmptyState icon="library-music" title={query ? "لا توجد نتائج مطابقة" : "لا توجد موسيقى هنا"} description={query ? "جرّب كلمة أخرى أو امسح البحث للعودة إلى مكتبتك كاملة." : activeView === "folders" ? "افحص مكتبة جهازك أو استورد ملفات لإظهار المجلدات الموسيقية." : "استورد ملفات صوتية أو افحص موسيقى جهازك لإظهارها هنا."} actionLabel={query ? undefined : isRefreshing ? "جارِ الفهرسة..." : "فهرسة الموسيقى"} onAction={query ? undefined : () => void refreshDeviceLibrary()} />} ItemSeparatorComponent={() => <View style={styles.separator} />} contentContainerStyle={styles.list} /><DuplicateCleanerModal visible={cleanerModalOpen} onClose={() => setCleanerModalOpen(false)} /></ScreenContainer>;
}

function CollectionDetail({ title, subtitle, items, backLabel = "العودة", onBack, onOpenTrack }: { title: string; subtitle: string; items: MediaItem[]; backLabel?: string; onBack: () => void; onOpenTrack: (item: MediaItem) => Promise<void> }) { const { currentItem, isPlaying } = usePlayer(); const { deleteMediaItems } = useLibrary(); const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set()); const toggle = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }); const share = async () => { const item = items.find((candidate) => selectedIds.has(candidate.id)); if (item && await Sharing.isAvailableAsync()) await Sharing.shareAsync(item.uri, { dialogTitle: `مشاركة ${item.title}`, mimeType: "audio/*" }); }; const remove = () => Alert.alert("حذف الملفات", `هل تريد حذف ${selectedIds.size} ملف؟`, [{ text: "إلغاء", style: "cancel" }, { text: "حذف", style: "destructive", onPress: async () => { const deleted = await deleteMediaItems([...selectedIds]); setSelectedIds(new Set()); if (deleted >= items.length) onBack(); } }]); return <ScreenContainer className="px-0">{selectedIds.size ? <SelectionToolbar count={selectedIds.size} onClose={() => setSelectedIds(new Set())} onShare={() => void share()} onDelete={remove} /> : <View style={styles.detailHeader}><Pressable onPress={onBack} style={styles.folderBackButton} accessibilityLabel={backLabel}><MaterialIcons name="arrow-forward" size={22} color={colors.text} /><Text style={styles.folderBackText}>{backLabel}</Text></Pressable><View style={styles.detailTitleWrap}><Text numberOfLines={1} style={styles.detailTitle}>{title}</Text><Text style={styles.detailSubtitle}>{subtitle}</Text></View></View>}<FlatList data={items} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaRow item={item} selected={selectedIds.has(item.id)} selectionMode={selectedIds.size > 0} isCurrent={Boolean(currentItem && (currentItem.id === item.id || currentItem.uri === item.uri))} isPlaying={isPlaying} onLongPress={() => setSelectedIds(new Set([item.id]))} onPress={() => selectedIds.size ? toggle(item.id) : void onOpenTrack(item)} />} contentContainerStyle={styles.detailList} /></ScreenContainer>; }

function CollectionRow({ collection, onPress, isCurrent = false }: { collection: Collection; onPress: () => void; isCurrent?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.collectionRow, isCurrent && styles.collectionRowActive, pressed && styles.pressed]}>
      <View style={styles.collectionTrailing}>
        {isCurrent ? <ActivePlayingBadge label="مشغّل هنا" compact /> : <MaterialIcons name="more-vert" size={22} color={colors.muted} />}
      </View>
      <View style={styles.collectionCopy}>
        <View style={styles.collectionTitleRow}>
          {isCurrent && (
            <View style={styles.miniActiveDot}>
              <MaterialIcons name="graphic-eq" size={12} color={colors.cyan} />
            </View>
          )}
          <Text numberOfLines={1} style={[styles.collectionTitle, isCurrent && styles.collectionTitleActive]}>
            {collection.name}
          </Text>
        </View>
        <Text style={styles.collectionMeta}>{collection.count} أغنيات</Text>
      </View>
      <View style={[styles.collectionIcon, isCurrent && styles.collectionIconActive]}>
        <MaterialIcons name={collection.icon} size={25} color={isCurrent ? colors.cyan : "#B7C0CC"} />
      </View>
    </Pressable>
  );
}

function FolderRow({ folder, onPress, isCurrent = false }: { folder: Folder; onPress: () => void; isCurrent?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.collectionRow, isCurrent && styles.collectionRowActive, pressed && styles.pressed]}>
      <View style={styles.collectionTrailing}>
        {isCurrent ? <ActivePlayingBadge label="مشغّل هنا" compact /> : <MaterialIcons name="more-vert" size={22} color={colors.muted} />}
      </View>
      <View style={styles.collectionCopy}>
        <View style={styles.collectionTitleRow}>
          {isCurrent && (
            <View style={styles.miniActiveDot}>
              <MaterialIcons name="graphic-eq" size={12} color={colors.cyan} />
            </View>
          )}
          <Text numberOfLines={1} style={[styles.collectionTitle, isCurrent && styles.collectionTitleActive]}>
            {folder.title}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.collectionMeta}>
          {folder.items.length} أغنيات · {folder.path}
        </Text>
      </View>
      <View style={[styles.collectionIcon, isCurrent && styles.collectionIconActive]}>
        <MaterialIcons name={isCurrent ? "folder-special" : "folder"} size={28} color={isCurrent ? colors.cyan : "#B7C0CC"} />
      </View>
    </Pressable>
  );
}
function groupTracks(tracks: MediaItem[], key: "artist" | "album", icon: Collection["icon"]): Collection[] { const groups = new Map<string, MediaItem[]>(); tracks.forEach((track) => groups.set(track[key], [...(groups.get(track[key]) ?? []), track])); return Array.from(groups.entries()).map(([name, groupItems]) => ({ id: `music-${key}:${name}`, title: name, artist: "", album: "", uri: "", duration: 0, mediaType: "audio" as const, addedAt: Math.max(...groupItems.map((item) => item.addedAt), 0), name, count: groupItems.length, items: groupItems, icon })).sort((a, b) => a.name.localeCompare(b.name, "ar")); }
function groupFolders(tracks: MediaItem[]): Folder[] { return groupMediaFolders(tracks).map((folder) => ({ id: `music-${folder.id}`, title: folder.name, artist: "", album: "", uri: folder.path, duration: 0, mediaType: "audio" as const, addedAt: Math.max(...folder.items.map((item) => item.addedAt), 0), name: folder.path, path: folder.path, items: folder.items })); }

const styles = StyleSheet.create({ header: { height: 62, paddingHorizontal: 18, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" }, headerActions: { flexDirection: "row-reverse", gap: 4 }, headerButton: { width: 39, height: 39, borderRadius: 18, alignItems: "center", justifyContent: "center" }, folderBackButton: { minHeight: 39, paddingHorizontal: 11, borderRadius: 14, alignItems: "center", justifyContent: "center", flexDirection: "row-reverse", gap: 5, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, folderBackText: { color: colors.cyan, fontSize: 11, fontWeight: "900" }, search: { minHeight: 49, marginHorizontal: 16, paddingHorizontal: 14, borderRadius: 16, flexDirection: "row-reverse", alignItems: "center", gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, searchInput: { flex: 1, minHeight: 44, color: colors.text, fontSize: 13 }, tabs: { flexDirection: "row-reverse", marginTop: 13, borderBottomWidth: 1, borderColor: colors.border }, tab: { flex: 1, height: 45, alignItems: "center", justifyContent: "center", position: "relative" }, tabText: { color: colors.muted, fontSize: 13, fontWeight: "700" }, tabTextActive: { color: colors.text, fontWeight: "900" }, tabLine: { position: "absolute", bottom: 0, width: "72%", height: 3, borderRadius: 2, backgroundColor: colors.cyan }, sectionHeader: { flexDirection: "row-reverse", alignItems: "center", gap: 8, paddingHorizontal: 18, paddingTop: 17, paddingBottom: 8 }, sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "900" }, sectionHint: { color: colors.muted, fontSize: 11, marginRight: "auto" }, sortButton: { minHeight: 30, paddingHorizontal: 8, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row-reverse", alignItems: "center", gap: 4 }, sortText: { color: colors.cyan, fontSize: 10, fontWeight: "800" }, list: { paddingBottom: 96 }, separator: { height: 1, backgroundColor: colors.border }, collectionRow: { minHeight: 74, paddingHorizontal: 16, backgroundColor: colors.background, flexDirection: "row-reverse", alignItems: "center", gap: 12 }, collectionIcon: { width: 45, alignItems: "center", justifyContent: "center" }, collectionCopy: { flex: 1, alignItems: "flex-end" }, collectionTitle: { color: colors.text, fontSize: 16, fontWeight: "700", textAlign: "right" }, collectionMeta: { color: colors.muted, fontSize: 11, lineHeight: 17 }, detailHeader: { minHeight: 74, paddingHorizontal: 16, flexDirection: "row-reverse", alignItems: "center", gap: 10 }, detailTitleWrap: { flex: 1, alignItems: "flex-end" }, detailTitle: { color: colors.text, fontSize: 20, lineHeight: 27, fontWeight: "900" }, detailSubtitle: { color: colors.muted, fontSize: 11, lineHeight: 17 }, detailList: { paddingBottom: 94, borderTopWidth: 1, borderColor: colors.border }, pressed: { opacity: 0.66 },
  collectionRowActive: {
    backgroundColor: "rgba(46, 197, 255, 0.08)",
    borderRightWidth: 3,
    borderRightColor: colors.cyan,
  },
  collectionIconActive: {
    backgroundColor: "rgba(46, 197, 255, 0.15)",
    borderRadius: 14,
  },
  collectionTitleRow: {
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 6,
  },
  collectionTitleActive: {
    color: colors.cyan,
    fontWeight: "900",
  },
  miniActiveDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: "rgba(46, 197, 255, 0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
  collectionTrailing: {
    minWidth: 44,
    alignItems: "flex-start",
  },
});
