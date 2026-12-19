import { useCallback, useMemo, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { useTheme } from "../../src/theme/ThemeProvider";
import { PhotoGrid } from "../../src/components/PhotoGrid";
import { GlassView } from "../../src/components/GlassView";
import { EmptyState } from "../../src/components/EmptyState";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { getCategory } from "../../src/utils/categories";
import { photoToParams } from "../../src/utils/photoParams";
import { setViewerSession } from "../../src/services/viewerSession";
import { semantic } from "../../src/theme/tokens";

export default function CategoryScreen() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    photos,
    loadMore,
    hasMore,
    favoriteIds,
    setFavoritesBulk,
    moveToRecentlyDeletedBulk,
  } = usePhotos();

  const [sortAsc, setSortAsc] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const category = useMemo(() => (key ? getCategory(key) : undefined), [key]);
  const filtered = useMemo(() => {
    if (!category) return [];
    const base = photos.filter(category.match);
    return sortAsc ? [...base].reverse() : base;
  }, [photos, category, sortAsc]);

  const onPressPhoto = useCallback(
    (p: Photo) => {
      setViewerSession({ photos: filtered, title: category?.label, mode: "collection" });
      router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
    },
    [category?.label, filtered],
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

  const deleteSelected = useCallback(() => {
    const list = filtered.filter((p) => selectedIds.has(p.id));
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
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            cancelSelect();
          },
        },
      ],
    );
  }, [cancelSelect, filtered, moveToRecentlyDeletedBulk, selectedIds]);

  const headerHeight = insets.top + 60;
  const bottomPadding = insets.bottom + (selecting ? 92 : 32);
  const hasSelection = selectedIds.size > 0;
  const allFav = hasSelection && Array.from(selectedIds).every((i) => favoriteIds.has(i));

  if (!category) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]}>
        <EmptyState
          icon="alert-circle-outline"
          title="Unknown category"
          actionLabel="Go Back"
          onAction={() => router.back()}
        />
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      {filtered.length > 0 ? (
        <PhotoGrid
          photos={filtered}
          family="days"
          onPressPhoto={onPressPhoto}
          onLongPressPhoto={(p) => !selecting && enterSelect(p)}
          onToggleSelect={toggleSelect}
          onEndReached={hasMore ? loadMore : undefined}
          contentTopPadding={headerHeight}
          contentBottomPadding={bottomPadding}
          selectedIds={selectedIds}
          favoriteIds={favoriteIds}
          inSelectMode={selecting}
        />
      ) : (
        <View style={[styles.fill, { paddingTop: headerHeight }]}>
          <EmptyState
            icon={category.icon}
            title={`No ${category.label}`}
            body="Nothing in your library matches this category yet."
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
                  selectedIds.size === filtered.length
                    ? new Set()
                    : new Set(filtered.map((p) => p.id)),
                )
              }
              hitSlop={10}
              style={styles.headerSide}
            >
              <Text
                style={[typography.body, { color: colors.accent, textAlign: "right" }]}
              >
                {selectedIds.size === filtered.length ? "None" : "All"}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable onPress={() => router.back()} hitSlop={10} style={styles.backBtn}>
              <Ionicons name="chevron-back" size={24} color={colors.accent} />
            </Pressable>
            <View style={styles.headerCenter}>
              <Text
                style={[typography.headline, { color: colors.text }]}
                numberOfLines={1}
              >
                {category.label}
              </Text>
              <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                {filtered.length.toLocaleString()} item{filtered.length === 1 ? "" : "s"}
              </Text>
            </View>
            <View style={styles.rightActions}>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync();
                  setSortAsc((v) => !v);
                }}
                hitSlop={8}
                style={[styles.iconPill, { backgroundColor: colors.accentMuted }]}
              >
                <Ionicons
                  name={sortAsc ? "arrow-up-outline" : "arrow-down-outline"}
                  size={16}
                  color={colors.text}
                />
              </Pressable>
              {filtered.length > 0 && (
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
          <Pressable
            onPress={favoriteSelected}
            disabled={!hasSelection}
            style={[styles.toolbarBtn, !hasSelection && { opacity: 0.35 }]}
          >
            <Ionicons
              name={allFav ? "heart" : "heart-outline"}
              size={22}
              color={allFav ? semantic.favorite : colors.text}
            />
            <Text
              style={[
                styles.toolbarLabel,
                { color: allFav ? semantic.favorite : colors.text },
              ]}
            >
              {allFav ? "Unfav" : "Fav"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              const ids = Array.from(selectedIds);
              if (!ids.length) return;
              router.push({
                pathname: "/add-to-album",
                params: { ids: JSON.stringify(ids) },
              });
              cancelSelect();
            }}
            disabled={!hasSelection}
            style={[styles.toolbarBtn, !hasSelection && { opacity: 0.35 }]}
          >
            <Ionicons name="folder-outline" size={22} color={colors.text} />
            <Text style={[styles.toolbarLabel, { color: colors.text }]}>Album</Text>
          </Pressable>
          <Pressable
            onPress={deleteSelected}
            disabled={!hasSelection}
            style={[styles.toolbarBtn, !hasSelection && { opacity: 0.35 }]}
          >
            <Ionicons
              name="trash-outline"
              size={22}
              color={hasSelection ? semantic.delete : colors.textTertiary}
            />
            <Text
              style={[
                styles.toolbarLabel,
                { color: hasSelection ? semantic.delete : colors.textTertiary },
              ]}
            >
              Delete
            </Text>
          </Pressable>
        </GlassView>
      )}
    </View>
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
