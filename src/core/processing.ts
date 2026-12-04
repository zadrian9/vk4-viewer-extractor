import {
  BearingCurveData,
  DisplayRangeConfig,
  GaussianFilterMode,
  PixelPoint,
  ProcessedScan,
  ProcessingSettings,
  ProfileLine,
  ProfileSample,
  RoiRect,
  SurfaceStats,
  UnitType,
  Vk4Scan,
  VolumeResult,
} from '../types/vk4';

export function createDefaultSettings(): ProcessingSettings {
  return {
    unit: 'um',
    zOrigin: 'min',
    zScale: 1,
    leveling: 'none',
    planeAsZero: false,
    threePoints: [],
    maskZeroHeights: true,
    spikeFilter: false,
    spikeThresholdSigma: 3.5,
    holeFill: false,
    holeFillIterations: 12,
    gaussianFilter: 'none',
    gaussianSigmaPx: 2.0,
    roi: null,
    stride: 1,
  };
}

export function unitMultiplierFromUm(unit: UnitType): number {
  switch (unit) {
    case 'nm':
      return 1000;
    case 'um':
      return 1;
    case 'mm':
      return 0.001;
  }
}

export function unitLabel(unit: UnitType): string {
  switch (unit) {
    case 'nm':
      return 'nm';
    case 'um':
      return 'µm';
    case 'mm':
      return 'mm';
  }
}

function quickMedian(arr: Float64Array, len: number): number {
  // Insertion sort on tiny 9-element neighborhood (zero allocations)
  for (let i = 1; i < len; i++) {
    const x = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] > x) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = x;
  }
  const mid = len >> 1;
  return len % 2 === 1 ? arr[mid] : 0.5 * (arr[mid - 1] + arr[mid]);
}

function applySpikeFilter(
  zUm: Float64Array,
  width: number,
  height: number,
  sigmaThreshold: number
): void {
  const copy = new Float64Array(zUm);
  const neigh = new Float64Array(9);
  const devs = new Float64Array(9);

  for (let r = 0; r < height; r++) {
    const r0 = Math.max(0, r - 1);
    const r1 = Math.min(height - 1, r + 1);
    for (let c = 0; c < width; c++) {
      const idx = r * width + c;
      const val = copy[idx];
      if (!Number.isFinite(val)) continue;

      const c0 = Math.max(0, c - 1);
      const c1 = Math.min(width - 1, c + 1);
      let count = 0;
      for (let rr = r0; rr <= r1; rr++) {
        const rowOff = rr * width;
        for (let cc = c0; cc <= c1; cc++) {
          const nv = copy[rowOff + cc];
          if (Number.isFinite(nv)) {
            neigh[count++] = nv;
          }
        }
      }

      if (count < 4) continue;
      const med = quickMedian(neigh, count);
      for (let k = 0; k < count; k++) {
        devs[k] = Math.abs(neigh[k] - med);
      }
      const mad = quickMedian(devs, count);
      const robustSigma = Math.max(mad * 1.4826, 1e-4);
      if (Math.abs(val - med) > sigmaThreshold * robustSigma) {
        zUm[idx] = Number.NaN;
      }
    }
  }
}

function applyHoleFill(
  zUm: Float64Array,
  width: number,
  height: number,
  maxIterations: number
): void {
  const buf = new Float64Array(zUm.length);
  const dr = [-1, -1, -1, 0, 0, 1, 1, 1];
  const dc = [-1, 0, 1, -1, 1, -1, 0, 1];

  for (let iter = 0; iter < maxIterations; iter++) {
    let remainingNan = false;
    let filledAny = false;
    buf.set(zUm);

    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        if (Number.isFinite(zUm[idx])) continue;

        let sum = 0;
        let cnt = 0;
        for (let k = 0; k < 8; k++) {
          const rr = r + dr[k];
          const cc = c + dc[k];
          if (rr >= 0 && rr < height && cc >= 0 && cc < width) {
            const nv = zUm[rr * width + cc];
            if (Number.isFinite(nv)) {
              sum += nv;
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          buf[idx] = sum / cnt;
          filledAny = true;
        } else {
          remainingNan = true;
        }
      }
    }

    zUm.set(buf);
    if (!remainingNan || !filledAny) break;
  }
}

function solve3x3(A: number[][], b: number[]): [number, number, number] | null {
  const M = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    if (Math.abs(M[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j < 4; j++) M[col][j] /= div;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j < 4; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

function fitLeastSquaresPlane(
  zUm: Float64Array,
  width: number,
  height: number,
  dxUm: number,
  dyUm: number
): [number, number, number] | null {
  const total = width * height;
  const sampleStep = total > 400_000 ? 2 : 1;

  let sxx = 0;
  let sxy = 0;
  let sx = 0;
  let syy = 0;
  let sy = 0;
  let n = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;

  for (let r = 0; r < height; r += sampleStep) {
    const y = (height - 1 - r) * dyUm;
    const rowOff = r * width;
    for (let c = 0; c < width; c += sampleStep) {
      const z = zUm[rowOff + c];
      if (!Number.isFinite(z)) continue;
      const x = c * dxUm;
      sxx += x * x;
      sxy += x * y;
      sx += x;
      syy += y * y;
      sy += y;
      sxz += x * z;
      syz += y * z;
      sz += z;
      n++;
    }
  }

  if (n < 3) return null;
  return solve3x3(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ],
    [sxz, syz, sz]
  );
}

function fitThreePointPlane(
  zUm: Float64Array,
  width: number,
  height: number,
  dxUm: number,
  dyUm: number,
  pts: PixelPoint[]
): [number, number, number] | null {
  if (pts.length < 3) return null;
  const coords: [number, number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const col = Math.min(width - 1, Math.max(0, Math.round(pts[i].col)));
    const row = Math.min(height - 1, Math.max(0, Math.round(pts[i].row)));
    const z = zUm[row * width + col];
    if (!Number.isFinite(z)) return null;
    coords.push([col * dxUm, (height - 1 - row) * dyUm, z]);
  }
  const [p0, p1, p2] = coords;
  return solve3x3(
    [
      [p0[0], p0[1], 1],
      [p1[0], p1[1], 1],
      [p2[0], p2[1], 1],
    ],
    [p0[2], p1[2], p2[2]]
  );
}

export function clampRoi(roi: RoiRect | null, width: number, height: number): RoiRect {
  if (!roi) {
    return { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
  }
  const x0 = Math.max(0, Math.min(width - 1, Math.round(Math.min(roi.x0, roi.x1))));
  const x1 = Math.max(x0, Math.min(width - 1, Math.round(Math.max(roi.x0, roi.x1))));
  const y0 = Math.max(0, Math.min(height - 1, Math.round(Math.min(roi.y0, roi.y1))));
  const y1 = Math.max(y0, Math.min(height - 1, Math.round(Math.max(roi.y0, roi.y1))));
  return { x0, y0, x1, y1 };
}

export function computeSurfaceStats(
  z: Float32Array,
  width = 0,
  height = 0,
  xStep = 1,
  yStep = 1
): SurfaceStats {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let validCount = 0;
  const totalCount = z.length;

  for (let i = 0; i < totalCount; i++) {
    const v = z[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    validCount++;
  }

  if (validCount === 0) {
    return {
      min: 0,
      max: 0,
      mean: 0,
      sz: 0,
      sa: 0,
      sq: 0,
      sp: 0,
      sv: 0,
      ssk: 0,
      sku: 0,
      sdr: 0,
      validCount: 0,
      totalCount,
    };
  }

  const mean = sum / validCount;
  let absDevSum = 0;
  let sqDevSum = 0;
  let cubeDevSum = 0;
  let quadDevSum = 0;
  for (let i = 0; i < totalCount; i++) {
    const v = z[i];
    if (!Number.isFinite(v)) continue;
    const d = v - mean;
    const d2 = d * d;
    absDevSum += Math.abs(d);
    sqDevSum += d2;
    cubeDevSum += d2 * d;
    quadDevSum += d2 * d2;
  }

  const sq = Math.sqrt(sqDevSum / validCount);
  const ssk = sq > 1e-12 ? cubeDevSum / validCount / (sq * sq * sq) : 0;
  const sku = sq > 1e-12 ? quadDevSum / validCount / (sq * sq * sq * sq) : 0;

  // ISO 25178 Sdr: developed interfacial area ratio (%)
  let sdr = 0;
  if (width >= 2 && height >= 2 && xStep > 0 && yStep > 0) {
    let area3d = 0;
    let areaProj = 0;
    const triProj = 0.5 * xStep * yStep;
    for (let r = 0; r < height - 1; r++) {
      const r0 = r * width;
      const r1 = (r + 1) * width;
      for (let c = 0; c < width - 1; c++) {
        const z00 = z[r0 + c];
        const z10 = z[r0 + c + 1];
        const z01 = z[r1 + c];
        const z11 = z[r1 + c + 1];
        if (Number.isFinite(z00) && Number.isFinite(z01) && Number.isFinite(z10)) {
          const dzx = (z10 - z00) * yStep;
          const dzy = (z01 - z00) * xStep;
          area3d += 0.5 * Math.hypot(dzx, dzy, xStep * yStep);
          areaProj += triProj;
        }
        if (Number.isFinite(z10) && Number.isFinite(z01) && Number.isFinite(z11)) {
          const dzx = (z11 - z01) * yStep;
          const dzy = (z11 - z10) * xStep;
          area3d += 0.5 * Math.hypot(dzx, dzy, xStep * yStep);
          areaProj += triProj;
        }
      }
    }
    if (areaProj > 0) {
      sdr = Math.max(0, ((area3d - areaProj) / areaProj) * 100);
    }
  }

  return {
    min,
    max,
    mean,
    sz: max - min,
    sa: absDevSum / validCount,
    sq,
    sp: max - mean,
    sv: mean - min,
    ssk,
    sku,
    sdr,
    validCount,
    totalCount,
  };
}

export function processScan(
  scan: Vk4Scan,
  settings: ProcessingSettings
): ProcessedScan {
  const { width, height, heightRaw, colorPeakRgb, lightRaw, metadata } = scan;
  const dxUm = metadata.xLengthPerPixelPm * 1e-6;
  const dyUm = metadata.yLengthPerPixelPm * 1e-6;
  const dzUm = metadata.zLengthPerDigitPm * 1e-6;

  // 1. Raw digits -> physical height in µm
  const zUm = new Float64Array(width * height);
  for (let i = 0; i < zUm.length; i++) {
    const raw = heightRaw[i];
    if (settings.maskZeroHeights && raw === 0) {
      zUm[i] = Number.NaN;
    } else {
      zUm[i] = raw * dzUm;
    }
  }

  // 2. Outlier / spike filter
  if (settings.spikeFilter) {
    applySpikeFilter(zUm, width, height, settings.spikeThresholdSigma || 3.5);
  }

  // 3. Hole fill
  if (settings.holeFill) {
    applyHoleFill(zUm, width, height, settings.holeFillIterations || 12);
  }

  // 4. Plane leveling
  let planeCoeffs: [number, number, number] | null = null;
  if (settings.leveling === 'plane') {
    planeCoeffs = fitLeastSquaresPlane(zUm, width, height, dxUm, dyUm);
  } else if (settings.leveling === 'three-point' && settings.threePoints.length >= 3) {
    planeCoeffs = fitThreePointPlane(zUm, width, height, dxUm, dyUm, settings.threePoints);
  }

  if (planeCoeffs) {
    const [a, b, c0] = planeCoeffs;
    for (let r = 0; r < height; r++) {
      const y = (height - 1 - r) * dyUm;
      const rowOff = r * width;
      for (let c = 0; c < width; c++) {
        const idx = rowOff + c;
        if (!Number.isFinite(zUm[idx])) continue;
        zUm[idx] -= a * (c * dxUm) + b * y + c0;
      }
    }
  }

  // 4b. Separable NaN-aware Gaussian S/L filter (Smooth / Roughness)
  if (settings.gaussianFilter && settings.gaussianFilter !== 'none') {
    applyGaussianFilter(
      zUm,
      width,
      height,
      settings.gaussianSigmaPx || 2.0,
      settings.gaussianFilter
    );
  }

  // 5. ROI crop & Stride downsampling
  const roi = clampRoi(settings.roi, width, height);
  const stride = Math.max(1, Math.min(16, Math.round(settings.stride || 1)));

  const outW = Math.max(1, Math.floor((roi.x1 - roi.x0) / stride) + 1);
  const outH = Math.max(1, Math.floor((roi.y1 - roi.y0) / stride) + 1);
  const outCount = outW * outH;

  const unitMult = unitMultiplierFromUm(settings.unit);
  const zOut = new Float32Array(outCount);
  const rgbOut = colorPeakRgb ? new Uint8Array(outCount * 3) : null;
  const lightOut = lightRaw ? new Uint16Array(outCount) : null;

  let minVal = Infinity;
  let sumVal = 0;
  let validCount = 0;

  for (let r = 0; r < outH; r++) {
    const srcR = roi.y0 + r * stride;
    for (let c = 0; c < outW; c++) {
      const srcC = roi.x0 + c * stride;
      const srcIdx = srcR * width + srcC;
      const dstIdx = r * outW + c;

      const vUm = zUm[srcIdx];
      if (Number.isFinite(vUm)) {
        const vUnit = vUm * unitMult;
        zOut[dstIdx] = vUnit;
        if (vUnit < minVal) minVal = vUnit;
        sumVal += vUnit;
        validCount++;
      } else {
        zOut[dstIdx] = Number.NaN;
      }

      if (rgbOut && colorPeakRgb) {
        const s3 = srcIdx * 3;
        const d3 = dstIdx * 3;
        rgbOut[d3] = colorPeakRgb[s3];
        rgbOut[d3 + 1] = colorPeakRgb[s3 + 1];
        rgbOut[d3 + 2] = colorPeakRgb[s3 + 2];
      }
      if (lightOut && lightRaw) {
        lightOut[dstIdx] = lightRaw[srcIdx];
      }
    }
  }

  // 6. Apply Z-origin & Z-scale
  const planeLeveled = planeCoeffs !== null;
  let offset = 0;
  if (planeLeveled && settings.planeAsZero) {
    // Keep the leveled datum plane strictly at Z = 0
    offset = 0;
  } else if (validCount > 0) {
    if (settings.zOrigin === 'min') offset = minVal;
    else if (settings.zOrigin === 'mean') offset = sumVal / validCount;
  }
  const zScale = Number.isFinite(settings.zScale) && settings.zScale !== 0 ? settings.zScale : 1;

  if (offset !== 0 || zScale !== 1) {
    for (let i = 0; i < outCount; i++) {
      if (Number.isFinite(zOut[i])) {
        zOut[i] = (zOut[i] - offset) * zScale;
      }
    }
  }

  const outXStep = dxUm * unitMult * stride;
  const outYStep = dyUm * unitMult * stride;
  const stats = computeSurfaceStats(zOut, outW, outH, outXStep, outYStep);
  const appliedTilt = planeCoeffs
    ? {
        xDeg: Math.atan(planeCoeffs[0]) * (180 / Math.PI),
        yDeg: Math.atan(planeCoeffs[1]) * (180 / Math.PI),
      }
    : null;
  const histogram = computeHistogram(zOut, stats, 48);

  return {
    width: outW,
    height: outH,
    xStep: outXStep,
    yStep: outYStep,
    unit: settings.unit,
    z: zOut,
    rgb: rgbOut,
    light: lightOut,
    stats,
    appliedTilt,
    histogram,
    sourceRoi: roi,
    stride,
  };
}

function applyGaussianFilter(
  zUm: Float64Array,
  width: number,
  height: number,
  sigmaPx: number,
  mode: GaussianFilterMode
): void {
  if (mode === 'none') return;
  const sigma = Math.max(0.4, Math.min(12, sigmaPx));
  const radius = Math.min(20, Math.max(1, Math.ceil(sigma * 3)));
  const kernel = new Float64Array(radius * 2 + 1);
  const inv2s2 = 1 / (2 * sigma * sigma);
  for (let k = -radius; k <= radius; k++) {
    kernel[k + radius] = Math.exp(-(k * k) * inv2s2);
  }

  const temp = new Float64Array(width * height);
  // Horizontal pass
  for (let r = 0; r < height; r++) {
    const rowOff = r * width;
    for (let c = 0; c < width; c++) {
      let wSum = 0;
      let vSum = 0;
      const c0 = Math.max(0, c - radius);
      const c1 = Math.min(width - 1, c + radius);
      for (let cc = c0; cc <= c1; cc++) {
        const v = zUm[rowOff + cc];
        if (!Number.isFinite(v)) continue;
        const w = kernel[cc - c + radius];
        wSum += w;
        vSum += w * v;
      }
      temp[rowOff + c] = wSum > 0 ? vSum / wSum : Number.NaN;
    }
  }

  // Vertical pass
  const blurred = new Float64Array(width * height);
  for (let r = 0; r < height; r++) {
    const r0 = Math.max(0, r - radius);
    const r1 = Math.min(height - 1, r + radius);
    for (let c = 0; c < width; c++) {
      let wSum = 0;
      let vSum = 0;
      for (let rr = r0; rr <= r1; rr++) {
        const v = temp[rr * width + c];
        if (!Number.isFinite(v)) continue;
        const w = kernel[rr - r + radius];
        wSum += w;
        vSum += w * v;
      }
      blurred[r * width + c] = wSum > 0 ? vSum / wSum : Number.NaN;
    }
  }

  for (let i = 0; i < zUm.length; i++) {
    if (!Number.isFinite(zUm[i]) || !Number.isFinite(blurred[i])) continue;
    zUm[i] = mode === 'lowpass' ? blurred[i] : zUm[i] - blurred[i];
  }
}

function computeHistogram(
  z: Float32Array,
  stats: SurfaceStats,
  bins = 48
): number[] {
  const counts = new Array<number>(bins).fill(0);
  if (stats.validCount === 0 || stats.sz <= 1e-12) return counts;

  const span = stats.sz;
  for (let i = 0; i < z.length; i++) {
    const v = z[i];
    if (!Number.isFinite(v)) continue;
    const idx = Math.min(
      bins - 1,
      Math.max(0, Math.floor(((v - stats.min) / span) * bins))
    );
    counts[idx]++;
  }
  const maxBin = Math.max(1, ...counts);
  return counts.map((c) => c / maxBin);
}

export function sampleProfileLine(
  processed: ProcessedScan,
  line: ProfileLine,
  numSamples = 256
): ProfileSample[] {
  const { width, height, xStep, yStep, z } = processed;
  const dx = (line.end.col - line.start.col) * xStep;
  const dy = (line.end.row - line.start.row) * yStep;
  const totalDist = Math.hypot(dx, dy);

  const samples: ProfileSample[] = [];
  for (let i = 0; i < numSamples; i++) {
    const t = numSamples > 1 ? i / (numSamples - 1) : 0;
    const colF = line.start.col + (line.end.col - line.start.col) * t;
    const rowF = line.start.row + (line.end.row - line.start.row) * t;
    const col = Math.min(width - 1, Math.max(0, Math.round(colF)));
    const row = Math.min(height - 1, Math.max(0, Math.round(rowF)));
    samples.push({
      dist: totalDist * t,
      z: z[row * width + col],
      col,
      row,
    });
  }
  return samples;
}

export function computeDisplayRange(
  z: Float32Array,
  stats: SurfaceStats,
  rangeOrClamp: DisplayRangeConfig | boolean
): { min: number; max: number } {
  const minPct =
    typeof rangeOrClamp === 'boolean'
      ? rangeOrClamp
        ? 2
        : 0
      : Math.max(0, Math.min(99, rangeOrClamp.minPct));
  const maxPct =
    typeof rangeOrClamp === 'boolean'
      ? rangeOrClamp
        ? 98
        : 100
      : Math.max(minPct + 0.5, Math.min(100, rangeOrClamp.maxPct));

  if ((minPct <= 0 && maxPct >= 100) || stats.validCount < 16) {
    return { min: stats.min, max: stats.max };
  }
  const step = Math.max(1, Math.floor(z.length / 16384));
  const vals: number[] = [];
  for (let i = 0; i < z.length; i += step) {
    const v = z[i];
    if (Number.isFinite(v)) vals.push(v);
  }
  if (vals.length < 16) {
    return { min: stats.min, max: stats.max };
  }
  vals.sort((a, b) => a - b);
  const pMin = vals[Math.floor((vals.length - 1) * (minPct / 100))];
  const pMax = vals[Math.min(vals.length - 1, Math.floor((vals.length - 1) * (maxPct / 100)))];
  if (!Number.isFinite(pMin) || !Number.isFinite(pMax) || pMax <= pMin) {
    return { min: stats.min, max: stats.max };
  }
  return { min: pMin, max: pMax };
}

export function computeBearingCurve(
  z: Float32Array,
  stats: SurfaceStats
): BearingCurveData {
  const step = Math.max(1, Math.floor(z.length / 32768));
  const vals: number[] = [];
  for (let i = 0; i < z.length; i += step) {
    const v = z[i];
    if (Number.isFinite(v)) vals.push(v);
  }
  if (vals.length === 0) {
    return {
      points: Array.from({ length: 51 }, (_, i) => ({ mrPct: i * 2, height: 0 })),
      smr10: 0,
      smr50: 0,
      smr90: 0,
      skCore: 0,
    };
  }
  // Sort descending (0% = highest peak, 100% = deepest pit)
  vals.sort((a, b) => b - a);
  const n = vals.length;
  const atPct = (pct: number) => vals[Math.min(n - 1, Math.max(0, Math.round((pct / 100) * (n - 1))))];

  const points: { mrPct: number; height: number }[] = [];
  for (let i = 0; i <= 50; i++) {
    const mrPct = i * 2;
    points.push({ mrPct, height: atPct(mrPct) });
  }
  const smr10 = atPct(10);
  const smr50 = atPct(50);
  const smr90 = atPct(90);
  return {
    points,
    smr10,
    smr50,
    smr90,
    skCore: Number.isFinite(smr10) && Number.isFinite(smr90) ? smr10 - smr90 : stats.sz,
  };
}

function pointInPolygon(col: number, row: number, poly: PixelPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].col;
    const yi = poly[i].row;
    const xj = poly[j].col;
    const yj = poly[j].row;
    const intersect =
      yi > row !== yj > row &&
      col < ((xj - xi) * (row - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function computeEnclosedVolume(
  processed: ProcessedScan,
  polygon: PixelPoint[],
  datumMode: 'zero' | 'mean'
): VolumeResult {
  if (polygon.length < 3) {
    return {
      projectedArea: 0,
      positiveVol: 0,
      negativeVol: 0,
      netVol: 0,
      pixelCount: 0,
      meanZ: 0,
      datumZ: 0,
    };
  }

  const { width, height, xStep, yStep, z } = processed;
  let minC = width - 1,
    maxC = 0,
    minR = height - 1,
    maxR = 0;
  for (const p of polygon) {
    if (p.col < minC) minC = Math.max(0, Math.floor(p.col));
    if (p.col > maxC) maxC = Math.min(width - 1, Math.ceil(p.col));
    if (p.row < minR) minR = Math.max(0, Math.floor(p.row));
    if (p.row > maxR) maxR = Math.min(height - 1, Math.ceil(p.row));
  }

  const vals: number[] = [];
  let sumZ = 0;
  for (let r = minR; r <= maxR; r++) {
    const rowOff = r * width;
    for (let c = minC; c <= maxC; c++) {
      if (!pointInPolygon(c + 0.5, r + 0.5, polygon)) continue;
      const zv = z[rowOff + c];
      if (!Number.isFinite(zv)) continue;
      vals.push(zv);
      sumZ += zv;
    }
  }

  if (vals.length === 0) {
    return {
      projectedArea: 0,
      positiveVol: 0,
      negativeVol: 0,
      netVol: 0,
      pixelCount: 0,
      meanZ: 0,
      datumZ: 0,
    };
  }

  const meanZ = sumZ / vals.length;
  const datumZ = datumMode === 'mean' ? meanZ : 0;
  const cellArea = xStep * yStep;

  let positiveVol = 0;
  let negativeVol = 0;
  for (const zv of vals) {
    const diff = zv - datumZ;
    if (diff >= 0) positiveVol += diff * cellArea;
    else negativeVol += -diff * cellArea;
  }

  return {
    projectedArea: vals.length * cellArea,
    positiveVol,
    negativeVol,
    netVol: positiveVol - negativeVol,
    pixelCount: vals.length,
    meanZ,
    datumZ,
  };
}
