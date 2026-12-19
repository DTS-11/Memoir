import { useCallback, useEffect, useMemo, useRef } from "react";
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useTheme } from "../../src/theme/ThemeProvider";
import { addTabScrollToTopListener } from "../../src/hooks/useTabScrollToTop";
import { TopGlassBar } from "../../src/components/TopGlassBar";
import { EmptyState } from "../../src/components/EmptyState";
import { PressableScale } from "../../src/components/PressableScale";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { photoToParams } from "../../src/utils/photoParams";
import {
  buildMemories,
  setViewerSession,
  type Memory,
} from "../../src/services/viewerSession";
import { semantic } from "../../src/theme/tokens";

type OnThisDayGroup = { year: number; photos: Photo[] };

function buildOnThisDay(photos: Photo[]): OnThisDayGroup[] {
  const now = new Date();
  const groups = new Map<number, Photo[]>();
  for (const p of photos) {
    const d = new Date(p.creationTime);
    if (d.getFullYear() >= now.getFullYear()) continue;
    if (d.getMonth() !== now.getMonth() || d.getDate() !== now.getDate()) continue;
    const arr = groups.get(d.getFullYear()) ?? [];
    arr.push(p);
    groups.set(d.getFullYear(), arr);
  }
  return Array.from(groups.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, arr]) => ({ year, photos: arr.slice(0, 20) }));
}

export default function ForYou() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { photos, favoritePhotos, permission } = usePhotos();
  const { width } = useWindowDimensions();

  const memories = useMemo(() => buildMemories(photos, 8), [photos]);
  const onThisDay = useMemo(() => buildOnThisDay(photos), [photos]);
  const enabled = permission === "granted" || permission === "limited";
  const scrollRef = useRef<ScrollView>(null);

  const hero = memories[0];
  const restMemories = memories.slice(1);
  const featured = favoritePhotos.length > 0 ? favoritePhotos : photos;
  const videoCount = useMemo(
    () => photos.reduce((n, p) => n + (p.mediaType === "video" ? 1 : 0), 0),
    [photos],
  );
  const photoCount = photos.length - videoCount;

  useEffect(() => {
    return addTabScrollToTopListener("for-you", () => {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, []);

  const openPhotoInContext = useCallback((p: Photo, context: Photo[], title: string) => {
    setViewerSession({ photos: context, title, mode: "collection" });
    router.push({ pathname: "/photo/[id]", params: { ...photoToParams(p) } });
  }, []);

  if (!enabled) {
    return (
      <View style={[styles.fill, { backgroundColor: colors.background }]}>
        <TopGlassBar title="For You" />
        <EmptyState
          icon="sparkles-outline"
          title="Memories will live here"
          body="Allow photo access to surface highlights and On This Day stories from your library."
          actionLabel="Allow Photo Access"
          onAction={() => router.push("/permission")}
        />
      </View>
    );
  }

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{
          paddingTop: insets.top + 82,
          paddingBottom: insets.bottom + 110,
        }}
        showsVerticalScrollIndicator={false}
      >
        {photos.length > 0 && (
          <View style={styles.statsRow}>
            <StatPill
              icon="image-outline"
              label="Photos"
              value={photoCount}
              onPress={() => router.push("/(tabs)")}
            />
            <StatPill
              icon="videocam-outline"
              label="Videos"
              value={videoCount}
              onPress={() =>
                router.push({ pathname: "/category/[key]", params: { key: "video" } })
              }
            />
            <StatPill
              icon="heart-outline"
              label="Favorites"
              value={favoritePhotos.length}
              tint={semantic.favorite}
              onPress={() => router.push("/favorites")}
            />
          </View>
        )}

        <Text
          style={[
            typography.title2,
            { color: colors.text, marginHorizontal: 16, marginBottom: 12, marginTop: 8 },
          ]}
        >
          Memories
        </Text>

        {hero ? (
          <>
            <MemoryHero memory={hero} width={width - 32} />
            {restMemories.length > 0 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                decelerationRate="fast"
                snapToInterval={(width - 32) * 0.66 + 12}
                contentContainerStyle={styles.hScroll}
              >
                {restMemories.map((m) => (
                  <MemoryCard key={m.id} memory={m} width={(width - 32) * 0.66} />
                ))}
              </ScrollView>
            )}
          </>
        ) : (
          <View style={{ paddingHorizontal: 16 }}>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              Memories will appear here as your library grows — any month with 3 or more
              photos becomes an interactive story.
            </Text>
          </View>
        )}

        {onThisDay.length > 0 && (
          <>
            <Text
              style={[
                typography.title2,
                {
                  color: colors.text,
                  marginHorizontal: 16,
                  marginTop: 28,
                  marginBottom: 4,
                },
              ]}
            >
              On This Day
            </Text>
            {onThisDay.map((g) => (
              <View key={g.year} style={styles.otdGroup}>
                <Text
                  style={[
                    typography.subhead,
                    {
                      color: colors.textSecondary,
                      marginHorizontal: 16,
                      marginBottom: 8,
                    },
                  ]}
                >
                  {g.year} · {g.photos.length} photo{g.photos.length === 1 ? "" : "s"}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.stripScroll}
                >
                  {g.photos.map((p) => (
                    <PressableScale
                      key={p.id}
                      onPress={() =>
                        openPhotoInContext(p, g.photos, `On This Day · ${g.year}`)
                      }
                      scaleTo={0.95}
                      contentStyle={[
                        styles.feature,
                        { backgroundColor: colors.thumbPlaceholder },
                      ]}
                    >
                      <Image
                        source={{ uri: p.uri }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                      />
                    </PressableScale>
                  ))}
                </ScrollView>
              </View>
            ))}
          </>
        )}

        {featured.length > 0 && (
          <>
            <View style={styles.sectionHead}>
              <Text style={[typography.title2, { color: colors.text }]}>
                {favoritePhotos.length > 0 ? "Favorites" : "Featured"}
              </Text>
              {favoritePhotos.length > 0 && (
                <PressableScale onPress={() => router.push("/favorites")}>
                  <Text style={[typography.subhead, { color: colors.accent }]}>
                    See All
                  </Text>
                </PressableScale>
              )}
            </View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.stripScroll}
            >
              {featured.slice(0, 14).map((p) => (
                <PressableScale
                  key={p.id}
                  onPress={() =>
                    openPhotoInContext(
                      p,
                      featured,
                      favoritePhotos.length > 0 ? "Favorites" : "Featured",
                    )
                  }
                  scaleTo={0.95}
                  contentStyle={[
                    styles.feature,
                    {
                      backgroundColor: colors.thumbPlaceholder,
                      borderColor: colors.imageOutline,
                    },
                  ]}
                >
                  <Image
                    source={{ uri: p.uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                </PressableScale>
              ))}
            </ScrollView>
          </>
        )}
      </ScrollView>
      <TopGlassBar title="For You" />
    </View>
  );
}

function StatPill({
  icon,
  label,
  value,
  tint,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: number;
  tint?: string;
  onPress: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      style={styles.statWrap}
      contentStyle={[styles.statPill, { backgroundColor: colors.surfaceElevated }]}
    >
      <Ionicons name={icon} size={18} color={tint ?? colors.accent} />
      <Text
        style={[
          typography.headline,
          { color: colors.text, marginTop: 4, fontVariant: ["tabular-nums"] },
        ]}
      >
        {value.toLocaleString()}
      </Text>
      <Text style={[typography.caption2, { color: colors.textSecondary }]}>{label}</Text>
    </PressableScale>
  );
}

function MemoryCard({ memory, width }: { memory: Memory; width: number }) {
  const cover = memory.photos[0];
  return (
    <PressableScale
      onPress={() => router.push({ pathname: "/memory/[id]", params: { id: memory.id } })}
      scaleTo={0.97}
      contentStyle={[styles.memCard, { width, height: width * 1.0 }]}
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
        colors={["transparent", "rgba(0,0,0,0.72)"]}
        style={[StyleSheet.absoluteFill, { top: "48%" }]}
      />
      <View style={styles.memText}>
        <Text style={styles.memTitle}>{memory.title}</Text>
        <Text style={styles.memSubtitle}>{memory.subtitle}</Text>
      </View>
    </PressableScale>
  );
}

function MemoryHero({ memory, width }: { memory: Memory; width: number }) {
  const cover = memory.photos[0];
  return (
    <PressableScale
      onPress={() => router.push({ pathname: "/memory/[id]", params: { id: memory.id } })}
      scaleTo={0.98}
      style={{ marginHorizontal: 16 }}
      contentStyle={[styles.memHero, { width, height: Math.min(width * 1.08, 420) }]}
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
        colors={["transparent", "rgba(0,0,0,0.78)"]}
        style={[StyleSheet.absoluteFill, { top: "42%" }]}
      />
      <View style={styles.memHeroText}>
        <Text style={styles.memHeroEyebrow}>Featured Memory</Text>
        <Text style={styles.memHeroTitle}>{memory.title}</Text>
        <Text style={styles.memSubtitle}>{memory.subtitle}</Text>
        <View style={styles.memHeroChip}>
          <Ionicons name="play" size={12} color="#000" style={{ marginLeft: 1 }} />
          <Text style={styles.memHeroChipText}>Play Story</Text>
        </View>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  statsRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 18,
  },
  statWrap: { flex: 1 },
  statPill: {
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderCurve: "continuous",
    alignItems: "center",
  },
  hScroll: { paddingHorizontal: 16, gap: 12, marginTop: 12 },
  stripScroll: { paddingHorizontal: 16, gap: 10 },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginHorizontal: 16,
    marginTop: 28,
    marginBottom: 12,
  },
  memCard: {
    borderRadius: 20,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: "#222",
    justifyContent: "flex-end",
  },
  memHero: {
    borderRadius: 26,
    borderCurve: "continuous",
    overflow: "hidden",
    backgroundColor: "#222",
    justifyContent: "flex-end",
  },
  memText: { padding: 14 },
  memTitle: { color: "#FFF", fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  memSubtitle: {
    color: "rgba(255,255,255,0.84)",
    fontSize: 13,
    fontWeight: "500",
    marginTop: 2,
  },
  memHeroText: { padding: 20 },
  memHeroEyebrow: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
    textTransform: "uppercase",
    marginBottom: 5,
  },
  memHeroTitle: { color: "#FFF", fontSize: 28, fontWeight: "800", letterSpacing: -0.5 },
  memHeroChip: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 12,
    backgroundColor: "#FFF",
    borderRadius: 18,
    paddingLeft: 12,
    paddingRight: 14,
    paddingVertical: 8,
  },
  memHeroChipText: { color: "#000", fontSize: 13, fontWeight: "700" },
  otdGroup: { marginTop: 14, gap: 6 },
  feature: {
    width: 136,
    height: 174,
    borderRadius: 16,
    overflow: "hidden",
    borderWidth: 1,
  },
});
