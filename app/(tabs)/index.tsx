import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { scheduleOnRN } from "react-native-worklets";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { FlashListRef } from "@shopify/flash-list";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { useSettings } from "../../src/hooks/useSettings";
import { useTheme } from "../../src/theme/ThemeProvider";
import { PhotoGrid } from "../../src/components/PhotoGrid";
import { GlassView } from "../../src/components/GlassView";
import { TopGlassBar } from "../../src/components/TopGlassBar";
import { EmptyState } from "../../src/components/EmptyState";
import { FastScrollBar } from "../../src/components/FastScrollBar";
import {
  buildGrid,
  computeSectionOffsets,
  DEFAULT_FAMILY,
  FAMILY_COLUMNS,
  gridIndexForPhoto,
  photoIndexFromTouch,
  zoomInFamily,
  zoomOutFamily,
  type GridItem,
  type LayoutFamily,
} from "../../src/utils/grouping";
import { addTabScrollToTopListener } from "../../src/hooks/useTabScrollToTop";
import { photoToParams } from "../../src/utils/photoParams";
import { setViewerSession } from "../../src/services/viewerSession";
import { clamp, EASE_OUT, SPRING_SHEET, SPRING_SNAP } from "../../src/utils/motion";
import { semantic } from "../../src/theme/tokens";

const TOOLBAR_HEIGHT = 58;
const FAMILY_KEY = "memoir.layoutFamily.v1";
const MEDIA_FILTER_KEY = "memoir.mediaFilter.v1";
const CHIPS_H = 48;
const PINCH_IN_THRESHOLD = 1.09;
const PINCH_OUT_THRESHOLD = 0.92;

type MediaFilter = "all" | "photo" | "video";

const MEDIA_FILTERS: { key: MediaFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "photo", label: "Photos" },
  { key: "video", label: "Videos" },
];

const FAMILY_LABELS: { key: LayoutFamily; label: string }[] = [
  { key: "years", label: "Y" },
  { key: "months", label: "M" },
  { key: "days", label: "D" },
  { key: "all", label: "All" },
];

export default function Library() {
  const { colors, typography } = useTheme();
  const { settings } = useSettings();
  const insets = useSafeAreaInsets();
  const {
    permission,
    photos,
    loading,
    requestPermission,
    loadMore,
    refresh,
    favoriteIds,
    setFavoritesBulk,
    moveToRecentlyDeletedBulk,
    archivePhotosBulk,
    hidePhotosBulk,
  } = usePhotos();

  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();

  const [family, setFamily] = useState<LayoutFamily>(
    settings.defaultFamily ?? DEFAULT_FAMILY,
  );
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>("all");
  const [sortAsc, setSortAsc] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(FAMILY_KEY)
      .then((saved) => {
        if (
          saved === "days" ||
          saved === "months" ||
          saved === "years" ||
          saved === "all"
        ) {
          setFamily(saved);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    AsyncStorage.getItem(MEDIA_FILTER_KEY)
      .then((saved) => {
        if (saved === "all" || saved === "photo" || saved === "video") {
          setMediaFilter(saved);
        }
      })
      .catch(() => {});
  }, []);

  const filteredPhotos = useMemo(() => {
    const base =
      mediaFilter === "all" ? photos : photos.filter((p) => p.mediaType === mediaFilter);
    return sortAsc ? [...base].reverse() : base;
  }, [photos, mediaFilter, sortAsc]);

  const [inSelectMode, setInSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sectionTitle, setSectionTitle] = useState<string | null>(null);
  const [sectionSub, setSectionSub] = useState<string | undefined>();

  const scrollYRef = useRef(0);
  const dragAnchorIndexRef = useRef(-1);
  const lastDragIndexRef = useRef(-1);
  const gridRef = useRef<FlashListRef<GridItem> | null>(null);
  const contentHeightRef = useRef(1);
  const zoomAnchorRef = useRef<string | null>(null);

  const toolbarOffset = useSharedValue(TOOLBAR_HEIGHT + 24);
  const toolbarOpacity = useSharedValue(0);
  const scrollFraction = useSharedValue(0);
  const gridScale = useSharedValue(1);
  const gridOpacity = useSharedValue(1);
  const hasTriggered = useSharedValue(false);
  const inSelectModeShared = useSharedValue(false);

  useEffect(() => {
    inSelectModeShared.set(inSelectMode);
    toolbarOffset.set(withSpring(inSelectMode ? 0 : TOOLBAR_HEIGHT + 24, SPRING_SHEET));
    toolbarOpacity.set(
      withTiming(inSelectMode ? 1 : 0, { duration: 150, easing: EASE_OUT }),
    );
  }, [inSelectMode, inSelectModeShared, toolbarOffset, toolbarOpacity]);

  useEffect(() => {
    return addTabScrollToTopListener("index", () => {
      gridRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const photosRef = useRef(filteredPhotos);
  photosRef.current = filteredPhotos;
  const gridItemsRef = useRef<GridItem[]>([]);
  const columnsRef = useRef(0);
  const tileSizeRef = useRef(0);
  const headerHeightRef = useRef(0);

  const captureZoomAnchor = useCallback((focalX: number, focalY: number) => {
    const ps = photosRef.current;
    if (ps.length === 0) return;
    const idx = photoIndexFromTouch(
      focalX,
      focalY,
      scrollYRef.current,
      gridItemsRef.current,
      tileSizeRef.current,
      columnsRef.current,
      headerHeightRef.current,
    );
    const photo = ps[Math.max(0, Math.min(idx, ps.length - 1))];
    if (photo) zoomAnchorRef.current = photo.id;
  }, []);

  const switchFamily = useCallback(
    (
      next: LayoutFamily,
      direction: "in" | "out" = "in",
      focalX = width / 2,
      focalY = height / 2,
    ) => {
      setFamily((prev) => {
        if (prev === next) return prev;
        Haptics.selectionAsync();
        captureZoomAnchor(focalX, focalY);
        if (!reduced) {
          gridScale.set(
            withSequence(
              withTiming(direction === "in" ? 1.05 : 0.95, {
                duration: 80,
                easing: EASE_OUT,
              }),
              withSpring(1, SPRING_SNAP),
            ),
          );
        }
        gridOpacity.set(withTiming(0.5, { duration: 70, easing: EASE_OUT }));
        AsyncStorage.setItem(FAMILY_KEY, next).catch(() => {});
        return next;
      });
    },
    [captureZoomAnchor, gridOpacity, gridScale, height, reduced, width],
  );

  const doZoomIn = useCallback(
    (focalX = width / 2, focalY = height / 2) => {
      const next = zoomInFamily(family);
      if (next !== family) switchFamily(next, "in", focalX, focalY);
    },
    [family, height, switchFamily, width],
  );

  const doZoomOut = useCallback(
    (focalX = width / 2, focalY = height / 2) => {
      const next = zoomOutFamily(family);
      if (next !== family) switchFamily(next, "out", focalX, focalY);
    },
    [family, height, switchFamily, width],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          hasTriggered.set(false);
        })
        .onUpdate((e) => {
          if (inSelectModeShared.get()) return;
          gridScale.set(clamp(e.scale, 0.85, 1.18));
          if (hasTriggered.get()) return;
          if (e.scale > PINCH_IN_THRESHOLD) {
            hasTriggered.set(true);
            scheduleOnRN(doZoomIn, e.focalX, e.focalY);
          } else if (e.scale < PINCH_OUT_THRESHOLD) {
            hasTriggered.set(true);
            scheduleOnRN(doZoomOut, e.focalX, e.focalY);
          }
        })
        .onEnd(() => {
          gridScale.set(withSpring(1, SPRING_SNAP));
        }),
    [doZoomIn, doZoomOut, gridScale, hasTriggered, inSelectModeShared],
  );

  useEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (anchor == null) return;
    zoomAnchorRef.current = null;
    const idx = gridIndexForPhoto(gridItemsRef.current, anchor);
    if (idx < 0) return;
    requestAnimationFrame(() => {
      try {
        gridRef.current?.scrollToIndex({
          index: idx,
          viewPosition: 0.5,
          animated: false,
        });
      } catch {}
    });
    gridOpacity.set(withTiming(1, { duration: 150, easing: EASE_OUT }));
  }, [family, gridOpacity]);

  const inSelectModeRef = useRef(inSelectMode);
  inSelectModeRef.current = inSelectMode;

  const enterSelectMode = useCallback((photo?: Photo) => {
    setInSelectMode(true);
    if (photo) {
      setSelectedIds(new Set([photo.id]));
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } else {
      setSelectedIds(new Set());
      Haptics.selectionAsync();
    }
  }, []);

  const cancelSelectMode = useCallback(() => {
    setInSelectMode(false);
    setSelectedIds(new Set());
  }, []);

  const toggleSelect = useCallback((photo: Photo) => {
    Haptics.selectionAsync();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(photo.id)) next.delete(photo.id);
      else next.add(photo.id);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    Haptics.selectionAsync();
    setSelectedIds((prev) =>
      prev.size === filteredPhotos.length
        ? new Set()
        : new Set(filteredPhotos.map((p) => p.id)),
    );
  }, [filteredPhotos]);

  const onLongPressPhoto = useCallback(
    (photo: Photo) => {
      if (!inSelectModeRef.current) enterSelectMode(photo);
    },
    [enterSelectMode],
  );

  const handleDragStart = useCallback((absX: number, absY: number) => {
    const idx = photoIndexFromTouch(
      absX,
      absY,
      scrollYRef.current,
      gridItemsRef.current,
      tileSizeRef.current,
      columnsRef.current,
      headerHeightRef.current,
    );
    const photo = photosRef.current[idx];
    if (!photo) return;
    dragAnchorIndexRef.current = idx;
    lastDragIndexRef.current = idx;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(photo.id);
      return next;
    });
  }, []);

  const handleDragMove = useCallback((absX: number, absY: number) => {
    const anchor = dragAnchorIndexRef.current;
    if (anchor < 0) return;
    const idx = photoIndexFromTouch(
      absX,
      absY,
      scrollYRef.current,
      gridItemsRef.current,
      tileSizeRef.current,
      columnsRef.current,
      headerHeightRef.current,
    );
    if (idx === lastDragIndexRef.current) return;
    lastDragIndexRef.current = idx;
    Haptics.selectionAsync();
    const ps = photosRef.current;
    const lo = Math.min(anchor, idx);
    const hi = Math.max(anchor, idx);
    const next = new Set<string>();
    for (let i = lo; i <= hi && i < ps.length; i++) next.add(ps[i].id);
    setSelectedIds(next);
  }, []);

  const handleDragEnd = useCallback(() => {
    dragAnchorIndexRef.current = -1;
    lastDragIndexRef.current = -1;
  }, []);

  const dragSelect = useMemo(
    () =>
      Gesture.Pan()
        .enabled(inSelectMode)
        .activeOffsetX([-8, 8])
        .onStart((e) => {
          scheduleOnRN(handleDragStart, e.absoluteX, e.absoluteY);
        })
        .onUpdate((e) => {
          scheduleOnRN(handleDragMove, e.absoluteX, e.absoluteY);
        })
        .onEnd(() => {
          scheduleOnRN(handleDragEnd);
        }),
    [inSelectMode, handleDragStart, handleDragMove, handleDragEnd],
  );

  const composed = useMemo(
    () => Gesture.Simultaneous(pinch, dragSelect),
    [pinch, dragSelect],
  );

  const onPressPhoto = useCallback(
    (p: Photo) => {
      setViewerSession({ photos: filteredPhotos, mode: "library" });
      router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
    },
    [filteredPhotos],
  );

  const selectedCount = selectedIds.size;
  const hasSelection = selectedCount > 0;

  const shareSelected = useCallback(async () => {
    if (!hasSelection) return;
    const selected = filteredPhotos.filter((p) => selectedIds.has(p.id));
    const item = selected[0];
    if (!item) {
      cancelSelectMode();
      return;
    }

    const doShare = async () => {
      const info = await MediaLibrary.getAssetInfoAsync(item.id).catch(() => null);
      const srcUri = info?.localUri ?? item.uri ?? null;
      if (!srcUri) {
        Alert.alert(
          "Unable to Share",
          "Could not resolve local file path for this item.",
        );
        cancelSelectMode();
        return;
      }
      try {
        let shareUri = srcUri;
        if (Platform.OS === "android" && srcUri.startsWith("content://")) {
          const ext = item.filename.split(".").pop() ?? "jpg";
          const dest = `${FileSystem.cacheDirectory}share_${Date.now()}.${ext}`;
          await FileSystem.copyAsync({ from: srcUri, to: dest });
          shareUri = dest;
        }
        await Sharing.shareAsync(shareUri, { dialogTitle: item.filename });
      } catch {
        Alert.alert("Unable to Share", "Could not share this item.");
      }
      cancelSelectMode();
    };

    if (selected.length > 1) {
      Alert.alert(
        "Share First Item?",
        `Expo's native share sheet shares one item at a time. Share "${item.filename}" now?`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Share First", onPress: doShare },
        ],
      );
    } else {
      await doShare();
    }
  }, [hasSelection, filteredPhotos, selectedIds, cancelSelectMode]);

  const favoriteSelected = useCallback(() => {
    if (!hasSelection) return;
    const ids = Array.from(selectedIds);
    const allFav = ids.every((id) => favoriteIds.has(id));
    setFavoritesBulk(ids, !allFav);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    cancelSelectMode();
  }, [hasSelection, selectedIds, favoriteIds, setFavoritesBulk, cancelSelectMode]);

  const addToAlbumSelected = useCallback(() => {
    if (!hasSelection) return;
    const ids = Array.from(selectedIds);
    router.push({ pathname: "/add-to-album", params: { ids: JSON.stringify(ids) } });
    cancelSelectMode();
  }, [hasSelection, selectedIds, cancelSelectMode]);

  const archiveSelected = useCallback(() => {
    if (!hasSelection) return;
    Alert.alert(
      `Archive ${selectedCount} Item${selectedCount === 1 ? "" : "s"}?`,
      "They'll be moved to Browse → Archive.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Archive",
          onPress: () => {
            archivePhotosBulk(Array.from(selectedIds));
            cancelSelectMode();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
        },
      ],
    );
  }, [hasSelection, selectedCount, selectedIds, archivePhotosBulk, cancelSelectMode]);

  const hideSelected = useCallback(() => {
    if (!hasSelection) return;
    Alert.alert(
      `Hide ${selectedCount} Item${selectedCount === 1 ? "" : "s"}?`,
      "They'll only be visible in Browse → Hidden, protected by your device lock.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Hide",
          style: "destructive",
          onPress: () => {
            hidePhotosBulk(Array.from(selectedIds));
            cancelSelectMode();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          },
        },
      ],
    );
  }, [hasSelection, selectedCount, selectedIds, hidePhotosBulk, cancelSelectMode]);

  const deleteSelected = useCallback(() => {
    if (!hasSelection) return;
    Alert.alert(
      `Delete ${selectedCount} Item${selectedCount === 1 ? "" : "s"}?`,
      "They'll be moved to Recently Deleted for 30 days.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            moveToRecentlyDeletedBulk(
              filteredPhotos.filter((p) => selectedIds.has(p.id)),
            );
            cancelSelectMode();
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          },
        },
      ],
    );
  }, [
    hasSelection,
    selectedCount,
    selectedIds,
    filteredPhotos,
    moveToRecentlyDeletedBulk,
    cancelSelectMode,
  ]);

  const allSelectedFavorited =
    hasSelection && Array.from(selectedIds).every((id) => favoriteIds.has(id));

  useEffect(() => {
    if (permission === "undetermined") requestPermission();
  }, [permission, requestPermission]);

  const headerHeight = insets.top + 74 + CHIPS_H;
  const dockClearance = insets.bottom + 94;

  const handleSectionChange = useCallback((title: string, subtitle?: string) => {
    setSectionTitle(title);
    setSectionSub(subtitle);
  }, []);

  const handleScrollY = useCallback(
    (y: number) => {
      scrollYRef.current = y;
      const maxY = Math.max(1, contentHeightRef.current - height);
      scrollFraction.set(Math.max(0, Math.min(1, y / maxY)));
    },
    [height, scrollFraction],
  );

  const handleContentHeight = useCallback((h: number) => {
    contentHeightRef.current = h;
  }, []);

  const columns = FAMILY_COLUMNS[family];
  const tileSize = width / columns;

  const gridItems = useMemo(
    () => buildGrid(filteredPhotos, family),
    [filteredPhotos, family],
  );
  gridItemsRef.current = gridItems;
  columnsRef.current = columns;
  tileSizeRef.current = tileSize;
  headerHeightRef.current = headerHeight;

  const sections = useMemo(
    () => computeSectionOffsets(gridItems, columns, tileSize, headerHeight),
    [gridItems, columns, tileSize, headerHeight],
  );

  const scrollBarContainerH = height - headerHeight - (insets.bottom + 94);
  const displayTitle =
    sectionTitle ??
    (family === "all" ? "All Photos" : family.charAt(0).toUpperCase() + family.slice(1));
  const displaySub = sectionTitle
    ? sectionSub
    : `${filteredPhotos.length.toLocaleString()} item${filteredPhotos.length === 1 ? "" : "s"}`;
  const selectToolbarBottom = insets.bottom + 80;

  const toolbarAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: toolbarOffset.get() }],
    opacity: toolbarOpacity.get(),
  }));

  const gridAnimStyle = useAnimatedStyle(() => ({
    transform: [{ scale: gridScale.get() }],
    opacity: gridOpacity.get(),
  }));

  if (permission === "undetermined") {
    return <View style={[styles.fill, { backgroundColor: colors.background }]} />;
  }

  if (permission === "denied") {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]}>
        <TopGlassBar title="Library" />
        <EmptyState
          icon="lock-closed-outline"
          title="No access to photos"
          body="Memoir builds your gallery from your device's library. Grant photo access to continue."
          actionLabel="Allow Photo Access"
          onAction={() => router.push("/permission")}
        />
      </View>
    );
  }

  if (loading && photos.length === 0) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]}>
        <TopGlassBar title="Library" />
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text
            style={[typography.callout, { color: colors.textSecondary, marginTop: 14 }]}
          >
            Gathering your library…
          </Text>
        </View>
      </View>
    );
  }

  if (photos.length === 0) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]}>
        <TopGlassBar title="Library" />
        <EmptyState
          icon="images-outline"
          title="No photos yet"
          body="When you add photos to this device, they'll appear here."
          actionLabel="Refresh"
          onAction={handleRefresh}
        />
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      {filteredPhotos.length === 0 ? (
        <View style={[styles.fill, { paddingTop: headerHeight }]}>
          <EmptyState
            icon={mediaFilter === "video" ? "videocam-outline" : "image-outline"}
            title={`No ${mediaFilter}s found`}
            body="Try a different filter or add more media to this device."
            actionLabel="Show All"
            onAction={() => {
              setMediaFilter("all");
              AsyncStorage.setItem(MEDIA_FILTER_KEY, "all").catch(() => {});
            }}
          />
        </View>
      ) : (
        <GestureDetector gesture={composed}>
          <Animated.View style={[styles.fill, gridAnimStyle]}>
            <PhotoGrid
              listRef={gridRef}
              photos={filteredPhotos}
              family={family}
              onPressPhoto={onPressPhoto}
              onLongPressPhoto={onLongPressPhoto}
              onToggleSelect={toggleSelect}
              onEndReached={loadMore}
              contentTopPadding={headerHeight}
              contentBottomPadding={
                dockClearance + (inSelectMode ? TOOLBAR_HEIGHT + 12 : 0)
              }
              selectedIds={selectedIds}
              favoriteIds={favoriteIds}
              inSelectMode={inSelectMode}
              onSectionChange={handleSectionChange}
              onScrollY={handleScrollY}
              onContentHeight={handleContentHeight}
              refreshing={refreshing}
              onRefresh={handleRefresh}
            />
          </Animated.View>
        </GestureDetector>
      )}

      <View style={styles.topBlock} pointerEvents="box-none">
        {inSelectMode ? (
          <GlassView
            intensity={85}
            style={[
              styles.selectBar,
              { paddingTop: insets.top + 8, borderBottomColor: colors.glassBorder },
            ]}
          >
            <Pressable
              onPress={cancelSelectMode}
              hitSlop={12}
              style={styles.selectBarSide}
            >
              <Text style={[typography.body, { color: colors.accent }]}>Cancel</Text>
            </Pressable>
            <Text
              style={[
                typography.headline,
                { color: colors.text, flex: 1, textAlign: "center" },
              ]}
              numberOfLines={1}
            >
              {selectedCount > 0 ? `${selectedCount} Selected` : "Select Items"}
            </Text>
            <Pressable onPress={selectAll} hitSlop={12} style={styles.selectBarSide}>
              <Text
                style={[typography.body, { color: colors.accent, textAlign: "right" }]}
              >
                {selectedCount === filteredPhotos.length ? "None" : "All"}
              </Text>
            </Pressable>
          </GlassView>
        ) : (
          <>
            <TopGlassBar
              title={displayTitle}
              subtitle={displaySub}
              right={
                <View style={styles.headerActions}>
                  <Pressable
                    onPress={() => {
                      Haptics.selectionAsync();
                      setSortAsc((v) => !v);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={
                      sortAsc ? "Sort newest first" : "Sort oldest first"
                    }
                    hitSlop={8}
                    style={[
                      styles.headerPillBtn,
                      { backgroundColor: colors.accentMuted },
                    ]}
                  >
                    <Ionicons
                      name={sortAsc ? "arrow-up-outline" : "arrow-down-outline"}
                      size={16}
                      color={colors.text}
                    />
                  </Pressable>
                  <Pressable
                    onPress={() => router.push("/settings")}
                    accessibilityRole="button"
                    accessibilityLabel="Open settings"
                    hitSlop={8}
                    style={[
                      styles.headerPillBtn,
                      { backgroundColor: colors.accentMuted },
                    ]}
                  >
                    <Ionicons name="settings-outline" size={16} color={colors.text} />
                  </Pressable>
                  <Pressable
                    onPress={() => enterSelectMode()}
                    hitSlop={8}
                    style={[
                      styles.headerPillTextBtn,
                      { backgroundColor: colors.accentMuted },
                    ]}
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
                </View>
              }
            />
            <GlassView
              intensity={80}
              style={[styles.chipsStrip, { borderBottomColor: colors.glassBorder }]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsContent}
              >
                {MEDIA_FILTERS.map((f) => {
                  const active = mediaFilter === f.key;
                  return (
                    <Pressable
                      key={f.key}
                      onPress={() => {
                        Haptics.selectionAsync();
                        setMediaFilter(f.key);
                        AsyncStorage.setItem(MEDIA_FILTER_KEY, f.key).catch(() => {});
                      }}
                      style={[
                        styles.chip,
                        { backgroundColor: active ? colors.accent : colors.accentMuted },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipLabel,
                          { color: active ? colors.background : colors.textSecondary },
                        ]}
                      >
                        {f.label}
                      </Text>
                    </Pressable>
                  );
                })}

                <View
                  style={[styles.chipDivider, { backgroundColor: colors.separator }]}
                />

                <View
                  style={[styles.densityGroup, { backgroundColor: colors.accentMuted }]}
                >
                  {FAMILY_LABELS.map((item) => {
                    const active = family === item.key;
                    return (
                      <Pressable
                        key={item.key}
                        onPress={() => {
                          const order: LayoutFamily[] = [
                            "years",
                            "months",
                            "days",
                            "all",
                          ];
                          const dir =
                            order.indexOf(item.key) >= order.indexOf(family)
                              ? "in"
                              : "out";
                          switchFamily(item.key, dir);
                        }}
                        style={[
                          styles.densityPill,
                          active && { backgroundColor: colors.surfaceElevated },
                        ]}
                      >
                        <Text
                          style={[
                            styles.densityText,
                            { color: active ? colors.text : colors.textSecondary },
                          ]}
                        >
                          {item.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </ScrollView>
            </GlassView>
          </>
        )}
      </View>

      <Animated.View
        style={[styles.toolbar, { bottom: selectToolbarBottom }, toolbarAnimStyle]}
        pointerEvents={inSelectMode ? "box-none" : "none"}
      >
        <GlassView intensity={85} bordered style={styles.toolbarInner}>
          <ToolbarBtn
            icon="share-outline"
            label="Share"
            onPress={shareSelected}
            disabled={!hasSelection}
            color={colors.text}
          />
          <ToolbarBtn
            icon="folder-outline"
            label="Album"
            onPress={addToAlbumSelected}
            disabled={!hasSelection}
            color={colors.text}
          />
          <ToolbarBtn
            icon={allSelectedFavorited ? "heart" : "heart-outline"}
            label={allSelectedFavorited ? "Unfav" : "Fav"}
            onPress={favoriteSelected}
            disabled={!hasSelection}
            color={allSelectedFavorited ? semantic.favorite : colors.text}
          />
          <ToolbarBtn
            icon="archive-outline"
            label="Archive"
            onPress={archiveSelected}
            disabled={!hasSelection}
            color={colors.text}
          />
          <ToolbarBtn
            icon="eye-off-outline"
            label="Hide"
            onPress={hideSelected}
            disabled={!hasSelection}
            color={colors.text}
          />
          <ToolbarBtn
            icon="trash-outline"
            label="Delete"
            onPress={deleteSelected}
            disabled={!hasSelection}
            color={hasSelection ? semantic.delete : colors.textTertiary}
          />
        </GlassView>
      </Animated.View>

      {!inSelectMode && filteredPhotos.length > 0 && (
        <FastScrollBar
          scrollFraction={scrollFraction}
          containerHeight={scrollBarContainerH}
          contentHeight={contentHeightRef.current}
          sections={sections}
          family={family}
          listRef={gridRef}
          topOffset={headerHeight}
        />
      )}
    </View>
  );
}

function ToolbarBtn({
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
        pressed && { opacity: 0.55 },
      ]}
    >
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.toolbarLabel, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  topBlock: { position: "absolute", top: 0, left: 0, right: 0 },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 },
  headerPillBtn: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  headerPillTextBtn: {
    minHeight: 32,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  selectBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  selectBarSide: { width: 70 },
  chipsStrip: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: CHIPS_H,
  },
  chipsContent: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 14,
    minHeight: 30,
    paddingVertical: 5,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  chipLabel: { fontSize: 13, fontWeight: "600" },
  chipDivider: { width: 1, height: 18, marginHorizontal: 2 },
  densityGroup: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 15,
    minHeight: 30,
    alignItems: "center",
    gap: 2,
  },
  densityPill: {
    paddingHorizontal: 10,
    minHeight: 24,
    paddingVertical: 3,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  densityText: { fontSize: 12, fontWeight: "700" },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 80,
  },
  toolbar: { position: "absolute", left: 12, right: 12 },
  toolbarInner: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    paddingVertical: 10,
    borderRadius: 24,
    borderCurve: "continuous",
  },
  toolbarBtn: {
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 4,
    minWidth: 50,
  },
  toolbarLabel: { fontSize: 10, fontWeight: "600" },
});
