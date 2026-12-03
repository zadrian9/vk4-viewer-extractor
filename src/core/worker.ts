import {
  CsvExportOptions,
  PointCloudExportOptions,
  ProcessingSettings,
  StlExportOptions,
  Vk4Metadata,
  Vk4Scan,
  ProcessedScan,
} from '../types/vk4';
import { processScan } from './processing';
import { parseVkFile } from './vk4Parser';
import { exportStl } from './exporters/stl';
import { exportPly, exportXyz } from './exporters/pointCloud';
import { exportCsv } from './exporters/csv';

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
    }
  } catch (err) {
    (self as unknown as Worker).postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResponse);
  }
};
