import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { usePhotos } from "../../src/hooks/usePhotos";
import { buildMemories, setViewerSession } from "../../src/services/viewerSession";
import { photoToParams } from "../../src/utils/photoParams";
import { EASE_OUT, project, rubberband, SPRING_SNAP } from "../../src/utils/motion";

const STORY_MS = 4000;

export default function MemoryStoryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { photos } = usePhotos();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();

  const memory = useMemo(
    () => buildMemories(photos, 24).find((m) => m.id === id) ?? null,
    [photos, id],
  );
  const slides = useMemo(
    () =>
      memory ? memory.photos.filter((p) => p.mediaType === "photo").slice(0, 12) : [],
    [memory],
  );

  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const progress = useSharedValue(0);
  const kenBurns = useSharedValue(1);
  const dismissY = useSharedValue(0);
  const startDismissY = useSharedValue(0);
  const bgOpacity = useSharedValue(1);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const current = slides[index];

  const close = useCallback(() => {
    router.back();
  }, []);

  const stepNext = useCallback(() => {
    setIndex((prev) => {
      if (prev + 1 >= slides.length) {
        close();
        return prev;
      }
      Haptics.selectionAsync();
      return prev + 1;
    });
  }, [close, slides.length]);

  const stepPrev = useCallback(() => {
    setIndex((prev) => {
      if (prev === 0) return 0;
      Haptics.selectionAsync();
      return prev - 1;
    });
  }, []);

  useEffect(() => {
    if (!current || paused) {
      cancelAnimation(progress);
      cancelAnimation(kenBurns);
      return;
    }
    const remaining = Math.max(200, (1 - progress.get()) * STORY_MS);
    progress.set(
      withTiming(1, { duration: remaining, easing: Easing.linear }, (finished) => {
        if (finished && !pausedRef.current) {
          scheduleOnRN(stepNext);
        }
      }),
    );
    if (!reduced) {
      kenBurns.set(withTiming(1.09, { duration: remaining, easing: Easing.linear }));
    }
    return () => {
      cancelAnimation(progress);
      cancelAnimation(kenBurns);
    };
  }, [current, index, paused, progress, kenBurns, reduced, stepNext]);

  useEffect(() => {
    progress.set(0);
    kenBurns.set(1);
  }, [index, progress, kenBurns]);

  const dismissPan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([10, 10])
        .onStart(() => {
          cancelAnimation(dismissY);
          cancelAnimation(bgOpacity);
          startDismissY.set(dismissY.get());
        })
        .onUpdate((e) => {
          const raw = startDismissY.get() + e.translationY;
          dismissY.set(raw >= 0 ? raw : rubberband(raw, height * 0.4));
          const p = Math.min(1, Math.max(0, raw) / (height * 0.4));
          bgOpacity.set(1 - p * 0.65);
        })
        .onEnd((e) => {
          const projected = dismissY.get() + project(e.velocityY);
          if (projected > height * 0.25 || e.translationY > 120) {
            bgOpacity.set(withTiming(0, { duration: 180, easing: EASE_OUT }));
            dismissY.set(
              withSpring(
                height,
                {
                  duration: 260,
                  dampingRatio: 1,
                  velocity: e.velocityY,
                  overshootClamping: true,
                },
                (f) => {
                  if (f) scheduleOnRN(close);
                },
              ),
            );
          } else {
            dismissY.set(withSpring(0, { ...SPRING_SNAP, velocity: e.velocityY }));
            bgOpacity.set(withTiming(1, { duration: 160, easing: EASE_OUT }));
          }
        }),
    [bgOpacity, close, dismissY, height, startDismissY],
  );

  const openCurrentInViewer = useCallback(() => {
    if (!memory || !current) return;
    setPaused(true);
    setViewerSession({ photos: memory.photos, title: memory.title, mode: "collection" });
    router.push({ pathname: "/photo/[id]", params: { ...photoToParams(current) } });
  }, [current, memory]);

  const containerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: dismissY.get() }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({ opacity: bgOpacity.get() }));
  const photoScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: kenBurns.get() }],
  }));
  const activeFillStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: progress.get() }],
  }));

  if (!memory || slides.length === 0) {
    return (
      <View style={[styles.root, styles.center]}>
        <Text style={styles.emptyText}>Memory unavailable</Text>
        <Pressable onPress={close} style={styles.closeFallback}>
          <Text style={styles.closeFallbackText}>Close</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.transparentRoot}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.blackBg, backdropStyle]} />

      <GestureDetector gesture={dismissPan}>
        <Animated.View style={[styles.fill, containerStyle]}>
          {current && (
            <Animated.View style={[StyleSheet.absoluteFill, photoScaleStyle]}>
              <Image
                source={{ uri: current.uri }}
                style={{ width, height }}
                contentFit="cover"
                transition={220}
                cachePolicy="memory-disk"
              />
            </Animated.View>
          )}

          <LinearGradient
            colors={[
              "rgba(0,0,0,0.55)",
              "transparent",
              "transparent",
              "rgba(0,0,0,0.72)",
            ]}
            locations={[0, 0.22, 0.65, 1]}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />

          <View style={styles.tapZones}>
            <Pressable
              style={styles.tapHalf}
              onPress={stepPrev}
              onLongPress={() => setPaused(true)}
              onPressOut={() => setPaused(false)}
              delayLongPress={180}
            />
            <Pressable
              style={styles.tapHalf}
              onPress={stepNext}
              onLongPress={() => setPaused(true)}
              onPressOut={() => setPaused(false)}
              delayLongPress={180}
            />
          </View>

          <View
            style={[styles.topOverlay, { paddingTop: insets.top + 10 }]}
            pointerEvents="box-none"
          >
            <View style={styles.progressRow}>
              {slides.map((s, i) => (
                <View key={s.id} style={styles.progressTrack}>
                  {i < index ? (
                    <View style={styles.progressDone} />
                  ) : i === index ? (
                    <Animated.View style={[styles.progressActive, activeFillStyle]} />
                  ) : null}
                </View>
              ))}
            </View>
            <View style={styles.headerRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.eyebrow}>Memory</Text>
                <Text style={styles.title}>{memory.title}</Text>
              </View>
              <Pressable
                onPress={close}
                accessibilityRole="button"
                accessibilityLabel="Close memory"
                hitSlop={10}
                style={styles.closeBtn}
              >
                <Ionicons name="close" size={24} color="#FFF" />
              </Pressable>
            </View>
          </View>

          <View
            style={[styles.bottomOverlay, { paddingBottom: Math.max(insets.bottom, 20) }]}
            pointerEvents="box-none"
          >
            <Text style={styles.slideDate}>
              {current
                ? new Date(current.creationTime).toLocaleDateString(undefined, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })
                : ""}
            </Text>
            <Text style={styles.subtitle}>
              {index + 1} of {slides.length} · {memory.subtitle}
            </Text>
            <View style={styles.actionsRow}>
              <Pressable
                onPress={openCurrentInViewer}
                style={({ pressed }) => [styles.actionPill, pressed && { opacity: 0.8 }]}
              >
                <Ionicons name="expand-outline" size={16} color="#000" />
                <Text style={styles.actionPillText}>Open in Viewer</Text>
              </Pressable>
              <Pressable
                onPress={() => setPaused((p) => !p)}
                accessibilityRole="button"
                accessibilityLabel={paused ? "Resume memory" : "Pause memory"}
                style={styles.pauseBtn}
                hitSlop={8}
              >
                <Ionicons name={paused ? "play" : "pause"} size={18} color="#FFF" />
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  transparentRoot: { flex: 1, backgroundColor: "transparent" },
  root: { flex: 1, backgroundColor: "#000" },
  blackBg: { backgroundColor: "#000" },
  fill: { flex: 1, overflow: "hidden" },
  center: { alignItems: "center", justifyContent: "center", gap: 16 },
  emptyText: { color: "rgba(255,255,255,0.7)", fontSize: 16 },
  closeFallback: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: "#FFF",
  },
  closeFallbackText: { color: "#000", fontWeight: "700" },
  tapZones: { ...StyleSheet.absoluteFill, flexDirection: "row" },
  tapHalf: { flex: 1 },
  topOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 14,
    gap: 12,
  },
  progressRow: { flexDirection: "row", gap: 4 },
  progressTrack: {
    flex: 1,
    height: 2.5,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
    overflow: "hidden",
  },
  progressDone: { width: "100%", height: "100%", backgroundColor: "#FFF" },
  progressActive: {
    width: "100%",
    height: "100%",
    backgroundColor: "#FFF",
    transformOrigin: "left center",
  },
  headerRow: { flexDirection: "row", alignItems: "center" },
  eyebrow: {
    color: "rgba(255,255,255,0.78)",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
    textTransform: "uppercase",
  },
  title: { color: "#FFF", fontSize: 22, fontWeight: "800", letterSpacing: -0.3 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,0.42)",
    alignItems: "center",
    justifyContent: "center",
  },
  bottomOverlay: {
    position: "absolute",
    left: 18,
    right: 18,
    bottom: 0,
    gap: 4,
  },
  slideDate: { color: "#FFF", fontSize: 18, fontWeight: "700", letterSpacing: -0.2 },
  subtitle: { color: "rgba(255,255,255,0.8)", fontSize: 13.5, fontWeight: "500" },
  actionsRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FFF",
    paddingLeft: 14,
    paddingRight: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  actionPillText: { color: "#000", fontSize: 13.5, fontWeight: "700" },
  pauseBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.2)",
    alignItems: "center",
    justifyContent: "center",
  },
});
