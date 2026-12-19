import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import * as Sharing from "expo-sharing";
import * as FileSystem from "expo-file-system/legacy";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Haptics from "expo-haptics";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  Extrapolation,
  cancelAnimation,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { VideoView, useVideoPlayer } from "expo-video";
import { useEvent } from "expo";
import { GlassView } from "../../src/components/GlassView";
import { usePhotos, type Photo } from "../../src/hooks/usePhotos";
import { useSettings } from "../../src/hooks/useSettings";
import { photoFromParams } from "../../src/utils/photoParams";
import { semantic } from "../../src/theme/tokens";
import { getViewerSession } from "../../src/services/viewerSession";
import {
  clamp,
  EASE_OUT,
  project,
  rubberband,
  SPRING_SETTLE,
  SPRING_SHEET,
  SPRING_SNAP,
} from "../../src/utils/motion";

type AssetDetails = Photo & {
  localUri?: string | null;
  exif?: Record<string, unknown> | null;
  fileSize?: number | null;
};

const SLIDESHOW_INTERVAL_MS = 3500;
const FILMSTRIP_ITEM = 36;
const FILMSTRIP_GAP = 4;
const SPEED_OPTIONS = [1, 1.5, 2] as const;

const TOAST_ENTER = FadeInDown.duration(260).easing(EASE_OUT);
const TOAST_EXIT = FadeOutDown.duration(200).easing(EASE_OUT);
const TOAST_ENTER_REDUCED = FadeIn.duration(160);
const TOAST_EXIT_REDUCED = FadeOut.duration(140);

export default function PhotoViewer() {
  const params = useLocalSearchParams<Record<string, string>>();
  const id = params.id;
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();

  const {
    photos,
    moveToRecentlyDeleted,
    restoreDeletedPhoto,
    deletePhotoForever,
    toggleFavorite,
    favoriteIds,
    archivePhoto,
    unarchivePhoto,
    hiddenIds,
    hidePhoto,
    unhidePhoto,
  } = usePhotos();

  const sessionRef = useRef(getViewerSession());
  const sessionMode = sessionRef.current?.mode ?? "library";

  const listRef = useRef<FlatList<Photo>>(null);
  const filmstripRef = useRef<FlatList<Photo>>(null);

  const paramPhoto = useMemo(() => photoFromParams(params), [params]);

  // Keep a stable snapshot of the collection we opened from so swiping stays
  // inside that album / category / favorites / memory / search results.
  const data = useMemo<Photo[]>(() => {
    const sess = sessionRef.current;
    if (sess && sess.photos.length > 0 && sess.photos.some((p) => p.id === id)) {
      return sess.photos;
    }
    if (photos.some((p) => p.id === id)) return photos;
    return paramPhoto ? [paramPhoto] : [];
  }, [id, photos, paramPhoto]);

  const initialIndex = useMemo(
    () =>
      Math.max(
        0,
        data.findIndex((p) => p.id === id),
      ),
    [data, id],
  );

  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const indexReadyRef = useRef(data.length > 0);
  const [directPhoto, setDirectPhoto] = useState<Photo | null>(null);
  const [details, setDetails] = useState<AssetDetails | null>(
    data[initialIndex] ?? paramPhoto ?? null,
  );
  const [localUriMap, setLocalUriMap] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const fetchedLocalUriRef = useRef<Set<string>>(new Set());

  const [chromeVisible, setChromeVisible] = useState(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [slideshowActive, setSlideshowActive] = useState(false);
  const slideshowRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const slideshowProgress = useSharedValue(0);

  const { settings } = useSettings();
  const [muted, setMuted] = useState(settings.startVideosMuted);
  const [looping, setLooping] = useState(settings.loopVideos);
  const [playbackSpeedIdx, setPlaybackSpeedIdx] = useState(0);

  const chromeVisibleSV = useSharedValue(true);
  const chromeOpacity = useSharedValue(1);
  const overlayOpacity = useSharedValue(1);

  const scale = useSharedValue(1);
  const baseScale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const baseTx = useSharedValue(0);
  const baseTy = useSharedValue(0);

  const infoSheetH = Math.min(height * 0.62, 520);
  const infoTranslateY = useSharedValue(infoSheetH);
  const infoStartY = useSharedValue(0);
  const infoOpenSV = useSharedValue(false);

  const menuSheetH = 420;
  const menuTranslateY = useSharedValue(menuSheetH);
  const menuStartY = useSharedValue(0);

  const favBounce = useSharedValue(1);

  const videoPlayer = useVideoPlayer(null, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.25;
  });
  const { isPlaying: videoPlaying } = useEvent(videoPlayer, "playingChange", {
    isPlaying: videoPlayer.playing,
  });
  const { currentTime: videoCurrentTime } = useEvent(videoPlayer, "timeUpdate", {
    currentTime: 0,
    bufferedPosition: 0,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
  });
  const { status: videoStatus } = useEvent(videoPlayer, "statusChange", {
    status: videoPlayer.status,
    error: undefined,
  });

  const resolvedList = data.length > 0 ? data : directPhoto ? [directPhoto] : [];
  const current = resolvedList[currentIndex] ?? paramPhoto ?? directPhoto;
  const currentRef = useRef(current);
  currentRef.current = current;
  const isCurrentVideo = current?.mediaType === "video";
  const isCurrentAudio = current?.mediaType === "audio";
  const isCurrentPlayable = isCurrentVideo || isCurrentAudio;

  const [videoDuration, setVideoDuration] = useState(0);
  useEffect(() => {
    const d = videoPlayer.duration;
    if (d > 0) setVideoDuration(d);
  }, [videoStatus, videoPlayer]);

  useEffect(() => {
    try {
      videoPlayer.muted = muted;
    } catch {}
  }, [muted, videoPlayer]);

  useEffect(() => {
    try {
      videoPlayer.loop = looping;
    } catch {}
  }, [looping, videoPlayer]);

  useEffect(() => {
    try {
      videoPlayer.playbackRate = SPEED_OPTIONS[playbackSpeedIdx];
    } catch {}
  }, [playbackSpeedIdx, videoPlayer]);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 1800);
  }, []);

  const resetZoom = useCallback(() => {
    scale.set(withTiming(1, { duration: 180, easing: EASE_OUT }));
    tx.set(withTiming(0, { duration: 180, easing: EASE_OUT }));
    ty.set(withTiming(0, { duration: 180, easing: EASE_OUT }));
    baseScale.set(1);
    baseTx.set(0);
    baseTy.set(0);
  }, [baseScale, baseTx, baseTy, scale, tx, ty]);

  const openInfoSheet = useCallback(() => {
    setMenuOpen(false);
    setInfoOpen(true);
    infoOpenSV.set(true);
    infoTranslateY.set(withSpring(0, SPRING_SETTLE));
    if (!reduced) scale.set(withSpring(0.95, SPRING_SETTLE));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [infoOpenSV, infoTranslateY, reduced, scale]);

  const closeInfoSheet = useCallback(
    (velocity = 0) => {
      infoOpenSV.set(false);
      if (!reduced) scale.set(withSpring(1, SPRING_SETTLE));
      infoTranslateY.set(
        withSpring(
          infoSheetH,
          { duration: 280, dampingRatio: 1, velocity, overshootClamping: true },
          (finished) => {
            if (finished) scheduleOnRN(setInfoOpen, false);
          },
        ),
      );
    },
    [infoOpenSV, infoSheetH, infoTranslateY, reduced, scale],
  );

  const openMenuSheet = useCallback(() => {
    if (infoOpenSV.get()) closeInfoSheet();
    setMenuOpen(true);
    menuTranslateY.set(withSpring(0, SPRING_SETTLE));
    if (!reduced) scale.set(withSpring(0.95, SPRING_SETTLE));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, [closeInfoSheet, infoOpenSV, menuTranslateY, reduced, scale]);

  const closeMenuSheet = useCallback(
    (velocity = 0) => {
      if (!reduced) scale.set(withSpring(1, SPRING_SETTLE));
      menuTranslateY.set(
        withSpring(
          menuSheetH,
          { duration: 260, dampingRatio: 1, velocity, overshootClamping: true },
          (finished) => {
            if (finished) scheduleOnRN(setMenuOpen, false);
          },
        ),
      );
    },
    [menuSheetH, menuTranslateY, reduced, scale],
  );

  useEffect(() => {
    if (resolvedList.length === 0) return;
    const idx = Math.max(
      0,
      resolvedList.findIndex((p) => p.id === id),
    );
    indexReadyRef.current = true;
    setCurrentIndex(idx);
    requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({ index: idx, animated: false });
      } catch {}
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (data.length > 0 || !id) return;
    MediaLibrary.getAssetInfoAsync(id)
      .then((info) => {
        if (!info) return;
        const next: Photo = {
          id: info.id,
          uri: info.uri,
          width: info.width,
          height: info.height,
          creationTime: info.creationTime,
          duration: info.duration,
          mediaType: info.mediaType,
          filename: info.filename,
        };
        setDirectPhoto(next);
        setDetails({
          ...next,
          localUri: info.localUri,
          exif: readExif(info),
        });
      })
      .catch(() => {});
  }, [data.length, id]);

  useEffect(() => {
    const cur = currentRef.current;
    if (!cur?.id) return;
    resetZoom();
    MediaLibrary.getAssetInfoAsync(cur.id)
      .then(async (info) => {
        if (!info || currentRef.current?.id !== cur.id) return;
        let fileSize: number | null = null;
        if (info.localUri) {
          const fi = await FileSystem.getInfoAsync(info.localUri).catch(() => null);
          if (fi?.exists && typeof fi.size === "number") fileSize = fi.size;
        }
        setDetails({
          id: info.id,
          uri: info.uri,
          localUri: info.localUri,
          exif: readExif(info),
          width: info.width,
          height: info.height,
          creationTime: info.creationTime,
          duration: info.duration,
          mediaType: info.mediaType,
          filename: info.filename,
          fileSize,
        });
      })
      .catch(() => setDetails(cur));
  }, [current?.id, resetZoom]);

  useEffect(() => {
    if (resolvedList.length <= 1 || !chromeVisible) return;
    try {
      filmstripRef.current?.scrollToIndex({
        index: currentIndex,
        viewPosition: 0.5,
        animated: true,
      });
    } catch {}
  }, [currentIndex, resolvedList.length, chromeVisible]);

  useEffect(() => {
    if (!indexReadyRef.current) return;
    if (
      (current?.mediaType === "video" || current?.mediaType === "audio") &&
      current.uri
    ) {
      setVideoDuration(0);
      videoPlayer.replace(current.uri);
      if (settings.autoPlayVideos) {
        videoPlayer.play();
      } else {
        videoPlayer.pause();
      }
    } else {
      videoPlayer.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.mediaType]);

  useEffect(() => {
    return () => {
      try {
        videoPlayer.pause();
      } catch {}
      if (slideshowRef.current) clearInterval(slideshowRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [videoPlayer]);

  useFocusEffect(
    useCallback(() => {
      return () => {
        try {
          videoPlayer.pause();
        } catch {}
      };
    }, [videoPlayer]),
  );

  // Resolve local URIs for neighbours so swiping never flashes
  const resolveLocalUris = useCallback(
    (index: number) => {
      const start = Math.max(0, index - 2);
      const end = Math.min(resolvedList.length - 1, index + 2);
      for (let i = start; i <= end; i++) {
        const item = resolvedList[i];
        if (!item || fetchedLocalUriRef.current.has(item.id)) continue;
        fetchedLocalUriRef.current.add(item.id);
        MediaLibrary.getAssetInfoAsync(item.id)
          .then((info) => {
            const localUri = info?.localUri;
            if (!localUri) return;
            setLocalUriMap((prev) => {
              const next = new Map(prev);
              next.set(info.id, localUri);
              return next;
            });
          })
          .catch(() => {});
      }
    },
    [resolvedList],
  );

  useEffect(() => {
    if (resolvedList.length === 0) return;
    resolveLocalUris(currentIndex);
  }, [currentIndex, resolvedList, resolveLocalUris]);

  const stopSlideshow = useCallback(() => {
    if (slideshowRef.current) {
      clearInterval(slideshowRef.current);
      slideshowRef.current = null;
    }
    cancelAnimation(slideshowProgress);
    slideshowProgress.set(0);
    setSlideshowActive(false);
  }, [slideshowProgress]);

  const setChrome = useCallback(
    (v: boolean) => {
      setChromeVisible(v);
      chromeVisibleSV.set(v);
      chromeOpacity.set(withTiming(v ? 1 : 0, { duration: 160, easing: EASE_OUT }));
      if (v && slideshowRef.current) stopSlideshow();
    },
    [chromeOpacity, chromeVisibleSV, stopSlideshow],
  );

  const dataLenRef = useRef(resolvedList.length);
  dataLenRef.current = resolvedList.length;

  const startSlideshow = useCallback(() => {
    if (dataLenRef.current <= 1) return;
    setSlideshowActive(true);
    setChromeVisible(false);
    chromeVisibleSV.set(false);
    chromeOpacity.set(withTiming(0, { duration: 160, easing: EASE_OUT }));
    slideshowProgress.set(0);
    slideshowProgress.set(withTiming(1, { duration: SLIDESHOW_INTERVAL_MS }));

    const intervalId = setInterval(() => {
      setCurrentIndex((prev) => {
        const next = prev + 1;
        if (next >= dataLenRef.current) {
          stopSlideshow();
          setChromeVisible(true);
          chromeVisibleSV.set(true);
          chromeOpacity.set(withTiming(1, { duration: 180, easing: EASE_OUT }));
          return prev;
        }
        slideshowProgress.set(0);
        slideshowProgress.set(withTiming(1, { duration: SLIDESHOW_INTERVAL_MS }));
        listRef.current?.scrollToIndex({ index: next, animated: true });
        return next;
      });
    }, SLIDESHOW_INTERVAL_MS);
    slideshowRef.current = intervalId;
  }, [chromeOpacity, chromeVisibleSV, slideshowProgress, stopSlideshow]);

  const goBack = useCallback(() => {
    try {
      videoPlayer.pause();
    } catch {}
    router.back();
  }, [videoPlayer]);

  const singleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(1)
        .onEnd(() => {
          if (infoOpenSV.get()) {
            scheduleOnRN(closeInfoSheet, 0);
            return;
          }
          scheduleOnRN(setChrome, !chromeVisibleSV.get());
        }),
    [chromeVisibleSV, closeInfoSheet, infoOpenSV, setChrome],
  );

  const doubleTap = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .onEnd((e) => {
          if (scale.get() > 1.05) {
            scale.set(withSpring(1, SPRING_SNAP));
            tx.set(withSpring(0, SPRING_SNAP));
            ty.set(withSpring(0, SPRING_SNAP));
            baseScale.set(1);
            baseTx.set(0);
            baseTy.set(0);
          } else {
            const targetScale = 2.5;
            const maxX = (width * (targetScale - 1)) / 2;
            const maxY = (height * (targetScale - 1)) / 2;
            const offsetX = clamp((width / 2 - e.x) * (targetScale - 1), -maxX, maxX);
            const offsetY = clamp((height / 2 - e.y) * (targetScale - 1), -maxY, maxY);
            scale.set(withSpring(targetScale, SPRING_SNAP));
            tx.set(withSpring(offsetX, SPRING_SNAP));
            ty.set(withSpring(offsetY, SPRING_SNAP));
            baseScale.set(targetScale);
            baseTx.set(offsetX);
            baseTy.set(offsetY);
          }
        }),
    [baseScale, baseTx, baseTy, height, scale, tx, ty, width],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onStart(() => {
          cancelAnimation(scale);
          baseScale.set(scale.get());
        })
        .onUpdate((e) => {
          const raw = baseScale.get() * e.scale;
          const next =
            raw < 1
              ? 1 - rubberband(1 - raw, 1.5, 0.35)
              : raw > 5
                ? 5 + rubberband(raw - 5, 3, 0.35)
                : raw;
          scale.set(next);
        })
        .onEnd(() => {
          const s = scale.get();
          if (s <= 1.02) {
            scale.set(withSpring(1, { ...SPRING_SETTLE, overshootClamping: true }));
            tx.set(withSpring(0, SPRING_SETTLE));
            ty.set(withSpring(0, SPRING_SETTLE));
            baseScale.set(1);
            baseTx.set(0);
            baseTy.set(0);
          } else if (s > 5) {
            scale.set(withSpring(5, { ...SPRING_SETTLE, overshootClamping: true }));
            baseScale.set(5);
          } else {
            baseScale.set(s);
            const maxX = (width * (s - 1)) / 2;
            const maxY = (height * (s - 1)) / 2;
            const cx = clamp(tx.get(), -maxX, maxX);
            const cy = clamp(ty.get(), -maxY, maxY);
            if (cx !== tx.get()) tx.set(withSpring(cx, SPRING_SNAP));
            if (cy !== ty.get()) ty.set(withSpring(cy, SPRING_SNAP));
            baseTx.set(cx);
            baseTy.set(cy);
          }
        }),
    [baseScale, baseTx, baseTy, height, scale, tx, ty, width],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-10, 10])
        .failOffsetX([-18, 18])
        .onStart(() => {
          cancelAnimation(tx);
          cancelAnimation(ty);
          cancelAnimation(scale);
          cancelAnimation(overlayOpacity);
          baseTx.set(tx.get());
          baseTy.set(ty.get());
        })
        .onUpdate((e) => {
          const s = scale.get();
          if (s > 1.02) {
            const maxX = (width * (s - 1)) / 2;
            const maxY = (height * (s - 1)) / 2;
            const rawX = baseTx.get() + e.translationX;
            const rawY = baseTy.get() + e.translationY;
            tx.set(
              rawX > maxX
                ? maxX + rubberband(rawX - maxX, width)
                : rawX < -maxX
                  ? -maxX - rubberband(-maxX - rawX, width)
                  : rawX,
            );
            ty.set(
              rawY > maxY
                ? maxY + rubberband(rawY - maxY, height)
                : rawY < -maxY
                  ? -maxY - rubberband(-maxY - rawY, height)
                  : rawY,
            );
          } else {
            // Downward: drag to dismiss; Upward: gentle pull to open info sheet.
            ty.set(
              e.translationY >= 0
                ? e.translationY
                : rubberband(e.translationY, height * 0.55),
            );
            if (e.translationY >= 0) {
              const p = Math.min(1, e.translationY / (height * 0.42));
              overlayOpacity.set(1 - p * 0.65);
              if (!reduced) scale.set(1 - p * 0.14);
              tx.set(e.translationX * 0.22);
            } else {
              overlayOpacity.set(1);
              scale.set(1);
              tx.set(0);
            }
          }
        })
        .onEnd((e) => {
          const s = scale.get();
          if (s > 1.02 && baseScale.get() > 1.02) {
            const maxX = (width * (s - 1)) / 2;
            const maxY = (height * (s - 1)) / 2;
            const cx = clamp(tx.get(), -maxX, maxX);
            const cy = clamp(ty.get(), -maxY, maxY);
            tx.set(
              withSpring(cx, { duration: 300, dampingRatio: 0.9, velocity: e.velocityX }),
            );
            ty.set(
              withSpring(cy, { duration: 300, dampingRatio: 0.9, velocity: e.velocityY }),
            );
            baseTx.set(cx);
            baseTy.set(cy);
            return;
          }

          const projectedY = ty.get() + project(e.velocityY);
          if (e.translationY < -42 || (e.velocityY < -650 && e.translationY < -12)) {
            ty.set(withSpring(0, SPRING_SNAP));
            tx.set(withSpring(0, SPRING_SNAP));
            scale.set(withSpring(1, SPRING_SNAP));
            overlayOpacity.set(withTiming(1, { duration: 180, easing: EASE_OUT }));
            scheduleOnRN(openInfoSheet);
            return;
          }

          if (projectedY > height * 0.26 || e.translationY > 130) {
            overlayOpacity.set(withTiming(0, { duration: 200, easing: EASE_OUT }));
            ty.set(
              withSpring(
                height,
                {
                  duration: 260,
                  dampingRatio: 1,
                  velocity: e.velocityY,
                  overshootClamping: true,
                },
                (finished) => {
                  if (finished) scheduleOnRN(goBack);
                },
              ),
            );
            return;
          }

          tx.set(
            withSpring(0, { duration: 300, dampingRatio: 0.84, velocity: e.velocityX }),
          );
          ty.set(
            withSpring(0, { duration: 300, dampingRatio: 0.84, velocity: e.velocityY }),
          );
          scale.set(withSpring(1, SPRING_SNAP));
          overlayOpacity.set(withTiming(1, { duration: 180, easing: EASE_OUT }));
        }),
    [
      baseScale,
      baseTx,
      baseTy,
      goBack,
      height,
      openInfoSheet,
      overlayOpacity,
      reduced,
      scale,
      tx,
      ty,
      width,
    ],
  );

  const composed = useMemo(
    () => Gesture.Simultaneous(Gesture.Exclusive(doubleTap, singleTap), pinch, pan),
    [doubleTap, singleTap, pinch, pan],
  );

  const infoPan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-8, 8])
        .onStart(() => {
          cancelAnimation(infoTranslateY);
          infoStartY.set(infoTranslateY.get());
        })
        .onUpdate((e) => {
          const next = infoStartY.get() + e.translationY;
          infoTranslateY.set(next >= 0 ? next : rubberband(next, infoSheetH));
        })
        .onEnd((e) => {
          const projected = infoTranslateY.get() + project(e.velocityY);
          if (projected > infoSheetH * 0.42 || e.velocityY > 900) {
            scheduleOnRN(closeInfoSheet, e.velocityY);
          } else {
            infoTranslateY.set(withSpring(0, { ...SPRING_SHEET, velocity: e.velocityY }));
          }
        }),
    [closeInfoSheet, infoSheetH, infoStartY, infoTranslateY],
  );

  const menuPan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-8, 8])
        .onStart(() => {
          cancelAnimation(menuTranslateY);
          menuStartY.set(menuTranslateY.get());
        })
        .onUpdate((e) => {
          const next = menuStartY.get() + e.translationY;
          menuTranslateY.set(next >= 0 ? next : rubberband(next, menuSheetH));
        })
        .onEnd((e) => {
          const projected = menuTranslateY.get() + project(e.velocityY);
          if (projected > menuSheetH * 0.4 || e.velocityY > 900) {
            scheduleOnRN(closeMenuSheet, e.velocityY);
          } else {
            menuTranslateY.set(withSpring(0, { ...SPRING_SHEET, velocity: e.velocityY }));
          }
        }),
    [closeMenuSheet, menuSheetH, menuStartY, menuTranslateY],
  );

  const imgStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.get() },
      { translateY: ty.get() },
      { scale: scale.get() },
    ],
  }));
  const chromeStyle = useAnimatedStyle(() => ({
    opacity: chromeOpacity.get(),
  }));
  const bgStyle = useAnimatedStyle(() => ({
    opacity: overlayOpacity.get(),
  }));
  const infoSheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: infoTranslateY.get() }],
  }));
  const infoBackdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      infoTranslateY.get(),
      [0, infoSheetH],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));
  const menuSheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: menuTranslateY.get() }],
  }));
  const menuBackdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      menuTranslateY.get(),
      [0, menuSheetH],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));
  const favBtnStyle = useAnimatedStyle(() => ({
    transform: [{ scale: favBounce.get() }],
  }));
  const slideshowBarStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: slideshowProgress.get() }],
  }));

  const onMomentumEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const idx = Math.round(e.nativeEvent.contentOffset.x / width);
      setCurrentIndex(Math.max(0, Math.min(idx, resolvedList.length - 1)));
    },
    [resolvedList.length, width],
  );

  const jumpToIndex = useCallback(
    (idx: number) => {
      if (idx === currentIndex || idx < 0 || idx >= resolvedList.length) return;
      Haptics.selectionAsync();
      setCurrentIndex(idx);
      listRef.current?.scrollToIndex({ index: idx, animated: false });
    },
    [currentIndex, resolvedList.length],
  );

  const toggleVideoPlayback = useCallback(() => {
    if (videoPlaying) videoPlayer.pause();
    else videoPlayer.play();
    Haptics.selectionAsync();
  }, [videoPlaying, videoPlayer]);

  const seekVideo = useCallback(
    (t: number) => {
      videoPlayer.currentTime = Math.max(0, Math.min(videoDuration || t, t));
    },
    [videoPlayer, videoDuration],
  );

  const skipVideo = useCallback(
    (delta: number) => {
      seekVideo(videoCurrentTime + delta);
      Haptics.selectionAsync();
    },
    [seekVideo, videoCurrentTime],
  );

  const cycleSpeed = useCallback(() => {
    setPlaybackSpeedIdx((prev) => (prev + 1) % SPEED_OPTIONS.length);
    Haptics.selectionAsync();
  }, []);

  const resolveLocalUri = useCallback(async (): Promise<string | null> => {
    if (!current) return null;
    if (details?.localUri) return details.localUri;
    const info = await MediaLibrary.getAssetInfoAsync(current.id).catch(() => null);
    return info?.localUri ?? current.uri ?? null;
  }, [current, details]);

  const shareCurrent = useCallback(async () => {
    if (!current) return;
    Haptics.selectionAsync();
    const srcUri = await resolveLocalUri();
    if (!srcUri) {
      Alert.alert(
        "Unable to Share",
        "Could not resolve a local file path for this item.",
      );
      return;
    }
    try {
      let shareUri = srcUri;
      if (Platform.OS === "android" && srcUri.startsWith("content://")) {
        const ext = current.filename.split(".").pop() ?? "jpg";
        const dest = `${FileSystem.cacheDirectory}share_${Date.now()}.${ext}`;
        await FileSystem.copyAsync({ from: srcUri, to: dest });
        shareUri = dest;
      }
      await Sharing.shareAsync(shareUri, {
        mimeType: mimeTypeFor(current.filename, current.mediaType as string),
        dialogTitle: current.filename,
      });
    } catch {
      Alert.alert("Unable to Share", "Could not share this item.");
    }
  }, [current, resolveLocalUri]);

  const handleToggleFavorite = useCallback(() => {
    if (!current) return;
    const willFav = !favoriteIds.has(current.id);
    Haptics.impactAsync(
      willFav ? Haptics.ImpactFeedbackStyle.Light : Haptics.ImpactFeedbackStyle.Soft,
    );
    if (!reduced) {
      favBounce.set(
        withSequence(
          withTiming(willFav ? 1.24 : 0.9, { duration: 100, easing: EASE_OUT }),
          withSpring(1, SPRING_SNAP),
        ),
      );
    }
    toggleFavorite(current.id);
    showToast(willFav ? "Added to Favorites" : "Removed from Favorites");
  }, [current, favoriteIds, favBounce, reduced, showToast, toggleFavorite]);

  const handleAddToAlbum = useCallback(() => {
    if (!current) return;
    closeMenuSheet();
    Haptics.selectionAsync();
    router.push({
      pathname: "/add-to-album",
      params: { ids: JSON.stringify([current.id]) },
    });
  }, [closeMenuSheet, current]);

  const copyCurrent = useCallback(async () => {
    if (!current) return;
    closeMenuSheet();
    Haptics.selectionAsync();
    const srcUri = await resolveLocalUri();
    if (!srcUri) {
      Alert.alert("Unable to Copy", "Could not resolve a local file path for this item.");
      return;
    }
    try {
      let copied = false;
      if (current.mediaType === "photo") {
        const finfo = await FileSystem.getInfoAsync(srcUri).catch(() => null);
        const tooBig =
          finfo?.exists === true &&
          typeof finfo.size === "number" &&
          finfo.size > 20 * 1024 * 1024;
        if (!tooBig) {
          const b64 = await FileSystem.readAsStringAsync(srcUri, {
            encoding: FileSystem.EncodingType.Base64,
          }).catch(() => null);
          if (b64) {
            await Clipboard.setImageAsync(b64);
            copied = true;
          }
        }
      }
      if (!copied) await Clipboard.setStringAsync(current.filename);
      showToast("Copied to Clipboard");
    } catch {
      Alert.alert("Unable to Copy", "Could not copy this item.");
    }
  }, [closeMenuSheet, current, resolveLocalUri, showToast]);

  const handleHide = useCallback(() => {
    if (!current) return;
    closeMenuSheet();
    if (hiddenIds.has(current.id)) {
      unhidePhoto(current.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast("Unhidden");
      return;
    }
    Alert.alert(
      "Hide Photo?",
      "It will be moved to Browse → Hidden, protected by your device lock.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Hide",
          style: "destructive",
          onPress: () => {
            hidePhoto(current.id);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            goBack();
          },
        },
      ],
    );
  }, [closeMenuSheet, current, goBack, hiddenIds, hidePhoto, showToast, unhidePhoto]);

  const handleArchiveToggle = useCallback(() => {
    if (!current) return;
    closeMenuSheet();
    if (sessionMode === "archive") {
      unarchivePhoto(current.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast("Restored to Library");
      goBack();
      return;
    }
    Alert.alert(
      "Archive Photo?",
      "This item will be moved from your library to Browse → Archive.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Archive",
          onPress: () => {
            archivePhoto(current.id);
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            goBack();
          },
        },
      ],
    );
  }, [
    archivePhoto,
    closeMenuSheet,
    current,
    goBack,
    sessionMode,
    showToast,
    unarchivePhoto,
  ]);

  const handleDelete = useCallback(() => {
    if (!current) return;
    closeMenuSheet();
    if (sessionMode === "deleted") {
      Alert.alert(
        "Delete Forever?",
        "This item will be permanently deleted and cannot be recovered.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete Forever",
            style: "destructive",
            onPress: async () => {
              await deletePhotoForever(current.id);
              Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
              goBack();
            },
          },
        ],
      );
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    Alert.alert("Delete Item?", "It will be moved to Recently Deleted for 30 days.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          moveToRecentlyDeleted(current);
          goBack();
        },
      },
    ]);
  }, [
    closeMenuSheet,
    current,
    deletePhotoForever,
    goBack,
    moveToRecentlyDeleted,
    sessionMode,
  ]);

  const handleRecover = useCallback(() => {
    if (!current) return;
    restoreDeletedPhoto(current.id);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    goBack();
  }, [current, goBack, restoreDeletedPhoto]);

  const dateTitle = current
    ? new Date(current.creationTime).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
  const timeTitle = current
    ? new Date(current.creationTime).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
  const counterText =
    resolvedList.length > 1 ? `${currentIndex + 1} / ${resolvedList.length}` : "";
  const isFavorite = current ? favoriteIds.has(current.id) : false;
  const isHidden = current ? hiddenIds.has(current.id) : false;

  const exif = details?.exif ?? null;
  const cameraText = exif ? formatCamera(exif) : null;
  const lensBadges = exif
    ? [
        formatAperture(exif),
        formatShutter(exif),
        formatISO(exif),
        formatFocal(exif),
      ].filter(Boolean)
    : [];
  const gps = exif ? formatGPS(exif) : null;

  return (
    <View style={styles.root}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.blackBg, bgStyle]} />

      <GestureDetector gesture={composed}>
        <View style={styles.fill}>
          <FlatList
            ref={listRef}
            data={resolvedList}
            horizontal
            pagingEnabled
            initialScrollIndex={initialIndex}
            getItemLayout={(_, index) => ({
              length: width,
              offset: width * index,
              index,
            })}
            keyExtractor={(item) => item.id}
            renderItem={({ item, index }) => {
              const isCurrentItem = index === currentIndex;
              const isActiveVideo = isCurrentItem && item.mediaType === "video";
              const isAudioItem = item.mediaType === "audio";
              return (
                <View style={[styles.page, { width, height }]}>
                  <Animated.View style={isCurrentItem ? imgStyle : undefined}>
                    {isActiveVideo ? (
                      <VideoView
                        player={videoPlayer}
                        style={{ width, height }}
                        contentFit="contain"
                        nativeControls={false}
                        allowsPictureInPicture={false}
                      />
                    ) : isAudioItem ? (
                      <View style={[styles.audioPage, { width, height }]}>
                        <View style={styles.audioIconCircle}>
                          <Ionicons
                            name="musical-notes"
                            size={64}
                            color="rgba(255,255,255,0.7)"
                          />
                        </View>
                        <Text style={styles.audioFilename} numberOfLines={2}>
                          {item.filename}
                        </Text>
                      </View>
                    ) : (
                      <Image
                        source={{ uri: localUriMap.get(item.id) ?? item.uri }}
                        style={{ width, height }}
                        contentFit="contain"
                        transition={0}
                        cachePolicy="memory-disk"
                        recyclingKey={item.id}
                        priority={isCurrentItem ? "high" : "normal"}
                        allowDownscaling
                      />
                    )}
                  </Animated.View>
                  {item.mediaType === "video" && !isActiveVideo && (
                    <View style={styles.playBadge} pointerEvents="none">
                      <View style={styles.playBadgeCircle}>
                        <Ionicons
                          name="play"
                          size={30}
                          color="#FFF"
                          style={{ marginLeft: 3 }}
                        />
                      </View>
                    </View>
                  )}
                </View>
              );
            }}
            onMomentumScrollEnd={onMomentumEnd}
            onScrollBeginDrag={stopSlideshow}
            showsHorizontalScrollIndicator={false}
            bounces={false}
            overScrollMode="never"
            windowSize={3}
            maxToRenderPerBatch={2}
            initialNumToRender={1}
          />
        </View>
      </GestureDetector>

      {slideshowActive && (
        <View
          style={[styles.slideshowTrack, { top: insets.top + 4 }]}
          pointerEvents="none"
        >
          <Animated.View style={[styles.slideshowFill, slideshowBarStyle]} />
        </View>
      )}

      <Animated.View
        pointerEvents={chromeVisible ? "box-none" : "none"}
        style={[styles.topChrome, chromeStyle]}
      >
        <GlassView
          interactive
          intensity={74}
          style={[styles.topBar, { paddingTop: insets.top + 8 }]}
        >
          <Pressable
            onPress={goBack}
            accessibilityRole="button"
            accessibilityLabel="Close viewer"
            hitSlop={12}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.55 }]}
          >
            <Ionicons name="chevron-back" size={27} color="#FFF" />
          </Pressable>
          <View style={styles.titleWrap}>
            <Text style={styles.titleText} numberOfLines={1}>
              {dateTitle}
            </Text>
            <Text
              style={[styles.titleSub, { fontVariant: ["tabular-nums"] }]}
              numberOfLines={1}
            >
              {counterText ? `${timeTitle} · ${counterText}` : timeTitle}
            </Text>
          </View>
          {current?.mediaType === "photo" && sessionMode !== "deleted" && (
            <Pressable
              onPress={() =>
                router.push({ pathname: "/photo/edit", params: { id: current.id } })
              }
              accessibilityRole="button"
              accessibilityLabel="Edit photo"
              hitSlop={10}
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.55 }]}
            >
              <Ionicons name="crop-outline" size={22} color="#FFF" />
            </Pressable>
          )}
          {resolvedList.length > 1 && (
            <Pressable
              onPress={slideshowActive ? stopSlideshow : startSlideshow}
              accessibilityRole="button"
              accessibilityLabel={slideshowActive ? "Pause slideshow" : "Play slideshow"}
              hitSlop={10}
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.55 }]}
            >
              <Ionicons
                name={slideshowActive ? "pause-circle-outline" : "play-circle-outline"}
                size={25}
                color="#FFF"
              />
            </Pressable>
          )}
          <Pressable
            onPress={openMenuSheet}
            accessibilityRole="button"
            accessibilityLabel="More options"
            hitSlop={10}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.55 }]}
          >
            <Ionicons name="ellipsis-horizontal-circle" size={26} color="#FFF" />
          </Pressable>
        </GlassView>
      </Animated.View>

      <Animated.View
        pointerEvents={chromeVisible ? "box-none" : "none"}
        style={[styles.bottomChrome, chromeStyle]}
      >
        {isCurrentPlayable && (
          <GlassView intensity={76} style={styles.videoControls}>
            <View style={styles.videoTopRow}>
              <Pressable
                onPress={() => skipVideo(-10)}
                accessibilityRole="button"
                accessibilityLabel="Back 10 seconds"
                hitSlop={8}
                style={styles.videoMiniBtn}
              >
                <Ionicons name="play-back" size={18} color="#FFF" />
              </Pressable>
              <Pressable
                onPress={toggleVideoPlayback}
                accessibilityRole="button"
                accessibilityLabel={videoPlaying ? "Pause video" : "Play video"}
                hitSlop={10}
                style={styles.videoPlayBtn}
              >
                <Ionicons name={videoPlaying ? "pause" : "play"} size={24} color="#FFF" />
              </Pressable>
              <Pressable
                onPress={() => skipVideo(10)}
                accessibilityRole="button"
                accessibilityLabel="Forward 10 seconds"
                hitSlop={8}
                style={styles.videoMiniBtn}
              >
                <Ionicons name="play-forward" size={18} color="#FFF" />
              </Pressable>
              <View style={{ flex: 1 }} />
              <Pressable
                onPress={() => {
                  setLooping((l) => !l);
                  Haptics.selectionAsync();
                }}
                accessibilityRole="button"
                accessibilityLabel={looping ? "Disable loop" : "Loop video"}
                hitSlop={8}
                style={[
                  styles.speedPill,
                  looping && { backgroundColor: "rgba(255,255,255,0.34)" },
                ]}
              >
                <Ionicons name="repeat" size={14} color="#FFF" />
              </Pressable>
              <Pressable
                onPress={cycleSpeed}
                accessibilityRole="button"
                accessibilityLabel={`Playback speed ${SPEED_OPTIONS[playbackSpeedIdx]} times`}
                hitSlop={8}
                style={styles.speedPill}
              >
                <Text style={styles.speedText}>{SPEED_OPTIONS[playbackSpeedIdx]}×</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setMuted((m) => !m);
                  Haptics.selectionAsync();
                }}
                accessibilityRole="button"
                accessibilityLabel={muted ? "Unmute video" : "Mute video"}
                hitSlop={8}
                style={styles.videoMiniBtn}
              >
                <Ionicons
                  name={muted ? "volume-mute" : "volume-high"}
                  size={20}
                  color="#FFF"
                />
              </Pressable>
            </View>
            <View style={styles.videoScrubRow}>
              <Text style={styles.videoTimeText}>{formatTime(videoCurrentTime)}</Text>
              <VideoScrubber
                currentTime={videoCurrentTime}
                duration={videoDuration}
                onSeek={seekVideo}
              />
              <Text style={styles.videoTimeText}>{formatTime(videoDuration)}</Text>
            </View>
          </GlassView>
        )}

        {resolvedList.length > 1 && !infoOpen && !menuOpen && (
          <View style={styles.filmstripWrap}>
            <FlatList
              ref={filmstripRef}
              data={resolvedList}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item) => `fs:${item.id}`}
              contentContainerStyle={{
                paddingHorizontal: width / 2 - FILMSTRIP_ITEM / 2,
              }}
              getItemLayout={(_, index) => ({
                length: FILMSTRIP_ITEM + FILMSTRIP_GAP,
                offset: (FILMSTRIP_ITEM + FILMSTRIP_GAP) * index,
                index,
              })}
              onScrollToIndexFailed={() => {}}
              renderItem={({ item, index }) => {
                const active = index === currentIndex;
                return (
                  <Pressable
                    onPress={() => jumpToIndex(index)}
                    style={[styles.filmItem, active && styles.filmItemActive]}
                  >
                    <Image
                      source={{ uri: item.uri }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      recyclingKey={`fs:${item.id}`}
                      cachePolicy="memory-disk"
                    />
                  </Pressable>
                );
              }}
            />
          </View>
        )}

        <GlassView
          interactive
          intensity={76}
          style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 12) }]}
        >
          {sessionMode === "deleted" ? (
            <>
              <ActionBtn
                icon="arrow-undo-outline"
                label="Recover"
                onPress={handleRecover}
              />
              <ActionBtn
                icon="information-circle-outline"
                label="Info"
                onPress={openInfoSheet}
              />
              <ActionBtn
                icon="trash-outline"
                label="Delete"
                onPress={handleDelete}
                destructive
              />
            </>
          ) : sessionMode === "archive" ? (
            <>
              <ActionBtn icon="share-outline" label="Share" onPress={shareCurrent} />
              <ActionBtn
                icon="arrow-undo-outline"
                label="Restore"
                onPress={handleArchiveToggle}
              />
              <ActionBtn
                icon="information-circle-outline"
                label="Info"
                onPress={openInfoSheet}
              />
              <ActionBtn
                icon="trash-outline"
                label="Delete"
                onPress={handleDelete}
                destructive
              />
            </>
          ) : (
            <>
              <ActionBtn icon="share-outline" label="Share" onPress={shareCurrent} />
              <Animated.View style={favBtnStyle}>
                <ActionBtn
                  icon={isFavorite ? "heart" : "heart-outline"}
                  label="Favorite"
                  onPress={handleToggleFavorite}
                  active={isFavorite}
                />
              </Animated.View>
              <ActionBtn icon="folder-outline" label="Album" onPress={handleAddToAlbum} />
              <ActionBtn
                icon="information-circle-outline"
                label="Info"
                onPress={openInfoSheet}
              />
              <ActionBtn
                icon="trash-outline"
                label="Delete"
                onPress={handleDelete}
                destructive
              />
            </>
          )}
        </GlassView>
      </Animated.View>

      {infoOpen && current && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Animated.View style={[styles.sheetBackdrop, infoBackdropStyle]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => closeInfoSheet()} />
          </Animated.View>
          <GestureDetector gesture={infoPan}>
            <Animated.View
              style={[
                styles.sheetContainer,
                { maxHeight: infoSheetH, paddingBottom: Math.max(insets.bottom, 18) },
                infoSheetStyle,
              ]}
            >
              <GlassView interactive intensity={90} bordered style={styles.sheetGlass}>
                <View style={styles.grabber} />
                <ScrollView
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.sheetScroll}
                >
                  <Text style={styles.sheetTitle} numberOfLines={2}>
                    {details?.filename || current.filename}
                  </Text>
                  <Text style={styles.sheetSubtitle}>
                    {dateTitle} · {timeTitle}
                  </Text>

                  {(cameraText || lensBadges.length > 0) && (
                    <View style={styles.exifCard}>
                      {cameraText && (
                        <View style={styles.exifHeader}>
                          <Ionicons
                            name="camera-outline"
                            size={16}
                            color="rgba(255,255,255,0.75)"
                          />
                          <Text style={styles.exifCamera}>{cameraText}</Text>
                        </View>
                      )}
                      {lensBadges.length > 0 && (
                        <View style={styles.badgeRow}>
                          {lensBadges.map((b) => (
                            <View key={b} style={styles.exifBadge}>
                              <Text style={styles.exifBadgeText}>{b}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  )}

                  <View style={styles.exifGrid}>
                    <InfoPill
                      label="Dimensions"
                      value={`${details?.width || current.width} × ${details?.height || current.height}`}
                    />
                    <InfoPill
                      label="Type"
                      value={
                        current.mediaType === "video"
                          ? "Video"
                          : current.mediaType === "audio"
                            ? "Audio"
                            : "Photo"
                      }
                    />
                    {details?.fileSize != null && (
                      <InfoPill label="File Size" value={formatBytes(details.fileSize)} />
                    )}
                    {isCurrentPlayable && videoDuration > 0 && (
                      <InfoPill label="Duration" value={formatTime(videoDuration)} />
                    )}
                  </View>

                  {gps && (
                    <Pressable
                      onPress={() =>
                        Linking.openURL(
                          `geo:${gps.lat},${gps.lng}?q=${gps.lat},${gps.lng}`,
                        )
                      }
                      style={({ pressed }) => [
                        styles.gpsRow,
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <Ionicons name="location-outline" size={18} color="#60A5FA" />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.gpsLabel}>Location</Text>
                        <Text style={styles.gpsValue}>{gps.text}</Text>
                      </View>
                      <Ionicons
                        name="open-outline"
                        size={16}
                        color="rgba(255,255,255,0.55)"
                      />
                    </Pressable>
                  )}

                  <Pressable
                    onPress={async () => {
                      const lines = [
                        details?.filename || current.filename,
                        `${dateTitle} · ${timeTitle}`,
                        `${details?.width || current.width} × ${details?.height || current.height}`,
                        details?.fileSize != null ? formatBytes(details.fileSize) : null,
                        cameraText,
                        lensBadges.length > 0 ? lensBadges.join(" · ") : null,
                        gps ? gps.text : null,
                      ].filter(Boolean);
                      await Clipboard.setStringAsync(lines.join("\n"));
                      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                      showToast("Details Copied");
                    }}
                    style={({ pressed }) => [
                      styles.copyDetailsBtn,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Ionicons name="copy-outline" size={16} color="#FFF" />
                    <Text style={styles.copyDetailsText}>Copy Photo Details</Text>
                  </Pressable>
                </ScrollView>
              </GlassView>
            </Animated.View>
          </GestureDetector>
        </View>
      )}

      {menuOpen && current && (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          <Animated.View style={[styles.sheetBackdrop, menuBackdropStyle]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => closeMenuSheet()} />
          </Animated.View>
          <GestureDetector gesture={menuPan}>
            <Animated.View
              style={[
                styles.sheetContainer,
                { paddingBottom: Math.max(insets.bottom, 18) },
                menuSheetStyle,
              ]}
            >
              <GlassView interactive intensity={92} bordered style={styles.sheetGlass}>
                <View style={styles.grabber} />
                <Text style={styles.menuTitle} numberOfLines={1}>
                  {details?.filename || current.filename}
                </Text>
                <MenuRow
                  icon="copy-outline"
                  label="Copy to Clipboard"
                  onPress={copyCurrent}
                />
                {sessionMode !== "deleted" && (
                  <MenuRow
                    icon="folder-outline"
                    label="Add to Album"
                    onPress={handleAddToAlbum}
                  />
                )}
                {current.mediaType === "photo" && sessionMode !== "deleted" && (
                  <MenuRow
                    icon="crop-outline"
                    label="Edit Photo"
                    onPress={() => {
                      closeMenuSheet();
                      router.push({
                        pathname: "/photo/edit",
                        params: { id: current.id },
                      });
                    }}
                  />
                )}
                {sessionMode !== "deleted" && (
                  <MenuRow
                    icon="archive-outline"
                    label={sessionMode === "archive" ? "Unarchive" : "Archive"}
                    onPress={handleArchiveToggle}
                  />
                )}
                <MenuRow
                  icon={isHidden ? "eye-outline" : "eye-off-outline"}
                  label={isHidden ? "Unhide" : "Hide"}
                  onPress={handleHide}
                />
                <MenuRow
                  icon="information-circle-outline"
                  label="Photo Info"
                  onPress={openInfoSheet}
                />
                <View style={styles.menuDivider} />
                <MenuRow
                  icon="trash-outline"
                  label={sessionMode === "deleted" ? "Delete Forever" : "Delete"}
                  destructive
                  onPress={handleDelete}
                />
              </GlassView>
            </Animated.View>
          </GestureDetector>
        </View>
      )}

      {toast && (
        <Animated.View
          entering={reduced ? TOAST_ENTER_REDUCED : TOAST_ENTER}
          exiting={reduced ? TOAST_EXIT_REDUCED : TOAST_EXIT}
          accessibilityLiveRegion="polite"
          style={[styles.toast, { bottom: insets.bottom + 118 }]}
          pointerEvents="none"
        >
          <Text style={styles.toastText}>{toast}</Text>
        </Animated.View>
      )}
    </View>
  );
}

function ActionBtn({
  icon,
  label,
  onPress,
  active,
  destructive,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  active?: boolean;
  destructive?: boolean;
}) {
  const color = destructive ? semantic.delete : active ? semantic.favorite : "#FFF";
  return (
    <Pressable
      hitSlop={10}
      onPress={onPress}
      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.55 }]}
    >
      <Ionicons name={icon} size={23} color={color} />
      <Text style={[styles.actionLabel, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function MenuRow({
  icon,
  label,
  onPress,
  destructive,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  destructive?: boolean;
}) {
  const color = destructive ? semantic.delete : "#FFF";
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.menuRow,
        pressed && { backgroundColor: "rgba(255,255,255,0.08)" },
      ]}
    >
      <Ionicons name={icon} size={21} color={color} />
      <Text style={[styles.menuRowText, { color }]}>{label}</Text>
    </Pressable>
  );
}

function InfoPill({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoPill}>
      <Text style={styles.infoPillLabel}>{label}</Text>
      <Text style={styles.infoPillValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function VideoScrubber({
  currentTime,
  duration,
  onSeek,
}: {
  currentTime: number;
  duration: number;
  onSeek: (t: number) => void;
}) {
  const barWidth = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const thumbX = useSharedValue(0);
  const thumbScale = useSharedValue(1);
  const bubbleOpacity = useSharedValue(0);
  const durationSV = useSharedValue(duration);
  const lastSecSV = useSharedValue(-1);
  const [previewSec, setPreviewSec] = useState(0);

  useEffect(() => {
    durationSV.set(duration);
  }, [duration, durationSV]);

  useEffect(() => {
    if (!isDragging.get() && barWidth.get() > 0 && duration > 0) {
      thumbX.set((Math.min(currentTime, duration) / duration) * barWidth.get());
    }
  }, [currentTime, duration, barWidth, isDragging, thumbX]);

  const handleSeek = useCallback(
    (x: number) => {
      const d = durationSV.get();
      const w = barWidth.get();
      if (d > 0 && w > 0) onSeek((x / w) * d);
    },
    [onSeek, durationSV, barWidth],
  );

  const updatePreview = useCallback(
    (x: number) => {
      const d = durationSV.get();
      const w = barWidth.get();
      if (d > 0 && w > 0) setPreviewSec((x / w) * d);
    },
    [barWidth, durationSV],
  );

  const fireStartHaptic = useCallback(() => {
    Haptics.selectionAsync();
  }, []);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onStart((e) => {
          isDragging.set(true);
          lastSecSV.set(-1);
          thumbScale.set(withSpring(1.45, SPRING_SNAP));
          bubbleOpacity.set(withTiming(1, { duration: 120, easing: EASE_OUT }));
          const x = clamp(e.x, 0, barWidth.get());
          thumbX.set(x);
          scheduleOnRN(fireStartHaptic);
          scheduleOnRN(updatePreview, x);
        })
        .onUpdate((e) => {
          const w = barWidth.get();
          const x = clamp(e.x, 0, w);
          thumbX.set(x);
          const sec = w > 0 ? Math.floor((x / w) * durationSV.get()) : 0;
          if (sec !== lastSecSV.get()) {
            lastSecSV.set(sec);
            scheduleOnRN(updatePreview, x);
          }
        })
        .onEnd(() => {
          isDragging.set(false);
          thumbScale.set(withSpring(1, SPRING_SNAP));
          bubbleOpacity.set(withTiming(0, { duration: 140, easing: EASE_OUT }));
          scheduleOnRN(handleSeek, thumbX.get());
        }),
    [
      barWidth,
      bubbleOpacity,
      durationSV,
      fireStartHaptic,
      handleSeek,
      isDragging,
      lastSecSV,
      thumbScale,
      thumbX,
      updatePreview,
    ],
  );

  const fillStyle = useAnimatedStyle(() => ({ width: thumbX.get() }));
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.get() - 6.5 }, { scale: thumbScale.get() }],
  }));
  const bubbleStyle = useAnimatedStyle(() => ({
    opacity: bubbleOpacity.get(),
    transform: [
      { translateX: clamp(thumbX.get() - 24, 0, Math.max(0, barWidth.get() - 48)) },
    ],
  }));

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Playback position"
      accessibilityValue={{
        min: 0,
        max: Math.max(0, Math.round(duration)),
        now: Math.max(0, Math.round(currentTime)),
      }}
      accessibilityActions={[
        { name: "increment", label: "Seek forward 5 seconds" },
        { name: "decrement", label: "Seek back 5 seconds" },
      ]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "increment") {
          onSeek(Math.min(duration || currentTime + 5, currentTime + 5));
        } else if (e.nativeEvent.actionName === "decrement") {
          onSeek(Math.max(0, currentTime - 5));
        }
      }}
      style={scrubStyles.track}
      onLayout={(e) => {
        barWidth.set(e.nativeEvent.layout.width);
      }}
    >
      <Animated.View style={[scrubStyles.bubble, bubbleStyle]} pointerEvents="none">
        <Text style={scrubStyles.bubbleText}>{formatTime(previewSec)}</Text>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <View style={scrubStyles.hitArea}>
          <View style={scrubStyles.rail} />
          <Animated.View style={[scrubStyles.fill, fillStyle]} />
          <Animated.View style={[scrubStyles.thumb, thumbStyle]} />
        </View>
      </GestureDetector>
    </View>
  );
}

function readExif(info: MediaLibrary.AssetInfo): Record<string, unknown> | null {
  return (info as { exif?: Record<string, unknown> }).exif ?? null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatAperture(exif: Record<string, unknown>): string | null {
  const v = exif["FNumber"] ?? exif["ApertureValue"];
  if (v == null) return null;
  const n = parseFloat(String(v));
  if (isNaN(n) || n <= 0) return null;
  return `ƒ/${n % 1 === 0 ? n.toFixed(0) : n.toFixed(1)}`;
}

function formatShutter(exif: Record<string, unknown>): string | null {
  const v = exif["ExposureTime"];
  if (v == null) return null;
  const n = parseFloat(String(v));
  if (isNaN(n) || n <= 0) return null;
  if (n >= 1) return `${n.toFixed(0)}s`;
  return `1/${Math.round(1 / n)}s`;
}

function formatISO(exif: Record<string, unknown>): string | null {
  const raw = exif["ISOSpeedRatings"] ?? exif["PhotographicSensitivity"];
  if (raw == null) return null;
  const n = parseInt(String(Array.isArray(raw) ? raw[0] : raw), 10);
  if (isNaN(n)) return null;
  return `ISO ${n}`;
}

function formatFocal(exif: Record<string, unknown>): string | null {
  const v = exif["FocalLength"] ?? exif["FocalLengthIn35mmFilm"];
  if (v == null) return null;
  const n = parseFloat(String(v));
  if (isNaN(n) || n <= 0) return null;
  return `${Math.round(n)}mm`;
}

function formatCamera(exif: Record<string, unknown>): string | null {
  const make = String(exif["Make"] ?? "").trim();
  const model = String(exif["Model"] ?? "").trim();
  if (!model && !make) return null;
  if (!model) return make;
  if (make && !model.toLowerCase().startsWith(make.toLowerCase()))
    return `${make} ${model}`;
  return model;
}

function formatGPS(
  exif: Record<string, unknown>,
): { text: string; lat: number; lng: number } | null {
  const rawLat = exif["GPSLatitude"];
  const rawLng = exif["GPSLongitude"];
  if (rawLat == null || rawLng == null) return null;
  const latRef = String(exif["GPSLatitudeRef"] ?? "N").toUpperCase();
  const lngRef = String(exif["GPSLongitudeRef"] ?? "E").toUpperCase();
  const toDeg = (v: unknown): number => {
    if (Array.isArray(v)) {
      return (
        parseFloat(String(v[0])) +
        parseFloat(String(v[1])) / 60 +
        parseFloat(String(v[2])) / 3600
      );
    }
    return parseFloat(String(v));
  };
  const latDeg = toDeg(rawLat);
  const lngDeg = toDeg(rawLng);
  if (isNaN(latDeg) || isNaN(lngDeg)) return null;
  const lat = latDeg * (latRef === "S" ? -1 : 1);
  const lng = lngDeg * (lngRef === "W" ? -1 : 1);
  const fmt = (d: number, pos: string, neg: string) =>
    `${Math.abs(d).toFixed(4)}° ${d >= 0 ? pos : neg}`;
  return { text: `${fmt(lat, "N", "S")}, ${fmt(lng, "E", "W")}`, lat, lng };
}

function mimeTypeFor(filename: string, mediaType: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (mediaType === "video") {
    const map: Record<string, string> = {
      mp4: "video/mp4",
      mov: "video/quicktime",
      m4v: "video/x-m4v",
      mkv: "video/x-matroska",
      webm: "video/webm",
    };
    return map[ext] ?? "video/mp4";
  }
  if (mediaType === "audio") {
    const map: Record<string, string> = {
      mp3: "audio/mpeg",
      m4a: "audio/m4a",
      aac: "audio/aac",
      wav: "audio/wav",
      flac: "audio/flac",
      ogg: "audio/ogg",
    };
    return map[ext] ?? "audio/mpeg";
  }
  const map: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    heic: "image/heic",
    heif: "image/heif",
    gif: "image/gif",
    webp: "image/webp",
  };
  return map[ext] ?? "image/jpeg";
}

function formatTime(s: number): string {
  if (!isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "transparent" },
  blackBg: { backgroundColor: "#000" },
  fill: { flex: 1 },
  page: { alignItems: "center", justifyContent: "center" },
  playBadge: {
    position: "absolute",
    alignSelf: "center",
    top: "50%",
    marginTop: -34,
  },
  playBadgeCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "rgba(0,0,0,0.48)",
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.65)",
    alignItems: "center",
    justifyContent: "center",
  },
  audioPage: { alignItems: "center", justifyContent: "center", gap: 20 },
  audioIconCircle: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  audioFilename: {
    color: "rgba(255,255,255,0.7)",
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    paddingHorizontal: 40,
  },
  slideshowTrack: {
    position: "absolute",
    left: 16,
    right: 16,
    height: 2.5,
    backgroundColor: "rgba(255,255,255,0.24)",
    borderRadius: 2,
    overflow: "hidden",
    zIndex: 10,
  },
  slideshowFill: {
    height: "100%",
    backgroundColor: "#FFF",
    transformOrigin: "left center",
  },
  topChrome: { position: "absolute", top: 0, left: 0, right: 0 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingBottom: 10,
    gap: 4,
  },
  iconBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  titleWrap: { flex: 1, alignItems: "center", paddingHorizontal: 4 },
  titleText: { color: "#FFF", fontSize: 15, fontWeight: "700" },
  titleSub: { color: "rgba(255,255,255,0.72)", fontSize: 11.5, marginTop: 1 },
  bottomChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: 8,
    paddingHorizontal: 10,
  },
  filmstripWrap: { height: FILMSTRIP_ITEM + 8, justifyContent: "center" },
  filmItem: {
    width: FILMSTRIP_ITEM,
    height: FILMSTRIP_ITEM,
    borderRadius: 6,
    overflow: "hidden",
    marginRight: FILMSTRIP_GAP,
    opacity: 0.55,
  },
  filmItemActive: {
    opacity: 1,
    borderWidth: 2,
    borderColor: "#FFF",
    transform: [{ scale: 1.08 }],
  },
  bottomBar: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingHorizontal: 8,
    paddingTop: 10,
    borderRadius: 28,
    borderCurve: "continuous",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.2)",
  },
  actionBtn: {
    minWidth: 58,
    minHeight: 50,
    paddingVertical: 4,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  actionLabel: { fontSize: 10.5, fontWeight: "600" },
  videoControls: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
    borderCurve: "continuous",
    gap: 6,
  },
  videoTopRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  videoPlayBtn: { width: 36, height: 32, alignItems: "center", justifyContent: "center" },
  videoMiniBtn: { width: 32, height: 32, alignItems: "center", justifyContent: "center" },
  speedPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.16)",
  },
  speedText: { color: "#FFF", fontSize: 12, fontWeight: "700" },
  videoScrubRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  videoTimeText: {
    color: "rgba(255,255,255,0.82)",
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    minWidth: 36,
    textAlign: "center",
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheetContainer: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: 0,
  },
  sheetGlass: {
    borderRadius: 26,
    borderCurve: "continuous",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 14,
    backgroundColor: "rgba(20,20,24,0.88)",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.22)",
  },
  grabber: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
    marginBottom: 12,
  },
  sheetScroll: { gap: 12, paddingBottom: 4 },
  sheetTitle: { color: "#FFF", fontSize: 17, fontWeight: "700" },
  sheetSubtitle: { color: "rgba(255,255,255,0.65)", fontSize: 13, marginTop: -8 },
  exifCard: {
    backgroundColor: "rgba(255,255,255,0.07)",
    borderRadius: 20,
    padding: 12,
    gap: 10,
  },
  exifHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  exifCamera: { color: "#FFF", fontSize: 14, fontWeight: "600" },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  exifBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  exifBadgeText: { color: "rgba(255,255,255,0.92)", fontSize: 12, fontWeight: "600" },
  exifGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  infoPill: {
    minWidth: "47%",
    flex: 1,
    backgroundColor: "rgba(255,255,255,0.06)",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  infoPillLabel: { color: "rgba(255,255,255,0.5)", fontSize: 11, fontWeight: "600" },
  infoPillValue: { color: "#FFF", fontSize: 14, fontWeight: "600" },
  gpsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "rgba(96,165,250,0.14)",
    borderRadius: 14,
    padding: 12,
  },
  gpsLabel: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600" },
  gpsValue: { color: "#FFF", fontSize: 13.5, fontWeight: "600" },
  copyDetailsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: "rgba(255,255,255,0.1)",
  },
  copyDetailsText: { color: "#FFF", fontSize: 13.5, fontWeight: "600" },
  menuTitle: {
    color: "rgba(255,255,255,0.58)",
    fontSize: 12,
    fontWeight: "600",
    textAlign: "center",
    paddingHorizontal: 12,
    paddingBottom: 10,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 12,
  },
  menuRowText: { fontSize: 16, fontWeight: "500" },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "rgba(255,255,255,0.14)",
    marginHorizontal: 12,
    marginVertical: 6,
  },
  toast: {
    position: "absolute",
    alignSelf: "center",
    backgroundColor: "rgba(28,28,32,0.92)",
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.16)",
  },
  toastText: { color: "#FFF", fontSize: 13, fontWeight: "600" },
});

const scrubStyles = StyleSheet.create({
  track: { flex: 1, justifyContent: "center" },
  hitArea: { height: 28, justifyContent: "center" },
  rail: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  fill: {
    position: "absolute",
    left: 0,
    height: 3.5,
    borderRadius: 2,
    backgroundColor: "#FFF",
  },
  thumb: {
    position: "absolute",
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: "#FFF",
    top: 7.5,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
  },
  bubble: {
    position: "absolute",
    top: -26,
    width: 48,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: "rgba(0,0,0,0.82)",
    alignItems: "center",
  },
  bubbleText: {
    color: "#FFF",
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
});
