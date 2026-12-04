import React, { useState } from 'react';
import {
  BookmarkPlus,
  Crosshair,
  Redo2,
  RotateCcw,
  Sliders,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  DisplayRangeConfig,
  ExportOptions,
  GaussianFilterMode,
  LevelingMode,
  ProcessingSettings,
  UnitType,
  ZOriginMode,
} from '../types/vk4';
import { createDefaultSettings } from '../core/processing';
import {
  BUILT_IN_PRESETS,
  loadCustomPresets,
  saveCustomPresets,
  WorkflowPreset,
} from '../core/presets';

interface ProcessingPanelProps {
  settings: ProcessingSettings;
  appliedTilt: { xDeg: number; yDeg: number } | null;
  histogram: number[];
  displayRangeConfig: DisplayRangeConfig;
  onDisplayRangeChange: (next: DisplayRangeConfig) => void;
  onChange: (next: ProcessingSettings) => void;
  onApplyPresetExport?: (expPatch: Partial<ExportOptions>) => void;
  onPresetApplied?: (presetName: string) => void;
  onStartThreePointPick: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
}

export const ProcessingPanel: React.FC<ProcessingPanelProps> = ({
  settings,
  appliedTilt,
  histogram,
  displayRangeConfig,
  onDisplayRangeChange,
  onChange,
  onApplyPresetExport,
  onPresetApplied,
  onStartThreePointPick,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}) => {
  const [customPresets, setCustomPresets] = useState<WorkflowPreset[]>(() =>
    loadCustomPresets()
  );
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');

  const patch = (partial: Partial<ProcessingSettings>) =>
    onChange({ ...settings, ...partial });

  const allPresets = [...BUILT_IN_PRESETS, ...customPresets];

  const applyPreset = (id: string) => {
    const found = allPresets.find((p) => p.id === id);
    if (!found) return;
    onChange({ ...settings, ...found.settings });
    if (found.exportOptions && onApplyPresetExport) {
      onApplyPresetExport(found.exportOptions);
    }
    onPresetApplied?.(found.name);
  };

  const handleSavePreset = () => {
    const clean = presetName.trim();
    if (!clean) return;
    const nextItem: WorkflowPreset = {
      id: `custom-${Date.now()}`,
      name: clean,
      settings: {
        unit: settings.unit,
        zOrigin: settings.zOrigin,
        zScale: settings.zScale,
        leveling: settings.leveling,
        planeAsZero: settings.planeAsZero,
        maskZeroHeights: settings.maskZeroHeights,
        spikeFilter: settings.spikeFilter,
        spikeThresholdSigma: settings.spikeThresholdSigma,
        holeFill: settings.holeFill,
        gaussianFilter: settings.gaussianFilter,
        gaussianSigmaPx: settings.gaussianSigmaPx,
        stride: settings.stride,
      },
    };
    const nextList = [...customPresets, nextItem];
    setCustomPresets(nextList);
    saveCustomPresets(nextList);
    setPresetName('');
    setSavingPreset(false);
  };

  return (
    <div className="p-3 space-y-3.5 text-xs">
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
          <Sliders className="w-3.5 h-3.5 text-sky-400" />
          <span>Calibrate</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            disabled={!canUndo}
            onClick={onUndo}
            className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-sky-300 disabled:opacity-35 cursor-pointer"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            disabled={!canRedo}
            onClick={onRedo}
            className="p-1 rounded bg-slate-900 border border-slate-800 text-slate-300 hover:text-sky-300 disabled:opacity-35 cursor-pointer"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onChange(createDefaultSettings())}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-slate-900 border border-slate-800 text-[11px] text-slate-400 hover:text-sky-300 cursor-pointer"
            title="Reset all preprocessing settings"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Reusable Workflow Presets */}
      <div className="p-2 rounded-lg bg-slate-950/60 border border-slate-800 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <select
            defaultValue=""
            onChange={(e) => {
              if (e.target.value) {
                applyPreset(e.target.value);
                e.target.value = '';
              }
            }}
            className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="" disabled>
              Apply workflow preset…
            </option>
            {allPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.builtIn ? `★ ${p.name}` : p.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setSavingPreset((s) => !s)}
            className="p-1.5 rounded bg-slate-900 border border-slate-700 text-slate-300 hover:text-sky-300 cursor-pointer"
            title="Save current settings as preset"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
          </button>
        </div>

        {savingPreset && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder="Preset name…"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleSavePreset()}
              className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-[11px] text-slate-100"
            />
            <button
              onClick={handleSavePreset}
              className="px-2 py-0.5 rounded bg-sky-500 text-slate-950 font-semibold text-[11px] cursor-pointer"
            >
              Save
            </button>
          </div>
        )}

        {customPresets.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {customPresets.map((cp) => (
              <span
                key={cp.id}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-[10px] text-slate-300"
              >
                <button
                  onClick={() => applyPreset(cp.id)}
                  className="hover:text-sky-300 cursor-pointer"
                >
                  {cp.name}
                </button>
                <button
                  onClick={() => {
                    const next = customPresets.filter((x) => x.id !== cp.id);
                    setCustomPresets(next);
                    saveCustomPresets(next);
                  }}
                  className="text-slate-500 hover:text-rose-400 cursor-pointer"
                  title="Delete preset"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Units & Origin */}
      <div className="space-y-2.5 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Output Unit</label>
          <div className="grid grid-cols-3 gap-1">
            {(['um', 'mm', 'nm'] as UnitType[]).map((u) => (
              <button
                key={u}
                onClick={() => patch({ unit: u })}
                className={`py-1 rounded font-mono text-[11px] border transition cursor-pointer ${
                  settings.unit === u
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {u === 'um' ? 'µm' : u}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Z Zero Origin
              {settings.leveling !== 'none' && settings.planeAsZero && (
                <span className="ml-1 text-sky-400">(Plane=0)</span>
              )}
            </label>
            <select
              disabled={settings.leveling !== 'none' && settings.planeAsZero}
              value={settings.zOrigin}
              onChange={(e) => patch({ zOrigin: e.target.value as ZOriginMode })}
              className="w-full bg-slate-900 border border-slate-700 disabled:opacity-50 rounded px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="min">Min = 0</option>
              <option value="mean">Mean = 0</option>
              <option value="raw">Raw Z</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Z Scale Factor</label>
            <input
              type="number"
              step="0.1"
              min="0.01"
              max="100"
              value={settings.zScale}
              onChange={(e) =>
                patch({ zScale: Math.max(0.001, Number(e.target.value) || 1) })
              }
              className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>
      </div>

      {/* Plane Leveling */}
      <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <label className="block text-[11px] text-slate-400">Plane Leveling / Tilt Removal</label>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'none', label: 'None' },
              { id: 'plane', label: 'Auto Fit' },
              { id: 'three-point', label: '3-Point' },
            ] as { id: LevelingMode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => patch({ leveling: m.id })}
              className={`py-1 rounded text-[11px] border transition cursor-pointer ${
                settings.leveling === m.id
                  ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {settings.leveling !== 'none' && (
          <label className="flex items-start justify-between gap-2 pt-1 cursor-pointer">
            <div>
              <div className="text-slate-200">Set leveled plane to Z = 0</div>
              <div className="text-[10px] text-slate-400">
                Datum plane = 0 (+ above, − below)
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.planeAsZero}
              onChange={(e) => patch({ planeAsZero: e.target.checked })}
              className="mt-0.5 accent-sky-400"
            />
          </label>
        )}

        {settings.leveling === 'three-point' && (
          <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
            <span className="text-pink-300 font-mono">
              Points: {settings.threePoints.length}/3
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={onStartThreePointPick}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-pink-500/15 border border-pink-500/40 text-pink-300 hover:bg-pink-500/25 cursor-pointer"
              >
                <Crosshair className="w-3 h-3" />
                Pick on 2D
              </button>
              {settings.threePoints.length > 0 && (
                <button
                  onClick={() => patch({ threePoints: [] })}
                  className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {appliedTilt && (
          <div className="pt-1 border-t border-slate-800/70 text-[10px] font-mono text-emerald-300 flex justify-between">
            <span>Removed Tilt:</span>
            <span>
              X {appliedTilt.xDeg.toFixed(2)}° · Y {appliedTilt.yDeg.toFixed(2)}°
            </span>
          </div>
        )}
      </div>

      {/* ISO 25178 Gaussian S/L Surface Filter */}
      <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <label className="block text-[11px] text-slate-400">
          Surface Filter (ISO Gaussian)
        </label>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'none', label: 'None' },
              { id: 'lowpass', label: 'Smooth' },
              { id: 'highpass', label: 'Roughness' },
            ] as { id: GaussianFilterMode; label: string }[]
          ).map((m) => (
            <button
              key={m.id}
              onClick={() => patch({ gaussianFilter: m.id })}
              className={`py-1 rounded text-[11px] border transition cursor-pointer ${
                settings.gaussianFilter === m.id
                  ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
        {settings.gaussianFilter !== 'none' && (
          <div className="flex items-center gap-2 pt-0.5">
            <span className="text-[11px] text-slate-400">σ (px)</span>
            <input
              type="range"
              min="0.5"
              max="10"
              step="0.5"
              value={settings.gaussianSigmaPx}
              onChange={(e) => patch({ gaussianSigmaPx: Number(e.target.value) })}
              className="flex-1 accent-sky-400"
            />
            <span className="font-mono text-[11px] text-sky-300 w-7 text-right">
              {settings.gaussianSigmaPx.toFixed(1)}
            </span>
          </div>
        )}
      </div>

      {/* Height Display Range & Histogram */}
      <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-slate-400">Color Contrast Range</span>
          <div className="flex items-center gap-1 text-[10px]">
            {[
              { label: 'Full', min: 0, max: 100 },
              { label: '2–98%', min: 2, max: 98 },
              { label: '5–95%', min: 5, max: 95 },
            ].map((p) => {
              const active =
                displayRangeConfig.minPct === p.min &&
                displayRangeConfig.maxPct === p.max;
              return (
                <button
                  key={p.label}
                  onClick={() =>
                    onDisplayRangeChange({ minPct: p.min, maxPct: p.max })
                  }
                  className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 48-bin Height Histogram */}
        <svg viewBox="0 0 192 40" className="w-full h-10 bg-slate-900/70 rounded border border-slate-800">
          <rect
            x={(displayRangeConfig.minPct / 100) * 192}
            y={0}
            width={((displayRangeConfig.maxPct - displayRangeConfig.minPct) / 100) * 192}
            height={40}
            fill="#38bdf8"
            fillOpacity="0.12"
          />
          {histogram.map((h, i) => (
            <rect
              key={i}
              x={i * 4 + 0.5}
              y={40 - h * 36}
              width={3}
              height={Math.max(1, h * 36)}
              fill={
                (i / 48) * 100 >= displayRangeConfig.minPct &&
                (i / 48) * 100 <= displayRangeConfig.maxPct
                  ? '#38bdf8'
                  : '#334155'
              }
            />
          ))}
        </svg>

        <div className="space-y-1.5 text-[10px] font-mono">
          <label className="flex items-center gap-2 min-w-0 text-slate-400">
            <span className="w-6 shrink-0">Min</span>
            <input
              type="range"
              min="0"
              max="90"
              step="1"
              value={displayRangeConfig.minPct}
              onChange={(e) => {
                const v = Number(e.target.value);
                onDisplayRangeChange({
                  minPct: v,
                  maxPct: Math.max(v + 2, displayRangeConfig.maxPct),
                });
              }}
              className="flex-1 min-w-0 accent-sky-400"
            />
            <span className="text-sky-300 w-8 shrink-0 text-right tabular-nums">
              {displayRangeConfig.minPct}%
            </span>
          </label>
          <label className="flex items-center gap-2 min-w-0 text-slate-400">
            <span className="w-6 shrink-0">Max</span>
            <input
              type="range"
              min="10"
              max="100"
              step="1"
              value={displayRangeConfig.maxPct}
              onChange={(e) => {
                const v = Number(e.target.value);
                onDisplayRangeChange({
                  minPct: Math.min(displayRangeConfig.minPct, v - 2),
                  maxPct: v,
                });
              }}
              className="flex-1 min-w-0 accent-sky-400"
            />
            <span className="text-sky-300 w-8 shrink-0 text-right tabular-nums">
              {displayRangeConfig.maxPct}%
            </span>
          </label>
        </div>
      </div>

      {/* Spike & Hole Filtering */}
      <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-slate-300">Mask zero / invalid pixels</span>
          <input
            type="checkbox"
            checked={settings.maskZeroHeights}
            onChange={(e) => patch({ maskZeroHeights: e.target.checked })}
            className="accent-sky-400"
          />
        </label>

        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-slate-300">Outlier spike filter (3×3 MAD)</span>
          <input
            type="checkbox"
            checked={settings.spikeFilter}
            onChange={(e) => patch({ spikeFilter: e.target.checked })}
            className="accent-sky-400"
          />
        </label>

        {settings.spikeFilter && (
          <div className="flex items-center gap-2 pl-2">
            <span className="text-[11px] text-slate-400">Threshold σ</span>
            <input
              type="range"
              min="1.5"
              max="8"
              step="0.5"
              value={settings.spikeThresholdSigma}
              onChange={(e) => patch({ spikeThresholdSigma: Number(e.target.value) })}
              className="flex-1 accent-sky-400"
            />
            <span className="font-mono text-[11px] text-sky-300 w-7 text-right">
              {settings.spikeThresholdSigma.toFixed(1)}
            </span>
          </div>
        )}

        <label className="flex items-center justify-between cursor-pointer">
          <span className="text-slate-300">Fill masked holes (interpolation)</span>
          <input
            type="checkbox"
            checked={settings.holeFill}
            onChange={(e) => patch({ holeFill: e.target.checked })}
            className="accent-sky-400"
          />
        </label>
      </div>

      {/* Downsampling Stride */}
      <div className="space-y-2 p-2.5 rounded-lg bg-slate-950/60 border border-slate-800">
        <div className="flex items-center justify-between">
          <label className="text-[11px] text-slate-400">Resolution Stride</label>
          <span className="font-mono text-[11px] text-sky-300">{settings.stride}×</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {[1, 2, 4, 8].map((s) => (
            <button
              key={s}
              onClick={() => patch({ stride: s })}
              className={`py-1 rounded font-mono text-[11px] border transition cursor-pointer ${
                settings.stride === s
                  ? 'bg-sky-500/20 border-sky-500/60 text-sky-300 font-semibold'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {s === 1 ? '1× Full' : `${s}×`}
            </button>
          ))}
        </div>
        {settings.roi && (
          <div className="flex items-center justify-between pt-1 text-[11px] text-sky-300 font-mono">
            <span>
              ROI: {settings.roi.x1 - settings.roi.x0 + 1}×
              {settings.roi.y1 - settings.roi.y0 + 1} px
            </span>
            <button
              onClick={() => patch({ roi: null })}
              className="text-amber-300 hover:underline cursor-pointer"
            >
              Clear ROI
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
