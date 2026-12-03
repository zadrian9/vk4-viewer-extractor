import { CsvExportOptions, ProcessedScan, Vk4Metadata } from '../../types/vk4';

const TEXT_CHUNK_THRESHOLD = 48_000;

export function exportCsv(
  processed: ProcessedScan,
  metadata: Vk4Metadata,
  options: CsvExportOptions
): { blob: Blob; rowCount: number } {
  const { width, height, xStep, yStep, unit, z, rgb, light } = processed;
  const precision = Math.max(1, Math.min(9, options.precision || 4));
  const chunks: string[] = [];
  let currentChunk = '';

  if (options.includeHeader) {
    currentChunk +=
      `# Source: ${metadata.fileName}\n` +
      `# Title: ${metadata.title}\n` +
      `# Lens: ${metadata.lensName} (${metadata.lensMag}x)\n` +
      `# Dimensions: ${width}x${height} px, X_Step=${xStep.toFixed(6)} ${unit}, Y_Step=${yStep.toFixed(6)} ${unit}\n` +
      `# Stats (${unit}): Min=${processed.stats.min.toFixed(precision)}, Max=${processed.stats.max.toFixed(precision)}, Sz=${processed.stats.sz.toFixed(precision)}, Sa=${processed.stats.sa.toFixed(precision)}, Sq=${processed.stats.sq.toFixed(precision)}\n`;
  }

  if (options.layout === 'matrix') {
    for (let r = 0; r < height; r++) {
      const rowOff = r * width;
      const vals: string[] = new Array(width);
      for (let c = 0; c < width; c++) {
        const zv = z[rowOff + c];
        vals[c] = Number.isFinite(zv) ? zv.toFixed(precision) : '';
      }
      currentChunk += vals.join(',') + '\n';
      if (currentChunk.length >= TEXT_CHUNK_THRESHOLD) {
        chunks.push(currentChunk);
        currentChunk = '';
      }
    }
    if (currentChunk.length > 0) chunks.push(currentChunk);
    return {
      blob: new Blob(chunks, { type: 'text/csv;charset=utf-8' }),
      rowCount: height,
    };
  }

  // Point Table layout: X,Y,Z[,R,G,B][,Intensity]
  const useRgb = options.includeRgb && rgb !== null;
  const useLight = options.includeIntensity && light !== null;
  const cols = [`X_${unit}`, `Y_${unit}`, `Z_${unit}`];
  if (useRgb) cols.push('R', 'G', 'B');
  if (useLight) cols.push('Intensity');
  currentChunk += cols.join(',') + '\n';

  let rowCount = 0;
  for (let r = 0; r < height; r++) {
    const yStr = ((height - 1 - r) * yStep).toFixed(precision);
    const rowOff = r * width;
    for (let c = 0; c < width; c++) {
      const idx = rowOff + c;
      const zv = z[idx];
      if (!Number.isFinite(zv)) continue;
      rowCount++;

      let line = `${(c * xStep).toFixed(precision)},${yStr},${zv.toFixed(precision)}`;
      if (useRgb && rgb) {
        const i3 = idx * 3;
        line += `,${rgb[i3]},${rgb[i3 + 1]},${rgb[i3 + 2]}`;
      }
      if (useLight && light) {
        line += `,${light[idx]}`;
      }
      currentChunk += line + '\n';
      if (currentChunk.length >= TEXT_CHUNK_THRESHOLD) {
        chunks.push(currentChunk);
        currentChunk = '';
      }
    }
  }
  if (currentChunk.length > 0) chunks.push(currentChunk);

  return {
    blob: new Blob(chunks, { type: 'text/csv;charset=utf-8' }),
    rowCount,
  };
}
