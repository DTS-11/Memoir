import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as FileSystem from "expo-file-system/legacy";
import jpeg from "jpeg-js";

export type FilterPresetKey =
  | "original"
  | "vivid"
  | "warm"
  | "cool"
  | "bw"
  | "noir"
  | "sepia"
  | "fade"
  | "vintage";

export type Adjustments = {
  brightness: number; // -1..1
  contrast: number; // -1..1
  saturation: number; // -1..1
  warmth: number; // -1..1
};

export const ZERO_ADJUSTMENTS: Adjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
};

export type FilterPreset = {
  key: FilterPresetKey;
  label: string;
  adjust: Adjustments;
  grayscale?: boolean;
  sepia?: number;
  fade?: number;
};

export const FILTER_PRESETS: FilterPreset[] = [
  { key: "original", label: "Original", adjust: ZERO_ADJUSTMENTS },
  {
    key: "vivid",
    label: "Vivid",
    adjust: { brightness: 0.04, contrast: 0.16, saturation: 0.35, warmth: 0.05 },
  },
  {
    key: "warm",
    label: "Warm",
    adjust: { brightness: 0.05, contrast: 0.06, saturation: 0.12, warmth: 0.38 },
  },
  {
    key: "cool",
    label: "Cool",
    adjust: { brightness: 0.02, contrast: 0.08, saturation: 0.08, warmth: -0.35 },
  },
  {
    key: "bw",
    label: "B&W",
    adjust: { brightness: 0.02, contrast: 0.14, saturation: -1, warmth: 0 },
    grayscale: true,
  },
  {
    key: "noir",
    label: "Noir",
    adjust: { brightness: -0.05, contrast: 0.42, saturation: -1, warmth: 0 },
    grayscale: true,
  },
  {
    key: "sepia",
    label: "Sepia",
    adjust: { brightness: 0.02, contrast: 0.08, saturation: -0.2, warmth: 0.25 },
    sepia: 0.85,
  },
  {
    key: "fade",
    label: "Fade",
    adjust: { brightness: 0.06, contrast: -0.18, saturation: -0.22, warmth: 0.04 },
    fade: 0.12,
  },
  {
    key: "vintage",
    label: "Vintage",
    adjust: { brightness: -0.02, contrast: 0.12, saturation: -0.28, warmth: 0.32 },
    sepia: 0.32,
    fade: 0.07,
  },
];

export type DecodedBuffer = {
  width: number;
  height: number;
  data: Uint8Array;
};

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(
      ...bytes.subarray(i, Math.min(i + chunk, bytes.length)),
    );
  }
  return btoa(binary);
}

function clampByte(n: number): number {
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

export function isNeutralEdit(presetKey: FilterPresetKey, adj: Adjustments): boolean {
  return (
    presetKey === "original" &&
    Math.abs(adj.brightness) < 0.01 &&
    Math.abs(adj.contrast) < 0.01 &&
    Math.abs(adj.saturation) < 0.01 &&
    Math.abs(adj.warmth) < 0.01
  );
}

export async function decodeResizedJpeg(
  uri: string,
  width: number,
  height: number,
  maxEdge: number,
): Promise<DecodedBuffer> {
  const ctx = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > maxEdge) {
    if (width >= height) ctx.resize({ width: maxEdge });
    else ctx.resize({ height: maxEdge });
  }
  const rendered = await ctx.renderAsync();
  const saved = await rendered.saveAsync({
    format: SaveFormat.JPEG,
    compress: 0.9,
    base64: true,
  });
  const b64 = saved.base64
    ? saved.base64
    : await FileSystem.readAsStringAsync(saved.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
  const decoded = jpeg.decode(base64ToBytes(b64), { useTArray: true });
  return { width: decoded.width, height: decoded.height, data: decoded.data };
}

function applyPixels(
  src: DecodedBuffer,
  presetKey: FilterPresetKey,
  manual: Adjustments,
): Uint8Array {
  const preset = FILTER_PRESETS.find((p) => p.key === presetKey) ?? FILTER_PRESETS[0];
  const brightness = (preset.adjust.brightness + manual.brightness) * 80;
  const contrastVal = Math.max(
    -0.8,
    Math.min(0.9, preset.adjust.contrast + manual.contrast),
  );
  const contrastFactor = (1 + contrastVal) ** 2;
  const satFactor = Math.max(0, 1 + preset.adjust.saturation + manual.saturation);
  const warmth = (preset.adjust.warmth + manual.warmth) * 34;
  const sepia = preset.sepia ?? 0;
  const fade = (preset.fade ?? 0) * 255;
  const isGray = preset.grayscale === true;

  const out = new Uint8Array(src.data.length);
  const d = src.data;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    if (brightness !== 0) {
      r += brightness;
      g += brightness;
      b += brightness;
    }

    if (contrastFactor !== 1) {
      r = (r - 128) * contrastFactor + 128;
      g = (g - 128) * contrastFactor + 128;
      b = (b - 128) * contrastFactor + 128;
    }

    if (warmth !== 0) {
      r += warmth;
      b -= warmth;
    }

    if (isGray) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum;
      g = lum;
      b = lum;
    } else if (satFactor !== 1) {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum + (r - lum) * satFactor;
      g = lum + (g - lum) * satFactor;
      b = lum + (b - lum) * satFactor;
    }

    if (sepia > 0) {
      const sr = r * 0.393 + g * 0.769 + b * 0.189;
      const sg = r * 0.349 + g * 0.686 + b * 0.168;
      const sb = r * 0.272 + g * 0.534 + b * 0.131;
      r = r + (sr - r) * sepia;
      g = g + (sg - g) * sepia;
      b = b + (sb - b) * sepia;
    }

    if (fade > 0) {
      r = r + fade * (1 - r / 255);
      g = g + fade * (1 - g / 255);
      b = b + fade * (1 - b / 255);
    }

    out[i] = clampByte(r);
    out[i + 1] = clampByte(g);
    out[i + 2] = clampByte(b);
    out[i + 3] = 255;
  }

  return out;
}

export function renderFilterDataUri(
  src: DecodedBuffer,
  presetKey: FilterPresetKey,
  manual: Adjustments,
  quality = 78,
): string {
  const rgba = applyPixels(src, presetKey, manual);
  const encoded = jpeg.encode(
    { data: rgba, width: src.width, height: src.height },
    quality,
  );
  return `data:image/jpeg;base64,${bytesToBase64(encoded.data)}`;
}

export async function renderFilterToFile(
  uri: string,
  width: number,
  height: number,
  presetKey: FilterPresetKey,
  manual: Adjustments,
): Promise<{ uri: string; width: number; height: number }> {
  const buf = await decodeResizedJpeg(uri, width, height, 1440);
  const rgba = applyPixels(buf, presetKey, manual);
  const encoded = jpeg.encode({ data: rgba, width: buf.width, height: buf.height }, 92);
  const outUri = `${FileSystem.cacheDirectory}memoir_edit_${Date.now()}.jpg`;
  await FileSystem.writeAsStringAsync(outUri, bytesToBase64(encoded.data), {
    encoding: FileSystem.EncodingType.Base64,
  });
  return { uri: outUri, width: buf.width, height: buf.height };
}
