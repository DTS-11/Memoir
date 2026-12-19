import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import MapView, { Marker } from "react-native-maps";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import * as Haptics from "expo-haptics";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { usePhotos, type Photo } from "../src/hooks/usePhotos";
import { useTheme } from "../src/theme/ThemeProvider";
import { GlassView } from "../src/components/GlassView";
import { EmptyState } from "../src/components/EmptyState";
import { photoToParams } from "../src/utils/photoParams";
import { setViewerSession } from "../src/services/viewerSession";
import { EASE_OUT } from "../src/utils/motion";

const CARD_ENTER = FadeInDown.duration(240).easing(EASE_OUT);
const CARD_EXIT = FadeOutDown.duration(180).easing(EASE_OUT);

export default function MapScreen() {
  const { photos } = usePhotos();
  const { colors, typography, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapView>(null);

  const photosWithLocations = useMemo(
    () =>
      photos.filter(
        (p) =>
          p.location != null &&
          typeof p.location.latitude === "number" &&
          typeof p.location.longitude === "number" &&
          !(p.location.latitude === 0 && p.location.longitude === 0),
      ),
    [photos],
  );

  const [selected, setSelected] = useState<Photo | null>(null);

  const fitAll = useCallback(() => {
    if (photosWithLocations.length === 0 || !mapRef.current) return;
    Haptics.selectionAsync();
    mapRef.current.fitToCoordinates(
      photosWithLocations.map((p) => ({
        latitude: p.location!.latitude,
        longitude: p.location!.longitude,
      })),
      {
        edgePadding: {
          top: insets.top + 80,
          right: 48,
          bottom: insets.bottom + 140,
          left: 48,
        },
        animated: true,
      },
    );
  }, [insets.bottom, insets.top, photosWithLocations]);

  const openPhoto = useCallback(
    (photo: Photo) => {
      Haptics.selectionAsync();
      setViewerSession({
        photos: photosWithLocations,
        title: "Places",
        mode: "collection",
      });
      router.push({ pathname: "/photo/[id]", params: { ...photoToParams(photo) } });
    },
    [photosWithLocations],
  );

  const initialRegion = useMemo(() => {
    const first = photosWithLocations[0];
    return {
      latitude: first?.location?.latitude ?? 37.7749,
      longitude: first?.location?.longitude ?? -122.4194,
      latitudeDelta: 6.5,
      longitudeDelta: 6.5,
    };
  }, [photosWithLocations]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {photosWithLocations.length === 0 ? (
        <View style={[styles.fill, { paddingTop: insets.top + 60 }]}>
          <EmptyState
            icon="map-outline"
            title="No Geotagged Photos"
            body="Photos captured with location enabled will appear as pins on your map."
            actionLabel="Go Back"
            onAction={() => router.back()}
          />
        </View>
      ) : (
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          initialRegion={initialRegion}
          userInterfaceStyle={isDark ? "dark" : "light"}
          showsUserLocation
          showsMyLocationButton={false}
          onPress={() => setSelected(null)}
        >
          {photosWithLocations.map((photo) => {
            const isActive = selected?.id === photo.id;
            return (
              <Marker
                key={photo.id}
                coordinate={{
                  latitude: photo.location!.latitude,
                  longitude: photo.location!.longitude,
                }}
                onPress={() => {
                  Haptics.selectionAsync();
                  setSelected(photo);
                }}
              >
                <View style={[styles.markerContainer, isActive && styles.markerActive]}>
                  <Image
                    source={{ uri: photo.uri }}
                    style={styles.markerImage}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                  />
                </View>
              </Marker>
            );
          })}
        </MapView>
      )}

      <View style={[styles.topRow, { top: insets.top + 10 }]} pointerEvents="box-none">
        <GlassView intensity={84} bordered style={styles.headerPill}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            style={styles.backButton}
            hitSlop={8}
          >
            <Ionicons name="chevron-back" size={22} color={colors.text} />
            <View>
              <Text
                style={[typography.subhead, { color: colors.text, fontWeight: "700" }]}
              >
                Places
              </Text>
              {photosWithLocations.length > 0 && (
                <Text style={[typography.caption2, { color: colors.textSecondary }]}>
                  {photosWithLocations.length} pinned
                </Text>
              )}
            </View>
          </Pressable>
        </GlassView>

        {photosWithLocations.length > 1 && (
          <GlassView intensity={84} bordered style={styles.fitPill}>
            <Pressable
              onPress={fitAll}
              accessibilityRole="button"
              accessibilityLabel="Fit all pinned photos"
              style={styles.fitBtn}
              hitSlop={8}
            >
              <Ionicons name="locate-outline" size={20} color={colors.text} />
            </Pressable>
          </GlassView>
        )}
      </View>

      {selected && (
        <Animated.View
          entering={CARD_ENTER}
          exiting={CARD_EXIT}
          style={[styles.previewWrap, { bottom: Math.max(insets.bottom, 16) }]}
        >
          <GlassView intensity={88} bordered style={styles.previewCard}>
            <Pressable onPress={() => openPhoto(selected)} style={styles.previewRow}>
              <Image
                source={{ uri: selected.uri }}
                style={styles.previewThumb}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={[typography.headline, { color: colors.text }]}
                  numberOfLines={1}
                >
                  {new Date(selected.creationTime).toLocaleDateString(undefined, {
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </Text>
                <Text
                  style={[
                    typography.footnote,
                    { color: colors.textSecondary, marginTop: 2 },
                  ]}
                  numberOfLines={1}
                >
                  {selected.filename}
                </Text>
              </View>
              <View style={[styles.openBadge, { backgroundColor: colors.accent }]}>
                <Ionicons name="chevron-forward" size={18} color={colors.background} />
              </View>
            </Pressable>
          </GlassView>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  fill: { flex: 1 },
  topRow: {
    position: "absolute",
    left: 16,
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerPill: { borderRadius: 24, overflow: "hidden" },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 10,
    paddingRight: 14,
    paddingVertical: 8,
    gap: 8,
  },
  fitPill: { borderRadius: 22, overflow: "hidden" },
  fitBtn: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
  markerContainer: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: "#FFF",
    padding: 2,
    boxShadow: "0 3px 8px rgba(0, 0, 0, 0.3)",
  },
  markerActive: {
    width: 56,
    height: 56,
    borderRadius: 10,
    transform: [{ scale: 1.06 }],
  },
  markerImage: { flex: 1, borderRadius: 8 },
  previewWrap: { position: "absolute", left: 16, right: 16 },
  previewCard: { borderRadius: 24, borderCurve: "continuous", overflow: "hidden" },
  previewRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    gap: 12,
  },
  previewThumb: { width: 58, height: 58, borderRadius: 12 },
  openBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
});
