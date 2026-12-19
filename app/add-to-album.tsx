import { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { useTheme } from "../src/theme/ThemeProvider";
import { useAlbums } from "../src/hooks/useAlbums";
import { SegmentedControl } from "../src/components/SegmentedControl";

type TransferMode = "copy" | "move";
const TRANSFER_OPTIONS: { value: TransferMode; label: string }[] = [
  { value: "copy", label: "Copy" },
  { value: "move", label: "Move" },
];

export default function AddToAlbumScreen() {
  const { colors, typography, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ ids?: string; sourceAlbumId?: string }>();
  const sourceAlbumId = params.sourceAlbumId;
  const [transferMode, setTransferMode] = useState<TransferMode>("copy");

  const assetIds = useMemo<string[]>(() => {
    if (!params.ids) return [];
    try {
      const parsed = JSON.parse(params.ids);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [params.ids]);

  const { albums, loading, createAlbum, addToAlbum, moveToAlbum } = useAlbums(true);
  const [newAlbumName, setNewAlbumName] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const visibleAlbums = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return albums;
    return albums.filter((a) => a.title.toLowerCase().includes(q));
  }, [albums, filterQuery]);

  const handleCreate = useCallback(async () => {
    const title = newAlbumName.trim();
    if (!title || assetIds.length === 0 || busy) return;
    setBusy(true);
    try {
      const created = await createAlbum(title, assetIds);
      if (created) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        router.back();
      } else {
        Alert.alert("Could Not Create Album", "Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }, [assetIds, busy, createAlbum, newAlbumName]);

  const handleAddToAlbum = useCallback(
    async (albumId: string) => {
      if (busy || assetIds.length === 0) return;
      setBusy(true);
      try {
        const ok =
          sourceAlbumId && transferMode === "move"
            ? await moveToAlbum(sourceAlbumId, albumId, assetIds)
            : await addToAlbum(albumId, assetIds);
        if (ok) {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          router.back();
        } else {
          Alert.alert("Could Not Update Album", "Please try again.");
        }
      } catch {
        Alert.alert("Could Not Add Items", "Please try again.");
      } finally {
        setBusy(false);
      }
    },
    [addToAlbum, assetIds, busy, moveToAlbum, sourceAlbumId, transferMode],
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.separator }]}>
        <View style={{ flex: 1 }}>
          <Text style={[typography.title3, { color: colors.text }]}>
            {sourceAlbumId && transferMode === "move" ? "Move to Album" : "Add to Album"}
          </Text>
          <Text
            style={[typography.footnote, { color: colors.textSecondary, marginTop: 2 }]}
          >
            {assetIds.length} item{assetIds.length === 1 ? "" : "s"} selected
          </Text>
        </View>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Ionicons name="close-circle" size={26} color={colors.textTertiary} />
        </Pressable>
      </View>

      {sourceAlbumId && (
        <View style={{ paddingTop: 12 }}>
          <SegmentedControl
            options={TRANSFER_OPTIONS}
            value={transferMode}
            onChange={setTransferMode}
          />
        </View>
      )}

      <View
        style={[
          styles.createRow,
          {
            backgroundColor: isDark ? "rgba(118,118,128,0.16)" : "rgba(118,118,128,0.08)",
          },
        ]}
      >
        <Ionicons name="add-circle" size={22} color={colors.accent} />
        <TextInput
          value={newAlbumName}
          onChangeText={setNewAlbumName}
          placeholder="New album name…"
          placeholderTextColor={colors.textTertiary}
          style={[styles.input, typography.body, { color: colors.text }]}
          onSubmitEditing={handleCreate}
          returnKeyType="done"
        />
        {newAlbumName.trim().length > 0 && (
          <Pressable
            onPress={handleCreate}
            disabled={busy}
            style={[styles.createBtn, { backgroundColor: colors.accent }]}
          >
            <Text style={[styles.createBtnText, { color: colors.background }]}>
              Create
            </Text>
          </Pressable>
        )}
      </View>

      {albums.length > 6 && (
        <View
          style={[
            styles.searchRow,
            {
              backgroundColor: isDark
                ? "rgba(118,118,128,0.14)"
                : "rgba(118,118,128,0.07)",
            },
          ]}
        >
          <Ionicons name="search" size={16} color={colors.textTertiary} />
          <TextInput
            value={filterQuery}
            onChangeText={setFilterQuery}
            placeholder="Filter albums…"
            placeholderTextColor={colors.textTertiary}
            style={[styles.searchInput, { color: colors.text }]}
          />
        </View>
      )}

      {loading && albums.length === 0 ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <FlatList
          data={visibleAlbums}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) }}
          ListEmptyComponent={
            <Text
              style={[typography.subhead, styles.empty, { color: colors.textSecondary }]}
            >
              No matching albums yet. Create one above.
            </Text>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => handleAddToAlbum(item.id)}
              disabled={busy}
              style={({ pressed }) => [
                styles.albumRow,
                { borderBottomColor: colors.separator },
                pressed && { backgroundColor: colors.surface },
              ]}
            >
              <View
                style={[styles.coverWrap, { backgroundColor: colors.thumbPlaceholder }]}
              >
                {item.coverUri ? (
                  <Image
                    source={{ uri: item.coverUri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                ) : (
                  <View style={styles.fallbackCover}>
                    <Ionicons
                      name="images-outline"
                      size={20}
                      color={colors.textTertiary}
                    />
                  </View>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[typography.body, { color: colors.text }]} numberOfLines={1}>
                  {item.title}
                </Text>
                <Text style={[typography.footnote, { color: colors.textSecondary }]}>
                  {item.count.toLocaleString()} item{item.count === 1 ? "" : "s"}
                </Text>
              </View>
              <Ionicons name="add" size={20} color={colors.textTertiary} />
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  createRow: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginTop: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 46,
    borderRadius: 14,
    gap: 10,
  },
  input: { flex: 1 },
  createBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 12,
  },
  createBtnText: { fontSize: 13, fontWeight: "700" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 36,
    borderRadius: 10,
    gap: 8,
  },
  searchInput: { flex: 1, fontSize: 14 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { textAlign: "center", padding: 32 },
  albumRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  coverWrap: { width: 46, height: 46, borderRadius: 10, overflow: "hidden" },
  fallbackCover: { flex: 1, alignItems: "center", justifyContent: "center" },
});
