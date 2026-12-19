import "react-native-gesture-handler";
import { useEffect, useState } from "react";
import * as SplashScreen from "expo-splash-screen";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Image } from "expo-image";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";
import { SettingsProvider } from "../src/hooks/useSettings";
import { UpdateBanner } from "../src/components/UpdateBanner";
import { PhotoLibraryProvider } from "../src/hooks/usePhotos";
import { FaceProcessingProvider } from "../src/hooks/useFaceProcessing";
import { ErrorBoundary } from "../src/components/ErrorBoundary";
import { EASE_OUT } from "../src/utils/motion";

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 300 });

function SplashOverlay() {
  const reduced = useReducedMotion();
  const opacity = useSharedValue(1);
  const scale = useSharedValue(1);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const t = setTimeout(
      () => {
        if (!reduced) {
          scale.set(withTiming(1.04, { duration: 280, easing: EASE_OUT }));
        }
        opacity.set(
          withTiming(0, { duration: 280, easing: EASE_OUT }, (finished) => {
            if (finished) scheduleOnRN(setGone, true);
          }),
        );
      },
      reduced ? 450 : 750,
    );
    return () => clearTimeout(t);
  }, [opacity, scale, reduced]);

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
  }));

  const logoStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.get() }],
  }));

  if (gone) return null;
  return (
    <Animated.View pointerEvents="none" style={[styles.splashOverlay, overlayStyle]}>
      <Animated.View style={logoStyle}>
        <Image
          source={require("../assets/memoir_logo.png")}
          style={styles.splashLogo}
          contentFit="contain"
        />
      </Animated.View>
      <Text style={styles.splashWordmark}>Memoir</Text>
    </Animated.View>
  );
}

function Root() {
  const { colors, isDark } = useTheme();
  const reduced = useReducedMotion();

  useEffect(() => {
    const t = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 60);
    return () => clearTimeout(t);
  }, []);

  const pushAnimation = reduced ? "fade" : "slide_from_right";

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={isDark ? "light" : "dark"} />
      <UpdateBanner />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: reduced ? "fade" : "default",
        }}
      >
        <Stack.Screen name="(tabs)" options={{ animation: "none" }} />
        <Stack.Screen
          name="photo/[id]"
          options={{
            animation: "fade",
            presentation: "transparentModal",
            contentStyle: { backgroundColor: "transparent" },
          }}
        />
        <Stack.Screen
          name="photo/edit"
          options={{
            presentation: "fullScreenModal",
            animation: reduced ? "fade" : "slide_from_bottom",
          }}
        />
        <Stack.Screen
          name="memory/[id]"
          options={{
            animation: "fade",
            presentation: "transparentModal",
            contentStyle: { backgroundColor: "transparent" },
          }}
        />
        <Stack.Screen
          name="album/[id]"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="category/[key]"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="map"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="settings"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="cleanup"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="recently-deleted"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="favorites"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="archive"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="hidden"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="people/index"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="people/[id]"
          options={{ animation: pushAnimation, animationMatchesGesture: true }}
        />
        <Stack.Screen
          name="add-to-album"
          options={{
            presentation: "formSheet",
            sheetAllowedDetents: [0.55, 0.9],
            sheetGrabberVisible: true,
            sheetCornerRadius: 24,
            contentStyle: { backgroundColor: colors.background },
          }}
        />
        <Stack.Screen
          name="permission"
          options={{
            presentation: "transparentModal",
            animation: "fade",
            contentStyle: { backgroundColor: "transparent" },
          }}
        />
      </Stack>
      <SplashOverlay />
    </View>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <SettingsProvider>
            <ThemeProvider>
              <PhotoLibraryProvider>
                <FaceProcessingProvider>
                  <Root />
                </FaceProcessingProvider>
              </PhotoLibraryProvider>
            </ThemeProvider>
          </SettingsProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  splashOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    backgroundColor: "#08080E",
    alignItems: "center",
    justifyContent: "center",
  },
  splashLogo: {
    width: 140,
    height: 140,
  },
  splashWordmark: {
    position: "absolute",
    bottom: 84,
    color: "#FFF",
    fontSize: 28,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
});
