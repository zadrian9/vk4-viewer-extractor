import { strToU8, zipSync, zlibSync } from 'fflate';
import {
  ColormapName,
  DisplayRangeConfig,
  ProcessedScan,
  TexturedMeshExportOptions,
} from '../../types/vk4';
import { getColormapLut, sampleColormap } from '../colormaps';
import { computeDisplayRange } from '../processing';
import { downsampleProcessedForStl } from './stl';

// Minimal pure-TS PNG encoder fallback (used when Canvas is unavailable, e.g. Node/Worker tests)
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return out;
}

function encodeRgbaToPngFallback(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let r = 0; r < height; r++) {
    const rowStart = r * (1 + width * 4);
    raw[rowStart] = 0; // filter type None
    raw.set(rgba.subarray(r * width * 4, (r + 1) * width * 4), rowStart + 1);
  }
  const compressed = zlibSync(raw, { level: 4 });
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = makePngChunk('IHDR', ihdr);
  const c2 = makePngChunk('IDAT', compressed);
  const c3 = makePngChunk('IEND', new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let pos = 0;
  for (const part of [sig, c1, c2, c3]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

async function encodeTexturePng(
  processed: ProcessedScan,
  textureSource: 'rgb' | 'height',
  colormap: ColormapName,
  nativeLut?: Uint8Array | null,
  displayRangeConfig?: DisplayRangeConfig | null
): Promise<Uint8Array> {
  const { width, height, z, rgb, stats } = processed;
  const rgba = new Uint8ClampedArray(width * height * 4);
  const useRgb = textureSource === 'rgb' && rgb !== null;
  const lut = getColormapLut(colormap, nativeLut);
  const range = displayRangeConfig
    ? computeDisplayRange(z, stats, displayRangeConfig)
    : { min: stats.min, max: stats.max };
  const span = range.max - range.min > 1e-12 ? range.max - range.min : 1;
  const tmp: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < width * height; i++) {
    const i4 = i * 4;
    if (useRgb && rgb) {
      const i3 = i * 3;
      rgba[i4] = rgb[i3];
      rgba[i4 + 1] = rgb[i3 + 1];
      rgba[i4 + 2] = rgb[i3 + 2];
      rgba[i4 + 3] = 255;
    } else {
      const zv = z[i];
      if (!Number.isFinite(zv)) {
        rgba[i4] = 15;
        rgba[i4 + 1] = 23;
        rgba[i4 + 2] = 42;
        rgba[i4 + 3] = 255;
      } else {
        sampleColormap(lut, (zv - range.min) / span, tmp);
        rgba[i4] = tmp[0];
        rgba[i4 + 1] = tmp[1];
        rgba[i4 + 2] = tmp[2];
        rgba[i4 + 3] = 255;
      }
    }
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return new Uint8Array(await blob.arrayBuffer());
    }
  }

  return encodeRgbaToPngFallback(rgba, width, height);
}

function buildMeshBuffers(processed: ProcessedScan) {
  const { width, height, xStep, yStep, z, stats } = processed;
  const vertCount = width * height;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  const fallbackZ = Number.isFinite(stats.min) ? stats.min : 0;
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;

  for (let r = 0; r < height; r++) {
    const py = (height - 1 - r) * yStep;
    const vCoord = r / Math.max(1, height - 1);
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      const px = c * xStep;
      const pz = Number.isFinite(z[idx]) ? z[idx] : fallbackZ;
      positions[idx * 3] = px;
      positions[idx * 3 + 1] = py;
      positions[idx * 3 + 2] = pz;

      uvs[idx * 2] = c / Math.max(1, width - 1);
      uvs[idx * 2 + 1] = vCoord;

      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (pz < minZ) minZ = pz;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
      if (pz > maxZ) maxZ = pz;
    }
  }

  const indicesList: number[] = [];
  for (let r = 0; r < height - 1; r++) {
    const r0 = r * width;
    const r1 = (r + 1) * width;
    for (let c = 0; c < width - 1; c++) {
      const i00 = r0 + c;
      const i10 = r0 + c + 1;
      const i01 = r1 + c;
      const i11 = r1 + c + 1;
      const ok00 = Number.isFinite(z[i00]);
      const ok10 = Number.isFinite(z[i10]);
      const ok01 = Number.isFinite(z[i01]);
      const ok11 = Number.isFinite(z[i11]);
      if (ok00 && ok01 && ok10) indicesList.push(i00, i01, i10);
      if (ok10 && ok01 && ok11) indicesList.push(i10, i01, i11);
    }
  }

  // Accumulate area-weighted vertex normals
  for (let t = 0; t < indicesList.length; t += 3) {
    const ia = indicesList[t];
    const ib = indicesList[t + 1];
    const ic = indicesList[t + 2];
    const ax = positions[ia * 3],
      ay = positions[ia * 3 + 1],
      az = positions[ia * 3 + 2];
    const ux = positions[ib * 3] - ax,
      uy = positions[ib * 3 + 1] - ay,
      uz = positions[ib * 3 + 2] - az;
    const vx = positions[ic * 3] - ax,
      vy = positions[ic * 3 + 1] - ay,
      vz = positions[ic * 3 + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const idx of [ia, ib, ic]) {
      normals[idx * 3] += nx;
      normals[idx * 3 + 1] += ny;
      normals[idx * 3 + 2] += nz;
    }
  }

  for (let i = 0; i < vertCount; i++) {
    const nx = normals[i * 3];
    const ny = normals[i * 3 + 1];
    const nz = normals[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      normals[i * 3] = nx / len;
      normals[i * 3 + 1] = ny / len;
      normals[i * 3 + 2] = nz / len;
    } else {
      normals[i * 3 + 2] = 1;
    }
  }

  return {
    positions,
    normals,
    uvs,
    indicesList,
    vertCount,
    triangleCount: indicesList.length / 3,
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

export async function exportGlb(
  processed: ProcessedScan,
  options: TexturedMeshExportOptions,
  colormap: ColormapName,
  nativeLut?: Uint8Array | null,
  displayRangeConfig?: DisplayRangeConfig | null
): Promise<{ blob: Blob; triangleCount: number; outWidth: number; outHeight: number }> {
  const target = downsampleProcessedForStl(
    processed,
    options.downsample || 1,
    options.downsampleMethod || 'average'
  );
  const mesh = buildMeshBuffers(target);
  if (mesh.triangleCount === 0) {
    throw new Error('No valid triangles available for GLB export.');
  }

  const pngBytes = await encodeTexturePng(
    target,
    options.textureSource,
    colormap,
    nativeLut,
    options.matchViewportContrast ? displayRangeConfig : null
  );

  const useU32 = mesh.vertCount > 65535;
  const idxBytes = useU32
    ? new Uint8Array(new Uint32Array(mesh.indicesList).buffer)
    : new Uint8Array(new Uint16Array(mesh.indicesList).buffer);
  const posBytes = new Uint8Array(mesh.positions.buffer);
  const normBytes = new Uint8Array(mesh.normals.buffer);
  const uvBytes = new Uint8Array(mesh.uvs.buffer);

  const pad4 = (n: number) => (n + 3) & ~3;
  const posOff = 0;
  const normOff = pad4(posOff + posBytes.byteLength);
  const uvOff = pad4(normOff + normBytes.byteLength);
  const idxOff = pad4(uvOff + uvBytes.byteLength);
  const imgOff = pad4(idxOff + idxBytes.byteLength);
  const binTotal = pad4(imgOff + pngBytes.byteLength);

  const binBuf = new Uint8Array(binTotal);
  binBuf.set(posBytes, posOff);
  binBuf.set(normBytes, normOff);
  binBuf.set(uvBytes, uvOff);
  binBuf.set(idxBytes, idxOff);
  binBuf.set(pngBytes, imgOff);

  const gltf = {
    asset: { version: '2.0', generator: 'VK4 Viewer & Extractor' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'VK4_Surface' }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: 'ScanTexture',
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0.08,
          roughnessFactor: 0.65,
        },
      },
    ],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 4, mimeType: 'image/png' }],
    buffers: [{ byteLength: binTotal }],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: normOff, byteLength: normBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: uvOff, byteLength: uvBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: idxOff, byteLength: idxBytes.byteLength, target: 34963 },
      { buffer: 0, byteOffset: imgOff, byteLength: pngBytes.byteLength },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: mesh.vertCount,
        type: 'VEC3',
        min: mesh.min,
        max: mesh.max,
      },
      { bufferView: 1, componentType: 5126, count: mesh.vertCount, type: 'VEC3' },
      { buffer: 2, componentType: 5126, count: mesh.vertCount, type: 'VEC2' },
      {
        bufferView: 3,
        componentType: useU32 ? 5125 : 5123,
        count: mesh.indicesList.length,
        type: 'SCALAR',
      },
    ],
  };

  const jsonRaw = strToU8(JSON.stringify(gltf));
  const jsonLen = pad4(jsonRaw.byteLength);
  const totalGlbBytes = 12 + 8 + jsonLen + 8 + binTotal;

  const glb = new ArrayBuffer(totalGlbBytes);
  const glbBytes = new Uint8Array(glb);
  const view = new DataView(glb);

  // Header: 'glTF', version 2, total length
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalGlbBytes, true);

  // Chunk 0: JSON (0x4E4F534A)
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  glbBytes.set(jsonRaw, 20);
  for (let i = jsonRaw.byteLength; i < jsonLen; i++) glbBytes[20 + i] = 0x20;

  // Chunk 1: BIN (0x004E4942)
  const binHeaderPos = 20 + jsonLen;
  view.setUint32(binHeaderPos, binTotal, true);
  view.setUint32(binHeaderPos + 4, 0x004e4942, true);
  glbBytes.set(binBuf, binHeaderPos + 8);

  return {
    blob: new Blob([glb], { type: 'model/gltf-binary' }),
    triangleCount: mesh.triangleCount,
    outWidth: target.width,
    outHeight: target.height,
  };
}

export async function exportObjZip(
  processed: ProcessedScan,
  options: TexturedMeshExportOptions,
  colormap: ColormapName,
  nativeLut?: Uint8Array | null,
  baseName = 'vk4_surface',
  displayRangeConfig?: DisplayRangeConfig | null
): Promise<{ blob: Blob; triangleCount: number; outWidth: number; outHeight: number }> {
  const target = downsampleProcessedForStl(
    processed,
    options.downsample || 1,
    options.downsampleMethod || 'average'
  );
  const mesh = buildMeshBuffers(target);
  if (mesh.triangleCount === 0) {
    throw new Error('No valid triangles available for OBJ export.');
  }

  const pngBytes = await encodeTexturePng(
    target,
    options.textureSource,
    colormap,
    nativeLut,
    options.matchViewportContrast ? displayRangeConfig : null
  );

  const safeBase = baseName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const texName = `${safeBase}_tex.png`;
  const mtlName = `${safeBase}.mtl`;
  const objName = `${safeBase}.obj`;

  const mtlContent =
    `newmtl scan_mat\nKa 1.000 1.000 1.000\nKd 1.000 1.000 1.000\nd 1.0\nillum 1\nmap_Kd ${texName}\n`;

  const objChunks: Uint8Array[] = [
    strToU8(`# VK4 Viewer & Extractor OBJ (${target.unit})\nmtllib ${mtlName}\nusemtl scan_mat\n`),
  ];
  let cur = '';
  const flush = () => {
    if (cur.length > 0) {
      objChunks.push(strToU8(cur));
      cur = '';
    }
  };

  for (let i = 0; i < mesh.vertCount; i++) {
    cur += `v ${mesh.positions[i * 3].toFixed(5)} ${mesh.positions[i * 3 + 1].toFixed(5)} ${mesh.positions[i * 3 + 2].toFixed(5)}\n`;
    cur += `vt ${mesh.uvs[i * 2].toFixed(6)} ${(1 - mesh.uvs[i * 2 + 1]).toFixed(6)}\n`;
    if (cur.length > 48_000) flush();
  }
  for (let t = 0; t < mesh.indicesList.length; t += 3) {
    const a = mesh.indicesList[t] + 1;
    const b = mesh.indicesList[t + 1] + 1;
    const c = mesh.indicesList[t + 2] + 1;
    cur += `f ${a}/${a} ${b}/${b} ${c}/${c}\n`;
    if (cur.length > 48_000) flush();
  }
  flush();

  let objLen = 0;
  for (const ch of objChunks) objLen += ch.length;
  const objBytes = new Uint8Array(objLen);
  let pos = 0;
  for (const ch of objChunks) {
    objBytes.set(ch, pos);
    pos += ch.length;
  }

  const zipped = zipSync(
    {
      [objName]: objBytes,
      [mtlName]: strToU8(mtlContent),
      [texName]: pngBytes,
    },
    { level: 3 }
  );

  return {
    blob: new Blob([new Uint8Array(zipped)], { type: 'application/zip' }),
    triangleCount: mesh.triangleCount,
    outWidth: target.width,
    outHeight: target.height,
  };
}
