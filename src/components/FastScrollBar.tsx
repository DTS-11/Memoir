import { useCallback, useMemo, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import * as Haptics from "expo-haptics";
import type { FlashListRef } from "@shopify/flash-list";
import type { GridItem, LayoutFamily } from "../utils/grouping";
import { useTheme } from "../theme/ThemeProvider";
import { GlassView } from "./GlassView";
import { clamp, EASE_OUT, SPRING_SNAP } from "../utils/motion";

type Section = { title: string; subtitle?: string; y: number };

type Props = {
  scrollFraction: SharedValue<number>;
  containerHeight: number;
  contentHeight: number;
  sections: Section[];
  family: LayoutFamily;
  listRef: React.MutableRefObject<FlashListRef<GridItem> | null>;
  topOffset?: number;
};

const THUMB_W = 4;
const THUMB_H = 44;
const TRACK_PAD_V = 6;

export function FastScrollBar({
  scrollFraction,
  containerHeight,
  contentHeight,
  sections,
  family,
  listRef,
  topOffset = 0,
}: Props) {
  const { colors, isDark } = useTheme();
  const trackH = Math.max(0, containerHeight - TRACK_PAD_V * 2);

  const thumbTop = useSharedValue(0);
  const startThumbTop = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const thumbScale = useSharedValue(1);
  const labelOpacity = useSharedValue(0);

  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const contentHeightRef = useRef(contentHeight);
  contentHeightRef.current = contentHeight;
  const trackHRef = useRef(trackH);
  trackHRef.current = trackH;
  const lastLabelKeyRef = useRef<string | null>(null);

  const [label, setLabel] = useState<{ title: string; sub?: string } | null>(null);

  useAnimatedReaction(
    () => ({ f: scrollFraction.get(), dragging: isDragging.get() }),
    ({ f, dragging }) => {
      if (!dragging) {
        thumbTop.set(f * Math.max(0, trackH - THUMB_H));
      }
    },
  );

  const snapToSection = useCallback((targetOffset: number): number => {
    const secs = sectionsRef.current;
    if (!secs.length) return targetOffset;
    let best = secs[0];
    for (const s of secs) {
      if (s.y <= targetOffset) best = s;
      else break;
    }
    return best.y;
  }, []);

  const handleDrag = useCallback(
    (rawThumbTop: number) => {
      const maxThumb = Math.max(1, trackHRef.current - THUMB_H);
      const fraction = rawThumbTop / maxThumb;
      const maxOffset = Math.max(0, contentHeightRef.current - trackHRef.current);
      const rawOffset = fraction * maxOffset;

      const shouldSnap = family === "months" || family === "years";
      const targetOffset = shouldSnap ? snapToSection(rawOffset) : rawOffset;

      const secs = sectionsRef.current;
      if (secs.length > 0) {
        let best = secs[0];
        for (const s of secs) {
          if (s.y <= (shouldSnap ? targetOffset : rawOffset)) best = s;
          else break;
        }
        const key = `${best.title}|${best.subtitle ?? ""}`;
        if (key !== lastLabelKeyRef.current) {
          lastLabelKeyRef.current = key;
          setLabel({ title: best.title, sub: best.subtitle });
          if (shouldSnap) Haptics.selectionAsync();
        }
      }

      listRef.current?.scrollToOffset({
        offset: targetOffset,
        animated: false,
      });
    },
    [family, snapToSection, listRef],
  );

  const resetLabelKey = useCallback(() => {
    lastLabelKeyRef.current = null;
  }, []);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onStart(() => {
          cancelAnimation(thumbScale);
          cancelAnimation(labelOpacity);
          isDragging.set(true);
          startThumbTop.set(thumbTop.get());
          thumbScale.set(withSpring(1.5, SPRING_SNAP));
          labelOpacity.set(withTiming(1, { duration: 120, easing: EASE_OUT }));
          scheduleOnRN(resetLabelKey);
        })
        .onUpdate((e) => {
          const maxThumb = Math.max(1, trackH - THUMB_H);
          const newTop = clamp(startThumbTop.get() + e.translationY, 0, maxThumb);
          thumbTop.set(newTop);
          scheduleOnRN(handleDrag, newTop);
        })
        .onFinalize(() => {
          isDragging.set(false);
          thumbScale.set(withSpring(1, SPRING_SNAP));
          labelOpacity.set(withTiming(0, { duration: 180, easing: EASE_OUT }));
        }),
    [
      handleDrag,
      isDragging,
      labelOpacity,
      resetLabelKey,
      startThumbTop,
      thumbScale,
      thumbTop,
      trackH,
    ],
  );

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: thumbTop.get() }, { scaleX: thumbScale.get() }],
  }));

  const labelStyle = useAnimatedStyle(() => ({
    opacity: labelOpacity.get(),
    transform: [{ translateY: thumbTop.get() + THUMB_H / 2 - 24 }],
  }));

  const trackColor = isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.08)";
  const thumbColor = isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.34)";

  return (
    <View
      style={[styles.container, { top: topOffset + TRACK_PAD_V, height: trackH }]}
      pointerEvents="box-none"
    >
      <Animated.View style={[styles.label, labelStyle]} pointerEvents="none">
        {label && (
          <GlassView intensity={85} bordered style={styles.labelBubble}>
            <Text style={[styles.labelTitle, { color: colors.text }]} numberOfLines={1}>
              {label.title}
            </Text>
            {!!label.sub && (
              <Text
                style={[styles.labelSub, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {label.sub}
              </Text>
            )}
          </GlassView>
        )}
      </Animated.View>

      <GestureDetector gesture={pan}>
        <View style={[styles.hitArea, { height: trackH }]}>
          <View style={[styles.track, { backgroundColor: trackColor }]} />
          <Animated.View
            style={[styles.thumb, { backgroundColor: thumbColor }, thumbStyle]}
          />
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    right: 0,
    width: 28,
    alignItems: "center",
  },
  hitArea: { width: 28, alignItems: "center" },
  track: { position: "absolute", top: 0, bottom: 0, width: 2, borderRadius: 1 },
  thumb: {
    position: "absolute",
    top: 0,
    width: THUMB_W,
    height: THUMB_H,
    borderRadius: THUMB_W / 2,
    transformOrigin: "right center",
  },
  label: { position: "absolute", right: 34 },
  labelBubble: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    alignItems: "flex-end",
    minWidth: 88,
    boxShadow: "0 6px 20px rgba(0, 0, 0, 0.22)",
  },
  labelTitle: { fontSize: 17, fontWeight: "700", letterSpacing: -0.3 },
  labelSub: { fontSize: 12, fontWeight: "600", marginTop: 1 },
});
