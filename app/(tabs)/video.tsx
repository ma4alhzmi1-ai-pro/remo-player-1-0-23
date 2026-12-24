import MaterialIcons from "@expo/vector-icons/MaterialIcons";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Alert, BackHandler, FlatList, Image, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { Artwork, colors, EmptyState, formatDuration, MediaRow, ActivePlayingBadge } from "@/components/remo-ui";
import { DuplicateCleanerModal } from "@/components/duplicate-cleaner-modal";
import { NetworkStreamModal } from "@/components/network-stream-modal";
import { SelectionToolbar } from "@/components/media-selection";
import { ScreenContainer } from "@/components/screen-container";
import { useLibrary } from "@/lib/library-context";
import { getMediaFolderName, getMediaFolderPath, groupMediaFolders, type MediaFolder } from "@/lib/media-folder-utils";
import { filterMediaItems, nextMediaSort, sortMediaItems, type MediaSort } from "@/lib/media-library-tools";
import { usePlayer } from "@/lib/player-context";
import type { MediaItem, Playlist } from "@/types/media";

type VideoView = "grid" | "list" | "folders" | "playlists";
type Folder = MediaFolder;
type VideoPlaylist = Playlist & { items: MediaItem[] };

const views: { id: VideoView; label: string; icon: keyof typeof MaterialIcons.glyphMap }[] = [
  { id: "grid", label: "شبكة", icon: "grid-view" },
  { id: "list", label: "قائمة", icon: "view-list" },
  { id: "folders", label: "مجلدات", icon: "folder" },
  { id: "playlists", label: "قوائم", icon: "queue-music" },
];

export default function VideoScreen() {
  const router = useRouter();
  const { folderPath } = useLocalSearchParams<{ folderPath?: string }>();
  const { items, playlists, importFiles, isRefreshing, refreshDeviceLibrary, regenerateThumbnail, addItemToPlaylist, createPlaylist, deleteMediaItems, secureItemIds, hideSecureFolder } = useLibrary();
  const { playItem, currentItem, isPlaying } = usePlayer();
  const openRequestRef = useRef(0);
  const [view, setView] = useState<VideoView>("grid");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<MediaSort>("recent");
  const [selectedFolderPath, setSelectedFolderPath] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [playlistTarget, setPlaylistTarget] = useState<MediaItem | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [streamModalOpen, setStreamModalOpen] = useState(false);
  const [cleanerModalOpen, setCleanerModalOpen] = useState(false);

  const videos = useMemo(() => sortMediaItems(items.filter((item) => item.mediaType === "video" && (!hideSecureFolder || !secureItemIds.includes(item.id))), sort), [items, sort, secureItemIds, hideSecureFolder]);
  const matchingVideos = useMemo(() => filterMediaItems(videos, query), [query, videos]);
  const folders = useMemo(() => groupMediaFolders(matchingVideos), [matchingVideos]);
  const videoPlaylists = useMemo<VideoPlaylist[]>(() => playlists.map((playlist) => ({
    ...playlist,
    items: playlist.itemIds.map((id) => items.find((item) => item.id === id)).filter((item): item is MediaItem => item?.mediaType === "video"),
  })).filter((playlist) => playlist.items.length > 0), [items, playlists]);
  const selectedFolder = useMemo(() => (selectedFolderPath ? folders.find((f) => f.path === selectedFolderPath) ?? null : null), [folders, selectedFolderPath]);
  const selectedPlaylist = useMemo(() => (selectedPlaylistId ? videoPlaylists.find((p) => p.id === selectedPlaylistId) ?? null : null), [videoPlaylists, selectedPlaylistId]);
  useFocusEffect(
    useCallback(() => {
      void refreshDeviceLibrary({ silent: true });
    }, [refreshDeviceLibrary])
  );


  useEffect(() => {
    if (!selectedFolderPath && !selectedPlaylistId) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (selectedFolderPath) { setSelectedFolderPath(null); return true; }
      if (selectedPlaylistId) { setSelectedPlaylistId(null); return true; }
      return false;
    });
    return () => sub.remove();
  }, [selectedFolderPath, selectedPlaylistId]);
  useEffect(() => {
    if (!folderPath) return;
    const folder = folders.find((candidate) => candidate.path === folderPath);
    if (!folder) return;
    setView("folders");
    setSelectedPlaylistId(null);
    setSelectedFolderPath(folder.path);
  }, [folderPath, folders]);
  const openVideo = async (item: MediaItem, source = matchingVideos, originFolderPath?: string) => {
    openRequestRef.current += 1;
    void playItem(item, source);
    const route = originFolderPath ? `/player/video?folderPath=${encodeURIComponent(originFolderPath)}` : "/player/video";
    router.push(route as never);
  };
  const goBack = () => router.canGoBack() ? router.back() : router.replace("/" as never);
  const addToPlaylist = async (playlistId: string) => {
    if (!playlistTarget) return;
    await addItemToPlaylist(playlistId, playlistTarget.id);
    setPlaylistTarget(null);
  };
  const createVideoPlaylist = async () => {
    const name = newPlaylistName.trim();
    if (!name || !playlistTarget) return;
    const created = await createPlaylist(name);
    if (!created) {
      Alert.alert("تعذر إنشاء القائمة", "اختر اسماً مختلفاً لقائمة التشغيل.");
      return;
    }
    await addItemToPlaylist(created.id, playlistTarget.id);
    setNewPlaylistName("");
    setPlaylistTarget(null);
  };
  const toggleSelection = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const beginSelection = (id: string) => setSelectedIds(new Set([id]));
  const shareSelected = async () => {
    const selected = matchingVideos.filter((item) => selectedIds.has(item.id));
    if (!selected.length || !(await Sharing.isAvailableAsync())) return;
    if (selected.length > 1) Alert.alert("مشاركة متعددة", "سيتم فتح المشاركة للملف الأول المحدد لأن مشاركة عدة ملفات تعتمد على دعم مزوّد الملفات في Android.");
    await Sharing.shareAsync(selected[0].uri, { dialogTitle: `مشاركة ${selected[0].title}`, mimeType: "video/*" });
  };
  const deleteSelected = () => Alert.alert("حذف الملفات", `هل تريد حذف ${selectedIds.size} ملف؟`, [{ text: "إلغاء", style: "cancel" }, { text: "حذف", style: "destructive", onPress: async () => { await deleteMediaItems([...selectedIds]); setSelectedIds(new Set()); } }]);

  if (selectedFolder) return <FolderDetail folder={selectedFolder} onBack={() => setSelectedFolderPath(null)} onOpenVideo={(item) => openVideo(item, selectedFolder.items, selectedFolder.path)} />;
  if (selectedPlaylist) return <PlaylistDetail playlist={selectedPlaylist} onBack={() => setSelectedPlaylistId(null)} onOpenVideo={(item) => openVideo(item, selectedPlaylist.items)} />;

  return <ScreenContainer className="px-0">
    {selectedIds.size ? <SelectionToolbar count={selectedIds.size} onClose={() => setSelectedIds(new Set())} onShare={() => void shareSelected()} onDelete={deleteSelected} /> : null}
    <FlatList
      key={`video-${view}`}
      data={(view === "grid" || view === "list" ? matchingVideos : view === "folders" ? folders : videoPlaylists) as (MediaItem | Folder | VideoPlaylist)[]}
      numColumns={view === "grid" ? 2 : 1}
      columnWrapperStyle={view === "grid" ? styles.gridRow : undefined}
      keyExtractor={(item) => "items" in item ? item.id : (item as MediaItem).id}
      renderItem={({ item }) => {
        if (view === "grid") {
          const isCurrent = Boolean(currentItem && (currentItem.id === (item as MediaItem).id || currentItem.uri === (item as MediaItem).uri));
          const mediaItem = item as MediaItem;
          return <VideoCard onThumbnailError={regenerateThumbnail} item={mediaItem} isCurrent={isCurrent} isPlaying={isPlaying} selected={selectedIds.has(mediaItem.id)} selectionMode={selectedIds.size > 0} onPress={() => selectedIds.size ? toggleSelection(mediaItem.id) : void openVideo(mediaItem)} onLongPress={() => beginSelection(mediaItem.id)} onAddToPlaylist={() => setPlaylistTarget(mediaItem)} />;
        }
        if (view === "list") {
          const mediaItem = item as MediaItem;
          const isCurrent = Boolean(currentItem && (currentItem.id === mediaItem.id || currentItem.uri === mediaItem.uri));
          return <MediaRow item={mediaItem} selected={selectedIds.has(mediaItem.id)} selectionMode={selectedIds.size > 0} isCurrent={isCurrent} isPlaying={isPlaying} onLongPress={() => beginSelection(mediaItem.id)} onPress={() => selectedIds.size ? toggleSelection(mediaItem.id) : void openVideo(mediaItem)} />;
        }
        if (view === "folders") {
          const folder = item as unknown as Folder;
          const isCurrent = Boolean(currentItem && folder.items.some((it) => it.id === currentItem.id || it.uri === currentItem.uri));
          return <FolderRow folder={folder} isCurrent={isCurrent} onPress={() => setSelectedFolderPath(folder.path)} />;
        }
        const pl = item as unknown as VideoPlaylist;
        const isCurrent = Boolean(currentItem && pl.items.some((it) => it.id === currentItem.id || it.uri === currentItem.uri));
        return <PlaylistRow playlist={pl} isCurrent={isCurrent} onPress={() => setSelectedPlaylistId(pl.id)} />;
      }}
      ListHeaderComponent={<>
        <View style={styles.header}>
          <Pressable onPress={goBack} style={styles.headerButton} accessibilityLabel="رجوع"><MaterialIcons name="arrow-forward" size={25} color={colors.text} /></Pressable>
          <Text style={styles.headerTitle}>الفيديو</Text>
          <View style={styles.headerActions}>
            <Pressable onPress={() => setStreamModalOpen(true)} style={styles.headerButton} accessibilityLabel="بث رابط شبكي"><MaterialIcons name="wifi-tethering" size={21} color={colors.cyan} /></Pressable>
            <Pressable onPress={() => setCleanerModalOpen(true)} style={styles.headerButton} accessibilityLabel="كاشف التكرارات"><MaterialIcons name="cleaning-services" size={20} color={colors.text} /></Pressable>
            <Pressable onPress={() => void refreshDeviceLibrary()} style={styles.headerButton} accessibilityLabel="فهرسة الفيديوهات"><MaterialIcons name={isRefreshing ? "sync" : "refresh"} size={22} color={colors.text} /></Pressable>
            <Pressable onPress={() => void importFiles()} style={styles.headerButton} accessibilityLabel="استيراد فيديو"><MaterialIcons name="add-circle-outline" size={25} color={colors.text} /></Pressable>
          </View>
        </View>
        <View style={styles.search}><MaterialIcons name="search" size={21} color={colors.muted} /><TextInput value={query} onChangeText={setQuery} placeholder="ابحث في فيديوهاتك" placeholderTextColor={colors.muted} style={styles.searchInput} textAlign="right" returnKeyType="search" /></View>
        <View style={styles.viewTabs}>{views.map((option) => <Pressable key={option.id} onPress={() => setView(option.id)} style={[styles.viewTab, view === option.id && styles.viewTabActive]}><MaterialIcons name={option.icon} size={18} color={view === option.id ? colors.background : colors.muted} /><Text style={[styles.viewTabText, view === option.id && styles.viewTabTextActive]}>{option.label}</Text></Pressable>)}</View>
        <View style={styles.libraryLine}><Text style={styles.libraryCount}>{view === "grid" || view === "list" ? `${matchingVideos.length} مقطع` : view === "folders" ? `${folders.length} مجلدات` : `${videoPlaylists.length} قوائم فيديو`}</Text><Pressable onPress={() => setSort((current) => nextMediaSort(current))} style={styles.sortButton} accessibilityLabel="تغيير ترتيب الفيديوهات"><MaterialIcons name="sort" size={17} color={colors.cyan} /><Text style={styles.sortText}>{sort === "recent" ? "الأحدث" : sort === "title" ? "العنوان" : "المدة"}</Text></Pressable><Text style={styles.libraryHint}>مكتبتك المحلية</Text></View>
      </>}
      ListEmptyComponent={<EmptyState icon={view === "folders" ? "folder" : view === "playlists" ? "queue-music" : "video-library"} title={query ? "لا توجد نتائج مطابقة" : view === "playlists" ? "لا توجد قوائم فيديو" : "لا توجد فيديوهات هنا"} description={query ? "جرّب كلمة أخرى أو امسح البحث للعودة إلى مكتبتك كاملة." : view === "playlists" ? "أضف مقطعاً إلى قائمة من زر القائمة على بطاقة الفيديو." : "استورد مقاطعك أو افحص مكتبة الجهاز لتظهر هنا."} actionLabel={query || view === "playlists" ? undefined : isRefreshing ? "جارِ الفهرسة..." : "فهرسة الفيديوهات"} onAction={query || view === "playlists" ? undefined : () => void refreshDeviceLibrary()} />}
      contentContainerStyle={[styles.list, view === "grid" && styles.gridList]}
    />
    <PlaylistPicker visible={Boolean(playlistTarget)} playlists={playlists} name={newPlaylistName} onNameChange={setNewPlaylistName} onChoose={(id) => void addToPlaylist(id)} onCreate={() => void createVideoPlaylist()} onClose={() => { setPlaylistTarget(null); setNewPlaylistName(""); }} />
    <NetworkStreamModal visible={streamModalOpen} onClose={() => setStreamModalOpen(false)} />
    <DuplicateCleanerModal visible={cleanerModalOpen} onClose={() => setCleanerModalOpen(false)} />
  </ScreenContainer>;
}

function FolderDetail({ folder, onBack, onOpenVideo }: { folder: Folder; onBack: () => void; onOpenVideo: (item: MediaItem) => void }) {
  const { currentItem, isPlaying } = usePlayer();
  const { deleteMediaItems } = useLibrary();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setSelectedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const share = async () => { const item = folder.items.find((candidate) => selectedIds.has(candidate.id)); if (item && await Sharing.isAvailableAsync()) await Sharing.shareAsync(item.uri, { dialogTitle: `مشاركة ${item.title}`, mimeType: "video/*" }); };
  const remove = () => Alert.alert("حذف الملفات", `هل تريد حذف ${selectedIds.size} ملف؟`, [{ text: "إلغاء", style: "cancel" }, { text: "حذف", style: "destructive", onPress: async () => { await deleteMediaItems([...selectedIds]); setSelectedIds(new Set()); onBack(); } }]);
  return <ScreenContainer className="px-0">{selectedIds.size ? <SelectionToolbar count={selectedIds.size} onClose={() => setSelectedIds(new Set())} onShare={() => void share()} onDelete={remove} /> : <DetailHeader title={folder.name} subtitle={`${folder.items.length} مقاطع فيديو · ${folder.path}`} onBack={onBack} />}<FlatList data={folder.items} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaRow item={item} selected={selectedIds.has(item.id)} selectionMode={selectedIds.size > 0} isCurrent={Boolean(currentItem && (currentItem.id === item.id || currentItem.uri === item.uri))} isPlaying={isPlaying} onLongPress={() => setSelectedIds(new Set([item.id]))} onPress={() => selectedIds.size ? toggle(item.id) : onOpenVideo(item)} />} contentContainerStyle={styles.detailList} /></ScreenContainer>;
}

function PlaylistDetail({ playlist, onBack, onOpenVideo }: { playlist: VideoPlaylist; onBack: () => void; onOpenVideo: (item: MediaItem) => void }) {
  const { currentItem, isPlaying } = usePlayer();
  return <ScreenContainer className="px-0"><DetailHeader title={playlist.name} subtitle={`${playlist.items.length} مقاطع فيديو`} onBack={onBack} /><FlatList data={playlist.items} keyExtractor={(item) => item.id} renderItem={({ item }) => <MediaRow item={item} isCurrent={Boolean(currentItem && (currentItem.id === item.id || currentItem.uri === item.uri))} isPlaying={isPlaying} onPress={() => onOpenVideo(item)} />} contentContainerStyle={styles.detailList} /></ScreenContainer>;
}

function DetailHeader({ title, subtitle, onBack }: { title: string; subtitle: string; onBack: () => void }) {
  return <View style={styles.detailHeader}><Pressable onPress={onBack} style={styles.headerButton}><MaterialIcons name="arrow-forward" size={24} color={colors.text} /></Pressable><View style={styles.detailCopy}><Text numberOfLines={1} style={styles.detailTitle}>{title}</Text><Text style={styles.detailSubtitle}>{subtitle}</Text></View></View>;
}

function VideoCard({ item, isCurrent = false, isPlaying = false, selected = false, selectionMode = false, onPress, onLongPress, onAddToPlaylist, onThumbnailError }: { item: MediaItem; isCurrent?: boolean; isPlaying?: boolean; selected?: boolean; selectionMode?: boolean; onPress: () => void; onLongPress: () => void; onAddToPlaylist: () => void; onThumbnailError?: (id: string) => void }) {
  const [thumbFailed, setThumbFailed] = useState(false);
  useEffect(() => { setThumbFailed(false); }, [item.thumbnailUri]);
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [styles.videoCard, isCurrent && styles.videoCardActive, selected && styles.videoCardSelected, pressed && styles.pressed]}>
      <View style={[styles.videoPreview, isCurrent && styles.videoPreviewActive]}>
        {item.thumbnailUri && !thumbFailed ? (
          <Image
            source={{ uri: item.thumbnailUri }}
            style={styles.thumbnail}
            onError={() => {
              setThumbFailed(true);
              onThumbnailError?.(item.id);
            }}
          />
        ) : (
          <Artwork item={item} size={60} onThumbnailError={onThumbnailError} />
        )}
        <View style={styles.playShade}>
          <MaterialIcons name={isCurrent && isPlaying ? "pause-circle-filled" : "play-circle-filled"} size={37} color="rgba(255,255,255,0.92)" />
        </View>
        <View style={styles.durationBadge}>
          <Text style={styles.durationText}>{item.duration ? formatDuration(item.duration) : "فيديو"}</Text>
        </View>
        {isCurrent && (
          <View style={styles.cardActiveIndicator}>
            <MaterialIcons name="graphic-eq" size={12} color="#08111F" />
            <Text style={styles.cardActiveText}>مشغّل</Text>
          </View>
        )}
        {selectionMode ? <View style={[styles.cardSelectionBox, selected && styles.cardSelectionBoxActive]}>{selected ? <MaterialIcons name="check" size={17} color={colors.background} /> : null}</View> : <Pressable onPress={(event) => { event.stopPropagation(); onAddToPlaylist(); }} style={styles.addToPlaylist} accessibilityLabel="إضافة إلى قائمة تشغيل"><MaterialIcons name="playlist-add" size={19} color={colors.text} /></Pressable>}
      </View>
      <Text numberOfLines={2} style={[styles.videoTitle, isCurrent && styles.videoTitleActive]}>{item.title}</Text>
      <Text numberOfLines={1} style={styles.videoMeta}>{getMediaFolderName(getMediaFolderPath(item.uri))}</Text>
    </Pressable>
  );
}

function FolderRow({ folder, isCurrent = false, onPress }: { folder: Folder; isCurrent?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.collectionRow, isCurrent && styles.collectionRowActive, pressed && styles.pressed]}>
      <View style={[styles.collectionIcon, isCurrent && styles.collectionIconActive]}>
        <MaterialIcons name={isCurrent ? "folder-special" : "folder"} size={28} color={isCurrent ? colors.cyan : "#B7C0CC"} />
      </View>
      <View style={styles.collectionCopy}>
        <View style={styles.collectionTitleRow}>
          {isCurrent && (
            <View style={styles.miniActiveDot}>
              <MaterialIcons name="graphic-eq" size={12} color={colors.cyan} />
            </View>
          )}
          <Text numberOfLines={1} style={[styles.collectionTitle, isCurrent && styles.collectionTitleActive]}>
            {folder.name}
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.collectionMeta}>{folder.items.length} مقاطع فيديو · {folder.path}</Text>
      </View>
      {isCurrent ? <ActivePlayingBadge label="مشغّل هنا" compact /> : <MaterialIcons name="chevron-left" size={23} color={colors.muted} />}
    </Pressable>
  );
}

function PlaylistRow({ playlist, isCurrent = false, onPress }: { playlist: VideoPlaylist; isCurrent?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.collectionRow, isCurrent && styles.collectionRowActive, pressed && styles.pressed]}>
      <View style={[styles.collectionIcon, styles.playlistIcon, isCurrent && styles.collectionIconActive]}>
        <MaterialIcons name="queue-music" size={26} color={colors.cyan} />
      </View>
      <View style={styles.collectionCopy}>
        <View style={styles.collectionTitleRow}>
          {isCurrent && (
            <View style={styles.miniActiveDot}>
              <MaterialIcons name="graphic-eq" size={12} color={colors.cyan} />
            </View>
          )}
          <Text numberOfLines={1} style={[styles.collectionTitle, isCurrent && styles.collectionTitleActive]}>
            {playlist.name}
          </Text>
        </View>
        <Text style={styles.collectionMeta}>{playlist.items.length} مقاطع فيديو</Text>
      </View>
      {isCurrent ? <ActivePlayingBadge label="مشغّل هنا" compact /> : <MaterialIcons name="chevron-left" size={23} color={colors.muted} />}
    </Pressable>
  );
}

function PlaylistPicker({ visible, playlists, name, onNameChange, onChoose, onCreate, onClose }: { visible: boolean; playlists: Playlist[]; name: string; onNameChange: (value: string) => void; onChoose: (id: string) => void; onCreate: () => void; onClose: () => void }) {
  return <Modal transparent animationType="slide" visible={visible} onRequestClose={onClose}><Pressable onPress={onClose} style={styles.modalBackdrop}><Pressable onPress={() => undefined} style={styles.pickerSheet}><Text style={styles.pickerTitle}>إضافة إلى قائمة تشغيل</Text>{playlists.map((playlist) => <Pressable key={playlist.id} onPress={() => onChoose(playlist.id)} style={styles.pickerRow}><MaterialIcons name="queue-music" size={20} color={colors.cyan} /><Text style={styles.pickerText}>{playlist.name}</Text><MaterialIcons name="chevron-left" size={20} color={colors.muted} /></Pressable>)}<View style={styles.createRow}><TextInput value={name} onChangeText={onNameChange} placeholder="اسم قائمة فيديو جديدة" placeholderTextColor={colors.muted} style={styles.createInput} textAlign="right" returnKeyType="done" onSubmitEditing={onCreate} /><Pressable onPress={onCreate} style={styles.createButton}><MaterialIcons name="add" size={20} color={colors.background} /></Pressable></View><Pressable onPress={onClose} style={styles.cancelButton}><Text style={styles.cancelText}>إلغاء</Text></Pressable></Pressable></Pressable></Modal>;
}

const styles = StyleSheet.create({
  header: { height: 66, paddingHorizontal: 16, flexDirection: "row-reverse", alignItems: "center", justifyContent: "space-between" }, headerTitle: { color: colors.text, fontSize: 24, fontWeight: "900" }, headerActions: { flexDirection: "row-reverse", gap: 3 }, headerButton: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface }, search: { minHeight: 49, marginHorizontal: 16, paddingHorizontal: 14, borderRadius: 16, flexDirection: "row-reverse", alignItems: "center", gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, searchInput: { flex: 1, minHeight: 44, color: colors.text, fontSize: 13 }, viewTabs: { marginTop: 13, marginHorizontal: 16, flexDirection: "row-reverse", gap: 8 }, viewTab: { flex: 1, minHeight: 39, borderRadius: 13, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row-reverse", alignItems: "center", justifyContent: "center", gap: 5 }, viewTabActive: { backgroundColor: colors.cyan, borderColor: colors.cyan }, viewTabText: { color: colors.muted, fontSize: 11, fontWeight: "800" }, viewTabTextActive: { color: colors.background }, libraryLine: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 10, flexDirection: "row-reverse", alignItems: "center", gap: 8 }, libraryCount: { color: colors.text, fontSize: 14, fontWeight: "900" }, libraryHint: { color: colors.muted, fontSize: 11, marginRight: "auto" }, sortButton: { minHeight: 30, paddingHorizontal: 8, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, flexDirection: "row-reverse", alignItems: "center", gap: 4 }, sortText: { color: colors.cyan, fontSize: 10, fontWeight: "800" }, list: { paddingBottom: 98 }, gridList: { paddingHorizontal: 12 }, gridRow: { gap: 10 }, videoCard: { flex: 1, maxWidth: "50%", padding: 4, marginBottom: 12 }, videoPreview: { height: 112, borderRadius: 15, overflow: "hidden", justifyContent: "center", alignItems: "center", backgroundColor: "#0D3E52", borderWidth: 1, borderColor: "#1B627D" }, thumbnail: { ...StyleSheet.absoluteFillObject, width: "100%", height: "100%" }, playShade: { position: "absolute", alignItems: "center", justifyContent: "center", width: 50, height: 50, borderRadius: 25, backgroundColor: "rgba(0,0,0,0.25)" }, durationBadge: { position: "absolute", bottom: 7, right: 7, paddingHorizontal: 6, minHeight: 21, borderRadius: 7, backgroundColor: "rgba(0,0,0,0.76)", justifyContent: "center" }, durationText: { color: colors.text, fontSize: 10, fontWeight: "800" }, addToPlaylist: { position: "absolute", top: 6, left: 6, width: 31, height: 31, borderRadius: 10, backgroundColor: "rgba(0,0,0,0.58)", alignItems: "center", justifyContent: "center" }, videoTitle: { color: colors.text, fontSize: 12, lineHeight: 18, fontWeight: "800", textAlign: "right", marginTop: 6 }, videoMeta: { color: colors.muted, fontSize: 10, lineHeight: 15, textAlign: "right" }, collectionRow: { minHeight: 76, paddingHorizontal: 16, backgroundColor: colors.surface, flexDirection: "row-reverse", alignItems: "center", gap: 12, borderBottomWidth: 1, borderColor: colors.border }, collectionIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: "#223148", alignItems: "center", justifyContent: "center" }, playlistIcon: { backgroundColor: "#102C3C" }, collectionCopy: { flex: 1, alignItems: "flex-end" }, collectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800", textAlign: "right" }, collectionMeta: { color: colors.muted, fontSize: 11, marginTop: 3 }, detailHeader: { minHeight: 74, paddingHorizontal: 16, flexDirection: "row-reverse", alignItems: "center", gap: 10 }, detailCopy: { flex: 1, alignItems: "flex-end" }, detailTitle: { color: colors.text, fontSize: 20, fontWeight: "900", textAlign: "right" }, detailSubtitle: { color: colors.muted, fontSize: 11, marginTop: 2 }, detailList: { paddingBottom: 94, borderTopWidth: 1, borderColor: colors.border }, modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", justifyContent: "flex-end" }, pickerSheet: { padding: 20, paddingBottom: 26, borderTopLeftRadius: 28, borderTopRightRadius: 28, backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border }, pickerTitle: { color: colors.text, fontSize: 18, fontWeight: "900", textAlign: "right", marginBottom: 8 }, pickerRow: { minHeight: 50, flexDirection: "row-reverse", alignItems: "center", gap: 10, borderBottomWidth: 1, borderColor: colors.border }, pickerText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: "800", textAlign: "right" }, createRow: { flexDirection: "row-reverse", gap: 8, marginTop: 15 }, createInput: { flex: 1, minHeight: 45, borderRadius: 13, paddingHorizontal: 12, color: colors.text, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, fontSize: 13 }, createButton: { width: 48, height: 45, borderRadius: 13, backgroundColor: colors.cyan, alignItems: "center", justifyContent: "center" }, cancelButton: { minHeight: 42, alignItems: "center", justifyContent: "center", marginTop: 8 }, cancelText: { color: colors.cyan, fontSize: 14, fontWeight: "900" }, pressed: { opacity: 0.65 },
  videoCardActive: {
    transform: [{ scale: 1.02 }],
  },
  videoPreviewActive: {
    borderColor: colors.cyan,
    borderWidth: 2,
  },
  videoCardSelected: {
    backgroundColor: "rgba(46, 197, 255, 0.1)",
    borderRadius: 14,
  },
  cardSelectionBox: {
    position: "absolute",
    top: 7,
    left: 7,
    width: 27,
    height: 27,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.text,
    backgroundColor: "rgba(1, 8, 16, 0.76)",
    alignItems: "center",
    justifyContent: "center",
  },
  cardSelectionBoxActive: {
    borderColor: colors.cyan,
    backgroundColor: colors.cyan,
  },
  videoTitleActive: {
    color: colors.cyan,
    fontWeight: "900",
  },
  cardActiveIndicator: {
    position: "absolute",
    top: 6,
    right: 6,
    flexDirection: "row-reverse",
    alignItems: "center",
    gap: 3,
    backgroundColor: colors.cyan,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cardActiveText: {
    color: "#08111F",
    fontSize: 9,
    fontWeight: "900",
  },
  collectionRowActive: {
    backgroundColor: "rgba(46, 197, 255, 0.08)",
    borderRightWidth: 3,
    borderRightColor: colors.cyan,
  },
  collectionIconActive: {
    backgroundColor: "rgba(46, 197, 255, 0.2)",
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
});
