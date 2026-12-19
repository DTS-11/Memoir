import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FlipType, ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Haptics from "expo-haptics";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { usePhotos } from "../../src/hooks/usePhotos";
import { GlassView } from "../../src/components/GlassView";
import { clamp, SPRING_SETTLE } from "../../src/utils/motion";
import {
  decodeResizedJpeg,
  FILTER_PRESETS,
  isNeutralEdit,
  renderFilterDataUri,
  renderFilterToFile,
  ZERO_ADJUSTMENTS,
  type Adjustments,
  type DecodedBuffer,
  type FilterPresetKey,
} from "../../src/services/ImageFilterService";

type Snapshot = { uri: string; width: number; height: number };
type EditorMode = "transform" | "crop" | "filter" | "adjust";
type AdjustKey = keyof Adjustments;
type AspectPreset = { key: string; label: string; ratio: number | null };

const ASPECT_PRESETS: AspectPreset[] = [
  { key: "free", label: "Free", ratio: null },
  { key: "1:1", label: "1:1", ratio: 1 },
  { key: "4:3", label: "4:3", ratio: 4 / 3 },
  { key: "3:4", label: "3:4", ratio: 3 / 4 },
  { key: "16:9", label: "16:9", ratio: 16 / 9 },
  { key: "9:16", label: "9:16", ratio: 9 / 16 },
];

const ADJUST_ITEMS: {
  key: AdjustKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { key: "brightness", label: "Brightness", icon: "sunny-outline" },
  { key: "contrast", label: "Contrast", icon: "contrast-outline" },
  { key: "saturation", label: "Saturation", icon: "color-palette-outline" },
  { key: "warmth", label: "Warmth", icon: "thermometer-outline" },
];

const MIN_CROP_PX = 48;

export default function PhotoEdit() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { photos, refresh } = usePhotos();
  const insets = useSafeAreaInsets();

  const [history, setHistory] = useState<Snapshot[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [isProcessing, setIsProcessing] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [mode, setMode] = useState<EditorMode>("transform");
  const [aspectKey, setAspectKey] = useState("free");
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  const [preset, setPreset] = useState<FilterPresetKey>("original");
  const [adjust, setAdjust] = useState<Adjustments>(ZERO_ADJUSTMENTS);
  const [activeAdjust, setActiveAdjust] = useState<AdjustKey>("brightness");
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [filterThumbs, setFilterThumbs] = useState<Record<string, string>>({});
  const previewBufRef = useRef<{ uri: string; buf: DecodedBuffer } | null>(null);

  const original = history[0] ?? null;
  const current = historyIdx >= 0 ? history[historyIdx] : null;
  const hasColorEdits = !isNeutralEdit(preset, adjust);
  const canUndo = historyIdx > 0;
  const canRedo = historyIdx < history.length - 1;
  const isDirty = historyIdx > 0 || hasColorEdits;

  const cropX = useSharedValue(0);
  const cropY = useSharedValue(0);
  const cropW = useSharedValue(100);
  const cropH = useSharedValue(100);
  const imgW = useSharedValue(100);
  const imgH = useSharedValue(100);
  const startRect = useSharedValue({ x: 0, y: 0, w: 100, h: 100 });
  const lockedRatio = useSharedValue(0);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      const fallback = photos.find((p) => p.id === id);
      const info = await MediaLibrary.getAssetInfoAsync(id).catch(() => null);
      if (cancelled) return;
      const uri = info?.localUri ?? fallback?.uri ?? info?.uri;
      const width = info?.width || fallback?.width || 1000;
      const height = info?.height || fallback?.height || 1000;
      if (!uri) {
        Alert.alert("Unavailable", "Could not load this photo for editing.");
        router.back();
        return;
      }
      setHistory([{ uri, width, height }]);
      setHistoryIdx(0);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Decode a compact working copy for real-time filter/adjust previews & preset thumbs.
  useEffect(() => {
    if (!current || (mode !== "filter" && mode !== "adjust")) return;
    if (previewBufRef.current?.uri === current.uri) return;
    let cancelled = false;
    (async () => {
      try {
        const [mainBuf, thumbBuf] = await Promise.all([
          decodeResizedJpeg(current.uri, current.width, current.height, 420),
          decodeResizedJpeg(current.uri, current.width, current.height, 110),
        ]);
        if (cancelled) return;
        previewBufRef.current = { uri: current.uri, buf: mainBuf };
        const thumbs: Record<string, string> = {};
        for (const p of FILTER_PRESETS) {
          thumbs[p.key] = renderFilterDataUri(thumbBuf, p.key, ZERO_ADJUSTMENTS, 68);
        }
        setFilterThumbs(thumbs);
        if (!isNeutralEdit(preset, adjust)) {
          setPreviewUri(renderFilterDataUri(mainBuf, preset, adjust, 78));
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.uri, mode]);

  // Re-render live preview when preset or sliders change.
  useEffect(() => {
    if (!hasColorEdits) {
      setPreviewUri(null);
      return;
    }
    const cached = previewBufRef.current;
    if (!cached || cached.uri !== current?.uri) return;
    const t = setTimeout(() => {
      setPreviewUri(renderFilterDataUri(cached.buf, preset, adjust, 76));
    }, 35);
    return () => clearTimeout(t);
  }, [preset, adjust, hasColorEdits, current?.uri]);

  const displayRect = useMemo(() => {
    if (!current || canvasSize.width === 0 || canvasSize.height === 0) {
      return { width: 0, height: 0 };
    }
    const imgRatio = current.width / Math.max(1, current.height);
    const canvasRatio = canvasSize.width / Math.max(1, canvasSize.height);
    if (imgRatio > canvasRatio) {
      const w = canvasSize.width;
      return { width: w, height: w / imgRatio };
    }
    const h = canvasSize.height;
    return { width: h * imgRatio, height: h };
  }, [current, canvasSize]);

  const resetCropRect = useCallback(
    (ratio: number | null) => {
      const w = displayRect.width;
      const h = displayRect.height;
      if (w <= 0 || h <= 0) return;
      imgW.set(w);
      imgH.set(h);
      lockedRatio.set(ratio ?? 0);
      if (!ratio) {
        cropX.set(0);
        cropY.set(0);
        cropW.set(w);
        cropH.set(h);
        return;
      }
      let cw = w;
      let ch = w / ratio;
      if (ch > h) {
        ch = h;
        cw = h * ratio;
      }
      cropX.set((w - cw) / 2);
      cropY.set((h - ch) / 2);
      cropW.set(cw);
      cropH.set(ch);
    },
    [
      cropH,
      cropW,
      cropX,
      cropY,
      displayRect.height,
      displayRect.width,
      imgH,
      imgW,
      lockedRatio,
    ],
  );

  useEffect(() => {
    if (mode === "crop") {
      const found = ASPECT_PRESETS.find((p) => p.key === aspectKey);
      resetCropRect(found?.ratio ?? null);
    }
  }, [mode, aspectKey, resetCropRect]);

  const pushSnapshot = useCallback(
    (snap: Snapshot) => {
      setHistory((prev) => [...prev.slice(0, historyIdx + 1), snap]);
      setHistoryIdx((prev) => prev + 1);
      previewBufRef.current = null;
      setFilterThumbs({});
    },
    [historyIdx],
  );

  const runManipulation = useCallback(
    async (apply: (ctx: ReturnType<typeof ImageManipulator.manipulate>) => void) => {
      if (!current || isProcessing) return;
      setIsProcessing(true);
      try {
        const ctx = ImageManipulator.manipulate(current.uri);
        apply(ctx);
        const rendered = await ctx.renderAsync();
        const saved = await rendered.saveAsync({
          format: SaveFormat.JPEG,
          compress: 0.95,
        });
        pushSnapshot({ uri: saved.uri, width: saved.width, height: saved.height });
        Haptics.selectionAsync();
      } catch {
        Alert.alert("Edit Failed", "Could not apply this edit to the image.");
      } finally {
        setIsProcessing(false);
      }
    },
    [current, isProcessing, pushSnapshot],
  );

  const handleRotate = useCallback(
    (deg: number) => runManipulation((ctx) => ctx.rotate(deg)),
    [runManipulation],
  );

  const handleFlip = useCallback(
    (type: FlipType) => runManipulation((ctx) => ctx.flip(type)),
    [runManipulation],
  );

  const handleApplyCrop = useCallback(async () => {
    if (!current || displayRect.width <= 0 || displayRect.height <= 0) return;
    const scaleX = current.width / displayRect.width;
    const scaleY = current.height / displayRect.height;
    const originX = Math.max(0, Math.round(cropX.get() * scaleX));
    const originY = Math.max(0, Math.round(cropY.get() * scaleY));
    const width = Math.min(
      current.width - originX,
      Math.max(1, Math.round(cropW.get() * scaleX)),
    );
    const height = Math.min(
      current.height - originY,
      Math.max(1, Math.round(cropH.get() * scaleY)),
    );
    await runManipulation((ctx) => ctx.crop({ originX, originY, width, height }));
    setMode("transform");
    setAspectKey("free");
  }, [
    cropH,
    cropW,
    cropX,
    cropY,
    current,
    displayRect.height,
    displayRect.width,
    runManipulation,
  ]);

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    Haptics.selectionAsync();
    setHistoryIdx((i) => Math.max(0, i - 1));
  }, [canUndo]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    Haptics.selectionAsync();
    setHistoryIdx((i) => Math.min(history.length - 1, i + 1));
  }, [canRedo, history.length]);

  const handleReset = useCallback(() => {
    if (!isDirty) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setHistoryIdx(0);
    setPreset("original");
    setAdjust(ZERO_ADJUSTMENTS);
    setPreviewUri(null);
    setAspectKey("free");
  }, [isDirty]);

  const handleClose = useCallback(() => {
    if (!isDirty) {
      router.back();
      return;
    }
    Alert.alert("Discard Changes?", "Your edits haven't been saved yet.", [
      { text: "Keep Editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: () => router.back() },
    ]);
  }, [isDirty]);

  const handleSave = useCallback(async () => {
    if (!current || isProcessing) return;
    setIsProcessing(true);
    try {
      let saveUri = current.uri;
      if (hasColorEdits) {
        const baked = await renderFilterToFile(
          current.uri,
          current.width,
          current.height,
          preset,
          adjust,
        );
        saveUri = baked.uri;
      }
      await MediaLibrary.saveToLibraryAsync(saveUri);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await refresh();
      Alert.alert("Saved Copy", "The edited photo has been saved to your library.", [
        { text: "Done", onPress: () => router.back() },
      ]);
    } catch {
      Alert.alert("Save Failed", "Could not save the edited photo.");
    } finally {
      setIsProcessing(false);
    }
  }, [adjust, current, hasColorEdits, isProcessing, preset, refresh]);

  const makeCornerGesture = useCallback(
    (corner: "tl" | "tr" | "bl" | "br") =>
      Gesture.Pan()
        .onStart(() => {
          startRect.set({
            x: cropX.get(),
            y: cropY.get(),
            w: cropW.get(),
            h: cropH.get(),
          });
        })
        .onUpdate((e) => {
          const s = startRect.get();
          const maxW = imgW.get();
          const maxH = imgH.get();
          const r = lockedRatio.get();

          let x = s.x;
          let y = s.y;
          let w = s.w;
          let h = s.h;

          if (corner === "tl") {
            const nx = clamp(s.x + e.translationX, 0, s.x + s.w - MIN_CROP_PX);
            const ny = clamp(s.y + e.translationY, 0, s.y + s.h - MIN_CROP_PX);
            w = s.x + s.w - nx;
            h = s.y + s.h - ny;
            x = nx;
            y = ny;
          } else if (corner === "tr") {
            w = clamp(s.w + e.translationX, MIN_CROP_PX, maxW - s.x);
            const ny = clamp(s.y + e.translationY, 0, s.y + s.h - MIN_CROP_PX);
            h = s.y + s.h - ny;
            y = ny;
          } else if (corner === "bl") {
            const nx = clamp(s.x + e.translationX, 0, s.x + s.w - MIN_CROP_PX);
            w = s.x + s.w - nx;
            h = clamp(s.h + e.translationY, MIN_CROP_PX, maxH - s.y);
            x = nx;
          } else {
            w = clamp(s.w + e.translationX, MIN_CROP_PX, maxW - s.x);
            h = clamp(s.h + e.translationY, MIN_CROP_PX, maxH - s.y);
          }

          if (r > 0) {
            const targetH = w / r;
            if (targetH <= maxH && y + targetH <= maxH && targetH >= MIN_CROP_PX) {
              if (corner === "tl" || corner === "tr") y = s.y + s.h - targetH;
              h = targetH;
            } else {
              const targetW = h * r;
              if (targetW >= MIN_CROP_PX && x + targetW <= maxW) {
                if (corner === "tl" || corner === "bl") x = s.x + s.w - targetW;
                w = targetW;
              }
            }
          }

          cropX.set(clamp(x, 0, maxW - MIN_CROP_PX));
          cropY.set(clamp(y, 0, maxH - MIN_CROP_PX));
          cropW.set(clamp(w, MIN_CROP_PX, maxW - cropX.get()));
          cropH.set(clamp(h, MIN_CROP_PX, maxH - cropY.get()));
        }),
    [cropH, cropW, cropX, cropY, imgH, imgW, lockedRatio, startRect],
  );

  const movePan = useMemo(
    () =>
      Gesture.Pan()
        .onStart(() => {
          startRect.set({
            x: cropX.get(),
            y: cropY.get(),
            w: cropW.get(),
            h: cropH.get(),
          });
        })
        .onUpdate((e) => {
          const s = startRect.get();
          cropX.set(clamp(s.x + e.translationX, 0, imgW.get() - s.w));
          cropY.set(clamp(s.y + e.translationY, 0, imgH.get() - s.h));
        }),
    [cropH, cropW, cropX, cropY, imgH, imgW, startRect],
  );

  const tlPan = useMemo(() => makeCornerGesture("tl"), [makeCornerGesture]);
  const trPan = useMemo(() => makeCornerGesture("tr"), [makeCornerGesture]);
  const blPan = useMemo(() => makeCornerGesture("bl"), [makeCornerGesture]);
  const brPan = useMemo(() => makeCornerGesture("br"), [makeCornerGesture]);

  const cropBoxStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: cropX.get() }, { translateY: cropY.get() }],
    width: cropW.get(),
    height: cropH.get(),
  }));

  const scrimTopStyle = useAnimatedStyle(() => ({
    height: cropY.get(),
  }));
  const scrimBottomStyle = useAnimatedStyle(() => ({
    top: cropY.get() + cropH.get(),
  }));
  const scrimLeftStyle = useAnimatedStyle(() => ({
    top: cropY.get(),
    height: cropH.get(),
    width: cropX.get(),
  }));
  const scrimRightStyle = useAnimatedStyle(() => ({
    top: cropY.get(),
    height: cropH.get(),
    left: cropX.get() + cropW.get(),
  }));

  const onCanvasLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCanvasSize({ width, height });
  }, []);

  if (!current) {
    return (
      <View style={[styles.root, styles.center]}>
        <ActivityIndicator color="#FFF" size="large" />
      </View>
    );
  }

  const displayedUri = comparing && original ? original.uri : (previewUri ?? current.uri);

  return (
    <View style={styles.root}>
      <GlassView
        interactive
        intensity={72}
        style={[styles.topBar, { paddingTop: insets.top + 8 }]}
      >
        <Pressable
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close editor"
          hitSlop={10}
          style={styles.iconBtn}
        >
          <Ionicons name="close" size={26} color="#FFF" />
        </Pressable>

        <View style={styles.historyBtns}>
          <Pressable
            onPress={handleUndo}
            disabled={!canUndo || isProcessing}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            hitSlop={8}
            style={({ pressed }) => [
              styles.miniBtn,
              (!canUndo || pressed) && { opacity: canUndo ? 0.55 : 0.3 },
            ]}
          >
            <Ionicons name="arrow-undo" size={20} color="#FFF" />
          </Pressable>
          <Pressable
            onPress={handleRedo}
            disabled={!canRedo || isProcessing}
            accessibilityRole="button"
            accessibilityLabel="Redo"
            hitSlop={8}
            style={({ pressed }) => [
              styles.miniBtn,
              (!canRedo || pressed) && { opacity: canRedo ? 0.55 : 0.3 },
            ]}
          >
            <Ionicons name="arrow-redo" size={20} color="#FFF" />
          </Pressable>
          {isDirty && (
            <Pressable
              onPressIn={() => setComparing(true)}
              onPressOut={() => setComparing(false)}
              hitSlop={8}
              style={styles.comparePill}
            >
              <Text style={styles.compareText}>{comparing ? "Original" : "Compare"}</Text>
            </Pressable>
          )}
        </View>

        <Pressable
          onPress={handleSave}
          hitSlop={10}
          disabled={isProcessing || !isDirty}
          style={[styles.saveBtn, (!isDirty || isProcessing) && { opacity: 0.4 }]}
        >
          <Text style={styles.saveText}>Save</Text>
        </Pressable>
      </GlassView>

      <View
        style={[
          styles.canvas,
          {
            marginTop: insets.top + 60,
            marginBottom: Math.max(insets.bottom, 14) + 206,
          },
        ]}
        onLayout={onCanvasLayout}
      >
        {displayRect.width > 0 && (
          <View style={{ width: displayRect.width, height: displayRect.height }}>
            <Image
              source={{ uri: displayedUri }}
              style={StyleSheet.absoluteFill}
              contentFit="fill"
              transition={0}
            />

            {mode === "crop" && (
              <>
                <Animated.View
                  pointerEvents="none"
                  style={[styles.scrimTop, scrimTopStyle]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[styles.scrimBottom, scrimBottomStyle]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[styles.scrimLeft, scrimLeftStyle]}
                />
                <Animated.View
                  pointerEvents="none"
                  style={[styles.scrimRight, scrimRightStyle]}
                />
                <Animated.View style={[styles.cropBox, cropBoxStyle]}>
                  <View style={styles.gridRow} pointerEvents="none">
                    <View style={styles.gridCell} />
                    <View style={[styles.gridCell, styles.gridVBorder]} />
                    <View style={styles.gridCell} />
                  </View>
                  <View style={[styles.gridRow, styles.gridHBorder]} pointerEvents="none">
                    <View style={styles.gridCell} />
                    <View style={[styles.gridCell, styles.gridVBorder]} />
                    <View style={styles.gridCell} />
                  </View>
                  <View style={styles.gridRow} pointerEvents="none">
                    <View style={styles.gridCell} />
                    <View style={[styles.gridCell, styles.gridVBorder]} />
                    <View style={styles.gridCell} />
                  </View>

                  <GestureDetector gesture={movePan}>
                    <View style={StyleSheet.absoluteFill} />
                  </GestureDetector>

                  <GestureDetector gesture={tlPan}>
                    <View style={[styles.handleHit, styles.handleTL]}>
                      <View style={[styles.handleBarH, { top: 0, left: 0 }]} />
                      <View style={[styles.handleBarV, { top: 0, left: 0 }]} />
                    </View>
                  </GestureDetector>
                  <GestureDetector gesture={trPan}>
                    <View style={[styles.handleHit, styles.handleTR]}>
                      <View style={[styles.handleBarH, { top: 0, right: 0 }]} />
                      <View style={[styles.handleBarV, { top: 0, right: 0 }]} />
                    </View>
                  </GestureDetector>
                  <GestureDetector gesture={blPan}>
                    <View style={[styles.handleHit, styles.handleBL]}>
                      <View style={[styles.handleBarH, { bottom: 0, left: 0 }]} />
                      <View style={[styles.handleBarV, { bottom: 0, left: 0 }]} />
                    </View>
                  </GestureDetector>
                  <GestureDetector gesture={brPan}>
                    <View style={[styles.handleHit, styles.handleBR]}>
                      <View style={[styles.handleBarH, { bottom: 0, right: 0 }]} />
                      <View style={[styles.handleBarV, { bottom: 0, right: 0 }]} />
                    </View>
                  </GestureDetector>
                </Animated.View>
              </>
            )}
          </View>
        )}

        {isProcessing && (
          <View style={styles.processingOverlay}>
            <ActivityIndicator size="large" color="#FFF" />
          </View>
        )}
      </View>

      <GlassView
        interactive
        intensity={84}
        style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 14) }]}
      >
        {mode === "transform" ? (
          <View style={styles.toolRow}>
            <ToolBtn
              icon="refresh-outline"
              label="Rotate R"
              onPress={() => handleRotate(90)}
              disabled={isProcessing}
            />
            <ToolBtn
              icon="reload-outline"
              label="Rotate L"
              onPress={() => handleRotate(-90)}
              disabled={isProcessing}
            />
            <ToolBtn
              icon="swap-horizontal-outline"
              label="Flip H"
              onPress={() => handleFlip(FlipType.Horizontal)}
              disabled={isProcessing}
            />
            <ToolBtn
              icon="swap-vertical-outline"
              label="Flip V"
              onPress={() => handleFlip(FlipType.Vertical)}
              disabled={isProcessing}
            />
            {isDirty && (
              <ToolBtn
                icon="refresh-circle-outline"
                label="Reset"
                onPress={handleReset}
                disabled={isProcessing}
              />
            )}
          </View>
        ) : mode === "crop" ? (
          <View style={styles.cropControls}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.aspectRow}
            >
              {ASPECT_PRESETS.map((p) => {
                const active = aspectKey === p.key;
                return (
                  <Pressable
                    key={p.key}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setAspectKey(p.key);
                    }}
                    style={[styles.aspectChip, active && styles.aspectChipActive]}
                  >
                    <Text style={[styles.aspectText, active && styles.aspectTextActive]}>
                      {p.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable
              onPress={handleApplyCrop}
              disabled={isProcessing}
              style={({ pressed }) => [styles.applyCropBtn, pressed && { opacity: 0.85 }]}
            >
              <Ionicons name="checkmark" size={18} color="#000" />
              <Text style={styles.applyCropText}>Apply Crop</Text>
            </Pressable>
          </View>
        ) : mode === "filter" ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {FILTER_PRESETS.map((f) => {
              const active = preset === f.key;
              const thumb = filterThumbs[f.key] ?? current.uri;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setPreset(f.key);
                  }}
                  style={styles.filterItem}
                >
                  <View
                    style={[styles.filterThumbWrap, active && styles.filterThumbActive]}
                  >
                    <Image
                      source={{ uri: thumb }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      transition={0}
                    />
                  </View>
                  <Text style={[styles.filterLabel, active && { color: "#FFF" }]}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <View style={styles.adjustControls}>
            <View style={styles.adjustTabs}>
              {ADJUST_ITEMS.map((item) => {
                const active = activeAdjust === item.key;
                const val = adjust[item.key];
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      Haptics.selectionAsync();
                      setActiveAdjust(item.key);
                    }}
                    style={styles.adjustTab}
                  >
                    <Ionicons
                      name={item.icon}
                      size={18}
                      color={active ? "#FFF" : "rgba(255,255,255,0.55)"}
                    />
                    <Text style={[styles.adjustLabel, active && { color: "#FFF" }]}>
                      {Math.abs(val) > 0.01 ? `${Math.round(val * 100)}` : item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <AdjustSlider
              value={adjust[activeAdjust]}
              onChange={(v) => setAdjust((prev) => ({ ...prev, [activeAdjust]: v }))}
            />
          </View>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.modeSwitchWrap}
        >
          <View style={styles.modeSwitch}>
            {(
              [
                ["transform", "sync-outline", "Transform"],
                ["crop", "crop-outline", "Crop"],
                ["filter", "color-filter-outline", "Filters"],
                ["adjust", "options-outline", "Adjust"],
              ] as [EditorMode, keyof typeof Ionicons.glyphMap, string][]
            ).map(([k, icon, label]) => {
              const active = mode === k;
              return (
                <Pressable
                  key={k}
                  onPress={() => {
                    Haptics.selectionAsync();
                    setMode(k);
                  }}
                  style={[styles.modeTab, active && styles.modeTabActive]}
                >
                  <Ionicons
                    name={icon}
                    size={15}
                    color={active ? "#000" : "rgba(255,255,255,0.75)"}
                  />
                  <Text style={[styles.modeText, active && styles.modeTextActive]}>
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </GlassView>
    </View>
  );
}

function AdjustSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const widthSV = useSharedValue(1);
  const posX = useSharedValue(0.5);
  const thumbScale = useSharedValue(1);
  const crossedZero = useSharedValue(Math.abs(value) < 0.02);

  useEffect(() => {
    posX.set((value + 1) / 2);
  }, [value, posX]);

  const emitChange = useCallback(
    (frac: number) => {
      const v = Math.round((frac * 2 - 1) * 100) / 100;
      onChange(v);
    },
    [onChange],
  );

  const fireDetent = useCallback(() => {
    Haptics.selectionAsync();
  }, []);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onStart((e) => {
          thumbScale.set(withSpring(1.24, SPRING_SETTLE));
          const frac = clamp(e.x / Math.max(1, widthSV.get()), 0, 1);
          posX.set(frac);
          scheduleOnRN(emitChange, frac);
        })
        .onUpdate((e) => {
          const frac = clamp(e.x / Math.max(1, widthSV.get()), 0, 1);
          const atZero = Math.abs(frac - 0.5) < 0.025;
          if (atZero && !crossedZero.get()) {
            crossedZero.set(true);
            scheduleOnRN(fireDetent);
          } else if (!atZero) {
            crossedZero.set(false);
          }
          posX.set(frac);
          scheduleOnRN(emitChange, frac);
        })
        .onFinalize(() => {
          thumbScale.set(withSpring(1, SPRING_SETTLE));
        }),
    [crossedZero, emitChange, fireDetent, posX, thumbScale, widthSV],
  );

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: posX.get() * widthSV.get() - 10 },
      { scale: thumbScale.get() },
    ],
  }));

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityValue={{ min: -100, max: 100, now: Math.round(value * 100) }}
      accessibilityActions={[
        { name: "increment", label: "Increase" },
        { name: "decrement", label: "Decrease" },
      ]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "increment") {
          onChange(Math.min(1, Math.round((value + 0.1) * 100) / 100));
        } else if (e.nativeEvent.actionName === "decrement") {
          onChange(Math.max(-1, Math.round((value - 0.1) * 100) / 100));
        }
      }}
      style={styles.sliderTrack}
      onLayout={(e) => widthSV.set(e.nativeEvent.layout.width)}
    >
      <GestureDetector gesture={pan}>
        <View style={styles.sliderHit}>
          <View style={styles.sliderRail} />
          <View style={styles.sliderCenterTick} />
          <Animated.View style={[styles.sliderThumb, thumbStyle]} />
        </View>
      </GestureDetector>
    </View>
  );
}

function ToolBtn({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => [
        styles.toolBtn,
        disabled && { opacity: 0.4 },
        pressed && { opacity: 0.6 },
      ]}
    >
      <View style={styles.toolIconCircle}>
        <Ionicons name={icon} size={22} color="#FFF" />
      </View>
      <Text style={styles.toolLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  center: { alignItems: "center", justifyContent: "center" },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingBottom: 10,
    zIndex: 10,
  },
  iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  historyBtns: { flexDirection: "row", alignItems: "center", gap: 8 },
  miniBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  comparePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  compareText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  saveBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: "#FFF",
  },
  saveText: { color: "#000", fontSize: 14, fontWeight: "700" },
  canvas: {
    flex: 1,
    marginHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  processingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  scrimTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.56)",
  },
  scrimBottom: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0,0,0,0.56)",
  },
  scrimLeft: {
    position: "absolute",
    left: 0,
    backgroundColor: "rgba(0,0,0,0.56)",
  },
  scrimRight: {
    position: "absolute",
    right: 0,
    backgroundColor: "rgba(0,0,0,0.56)",
  },
  cropBox: {
    position: "absolute",
    top: 0,
    left: 0,
    borderWidth: 2,
    borderColor: "#FFF",
  },
  gridRow: { flex: 1, flexDirection: "row" },
  gridCell: { flex: 1 },
  gridHBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.45)",
  },
  gridVBorder: {
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.45)",
  },
  handleHit: { position: "absolute", width: 36, height: 36, zIndex: 5 },
  handleTL: { top: -4, left: -4 },
  handleTR: { top: -4, right: -4 },
  handleBL: { bottom: -4, left: -4 },
  handleBR: { bottom: -4, right: -4 },
  handleBarH: {
    position: "absolute",
    width: 20,
    height: 4,
    backgroundColor: "#FFF",
    borderRadius: 2,
  },
  handleBarV: {
    position: "absolute",
    width: 4,
    height: 20,
    backgroundColor: "#FFF",
    borderRadius: 2,
  },
  bottomBar: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingTop: 14,
    paddingHorizontal: 14,
    gap: 12,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderCurve: "continuous",
  },
  toolRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    minHeight: 86,
  },
  toolBtn: { alignItems: "center", gap: 6, minWidth: 58 },
  toolIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "rgba(255,255,255,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  toolLabel: { color: "rgba(255,255,255,0.88)", fontSize: 11, fontWeight: "600" },
  cropControls: { gap: 10, minHeight: 86, justifyContent: "center" },
  aspectRow: { gap: 8, paddingHorizontal: 2 },
  aspectChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  aspectChipActive: { backgroundColor: "#FFF" },
  aspectText: { color: "rgba(255,255,255,0.85)", fontSize: 12.5, fontWeight: "600" },
  aspectTextActive: { color: "#000" },
  applyCropBtn: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 18,
    paddingRight: 20,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: "#FFF",
  },
  applyCropText: { color: "#000", fontSize: 13.5, fontWeight: "700" },
  filterRow: { gap: 10, paddingHorizontal: 2, minHeight: 86, alignItems: "center" },
  filterItem: { alignItems: "center", gap: 5 },
  filterThumbWrap: {
    width: 60,
    height: 60,
    borderRadius: 12,
    overflow: "hidden",
    borderWidth: 2,
    borderColor: "transparent",
  },
  filterThumbActive: { borderColor: "#FFF" },
  filterLabel: { color: "rgba(255,255,255,0.68)", fontSize: 11, fontWeight: "600" },
  adjustControls: { gap: 10, minHeight: 86, justifyContent: "center" },
  adjustTabs: { flexDirection: "row", justifyContent: "space-around" },
  adjustTab: { alignItems: "center", gap: 3, minWidth: 66 },
  adjustLabel: { color: "rgba(255,255,255,0.62)", fontSize: 11, fontWeight: "600" },
  sliderTrack: { height: 32, justifyContent: "center", paddingHorizontal: 10 },
  sliderHit: { height: 32, justifyContent: "center" },
  sliderRail: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  sliderCenterTick: {
    position: "absolute",
    left: "50%",
    marginLeft: -1,
    width: 2,
    height: 10,
    borderRadius: 1,
    backgroundColor: "rgba(255,255,255,0.65)",
  },
  sliderThumb: {
    position: "absolute",
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: "#FFF",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.35)",
  },
  modeSwitchWrap: { flexGrow: 1, justifyContent: "center" },
  modeSwitch: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 20,
    padding: 3,
    gap: 3,
  },
  modeTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 17,
  },
  modeTabActive: { backgroundColor: "#FFF" },
  modeText: { color: "rgba(255,255,255,0.78)", fontSize: 12.5, fontWeight: "600" },
  modeTextActive: { color: "#000" },
});
