import React, { useState } from 'react';
import { Activity, BarChart3, ChevronDown, ChevronRight, Info } from 'lucide-react';
import { ProcessedScan, Vk4Metadata } from '../types/vk4';
import { unitLabel } from '../core/processing';

interface MetadataStatsPanelProps {
  metadata: Vk4Metadata;
  processed: ProcessedScan;
  onOpenBearingCurve: () => void;
}

export const MetadataStatsPanel: React.FC<MetadataStatsPanelProps> = ({
  metadata,
  processed,
  onOpenBearingCurve,
}) => {
  const [metaOpen, setMetaOpen] = useState(false);
  const { stats, unit, width, height, xStep, yStep } = processed;
  const uLabel = unitLabel(unit);
  const validPct =
    stats.totalCount > 0 ? ((stats.validCount / stats.totalCount) * 100).toFixed(1) : '0.0';

  const fmt = (v: number) =>
    Math.abs(v) >= 1000 || (Math.abs(v) > 0 && Math.abs(v) < 0.01)
      ? v.toExponential(3)
      : v.toFixed(3);

  const fovX = (width - 1) * xStep;
  const fovY = (height - 1) * yStep;
  const fmtFov = (v: number) => (v >= 10 ? v.toFixed(1) : v.toFixed(3));
  const fmtStep = (v: number) => (v < 0.01 ? v.toPrecision(4) : v.toFixed(4));

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
      {/* Surface Metrology Stats */}
      <div>
        <div className="flex items-center justify-between gap-1.5 mb-2">
          <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
            <BarChart3 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span>
              Surface Stats (<span className="normal-case">{uLabel}</span>)
            </span>
          </div>
          <button
            onClick={onOpenBearingCurve}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-sky-300 shrink-0 cursor-pointer"
            title="Open ISO 25178 Bearing Area Curve"
          >
            <Activity className="w-3 h-3" />
            ISO Curve
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums">
          {[
            { label: 'Sz (Peak-Valley)', val: fmt(stats.sz) },
            { label: 'Sa (Roughness)', val: fmt(stats.sa) },
            { label: 'Sq (RMS)', val: fmt(stats.sq) },
            { label: 'Sdr (Area Ratio)', val: `${stats.sdr.toFixed(2)}%` },
            { label: 'Sp (Max Peak)', val: fmt(stats.sp) },
            { label: 'Sv (Max Pit)', val: fmt(stats.sv) },
            { label: 'Ssk (Skewness)', val: stats.ssk.toFixed(3) },
            { label: 'Sku (Kurtosis)', val: stats.sku.toFixed(3) },
            { label: 'Min Z', val: fmt(stats.min) },
            { label: 'Max Z', val: fmt(stats.max) },
            { label: 'Valid Pixels', val: `${validPct}%` },
            { label: 'Output Grid', val: `${width}×${height}` },
          ].map((item) => (
            <div
              key={item.label}
              className="p-1.5 rounded bg-slate-950/60 border border-slate-800/80 min-w-0"
            >
              <div className="text-[10px] font-sans text-slate-400 truncate" title={item.label}>
                {item.label}
              </div>
              <div
                className="text-slate-100 font-semibold mt-0.5 text-[11px] leading-tight break-all"
                title={item.val}
              >
                {item.val}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-1.5 px-2 py-1.5 rounded bg-slate-950/40 border border-slate-800/60 font-mono tabular-nums text-[11px] text-slate-400">
          FOV: {fmtFov(fovX)} × {fmtFov(fovY)} {uLabel}
          <br />
          Step: {fmtStep(xStep)} × {fmtStep(yStep)} {uLabel}/px
        </div>
      </div>

      {/* Collapsible Scan Hardware Metadata */}
      <div>
        <button
          onClick={() => setMetaOpen((o) => !o)}
          className="w-full flex items-center justify-between gap-2 py-1 px-1.5 rounded hover:bg-slate-800/60 transition cursor-pointer"
        >
          <span className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-slate-300">
            <Info className="w-3.5 h-3.5 text-sky-400" />
            <span>VK4 Metadata</span>
          </span>
          <span className="flex items-center gap-1 text-[10px] font-mono text-slate-400">
            {!metaOpen && `${metadata.lensMag}× · ${metadata.width}×${metadata.height}`}
            {metaOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </span>
        </button>

        {metaOpen && (
          <dl className="mt-1.5 space-y-1 text-[11px] bg-slate-950/50 border border-slate-800 rounded-lg p-2.5">
            {[
              ['Title', metadata.title],
              ['Objective', `${metadata.lensName} (${metadata.lensMag}×)`],
              ['Captured', metadata.capturedAt],
              ['Raw Size', `${metadata.width} × ${metadata.height} px`],
              ['XY Pitch', `${(metadata.xLengthPerPixelPm * 1e-6).toFixed(5)} µm/px`],
              ['Z Digit', `${(metadata.zLengthPerDigitPm * 1e-3).toFixed(2)} nm/digit`],
              [
                'Layers',
                [
                  metadata.hasColorPeak ? 'RGB' : null,
                  metadata.hasLight ? 'Laser' : null,
                  'Height',
                ]
                  .filter(Boolean)
                  .join(', '),
              ],
              [
                'Assembly',
                metadata.assemblyInfo
                  ? `${metadata.assemblyInfo.isStitched ? 'Stitched' : 'Single'} (${metadata.assemblyInfo.stageX}, ${metadata.assemblyInfo.stageY})`
                  : 'Single tile',
              ],
              [
                'Embedded Lines',
                metadata.embeddedLines && metadata.embeddedLines.length > 0
                  ? `${metadata.embeddedLines.length} line(s)`
                  : metadata.hasLineMeasure
                    ? 'Present'
                    : 'None',
              ],
              ['Calibrated', metadata.calibrated ? 'Yes (native)' : 'Fallback (1 µm/px)'],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex items-start justify-between gap-2 py-0.5 border-b border-slate-800/50 last:border-0"
              >
                <dt className="text-slate-400 shrink-0">{k}</dt>
                <dd className="text-slate-200 font-mono text-right break-all">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
};
