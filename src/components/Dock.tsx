import { useCallback, useEffect, useMemo } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";
import type { BottomTabBarProps } from "expo-router/tabs";
import { GlassView } from "./GlassView";
import { useTheme } from "../theme/ThemeProvider";
import { TabIcon, type TabIconName } from "./TabIcon";
import { emitTabScrollToTop } from "../hooks/useTabScrollToTop";
import { clamp, EASE_OUT, SPRING_SNAP } from "../utils/motion";

const iconMap: Record<string, { icon: TabIconName; label: string }> = {
  index: { icon: "library", label: "Library" },
  "for-you": { icon: "sparkles", label: "For You" },
  albums: { icon: "albums", label: "Browse" },
};

const SLOT = 74;
const INDICATOR_INSET = 5;

export function Dock(props: BottomTabBarProps) {
  const { state, navigation } = props;
  const insets = useSafeAreaInsets();
  const { colors, isDark } = useTheme();

  const visibleRoutes = useMemo(
    () =>
      state.routes.filter((r) => {
        const name = r.name.replace(/^\(.*\)\//, "");
        return name in iconMap;
      }),
    [state.routes],
  );

  const focusedVisibleIdx = Math.max(
    0,
    visibleRoutes.findIndex((r) => r.key === state.routes[state.index]?.key),
  );

  const indicatorX = useSharedValue(focusedVisibleIdx * SLOT);
  const startX = useSharedValue(0);
  const dragScale = useSharedValue(1);
  const lastHoveredIdx = useSharedValue(focusedVisibleIdx);
  const isDragging = useSharedValue(false);

  useEffect(() => {
    if (!isDragging.get()) {
      indicatorX.set(withSpring(focusedVisibleIdx * SLOT, SPRING_SNAP));
      lastHoveredIdx.set(focusedVisibleIdx);
    }
  }, [focusedVisibleIdx, indicatorX, lastHoveredIdx, isDragging]);

  const navigateToIndex = useCallback(
    (idx: number) => {
      const route = visibleRoutes[idx];
      if (!route) return;
      const name = route.name.replace(/^\(.*\)\//, "");
      if (idx === focusedVisibleIdx) {
        Haptics.selectionAsync();
        emitTabScrollToTop(name);
        return;
      }
      const event = navigation.emit({
        type: "tabPress",
        target: route.key,
        canPreventDefault: true,
      });
      if (!event.defaultPrevented) {
        Haptics.selectionAsync();
        navigation.navigate(route.name, route.params);
      }
    },
    [visibleRoutes, focusedVisibleIdx, navigation],
  );

  const fireTick = useCallback(() => {
    Haptics.selectionAsync();
  }, []);

  const count = visibleRoutes.length;
  const maxX = Math.max(0, (count - 1) * SLOT);
  const pillWidth = SLOT * count;
  const indicatorWidth = SLOT - INDICATOR_INSET * 2;

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-8, 8])
        .onStart(() => {
          isDragging.set(true);
          cancelAnimation(indicatorX);
          startX.set(indicatorX.get());
          dragScale.set(withTiming(1.03, { duration: 120, easing: EASE_OUT }));
        })
        .onUpdate((e) => {
          const nextX = clamp(startX.get() + e.translationX, 0, maxX);
          indicatorX.set(nextX);
          const idx = Math.round(nextX / SLOT);
          if (idx !== lastHoveredIdx.get()) {
            lastHoveredIdx.set(idx);
            scheduleOnRN(fireTick);
          }
        })
        .onEnd((e) => {
          isDragging.set(false);
          const targetIdx = clamp(
            Math.round((indicatorX.get() + e.velocityX * 0.04) / SLOT),
            0,
            Math.max(0, count - 1),
          );
          dragScale.set(withSpring(1, SPRING_SNAP));
          indicatorX.set(
            withSpring(targetIdx * SLOT, {
              duration: 280,
              dampingRatio: 0.85,
              velocity: e.velocityX,
            }),
          );
          scheduleOnRN(navigateToIndex, targetIdx);
        })
        .onFinalize(() => {
          isDragging.set(false);
          dragScale.set(withSpring(1, SPRING_SNAP));
        }),
    [
      count,
      dragScale,
      fireTick,
      indicatorX,
      isDragging,
      lastHoveredIdx,
      maxX,
      navigateToIndex,
      startX,
    ],
  );

  const dockScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: dragScale.get() }],
  }));

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: indicatorX.get() }],
  }));

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 10) }]}
    >
      <GestureDetector gesture={pan}>
        <Animated.View style={dockScaleStyle}>
          <GlassView
            intensity={Platform.OS === "ios" ? 84 : 100}
            bordered
            interactive
            style={[styles.dock, { borderColor: colors.glassBorder, width: pillWidth }]}
          >
            <Animated.View
              style={[
                styles.indicator,
                {
                  backgroundColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.08)",
                  width: indicatorWidth,
                },
                indicatorStyle,
              ]}
            />
            {visibleRoutes.map((route, i) => {
              const isFocused = focusedVisibleIdx === i;
              const name = route.name.replace(/^\(.*\)\//, "");
              const meta = iconMap[name] ?? {
                icon: "library" as TabIconName,
                label: name,
              };

              return (
                <DockTab
                  key={route.key}
                  iconName={meta.icon}
                  label={meta.label}
                  isFocused={isFocused}
                  color={isFocused ? colors.text : colors.textSecondary}
                  onPress={() => navigateToIndex(i)}
                />
              );
            })}
          </GlassView>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

function DockTab({
  iconName,
  label,
  isFocused,
  color,
  onPress,
}: {
  iconName: TabIconName;
  label: string;
  isFocused: boolean;
  color: string;
  onPress: () => void;
}) {
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={isFocused ? { selected: true } : {}}
      onPress={onPress}
      onPressIn={() => scale.set(withTiming(0.94, { duration: 120, easing: EASE_OUT }))}
      onPressOut={() => scale.set(withSpring(1, SPRING_SNAP))}
      style={styles.tab}
      hitSlop={6}
      pressRetentionOffset={14}
    >
      <Animated.View style={[styles.tabInner, animatedStyle]}>
        <TabIcon name={iconName} color={color} size={21} focused={isFocused} />
        <Text
          style={[styles.tabLabel, { color, fontWeight: isFocused ? "600" : "500" }]}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
  },
  dock: {
    flexDirection: "row",
    minHeight: 60,
    paddingVertical: 4,
    borderRadius: 30,
    overflow: "hidden",
    position: "relative",
    boxShadow: "0 10px 30px rgba(0, 0, 0, 0.24)",
  },
  indicator: {
    position: "absolute",
    top: INDICATOR_INSET,
    bottom: INDICATOR_INSET,
    left: INDICATOR_INSET,
    borderRadius: 25,
  },
  tab: {
    width: SLOT,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  tabInner: {
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  tabLabel: {
    fontSize: 10,
    letterSpacing: 0.1,
  },
});
