import { unzipSync } from 'fflate';
import { Vk4Metadata, Vk4Scan } from '../types/vk4';

const VK4_MAGIC = [0x56, 0x4b, 0x34, 0x5f]; // "VK4_"
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04"

interface Vk4Offsets {
  measConds: number;
  colorPeak: number;
  colorLight: number;
  light0: number;
  light1: number;
  light2: number;
  height0: number;
  height1: number;
  height2: number;
  stringData: number;
}

function matchesMagic(bytes: Uint8Array, magic: number[]): boolean {
  if (bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic[i]) return false;
  }
  return true;
}

function extractVk4PayloadFromZip(bytes: Uint8Array, fileName: string): { buffer: Uint8Array; sourceFormat: 'vk6' } {
  const entries = unzipSync(bytes);
  const entryNames = Object.keys(entries);

  // Prefer entries explicitly ending with .vk4 or named Vk4File, or inspect magic bytes
  const prioritized = [
    ...entryNames.filter((n) => n.toLowerCase().endsWith('.vk4') || n.toLowerCase().includes('vk4file')),
    ...entryNames,
  ];

  for (const name of prioritized) {
    const content = entries[name];
    if (content && matchesMagic(content, VK4_MAGIC)) {
      return { buffer: content, sourceFormat: 'vk6' };
    }
  }

  throw new Error(
    `Could not find an embedded VK4 payload inside "${fileName}". Entries found: ${entryNames.join(', ') || '(none)'}`
  );
}

function readOffsets(view: DataView): Vk4Offsets {
  if (view.byteLength < 84) {
    throw new Error('File is too small to contain a valid VK4 offset table.');
  }
  const u32 = (index: number) => view.getUint32(12 + index * 4, true);
  return {
    measConds: u32(0),
    colorPeak: u32(1),
    colorLight: u32(2),
    light0: u32(3),
    light1: u32(4),
    light2: u32(5),
    height0: u32(6),
    height1: u32(7),
    height2: u32(8),
    stringData: u32(16),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseMeasurementConditions(view: DataView, offset: number) {
  if (offset <= 0 || offset + 180 > view.byteLength) {
    return {
      capturedAt: 'Unknown',
      diffUtcMinutes: 0,
      zScanRangePm: 0,
      zPitchNm: 0,
      lensMag: 0,
      xLengthPerPixelPm: 1_000_000,
      yLengthPerPixelPm: 1_000_000,
      zLengthPerDigitPm: 100,
      calibrated: false,
    };
  }

  const size = view.getUint32(offset, true);
  const safeReadU32 = (rel: number) =>
    rel + 4 <= size && offset + rel + 4 <= view.byteLength
      ? view.getUint32(offset + rel, true)
      : 0;
  const safeReadI32 = (rel: number) =>
    rel + 4 <= size && offset + rel + 4 <= view.byteLength
      ? view.getInt32(offset + rel, true)
      : 0;

  const year = safeReadU32(4);
  const month = safeReadU32(8);
  const day = safeReadU32(12);
  const hour = safeReadU32(16);
  const minute = safeReadU32(20);
  const second = safeReadU32(24);
  const diffUtcMinutes = safeReadI32(28);

  const capturedAt =
    year > 1990 && month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? `${year}-${pad2(month)}-${pad2(day)} ${pad2(hour)}:${pad2(minute)}:${pad2(second)}`
      : 'Unknown';

  const zScanRangePm = safeReadU32(64);
  const zPitchNm = safeReadU32(68);
  const lensMagTimes10 = safeReadU32(96);
  let xLengthPerPixelPm = safeReadU32(168);
  let yLengthPerPixelPm = safeReadU32(172);
  let zLengthPerDigitPm = safeReadU32(176);

  let calibrated = true;
  if (xLengthPerPixelPm === 0 || yLengthPerPixelPm === 0 || zLengthPerDigitPm === 0) {
    calibrated = false;
    if (xLengthPerPixelPm === 0) xLengthPerPixelPm = 1_000_000;
    if (yLengthPerPixelPm === 0) yLengthPerPixelPm = 1_000_000;
    if (zLengthPerDigitPm === 0) zLengthPerDigitPm = 100;
  }

  return {
    capturedAt,
    diffUtcMinutes,
    zScanRangePm,
    zPitchNm,
    lensMag: lensMagTimes10 / 10,
    xLengthPerPixelPm,
    yLengthPerPixelPm,
    zLengthPerDigitPm,
    calibrated,
  };
}

function parseStringData(bytes: Uint8Array, view: DataView, offset: number): string[] {
  if (offset <= 0 || offset + 4 > bytes.length) return [];
  const decoder = new TextDecoder('utf-16le');
  const strings: string[] = [];
  let pos = offset;
  let guard = 0;

  while (pos + 4 <= bytes.length && guard < 16) {
    guard++;
    const charLen = view.getUint32(pos, true);
    pos += 4;
    const byteLen = charLen * 2;
    if (charLen === 0) {
      strings.push('');
      continue;
    }
    if (pos + byteLen > bytes.length || charLen > 4096) break;
    strings.push(decoder.decode(bytes.subarray(pos, pos + byteLen)).replace(/\0+$/, ''));
    pos += byteLen;
  }
  return strings;
}

function parseColorBlock(
  bytes: Uint8Array,
  view: DataView,
  offset: number
): { width: number; height: number; rgb: Uint8Array } | null {
  if (offset <= 0 || offset + 20 > bytes.length) return null;
  const width = view.getUint32(offset, true);
  const height = view.getUint32(offset + 4, true);
  const bpp = view.getUint32(offset + 8, true);
  const compression = view.getUint32(offset + 12, true);
  const dataLength = view.getUint32(offset + 16, true);

  if (width === 0 || height === 0 || compression !== 0) {
    return null;
  }
  const pixelCount = width * height;
  const expectedBytes = pixelCount * (bpp / 8);
  const dataOffset = offset + 20;
  if (dataOffset + Math.min(dataLength, expectedBytes) > bytes.length) {
    return null;
  }

  const rgb = new Uint8Array(pixelCount * 3);
  if (bpp === 24) {
    // VK4 stores color pixels as BGR -> swap to RGB
    for (let i = 0; i < pixelCount; i++) {
      const src = dataOffset + i * 3;
      const dst = i * 3;
      rgb[dst] = bytes[src + 2];
      rgb[dst + 1] = bytes[src + 1];
      rgb[dst + 2] = bytes[src];
    }
  } else if (bpp === 32) {
    for (let i = 0; i < pixelCount; i++) {
      const src = dataOffset + i * 4;
      const dst = i * 3;
      rgb[dst] = bytes[src + 2];
      rgb[dst + 1] = bytes[src + 1];
      rgb[dst + 2] = bytes[src];
    }
  } else {
    return null;
  }

  return { width, height, rgb };
}

interface ParsedScalarLayer {
  width: number;
  height: number;
  bpp: number;
  paletteMin: number;
  paletteMax: number;
  lutRgb: Uint8Array;
  dataOffset: number;
}

function parseScalarLayerHeader(
  bytes: Uint8Array,
  view: DataView,
  offset: number
): ParsedScalarLayer | null {
  if (offset <= 0 || offset + 796 > bytes.length) return null;
  const width = view.getUint32(offset, true);
  const height = view.getUint32(offset + 4, true);
  const bpp = view.getUint32(offset + 8, true);
  const compression = view.getUint32(offset + 12, true);
  const dataLength = view.getUint32(offset + 16, true);
  const paletteMin = view.getUint32(offset + 20, true);
  const paletteMax = view.getUint32(offset + 24, true);

  if (width === 0 || height === 0) return null;
  if (compression !== 0 && dataLength !== width * height * (bpp / 8)) {
    // Some VK4 files put an ASCII/metadata tag in compression field while data is still raw;
    // verify actual payload size fits before rejecting.
    const required = width * height * (bpp / 8);
    if (offset + 796 + required > bytes.length) {
      return null;
    }
  }

  const dataOffset = offset + 796;
  const requiredBytes = width * height * (bpp / 8);
  if (dataOffset + requiredBytes > bytes.length) return null;

  // 768-byte BGR LUT at offset + 28 .. offset + 796 -> convert to RGB
  const lutRgb = new Uint8Array(256 * 3);
  const lutStart = offset + 28;
  for (let i = 0; i < 256; i++) {
    const s = lutStart + i * 3;
    const d = i * 3;
    lutRgb[d] = bytes[s + 2];
    lutRgb[d + 1] = bytes[s + 1];
    lutRgb[d + 2] = bytes[s];
  }

  return {
    width,
    height,
    bpp,
    paletteMin,
    paletteMax,
    lutRgb,
    dataOffset,
  };
}

function readHeightArray(
  bytes: Uint8Array,
  view: DataView,
  layer: ParsedScalarLayer
): Uint32Array {
  const count = layer.width * layer.height;
  const out = new Uint32Array(count);
  const off = layer.dataOffset;

  if (layer.bpp === 32) {
    // Fast copy if 4-byte aligned on little-endian machine
    if ((bytes.byteOffset + off) % 4 === 0) {
      out.set(new Uint32Array(bytes.buffer, bytes.byteOffset + off, count));
    } else {
      for (let i = 0; i < count; i++) {
        out[i] = view.getUint32(off + i * 4, true);
      }
    }
  } else if (layer.bpp === 16) {
    for (let i = 0; i < count; i++) {
      out[i] = view.getUint16(off + i * 2, true);
    }
  } else if (layer.bpp === 8) {
    for (let i = 0; i < count; i++) {
      out[i] = bytes[off + i];
    }
  } else {
    throw new Error(`Unsupported height layer bit depth: ${layer.bpp} bpp`);
  }
  return out;
}

function readLightArray(
  bytes: Uint8Array,
  view: DataView,
  layer: ParsedScalarLayer
): Uint16Array {
  const count = layer.width * layer.height;
  const out = new Uint16Array(count);
  const off = layer.dataOffset;

  if (layer.bpp === 16) {
    if ((bytes.byteOffset + off) % 2 === 0) {
      out.set(new Uint16Array(bytes.buffer, bytes.byteOffset + off, count));
    } else {
      for (let i = 0; i < count; i++) {
        out[i] = view.getUint16(off + i * 2, true);
      }
    }
  } else if (layer.bpp === 8) {
    for (let i = 0; i < count; i++) {
      out[i] = bytes[off + i] * 257;
    }
  } else if (layer.bpp === 32) {
    for (let i = 0; i < count; i++) {
      out[i] = Math.min(65535, view.getUint32(off + i * 4, true));
    }
  }
  return out;
}

export function parseVkFile(
  buffer: ArrayBuffer,
  fileName: string,
  id?: string
): Vk4Scan {
  let bytes: Uint8Array = new Uint8Array(buffer);
  let sourceFormat: 'vk4' | 'vk6' = 'vk4';

  if (matchesMagic(bytes, ZIP_MAGIC)) {
    const extracted = extractVk4PayloadFromZip(bytes, fileName);
    bytes = new Uint8Array(extracted.buffer);
    sourceFormat = extracted.sourceFormat;
  }

  if (!matchesMagic(bytes, VK4_MAGIC)) {
    throw new Error(
      `Invalid file header for "${fileName}". Expected Keyence VK4 ("VK4_") or VK6 (ZIP container) file.`
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsets = readOffsets(view);
  const conds = parseMeasurementConditions(view, offsets.measConds);
  const strings = parseStringData(bytes, view, offsets.stringData);

  // Height layer (try height_0 -> height_1 -> height_2)
  const heightLayer =
    parseScalarLayerHeader(bytes, view, offsets.height0) ??
    parseScalarLayerHeader(bytes, view, offsets.height1) ??
    parseScalarLayerHeader(bytes, view, offsets.height2);

  if (!heightLayer) {
    throw new Error(`No readable height map layer found in "${fileName}".`);
  }

  const heightRaw = readHeightArray(bytes, view, heightLayer);

  // Light layer (try light_0 -> light_1 -> light_2)
  const lightLayer =
    parseScalarLayerHeader(bytes, view, offsets.light0) ??
    parseScalarLayerHeader(bytes, view, offsets.light1) ??
    parseScalarLayerHeader(bytes, view, offsets.light2);
  const lightRaw = lightLayer ? readLightArray(bytes, view, lightLayer) : null;

  // Color layers
  const colorPeak = parseColorBlock(bytes, view, offsets.colorPeak);
  const colorLight = parseColorBlock(bytes, view, offsets.colorLight);

  const metadata: Vk4Metadata = {
    fileName,
    sourceFormat,
    title: strings[0] || fileName.replace(/\.(vk4|vk6)$/i, ''),
    lensName: strings[1] || 'Unknown',
    capturedAt: conds.capturedAt,
    diffUtcMinutes: conds.diffUtcMinutes,
    width: heightLayer.width,
    height: heightLayer.height,
    xLengthPerPixelPm: conds.xLengthPerPixelPm,
    yLengthPerPixelPm: conds.yLengthPerPixelPm,
    zLengthPerDigitPm: conds.zLengthPerDigitPm,
    zScanRangePm: conds.zScanRangePm,
    zPitchNm: conds.zPitchNm,
    lensMag: conds.lensMag,
    calibrated: conds.calibrated,
    hasColorPeak: Boolean(colorPeak),
    hasColorLight: Boolean(colorLight),
    hasLight: Boolean(lightRaw),
    heightBpp: heightLayer.bpp,
    lightBpp: lightLayer ? lightLayer.bpp : 0,
    paletteMinRaw: heightLayer.paletteMin,
    paletteMaxRaw: heightLayer.paletteMax,
  };

  return {
    id: id ?? `${fileName}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    width: heightLayer.width,
    height: heightLayer.height,
    heightRaw,
    lightRaw,
    colorPeakRgb: colorPeak ? colorPeak.rgb : null,
    colorLightRgb: colorLight ? colorLight.rgb : null,
    nativeHeightLut: heightLayer.lutRgb,
    metadata,
  };
}

export function createDemoVk4Scan(): Vk4Scan {
  const width = 512;
  const height = 384;
  const count = width * height;
  const heightRaw = new Uint32Array(count);
  const lightRaw = new Uint16Array(count);
  const colorPeakRgb = new Uint8Array(count * 3);

  // Pitch: 1.5 um/px lateral, 100 pm/digit vertical (0.0001 um/digit)
  const xPm = 1_500_000;
  const yPm = 1_500_000;
  const zPm = 100;
  const baseDigit = 2_000_000; // 200 um baseline

  for (let r = 0; r < height; r++) {
    const ny = (r / height) * 2 - 1;
    for (let c = 0; c < width; c++) {
      const nx = (c / width) * 2 - 1;
      const idx = r * width + c;

      // Machined step + sinusoidal micro-channels + circular dimple + gentle 1.5° tilt
      const tilt = nx * 18 + ny * 10;
      const step = nx > 0.05 ? 45 : 0;
      const grooves = 12 * Math.sin(nx * 24) * Math.exp(-ny * ny * 1.2);
      const dist2 = (nx + 0.42) ** 2 + (ny - 0.15) ** 2;
      const pit = -32 * Math.exp(-dist2 / 0.028);
      const bumpDist2 = (nx - 0.48) ** 2 + (ny + 0.25) ** 2;
      const bump = 28 * Math.exp(-bumpDist2 / 0.02);

      const zUm = tilt + step + grooves + pit + bump;
      const digit = Math.max(1, Math.round(baseDigit + zUm / 0.0001));
      heightRaw[idx] = digit;

      // Synthetic laser reflectance correlated with slope
      const slopeSignal = Math.abs(Math.cos(nx * 24));
      const intensity = Math.round(
        22000 + 28000 * slopeSignal + (step > 0 ? 7000 : 0)
      );
      lightRaw[idx] = Math.min(65535, Math.max(0, intensity));

      // Synthetic brushed metal / copper optical RGB
      const metallic = 0.55 + 0.35 * slopeSignal;
      const isStep = nx > 0.05;
      colorPeakRgb[idx * 3] = Math.min(255, Math.round((isStep ? 205 : 150) * metallic));
      colorPeakRgb[idx * 3 + 1] = Math.min(255, Math.round((isStep ? 145 : 162) * metallic));
      colorPeakRgb[idx * 3 + 2] = Math.min(255, Math.round((isStep ? 105 : 175) * metallic));
    }
  }

  return {
    id: `demo-${Date.now()}`,
    width,
    height,
    heightRaw,
    lightRaw,
    colorPeakRgb,
    colorLightRgb: colorPeakRgb,
    nativeHeightLut: null,
    metadata: {
      fileName: 'Demo_MicroSurface.vk4',
      sourceFormat: 'demo',
      title: 'Demo Machined Step & Channels',
      lensName: 'Synthetic 20x Objective',
      capturedAt: '2026-12-03 12:00:00',
      diffUtcMinutes: 0,
      width,
      height,
      xLengthPerPixelPm: xPm,
      yLengthPerPixelPm: yPm,
      zLengthPerDigitPm: zPm,
      zScanRangePm: 180_000_000,
      zPitchNm: 1000,
      lensMag: 20,
      calibrated: true,
      hasColorPeak: true,
      hasColorLight: true,
      hasLight: true,
      heightBpp: 32,
      lightBpp: 16,
      paletteMinRaw: baseDigit - 400_000,
      paletteMaxRaw: baseDigit + 900_000,
    },
  };
}
