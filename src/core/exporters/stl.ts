import { zipSync, strToU8 } from 'fflate';
import { ExportFormat, ExportOptions, ProcessedScan, StlExportOptions } from '../../types/vk4';
import { computeSurfaceStats } from '../processing';

const TEXT_CHUNK_THRESHOLD = 48_000;

function computeNormal(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number
): [number, number, number] {
  const ux = bx - ax;
  const uy = by - ay;
  const uz = bz - az;
  const vx = cx - ax;
  const vy = cy - ay;
  const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len > 1e-12) {
    nx /= len;
    ny /= len;
    nz /= len;
  } else {
    nx = 0;
    ny = 0;
    nz = 1;
  }
  return [nx, ny, nz];
}

export function getStlTargetDimensions(
  width: number,
  height: number,
  downsample: number
): { outW: number; outH: number; factor: number } {
  const factor = Math.max(1, Math.min(16, Math.round(downsample || 1)));
  if (factor <= 1 || width < 4 || height < 4) {
    return { outW: width, outH: height, factor: 1 };
  }
  const outW = Math.max(2, Math.floor((width - 1) / factor) + 1);
  const outH = Math.max(2, Math.floor((height - 1) / factor) + 1);
  return { outW, outH, factor };
}

export function downsampleProcessedForStl(
  processed: ProcessedScan,
  downsample: number,
  method: 'average' | 'subsample' = 'average'
): ProcessedScan {
  const { width, height, xStep, yStep, z } = processed;
  const { outW, outH, factor } = getStlTargetDimensions(width, height, downsample);
  if (factor <= 1 || (outW === width && outH === height)) {
    return processed;
  }

  const zOut = new Float32Array(outW * outH);
  const rgbOut = processed.rgb ? new Uint8Array(outW * outH * 3) : null;
  const radius = Math.floor(factor / 2);

  for (let r = 0; r < outH; r++) {
    const srcR = Math.min(height - 1, Math.round((r * (height - 1)) / (outH - 1)));
    for (let c = 0; c < outW; c++) {
      const srcC = Math.min(width - 1, Math.round((c * (width - 1)) / (outW - 1)));
      const dstIdx = r * outW + c;
      const srcIdx = srcR * width + srcC;

      if (rgbOut && processed.rgb) {
        rgbOut[dstIdx * 3] = processed.rgb[srcIdx * 3];
        rgbOut[dstIdx * 3 + 1] = processed.rgb[srcIdx * 3 + 1];
        rgbOut[dstIdx * 3 + 2] = processed.rgb[srcIdx * 3 + 2];
      }

      if (method === 'subsample' || radius === 0) {
        zOut[dstIdx] = z[srcIdx];
      } else {
        const r0 = Math.max(0, srcR - radius);
        const r1 = Math.min(height - 1, srcR + radius);
        const c0 = Math.max(0, srcC - radius);
        const c1 = Math.min(width - 1, srcC + radius);
        let sum = 0;
        let cnt = 0;
        for (let rr = r0; rr <= r1; rr++) {
          const rowOff = rr * width;
          for (let cc = c0; cc <= c1; cc++) {
            const zv = z[rowOff + cc];
            if (Number.isFinite(zv)) {
              sum += zv;
              cnt++;
            }
          }
        }
        zOut[dstIdx] = cnt > 0 ? sum / cnt : Number.NaN;
      }
    }
  }

  const totalX = (width - 1) * xStep;
  const totalY = (height - 1) * yStep;

  return {
    ...processed,
    width: outW,
    height: outH,
    xStep: totalX / (outW - 1),
    yStep: totalY / (outH - 1),
    z: zOut,
    rgb: rgbOut,
    light: null,
    stats: computeSurfaceStats(zOut),
  };
}

export function countStlTriangles(
  processed: ProcessedScan,
  solid: boolean,
  downsample = 1
): number {
  const { width, height, z } = processed;
  const { outW, outH, factor } = getStlTargetDimensions(width, height, downsample);
  if (outW < 2 || outH < 2) return 0;

  if (solid) {
    const topTris = 2 * (outW - 1) * (outH - 1);
    const perimeterSegments = 2 * (outW - 1) + 2 * (outH - 1);
    const wallTris = 2 * perimeterSegments;
    const bottomTris = perimeterSegments;
    return topTris + wallTris + bottomTris;
  }

  if (factor > 1) {
    // Fast exact upper-bound / valid ratio estimate for downsampled open surface
    const ratio = processed.stats.totalCount > 0
      ? processed.stats.validCount / processed.stats.totalCount
      : 1;
    return Math.round(2 * (outW - 1) * (outH - 1) * ratio);
  }

  let tris = 0;
  for (let r = 0; r < height - 1; r++) {
    const r0 = r * width;
    const r1 = (r + 1) * width;
    for (let c = 0; c < width - 1; c++) {
      const z00 = Number.isFinite(z[r0 + c]);
      const z10 = Number.isFinite(z[r0 + c + 1]);
      const z01 = Number.isFinite(z[r1 + c]);
      const z11 = Number.isFinite(z[r1 + c + 1]);
      if (z00 && z01 && z10) tris++;
      if (z10 && z01 && z11) tris++;
    }
  }
  return tris;
}

export function exportStl(
  processed: ProcessedScan,
  options: StlExportOptions,
  baseFileName = 'vk4_surface'
): {
  blob: Blob;
  ext: 'stl' | 'stl.zip';
  triangleCount: number;
  outWidth: number;
  outHeight: number;
} {
  const target = downsampleProcessedForStl(
    processed,
    options.downsample || 1,
    options.downsampleMethod || 'average'
  );
  const { width, height, xStep, yStep, z, stats } = target;
  if (width < 2 || height < 2) {
    throw new Error('Scan needs at least 2×2 pixels to generate an STL mesh.');
  }

  const triangleCount = countStlTriangles(target, options.solid, 1);
  if (triangleCount === 0) {
    throw new Error('No valid triangles available to export (all heights masked).');
  }

  // For watertight solid, replace any NaN pixels with stats.min so the shell stays closed
  const zSafe = new Float32Array(z.length);
  const fallbackZ = Number.isFinite(stats.min) ? stats.min : 0;
  for (let i = 0; i < z.length; i++) {
    zSafe[i] = Number.isFinite(z[i]) ? z[i] : fallbackZ;
  }

  const baseThick = Math.max(0.0001, Math.abs(options.baseThickness || 1));
  const zBase = fallbackZ - baseThick;

  let binBuffer: ArrayBuffer | null = null;
  let binView: DataView | null = null;
  let binOffset = 84;

  const asciiChunks: string[] = [];
  let asciiCur = '';

  if (options.binary) {
    binBuffer = new ArrayBuffer(84 + triangleCount * 50);
    binView = new DataView(binBuffer);
    const headerMsg = `VK4 Viewer & Extractor STL (${target.unit})`;
    for (let i = 0; i < headerMsg.length && i < 80; i++) {
      binView.setUint8(i, headerMsg.charCodeAt(i));
    }
    binView.setUint32(80, triangleCount, true);
  } else {
    asciiCur = 'solid vk4_surface\n';
  }

  const emitTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number
  ) => {
    const [nx, ny, nz] = computeNormal(ax, ay, az, bx, by, bz, cx, cy, cz);
    if (binView) {
      binView.setFloat32(binOffset, nx, true);
      binView.setFloat32(binOffset + 4, ny, true);
      binView.setFloat32(binOffset + 8, nz, true);
      binView.setFloat32(binOffset + 12, ax, true);
      binView.setFloat32(binOffset + 16, ay, true);
      binView.setFloat32(binOffset + 20, az, true);
      binView.setFloat32(binOffset + 24, bx, true);
      binView.setFloat32(binOffset + 28, by, true);
      binView.setFloat32(binOffset + 32, bz, true);
      binView.setFloat32(binOffset + 36, cx, true);
      binView.setFloat32(binOffset + 40, cy, true);
      binView.setFloat32(binOffset + 44, cz, true);
      binView.setUint16(binOffset + 48, 0, true);
      binOffset += 50;
    } else {
      asciiCur +=
        `facet normal ${nx.toExponential(6)} ${ny.toExponential(6)} ${nz.toExponential(6)}\n` +
        `  outer loop\n` +
        `    vertex ${ax.toFixed(5)} ${ay.toFixed(5)} ${az.toFixed(5)}\n` +
        `    vertex ${bx.toFixed(5)} ${by.toFixed(5)} ${bz.toFixed(5)}\n` +
        `    vertex ${cx.toFixed(5)} ${cy.toFixed(5)} ${cz.toFixed(5)}\n` +
        `  endloop\n` +
        `endfacet\n`;
      if (asciiCur.length >= TEXT_CHUNK_THRESHOLD) {
        asciiChunks.push(asciiCur);
        asciiCur = '';
      }
    }
  };

  const px = (c: number) => c * xStep;
  const py = (r: number) => (height - 1 - r) * yStep;

  // 1. Top Surface (+Z outward normal -> CCW when viewed from +Z)
  for (let r = 0; r < height - 1; r++) {
    const y0 = py(r);
    const y1 = py(r + 1);
    const r0 = r * width;
    const r1 = (r + 1) * width;

    for (let c = 0; c < width - 1; c++) {
      const x0 = px(c);
      const x1 = px(c + 1);

      const i00 = r0 + c;
      const i10 = r0 + c + 1;
      const i01 = r1 + c;
      const i11 = r1 + c + 1;

      if (options.solid) {
        const z00 = zSafe[i00];
        const z10 = zSafe[i10];
        const z01 = zSafe[i01];
        const z11 = zSafe[i11];
        emitTri(x0, y0, z00, x0, y1, z01, x1, y0, z10);
        emitTri(x1, y0, z10, x0, y1, z01, x1, y1, z11);
      } else {
        const z00 = z[i00];
        const z10 = z[i10];
        const z01 = z[i01];
        const z11 = z[i11];
        if (Number.isFinite(z00) && Number.isFinite(z01) && Number.isFinite(z10)) {
          emitTri(x0, y0, z00, x0, y1, z01, x1, y0, z10);
        }
        if (Number.isFinite(z10) && Number.isFinite(z01) && Number.isFinite(z11)) {
          emitTri(x1, y0, z10, x0, y1, z01, x1, y1, z11);
        }
      }
    }
  }

  // 2. Watertight Side Walls + Bottom Cap (Zero T-junctions!)
  if (options.solid) {
    const perimCols: number[] = [];
    const perimRows: number[] = [];

    for (let r = 0; r < height - 1; r++) {
      perimCols.push(0);
      perimRows.push(r);
    }
    for (let c = 0; c < width - 1; c++) {
      perimCols.push(c);
      perimRows.push(height - 1);
    }
    for (let r = height - 1; r > 0; r--) {
      perimCols.push(width - 1);
      perimRows.push(r);
    }
    for (let c = width - 1; c > 0; c--) {
      perimCols.push(c);
      perimRows.push(0);
    }

    const centerX = ((width - 1) * xStep) * 0.5;
    const centerY = ((height - 1) * yStep) * 0.5;
    const pLen = perimCols.length;

    for (let i = 0; i < pLen; i++) {
      const j = (i + 1) % pLen;
      const cA = perimCols[i];
      const rA = perimRows[i];
      const cB = perimCols[j];
      const rB = perimRows[j];

      const xA = px(cA);
      const yA = py(rA);
      const zA = zSafe[rA * width + cA];

      const xB = px(cB);
      const yB = py(rB);
      const zB = zSafe[rB * width + cB];

      emitTri(xA, yA, zA, xA, yA, zBase, xB, yB, zB);
      emitTri(xB, yB, zB, xA, yA, zBase, xB, yB, zBase);
      emitTri(centerX, centerY, zBase, xB, yB, zBase, xA, yA, zBase);
    }
  }

  if (options.compressZip) {
    const innerName = `${baseFileName.replace(/\.stl$/i, '')}.stl`;
    let rawBytes: Uint8Array;
    if (binBuffer) {
      rawBytes = new Uint8Array(binBuffer);
    } else {
      asciiCur += 'endsolid vk4_surface\n';
      asciiChunks.push(asciiCur);
      // Encode each chunk independently to avoid V8 max string length crashes
      const encodedChunks = asciiChunks.map((c) => strToU8(c));
      let totalLen = 0;
      for (const ec of encodedChunks) totalLen += ec.length;
      rawBytes = new Uint8Array(totalLen);
      let pos = 0;
      for (const ec of encodedChunks) {
        rawBytes.set(ec, pos);
        pos += ec.length;
      }
    }
    const zipped = zipSync({ [innerName]: rawBytes }, { level: 6 });
    return {
      blob: new Blob([new Uint8Array(zipped)], { type: 'application/zip' }),
      ext: 'stl.zip',
      triangleCount,
      outWidth: width,
      outHeight: height,
    };
  }

  if (binBuffer) {
    return {
      blob: new Blob([binBuffer], { type: 'application/octet-stream' }),
      ext: 'stl',
      triangleCount,
      outWidth: width,
      outHeight: height,
    };
  }

  asciiCur += 'endsolid vk4_surface\n';
  asciiChunks.push(asciiCur);
  return {
    blob: new Blob(asciiChunks, { type: 'text/plain;charset=utf-8' }),
    ext: 'stl',
    triangleCount,
    outWidth: width,
    outHeight: height,
  };
}

export function estimateExportSize(
  processed: ProcessedScan,
  format: ExportFormat,
  options: ExportOptions
): { countLabel: string; estimatedBytes: number; originalEstimatedBytes?: number } {
  const validCount = processed.stats.validCount;
  if (format === 'stl') {
    const origTris = countStlTriangles(processed, options.stl.solid, 1);
    const origBytes = options.stl.binary ? 84 + origTris * 50 : origTris * 240;
    const tris = countStlTriangles(processed, options.stl.solid, options.stl.downsample);
    const rawBytes = options.stl.binary ? 84 + tris * 50 : tris * 240;
    const estimatedBytes = options.stl.compressZip
      ? Math.round(rawBytes * (options.stl.binary ? 0.52 : 0.22))
      : rawBytes;
    return {
      countLabel: `${tris.toLocaleString()} triangles`,
      estimatedBytes,
      originalEstimatedBytes: origBytes,
    };
  }
  if (format === 'textured') {
    const { outW, outH } = getStlTargetDimensions(
      processed.width,
      processed.height,
      options.textured.downsample
    );
    const tris = 2 * (outW - 1) * (outH - 1);
    const verts = outW * outH;
    const geomBytes = verts * 32 + tris * 12; // pos(12)+norm(12)+uv(8)+indices(12)
    const texBytes = verts * 1.5;
    return {
      countLabel: `${tris.toLocaleString()} tris (${outW}×${outH})`,
      estimatedBytes: Math.round(
        options.textured.format === 'glb' ? geomBytes + texBytes : geomBytes * 1.15
      ),
    };
  }
  if (format === 'ply') {
    const bytesPerPt = options.pointCloud.binary
      ? 12 + (options.pointCloud.includeRgb && processed.rgb ? 3 : 0) + (options.pointCloud.includeIntensity && processed.light ? 2 : 0)
      : 42;
    return {
      countLabel: `${validCount.toLocaleString()} points`,
      estimatedBytes: validCount * bytesPerPt,
    };
  }
  if (format === 'xyz') {
    const bytesPerPt = options.pointCloud.includeRgb && processed.rgb ? 38 : 26;
    return {
      countLabel: `${validCount.toLocaleString()} points`,
      estimatedBytes: validCount * bytesPerPt,
    };
  }
  if (format === 'csv') {
    if (options.csv.layout === 'matrix') {
      return {
        countLabel: `${processed.height} × ${processed.width} grid`,
        estimatedBytes: processed.width * processed.height * 10,
      };
    }
    const perRow = 28 + (options.csv.includeRgb ? 12 : 0) + (options.csv.includeIntensity ? 7 : 0);
    return {
      countLabel: `${validCount.toLocaleString()} rows`,
      estimatedBytes: validCount * perRow,
    };
  }
  return {
    countLabel: `${processed.width} × ${processed.height} px`,
    estimatedBytes: processed.width * processed.height * 4,
  };
}
