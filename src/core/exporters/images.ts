import { ColormapName, ProcessedScan, Vk4Scan } from '../../types/vk4';
import { getColormapLut, sampleColormap } from '../colormaps';

function rgbaBufferToPngBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Promise<Blob> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(img, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Unable to acquire 2D canvas context'));
      return;
    }
    const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(img, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas toBlob failed'));
    }, 'image/png');
  });
}

export function exportRgbPng(
  rgb: Uint8Array,
  width: number,
  height: number
): Promise<Blob> {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const i3 = i * 3;
    const i4 = i * 4;
    rgba[i4] = rgb[i3];
    rgba[i4 + 1] = rgb[i3 + 1];
    rgba[i4 + 2] = rgb[i3 + 2];
    rgba[i4 + 3] = 255;
  }
  return rgbaBufferToPngBlob(rgba, width, height);
}

export function exportLaserPng(
  light: Uint16Array,
  width: number,
  height: number
): Promise<Blob> {
  let min = 65535;
  let max = 0;
  for (let i = 0; i < light.length; i++) {
    if (light[i] < min) min = light[i];
    if (light[i] > max) max = light[i];
  }
  const span = Math.max(1, max - min);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < light.length; i++) {
    const g = Math.round(((light[i] - min) / span) * 255);
    const i4 = i * 4;
    rgba[i4] = g;
    rgba[i4 + 1] = g;
    rgba[i4 + 2] = g;
    rgba[i4 + 3] = 255;
  }
  return rgbaBufferToPngBlob(rgba, width, height);
}

export function exportHeightPng(
  processed: ProcessedScan,
  colormap: ColormapName,
  nativeLut?: Uint8Array | null
): Promise<Blob> {
  const { width, height, z, stats } = processed;
  const lut = getColormapLut(colormap, nativeLut);
  const span = stats.sz > 1e-12 ? stats.sz : 1;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const c: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < z.length; i++) {
    const i4 = i * 4;
    const zv = z[i];
    if (!Number.isFinite(zv)) {
      rgba[i4] = 15;
      rgba[i4 + 1] = 23;
      rgba[i4 + 2] = 42;
      rgba[i4 + 3] = 255;
      continue;
    }
    sampleColormap(lut, (zv - stats.min) / span, c);
    rgba[i4] = c[0];
    rgba[i4 + 1] = c[1];
    rgba[i4 + 2] = c[2];
    rgba[i4 + 3] = 255;
  }
  return rgbaBufferToPngBlob(rgba, width, height);
}

/**
 * Pure TypeScript uncompressed baseline TIFF writer supporting:
 * - 16-bit unsigned integer grayscale (scaled across min..max)
 * - 32-bit IEEE 754 float grayscale (exact physical height in active unit!)
 */
export function exportHeightTiff(
  processed: ProcessedScan,
  bitDepth: 16 | 32
): Blob {
  const { width, height, z, stats } = processed;
  const pixelCount = width * height;
  const bytesPerSample = bitDepth === 16 ? 2 : 4;
  const imageByteLength = pixelCount * bytesPerSample;

  // Layout: 8-byte header | pixel data | IFD (10 entries * 12 + 2 + 4 = 126 bytes)
  const numTags = 10;
  const pixelOffset = 8;
  const ifdOffset = pixelOffset + imageByteLength;
  const totalBytes = ifdOffset + 2 + numTags * 12 + 4;

  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);

  // TIFF Header: Little Endian ("II"), Magic 42, First IFD offset
  view.setUint8(0, 0x49);
  view.setUint8(1, 0x49);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdOffset, true);

  // Write pixel payload
  if (bitDepth === 16) {
    const span = stats.sz > 1e-12 ? stats.sz : 1;
    for (let i = 0; i < pixelCount; i++) {
      const zv = z[i];
      const u16 = Number.isFinite(zv)
        ? Math.min(65535, Math.max(0, Math.round(((zv - stats.min) / span) * 65535)))
        : 0;
      view.setUint16(pixelOffset + i * 2, u16, true);
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      view.setFloat32(pixelOffset + i * 4, z[i], true);
    }
  }

  // Write IFD
  view.setUint16(ifdOffset, numTags, true);
  let tagPos = ifdOffset + 2;
  const writeTag = (tag: number, type: number, count: number, value: number) => {
    view.setUint16(tagPos, tag, true);
    view.setUint16(tagPos + 2, type, true);
    view.setUint32(tagPos + 4, count, true);
    view.setUint32(tagPos + 8, value, true);
    tagPos += 12;
  };

  // Tags MUST be sorted ascending by tag ID per TIFF 6.0 spec
  writeTag(256, 4, 1, width); // ImageWidth (LONG)
  writeTag(257, 4, 1, height); // ImageLength (LONG)
  writeTag(258, 3, 1, bitDepth); // BitsPerSample (SHORT)
  writeTag(259, 3, 1, 1); // Compression = 1 (None)
  writeTag(262, 3, 1, 1); // PhotometricInterpretation = 1 (BlackIsZero)
  writeTag(273, 4, 1, pixelOffset); // StripOffsets (LONG)
  writeTag(277, 3, 1, 1); // SamplesPerPixel (SHORT)
  writeTag(278, 4, 1, height); // RowsPerStrip (LONG)
  writeTag(279, 4, 1, imageByteLength); // StripByteCounts (LONG)
  writeTag(339, 3, 1, bitDepth === 32 ? 3 : 1); // SampleFormat: 3=IEEEFloat, 1=UInt

  // Next IFD offset = 0
  view.setUint32(tagPos, 0, true);

  return new Blob([buf], { type: 'image/tiff' });
}

export function exportMetadataJson(
  scan: Vk4Scan,
  processed: ProcessedScan
): Blob {
  const payload = {
    source: scan.metadata,
    processed: {
      width: processed.width,
      height: processed.height,
      xStep: processed.xStep,
      yStep: processed.yStep,
      unit: processed.unit,
      stride: processed.stride,
      sourceRoi: processed.sourceRoi,
      stats: processed.stats,
    },
  };
  return new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
}
