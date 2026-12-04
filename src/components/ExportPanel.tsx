import React, { useMemo, useState } from 'react';
import { Download, Archive, Image as ImageIcon, FileCode2 } from 'lucide-react';
import {
  ColormapName,
  DisplayRangeConfig,
  ExportFormat,
  ExportOptions,
  LoadedFileEntry,
  ProcessedScan,
  Vk4Scan,
} from '../types/vk4';
import {
  estimateExportSize,
  getStlTargetDimensions,
} from '../core/exporters/stl';
import { exportGlb, exportObjZip } from '../core/exporters/texturedMesh';
import { scanWorker } from '../core/workerClient';
import {
  exportHeightPng,
  exportHeightTiff,
  exportLaserPng,
  exportMetadataJson,
  exportRgbPng,
} from '../core/exporters/images';
import { baseNameWithoutExt } from '../core/exporters/batch';
import { unitLabel } from '../core/processing';

interface ExportPanelProps {
  scan: Vk4Scan;
  processed: ProcessedScan;
  allFiles: LoadedFileEntry[];
  colormap: ColormapName;
  displayRangeConfig: DisplayRangeConfig;
  options: ExportOptions;
  onChange: (next: ExportOptions) => void;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ExportPanel: React.FC<ExportPanelProps> = ({
  scan,
  processed,
  allFiles,
  colormap,
  displayRangeConfig,
  options,
  onChange,
}) => {
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const activeTab = options.activeTab;
  const uLabel = unitLabel(processed.unit);
  const baseName = baseNameWithoutExt(scan.metadata.fileName);

  const estimate = useMemo(
    () => estimateExportSize(processed, activeTab, options),
    [processed, activeTab, options]
  );

  const stlDims = useMemo(
    () =>
      getStlTargetDimensions(
        processed.width,
        processed.height,
        options.stl.downsample
      ),
    [processed.width, processed.height, options.stl.downsample]
  );

  const runExport = async () => {
    setBusyMsg('Generating export...');
    setStatusMsg(null);
    await new Promise((r) => setTimeout(r, 15));
    try {
      if (activeTab === 'stl') {
        const { blob, ext, count, outWidth, outHeight } = await scanWorker.exportStl(
          processed,
          options.stl,
          baseName
        );
        triggerDownload(blob, `${baseName}.${ext}`);
        setStatusMsg(
          `Exported ${outWidth}×${outHeight} (${count.toLocaleString()} tris, ${formatSize(blob.size)})`
        );
      } else if (activeTab === 'textured') {
        const range = options.textured.matchViewportContrast ? displayRangeConfig : null;
        if (options.textured.format === 'glb') {
          const { blob, triangleCount, outWidth, outHeight } = await exportGlb(
            processed,
            options.textured,
            colormap,
            scan.nativeHeightLut,
            range
          );
          triggerDownload(blob, `${baseName}.glb`);
          setStatusMsg(
            `Exported GLB ${outWidth}×${outHeight} (${triangleCount.toLocaleString()} tris, ${formatSize(blob.size)})`
          );
        } else {
          const { blob, triangleCount, outWidth, outHeight } = await exportObjZip(
            processed,
            options.textured,
            colormap,
            scan.nativeHeightLut,
            baseName,
            range
          );
          triggerDownload(blob, `${baseName}_obj.zip`);
          setStatusMsg(
            `Exported OBJ+MTL ${outWidth}×${outHeight} (${triangleCount.toLocaleString()} tris, ${formatSize(blob.size)})`
          );
        }
      } else if (activeTab === 'ply') {
        const { blob, count } = await scanWorker.exportPly(
          processed,
          options.pointCloud
        );
        triggerDownload(blob, `${baseName}.ply`);
        setStatusMsg(`Exported ${count.toLocaleString()} points (${formatSize(blob.size)})`);
      } else if (activeTab === 'xyz') {
        const { blob, count } = await scanWorker.exportXyz(
          processed,
          options.pointCloud
        );
        triggerDownload(blob, `${baseName}.xyz`);
        setStatusMsg(`Exported ${count.toLocaleString()} points (${formatSize(blob.size)})`);
      } else if (activeTab === 'csv') {
        const { blob, count } = await scanWorker.exportCsv(
          processed,
          scan.metadata,
          options.csv
        );
        triggerDownload(blob, `${baseName}.csv`);
        setStatusMsg(`Exported ${count.toLocaleString()} CSV rows (${formatSize(blob.size)})`);
      } else {
        const scaleBar = options.images.burnScaleBar
          ? { xStep: processed.xStep, unit: processed.unit }
          : null;
        const range = options.images.matchViewportContrast ? displayRangeConfig : null;
        const blob = await exportHeightPng(
          processed,
          colormap,
          scan.nativeHeightLut,
          range,
          scaleBar
        );
        triggerDownload(blob, `${baseName}_height.png`);
        setStatusMsg(`Exported height PNG (${formatSize(blob.size)})`);
      }
    } catch (err) {
      setStatusMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  const runBatchZip = async () => {
    setBusyMsg(`Batch exporting ${allFiles.length} files...`);
    setStatusMsg(null);
    try {
      const zipBlob = await scanWorker.exportBatchZip(
        allFiles,
        activeTab,
        options,
        colormap,
        (done, total, name) => setBusyMsg(`Batch (${done}/${total}): ${name}`),
        displayRangeConfig
      );
      triggerDownload(zipBlob, `vk4_batch_${activeTab}.zip`);
      setStatusMsg(`Batch ZIP ready (${formatSize(zipBlob.size)})`);
    } catch (err) {
      setStatusMsg(`Batch error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyMsg(null);
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 text-xs">
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <Download className="w-3.5 h-3.5 text-sky-400" />
          <span>Export Data</span>
        </div>

      {/* Format Tabs */}
      <div className="grid grid-cols-6 gap-0.5 p-1 rounded-lg bg-slate-950 border border-slate-800">
        {(
          [
            { id: 'stl', label: 'STL' },
            { id: 'textured', label: 'GLB' },
            { id: 'ply', label: 'PLY' },
            { id: 'xyz', label: 'XYZ' },
            { id: 'csv', label: 'CSV' },
            { id: 'images', label: '2D' },
          ] as { id: ExportFormat; label: string }[]
        ).map((tab) => (
          <button
            key={tab.id}
            onClick={() => onChange({ ...options, activeTab: tab.id })}
            className={`py-1 rounded text-[10px] font-medium transition cursor-pointer ${
              activeTab === tab.id
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Textured GLB / OBJ+MTL Options */}
      {activeTab === 'textured' && (
        <div className="space-y-2.5 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Textured 3D Format</label>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() =>
                  onChange({
                    ...options,
                    textured: { ...options.textured, format: 'glb' },
                  })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.textured.format === 'glb'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                glTF Binary (.glb)
              </button>
              <button
                onClick={() =>
                  onChange({
                    ...options,
                    textured: { ...options.textured, format: 'obj-zip' },
                  })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.textured.format === 'obj-zip'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                OBJ + MTL (.zip)
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Texture Source</label>
            <div className="grid grid-cols-2 gap-1">
              <button
                disabled={!processed.rgb}
                onClick={() =>
                  onChange({
                    ...options,
                    textured: { ...options.textured, textureSource: 'rgb' },
                  })
                }
                className={`py-1 rounded text-[11px] border disabled:opacity-40 cursor-pointer ${
                  options.textured.textureSource === 'rgb' && processed.rgb
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Optical RGB
              </button>
              <button
                onClick={() =>
                  onChange({
                    ...options,
                    textured: { ...options.textured, textureSource: 'height' },
                  })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.textured.textureSource === 'height' || !processed.rgb
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Height Colormap
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Mesh Resolution</label>
            <div className="grid grid-cols-4 gap-1">
              {[
                { factor: 1, label: 'Original' },
                { factor: 2, label: '2×' },
                { factor: 4, label: '4×' },
                { factor: 8, label: '8×' },
              ].map((preset) => (
                <button
                  key={preset.factor}
                  onClick={() =>
                    onChange({
                      ...options,
                      textured: { ...options.textured, downsample: preset.factor },
                    })
                  }
                  className={`py-1 rounded font-mono text-[10px] border transition cursor-pointer ${
                    options.textured.downsample === preset.factor
                      ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between pt-0.5 cursor-pointer">
            <span className="text-slate-300">Match viewport contrast</span>
            <input
              type="checkbox"
              checked={options.textured.matchViewportContrast}
              onChange={(e) =>
                onChange({
                  ...options,
                  textured: {
                    ...options.textured,
                    matchViewportContrast: e.target.checked,
                  },
                })
              }
              className="accent-sky-400"
            />
          </label>
        </div>
      )}

      {/* Format-specific Options */}
      {activeTab === 'stl' && (
        <div className="space-y-2.5 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Mesh Geometry</label>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() =>
                  onChange({ ...options, stl: { ...options.stl, solid: true } })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.stl.solid
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Watertight Solid
              </button>
              <button
                onClick={() =>
                  onChange({ ...options, stl: { ...options.stl, solid: false } })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  !options.stl.solid
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Open Surface
              </button>
            </div>
          </div>

          {options.stl.solid && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">
                Base Thickness ({uLabel})
              </label>
              <input
                type="number"
                step="1"
                min="0.001"
                value={options.stl.baseThickness}
                onChange={(e) =>
                  onChange({
                    ...options,
                    stl: {
                      ...options.stl,
                      baseThickness: Math.max(0.001, Number(e.target.value) || 1),
                    },
                  })
                }
                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 font-mono text-[11px] text-slate-200"
              />
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">Encoding</span>
            <div className="inline-flex rounded bg-slate-900 border border-slate-700 p-0.5">
              <button
                onClick={() =>
                  onChange({ ...options, stl: { ...options.stl, binary: true } })
                }
                className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                  options.stl.binary ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
                }`}
              >
                Binary
              </button>
              <button
                onClick={() =>
                  onChange({ ...options, stl: { ...options.stl, binary: false } })
                }
                className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                  !options.stl.binary ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400'
                }`}
              >
                ASCII
              </button>
            </div>
          </div>

          <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">Mesh Resolution (Downsize)</span>
              <span className="font-mono text-[10px] text-sky-300">
                {stlDims.factor === 1
                  ? `Original (${processed.width}×${processed.height})`
                  : `${processed.width}×${processed.height} → ${stlDims.outW}×${stlDims.outH}`}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {[
                { factor: 1, label: 'Original' },
                { factor: 2, label: '2× (75%↓)' },
                { factor: 4, label: '4× (94%↓)' },
                { factor: 8, label: '8× (98%↓)' },
              ].map((preset) => (
                <button
                  key={preset.factor}
                  onClick={() =>
                    onChange({
                      ...options,
                      stl: { ...options.stl, downsample: preset.factor },
                    })
                  }
                  className={`py-1 rounded font-mono text-[10px] border transition cursor-pointer ${
                    options.stl.downsample === preset.factor
                      ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {options.stl.downsample > 1 && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-slate-400">Downsize Method</span>
                <div className="inline-flex rounded bg-slate-900 border border-slate-700 p-0.5">
                  <button
                    onClick={() =>
                      onChange({
                        ...options,
                        stl: { ...options.stl, downsampleMethod: 'average' },
                      })
                    }
                    className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                      options.stl.downsampleMethod === 'average'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'text-slate-400'
                    }`}
                  >
                    Area Avg
                  </button>
                  <button
                    onClick={() =>
                      onChange({
                        ...options,
                        stl: { ...options.stl, downsampleMethod: 'subsample' },
                      })
                    }
                    className={`px-2 py-0.5 rounded text-[10px] cursor-pointer ${
                      options.stl.downsampleMethod === 'subsample'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'text-slate-400'
                    }`}
                  >
                    Direct
                  </button>
                </div>
              </div>
            )}

            <label className="flex items-center justify-between pt-0.5 cursor-pointer">
              <span className="text-slate-300">Compress output (.stl.zip)</span>
              <input
                type="checkbox"
                checked={options.stl.compressZip}
                onChange={(e) =>
                  onChange({
                    ...options,
                    stl: { ...options.stl, compressZip: e.target.checked },
                  })
                }
                className="accent-sky-400"
              />
            </label>
          </div>
        </div>
      )}

      {(activeTab === 'ply' || activeTab === 'xyz') && (
        <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
          {activeTab === 'ply' && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400">PLY Encoding</span>
              <div className="inline-flex rounded bg-slate-900 border border-slate-700 p-0.5">
                <button
                  onClick={() =>
                    onChange({
                      ...options,
                      pointCloud: { ...options.pointCloud, binary: true },
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                    options.pointCloud.binary
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'text-slate-400'
                  }`}
                >
                  Binary LE
                </button>
                <button
                  onClick={() =>
                    onChange({
                      ...options,
                      pointCloud: { ...options.pointCloud, binary: false },
                    })
                  }
                  className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                    !options.pointCloud.binary
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'text-slate-400'
                  }`}
                >
                  ASCII
                </button>
              </div>
            </div>
          )}

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Include Optical RGB</span>
            <input
              type="checkbox"
              disabled={!processed.rgb}
              checked={options.pointCloud.includeRgb && Boolean(processed.rgb)}
              onChange={(e) =>
                onChange({
                  ...options,
                  pointCloud: { ...options.pointCloud, includeRgb: e.target.checked },
                })
              }
              className="accent-sky-400"
            />
          </label>

          {activeTab === 'ply' && (
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-300">Include Laser Intensity</span>
              <input
                type="checkbox"
                disabled={!processed.light}
                checked={options.pointCloud.includeIntensity && Boolean(processed.light)}
                onChange={(e) =>
                  onChange({
                    ...options,
                    pointCloud: {
                      ...options.pointCloud,
                      includeIntensity: e.target.checked,
                    },
                  })
                }
                className="accent-sky-400"
              />
            </label>
          )}
        </div>
      )}

      {activeTab === 'csv' && (
        <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">CSV Structure</label>
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() =>
                  onChange({ ...options, csv: { ...options.csv, layout: 'table' } })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.csv.layout === 'table'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                Point Table
              </button>
              <button
                onClick={() =>
                  onChange({ ...options, csv: { ...options.csv, layout: 'matrix' } })
                }
                className={`py-1 rounded text-[11px] border cursor-pointer ${
                  options.csv.layout === 'matrix'
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300'
                    : 'bg-slate-900 border-slate-800 text-slate-400'
                }`}
              >
                2D Z Matrix
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-slate-300">Include Metadata Header</span>
            <input
              type="checkbox"
              checked={options.csv.includeHeader}
              onChange={(e) =>
                onChange({
                  ...options,
                  csv: { ...options.csv, includeHeader: e.target.checked },
                })
              }
              className="accent-sky-400"
            />
          </label>

          {options.csv.layout === 'table' && (
            <>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-300">Include R, G, B columns</span>
                <input
                  type="checkbox"
                  disabled={!processed.rgb}
                  checked={options.csv.includeRgb && Boolean(processed.rgb)}
                  onChange={(e) =>
                    onChange({
                      ...options,
                      csv: { ...options.csv, includeRgb: e.target.checked },
                    })
                  }
                  className="accent-sky-400"
                />
              </label>
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-slate-300">Include Laser Intensity</span>
                <input
                  type="checkbox"
                  disabled={!processed.light}
                  checked={options.csv.includeIntensity && Boolean(processed.light)}
                  onChange={(e) =>
                    onChange({
                      ...options,
                      csv: { ...options.csv, includeIntensity: e.target.checked },
                    })
                  }
                  className="accent-sky-400"
                />
              </label>
            </>
          )}

          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">Decimal Precision</span>
            <input
              type="number"
              min="1"
              max="8"
              value={options.csv.precision}
              onChange={(e) =>
                onChange({
                  ...options,
                  csv: { ...options.csv, precision: Number(e.target.value) || 4 },
                })
              }
              className="w-16 bg-slate-900 border border-slate-700 rounded px-2 py-0.5 font-mono text-[11px] text-slate-200 text-right"
            />
          </div>
        </div>
      )}

      {activeTab === 'images' && (
        <div className="space-y-2">
          <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-300">Match viewport contrast</span>
              <input
                type="checkbox"
                checked={options.images.matchViewportContrast}
                onChange={(e) =>
                  onChange({
                    ...options,
                    images: { ...options.images, matchViewportContrast: e.target.checked },
                  })
                }
                className="accent-sky-400"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-slate-300">Burn physical scale bar (PNG)</span>
              <input
                type="checkbox"
                checked={options.images.burnScaleBar}
                onChange={(e) =>
                  onChange({
                    ...options,
                    images: { ...options.images, burnScaleBar: e.target.checked },
                  })
                }
                className="accent-sky-400"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={async () => {
                const scaleBar = options.images.burnScaleBar
                  ? { xStep: processed.xStep, unit: processed.unit }
                  : null;
                const range = options.images.matchViewportContrast
                  ? displayRangeConfig
                  : null;
                const b = await exportHeightPng(
                  processed,
                  colormap,
                  scan.nativeHeightLut,
                  range,
                  scaleBar
                );
                triggerDownload(b, `${baseName}_height.png`);
              }}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              Height PNG
            </button>
            <button
              disabled={!processed.rgb}
              onClick={async () => {
                if (!processed.rgb) return;
                const scaleBar = options.images.burnScaleBar
                  ? { xStep: processed.xStep, unit: processed.unit }
                  : null;
                const b = await exportRgbPng(
                  processed.rgb,
                  processed.width,
                  processed.height,
                  scaleBar
                );
                triggerDownload(b, `${baseName}_optical.png`);
              }}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              Optical PNG
            </button>
            <button
              disabled={!processed.light}
              onClick={async () => {
                if (!processed.light) return;
                const scaleBar = options.images.burnScaleBar
                  ? { xStep: processed.xStep, unit: processed.unit }
                  : null;
                const b = await exportLaserPng(
                  processed.light,
                  processed.width,
                  processed.height,
                  scaleBar
                );
                triggerDownload(b, `${baseName}_laser.png`);
              }}
              className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              Laser PNG
            </button>
          <button
            onClick={() => {
              const b = exportHeightTiff(processed, 16);
              triggerDownload(b, `${baseName}_height16.tif`);
            }}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            16-bit TIFF
          </button>
          <button
            onClick={() => {
              const b = exportHeightTiff(processed, 32);
              triggerDownload(b, `${baseName}_height32f.tif`);
            }}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 text-pink-400 shrink-0" />
            32-bit Float TIF
          </button>
          <button
            onClick={() => {
              const b = exportMetadataJson(scan, processed);
              triggerDownload(b, `${baseName}_metadata.json`);
            }}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            Metadata JSON
          </button>
          </div>
        </div>
      )}

      </div>

      {/* Sticky Bottom Estimate & Download CTA Bar */}
      <div className="shrink-0 p-3 border-t border-slate-800 bg-slate-900/95 space-y-2">
        <div className="flex items-center justify-between px-2 py-1.5 rounded bg-slate-950/60 border border-slate-800/80 font-mono text-[11px] text-slate-400">
          <span>{estimate.countLabel}</span>
          <span>
            ~{formatSize(estimate.estimatedBytes)}
            {estimate.originalEstimatedBytes &&
              estimate.estimatedBytes < estimate.originalEstimatedBytes && (
                <span className="ml-1 text-emerald-400">
                  (vs {formatSize(estimate.originalEstimatedBytes)})
                </span>
              )}
          </span>
        </div>

        <div className="space-y-1.5">
          {activeTab !== 'images' && (
            <button
              disabled={Boolean(busyMsg)}
              onClick={runExport}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {busyMsg ??
                  `Download .${
                    activeTab === 'stl' && options.stl.compressZip
                      ? 'STL.ZIP'
                      : activeTab === 'textured'
                        ? options.textured.format === 'glb'
                          ? 'GLB'
                          : 'OBJ.ZIP'
                        : activeTab.toUpperCase()
                  }`}
              </span>
            </button>
          )}

          {allFiles.length > 1 && (
            <button
              disabled={Boolean(busyMsg)}
              onClick={runBatchZip}
              className="w-full flex items-center justify-center gap-2 py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 font-medium text-[11px] transition cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5 text-sky-400" />
              <span>Batch Export All ({allFiles.length}) as .ZIP</span>
            </button>
          )}
        </div>

        {statusMsg && (
          <div className="text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded px-2 py-1">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
};
