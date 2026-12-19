import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { useTheme } from "../../src/theme/ThemeProvider";
import { addTabScrollToTopListener } from "../../src/hooks/useTabScrollToTop";
import { useAlbums, type AlbumPreview } from "../../src/hooks/useAlbums";
import { useMediaCounts } from "../../src/hooks/useMediaCounts";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { categories } from "../../src/utils/categories";
import { photoToParams } from "../../src/utils/photoParams";
import { GlassView } from "../../src/components/GlassView";
import { PeopleSection } from "../../src/components/PeopleSection";
import { PressableScale } from "../../src/components/PressableScale";
import { semantic } from "../../src/theme/tokens";
import { useFaceProcessing } from "../../src/hooks/useFaceProcessing";
import { usePeople, type PersonWithCover } from "../../src/hooks/usePeople";
import { useSettings, type AlbumSort } from "../../src/hooks/useSettings";
import {
  buildMemories,
  setViewerSession,
  type Memory,
} from "../../src/services/viewerSession";

const SEARCH_BAR_H = 100;
const SORT_CYCLE: AlbumSort[] = ["count", "name", "recent"];
const SORT_LABEL: Record<AlbumSort, string> = {
  count: "Most",
  name: "A–Z",
  recent: "Default",
};

type MediaFilter = "photo" | "video" | "audio" | "fav";
type DateFilter = "7d" | "30d" | "year";

export default function BrowseScreen() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const {
    permission,
    photos,
    favoriteIds,
    favoritePhotos,
    archivedPhotos,
    deletedItems,
    mediaVersion,
    loadAllPhotos,
  } = usePhotos();
  const enabled = permission === "granted" || permission === "limited";
  const { albums } = useAlbums(enabled, mediaVersion);
  const { settings, updateSettings } = useSettings();
  const { width } = useWindowDimensions();

  const sortedAlbums = useMemo(() => {
    const pinnedSet = new Set(settings.pinnedAlbumIds);
    const list = [...albums];
    list.sort((a, b) => {
      const ap = pinnedSet.has(a.id) ? 1 : 0;
      const bp = pinnedSet.has(b.id) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      if (settings.albumSort === "name") return a.title.localeCompare(b.title);
      if (settings.albumSort === "count") return b.count - a.count;
      return 0;
    });
    return list;
  }, [albums, settings.pinnedAlbumIds, settings.albumSort]);

  const cycleAlbumSort = useCallback(() => {
    Haptics.selectionAsync();
    const idx = SORT_CYCLE.indexOf(settings.albumSort);
    updateSettings({ albumSort: SORT_CYCLE[(idx + 1) % SORT_CYCLE.length] });
  }, [settings.albumSort, updateSettings]);

  const [query, setQuery] = useState("");
  const [albumsExpanded, setAlbumsExpanded] = useState(true);
  const [activeMedia, setActiveMedia] = useState<Set<MediaFilter>>(new Set());
  const [activeDates, setActiveDates] = useState<Set<DateFilter>>(new Set());

  const toggleMedia = useCallback((f: MediaFilter) => {
    Haptics.selectionAsync();
    setActiveMedia((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  }, []);

  const toggleDate = useCallback((f: DateFilter) => {
    Haptics.selectionAsync();
    setActiveDates((prev) => {
      const next = new Set(prev);
      if (next.has(f)) next.delete(f);
      else next.add(f);
      return next;
    });
  }, []);

  const clearFilters = useCallback(() => {
    setQuery("");
    setActiveMedia(new Set());
    setActiveDates(new Set());
  }, []);

  const hasActiveFilters =
    query.trim().length > 0 || activeMedia.size > 0 || activeDates.size > 0;

  const scrollRef = useRef<ScrollView>(null);

  const cardW = (width - 16 * 2 - 10 * 2) / 3;
  const tileSize = (width - 32 - 8) / 3;
  const memCardW = Math.min(width - 72, 300);

  const memories = useMemo(() => buildMemories(photos, 6), [photos]);
  const mediaCounts = useMediaCounts(enabled, mediaVersion);

  const { progress, startScan, stopScan } = useFaceProcessing();
  const [peopleRefresh, setPeopleRefresh] = useState(0);
  const { persons, loading: loadingPeople } = usePeople(photos, peopleRefresh);

  const prevStatusRef = React.useRef(progress.status);
  useEffect(() => {
    if (
      prevStatusRef.current !== progress.status &&
      (progress.status === "done" || progress.status === "up_to_date")
    ) {
      setPeopleRefresh((n) => n + 1);
    }
    prevStatusRef.current = progress.status;
  }, [progress.status]);

  const firstFocusRef = React.useRef(true);
  useFocusEffect(
    React.useCallback(() => {
      if (firstFocusRef.current) {
        firstFocusRef.current = false;
        return;
      }
      setPeopleRefresh((n) => n + 1);
    }, []),
  );

  const handlePersonPress = useCallback((person: PersonWithCover) => {
    router.push({ pathname: "/people/[id]", params: { id: person.id } });
  }, []);

  const openAllPeople = useCallback(() => {
    router.push("/people");
  }, []);

  const handleStartScan = useCallback(() => {
    if (!enabled) return;
    loadAllPhotos()
      .then((fresh) => startScan(fresh))
      .catch(() => startScan(photos));
  }, [enabled, loadAllPhotos, startScan, photos]);

  const visibleCategories = useMemo(
    () =>
      categories
        .map((c) => ({ ...c, count: mediaCounts[c.key] ?? 0 }))
        .filter((c) => c.count > 0),
    [mediaCounts],
  );

  const matchingAlbums = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return albums.filter((a) => a.title.toLowerCase().includes(q));
  }, [albums, query]);

  const filtered = useMemo(() => {
    if (!hasActiveFilters) return [] as Photo[];
    const q = query.trim().toLowerCase();
    const now = Date.now();
    const dateCutoff: Record<DateFilter, number> = {
      "7d": now - 7 * 86_400_000,
      "30d": now - 30 * 86_400_000,
      year: new Date(new Date().getFullYear(), 0, 1).getTime(),
    };
    return photos
      .filter((p) => {
        if (q) {
          const d = new Date(p.creationTime);
          const monthName = d.toLocaleString(undefined, { month: "long" }).toLowerCase();
          const textMatch =
            p.filename.toLowerCase().includes(q) ||
            monthName.includes(q) ||
            String(d.getFullYear()).includes(q);
          if (!textMatch) return false;
        }
        if (activeMedia.size > 0) {
          const matchFav = activeMedia.has("fav") && favoriteIds.has(p.id);
          const matchType = activeMedia.has(p.mediaType as MediaFilter);
          if (!matchFav && !matchType) return false;
        }
        if (
          activeDates.size > 0 &&
          !Array.from(activeDates).some((f) => p.creationTime >= dateCutoff[f])
        ) {
          return false;
        }
        return true;
      })
      .slice(0, 300);
  }, [photos, query, activeMedia, activeDates, favoriteIds, hasActiveFilters]);

  useEffect(() => {
    return addTabScrollToTopListener("albums", () => {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, []);

  const openAlbum = useCallback((a: AlbumPreview) => {
    router.push({ pathname: "/album/[id]", params: { id: a.id, title: a.title } });
  }, []);

  const scrollTopPad = insets.top + SEARCH_BAR_H + 10;
  const browseContentStyle = useMemo(
    () => ({
      paddingTop: scrollTopPad,
      paddingBottom: insets.bottom + 108,
      paddingHorizontal: 16,
    }),
    [scrollTopPad, insets.bottom],
  );
  const tileStyle = useMemo(
    () => ({ width: tileSize, height: tileSize, padding: 2 }),
    [tileSize],
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <ScrollView
        ref={scrollRef}
        keyboardDismissMode="on-drag"
        removeClippedSubviews
        scrollEventThrottle={16}
        contentContainerStyle={browseContentStyle}
        showsVerticalScrollIndicator={false}
      >
        {hasActiveFilters ? (
          <>
            {matchingAlbums.length > 0 && (
              <View style={{ marginBottom: 18 }}>
                <Text
                  style={[
                    typography.subhead,
                    { color: colors.textSecondary, marginBottom: 10 },
                  ]}
                >
                  Albums ({matchingAlbums.length})
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 10 }}
                >
                  {matchingAlbums.map((a) => (
                    <AlbumCard key={a.id} album={a} width={cardW} onPress={openAlbum} />
                  ))}
                </ScrollView>
              </View>
            )}
            <Text
              style={[
                typography.subhead,
                { color: colors.textSecondary, marginBottom: 10 },
              ]}
            >
              {filtered.length} result{filtered.length === 1 ? "" : "s"}
            </Text>
            <View style={styles.resultsGrid}>
              {filtered.map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setViewerSession({
                      photos: filtered,
                      title: "Search Results",
                      mode: "collection",
                    });
                    router.push({
                      pathname: "/photo/[id]",
                      params: { ...photoToParams(p) },
                    });
                  }}
                  style={tileStyle}
                >
                  <View
                    style={[
                      styles.resultTile,
                      { backgroundColor: colors.thumbPlaceholder },
                    ]}
                  >
                    <Image
                      source={{ uri: p.uri }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      cachePolicy="memory-disk"
                    />
                  </View>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <>
            {enabled && (
              <>
                <SectionTitle
                  title="People"
                  accessory={
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.textTertiary}
                    />
                  }
                  onPress={openAllPeople}
                />
                <PeopleSection
                  persons={persons}
                  loadingPeople={loadingPeople}
                  progress={progress}
                  onStartScan={handleStartScan}
                  onStopScan={stopScan}
                  onPersonPress={handlePersonPress}
                />
              </>
            )}

            {memories.length > 0 && (
              <>
                <SectionTitle title="Memories" />
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  nestedScrollEnabled
                  decelerationRate="fast"
                  snapToInterval={memCardW + 12}
                  contentContainerStyle={styles.memScrollContent}
                  style={styles.memScrollView}
                >
                  {memories.map((m) => (
                    <MemoryCard key={m.id} memory={m} width={memCardW} />
                  ))}
                </ScrollView>
              </>
            )}

            {sortedAlbums.length > 0 && (
              <>
                <SectionTitle
                  title="My Albums"
                  accessory={
                    <View style={styles.albumsBadge}>
                      <Pressable
                        onPress={cycleAlbumSort}
                        hitSlop={8}
                        style={[styles.sortChip, { backgroundColor: colors.accentMuted }]}
                      >
                        <Text
                          style={[styles.sortChipText, { color: colors.textSecondary }]}
                        >
                          {SORT_LABEL[settings.albumSort]}
                        </Text>
                      </Pressable>
                      <Text style={[styles.albumsCount, { color: colors.textSecondary }]}>
                        {sortedAlbums.length}
                      </Text>
                      <Ionicons
                        name={albumsExpanded ? "chevron-up" : "chevron-down"}
                        size={15}
                        color={colors.textTertiary}
                      />
                    </View>
                  }
                  onPress={() => setAlbumsExpanded((v) => !v)}
                />
                {albumsExpanded && (
                  <View style={styles.albumGrid}>
                    {sortedAlbums.map((a) => (
                      <AlbumCard
                        key={a.id}
                        album={a}
                        width={cardW}
                        pinned={settings.pinnedAlbumIds.includes(a.id)}
                        excluded={settings.excludedAlbumIds.includes(a.id)}
                        onPress={openAlbum}
                      />
                    ))}
                  </View>
                )}
              </>
            )}

            <SectionTitle title="Utilities" />
            <View style={[styles.list, { backgroundColor: colors.surfaceElevated }]}>
              <UtilityRow
                icon="sparkles"
                iconColor={colors.accent}
                iconBg={colors.accentMuted}
                label="Clean Up Storage"
                divider
                onPress={() => router.push("/cleanup")}
              />
              <UtilityRow
                icon="map"
                iconColor={colors.accent}
                iconBg={colors.accentMuted}
                label="Places Map"
                divider
                onPress={() => router.push("/map")}
              />
              <UtilityRow
                icon="heart"
                iconColor={semantic.favorite}
                iconBg={semantic.favoriteMuted}
                label="Favorites"
                count={favoritePhotos.length}
                coverUri={favoritePhotos[0]?.uri}
                divider
                onPress={() => router.push("/favorites")}
              />
              <UtilityRow
                icon="archive"
                iconColor={semantic.archive}
                iconBg={semantic.archiveMuted}
                label="Archive"
                count={archivedPhotos.length}
                coverUri={archivedPhotos[0]?.uri}
                divider
                onPress={() => router.push("/archive")}
              />
              <UtilityRow
                icon="trash"
                iconColor={semantic.delete}
                iconBg={semantic.deleteMuted}
                label="Recently Deleted"
                count={deletedItems.length}
                divider
                onPress={() => router.push("/recently-deleted")}
              />
              <UtilityRow
                icon="eye-off"
                iconColor={colors.accent}
                iconBg={colors.accentMuted}
                label="Hidden"
                divider
                onPress={() => router.push("/hidden")}
              />
              <UtilityRow
                icon="settings-outline"
                iconColor={colors.accent}
                iconBg={colors.accentMuted}
                label="Settings"
                onPress={() => router.push("/settings")}
              />
            </View>

            {visibleCategories.length > 0 && (
              <>
                <SectionTitle title="Categories" />
                <View style={[styles.list, { backgroundColor: colors.surfaceElevated }]}>
                  {visibleCategories.map((c, i) => (
                    <CategoryRow
                      key={c.key}
                      cat={c}
                      divider={i < visibleCategories.length - 1}
                    />
                  ))}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>

      <GlassView
        intensity={82}
        style={[
          styles.searchHeader,
          { paddingTop: insets.top + 10, borderBottomColor: colors.glassBorder },
        ]}
      >
        <View style={styles.searchRow}>
          <View
            style={[
              styles.searchBar,
              {
                flex: 1,
                backgroundColor: colors.inputFill,
              },
            ]}
          >
            <Ionicons name="search" size={17} color={colors.textSecondary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search photos, albums, months…"
              placeholderTextColor={colors.textTertiary}
              style={[styles.searchInput, { color: colors.text }]}
              returnKeyType="search"
            />
            {hasActiveFilters && (
              <Pressable
                onPress={clearFilters}
                accessibilityRole="button"
                accessibilityLabel="Clear search and filters"
                hitSlop={10}
              >
                <Ionicons name="close-circle" size={17} color={colors.textTertiary} />
              </Pressable>
            )}
          </View>
          <Pressable
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            hitSlop={8}
            style={[
              styles.settingsBtn,
              {
                backgroundColor: colors.inputFill,
              },
            ]}
          >
            <Ionicons name="settings-outline" size={19} color={colors.text} />
          </Pressable>
        </View>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipScrollView}
          contentContainerStyle={styles.chipScrollContent}
        >
          {(
            [
              ["photo", "Photos"],
              ["video", "Videos"],
              ["fav", "Favorites"],
              ["audio", "Audio"],
            ] as [MediaFilter, string][]
          ).map(([f, label]) => {
            const active = activeMedia.has(f);
            return (
              <Pressable
                key={f}
                onPress={() => toggleMedia(f)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.accent : colors.inputFill,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? colors.background : colors.text },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
          <View style={[styles.chipDivider, { backgroundColor: colors.separator }]} />
          {(
            [
              ["7d", "Last 7 Days"],
              ["30d", "Last 30 Days"],
              ["year", "This Year"],
            ] as [DateFilter, string][]
          ).map(([f, label]) => {
            const active = activeDates.has(f);
            return (
              <Pressable
                key={f}
                onPress={() => toggleDate(f)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? colors.accent : colors.inputFill,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? colors.background : colors.text },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </GlassView>
    </View>
  );
}

function SectionTitle({
  title,
  accessory,
  onPress,
}: {
  title: string;
  accessory?: React.ReactNode;
  onPress?: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={[styles.sectionHeader, { marginTop: 24, marginBottom: 12 }]}
    >
      <Text style={[typography.title2, { color: colors.text }]}>{title}</Text>
      {accessory}
    </Pressable>
  );
}

const MemoryCard = memo(function MemoryCard({
  memory,
  width,
}: {
  memory: Memory;
  width: number;
}) {
  const cover = memory.photos[0];
  const onPress = useCallback(() => {
    router.push({ pathname: "/memory/[id]", params: { id: memory.id } });
  }, [memory.id]);
  return (
    <PressableScale
      onPress={onPress}
      scaleTo={0.97}
      contentStyle={[styles.memCard, { width, height: width * 0.7 }]}
    >
      {cover && (
        <Image
          source={{ uri: cover.uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
        />
      )}
      <LinearGradient
        colors={["transparent", "rgba(0,0,0,0.68)"]}
        style={[StyleSheet.absoluteFill, { top: "48%" }]}
      />
      <View style={styles.memText}>
        <Text style={styles.memTitle}>{memory.title}</Text>
        <Text style={styles.memSubtitle}>{memory.subtitle}</Text>
      </View>
    </PressableScale>
  );
});

const AlbumCard = memo(function AlbumCard({
  album,
  width,
  pinned = false,
  excluded = false,
  onPress,
}: {
  album: AlbumPreview;
  width: number;
  pinned?: boolean;
  excluded?: boolean;
  onPress: (a: AlbumPreview) => void;
}) {
  const { colors, typography } = useTheme();
  const handlePress = useCallback(() => onPress(album), [onPress, album]);
  return (
    <PressableScale
      onPress={handlePress}
      scaleTo={0.96}
      style={{ width, marginBottom: 14 }}
    >
      <View
        style={[
          styles.albumCover,
          {
            width,
            height: width,
            backgroundColor: colors.thumbPlaceholder,
            borderColor: colors.imageOutline,
          },
        ]}
      >
        {album.coverUri ? (
          <Image
            source={{ uri: album.coverUri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : (
          <View style={[styles.albumCoverFallback, { backgroundColor: colors.surface }]}>
            <Ionicons name="images" size={28} color={colors.textTertiary} />
          </View>
        )}
        {(pinned || excluded) && (
          <View style={styles.albumBadges}>
            {pinned && (
              <View style={styles.albumMiniBadge}>
                <Ionicons name="star" size={10} color="#FFD60A" />
              </View>
            )}
            {excluded && (
              <View style={styles.albumMiniBadge}>
                <Ionicons name="eye-off" size={10} color="#FFF" />
              </View>
            )}
          </View>
        )}
      </View>
      <Text
        numberOfLines={1}
        style={[typography.subhead, { color: colors.text, marginTop: 7 }]}
      >
        {album.title}
      </Text>
      <Text style={[typography.footnote, { color: colors.textSecondary }]}>
        {album.count.toLocaleString()}
      </Text>
    </PressableScale>
  );
});

const UtilityRow = memo(function UtilityRow({
  icon,
  iconColor,
  iconBg,
  label,
  count,
  coverUri,
  divider,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconColor: string;
  iconBg: string;
  label: string;
  count?: number;
  coverUri?: string;
  divider?: boolean;
  onPress: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        divider && {
          borderBottomColor: colors.separator,
          borderBottomWidth: StyleSheet.hairlineWidth,
        },
        pressed && { backgroundColor: colors.surface },
      ]}
    >
      <View style={[styles.rowThumb, { backgroundColor: iconBg }]}>
        {coverUri ? (
          <Image
            source={{ uri: coverUri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
          />
        ) : (
          <View style={styles.rowThumbCenter}>
            <Ionicons name={icon} size={20} color={iconColor} />
          </View>
        )}
      </View>
      <Text style={[typography.body, { color: colors.text, flex: 1 }]}>{label}</Text>
      {count !== undefined && count > 0 && (
        <Text
          style={[typography.subhead, { color: colors.textSecondary, marginRight: 4 }]}
        >
          {count.toLocaleString()}
        </Text>
      )}
      <Ionicons name="chevron-forward" size={17} color={colors.textTertiary} />
    </Pressable>
  );
});

type CategoryCount = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  count: number;
};

const CategoryRow = memo(function CategoryRow({
  cat,
  divider,
}: {
  cat: CategoryCount;
  divider: boolean;
}) {
  const { colors, typography } = useTheme();
  const onPress = useCallback(
    () => router.push({ pathname: "/category/[key]", params: { key: cat.key } }),
    [cat.key],
  );
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        divider && {
          borderBottomColor: colors.separator,
          borderBottomWidth: StyleSheet.hairlineWidth,
        },
        pressed && { backgroundColor: colors.surface },
      ]}
    >
      <View style={[styles.catIcon, { backgroundColor: colors.accentMuted }]}>
        <Ionicons name={cat.icon} size={17} color={colors.accent} />
      </View>
      <Text style={[typography.body, { color: colors.text, flex: 1 }]}>{cat.label}</Text>
      <Text style={[typography.subhead, { color: colors.textSecondary, marginRight: 4 }]}>
        {cat.count.toLocaleString()}
      </Text>
      <Ionicons name="chevron-forward" size={17} color={colors.textTertiary} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  searchHeader: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  settingsBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    height: 38,
    borderRadius: 12,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 15 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  albumsBadge: { flexDirection: "row", alignItems: "center", gap: 6 },
  sortChip: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: 10 },
  sortChipText: { fontSize: 11.5, fontWeight: "700" },
  albumBadges: {
    position: "absolute",
    top: 6,
    right: 6,
    flexDirection: "row",
    gap: 4,
  },
  albumMiniBadge: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "rgba(0,0,0,0.58)",
    alignItems: "center",
    justifyContent: "center",
  },
  albumsCount: { fontSize: 14, fontWeight: "600" },
  albumGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  albumCover: { borderRadius: 14, overflow: "hidden", borderWidth: 1 },
  albumCoverFallback: { flex: 1, alignItems: "center", justifyContent: "center" },
  list: { borderRadius: 16, borderCurve: "continuous", overflow: "hidden" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  rowThumb: { width: 42, height: 42, borderRadius: 9, overflow: "hidden" },
  rowThumbCenter: { flex: 1, alignItems: "center", justifyContent: "center" },
  catIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  memCard: {
    borderRadius: 20,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: "#222",
    justifyContent: "flex-end",
  },
  memText: { padding: 16 },
  memTitle: { color: "#FFF", fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  memSubtitle: {
    color: "rgba(255,255,255,0.82)",
    fontSize: 13,
    fontWeight: "500",
    marginTop: 2,
  },
  memScrollView: { marginHorizontal: -16, paddingHorizontal: 16 },
  memScrollContent: { gap: 12, paddingRight: 16, marginBottom: 4 },
  chipScrollView: { marginTop: 8 },
  chipScrollContent: { gap: 6, paddingHorizontal: 2 },
  chip: {
    minHeight: 30,
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 5,
    justifyContent: "center",
  },
  chipText: { fontSize: 13, fontWeight: "600" },
  chipDivider: { width: 1, height: 20, alignSelf: "center", marginHorizontal: 4 },
  resultsGrid: { flexDirection: "row", flexWrap: "wrap" },
  resultTile: { flex: 1, borderRadius: 6, overflow: "hidden" },
});
