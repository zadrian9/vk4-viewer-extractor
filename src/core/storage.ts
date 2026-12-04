import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { ProcessingSettings } from '../types/vk4';

export type StorageMode = 'browser' | 'folder';
export type SaveIndicatorState =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'cached-disconnected'
  | 'error';
export type PersistState = 'unavailable' | 'persisted' | 'best-effort';

export interface StoredScanRecord {
  schemaVersion: number;
  id: string;
  fileName: string;
  fileSize: number;
  assetFileName: string | null;
  isDemo: boolean;
  settings: ProcessingSettings;
  updatedAt: number;
}

export interface StorageEstimateInfo {
  available: boolean;
  usage: number;
  quota: number;
  pct: number;
}

export type SyncBroadcastMessage =
  | { type: 'record-saved'; id: string; updatedAt: number }
  | { type: 'record-deleted'; id: string }
  | { type: 'storage-mode'; mode: StorageMode }
  | { type: 'workspace-cleared' };

export const SCHEMA_VERSION = 1;
export const APP_SLUG = 'vk4viewer';
const DB_NAME = 'vk4-viewer-db';
const DB_VERSION = 1;
const RECORD_EXT = `.${APP_SLUG}.json`;
const STORAGE_MODE_KEY = 'vk4_storage_mode';
const LEGACY_STORAGE_MODE_KEY = 'storage_mode';
const STORAGE_INIT_KEY = 'vk4_storage_initialized';
const SYNC_CHANNEL_NAME = 'vk4-viewer-sync';

// ---------- Singleton IndexedDB Connection ----------
let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser context.'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('records')) {
          db.createObjectStore('records', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error('Failed to open IndexedDB.'));
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
    });
  }
  return dbPromise;
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
  });
}

// ---------- Mode & Initialization Preferences ----------
export function getSavedStorageMode(): StorageMode {
  try {
    const raw =
      localStorage.getItem(STORAGE_MODE_KEY) ??
      localStorage.getItem(LEGACY_STORAGE_MODE_KEY);
    return raw === 'folder' ? 'folder' : 'browser';
  } catch {
    return 'browser';
  }
}

export function setSavedStorageMode(mode: StorageMode): void {
  try {
    localStorage.setItem(STORAGE_MODE_KEY, mode);
    localStorage.removeItem(LEGACY_STORAGE_MODE_KEY);
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function isStorageInitialized(): boolean {
  try {
    return localStorage.getItem(STORAGE_INIT_KEY) === '1';
  } catch {
    return true;
  }
}

export function markStorageInitialized(): void {
  try {
    localStorage.setItem(STORAGE_INIT_KEY, '1');
  } catch {
    // ignore
  }
}

// ---------- IndexedDB Record & Blob CRUD ----------
export async function idbGetAllRecords(): Promise<StoredScanRecord[]> {
  try {
    const db = await openDB();
    const tx = db.transaction('records', 'readonly');
    const records = await reqToPromise(tx.objectStore('records').getAll());
    await txDone(tx);
    return (records as StoredScanRecord[]).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function idbGetBlob(id: string): Promise<Blob | null> {
  try {
    const db = await openDB();
    const tx = db.transaction('blobs', 'readonly');
    const row = (await reqToPromise(tx.objectStore('blobs').get(id))) as
      | { id: string; blob: Blob }
      | undefined;
    await txDone(tx);
    return row?.blob ?? null;
  } catch {
    return null;
  }
}

export async function idbPutRecord(
  record: StoredScanRecord,
  blob?: Blob | null
): Promise<void> {
  const db = await openDB();
  const stores = blob !== undefined ? ['records', 'blobs'] : ['records'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('records').put(record);
  if (blob !== undefined) {
    if (blob === null) {
      tx.objectStore('blobs').delete(record.id);
    } else {
      tx.objectStore('blobs').put({ id: record.id, blob });
    }
  }
  await txDone(tx);
}

export async function idbDeleteRecord(id: string): Promise<void> {
  const db = await openDB();
  const tx = db.transaction(['records', 'blobs'], 'readwrite');
  tx.objectStore('records').delete(id);
  tx.objectStore('blobs').delete(id);
  await txDone(tx);
}

export async function idbSaveDirHandle(
  handle: FileSystemDirectoryHandle | null
): Promise<void> {
  const db = await openDB();
  const tx = db.transaction('settings', 'readwrite');
  if (handle) {
    tx.objectStore('settings').put({ key: 'dirHandle', value: handle });
  } else {
    tx.objectStore('settings').delete('dirHandle');
  }
  await txDone(tx);
}

export async function idbLoadDirHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openDB();
    const tx = db.transaction('settings', 'readonly');
    const row = (await reqToPromise(tx.objectStore('settings').get('dirHandle'))) as
      | { key: string; value: FileSystemDirectoryHandle }
      | undefined;
    await txDone(tx);
    return row?.value ?? null;
  } catch {
    return null;
  }
}

/**
 * Clears ONLY Browser Cache (IndexedDB + localStorage), never deleting files
 * inside a linked Direct Local Folder.
 */
export async function clearBrowserCacheOnly(): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(['records', 'blobs', 'settings'], 'readwrite');
    tx.objectStore('records').clear();
    tx.objectStore('blobs').clear();
    tx.objectStore('settings').clear();
    await txDone(tx);
  } finally {
    try {
      localStorage.removeItem(STORAGE_MODE_KEY);
      localStorage.removeItem(LEGACY_STORAGE_MODE_KEY);
      localStorage.removeItem(STORAGE_INIT_KEY);
    } catch {
      // ignore
    }
  }
}

// ---------- Direct Local Folder (File System Access API) ----------
export function isFolderModeSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export function sanitizeFileId(id: string): string {
  return String(id).replace(/[/\\:*?"<>|]/g, '_');
}

export function makeAssetFileName(id: string, originalFileName: string): string {
  const safeId = sanitizeFileId(id);
  const extMatch = originalFileName.match(/\.(vk4|vk6)$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : '.vk4';
  return `${safeId}${ext}`;
}

export function isNotFoundError(err: unknown): boolean {
  return (
    err instanceof DOMException && err.name === 'NotFoundError'
  ) || (typeof err === 'object' && err !== null && (err as { name?: string }).name === 'NotFoundError');
}

export function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

export async function queryFolderPermission(
  handle: FileSystemDirectoryHandle
): Promise<PermissionState> {
  return handle.queryPermission({ mode: 'readwrite' });
}

export async function requestFolderPermission(
  handle: FileSystemDirectoryHandle
): Promise<PermissionState> {
  return handle.requestPermission({ mode: 'readwrite' });
}

// Per-item serialized write queue prevents concurrent createWritable() corruption
const writeQueues = new Map<string, Promise<void>>();

export function writeFolderRecord(
  dirHandle: FileSystemDirectoryHandle,
  record: StoredScanRecord,
  blob?: Blob | null
): Promise<void> {
  const safeId = sanitizeFileId(record.id);
  const prev = writeQueues.get(safeId) ?? Promise.resolve();

  const next = prev.then(async () => {
    // Write binary asset natively under assets/<assetFileName> if present
    if (blob && record.assetFileName) {
      const assetsDir = await dirHandle.getDirectoryHandle('assets', { create: true });
      const assetFh = await assetsDir.getFileHandle(record.assetFileName, { create: true });
      const assetWritable = await assetFh.createWritable();
      try {
        await assetWritable.write(blob);
        await assetWritable.close();
      } catch (err) {
        await assetWritable.abort().catch(() => {});
        throw err;
      }
    }

    // Write JSON metadata/settings record
    const fh = await dirHandle.getFileHandle(`${safeId}${RECORD_EXT}`, { create: true });
    const writable = await fh.createWritable();
    try {
      await writable.write(JSON.stringify(record, null, 2));
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
  });

  const tail = next.catch(() => {}).finally(() => {
    if (writeQueues.get(safeId) === tail) writeQueues.delete(safeId);
  });
  writeQueues.set(safeId, tail);
  return next;
}

export async function deleteFolderRecord(
  dirHandle: FileSystemDirectoryHandle,
  id: string,
  assetFileName?: string | null
): Promise<void> {
  const safeId = sanitizeFileId(id);
  const prev = writeQueues.get(safeId) ?? Promise.resolve();

  const next = prev.then(async () => {
    try {
      await dirHandle.removeEntry(`${safeId}${RECORD_EXT}`);
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
    }

    if (assetFileName) {
      try {
        const assetsDir = await dirHandle.getDirectoryHandle('assets');
        await assetsDir.removeEntry(assetFileName);
      } catch (err) {
        if (!isNotFoundError(err)) throw err;
      }
    }
  });

  const tail = next.catch(() => {}).finally(() => {
    if (writeQueues.get(safeId) === tail) writeQueues.delete(safeId);
  });
  writeQueues.set(safeId, tail);
  return next;
}

export interface FolderReadResult {
  records: StoredScanRecord[];
  blobs: Map<string, Blob>;
  skippedCorruptCount: number;
}

function isValidStoredRecord(raw: unknown): raw is StoredScanRecord {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.fileName === 'string' &&
    typeof r.updatedAt === 'number' &&
    typeof r.settings === 'object' &&
    r.settings !== null
  );
}

export async function readFolderRecords(
  dirHandle: FileSystemDirectoryHandle
): Promise<FolderReadResult> {
  const records: StoredScanRecord[] = [];
  const blobs = new Map<string, Blob>();
  let skippedCorruptCount = 0;

  let assetsDir: FileSystemDirectoryHandle | null = null;
  try {
    assetsDir = await dirHandle.getDirectoryHandle('assets');
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }

  for await (const entry of dirHandle.values()) {
    if (entry.kind !== 'file' || !entry.name.endsWith(RECORD_EXT)) {
      continue;
    }

    try {
      const fh = entry as FileSystemFileHandle;
      const file = await fh.getFile();
      const parsed: unknown = JSON.parse(await file.text());
      if (!isValidStoredRecord(parsed)) {
        skippedCorruptCount++;
        continue;
      }

      // Load raw binary asset from assets/ if referenced
      if (parsed.assetFileName && assetsDir) {
        try {
          const assetFh = await assetsDir.getFileHandle(parsed.assetFileName);
          const assetBlob = await assetFh.getFile();
          blobs.set(parsed.id, assetBlob);
        } catch (assetErr) {
          if (!isNotFoundError(assetErr)) throw assetErr;
        }
      }

      records.push(parsed);
    } catch {
      skippedCorruptCount++;
    }
  }

  records.sort((a, b) => b.updatedAt - a.updatedAt);
  return { records, blobs, skippedCorruptCount };
}

export interface ReconcileResult {
  merged: StoredScanRecord[];
  pushToFolder: StoredScanRecord[];
  pullToIdb: StoredScanRecord[];
}

export function reconcileByUpdatedAt(
  idbRecords: StoredScanRecord[],
  folderRecords: StoredScanRecord[]
): ReconcileResult {
  const idbMap = new Map(idbRecords.map((r) => [r.id, r]));
  const folderMap = new Map(folderRecords.map((r) => [r.id, r]));
  const allIds = new Set([...idbMap.keys(), ...folderMap.keys()]);

  const merged: StoredScanRecord[] = [];
  const pushToFolder: StoredScanRecord[] = [];
  const pullToIdb: StoredScanRecord[] = [];

  for (const id of allIds) {
    const local = idbMap.get(id);
    const disk = folderMap.get(id);
    if (local && !disk) {
      merged.push(local);
      pushToFolder.push(local);
    } else if (!local && disk) {
      merged.push(disk);
      pullToIdb.push(disk);
    } else if (local && disk) {
      if (local.updatedAt > disk.updatedAt) {
        merged.push(local);
        pushToFolder.push(local);
      } else if (disk.updatedAt > local.updatedAt) {
        merged.push(disk);
        pullToIdb.push(disk);
      } else {
        merged.push(local);
      }
    }
  }

  merged.sort((a, b) => b.updatedAt - a.updatedAt);
  return { merged, pushToFolder, pullToIdb };
}

// ---------- Multi-Tab Sync (BroadcastChannel) ----------
export function broadcastStorageEvent(msg: SyncBroadcastMessage): void {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
    ch.postMessage(msg);
    ch.close();
  } catch {
    // ignore
  }
}

export function subscribeStorageEvents(
  handler: (msg: SyncBroadcastMessage) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  try {
    const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
    ch.onmessage = (e: MessageEvent<SyncBroadcastMessage>) => handler(e.data);
    return () => ch.close();
  } catch {
    return () => {};
  }
}

// ---------- Storage Estimate & Persistent Lock ----------
export async function getStorageEstimate(): Promise<StorageEstimateInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { available: false, usage: 0, quota: 0, pct: 0 };
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = est.usage ?? 0;
    const quota = est.quota ?? 0;
    const pct = quota > 0 ? Math.min(100, (usage / quota) * 100) : 0;
    return { available: true, usage, quota, pct };
  } catch {
    return { available: false, usage: 0, quota: 0, pct: 0 };
  }
}

export function estimateRecordSize(
  record: StoredScanRecord,
  blobSize: number
): number {
  return new Blob([JSON.stringify(record)]).size + blobSize;
}

export async function getPersistenceState(): Promise<PersistState> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage?.persisted ||
    !navigator.storage?.persist
  ) {
    return 'unavailable';
  }
  try {
    const ok = await navigator.storage.persisted();
    return ok ? 'persisted' : 'best-effort';
  } catch {
    return 'unavailable';
  }
}

export async function requestPersistence(): Promise<{
  granted: boolean;
  state: PersistState;
}> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return { granted: false, state: 'unavailable' };
  }
  try {
    const granted = await navigator.storage.persist();
    const state = await getPersistenceState();
    return { granted, state };
  } catch {
    return { granted: false, state: await getPersistenceState() };
  }
}

export function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

// ---------- Full Workspace Backup (.zip) Export & Import ----------
export async function exportWorkspaceBackupZip(
  records: StoredScanRecord[],
  getBlob: (id: string) => Promise<Blob | null>
): Promise<Blob> {
  const filesMap: Record<string, Uint8Array> = {};
  const manifest = {
    schemaVersion: SCHEMA_VERSION,
    app: APP_SLUG,
    exportedAt: Date.now(),
    records,
  };
  filesMap[`backup.${APP_SLUG}.json`] = strToU8(JSON.stringify(manifest, null, 2));

  for (const rec of records) {
    if (!rec.assetFileName) continue;
    const blob = await getBlob(rec.id);
    if (blob) {
      filesMap[`assets/${rec.assetFileName}`] = new Uint8Array(await blob.arrayBuffer());
    }
  }

  const zipped = zipSync(filesMap, { level: 1 });
  return new Blob([new Uint8Array(zipped)], { type: 'application/zip' });
}

export async function parseWorkspaceBackupZip(
  file: File
): Promise<{ records: StoredScanRecord[]; blobs: Map<string, Blob> }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = unzipSync(bytes);
  const manifestBytes = entries[`backup.${APP_SLUG}.json`];
  if (!manifestBytes) {
    throw new Error(`Invalid backup archive: missing backup.${APP_SLUG}.json`);
  }

  const parsed = JSON.parse(strFromU8(manifestBytes)) as {
    schemaVersion?: number;
    records?: unknown[];
  };
  if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.records)) {
    throw new Error('Backup schema version is unsupported or corrupted.');
  }

  const records = parsed.records.filter(isValidStoredRecord);
  const blobs = new Map<string, Blob>();
  for (const rec of records) {
    if (rec.assetFileName) {
      const assetBytes = entries[`assets/${rec.assetFileName}`];
      if (assetBytes) {
        blobs.set(rec.id, new Blob([new Uint8Array(assetBytes)]));
      }
    }
  }

  return { records, blobs };
}
