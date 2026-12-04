import {
  ColormapName,
  CsvExportOptions,
  DisplayRangeConfig,
  ExportFormat,
  ExportOptions,
  LoadedFileEntry,
  PointCloudExportOptions,
  ProcessedScan,
  ProcessingSettings,
  StlExportOptions,
  Vk4Metadata,
  Vk4Scan,
} from '../types/vk4';
import { processScan } from './processing';
import { parseVkFile } from './vk4Parser';
import { exportStl } from './exporters/stl';
import { exportPly, exportXyz } from './exporters/pointCloud';
import { exportCsv } from './exporters/csv';
import { exportBatchZip } from './exporters/batch';
import type {
  WorkerBatchItem,
  WorkerExportResult,
  WorkerRequest,
  WorkerResponse,
} from './worker';

class ScanWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      onProgress?: (done: number, total: number, fileName: string) => void;
    }
  >();

  private getWorker(): Worker | null {
    const isSingleFile =
      typeof __SINGLE_FILE_BUILD__ !== 'undefined' && __SINGLE_FILE_BUILD__;
    if (isSingleFile || typeof Worker === 'undefined') {
      return null;
    }
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
          const msg = e.data;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          if (msg.ok && msg.type === 'progress') {
            entry.onProgress?.(msg.done, msg.total, msg.fileName);
            return;
          }
          this.pending.delete(msg.id);
          if (!msg.ok) {
            entry.reject(new Error(msg.error));
          } else if (msg.type === 'parse') {
            entry.resolve(msg.scan);
          } else if (msg.type === 'process') {
            entry.resolve(msg.processed);
          } else if (msg.type === 'export') {
            entry.resolve(msg.result);
          }
        };
        this.worker.onerror = (ev) => {
          const err = new Error(ev.message || 'Scan worker crashed');
          for (const entry of this.pending.values()) {
            entry.reject(err);
          }
          this.pending.clear();
          this.worker?.terminate();
          this.worker = null;
        };
      } catch {
        this.worker = null;
      }
    }
    return this.worker;
  }

  private callWorker<T>(
    buildReq: (id: number) => { req: WorkerRequest; transfers?: Transferable[] },
    fallback: () => T | Promise<T>,
    onProgress?: (done: number, total: number, fileName: string) => void
  ): Promise<T> {
    const worker = this.getWorker();
    if (!worker) {
      return Promise.resolve().then(fallback);
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        onProgress,
      });
      try {
        const { req, transfers } = buildReq(id);
        worker.postMessage(req, transfers ?? []);
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async parseFile(buffer: ArrayBuffer, fileName: string): Promise<Vk4Scan> {
    try {
      return await this.callWorker(
        (id) => {
          const copy = buffer.slice(0);
          return {
            req: { id, type: 'parse', buffer: copy, fileName },
            transfers: [copy],
          };
        },
        () => parseVkFile(buffer, fileName)
      );
    } catch {
      return parseVkFile(buffer, fileName);
    }
  }

  async process(scan: Vk4Scan, settings: ProcessingSettings): Promise<ProcessedScan> {
    try {
      return await this.callWorker(
        (id) => ({ req: { id, type: 'process', scan, settings } }),
        () => processScan(scan, settings)
      );
    } catch {
      return processScan(scan, settings);
    }
  }

  async exportStl(
    processed: ProcessedScan,
    options: StlExportOptions,
    baseName: string
  ): Promise<{
    blob: Blob;
    ext: string;
    count: number;
    outWidth: number;
    outHeight: number;
  }> {
    try {
      const res = await this.callWorker<WorkerExportResult>(
        (id) => ({
          req: { id, type: 'export-stl', processed, options, baseName },
        }),
        async () => {
          const out = exportStl(processed, options, baseName);
          return {
            buffer: await out.blob.arrayBuffer(),
            mime: out.blob.type,
            ext: out.ext,
            count: out.triangleCount,
            outWidth: out.outWidth,
            outHeight: out.outHeight,
          };
        }
      );
      return {
        blob: new Blob([res.buffer], { type: res.mime }),
        ext: res.ext,
        count: res.count,
        outWidth: res.outWidth ?? processed.width,
        outHeight: res.outHeight ?? processed.height,
      };
    } catch {
      const out = exportStl(processed, options, baseName);
      return {
        blob: out.blob,
        ext: out.ext,
        count: out.triangleCount,
        outWidth: out.outWidth,
        outHeight: out.outHeight,
      };
    }
  }

  async exportPly(
    processed: ProcessedScan,
    options: PointCloudExportOptions
  ): Promise<{ blob: Blob; count: number }> {
    try {
      const res = await this.callWorker<WorkerExportResult>(
        (id) => ({ req: { id, type: 'export-ply', processed, options } }),
        async () => {
          const out = exportPly(processed, options);
          return {
            buffer: await out.blob.arrayBuffer(),
            mime: out.blob.type,
            ext: 'ply',
            count: out.pointCount,
          };
        }
      );
      return { blob: new Blob([res.buffer], { type: res.mime }), count: res.count };
    } catch {
      const out = exportPly(processed, options);
      return { blob: out.blob, count: out.pointCount };
    }
  }

  async exportXyz(
    processed: ProcessedScan,
    options: PointCloudExportOptions
  ): Promise<{ blob: Blob; count: number }> {
    try {
      const res = await this.callWorker<WorkerExportResult>(
        (id) => ({ req: { id, type: 'export-xyz', processed, options } }),
        async () => {
          const out = exportXyz(processed, options);
          return {
            buffer: await out.blob.arrayBuffer(),
            mime: out.blob.type,
            ext: 'xyz',
            count: out.pointCount,
          };
        }
      );
      return { blob: new Blob([res.buffer], { type: res.mime }), count: res.count };
    } catch {
      const out = exportXyz(processed, options);
      return { blob: out.blob, count: out.pointCount };
    }
  }

  async exportCsv(
    processed: ProcessedScan,
    metadata: Vk4Metadata,
    options: CsvExportOptions
  ): Promise<{ blob: Blob; count: number }> {
    try {
      const res = await this.callWorker<WorkerExportResult>(
        (id) => ({
          req: { id, type: 'export-csv', processed, metadata, options },
        }),
        async () => {
          const out = exportCsv(processed, metadata, options);
          return {
            buffer: await out.blob.arrayBuffer(),
            mime: out.blob.type,
            ext: 'csv',
            count: out.rowCount,
          };
        }
      );
      return { blob: new Blob([res.buffer], { type: res.mime }), count: res.count };
    } catch {
      const out = exportCsv(processed, metadata, options);
      return { blob: out.blob, count: out.rowCount };
    }
  }

  async exportBatchZip(
    entries: LoadedFileEntry[],
    format: ExportFormat,
    options: ExportOptions,
    colormap: ColormapName,
    onProgress?: (done: number, total: number, fileName: string) => void,
    displayRangeConfig?: DisplayRangeConfig | null
  ): Promise<Blob> {
    // Textured & PNG exports use Canvas APIs / image blobs on main thread;
    // STL, PLY, XYZ, and CSV batch exports run inside the Web Worker!
    const worker = this.getWorker();
    if (!worker || format === 'textured' || format === 'images') {
      return exportBatchZip(
        entries,
        format,
        options,
        colormap,
        onProgress,
        displayRangeConfig
      );
    }

    const items: WorkerBatchItem[] = [];
    const transfers: Transferable[] = [];
    for (const entry of entries) {
      let rawBuffer: ArrayBuffer | null = null;
      if (!entry.processed && entry.rawBlob) {
        rawBuffer = await entry.rawBlob.arrayBuffer();
        transfers.push(rawBuffer);
      }
      items.push({
        id: entry.id,
        fileName: entry.fileName,
        isDemo: entry.metadata.sourceFormat === 'demo',
        settings: entry.settings,
        rawBuffer,
        processed: entry.processed,
        metadata: entry.metadata,
      });
    }

    try {
      const res = await this.callWorker<WorkerExportResult>(
        (id) => ({
          req: {
            id,
            type: 'export-batch',
            items,
            format,
            options,
            colormap,
            displayRangeConfig,
          },
          transfers,
        }),
        async () => {
          const b = await exportBatchZip(
            entries,
            format,
            options,
            colormap,
            onProgress,
            displayRangeConfig
          );
          return {
            buffer: await b.arrayBuffer(),
            mime: 'application/zip',
            ext: 'zip',
            count: entries.length,
          };
        },
        onProgress
      );
      return new Blob([res.buffer], { type: res.mime });
    } catch {
      return exportBatchZip(
        entries,
        format,
        options,
        colormap,
        onProgress,
        displayRangeConfig
      );
    }
  }
}

export const scanWorker = new ScanWorkerClient();
