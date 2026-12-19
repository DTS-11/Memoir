import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { LayoutFamily } from "../utils/grouping";

export type ThemePreference = "system" | "dark" | "light";
export type AlbumSort = "count" | "name" | "recent";

export type AppSettings = {
  themePreference: ThemePreference;
  defaultFamily: LayoutFamily;
  autoPlayVideos: boolean;
  startVideosMuted: boolean;
  loopVideos: boolean;
  lockHidden: boolean;
  lockArchive: boolean;
  excludedAlbumIds: string[];
  pinnedAlbumIds: string[];
  albumSort: AlbumSort;
};

const SETTINGS_KEY = "memoir.settings.v1";

const DEFAULT_SETTINGS: AppSettings = {
  themePreference: "system",
  defaultFamily: "days",
  autoPlayVideos: true,
  startVideosMuted: false,
  loopVideos: false,
  lockHidden: true,
  lockArchive: true,
  excludedAlbumIds: [],
  pinnedAlbumIds: [],
  albumSort: "count",
};

type SettingsContextValue = {
  settings: AppSettings;
  loaded: boolean;
  updateSettings: (patch: Partial<AppSettings>) => void;
  toggleExcludedAlbum: (albumId: string) => void;
  togglePinnedAlbum: (albumId: string) => void;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(SETTINGS_KEY)
      .then((raw) => {
        if (!raw) return;
        const parsed = JSON.parse(raw) as Partial<AppSettings>;
        setSettings((prev) => ({
          ...prev,
          ...parsed,
          excludedAlbumIds: Array.isArray(parsed.excludedAlbumIds)
            ? parsed.excludedAlbumIds
            : [],
          pinnedAlbumIds: Array.isArray(parsed.pinnedAlbumIds)
            ? parsed.pinnedAlbumIds
            : [],
        }));
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const persist = useCallback((next: AppSettings) => {
    AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const toggleExcludedAlbum = useCallback(
    (albumId: string) => {
      setSettings((prev) => {
        const exists = prev.excludedAlbumIds.includes(albumId);
        const excludedAlbumIds = exists
          ? prev.excludedAlbumIds.filter((id) => id !== albumId)
          : [...prev.excludedAlbumIds, albumId];
        const next = { ...prev, excludedAlbumIds };
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const togglePinnedAlbum = useCallback(
    (albumId: string) => {
      setSettings((prev) => {
        const exists = prev.pinnedAlbumIds.includes(albumId);
        const pinnedAlbumIds = exists
          ? prev.pinnedAlbumIds.filter((id) => id !== albumId)
          : [...prev.pinnedAlbumIds, albumId];
        const next = { ...prev, pinnedAlbumIds };
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const value = useMemo<SettingsContextValue>(
    () => ({ settings, loaded, updateSettings, toggleExcludedAlbum, togglePinnedAlbum }),
    [settings, loaded, updateSettings, toggleExcludedAlbum, togglePinnedAlbum],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
}
