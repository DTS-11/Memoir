import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Haptics from "expo-haptics";
import { useTheme } from "../../src/theme/ThemeProvider";
import { PhotoGrid } from "../../src/components/PhotoGrid";
import { GlassView } from "../../src/components/GlassView";
import { EmptyState } from "../../src/components/EmptyState";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { useAlbums } from "../../src/hooks/useAlbums";
import { useSettings } from "../../src/hooks/useSettings";
import { photoToParams } from "../../src/utils/photoParams";
import { setViewerSession } from "../../src/services/viewerSession";
import { semantic } from "../../src/theme/tokens";

const PAGE_SIZE = 200;
const SORT_KEY =
  Platform.OS === "android"
    ? MediaLibrary.SortBy.modificationTime
    : MediaLibrary.SortBy.creationTime;

export default function AlbumScreen() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { favoriteIds, setFavoritesBulk, moveToRecentlyDeletedBulk, mediaVersion } =
    usePhotos();
  const { removeFromAlbum, deleteAlbum } = useAlbums(true, mediaVersion);
  const { settings, togglePinnedAlbum, toggleExcludedAlbum } = useSettings();
  const isPinned = id ? settings.pinnedAlbumIds.includes(id) : false;
  const isExcluded = id ? settings.excludedAlbumIds.includes(id) : false;

  const [photos, setPhotos] = useState<Photo[]>([]);
  const [endCursor, setEndCursor] = useState<string | undefined>(undefined);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [initialLoaded, setInitialLoaded] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const fetchPage = useCallback(
    async (cursor: string | undefined, replace: boolean) => {
      if (!id) return;
      if (!replace && (loadingMore || !hasMore)) return;
      setLoadingMore(true);
      try {
        const res = await MediaLibrary.getAssetsAsync({
          album: id,
          first: PAGE_SIZE,
          after: cursor,
          mediaType: ["photo", "video"],
          sortBy: [[SORT_KEY, false]],
        });
        const mapped: Photo[] = res.assets
          .map((a) => ({
            id: a.id,
            uri: a.uri,
            width: a.width,
            height: a.height,
            creationTime:
              a.creationTime > 0
                ? a.creationTime
                : a.modificationTime > 0
                  ? a.modificationTime
                  : Date.now(),
            modificationTime: a.modificationTime,
            duration: a.duration,
            mediaType: a.mediaType,
            filename: a.filename,
          }))
          .sort((a, b) => b.creationTime - a.creationTime);
        setPhotos((prev) => {
          const merged = replace ? mapped : [...prev, ...mapped];
          const seen = new Set<string>();
          const deduped: Photo[] = [];
          for (const p of merged) {
            if (seen.has(p.id)) continue;
            seen.add(p.id);
            deduped.push(p);
          }
          return deduped;
        });
        setEndCursor(res.endCursor);
        setHasMore(res.hasNextPage);
      } catch {
      } finally {
        setLoadingMore(false);
        setInitialLoaded(true);
      }
    },
    [id, hasMore, loadingMore],
  );

  useEffect(() => {
    fetchPage(undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, mediaVersion]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await fetchPage(undefined, true);
    } finally {
      setRefreshing(false);
    }
  }, [fetchPage]);

  const displayPhotos = useMemo(
    () => (sortAsc ? [...photos].reverse() : photos),
    [photos, sortAsc],
  );

  const onPressPhoto = useCallback(
    (p: Photo) => {
      setViewerSession({
        photos: displayPhotos,
        title: title || "Album",
        mode: "collection",
      });
      router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
    },
    [displayPhotos, title],
  );

  const toggleSelect = useCallback((p: Photo) => {
    Haptics.selectionAsync();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(p.id)) next.delete(p.id);
      else next.add(p.id);
      return next;
    });
  }, []);

  const enterSelect = useCallback((p?: Photo) => {
    setSelecting(true);
    setSelectedIds(p ? new Set([p.id]) : new Set());
    Haptics.selectionAsync();
  }, []);

  const cancelSelect = useCallback(() => {
    setSelecting(false);
    setSelectedIds(new Set());
  }, []);

  const favoriteSelected = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    const allFav = ids.every((i) => favoriteIds.has(i));
    setFavoritesBulk(ids, !allFav);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    cancelSelect();
  }, [cancelSelect, favoriteIds, selectedIds, setFavoritesBulk]);

  const addSelectedToAlbum = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    router.push({
      pathname: "/add-to-album",
      params: { ids: JSON.stringify(ids), sourceAlbumId: id },
    });
    cancelSelect();
  }, [cancelSelect, id, selectedIds]);

  const removeSelectedFromAlbum = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (!id || !ids.length) return;
    Alert.alert(
      `Remove ${ids.length} Item${ids.length === 1 ? "" : "s"}?`,
      "They will be removed from this album.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
            const ok = await removeFromAlbum(id, ids);
            if (ok) {
              setPhotos((prev) => prev.filter((p) => !selectedIds.has(p.id)));
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
            cancelSelect();
          },
        },
      ],
    );
  }, [cancelSelect, id, removeFromAlbum, selectedIds]);

  const openAlbumMenu = useCallback(() => {
    if (!id) return;
    Haptics.selectionAsync();
    Alert.alert(title || "Album", undefined, [
      {
        text: isPinned ? "Unpin Album" : "Pin Album to Top",
        onPress: () => togglePinnedAlbum(id),
      },
      {
        text: isExcluded ? "Show in Library Timeline" : "Hide from Library Timeline",
        onPress: () => toggleExcludedAlbum(id),
      },
      {
        text: "Delete Album",
        style: "destructive",
        onPress: () => {
          Alert.alert(
            `Delete "${title || "Album"}"?`,
            "The album folder will be deleted.",
            [
              { text: "Cancel", style: "cancel" },
              {
                text: "Delete",
                style: "destructive",
                onPress: async () => {
                  const ok = await deleteAlbum(id);
                  if (ok) router.back();
                  else
                    Alert.alert(
                      "Could Not Delete",
                      "Android prevented deleting this album.",
                    );
                },
              },
            ],
          );
        },
      },
      { text: "Cancel", style: "cancel" },
    ]);
  }, [
    deleteAlbum,
    id,
    isExcluded,
    isPinned,
    title,
    toggleExcludedAlbum,
    togglePinnedAlbum,
  ]);

  const deleteSelected = useCallback(() => {
    const list = displayPhotos.filter((p) => selectedIds.has(p.id));
    if (!list.length) return;
    Alert.alert(
      `Delete ${list.length} Item${list.length === 1 ? "" : "s"}?`,
      "They'll be moved to Recently Deleted for 30 days.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            moveToRecentlyDeletedBulk(list);
            setPhotos((prev) => prev.filter((p) => !selectedIds.has(p.id)));
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            cancelSelect();
          },
        },
      ],
    );
  }, [cancelSelect, displayPhotos, moveToRecentlyDeletedBulk, selectedIds]);

  const headerHeight = insets.top + 60;
  const bottomPadding = insets.bottom + (selecting ? 92 : 32);
  const hasSelection = selectedIds.size > 0;
  const allFav = hasSelection && Array.from(selectedIds).every((i) => favoriteIds.has(i));

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      {displayPhotos.length > 0 ? (
        <PhotoGrid
          photos={displayPhotos}
          family="days"
          onPressPhoto={onPressPhoto}
          onLongPressPhoto={(p) => !selecting && enterSelect(p)}
          onToggleSelect={toggleSelect}
          onEndReached={() => fetchPage(endCursor, false)}
          contentTopPadding={headerHeight}
          contentBottomPadding={bottomPadding}
          selectedIds={selectedIds}
          favoriteIds={favoriteIds}
          inSelectMode={selecting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
        />
      ) : (
        <View style={[styles.fill, { paddingTop: headerHeight }]}>
          <EmptyState
            icon="images-outline"
            title={initialLoaded ? "No photos in this album" : "Loading album…"}
          />
        </View>
      )}

      <GlassView
        intensity={84}
        style={[
          styles.header,
          { paddingTop: insets.top + 8, borderBottomColor: colors.glassBorder },
        ]}
      >
        {selecting ? (
          <>
            <Pressable onPress={cancelSelect} hitSlop={10} style={styles.headerSide}>
              <Text style={[typography.body, { color: colors.accent }]}>Cancel</Text>
            </Pressable>
            <View style={styles.headerCenter}>
              <Text
                style={[typography.headline, { color: colors.text }]}
                numberOfLines={1}
              >
                {selectedIds.size > 0 ? `${selectedIds.size} Selected` : "Select Items"}
              </Text>
            </View>
            <Pressable
              onPress={() =>
                setSelectedIds(
                  selectedIds.size === displayPhotos.length
                    ? new Set()
                    : new Set(displayPhotos.map((p) => p.id)),
                )
              }
              hitSlop={10}
              style={styles.headerSide}
            >
              <Text
                style={[typography.body, { color: colors.accent, textAlign: "right" }]}
              >
                {selectedIds.size === displayPhotos.length ? "None" : "All"}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              onPress={() => router.back()}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={10}
              style={styles.backBtn}
            >
              <Ionicons name="chevron-back" size={24} color={colors.accent} />
            </Pressable>
            <View style={styles.headerCenter}>
              <Text
                style={[typography.headline, { color: colors.text }]}
                numberOfLines={1}
              >
                {title || "Album"}
              </Text>
              <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                {photos.length}
                {hasMore ? "+" : ""} item{photos.length === 1 ? "" : "s"}
              </Text>
            </View>
            <View style={styles.rightActions}>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setSortAsc((v) => !v);
                }}
                accessibilityRole="button"
                accessibilityLabel={sortAsc ? "Sort newest first" : "Sort oldest first"}
                hitSlop={8}
                style={[styles.iconPill, { backgroundColor: colors.accentMuted }]}
              >
                <Ionicons
                  name={sortAsc ? "arrow-up-outline" : "arrow-down-outline"}
                  size={16}
                  color={colors.text}
                />
              </Pressable>
              {displayPhotos.length > 0 && (
                <Pressable
                  onPress={() => enterSelect()}
                  hitSlop={8}
                  style={[styles.textPill, { backgroundColor: colors.accentMuted }]}
                >
                  <Text
                    style={[
                      typography.footnote,
                      { color: colors.text, fontWeight: "600" },
                    ]}
                  >
                    Select
                  </Text>
                </Pressable>
              )}
              <Pressable
                onPress={openAlbumMenu}
                accessibilityRole="button"
                accessibilityLabel="Album options"
                hitSlop={8}
                style={[styles.iconPill, { backgroundColor: colors.accentMuted }]}
              >
                <Ionicons name="ellipsis-horizontal" size={16} color={colors.text} />
              </Pressable>
            </View>
          </>
        )}
      </GlassView>

      {selecting && (
        <GlassView
          intensity={86}
          bordered
          style={[styles.toolbar, { bottom: Math.max(insets.bottom, 14) }]}
        >
          <ActionBtn
            icon="folder-outline"
            label="Move/Copy"
            disabled={!hasSelection}
            color={colors.text}
            onPress={addSelectedToAlbum}
          />
          <ActionBtn
            icon="remove-circle-outline"
            label="Remove"
            disabled={!hasSelection}
            color={colors.text}
            onPress={removeSelectedFromAlbum}
          />
          <ActionBtn
            icon={allFav ? "heart" : "heart-outline"}
            label={allFav ? "Unfav" : "Fav"}
            disabled={!hasSelection}
            color={allFav ? semantic.favorite : colors.text}
            onPress={favoriteSelected}
          />
          <ActionBtn
            icon="trash-outline"
            label="Delete"
            disabled={!hasSelection}
            color={hasSelection ? semantic.delete : colors.textTertiary}
            onPress={deleteSelected}
          />
        </GlassView>
      )}
    </View>
  );
}

function ActionBtn({
  icon,
  label,
  onPress,
  disabled,
  color,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  color: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={({ pressed }) => [
        styles.toolbarBtn,
        disabled && { opacity: 0.35 },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.toolbarLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerSide: { width: 68, paddingHorizontal: 4 },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  headerCenter: { flex: 1, alignItems: "center" },
  rightActions: { flexDirection: "row", alignItems: "center", gap: 6 },
  iconPill: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  textPill: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  toolbar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    justifyContent: "space-around",
    paddingVertical: 10,
    borderRadius: 24,
    borderCurve: "continuous",
  },
  toolbarBtn: { alignItems: "center", gap: 3, minWidth: 64 },
  toolbarLabel: { fontSize: 10.5, fontWeight: "600" },
});
