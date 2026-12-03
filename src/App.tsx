import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  Eye,
  FileUp,
  HelpCircle,
  Loader2,
  Microscope,
  Palette,
  Sparkles,
} from 'lucide-react';
import {
  ColormapName,
  DisplayRangeConfig,
  ExportOptions,
  LoadedFileEntry,
  PixelPoint,
  ProcessingSettings,
  ProfileLine,
  RulerPoints,
  Viewport2DLayer,
} from './types/vk4';
import { COLORMAP_OPTIONS } from './core/colormaps';
import { createDemoVk4Scan } from './core/vk4Parser';
import {
  createDefaultSettings,
  processScan,
  sampleProfileLine,
  unitMultiplierFromUm,
} from './core/processing';
import { baseNameWithoutExt } from './core/exporters/batch';
import { scanWorker } from './core/workerClient';
import {
  broadcastStorageEvent,
  clearBrowserCacheOnly,
  deleteFolderRecord,
  estimateRecordSize,
  exportWorkspaceBackupZip,
  getPersistenceState,
  getSavedStorageMode,
  getStorageEstimate,
  idbDeleteRecord,
  idbGetAllRecords,
  idbGetBlob,
  idbLoadDirHandle,
  idbPutRecord,
  idbSaveDirHandle,
  isNotFoundError,
  isQuotaError,
  isStorageInitialized,
  makeAssetFileName,
  markStorageInitialized,
  parseWorkspaceBackupZip,
  PersistState,
  queryFolderPermission,
  readFolderRecords,
  reconcileByUpdatedAt,
  requestFolderPermission,
  requestPersistence,
  SaveIndicatorState,
  SCHEMA_VERSION,
  setSavedStorageMode,
  StorageEstimateInfo,
  StorageMode,
  StoredScanRecord,
  subscribeStorageEvents,
  writeFolderRecord,
} from './core/storage';
import { FileSidebar } from './components/FileSidebar';
import { MetadataStatsPanel } from './components/MetadataStatsPanel';
import { Tool2D, Viewport2D } from './components/Viewport2D';
import { Viewport3D } from './components/Viewport3D';
import { ProfileChart } from './components/ProfileChart';
import { ProcessingPanel } from './components/ProcessingPanel';
import { ExportPanel } from './components/ExportPanel';
import {
  StorageFirstRunModal,
  StorageFooterMeter,
  StorageHeaderControls,
  StorageSettingsModal,
} from './components/StorageUI';

type ViewLayout = 'split' | '3d' | '2d';

const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  activeTab: 'stl',
  stl: {
    binary: true,
    solid: true,
    baseThickness: 25,
    downsample: 1,
    downsampleMethod: 'average',
    compressZip: false,
  },
  textured: {
    format: 'glb',
    downsample: 1,
    downsampleMethod: 'average',
    textureSource: 'rgb',
  },
  pointCloud: {
    format: 'ply',
    binary: true,
    includeRgb: true,
    includeIntensity: false,
  },
  csv: {
    layout: 'table',
    includeHeader: true,
    includeRgb: false,
    includeIntensity: false,
    precision: 4,
  },
};

function toStoredRecord(entry: LoadedFileEntry): StoredScanRecord {
  const isDemo = entry.scan.metadata.sourceFormat === 'demo';
  return {
    schemaVersion: SCHEMA_VERSION,
    id: entry.id,
    fileName: entry.fileName,
    fileSize: entry.fileSize,
    assetFileName: isDemo ? null : makeAssetFileName(entry.id, entry.fileName),
    isDemo,
    settings: entry.settings,
    updatedAt: entry.updatedAt,
  };
}

export default function App() {
  const [files, setFiles] = useState<LoadedFileEntry[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [viewLayout, setViewLayout] = useState<ViewLayout>('split');
  const [splitRatio, setSplitRatio] = useState<number>(50);
  const [rightTab, setRightTab] = useState<'calibrate' | 'export'>('calibrate');
  const [displayRangeConfig, setDisplayRangeConfig] = useState<DisplayRangeConfig>({
    minPct: 0,
    maxPct: 100,
  });
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [showShortcuts, setShowShortcuts] = useState<boolean>(false);
  const [colormap, setColormap] = useState<ColormapName>('turbo');
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const processSeqRef = useRef<Map<string, number>>(new Map());
  const [layer2D, setLayer2D] = useState<Viewport2DLayer>('height');
  const [tool2D, setTool2D] = useState<Tool2D>('pan');
  const [profileLine, setProfileLine] = useState<ProfileLine | null>(null);
  const [profileHoverIdx, setProfileHoverIdx] = useState<number | null>(null);
  const [ruler, setRuler] = useState<RulerPoints | null>(null);
  const [exportOptions, setExportOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Local-first storage state
  const [storageMode, setStorageMode] = useState<StorageMode>(() => getSavedStorageMode());
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [saveState, setSaveState] = useState<SaveIndicatorState>('idle');
  const [storageEstimate, setStorageEstimate] = useState<StorageEstimateInfo>({
    available: false,
    usage: 0,
    quota: 0,
    pct: 0,
  });
  const [persistState, setPersistState] = useState<PersistState>('unavailable');
  const [showFirstRunModal, setShowFirstRunModal] = useState(
    () => !isStorageInitialized()
  );
  const [showStorageModal, setShowStorageModal] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Refs for debounced saves & lifecycle flush
  const filesRef = useRef<LoadedFileEntry[]>(files);
  filesRef.current = files;
  const storageModeRef = useRef<StorageMode>(storageMode);
  storageModeRef.current = storageMode;
  const dirHandleRef = useRef<FileSystemDirectoryHandle | null>(dirHandle);
  dirHandleRef.current = dirHandle;
  const needsReconnectRef = useRef<boolean>(needsReconnect);
  needsReconnectRef.current = needsReconnect;

  const pendingSavesRef = useRef<Map<string, number>>(new Map());
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 5000);
  }, []);

  const refreshStorageMeters = useCallback(async () => {
    const [est, pers] = await Promise.all([
      getStorageEstimate(),
      getPersistenceState(),
    ]);
    setStorageEstimate(est);
    setPersistState(pers);
  }, []);

  const activeEntry = useMemo(
    () => files.find((f) => f.id === activeId) ?? null,
    [files, activeId]
  );

  const currentItemBytes = useMemo(() => {
    if (!activeEntry) return null;
    return estimateRecordSize(
      toStoredRecord(activeEntry),
      activeEntry.rawBlob?.size ?? activeEntry.fileSize
    );
  }, [activeEntry]);

  // Clear overlays when switching active scan
  useEffect(() => {
    setProfileLine(null);
    setProfileHoverIdx(null);
    setRuler(null);
  }, [activeId]);

  const handleStaleFolderFallback = useCallback(async () => {
    setDirHandle(null);
    setNeedsReconnect(false);
    setStorageMode('browser');
    setSavedStorageMode('browser');
    await idbSaveDirHandle(null).catch(() => {});
    showToast(
      'Linked folder was moved, deleted, or unplugged. Switched cleanly to Browser Cache (IndexedDB mirror preserved).'
    );
  }, [showToast]);

  const hydrateFromRecords = useCallback(
    async (
      records: StoredScanRecord[],
      blobOverride?: Map<string, Blob>
    ): Promise<LoadedFileEntry[]> => {
      const hydrated: LoadedFileEntry[] = [];
      for (const rec of records) {
        try {
          if (rec.isDemo) {
            const scan = createDemoVk4Scan();
            scan.id = rec.id;
            const mergedSettings = { ...createDefaultSettings(), ...rec.settings };
            const processed = await scanWorker.process(scan, mergedSettings);
            hydrated.push({
              id: rec.id,
              fileName: rec.fileName,
              fileSize: rec.fileSize,
              scan,
              settings: mergedSettings,
              processed,
              rawBlob: null,
              updatedAt: rec.updatedAt,
            });
            continue;
          }

          const blob = blobOverride?.get(rec.id) ?? (await idbGetBlob(rec.id));
          if (!blob) continue;
          const buf = await blob.arrayBuffer();
          const scan = await scanWorker.parseFile(buf, rec.fileName);
          scan.id = rec.id;
          const mergedSettings = { ...createDefaultSettings(), ...rec.settings };
          const processed = await scanWorker.process(scan, mergedSettings);
          hydrated.push({
            id: rec.id,
            fileName: rec.fileName,
            fileSize: rec.fileSize,
            scan,
            settings: mergedSettings,
            processed,
            rawBlob: blob,
            updatedAt: rec.updatedAt,
          });
        } catch {
          // Skip unreadable or missing cached entry without breaking remaining scans
        }
      }
      return hydrated;
    },
    []
  );

  const persistEntryNow = useCallback(
    async (entry: LoadedFileEntry, includeBlob: boolean) => {
      const rec = toStoredRecord(entry);
      const blobToWrite = includeBlob ? entry.rawBlob ?? null : undefined;
      setSaveState('saving');

      try {
        await idbPutRecord(rec, blobToWrite);
      } catch (err) {
        setSaveState('error');
        if (isQuotaError(err)) {
          showToast(
            'Browser storage quota exceeded! Export a backup or remove old scans.'
          );
        } else {
          showToast(
            `IndexedDB save failed: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        return;
      }

      if (storageModeRef.current === 'folder') {
        const handle = dirHandleRef.current;
        if (!handle || needsReconnectRef.current) {
          setSaveState('cached-disconnected');
          await refreshStorageMeters();
          return;
        }
        try {
          await writeFolderRecord(
            handle,
            rec,
            includeBlob ? entry.rawBlob ?? null : undefined
          );
          setSaveState('saved');
        } catch (err) {
          if (isNotFoundError(err)) {
            await handleStaleFolderFallback();
            setSaveState('saved');
          } else {
            setNeedsReconnect(true);
            setSaveState('cached-disconnected');
            showToast('Folder write unavailable; saved safely in Browser Cache mirror.');
          }
        }
      } else {
        setSaveState('saved');
      }

      broadcastStorageEvent({
        type: 'record-saved',
        id: entry.id,
        updatedAt: entry.updatedAt,
      });
      await refreshStorageMeters();
    },
    [handleStaleFolderFallback, refreshStorageMeters, showToast]
  );

  const flushPendingSaves = useCallback(() => {
    for (const [id, timerId] of pendingSavesRef.current.entries()) {
      window.clearTimeout(timerId);
      pendingSavesRef.current.delete(id);
      const entry = filesRef.current.find((f) => f.id === id);
      if (entry) {
        void persistEntryNow(entry, false);
      }
    }
  }, [persistEntryNow]);

  const scheduleDebouncedSave = useCallback(
    (entry: LoadedFileEntry) => {
      const prevTimer = pendingSavesRef.current.get(entry.id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      setSaveState('saving');

      const timer = window.setTimeout(() => {
        pendingSavesRef.current.delete(entry.id);
        const latest = filesRef.current.find((f) => f.id === entry.id) ?? entry;
        void persistEntryNow(latest, false);
      }, 300);

      pendingSavesRef.current.set(entry.id, timer);
    },
    [persistEntryNow]
  );

  // Flush debounced writes on tab hide / close
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushPendingSaves();
    };
    const onPageHide = () => flushPendingSaves();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushPendingSaves]);

  const syncRecordsIncremental = useCallback(
    async (records: StoredScanRecord[], blobOverride?: Map<string, Blob>) => {
      const existingById = new Map(filesRef.current.map((f) => [f.id, f]));
      const needHydrate: StoredScanRecord[] = [];
      const kept = new Map<string, LoadedFileEntry>();

      for (const rec of records) {
        const cur = existingById.get(rec.id);
        if (cur && cur.updatedAt === rec.updatedAt) {
          kept.set(rec.id, cur);
        } else {
          needHydrate.push(rec);
        }
      }

      const hydratedNew =
        needHydrate.length > 0
          ? await hydrateFromRecords(needHydrate, blobOverride)
          : [];
      const newById = new Map(hydratedNew.map((h) => [h.id, h]));

      const finalList: LoadedFileEntry[] = [];
      for (const rec of records) {
        const entry = kept.get(rec.id) ?? newById.get(rec.id);
        if (entry) finalList.push(entry);
      }

      const changed =
        finalList.length !== filesRef.current.length ||
        finalList.some(
          (item, i) =>
            filesRef.current[i]?.id !== item.id ||
            filesRef.current[i]?.updatedAt !== item.updatedAt
        );

      if (changed) {
        setFiles(finalList);
        setActiveId((cur) =>
          cur && finalList.some((h) => h.id === cur)
            ? cur
            : finalList[0]?.id ?? null
        );
      }
    },
    [hydrateFromRecords]
  );

  const reconcileAndLoadFolder = useCallback(
    async (handle: FileSystemDirectoryHandle, silent = false) => {
      try {
        const idbRecords = await idbGetAllRecords();
        const folderRes = await readFolderRecords(handle);
        const rec = reconcileByUpdatedAt(idbRecords, folderRes.records);

        for (const toDisk of rec.pushToFolder) {
          const b = toDisk.isDemo ? null : await idbGetBlob(toDisk.id);
          await writeFolderRecord(handle, toDisk, b);
        }
        for (const toIdb of rec.pullToIdb) {
          const b = folderRes.blobs.get(toIdb.id);
          await idbPutRecord(toIdb, b ?? (toIdb.isDemo ? null : undefined));
        }

        await syncRecordsIncremental(rec.merged, folderRes.blobs);
        setNeedsReconnect(false);
        setSaveState('saved');
        await refreshStorageMeters();

        if (!silent && folderRes.skippedCorruptCount > 0) {
          showToast(
            `Loaded folder (skipped ${folderRes.skippedCorruptCount} malformed JSON file(s)).`
          );
        }
      } catch (err) {
        if (isNotFoundError(err)) {
          await handleStaleFolderFallback();
        } else if (!silent) {
          showToast(
            `Folder sync failed: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    },
    [handleStaleFolderFallback, refreshStorageMeters, showToast, syncRecordsIncremental]
  );

  // Initial startup hydration & storage check
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await refreshStorageMeters();
      const mode = getSavedStorageMode();
      const idbRecords = await idbGetAllRecords();
      if (cancelled) return;

      if (idbRecords.length > 0) {
        const hydrated = await hydrateFromRecords(idbRecords);
        if (!cancelled && hydrated.length > 0) {
          setFiles(hydrated);
          setActiveId(hydrated[0].id);
        }
      }

      if (mode === 'folder') {
        const handle = await idbLoadDirHandle();
        if (cancelled) return;
        if (!handle) {
          setStorageMode('browser');
          setSavedStorageMode('browser');
          return;
        }
        setDirHandle(handle);
        try {
          const perm = await queryFolderPermission(handle);
          if (cancelled) return;
          if (perm === 'granted') {
            await reconcileAndLoadFolder(handle, true);
          } else {
            setNeedsReconnect(true);
            setSaveState('cached-disconnected');
          }
        } catch (err) {
          if (isNotFoundError(err)) {
            await handleStaleFolderFallback();
          } else {
            setNeedsReconnect(true);
            setSaveState('cached-disconnected');
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    handleStaleFolderFallback,
    hydrateFromRecords,
    reconcileAndLoadFolder,
    refreshStorageMeters,
  ]);

  // Reload external edits on window focus in folder mode
  useEffect(() => {
    const onFocus = async () => {
      if (storageModeRef.current !== 'folder' || !dirHandleRef.current) return;
      try {
        const perm = await queryFolderPermission(dirHandleRef.current);
        if (perm === 'granted' && !needsReconnectRef.current) {
          await reconcileAndLoadFolder(dirHandleRef.current, true);
        }
      } catch (err) {
        if (isNotFoundError(err)) await handleStaleFolderFallback();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [handleStaleFolderFallback, reconcileAndLoadFolder]);

  // Multi-tab BroadcastChannel sync (diff-skips unchanged scans)
  useEffect(() => {
    return subscribeStorageEvents(async (msg) => {
      if (msg.type === 'storage-mode') {
        setStorageMode(msg.mode);
        return;
      }
      const idbRecords = await idbGetAllRecords();
      await syncRecordsIncremental(idbRecords);
      await refreshStorageMeters();
    });
  }, [refreshStorageMeters, syncRecordsIncremental]);

  // ---------- Storage Actions ----------
  const handleChooseBrowserMode = useCallback(async () => {
    markStorageInitialized();
    setShowFirstRunModal(false);
    setStorageMode('browser');
    setSavedStorageMode('browser');
    setNeedsReconnect(false);
    setSaveState('idle');
    broadcastStorageEvent({ type: 'storage-mode', mode: 'browser' });
    await refreshStorageMeters();
  }, [refreshStorageMeters]);

  const handleChooseFolderMode = useCallback(
    async (migrateExisting = true) => {
      markStorageInitialized();
      setShowFirstRunModal(false);
      if (!window.showDirectoryPicker) {
        showToast('Direct Local Folder is unsupported here; using Browser Cache.');
        await handleChooseBrowserMode();
        return;
      }

      try {
        const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
        await idbSaveDirHandle(handle);
        setDirHandle(handle);
        setStorageMode('folder');
        setSavedStorageMode('folder');
        setNeedsReconnect(false);
        broadcastStorageEvent({ type: 'storage-mode', mode: 'folder' });

        if (migrateExisting && filesRef.current.length > 0) {
          for (const entry of filesRef.current) {
            await writeFolderRecord(
              handle,
              toStoredRecord(entry),
              entry.rawBlob ?? null
            );
          }
        }
        await reconcileAndLoadFolder(handle);
        showToast(`Connected to folder "${handle.name}".`);
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name !== 'AbortError') {
          showToast(
            `Could not open folder: ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    },
    [handleChooseBrowserMode, reconcileAndLoadFolder, showToast]
  );

  const handleReconnectFolder = useCallback(async () => {
    const handle = dirHandleRef.current;
    if (!handle) return;
    try {
      const perm = await requestFolderPermission(handle);
      if (perm === 'granted') {
        await reconcileAndLoadFolder(handle);
        showToast(`Reconnected to "${handle.name}".`);
      } else {
        showToast('Folder permission denied; edits remain cached in Browser Cache.');
      }
    } catch (err) {
      if (isNotFoundError(err)) {
        await handleStaleFolderFallback();
      } else {
        showToast(
          `Reconnect failed: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }, [handleStaleFolderFallback, reconcileAndLoadFolder, showToast]);

  const handleRequestPersist = useCallback(async () => {
    const res = await requestPersistence();
    setPersistState(res.state);
    if (res.granted) {
      showToast('🔒 Offline storage locked — browser will not auto-evict your data.');
    } else {
      showToast(
        '⚠️ Browser kept best-effort mode. Install as a PWA, bookmark this app, or use Direct Local Folder.'
      );
    }
  }, [showToast]);

  const handleExportBackup = useCallback(async () => {
    try {
      const records = await idbGetAllRecords();
      const zipBlob = await exportWorkspaceBackupZip(records, idbGetBlob);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vk4viewer_backup_${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showToast('Workspace backup .zip downloaded.');
    } catch (err) {
      showToast(`Backup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [showToast]);

  const handleImportBackup = useCallback(
    async (file: File, strategy: 'merge' | 'replace') => {
      try {
        const { records, blobs } = await parseWorkspaceBackupZip(file);
        if (strategy === 'replace') {
          const existing = await idbGetAllRecords();
          for (const ex of existing) {
            await idbDeleteRecord(ex.id);
          }
        }
        for (const rec of records) {
          const b = blobs.get(rec.id) ?? null;
          await idbPutRecord(rec, rec.isDemo ? null : b);
          if (
            storageModeRef.current === 'folder' &&
            dirHandleRef.current &&
            !needsReconnectRef.current
          ) {
            await writeFolderRecord(dirHandleRef.current, rec, b);
          }
        }
        const allRecs = await idbGetAllRecords();
        const hydrated = await hydrateFromRecords(allRecs, blobs);
        setFiles(hydrated);
        setActiveId(hydrated[0]?.id ?? null);
        await refreshStorageMeters();
        showToast(`Imported ${records.length} scan(s) (${strategy}).`);
      } catch (err) {
        showToast(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [hydrateFromRecords, refreshStorageMeters, showToast]
  );

  const handleClearBrowserCache = useCallback(async () => {
    await clearBrowserCacheOnly();
    setFiles([]);
    setActiveId(null);
    setDirHandle(null);
    setNeedsReconnect(false);
    setStorageMode('browser');
    setSaveState('idle');
    setShowStorageModal(false);
    broadcastStorageEvent({ type: 'workspace-cleared' });
    await refreshStorageMeters();
    showToast('Browser Cache cleared (Direct Local Folder files untouched).');
  }, [refreshStorageMeters, showToast]);

  // ---------- File Loading, Updating & Removing ----------
  const loadRawFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList).filter((f) => /\.(vk4|vk6)$/i.test(f.name));
      if (incoming.length === 0) {
        setErrorMsg('Please select valid .vk4 or .vk6 files.');
        return;
      }

      setErrorMsg(null);
      const loaded: LoadedFileEntry[] = [];

      for (const file of incoming) {
        try {
          setLoadingMsg(`Parsing ${file.name}...`);
          const buffer = await file.arrayBuffer();
          const rawBlob = new Blob([buffer]);
          const scan = await scanWorker.parseFile(buffer, file.name);
          const settings = createDefaultSettings();
          setLoadingMsg(`Processing ${file.name}...`);
          const processed = await scanWorker.process(scan, settings);
          const entry: LoadedFileEntry = {
            id: scan.id,
            fileName: file.name,
            fileSize: file.size,
            scan,
            settings,
            processed,
            rawBlob,
            updatedAt: Date.now(),
          };
          loaded.push(entry);
          await persistEntryNow(entry, true);
        } catch (err) {
          setErrorMsg(
            `Failed to load "${file.name}": ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }
      }

      setLoadingMsg(null);
      if (loaded.length > 0) {
        setFiles((prev) => [...prev, ...loaded]);
        setActiveId(loaded[0].id);
      }
    },
    [persistEntryNow]
  );

  const handleLoadDemo = useCallback(async () => {
    setErrorMsg(null);
    const scan = createDemoVk4Scan();
    const settings = createDefaultSettings();
    const processed = processScan(scan, settings);
    const entry: LoadedFileEntry = {
      id: scan.id,
      fileName: scan.metadata.fileName,
      fileSize: 0,
      scan,
      settings,
      processed,
      rawBlob: null,
      updatedAt: Date.now(),
    };
    setFiles((prev) => [...prev, entry]);
    setActiveId(entry.id);
    await persistEntryNow(entry, false);
  }, [persistEntryNow]);

  // Global keyboard shortcuts (1-5 tools, F fit view, V cycle layout, Esc reset)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '1') setTool2D('pan');
      else if (e.key === '2') setTool2D('roi');
      else if (e.key === '3') setTool2D('profile');
      else if (e.key === '4') setTool2D('ruler');
      else if (e.key === '5') setTool2D('three-point');
      else if (e.key === 'f' || e.key === 'F') setFitTrigger((n) => n + 1);
      else if (e.key === 'v' || e.key === 'V') {
        setViewLayout((cur) =>
          cur === 'split' ? '3d' : cur === '3d' ? '2d' : 'split'
        );
      } else if (e.key === 'Escape') {
        setProfileLine(null);
        setProfileHoverIdx(null);
        setRuler(null);
        setTool2D('pan');
        setShowShortcuts(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const updateActiveSettings = useCallback(
    async (nextSettings: ProcessingSettings) => {
      if (!activeEntry) return;
      const targetId = activeEntry.id;
      const targetScan = activeEntry.scan;
      const prevSettings = activeEntry.settings;
      const updatedAt = Date.now();

      // Rescale STL baseThickness automatically when output unit changes
      if (nextSettings.unit !== prevSettings.unit) {
        const ratio =
          unitMultiplierFromUm(nextSettings.unit) /
          unitMultiplierFromUm(prevSettings.unit);
        setExportOptions((prev) => ({
          ...prev,
          stl: {
            ...prev.stl,
            baseThickness: Number((prev.stl.baseThickness * ratio).toPrecision(4)),
          },
        }));
      }

      // Clear pixel-space overlays when ROI or stride changes
      const roiChanged =
        JSON.stringify(nextSettings.roi) !== JSON.stringify(prevSettings.roi);
      if (roiChanged || nextSettings.stride !== prevSettings.stride) {
        setProfileLine(null);
        setProfileHoverIdx(null);
        setRuler(null);
      }

      const seq = (processSeqRef.current.get(targetId) ?? 0) + 1;
      processSeqRef.current.set(targetId, seq);

      const optimisticEntry: LoadedFileEntry = {
        ...activeEntry,
        settings: nextSettings,
        updatedAt,
      };

      setFiles((prev) =>
        prev.map((f) =>
          f.id === targetId ? { ...f, settings: nextSettings, updatedAt } : f
        )
      );
      scheduleDebouncedSave(optimisticEntry);

      try {
        const processed = await scanWorker.process(targetScan, nextSettings);
        // Ignore stale worker resolution if a newer update was queued
        if (processSeqRef.current.get(targetId) !== seq) return;
        setFiles((prev) =>
          prev.map((f) =>
            f.id === targetId
              ? { ...f, settings: nextSettings, processed, updatedAt }
              : f
          )
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    },
    [activeEntry, scheduleDebouncedSave]
  );

  const handleRemoveFile = useCallback(
    async (id: string) => {
      const target = filesRef.current.find((f) => f.id === id);
      const pending = pendingSavesRef.current.get(id);
      if (pending !== undefined) {
        window.clearTimeout(pending);
        pendingSavesRef.current.delete(id);
      }

      setFiles((prev) => {
        const remaining = prev.filter((f) => f.id !== id);
        if (activeId === id) {
          setActiveId(remaining[0]?.id ?? null);
        }
        return remaining;
      });

      await idbDeleteRecord(id).catch(() => {});
      if (
        storageModeRef.current === 'folder' &&
        dirHandleRef.current &&
        !needsReconnectRef.current &&
        target
      ) {
        const assetName =
          target.scan.metadata.sourceFormat === 'demo'
            ? null
            : makeAssetFileName(id, target.fileName);
        await deleteFolderRecord(dirHandleRef.current, id, assetName).catch((err) => {
          if (isNotFoundError(err)) void handleStaleFolderFallback();
        });
      }
      broadcastStorageEvent({ type: 'record-deleted', id });
      await refreshStorageMeters();
    },
    [activeId, handleStaleFolderFallback, refreshStorageMeters]
  );

  const handleAddThreePoint = useCallback(
    (pt: PixelPoint) => {
      if (!activeEntry) return;
      const cur = activeEntry.settings.threePoints;
      const nextPts = cur.length >= 3 ? [pt] : [...cur, pt];
      updateActiveSettings({
        ...activeEntry.settings,
        leveling: 'three-point',
        threePoints: nextPts,
      });
    },
    [activeEntry, updateActiveSettings]
  );

  const profileSamples = useMemo(() => {
    if (!activeEntry?.processed || !profileLine) return null;
    return sampleProfileLine(activeEntry.processed, profileLine);
  }, [activeEntry?.processed, profileLine]);

  const profileHoverPoint = useMemo(() => {
    if (!profileSamples || profileHoverIdx === null) return null;
    const s = profileSamples[profileHoverIdx];
    return s ? { col: s.col, row: s.row } : null;
  }, [profileSamples, profileHoverIdx]);

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden bg-[#0b0f17] text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer.files.length > 0) {
          loadRawFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Top Workstation Header */}
      <header className="h-11 shrink-0 flex items-center justify-between px-3 border-b border-slate-800 bg-slate-900/95 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-500/40 flex items-center justify-center shrink-0">
            <Microscope className="w-4 h-4 text-sky-400" />
          </div>
          <div className="leading-tight truncate">
            <h1 className="text-xs font-semibold tracking-wide text-slate-100">
              VK4 Viewer & Extractor
            </h1>
            <p className="text-[10px] text-slate-400 truncate">
              Keyence .vk4 / .vk6 Confocal Height Inspector & Mesh/Point Exporter
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {loadingMsg && (
            <span className="inline-flex items-center gap-1.5 text-xs text-sky-300 font-mono">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {loadingMsg}
            </span>
          )}
          {errorMsg && (
            <span className="text-xs text-rose-300 bg-rose-500/15 border border-rose-500/40 px-2.5 py-0.5 rounded max-w-xs truncate">
              {errorMsg}
            </span>
          )}

          <StorageHeaderControls
            mode={storageMode}
            folderName={dirHandle?.name ?? null}
            needsReconnect={needsReconnect}
            saveState={saveState}
            onReconnectFolder={handleReconnectFolder}
            onReloadFromFolder={() => {
              if (dirHandle) void reconcileAndLoadFolder(dirHandle);
            }}
            onOpenSettings={() => setShowStorageModal(true)}
          />

          {/* Global Colormap + 2-98% Contrast Clamp */}
          <div className="flex items-center gap-1">
            <label className="flex items-center gap-1.5 text-xs text-slate-300">
              <Palette className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={colormap}
                onChange={(e) => setColormap(e.target.value as ColormapName)}
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
              >
                {COLORMAP_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() =>
                setDisplayRangeConfig((cur) =>
                  cur.minPct === 2 && cur.maxPct === 98
                    ? { minPct: 0, maxPct: 100 }
                    : { minPct: 2, maxPct: 98 }
                )
              }
              className={`px-2 py-1 rounded text-[11px] font-mono border transition cursor-pointer ${
                displayRangeConfig.minPct > 0 || displayRangeConfig.maxPct < 100
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-300 font-semibold'
                  : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
              title="Toggle 2%–98% percentile contrast clamp"
            >
              2–98%
            </button>

            <div className="relative">
              <button
                onClick={() => setShowShortcuts((s) => !s)}
                className="p-1 rounded bg-slate-950 border border-slate-700 text-slate-400 hover:text-sky-300 cursor-pointer"
                title="Keyboard shortcuts"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
              {showShortcuts && (
                <div className="absolute right-0 mt-1.5 w-56 p-2.5 rounded-lg bg-slate-900 border border-slate-700 shadow-2xl z-50 text-[11px] space-y-1 font-mono">
                  <div className="font-sans font-semibold text-slate-200 mb-1">
                    Keyboard Shortcuts
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span className="text-sky-300">1 – 5</span>
                    <span>Inspect / ROI / Prof / Ruler / 3-Pt</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span className="text-sky-300">F</span>
                    <span>Fit 2D view</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span className="text-sky-300">V</span>
                    <span>Cycle Split / 3D / 2D</span>
                  </div>
                  <div className="flex justify-between text-slate-300">
                    <span className="text-sky-300">Esc</span>
                    <span>Clear overlays &amp; reset tool</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* View Mode Toggle */}
          <div className="inline-flex rounded-md bg-slate-950 border border-slate-700 p-0.5 text-xs">
            {(
              [
                { id: 'split', label: 'Split 2D+3D', icon: Columns2 },
                { id: '3d', label: '3D Only', icon: Eye },
                { id: '2d', label: '2D Only', icon: Eye },
              ] as const
            ).map((v) => {
              const Icon = v.icon;
              return (
                <button
                  key={v.id}
                  onClick={() => setViewLayout(v.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                    viewLayout === v.id
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{v.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main 3-Column Workstation */}
      <div className="flex-1 min-h-0 flex">
        {/* Left Sidebar: Files + Stats/Metadata + Storage Footer */}
        <aside className="w-64 shrink-0 flex flex-col border-r border-slate-800 bg-slate-900/60 min-h-0">
          <FileSidebar
            files={files}
            activeId={activeId}
            onSelect={setActiveId}
            onRemove={handleRemoveFile}
            onUploadFiles={loadRawFiles}
            onLoadDemo={handleLoadDemo}
          />
          {activeEntry?.processed ? (
            <MetadataStatsPanel
              metadata={activeEntry.scan.metadata}
              processed={activeEntry.processed}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-4 text-center text-xs text-slate-500">
              Load a .vk4 or .vk6 scan to inspect surface roughness stats &amp; microscope metadata.
            </div>
          )}
          <StorageFooterMeter
            mode={storageMode}
            estimate={storageEstimate}
            currentItemBytes={currentItemBytes}
            persistState={persistState}
            onRequestPersist={handleRequestPersist}
            onOpenSettings={() => setShowStorageModal(true)}
          />
        </aside>

        {/* Center Stage: Viewports + Cross-section Profile */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {activeEntry?.processed ? (
            <>
              <div ref={splitContainerRef} className="flex-1 min-h-0 flex">
                {(viewLayout === 'split' || viewLayout === '2d') && (
                  <div
                    style={viewLayout === 'split' ? { width: `${splitRatio}%` } : undefined}
                    className={`${
                      viewLayout === 'split' ? 'shrink-0' : 'w-full'
                    } h-full min-w-0`}
                  >
                    <Viewport2D
                      scan={activeEntry.scan}
                      processed={activeEntry.processed}
                      colormap={colormap}
                      displayRangeConfig={displayRangeConfig}
                      fitTrigger={fitTrigger}
                      layer={layer2D}
                      onLayerChange={setLayer2D}
                      activeTool={tool2D}
                      onToolChange={setTool2D}
                      roi={activeEntry.settings.roi}
                      onRoiChange={(roi) =>
                        updateActiveSettings({ ...activeEntry.settings, roi })
                      }
                      profileLine={profileLine}
                      onProfileLineChange={setProfileLine}
                      profileHoverPoint={profileHoverPoint}
                      ruler={ruler}
                      onRulerChange={setRuler}
                      threePoints={activeEntry.settings.threePoints}
                      onAddThreePoint={handleAddThreePoint}
                    />
                  </div>
                )}

                {viewLayout === 'split' && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    title="Drag to resize 2D / 3D split (double-click to reset 50/50)"
                    onDoubleClick={() => setSplitRatio(50)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      const container = splitContainerRef.current;
                      if (!container) return;
                      const onMove = (ev: MouseEvent) => {
                        const rect = container.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const pct = ((ev.clientX - rect.left) / rect.width) * 100;
                        setSplitRatio(Math.min(80, Math.max(20, pct)));
                      };
                      const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                      };
                      window.addEventListener('mousemove', onMove);
                      window.addEventListener('mouseup', onUp);
                    }}
                    className="w-1.5 shrink-0 cursor-col-resize bg-slate-800 hover:bg-sky-500/70 transition-colors flex items-center justify-center group"
                  >
                    <div className="w-0.5 h-8 rounded-full bg-slate-600 group-hover:bg-sky-200" />
                  </div>
                )}

                {(viewLayout === 'split' || viewLayout === '3d') && (
                  <div className="flex-1 h-full min-w-0">
                    <Viewport3D
                      scan={activeEntry.scan}
                      processed={activeEntry.processed}
                      colormap={colormap}
                      displayRangeConfig={displayRangeConfig}
                      fileBaseName={baseNameWithoutExt(activeEntry.fileName)}
                    />
                  </div>
                )}
              </div>

              {profileSamples && (
                <ProfileChart
                  samples={profileSamples}
                  unit={activeEntry.processed.unit}
                  fileBaseName={baseNameWithoutExt(activeEntry.fileName)}
                  onHoverIndex={setProfileHoverIdx}
                  onClose={() => {
                    setProfileLine(null);
                    setProfileHoverIdx(null);
                  }}
                />
              )}
            </>
          ) : (
            <EmptyDropState onDropFiles={loadRawFiles} onLoadDemo={handleLoadDemo} />
          )}
        </main>

        {/* Right Inspector: Tabbed Calibrate & Export */}
        <aside className="w-76 shrink-0 flex flex-col border-l border-slate-800 bg-slate-900/60 min-h-0 overflow-hidden">
          {activeEntry?.processed ? (
            <>
              <div className="grid grid-cols-2 gap-1 p-1.5 border-b border-slate-800 bg-slate-900/90 shrink-0">
                <button
                  onClick={() => setRightTab('calibrate')}
                  className={`py-1.5 px-2 rounded-md text-xs font-medium transition cursor-pointer ${
                    rightTab === 'calibrate'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  Calibrate
                </button>
                <button
                  onClick={() => setRightTab('export')}
                  className={`py-1.5 px-2 rounded-md text-xs font-medium transition flex items-center justify-center gap-1.5 cursor-pointer ${
                    rightTab === 'export'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  <span>Export</span>
                  <span className="px-1.5 py-0.2 rounded text-[10px] font-mono uppercase bg-slate-800 text-sky-300">
                    {exportOptions.activeTab === 'images'
                      ? '2D'
                      : exportOptions.activeTab}
                  </span>
                </button>
              </div>

              {rightTab === 'calibrate' ? (
                <div className="flex-1 overflow-y-auto min-h-0">
                  <ProcessingPanel
                    settings={activeEntry.settings}
                    appliedTilt={activeEntry.processed.appliedTilt}
                    histogram={activeEntry.processed.histogram}
                    displayRangeConfig={displayRangeConfig}
                    onDisplayRangeChange={setDisplayRangeConfig}
                    onChange={updateActiveSettings}
                    onStartThreePointPick={() => {
                      setTool2D('three-point');
                      if (viewLayout === '3d') setViewLayout('split');
                    }}
                  />
                </div>
              ) : (
                <ExportPanel
                  scan={activeEntry.scan}
                  processed={activeEntry.processed}
                  allFiles={files}
                  colormap={colormap}
                  options={exportOptions}
                  onChange={setExportOptions}
                />
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center p-5 text-center text-xs text-slate-500">
              Calibration controls and STL / Point Cloud / CSV exporters activate once a scan is
              loaded.
            </div>
          )}
        </aside>
      </div>

      {/* First-Run Local Storage Choice Modal */}
      <StorageFirstRunModal
        open={showFirstRunModal}
        onChooseBrowser={handleChooseBrowserMode}
        onChooseFolder={() => handleChooseFolderMode(true)}
      />

      {/* Storage Options, Backup & Persistence Modal */}
      <StorageSettingsModal
        open={showStorageModal}
        onClose={() => setShowStorageModal(false)}
        mode={storageMode}
        folderName={dirHandle?.name ?? null}
        needsReconnect={needsReconnect}
        estimate={storageEstimate}
        persistState={persistState}
        savedCount={files.length}
        onSwitchToBrowser={handleChooseBrowserMode}
        onSwitchToFolder={handleChooseFolderMode}
        onReconnectFolder={handleReconnectFolder}
        onRequestPersist={handleRequestPersist}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onClearBrowserCache={handleClearBrowserCache}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-slate-900 border border-sky-500/50 text-xs text-slate-100 shadow-2xl">
          {toastMsg}
        </div>
      )}

      {/* Global Drag Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-50 bg-sky-950/75 backdrop-blur-xs border-2 border-dashed border-sky-400 flex flex-col items-center justify-center pointer-events-none">
          <FileUp className="w-12 h-12 text-sky-300 mb-3" />
          <p className="text-base font-semibold text-sky-100">
            Drop .vk4 or .vk6 files anywhere to open
          </p>
        </div>
      )}
    </div>
  );
}

const EmptyDropState: React.FC<{
  onDropFiles: (files: FileList) => void;
  onLoadDemo: () => void;
}> = ({ onDropFiles, onLoadDemo }) => {
  return (
    <div className="flex-1 flex items-center justify-center p-8 bg-[#090d14]">
      <div className="max-w-md w-full p-8 rounded-2xl border border-dashed border-slate-700 bg-slate-900/50 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
          <Microscope className="w-6 h-6 text-sky-400" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-slate-100">
            Open a Keyence VK4 / VK6 Scan
          </h2>
          <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
            Drag &amp; drop one or more <code className="text-sky-300">.vk4</code> or{' '}
            <code className="text-sky-300">.vk6</code> files anywhere in this window. Everything
            runs 100% locally in your browser — no files are uploaded.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2.5 pt-1">
          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs transition cursor-pointer">
            <FileUp className="w-4 h-4" />
            <span>Browse Files</span>
            <input
              type="file"
              accept=".vk4,.vk6"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onDropFiles(e.target.files);
                }
              }}
            />
          </label>
          <button
            onClick={onLoadDemo}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 font-medium text-xs transition cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Load Demo Scan</span>
          </button>
        </div>
      </div>
    </div>
  );
};
