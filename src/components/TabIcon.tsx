import { Ionicons } from "@expo/vector-icons";

export type TabIconName = "library" | "sparkles" | "albums" | "search";

const filledMap: Record<TabIconName, keyof typeof Ionicons.glyphMap> = {
  library: "images",
  sparkles: "sparkles",
  albums: "albums",
  search: "search",
};

const outlineMap: Record<TabIconName, keyof typeof Ionicons.glyphMap> = {
  library: "images-outline",
  sparkles: "sparkles-outline",
  albums: "albums-outline",
  search: "search-outline",
};

export function TabIcon({
  name,
  color,
  size = 22,
  focused = true,
}: {
  name: TabIconName;
  color: string;
  size?: number;
  focused?: boolean;
}) {
  return (
    <Ionicons
      name={focused ? filledMap[name] : outlineMap[name]}
      color={color}
      size={size}
    />
  );
}
