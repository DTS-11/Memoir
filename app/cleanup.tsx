import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { usePhotos, type Photo } from "../src/hooks/usePhotos";
import { useTheme } from "../src/theme/ThemeProvider";
import { GlassView } from "../src/components/GlassView";
import { SegmentedControl } from "../src/components/SegmentedControl";
import { EmptyState } from "../src/components/EmptyState";
import { photoToParams } from "../src/utils/photoParams";
import { setViewerSession } from "../src/services/viewerSession";
import { semantic } from "../src/theme/tokens";

type CleanupTab = "large" | "duplicates" | "screenshots";

type SizedItem = { photo: Photo; size: number };
type DuplicateGroup = { key: string; items: Photo[] };

const TABS: { value: CleanupTab; label: string }[] = [
  { value: "large", label: "Large" },
  { value: "duplicates", label: "Duplicates" },
  { value: "screenshots", label: "Screenshots" },
];

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function findDuplicateGroups(photos: Photo[]): DuplicateGroup[] {
  const byStem = new Map<string, Photo[]>();
  const byTimeDim = new Map<string, Photo[]>();

  for (const p of photos) {
    if (p.width <= 0 || p.height <= 0) continue;
    const stem = p.filename
      .replace(/\.[^.]+$/, "")
      .replace(/\s*\(\d+\)$/, "")
      .replace(/[-_](copy|edited|\d{1,2})$/i, "")
      .toLowerCase();
    const stemKey = `${p.width}x${p.height}:${stem}`;
    const arr = byStem.get(stemKey);
    if (arr) arr.push(p);
    else byStem.set(stemKey, [p]);

    const bucket = Math.floor(p.creationTime / 2500);
    const tdKey = `${p.width}x${p.height}:${bucket}`;
    const arr2 = byTimeDim.get(tdKey);
    if (arr2) arr2.push(p);
    else byTimeDim.set(tdKey, [p]);
  }

  const seenSets = new Set<string>();
  const groups: DuplicateGroup[] = [];
  for (const map of [byStem, byTimeDim]) {
    for (const [key, list] of map.entries()) {
      if (list.length < 2) continue;
      const sig = list
        .map((p) => p.id)
        .sort()
        .join(",");
      if (seenSets.has(sig)) continue;
      seenSets.add(sig);
      groups.push({ key, items: list });
    }
  }
  return groups.slice(0, 60);
}

export default function CleanupScreen() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { allPhotos, deletedItems, moveToRecentlyDeletedBulk } = usePhotos();

  const deletedIdSet = useMemo(
    () => new Set(deletedItems.map((d) => d.id)),
    [deletedItems],
  );
  const livePhotos = useMemo(
    () => allPhotos.filter((p) => !deletedIdSet.has(p.id)),
    [allPhotos, deletedIdSet],
  );

  const [tab, setTab] = useState<CleanupTab>("large");
  const [largeItems, setLargeItems] = useState<SizedItem[]>([]);
  const [scanningSizes, setScanningSizes] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    setScanningSizes(true);

    (async () => {
      const candidates = [
        ...livePhotos.filter((p) => p.mediaType === "video"),
        ...livePhotos.filter((p) => p.mediaType === "photo").slice(0, 120),
      ].slice(0, 200);

      const sized: SizedItem[] = [];
      const BATCH = 12;
      for (let i = 0; i < candidates.length; i += BATCH) {
        if (cancelled) return;
        const batch = candidates.slice(i, i + BATCH);
        const results = await Promise.all(
          batch.map(async (photo) => {
            const info = await FileSystem.getInfoAsync(photo.uri).catch(() => null);
            const size = info?.exists && typeof info.size === "number" ? info.size : 0;
            return { photo, size };
          }),
        );
        for (const r of results) {
          if (r.size >= 5 * 1024 * 1024) sized.push(r);
        }
      }
      if (!cancelled) {
        sized.sort((a, b) => b.size - a.size);
        setLargeItems(sized);
        setScanningSizes(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [livePhotos]);

  const duplicateGroups = useMemo(() => findDuplicateGroups(livePhotos), [livePhotos]);
  const screenshots = useMemo(
    () => livePhotos.filter((p) => /screenshot/i.test(p.filename)),
    [livePhotos],
  );

  const switchTab = useCallback((next: CleanupTab) => {
    setTab(next);
    setSelectedIds(new Set());
  }, []);

  const toggleId = useCallback((id: string) => {
    Haptics.selectionAsync();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectDuplicateExtras = useCallback(() => {
    Haptics.selectionAsync();
    const extras = new Set<string>();
    for (const g of duplicateGroups) {
      for (let i = 1; i < g.items.length; i++) extras.add(g.items[i].id);
    }
    setSelectedIds(extras);
  }, [duplicateGroups]);

  const deleteSelected = useCallback(() => {
    const toDelete = livePhotos.filter((p) => selectedIds.has(p.id));
    if (toDelete.length === 0) return;
    Alert.alert(
      `Move ${toDelete.length} Item${toDelete.length === 1 ? "" : "s"} to Trash?`,
      "They'll be kept in Recently Deleted for 30 days.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Move to Trash",
          style: "destructive",
          onPress: () => {
            moveToRecentlyDeletedBulk(toDelete);
            setSelectedIds(new Set());
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          },
        },
      ],
    );
  }, [livePhotos, moveToRecentlyDeletedBulk, selectedIds]);

  const totalLargeBytes = useMemo(
    () => largeItems.reduce((sum, item) => sum + item.size, 0),
    [largeItems],
  );

  const selectedBytes = useMemo(() => {
    let total = 0;
    for (const item of largeItems) {
      if (selectedIds.has(item.photo.id)) total += item.size;
    }
    return total;
  }, [largeItems, selectedIds]);

  const tileSize = Math.floor((width - 32 - 6) / 3);
  const topPad = insets.top + 108;

  const openPhoto = useCallback((p: Photo, context: Photo[], title: string) => {
    setViewerSession({ photos: context, title, mode: "collection" });
    router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
  }, []);

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      {tab === "large" ? (
        scanningSizes && largeItems.length === 0 ? (
          <View style={[styles.center, { paddingTop: topPad }]}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text
              style={[typography.subhead, { color: colors.textSecondary, marginTop: 12 }]}
            >
              Scanning file sizes…
            </Text>
          </View>
        ) : largeItems.length === 0 ? (
          <View style={[styles.fill, { paddingTop: topPad }]}>
            <EmptyState
              icon="checkmark-circle-outline"
              title="No Large Files Found"
              body="Videos and photos over 5 MB will appear here so you can free up space."
            />
          </View>
        ) : (
          <FlatList
            data={largeItems}
            keyExtractor={(item) => item.photo.id}
            contentContainerStyle={{
              paddingTop: topPad + 8,
              paddingBottom: insets.bottom + 100,
              paddingHorizontal: 16,
              gap: 10,
            }}
            ListHeaderComponent={
              <Text
                style={[
                  typography.subhead,
                  { color: colors.textSecondary, marginBottom: 4 },
                ]}
              >
                {largeItems.length} file{largeItems.length === 1 ? "" : "s"} ·{" "}
                {formatBytes(totalLargeBytes)} total
              </Text>
            }
            renderItem={({ item }) => {
              const selected = selectedIds.has(item.photo.id);
              return (
                <Pressable
                  onPress={() => toggleId(item.photo.id)}
                  onLongPress={() =>
                    openPhoto(
                      item.photo,
                      largeItems.map((x) => x.photo),
                      "Large Files",
                    )
                  }
                  style={[
                    styles.largeRow,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: selected ? semantic.delete : "transparent",
                    },
                  ]}
                >
                  <Image
                    source={{ uri: item.photo.uri }}
                    style={styles.largeThumb}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[typography.subhead, { color: colors.text }]}
                      numberOfLines={1}
                    >
                      {item.photo.filename}
                    </Text>
                    <Text
                      style={[
                        typography.caption1,
                        { color: colors.textSecondary, marginTop: 2 },
                      ]}
                    >
                      {item.photo.mediaType === "video" ? "Video" : "Photo"} ·{" "}
                      {new Date(item.photo.creationTime).toLocaleDateString()}
                    </Text>
                  </View>
                  <View
                    style={[styles.sizePill, { backgroundColor: colors.accentMuted }]}
                  >
                    <Text style={[styles.sizeText, { color: colors.text }]}>
                      {formatBytes(item.size)}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() =>
                      openPhoto(
                        item.photo,
                        largeItems.map((x) => x.photo),
                        "Large Files",
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`Preview ${item.photo.filename}`}
                    hitSlop={6}
                    style={[
                      styles.previewIconBtn,
                      { backgroundColor: colors.accentMuted },
                    ]}
                  >
                    <Ionicons name="expand-outline" size={16} color={colors.text} />
                  </Pressable>
                  <View
                    style={[
                      styles.checkCircle,
                      {
                        borderColor: selected
                          ? semantic.deleteSolid
                          : colors.textTertiary,
                      },
                      selected && { backgroundColor: semantic.deleteSolid },
                    ]}
                  >
                    {selected && <Ionicons name="checkmark" size={13} color="#FFF" />}
                  </View>
                </Pressable>
              );
            }}
          />
        )
      ) : tab === "duplicates" ? (
        duplicateGroups.length === 0 ? (
          <View style={[styles.fill, { paddingTop: topPad }]}>
            <EmptyState
              icon="copy-outline"
              title="No Duplicates Found"
              body="Burst shots and repeated files with identical dimensions will appear here."
            />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={{
              paddingTop: topPad + 8,
              paddingBottom: insets.bottom + 100,
              paddingHorizontal: 16,
              gap: 16,
            }}
          >
            <View style={styles.dupHeaderRow}>
              <Text style={[typography.subhead, { color: colors.textSecondary }]}>
                {duplicateGroups.length} group{duplicateGroups.length === 1 ? "" : "s"}
              </Text>
              <Pressable
                onPress={selectDuplicateExtras}
                style={[styles.autoBtn, { backgroundColor: colors.accentMuted }]}
              >
                <Text
                  style={[typography.caption1, { color: colors.text, fontWeight: "700" }]}
                >
                  Select Extras
                </Text>
              </Pressable>
            </View>
            {duplicateGroups.map((group) => (
              <View
                key={group.key}
                style={[styles.dupCard, { backgroundColor: colors.surfaceElevated }]}
              >
                <Text
                  style={[
                    typography.caption1,
                    { color: colors.textSecondary, marginBottom: 8 },
                  ]}
                >
                  {group.items.length} similar items · {group.items[0].width}×
                  {group.items[0].height}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {group.items.map((p, idx) => {
                    const selected = selectedIds.has(p.id);
                    return (
                      <Pressable
                        key={p.id}
                        onPress={() => toggleId(p.id)}
                        onLongPress={() => openPhoto(p, group.items, "Duplicates")}
                        style={styles.dupThumbWrap}
                      >
                        <Image
                          source={{ uri: p.uri }}
                          style={styles.dupThumb}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                        />
                        {idx === 0 && !selected && (
                          <View style={styles.keepBadge}>
                            <Text style={styles.keepText}>Best</Text>
                          </View>
                        )}
                        <View
                          style={[
                            styles.dupCheck,
                            selected && {
                              backgroundColor: semantic.delete,
                              borderColor: semantic.delete,
                            },
                          ]}
                        >
                          {selected && (
                            <Ionicons name="checkmark" size={12} color="#FFF" />
                          )}
                        </View>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ))}
          </ScrollView>
        )
      ) : screenshots.length === 0 ? (
        <View style={[styles.fill, { paddingTop: topPad }]}>
          <EmptyState
            icon="phone-portrait-outline"
            title="No Screenshots"
            body="Your library doesn't have any screenshots right now."
          />
        </View>
      ) : (
        <FlatList
          data={screenshots}
          keyExtractor={(item) => item.id}
          numColumns={3}
          contentContainerStyle={{
            paddingTop: topPad + 8,
            paddingBottom: insets.bottom + 100,
            paddingHorizontal: 16,
          }}
          columnWrapperStyle={{ gap: 3, marginBottom: 3 }}
          ListHeaderComponent={
            <View style={styles.dupHeaderRow}>
              <Text
                style={[
                  typography.subhead,
                  { color: colors.textSecondary, marginBottom: 8 },
                ]}
              >
                {screenshots.length} screenshot{screenshots.length === 1 ? "" : "s"}
              </Text>
              <Pressable
                onPress={() =>
                  setSelectedIds(
                    selectedIds.size === screenshots.length
                      ? new Set()
                      : new Set(screenshots.map((p) => p.id)),
                  )
                }
                style={[
                  styles.autoBtn,
                  { backgroundColor: colors.accentMuted, marginBottom: 8 },
                ]}
              >
                <Text
                  style={[typography.caption1, { color: colors.text, fontWeight: "700" }]}
                >
                  {selectedIds.size === screenshots.length ? "Clear" : "Select All"}
                </Text>
              </Pressable>
            </View>
          }
          renderItem={({ item }) => {
            const selected = selectedIds.has(item.id);
            return (
              <Pressable
                onPress={() => toggleId(item.id)}
                onLongPress={() => openPhoto(item, screenshots, "Screenshots")}
                style={{
                  width: tileSize,
                  height: tileSize,
                  borderRadius: 6,
                  overflow: "hidden",
                }}
              >
                <Image
                  source={{ uri: item.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                />
                {selected && <View style={styles.selectedTint} />}
                <View
                  style={[
                    styles.dupCheck,
                    selected && {
                      backgroundColor: semantic.delete,
                      borderColor: semantic.delete,
                    },
                  ]}
                >
                  {selected && <Ionicons name="checkmark" size={12} color="#FFF" />}
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <GlassView
        intensity={84}
        style={[
          styles.header,
          { paddingTop: insets.top + 8, borderBottomColor: colors.glassBorder },
        ]}
      >
        <View style={styles.headerTopRow}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={10}
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={24} color={colors.accent} />
          </Pressable>
          <Text
            style={[
              typography.headline,
              { color: colors.text, flex: 1, textAlign: "center" },
            ]}
          >
            Clean Up
          </Text>
          <View style={styles.backBtn} />
        </View>
        <SegmentedControl options={TABS} value={tab} onChange={switchTab} />
      </GlassView>

      {selectedIds.size > 0 && (
        <GlassView
          intensity={88}
          bordered
          style={[styles.actionBar, { bottom: Math.max(insets.bottom, 16) }]}
        >
          <View style={{ flex: 1 }}>
            <Text style={[typography.subhead, { color: colors.text, fontWeight: "700" }]}>
              {selectedIds.size} selected
            </Text>
            {tab === "large" && selectedBytes > 0 && (
              <Text style={[typography.caption2, { color: colors.textSecondary }]}>
                Frees {formatBytes(selectedBytes)}
              </Text>
            )}
          </View>
          <Pressable
            onPress={deleteSelected}
            accessibilityRole="button"
            accessibilityLabel={`Move ${selectedIds.size} selected items to trash`}
            style={[styles.deleteBtn, { backgroundColor: semantic.deleteSolid }]}
          >
            <Ionicons name="trash-outline" size={17} color="#FFF" />
            <Text style={styles.deleteBtnText}>Move to Trash</Text>
          </Pressable>
        </GlassView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    paddingBottom: 12,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTopRow: { flexDirection: "row", alignItems: "center" },
  backBtn: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  largeRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 10,
    borderRadius: 20,
    gap: 12,
    borderWidth: 1.5,
  },
  largeThumb: { width: 52, height: 52, borderRadius: 10 },
  previewIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  sizePill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  sizeText: { fontSize: 11.5, fontWeight: "700", fontVariant: ["tabular-nums"] },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  dupHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  autoBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14 },
  dupCard: { padding: 12, borderRadius: 24 },
  dupThumbWrap: { width: 104, height: 104, borderRadius: 12, overflow: "hidden" },
  dupThumb: { width: "100%", height: "100%" },
  keepBadge: {
    position: "absolute",
    bottom: 5,
    left: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: "rgba(0,0,0,0.68)",
  },
  keepText: { color: "#FFF", fontSize: 10, fontWeight: "700" },
  dupCheck: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.9)",
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "center",
    justifyContent: "center",
  },
  selectedTint: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(255,59,48,0.22)" },
  actionBar: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
    borderCurve: "continuous",
  },
  deleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 12,
    paddingRight: 14,
    paddingVertical: 9,
    borderRadius: 16,
  },
  deleteBtnText: { color: "#FFF", fontSize: 13.5, fontWeight: "700" },
});
