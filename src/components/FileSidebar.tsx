import React, { useRef } from 'react';
import { FileUp, Sparkles, Trash2, Layers } from 'lucide-react';
import { LoadedFileEntry } from '../types/vk4';

interface FileSidebarProps {
  files: LoadedFileEntry[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onUploadFiles: (files: FileList | File[]) => void;
  onLoadDemo: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const FileSidebar: React.FC<FileSidebarProps> = ({
  files,
  activeId,
  onSelect,
  onRemove,
  onUploadFiles,
  onLoadDemo,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col border-b border-slate-800 bg-slate-900/70">
      <div className="flex items-center justify-between px-3 py-2.5 border-b border-slate-800">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span>Scans ({files.length})</span>
        </div>
        <button
          onClick={onLoadDemo}
          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 transition cursor-pointer"
          title="Load synthetic calibrated demo VK4 scan"
        >
          <Sparkles className="w-3 h-3" />
          Demo
        </button>
      </div>

      <div className="p-2.5 space-y-2">
        <input
          ref={inputRef}
          type="file"
          accept=".vk4,.vk6"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onUploadFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <button
          onClick={() => inputRef.current?.click()}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-700 hover:border-sky-500/70 bg-slate-950/50 hover:bg-slate-900 text-xs text-slate-300 hover:text-sky-300 transition cursor-pointer"
        >
          <FileUp className="w-4 h-4 text-sky-400 shrink-0" />
          <span>Open or drop .vk4 / .vk6</span>
        </button>

        {files.length > 0 && (
          <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
            {files.map((entry) => {
              const isActive = entry.id === activeId;
              const { metadata } = entry;
              const fovX = (metadata.width * metadata.xLengthPerPixelPm * 1e-6).toFixed(0);
              const fovY = (metadata.height * metadata.yLengthPerPixelPm * 1e-6).toFixed(0);

              return (
                <div
                  key={entry.id}
                  onClick={() => onSelect(entry.id)}
                  className={`group flex items-start justify-between gap-2 p-2 rounded-md border text-left cursor-pointer transition ${
                    isActive
                      ? 'bg-sky-500/10 border-sky-500/50 text-slate-100'
                      : 'bg-slate-950/40 border-slate-800/80 text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  {entry.thumbnailUrl && (
                    <img
                      src={entry.thumbnailUrl}
                      alt=""
                      className="w-8 h-6 rounded object-cover border border-slate-700/80 shrink-0 mt-0.5"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start gap-1.5">
                      {isActive && (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0 mt-1.5" />
                      )}
                      <span
                        title={entry.fileName}
                        className="line-clamp-2 [overflow-wrap:anywhere] text-xs font-medium leading-snug flex-1"
                      >
                        {entry.fileName}
                      </span>
                      <span className="px-1 py-0.2 rounded text-[10px] font-mono uppercase bg-slate-800 text-sky-300 border border-slate-700 shrink-0">
                        {metadata.sourceFormat}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-400">
                      {metadata.width}×{metadata.height} · {fovX}×{fovY} µm
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-400 tabular-nums">
                      {entry.fileSize > 0 && <span>{formatBytes(entry.fileSize)}</span>}
                      {!entry.hydrated && (
                        <span className="text-slate-500 font-mono">cached</span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(entry.id);
                    }}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                    title="Remove scan"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
