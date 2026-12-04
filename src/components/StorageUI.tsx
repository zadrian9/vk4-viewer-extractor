import React, { useRef, useState } from 'react';
import {
  Archive,
  Database,
  Download,
  FolderOpen,
  Globe,
  HardDrive,
  Lock,
  RefreshCw,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  formatStorageBytes,
  isFolderModeSupported,
  PersistState,
  SaveIndicatorState,
  StorageEstimateInfo,
  StorageMode,
} from '../core/storage';

// ---------- Header Storage Status Pill & Controls ----------
interface StorageHeaderControlsProps {
  mode: StorageMode;
  folderName: string | null;
  needsReconnect: boolean;
  saveState: SaveIndicatorState;
  onReconnectFolder: () => void;
  onReloadFromFolder: () => void;
  onOpenSettings: () => void;
  canInstall?: boolean;
  onInstallApp?: () => void;
}

export const StorageHeaderControls: React.FC<StorageHeaderControlsProps> = ({
  mode,
  folderName,
  needsReconnect,
  saveState,
  onReconnectFolder,
  onReloadFromFolder,
  onOpenSettings,
  canInstall,
  onInstallApp,
}) => {
  const saveBadge = (() => {
    switch (saveState) {
      case 'saving':
        return { text: 'Saving…', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' };
      case 'saved':
        return { text: 'Saved', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' };
      case 'cached-disconnected':
        return {
          text: 'Cached — Reconnect Folder',
          cls: 'text-amber-300 border-amber-500/40 bg-amber-500/15',
        };
      case 'error':
        return { text: 'Save Error', cls: 'text-rose-300 border-rose-500/40 bg-rose-500/15' };
      default:
        return null;
    }
  })();

  return (
    <div className="flex items-center gap-1.5">
      <button
        onClick={onOpenSettings}
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-slate-950 border border-slate-700 hover:border-sky-500/60 text-[11px] text-slate-200 transition cursor-pointer"
        title="Local-First Storage Options"
      >
        {mode === 'folder' ? (
          <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
        ) : (
          <Globe className="w-3.5 h-3.5 text-sky-400" />
        )}
        <span className="max-w-28 truncate">
          {mode === 'folder' ? folderName || 'Local Folder' : 'Browser Cache'}
        </span>
      </button>

      {saveBadge && (
        <span
          className={`px-2 py-0.5 rounded border text-[10px] font-mono ${saveBadge.cls}`}
        >
          {saveBadge.text}
        </span>
      )}

      <button
        id="folderReconnectBtn"
        hidden={!(mode === 'folder' && needsReconnect)}
        onClick={onReconnectFolder}
        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 text-[11px] font-medium cursor-pointer"
      >
        <Unlock className="w-3 h-3" />
        Reconnect Folder
      </button>

      <button
        hidden={!(mode === 'folder' && !needsReconnect)}
        onClick={onReloadFromFolder}
        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-sky-300 text-[11px] cursor-pointer"
        title="Reload external edits from linked folder"
      >
        <RefreshCw className="w-3 h-3" />
        Reload
      </button>

      {canInstall && onInstallApp && (
        <button
          onClick={onInstallApp}
          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/50 text-sky-300 text-[11px] font-medium cursor-pointer"
          title="Install VK4 Viewer as an offline desktop/PWA app"
        >
          <Download className="w-3 h-3" />
          Install App
        </button>
      )}
    </div>
  );
};

// ---------- Sidebar Footer: Live Browser Storage Meter & Lock ----------
interface StorageFooterMeterProps {
  mode: StorageMode;
  estimate: StorageEstimateInfo;
  currentItemBytes: number | null;
  persistState: PersistState;
  onRequestPersist: () => void;
  onOpenSettings: () => void;
}

export const StorageFooterMeter: React.FC<StorageFooterMeterProps> = ({
  mode,
  estimate,
  currentItemBytes,
  persistState,
  onRequestPersist,
  onOpenSettings,
}) => {
  const barWidthPct =
    estimate.usage > 0 ? Math.max(2, Math.min(100, estimate.pct)) : 0;

  const barColor =
    estimate.pct > 80
      ? 'bg-red-500'
      : estimate.pct > 50
        ? 'bg-amber-500'
        : 'bg-sky-400';

  return (
    <div className="shrink-0 border-t border-slate-800 bg-slate-950/80 p-2.5 space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-sky-300 font-medium truncate cursor-pointer"
          title="Open Local Storage Settings"
        >
          <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="truncate">
            {estimate.available
              ? mode === 'folder'
                ? `Mirror: ${formatStorageBytes(estimate.usage)}`
                : `${formatStorageBytes(estimate.usage)} used`
              : 'Local IndexedDB'}
          </span>
        </button>

        {currentItemBytes !== null && (
          <span className="font-mono tabular-nums text-[10px] text-slate-400 shrink-0">
            Cur: {formatStorageBytes(currentItemBytes)}
          </span>
        )}
      </div>

      {estimate.available && (
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${barColor}`}
              style={{ width: `${barWidthPct}%` }}
            />
          </div>
          {estimate.quota > 0 && (
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-slate-500">
              <span>{estimate.pct.toFixed(1)}% of quota</span>
              <span>{formatStorageBytes(estimate.quota)}</span>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span
          id="persistStatus"
          className="text-[10px] text-slate-400 truncate"
          title={
            persistState === 'persisted'
              ? 'Persistent storage locked — browser will not auto-evict'
              : persistState === 'best-effort'
                ? 'Best-effort storage (browser-managed)'
                : 'Persistence API unavailable (requires https:// or localhost)'
          }
        >
          {persistState === 'persisted'
            ? '🔒 Persistent (Locked)'
            : persistState === 'best-effort'
              ? '🔓 Best-Effort'
              : 'Persistence unavailable'}
        </span>

        <button
          id="lockStorageBtn"
          hidden={persistState === 'unavailable'}
          disabled={persistState === 'persisted'}
          onClick={onRequestPersist}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium border transition shrink-0 ${
            persistState === 'persisted'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 cursor-default'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-sky-300 cursor-pointer'
          }`}
        >
          <Lock className="w-2.5 h-2.5" />
          {persistState === 'persisted' ? 'Locked' : 'Lock Storage'}
        </button>
      </div>
    </div>
  );
};

// ---------- First-Run Storage Picker Modal ----------
interface StorageFirstRunModalProps {
  open: boolean;
  onChooseBrowser: () => void;
  onChooseFolder: () => void;
}

export const StorageFirstRunModal: React.FC<StorageFirstRunModalProps> = ({
  open,
  onChooseBrowser,
  onChooseFolder,
}) => {
  const folderSupported = isFolderModeSupported();

  return (
    <div
      hidden={!open}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="max-w-lg w-full rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl space-y-4">
        <div className="flex items-center gap-2.5">
          <Database className="w-5 h-5 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">
            Choose 100% Local-First Storage
          </h2>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Your VK4/VK6 scans and calibration settings never leave your device. Choose how you
          want your workspace saved across sessions (you can switch anytime):
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            onClick={onChooseBrowser}
            className="p-4 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 border border-sky-500/50 text-left space-y-1.5 transition cursor-pointer"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-sky-300">
              <Globe className="w-4 h-4" />
              Browser Cache
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Universal IndexedDB storage. Zero folder prompts, instant persistence, works in
              all modern browsers.
            </p>
          </button>

          <button
            disabled={!folderSupported}
            onClick={onChooseFolder}
            className="p-4 rounded-xl bg-slate-950/80 hover:bg-slate-800/80 disabled:opacity-45 border border-slate-700 hover:border-amber-500/60 text-left space-y-1.5 transition cursor-pointer disabled:cursor-not-allowed"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <FolderOpen className="w-4 h-4" />
              Direct Local Folder
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {folderSupported
                ? 'Saves scan settings & raw assets directly into a folder on disk (Chrome/Edge desktop) with IndexedDB mirror.'
                : 'Unavailable in this browser or file:// context. Use Browser Cache.'}
            </p>
          </button>
        </div>
      </div>
    </div>
  );
};

// ---------- Storage Settings, Backup & Mode-Switch Modal ----------
interface StorageSettingsModalProps {
  open: boolean;
  onClose: () => void;
  mode: StorageMode;
  folderName: string | null;
  needsReconnect: boolean;
  estimate: StorageEstimateInfo;
  persistState: PersistState;
  savedCount: number;
  onSwitchToBrowser: () => void;
  onSwitchToFolder: (migrateExisting: boolean) => void;
  onReconnectFolder: () => void;
  onRequestPersist: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File, strategy: 'merge' | 'replace') => void;
  onClearBrowserCache: () => void;
}

export const StorageSettingsModal: React.FC<StorageSettingsModalProps> = ({
  open,
  onClose,
  mode,
  folderName,
  needsReconnect,
  estimate,
  persistState,
  savedCount,
  onSwitchToBrowser,
  onSwitchToFolder,
  onReconnectFolder,
  onRequestPersist,
  onExportBackup,
  onImportBackup,
  onClearBrowserCache,
}) => {
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [pendingBackupFile, setPendingBackupFile] = useState<File | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [migratePrompt, setMigratePrompt] = useState(false);

  const folderSupported = isFolderModeSupported();
  const barWidthPct =
    estimate.usage > 0 ? Math.max(2, Math.min(100, estimate.pct)) : 0;
  const barColor =
    estimate.pct > 80
      ? 'bg-red-500'
      : estimate.pct > 50
        ? 'bg-amber-500'
        : 'bg-sky-400';

  return (
    <div
      hidden={!open}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="max-w-lg w-full rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-xs">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-100">
            <HardDrive className="w-4 h-4 text-sky-400" />
            <span>Local-First Storage &amp; Backups</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {/* Dual Mode Switcher */}
          <div className="space-y-2">
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Storage Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={onSwitchToBrowser}
                className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                  mode === 'browser'
                    ? 'bg-sky-500/15 border-sky-500/60 text-sky-200'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <Globe className="w-3.5 h-3.5 text-sky-400" />
                  Browser Cache
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">IndexedDB storage</div>
              </button>

              <button
                disabled={!folderSupported}
                onClick={() => {
                  if (mode === 'browser' && savedCount > 0) {
                    setMigratePrompt(true);
                  } else {
                    onSwitchToFolder(true);
                  }
                }}
                className={`p-3 rounded-lg border text-left transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  mode === 'folder'
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                    : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:bg-slate-800/60'
                }`}
              >
                <div className="flex items-center gap-1.5 font-semibold">
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  Direct Local Folder
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                  {folderSupported
                    ? folderName || 'Pick folder on disk'
                    : 'Unsupported in this browser'}
                </div>
              </button>
            </div>

            {migratePrompt && (
              <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/40 space-y-2">
                <p className="text-[11px] text-amber-200">
                  Copy your {savedCount} existing Browser Cache scan(s) into the chosen folder?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setMigratePrompt(false);
                      onSwitchToFolder(true);
                    }}
                    className="px-2.5 py-1 rounded bg-amber-500 text-slate-950 font-semibold cursor-pointer"
                  >
                    Pick Folder &amp; Migrate
                  </button>
                  <button
                    onClick={() => {
                      setMigratePrompt(false);
                      onSwitchToFolder(false);
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 text-slate-200 cursor-pointer"
                  >
                    Pick Folder Only
                  </button>
                  <button
                    onClick={() => setMigratePrompt(false)}
                    className="px-2 py-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {mode === 'folder' && needsReconnect && (
              <button
                onClick={onReconnectFolder}
                className="w-full py-1.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 font-medium cursor-pointer"
              >
                🔓 Reconnect Folder Permission
              </button>
            )}
          </div>

          {/* Quota & Persistence */}
          <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-300">
                {mode === 'folder' ? 'Local Mirror Cache (IndexedDB)' : 'Browser Cache Usage'}
              </span>
              <span className="font-mono text-slate-300">
                {estimate.available
                  ? `${formatStorageBytes(estimate.usage)} / ${formatStorageBytes(estimate.quota)}`
                  : 'Estimate unavailable'}
              </span>
            </div>

            {estimate.available && (
              <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${barColor}`}
                  style={{ width: `${barWidthPct}%` }}
                />
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-400">
                {persistState === 'persisted'
                  ? '🔒 Persistent (Browser will not auto-evict)'
                  : persistState === 'best-effort'
                    ? '🔓 Best-Effort (Browser-managed)'
                    : 'Persistence API unavailable'}
              </span>
              <button
                hidden={persistState === 'unavailable'}
                disabled={persistState === 'persisted'}
                onClick={onRequestPersist}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-sky-300 font-medium cursor-pointer"
              >
                {persistState === 'persisted' ? '🔒 Storage Locked' : '🔒 Lock Offline Storage'}
              </button>
            </div>
          </div>

          {/* Full Backup Export & Import */}
          <div className="p-3 rounded-lg bg-slate-950/70 border border-slate-800 space-y-2.5">
            <div className="font-semibold text-slate-300">Portable Workspace Backup (.zip)</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                disabled={savedCount === 0}
                onClick={onExportBackup}
                className="flex items-center justify-center gap-1.5 py-1.5 px-3 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5 text-sky-400" />
                Export Backup
              </button>
              <button
                onClick={() => backupInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 py-1.5 px-3 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                Import Backup
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setPendingBackupFile(file);
                  e.target.value = '';
                }}
              />
            </div>

            {pendingBackupFile && (
              <div className="p-2.5 rounded bg-sky-500/10 border border-sky-500/40 space-y-2">
                <p className="text-[11px] text-sky-200">
                  Import <strong>{pendingBackupFile.name}</strong>: merge with current scans or
                  replace them?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const f = pendingBackupFile;
                      setPendingBackupFile(null);
                      onImportBackup(f, 'merge');
                    }}
                    className="px-2.5 py-1 rounded bg-sky-500 text-slate-950 font-semibold cursor-pointer"
                  >
                    Merge
                  </button>
                  <button
                    onClick={() => {
                      const f = pendingBackupFile;
                      setPendingBackupFile(null);
                      onImportBackup(f, 'replace');
                    }}
                    className="px-2.5 py-1 rounded bg-rose-500/80 text-white font-semibold cursor-pointer"
                  >
                    Replace All
                  </button>
                  <button
                    onClick={() => setPendingBackupFile(null)}
                    className="px-2 py-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Safe Clear Browser Cache */}
          <div className="p-3 rounded-lg bg-rose-950/20 border border-rose-900/40 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-semibold text-rose-300">Clear Browser Cache</div>
                <div className="text-[10px] text-slate-400">
                  Clears IndexedDB &amp; localStorage only. Never deletes files inside a Direct Local
                  Folder.
                </div>
              </div>
              {!confirmClear ? (
                <button
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear Cache
                </button>
              ) : (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => {
                      setConfirmClear(false);
                      onClearBrowserCache();
                    }}
                    className="px-2.5 py-1 rounded bg-rose-600 text-white font-semibold cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1 text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
