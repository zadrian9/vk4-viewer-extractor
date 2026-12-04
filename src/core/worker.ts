import { zipSync } from 'fflate';
import {
  ColormapName,
  CsvExportOptions,
  DisplayRangeConfig,
  ExportFormat,
  ExportOptions,
  PointCloudExportOptions,
  ProcessedScan,
  ProcessingSettings,
  StlExportOptions,
  Vk4Metadata,
  Vk4Scan,
} from '../types/vk4';
import { processScan } from './processing';
import { createDemoVk4Scan, parseVkFile } from './vk4Parser';
import { exportStl } from './exporters/stl';
import { exportPly, exportXyz } from './exporters/pointCloud';
import { exportCsv } from './exporters/csv';
import { baseNameWithoutExt } from './exporters/batch';
import { exportHeightTiff, exportMetadataJson } from './exporters/images';

export interface WorkerBatchItem {
  id: string;
  fileName: string;
  isDemo: boolean;
  settings: ProcessingSettings;
  rawBuffer: ArrayBuffer | null;
  processed: ProcessedScan | null;
  metadata: Vk4Metadata;
}

export type WorkerRequest =
  | { id: number; type: 'parse'; buffer: ArrayBuffer; fileName: string }
  | { id: number; type: 'process'; scan: Vk4Scan; settings: ProcessingSettings }
  | {
      id: number;
      type: 'export-stl';
      processed: ProcessedScan;
      options: StlExportOptions;
      baseName: string;
    }
  | {
      id: number;
      type: 'export-ply';
      processed: ProcessedScan;
      options: PointCloudExportOptions;
    }
  | {
      id: number;
      type: 'export-xyz';
      processed: ProcessedScan;
      options: PointCloudExportOptions;
    }
  | {
      id: number;
      type: 'export-csv';
      processed: ProcessedScan;
      metadata: Vk4Metadata;
      options: CsvExportOptions;
    }
  | {
      id: number;
      type: 'export-batch';
      items: WorkerBatchItem[];
      format: ExportFormat;
      options: ExportOptions;
      colormap: ColormapName;
      displayRangeConfig?: DisplayRangeConfig | null;
    };

export interface WorkerExportResult {
  buffer: ArrayBuffer;
  mime: string;
  ext: string;
  count: number;
  outWidth?: number;
  outHeight?: number;
}

export type WorkerResponse =
  | { id: number; ok: true; type: 'parse'; scan: Vk4Scan }
  | { id: number; ok: true; type: 'process'; processed: ProcessedScan }
  | { id: number; ok: true; type: 'export'; result: WorkerExportResult }
  | { id: number; ok: true; type: 'progress'; done: number; total: number; fileName: string }
  | { id: number; ok: false; error: string };

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'parse') {
      const scan = parseVkFile(msg.buffer, msg.fileName);
      const transfers: Transferable[] = [scan.heightRaw.buffer];
      if (scan.lightRaw) transfers.push(scan.lightRaw.buffer);
      if (scan.colorPeakRgb) transfers.push(scan.colorPeakRgb.buffer);
      if (scan.colorLightRgb && scan.colorLightRgb !== scan.colorPeakRgb) {
        transfers.push(scan.colorLightRgb.buffer);
      }
      if (scan.nativeHeightLut) transfers.push(scan.nativeHeightLut.buffer);

      (self as unknown as Worker).postMessage(
        { id: msg.id, ok: true, type: 'parse', scan } satisfies WorkerResponse,
        transfers
      );
    } else if (msg.type === 'process') {
      const processed = processScan(msg.scan, msg.settings);
      const transfers: Transferable[] = [processed.z.buffer];
      if (processed.rgb) transfers.push(processed.rgb.buffer);
      if (processed.light) transfers.push(processed.light.buffer);

      (self as unknown as Worker).postMessage(
        { id: msg.id, ok: true, type: 'process', processed } satisfies WorkerResponse,
        transfers
      );
    } else if (msg.type === 'export-stl') {
      const { blob, ext, triangleCount, outWidth, outHeight } = exportStl(
        msg.processed,
        msg.options,
        msg.baseName
      );
      const buffer = await blob.arrayBuffer();
      (self as unknown as Worker).postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'export',
          result: {
            buffer,
            mime: blob.type || 'application/octet-stream',
            ext,
            count: triangleCount,
            outWidth,
            outHeight,
          },
        } satisfies WorkerResponse,
        [buffer]
      );
    } else if (msg.type === 'export-ply') {
      const { blob, pointCount } = exportPly(msg.processed, msg.options);
      const buffer = await blob.arrayBuffer();
      (self as unknown as Worker).postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'export',
          result: {
            buffer,
            mime: blob.type || 'application/octet-stream',
            ext: 'ply',
            count: pointCount,
          },
        } satisfies WorkerResponse,
        [buffer]
      );
    } else if (msg.type === 'export-xyz') {
      const { blob, pointCount } = exportXyz(msg.processed, msg.options);
      const buffer = await blob.arrayBuffer();
      (self as unknown as Worker).postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'export',
          result: {
            buffer,
            mime: blob.type || 'text/plain;charset=utf-8',
            ext: 'xyz',
            count: pointCount,
          },
        } satisfies WorkerResponse,
        [buffer]
      );
    } else if (msg.type === 'export-csv') {
      const { blob, rowCount } = exportCsv(
        msg.processed,
        msg.metadata,
        msg.options
      );
      const buffer = await blob.arrayBuffer();
      (self as unknown as Worker).postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'export',
          result: {
            buffer,
            mime: blob.type || 'text/csv;charset=utf-8',
            ext: 'csv',
            count: rowCount,
          },
        } satisfies WorkerResponse,
        [buffer]
      );
    } else if (msg.type === 'export-batch') {
      const filesMap: Record<string, Uint8Array> = {};
      const usedNames = new Map<string, number>();
      const total = msg.items.length;

      for (let i = 0; i < total; i++) {
        const item = msg.items[i];
        (self as unknown as Worker).postMessage({
          id: msg.id,
          ok: true,
          type: 'progress',
          done: i,
          total,
          fileName: item.fileName,
        } satisfies WorkerResponse);

        let scan: Vk4Scan | null = null;
        let processed = item.processed;
        if (!processed) {
          if (item.isDemo) {
            scan = createDemoVk4Scan();
            scan.id = item.id;
          } else if (item.rawBuffer) {
            scan = parseVkFile(item.rawBuffer, item.fileName, item.id);
          } else {
            throw new Error(`Missing scan data for "${item.fileName}".`);
          }
          processed = processScan(scan, item.settings);
        }

        const rawBase = baseNameWithoutExt(item.fileName);
        const seen = usedNames.get(rawBase) ?? 0;
        usedNames.set(rawBase, seen + 1);
        const uniqueBase = seen === 0 ? rawBase : `${rawBase}_${seen + 1}`;

        if (msg.format === 'stl') {
          const { blob } = exportStl(
            processed,
            { ...msg.options.stl, compressZip: false },
            rawBase
          );
          filesMap[`${uniqueBase}.stl`] = new Uint8Array(await blob.arrayBuffer());
        } else if (msg.format === 'ply') {
          const { blob } = exportPly(processed, msg.options.pointCloud);
          filesMap[`${uniqueBase}.ply`] = new Uint8Array(await blob.arrayBuffer());
        } else if (msg.format === 'xyz') {
          const { blob } = exportXyz(processed, msg.options.pointCloud);
          filesMap[`${uniqueBase}.xyz`] = new Uint8Array(await blob.arrayBuffer());
        } else if (msg.format === 'csv') {
          const { blob } = exportCsv(processed, item.metadata, msg.options.csv);
          filesMap[`${uniqueBase}.csv`] = new Uint8Array(await blob.arrayBuffer());
        } else if (msg.format === 'images') {
          const tiffBlob = exportHeightTiff(processed, 32);
          filesMap[`${uniqueBase}.height32.tif`] = new Uint8Array(
            await tiffBlob.arrayBuffer()
          );
          if (scan) {
            const metaBlob = exportMetadataJson(scan, processed);
            filesMap[`${uniqueBase}.metadata.json`] = new Uint8Array(
              await metaBlob.arrayBuffer()
            );
          }
        }
      }

      (self as unknown as Worker).postMessage({
        id: msg.id,
        ok: true,
        type: 'progress',
        done: total,
        total,
        fileName: 'Compressing ZIP...',
      } satisfies WorkerResponse);

      const zipped = zipSync(filesMap, {
        level: msg.format === 'stl' && msg.options.stl.compressZip ? 6 : 1,
      });
      const outBytes = new Uint8Array(zipped);
      (self as unknown as Worker).postMessage(
        {
          id: msg.id,
          ok: true,
          type: 'export',
          result: {
            buffer: outBytes.buffer,
            mime: 'application/zip',
            ext: 'zip',
            count: total,
          },
        } satisfies WorkerResponse,
        [outBytes.buffer]
      );
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResponse);
  }
};
