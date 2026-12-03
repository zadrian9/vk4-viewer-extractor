import {
  CsvExportOptions,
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
import type {
  WorkerExportResult,
  WorkerRequest,
  WorkerResponse,
} from './worker';

class ScanWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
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
          // Reject all pending requests so promises never hang forever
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
    fallback: () => T | Promise<T>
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
}

export const scanWorker = new ScanWorkerClient();
