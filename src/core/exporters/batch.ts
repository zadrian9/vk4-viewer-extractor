import { zipSync } from 'fflate';
import { ColormapName, ExportFormat, ExportOptions, LoadedFileEntry } from '../../types/vk4';
import { processScan } from '../processing';
import { exportCsv } from './csv';
import { exportHeightPng, exportHeightTiff, exportMetadataJson } from './images';
import { exportPly, exportXyz } from './pointCloud';
import { exportStl } from './stl';
import { exportGlb, exportObjZip } from './texturedMesh';

export function baseNameWithoutExt(fileName: string): string {
  return fileName.replace(/\.(vk4|vk6)$/i, '');
}

export async function exportSingleToBlob(
  entry: LoadedFileEntry,
  format: ExportFormat,
  options: ExportOptions,
  colormap: ColormapName
): Promise<{ blob: Blob; ext: string }> {
  const processed = entry.processed ?? processScan(entry.scan, entry.settings);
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
      if (options.textured.format === 'glb') {
        const { blob } = await exportGlb(
          processed,
          options.textured,
          colormap,
          entry.scan.nativeHeightLut
        );
        return { blob, ext: 'glb' };
      }
      const { blob } = await exportObjZip(
        processed,
        options.textured,
        colormap,
        entry.scan.nativeHeightLut,
        baseNameWithoutExt(entry.fileName)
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
      const { blob } = exportCsv(processed, entry.scan.metadata, options.csv);
      return { blob, ext: 'csv' };
    }
    case 'images': {
      const blob = await exportHeightPng(processed, colormap, entry.scan.nativeHeightLut);
      return { blob, ext: 'height.png' };
    }
  }
}

export async function exportBatchZip(
  entries: LoadedFileEntry[],
  format: ExportFormat,
  options: ExportOptions,
  colormap: ColormapName,
  onProgress?: (done: number, total: number, fileName: string) => void
): Promise<Blob> {
  const filesMap: Record<string, Uint8Array> = {};
  const usedNames = new Map<string, number>();

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    onProgress?.(i, entries.length, entry.fileName);

    const processed = entry.processed ?? processScan(entry.scan, entry.settings);
    const { blob, ext } = await exportSingleToBlob(
      { ...entry, processed },
      format,
      options,
      colormap
    );

    const rawBase = baseNameWithoutExt(entry.fileName);
    const seen = usedNames.get(rawBase) ?? 0;
    usedNames.set(rawBase, seen + 1);
    const uniqueBase = seen === 0 ? rawBase : `${rawBase}_${seen + 1}`;

    filesMap[`${uniqueBase}.${ext}`] = new Uint8Array(await blob.arrayBuffer());

    // Also include metadata json & 32-bit height TIFF when batching images
    if (format === 'images') {
      const tiffBlob = exportHeightTiff(processed, 32);
      const metaBlob = exportMetadataJson(entry.scan, processed);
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
