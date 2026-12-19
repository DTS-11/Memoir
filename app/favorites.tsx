import { useCallback, useMemo, useRef, useState } from "react";
import {
  Alert,
  type LayoutChangeEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePhotos, type Photo } from "../src/hooks/usePhotos";
import { useTheme } from "../src/theme/ThemeProvider";
import { PhotoThumb } from "../src/components/PhotoThumb";
import { GlassView } from "../src/components/GlassView";
import { EmptyState } from "../src/components/EmptyState";
import { buildGrid, type GridItem } from "../src/utils/grouping";
import { photoToParams } from "../src/utils/photoParams";
import { setViewerSession } from "../src/services/viewerSession";
import { semantic } from "../src/theme/tokens";

const COLS = 3;

export default function FavoritesScreen() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { favoritePhotos, favoriteIds, setFavoritesBulk, moveToRecentlyDeletedBulk } =
    usePhotos();
  const listRef = useRef<FlashListRef<GridItem> | null>(null);
  const [tileWidth, setTileWidth] = useState(0);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const items = useMemo(() => buildGrid(favoritePhotos, "all"), [favoritePhotos]);

  const onPressPhoto = useCallback(
    (p: Photo) => {
      setViewerSession({
        photos: favoritePhotos,
        title: "Favorites",
        mode: "collection",
      });
      router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
    },
    [favoritePhotos],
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

  const unfavoriteSelected = useCallback(() => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    setFavoritesBulk(ids, false);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    cancelSelect();
  }, [cancelSelect, selectedIds, setFavoritesBulk]);

  const deleteSelected = useCallback(() => {
    const list = favoritePhotos.filter((p) => selectedIds.has(p.id));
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
  }, [cancelSelect, favoritePhotos, moveToRecentlyDeletedBulk, selectedIds]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    setTileWidth(e.nativeEvent.layout.width / COLS);
  }, []);

  const renderItem = useCallback(
    ({ item }: { item: GridItem }) => {
      if (item.type === "header") return null;
      return (
        <PhotoThumb
          photo={item.photo}
          size={tileWidth || 120}
          onPress={selecting ? toggleSelect : onPressPhoto}
          onLongPress={selecting ? undefined : enterSelect}
          selected={selectedIds.has(item.photo.id)}
          inSelectMode={selecting}
          isFavorite={favoriteIds.has(item.photo.id)}
        />
      );
    },
    [
      tileWidth,
      selecting,
      toggleSelect,
      onPressPhoto,
      enterSelect,
      selectedIds,
      favoriteIds,
    ],
  );

  const hasSelection = selectedIds.size > 0;

  return (
    <View
      style={[styles.fill, { backgroundColor: colors.background }]}
      onLayout={onLayout}
    >
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 10,
            backgroundColor: colors.background,
            borderBottomColor: colors.separator,
          },
        ]}
      >
        {selecting ? (
          <>
            <Pressable onPress={cancelSelect} hitSlop={12} style={styles.headerSide}>
              <Text style={[typography.body, { color: colors.accent }]}>Cancel</Text>
            </Pressable>
            <View style={styles.headerCenter}>
              <Text style={[typography.headline, { color: colors.text }]}>
                {selectedIds.size > 0 ? `${selectedIds.size} Selected` : "Select Items"}
              </Text>
            </View>
            <Pressable
              onPress={() =>
                setSelectedIds(
                  selectedIds.size === favoritePhotos.length
                    ? new Set()
                    : new Set(favoritePhotos.map((p) => p.id)),
                )
              }
              hitSlop={12}
              style={styles.headerSide}
            >
              <Text
                style={[typography.body, { color: colors.accent, textAlign: "right" }]}
              >
                {selectedIds.size === favoritePhotos.length ? "None" : "All"}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              onPress={() => router.back()}
              hitSlop={12}
              style={styles.headerSide}
            >
              <Ionicons name="chevron-back" size={24} color={colors.accent} />
            </Pressable>
            <View style={styles.headerCenter}>
              <Text style={[typography.headline, { color: colors.text }]}>Favorites</Text>
              {favoritePhotos.length > 0 && (
                <Text
                  style={[
                    typography.footnote,
                    { color: colors.textSecondary, marginTop: 1 },
                  ]}
                >
                  {favoritePhotos.length} item{favoritePhotos.length === 1 ? "" : "s"}
                </Text>
              )}
            </View>
            <Pressable
              onPress={() => enterSelect()}
              disabled={favoritePhotos.length === 0}
              hitSlop={12}
              style={styles.headerSide}
            >
              <Text
                style={[
                  typography.body,
                  {
                    color:
                      favoritePhotos.length === 0 ? colors.textTertiary : colors.accent,
                    textAlign: "right",
                  },
                ]}
              >
                Select
              </Text>
            </Pressable>
          </>
        )}
      </View>

      {favoritePhotos.length === 0 ? (
        <EmptyState
          icon="heart-outline"
          title="No Favorites Yet"
          body="Tap the heart icon when viewing a photo to save it here."
        />
      ) : (
        <FlashList
          ref={listRef}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          numColumns={COLS}
          contentContainerStyle={{ paddingBottom: insets.bottom + (selecting ? 92 : 24) }}
        />
      )}

      {selecting && (
        <GlassView
          intensity={86}
          bordered
          style={[styles.toolbar, { bottom: Math.max(insets.bottom, 14) }]}
        >
          <Pressable
            onPress={unfavoriteSelected}
            disabled={!hasSelection}
            style={[styles.toolbarBtn, !hasSelection && { opacity: 0.35 }]}
          >
            <Ionicons name="heart-dislike-outline" size={22} color={colors.text} />
            <Text style={[styles.toolbarLabel, { color: colors.text }]}>Unfavorite</Text>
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
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerSide: { width: 72, paddingHorizontal: 8 },
  headerCenter: { flex: 1, alignItems: "center" },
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
  toolbarBtn: { alignItems: "center", gap: 3, minWidth: 68 },
  toolbarLabel: { fontSize: 10.5, fontWeight: "600" },
});
