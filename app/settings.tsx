import { useCallback, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import Constants from "expo-constants";
import { router } from "expo-router";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../src/theme/ThemeProvider";
import { GlassView } from "../src/components/GlassView";
import { SegmentedControl } from "../src/components/SegmentedControl";
import { useSettings, type ThemePreference } from "../src/hooks/useSettings";
import { useAlbums } from "../src/hooks/useAlbums";
import { usePhotos } from "../src/hooks/usePhotos";
import { semantic } from "../src/theme/tokens";
import type { LayoutFamily } from "../src/utils/grouping";

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "system", label: "System" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

const FAMILY_OPTIONS: { value: LayoutFamily; label: string }[] = [
  { value: "years", label: "Years" },
  { value: "months", label: "Months" },
  { value: "days", label: "Days" },
  { value: "all", label: "All" },
];

export default function SettingsScreen() {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  const { settings, updateSettings, toggleExcludedAlbum } = useSettings();
  const { permission, refresh, mediaVersion } = usePhotos();
  const enabled = permission === "granted" || permission === "limited";
  const { albums } = useAlbums(enabled, mediaVersion);
  const [foldersExpanded, setFoldersExpanded] = useState(false);

  const version = Constants.expoConfig?.version ?? "0.10.0";

  const clearCache = useCallback(async () => {
    Haptics.selectionAsync();
    try {
      await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert("Cache Cleared", "Thumbnail memory and disk cache have been cleared.");
    } catch {
      Alert.alert("Could Not Clear Cache", "Please try again.");
    }
  }, []);

  const resyncLibrary = useCallback(async () => {
    Haptics.selectionAsync();
    await refresh();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert("Library Synced", "Checked your device for new and updated media.");
  }, [refresh]);

  return (
    <View style={[styles.fill, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 68,
          paddingBottom: Math.max(insets.bottom, 24) + 24,
          paddingHorizontal: 16,
          gap: 20,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            APPEARANCE
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceElevated, padding: 14, gap: 14 },
            ]}
          >
            <View style={styles.segmentRow}>
              <Text style={[typography.body, { color: colors.text }]}>Theme</Text>
              <SegmentedControl
                options={THEME_OPTIONS}
                value={settings.themePreference}
                onChange={(themePreference) => updateSettings({ themePreference })}
              />
            </View>
            <View style={[styles.divider, { backgroundColor: colors.separator }]} />
            <View style={styles.segmentRow}>
              <Text style={[typography.body, { color: colors.text }]}>
                Default Library View
              </Text>
              <SegmentedControl
                options={FAMILY_OPTIONS}
                value={settings.defaultFamily}
                onChange={(defaultFamily) => updateSettings({ defaultFamily })}
              />
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            VIDEO PLAYBACK
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surfaceElevated }]}>
            <ToggleRow
              icon="play-circle-outline"
              label="Auto-play videos"
              value={settings.autoPlayVideos}
              onValueChange={(autoPlayVideos) => updateSettings({ autoPlayVideos })}
              divider
            />
            <ToggleRow
              icon="volume-mute-outline"
              label="Start videos muted"
              value={settings.startVideosMuted}
              onValueChange={(startVideosMuted) => updateSettings({ startVideosMuted })}
              divider
            />
            <ToggleRow
              icon="repeat-outline"
              label="Loop videos"
              value={settings.loopVideos}
              onValueChange={(loopVideos) => updateSettings({ loopVideos })}
            />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            PRIVACY & LOCK
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surfaceElevated }]}>
            <ToggleRow
              icon="eye-off-outline"
              label="Lock Hidden album"
              value={settings.lockHidden}
              onValueChange={(lockHidden) => updateSettings({ lockHidden })}
              divider
            />
            <ToggleRow
              icon="archive-outline"
              label="Lock Archive album"
              value={settings.lockArchive}
              onValueChange={(lockArchive) => updateSettings({ lockArchive })}
            />
          </View>
        </View>

        {albums.length > 0 && (
          <View style={styles.section}>
            <Pressable
              onPress={() => setFoldersExpanded((v) => !v)}
              style={styles.sectionHeaderBtn}
            >
              <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
                LIBRARY FOLDERS (
                {albums.length -
                  settings.excludedAlbumIds.filter((id) =>
                    albums.some((a) => a.id === id),
                  ).length}
                /{albums.length} SHOWN)
              </Text>
              <Ionicons
                name={foldersExpanded ? "chevron-up" : "chevron-down"}
                size={15}
                color={colors.textTertiary}
              />
            </Pressable>
            <View style={[styles.card, { backgroundColor: colors.surfaceElevated }]}>
              <Pressable
                onPress={() => setFoldersExpanded((v) => !v)}
                style={styles.actionRow}
              >
                <View style={[styles.iconBox, { backgroundColor: colors.accentMuted }]}>
                  <Ionicons name="folder-open-outline" size={18} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { color: colors.text }]}>
                    Choose folders for Library
                  </Text>
                  <Text style={[typography.caption1, { color: colors.textSecondary }]}>
                    Hide clutter like WhatsApp or Stickers without deleting files
                  </Text>
                </View>
                <Ionicons
                  name={foldersExpanded ? "chevron-up" : "chevron-forward"}
                  size={17}
                  color={colors.textTertiary}
                />
              </Pressable>
              {foldersExpanded &&
                albums.map((album) => {
                  const excluded = settings.excludedAlbumIds.includes(album.id);
                  return (
                    <View
                      key={album.id}
                      style={[
                        styles.folderRow,
                        {
                          borderTopColor: colors.separator,
                          borderTopWidth: StyleSheet.hairlineWidth,
                        },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[typography.subhead, { color: colors.text }]}
                          numberOfLines={1}
                        >
                          {album.title}
                        </Text>
                        <Text
                          style={[typography.caption2, { color: colors.textSecondary }]}
                        >
                          {album.count.toLocaleString()} item
                          {album.count === 1 ? "" : "s"}
                        </Text>
                      </View>
                      <Switch
                        value={!excluded}
                        onValueChange={() => {
                          Haptics.selectionAsync();
                          toggleExcludedAlbum(album.id);
                        }}
                        trackColor={{ true: colors.accent, false: colors.separator }}
                      />
                    </View>
                  );
                })}
            </View>
          </View>
        )}

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            STORAGE & SYNC
          </Text>
          <View style={[styles.card, { backgroundColor: colors.surfaceElevated }]}>
            <ActionRow
              icon="sparkles-outline"
              label="Clean Up Storage"
              subtitle="Large videos, duplicates & screenshots"
              onPress={() => router.push("/cleanup")}
              divider
            />
            <ActionRow
              icon="sync-outline"
              label="Rescan Library"
              subtitle="Force check for newly saved photos & videos"
              onPress={resyncLibrary}
              divider
            />
            <ActionRow
              icon="layers-outline"
              label="Clear Thumbnail Cache"
              onPress={clearCache}
            />
          </View>
        </View>

        <View style={styles.footer}>
          <Text style={[typography.footnote, { color: colors.textSecondary }]}>
            Memoir v{version}
          </Text>
          <Text
            style={[typography.caption1, { color: colors.textTertiary, marginTop: 2 }]}
          >
            100% local — your photos never leave this device.
          </Text>
        </View>
      </ScrollView>

      <GlassView
        intensity={84}
        style={[
          styles.header,
          { paddingTop: insets.top + 8, borderBottomColor: colors.glassBorder },
        ]}
      >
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
          Settings
        </Text>
        <View style={styles.backBtn} />
      </GlassView>
    </View>
  );
}

function ToggleRow({
  icon,
  label,
  value,
  onValueChange,
  divider,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: boolean;
  onValueChange: (v: boolean) => void;
  divider?: boolean;
}) {
  const { colors, typography } = useTheme();
  return (
    <View
      style={[
        styles.toggleRow,
        divider && {
          borderBottomColor: colors.separator,
          borderBottomWidth: StyleSheet.hairlineWidth,
        },
      ]}
    >
      <View style={[styles.iconBox, { backgroundColor: colors.accentMuted }]}>
        <Ionicons name={icon} size={18} color={colors.accent} />
      </View>
      <Text style={[typography.body, { color: colors.text, flex: 1 }]}>{label}</Text>
      <Switch
        value={value}
        onValueChange={(v) => {
          Haptics.selectionAsync();
          onValueChange(v);
        }}
        trackColor={{ true: colors.accent, false: colors.separator }}
      />
    </View>
  );
}

function ActionRow({
  icon,
  label,
  subtitle,
  tint,
  divider,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  subtitle?: string;
  tint?: string;
  divider?: boolean;
  onPress: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionRow,
        divider && {
          borderBottomColor: colors.separator,
          borderBottomWidth: StyleSheet.hairlineWidth,
        },
        pressed && { backgroundColor: colors.surface },
      ]}
    >
      <View style={[styles.iconBox, { backgroundColor: colors.accentMuted }]}>
        <Ionicons name={icon} size={18} color={tint ?? colors.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.body, { color: colors.text }]}>{label}</Text>
        {subtitle && (
          <Text style={[typography.caption1, { color: colors.textSecondary }]}>
            {subtitle}
          </Text>
        )}
      </View>
      <Ionicons name="chevron-forward" size={17} color={colors.textTertiary} />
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
  backBtn: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  section: { gap: 8 },
  sectionHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "700",
    letterSpacing: 0.6,
    paddingHorizontal: 4,
  },
  card: { borderRadius: 16, borderCurve: "continuous", overflow: "hidden" },
  segmentRow: { gap: 10 },
  divider: { height: StyleSheet.hairlineWidth },
  toggleRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  folderRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  iconBox: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: { alignItems: "center", paddingTop: 6 },
});
