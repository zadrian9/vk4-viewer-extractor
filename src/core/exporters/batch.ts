import { zipSync } from 'fflate';
import {
  ColormapName,
  DisplayRangeConfig,
  ExportFormat,
  ExportOptions,
  LoadedFileEntry,
} from '../../types/vk4';
import { processScan } from '../processing';
import { createDemoVk4Scan, parseVkFile } from '../vk4Parser';
import { exportCsv } from './csv';
import { exportHeightPng, exportHeightTiff, exportMetadataJson } from './images';
import { exportPly, exportXyz } from './pointCloud';
import { exportStl } from './stl';
import { exportGlb, exportObjZip } from './texturedMesh';

export function baseNameWithoutExt(fileName: string): string {
  return fileName.replace(/\.(vk4|vk6)$/i, '');
}

export async function ensureHydratedScan(entry: LoadedFileEntry) {
  if (entry.scan) {
    return {
      scan: entry.scan,
      processed: entry.processed ?? processScan(entry.scan, entry.settings),
    };
  }
  if (entry.metadata.sourceFormat === 'demo') {
    const scan = createDemoVk4Scan();
    scan.id = entry.id;
    return { scan, processed: processScan(scan, entry.settings) };
  }
  if (entry.rawBlob) {
    const buf = await entry.rawBlob.arrayBuffer();
    const scan = parseVkFile(buf, entry.fileName, entry.id);
    return { scan, processed: processScan(scan, entry.settings) };
  }
  throw new Error(`Scan binary for "${entry.fileName}" is not loaded.`);
}

export async function exportSingleToBlob(
  entry: LoadedFileEntry,
  format: ExportFormat,
  options: ExportOptions,
  colormap: ColormapName,
  displayRangeConfig?: DisplayRangeConfig | null
): Promise<{ blob: Blob; ext: string }> {
  const { scan, processed } = await ensureHydratedScan(entry);
  switch (format) {
    case 'stl': {
      const { blob } = exportStl(
        processed,
        { ...options.stl, compressZip: false },
        baseNameWithoutExt(entry.fileName)
      );
      return { blob, ext: 'stl' };
    }
    case 'textured': {
      const range = options.textured.matchViewportContrast ? displayRangeConfig : null;
      if (options.textured.format === 'glb') {
        const { blob } = await exportGlb(
          processed,
          options.textured,
          colormap,
          scan.nativeHeightLut,
          range
        );
        return { blob, ext: 'glb' };
      }
      const { blob } = await exportObjZip(
        processed,
        options.textured,
        colormap,
        scan.nativeHeightLut,
        baseNameWithoutExt(entry.fileName),
        range
      );
      return { blob, ext: 'obj.zip' };
    }
    case 'ply': {
      const { blob } = exportPly(processed, options.pointCloud);
      return { blob, ext: 'ply' };
    }
    case 'xyz': {
      const { blob } = exportXyz(processed, options.pointCloud);
      return { blob, ext: 'xyz' };
    }
    case 'csv': {
      const { blob } = exportCsv(processed, scan.metadata, options.csv);
      return { blob, ext: 'csv' };
    }
    case 'images': {
      const range = options.images.matchViewportContrast ? displayRangeConfig : null;
      const scaleBar = options.images.burnScaleBar
        ? { xStep: processed.xStep, unit: processed.unit }
        : null;
      const blob = await exportHeightPng(
        processed,
        colormap,
        scan.nativeHeightLut,
        range,
        scaleBar
      );
      return { blob, ext: 'height.png' };
    }
  }
}

export async function exportBatchZip(
  entries: LoadedFileEntry[],
  format: ExportFormat,
  options: ExportOptions,
  colormap: ColormapName,
  onProgress?: (done: number, total: number, fileName: string) => void,
  displayRangeConfig?: DisplayRangeConfig | null
): Promise<Blob> {
  const filesMap: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, number>();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i, entries.length, entry.fileName);

    const { scan, processed } = await ensureHydratedScan(entry);
    const { blob, ext } = await exportSingleToBlob(
      { ...entry, scan, processed },
      format,
      options,
      colormap,
      displayRangeConfig
    );

    const rawBase = baseNameWithoutExt(entry.fileName);
    const seen = usedNames.get(rawBase) ?? 0;
    usedNames.set(rawBase, seen + 1);
    const uniqueBase = seen === 0 ? rawBase : `${rawBase}_${seen + 1}`;

    filesMap[`${uniqueBase}.${ext}`] = new Uint8Array(await blob.arrayBuffer());

    if (format === 'images') {
      const tiffBlob = exportHeightTiff(processed, 32);
      const metaBlob = exportMetadataJson(scan, processed);
      filesMap[`${uniqueBase}.height32.tif`] = new Uint8Array(await tiffBlob.arrayBuffer());
      filesMap[`${uniqueBase}.metadata.json`] = new Uint8Array(await metaBlob.arrayBuffer());
    }
  }

  onProgress?.(entries.length, entries.length, 'Compressing ZIP...');
  const zipped = zipSync(filesMap, {
    level: format === 'stl' && options.stl.compressZip ? 6 : 1,
  });
  return new Blob([new Uint8Array(zipped)], { type: 'application/zip' });
}
