import { Tabs } from "expo-router";
import { Dock } from "../../src/components/Dock";

export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <Dock {...props} />}
      screenOptions={{
        headerShown: false,
        animation: "none",
        freezeOnBlur: true,
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Library" }} />
      <Tabs.Screen name="for-you" options={{ title: "For You" }} />
      <Tabs.Screen name="albums" options={{ title: "Browse" }} />
    </Tabs>
  );
}
