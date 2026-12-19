import type { Photo } from "../hooks/usePhotos";

export type ViewerSession = {
  photos: Photo[];
  title?: string;
  mode?: "library" | "archive" | "deleted" | "hidden" | "collection";
};

let activeSession: ViewerSession | null = null;

/**
 * Stores the active ordered photo list before navigating to `/photo/[id]`
 * so swiping left/right stays inside the exact collection the user tapped from
 * (an album, favorites, category, memory, person, search results, etc.).
 */
export function setViewerSession(session: ViewerSession) {
  activeSession = session;
}

export function getViewerSession(): ViewerSession | null {
  return activeSession;
}

export type Memory = {
  id: string;
  title: string;
  subtitle: string;
  year: number;
  month: number;
  photos: Photo[];
};

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function buildMemories(photos: Photo[], maxCount = 8): Memory[] {
  if (photos.length === 0) return [];
  const byMonth = new Map<string, Photo[]>();
  for (const p of photos) {
    const d = new Date(p.creationTime);
    const k = `${d.getFullYear()}-${d.getMonth()}`;
    const arr = byMonth.get(k);
    if (arr) arr.push(p);
    else byMonth.set(k, [p]);
  }
  return Array.from(byMonth.entries())
    .filter(([, arr]) => arr.length >= 3)
    .slice(0, maxCount)
    .map(([key, arr]) => {
      const [year, month] = key.split("-").map(Number);
      const cover = arr.find((p) => p.mediaType === "photo") ?? arr[0];
      const ordered = [cover, ...arr.filter((p) => p !== cover)];
      return {
        id: key,
        title: `${MONTH_NAMES[month]} ${year}`,
        subtitle: `${arr.length.toLocaleString()} item${arr.length === 1 ? "" : "s"}`,
        year,
        month,
        photos: ordered,
      };
    });
}
