import React, { useMemo, useState } from 'react';
import { Activity, X } from 'lucide-react';
import { ProcessedScan } from '../types/vk4';
import { computeBearingCurve, unitLabel } from '../core/processing';

interface BearingCurveModalProps {
  open: boolean;
  onClose: () => void;
  processed: ProcessedScan;
  fileName: string;
}

export const BearingCurveModal: React.FC<BearingCurveModalProps> = ({
  open,
  onClose,
  processed,
  fileName,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const uLabel = unitLabel(processed.unit);

  const curve = useMemo(
    () => computeBearingCurve(processed.z, processed.stats),
    [processed.z, processed.stats]
  );

  if (!open) return null;

  const { stats } = processed;
  const svgW = 540;
  const svgH = 220;
  const padL = 62;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const zSpan = stats.sz > 1e-12 ? stats.sz : 1;

  const pointsStr = curve.points
    .map((p) => {
      const x = padL + (p.mrPct / 100) * plotW;
      const y = padT + (1 - (p.height - stats.min) / zSpan) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const activePt = hoverIdx !== null ? curve.points[hoverIdx] : null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="max-w-2xl w-full rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden text-xs">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2 font-semibold text-sm text-slate-100">
            <Activity className="w-4 h-4 text-sky-400" />
            <span>ISO 25178 Bearing Area (Abbott-Firestone) Curve — {fileName}</span>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Functional Summary Cards */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono tabular-nums">
            {[
              { label: 'Sp (Peak)', val: `${stats.sp.toFixed(2)} ${uLabel}` },
              { label: 'Sv (Pit)', val: `${stats.sv.toFixed(2)} ${uLabel}` },
              { label: 'Ssk (Skew)', val: stats.ssk.toFixed(3) },
              { label: 'Sku (Kurt)', val: stats.sku.toFixed(3) },
              { label: 'Sdr (Area)', val: `${stats.sdr.toFixed(2)}%` },
              { label: 'Core (10–90%)', val: `${curve.skCore.toFixed(2)} ${uLabel}` },
            ].map((c) => (
              <div
                key={c.label}
                className="p-2 rounded bg-slate-950/70 border border-slate-800"
              >
                <div className="text-[10px] font-sans text-slate-400">{c.label}</div>
                <div className="text-slate-100 font-semibold mt-0.5">{c.val}</div>
              </div>
            ))}
          </div>

          <div className="relative bg-slate-950/80 border border-slate-800 rounded-lg p-2">
            {activePt && (
              <div className="absolute top-3 right-3 px-2 py-0.5 rounded bg-slate-900 border border-amber-500/40 font-mono text-[11px] text-amber-300">
                Mr = {activePt.mrPct}% · Z = {activePt.height.toFixed(3)} {uLabel}
              </div>
            )}
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full h-56 select-none"
              onMouseMove={(e) => {
                const ctm = e.currentTarget.getScreenCTM();
                let sx = 0;
                if (ctm) {
                  const pt = e.currentTarget.createSVGPoint();
                  pt.x = e.clientX;
                  pt.y = e.clientY;
                  sx = pt.matrixTransform(ctm.inverse()).x;
                } else {
                  const r = e.currentTarget.getBoundingClientRect();
                  sx = ((e.clientX - r.left) / r.width) * svgW;
                }
                const t = Math.min(1, Math.max(0, (sx - padL) / plotW));
                setHoverIdx(Math.round(t * (curve.points.length - 1)));
              }}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                const y = padT + f * plotH;
                const v = stats.max - f * zSpan;
                return (
                  <g key={f}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={svgW - padR}
                      y2={y}
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={padL - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {v.toFixed(2)}
                    </text>
                  </g>
                );
              })}

              {[0, 20, 40, 60, 80, 100].map((pct) => {
                const x = padL + (pct / 100) * plotW;
                return (
                  <g key={pct}>
                    <line
                      x1={x}
                      y1={padT}
                      x2={x}
                      y2={padT + plotH}
                      stroke="#1e293b"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={x}
                      y={svgH - 10}
                      textAnchor="middle"
                      className="fill-slate-400 text-[10px] font-mono"
                    >
                      {pct}%
                    </text>
                  </g>
                );
              })}

              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="2.5"
                strokeLinejoin="round"
                points={pointsStr}
              />

              {activePt && (
                <g>
                  <line
                    x1={padL + (activePt.mrPct / 100) * plotW}
                    y1={padT}
                    x2={padL + (activePt.mrPct / 100) * plotW}
                    y2={padT + plotH}
                    stroke="#fbbf24"
                    strokeDasharray="2 2"
                  />
                  <circle
                    cx={padL + (activePt.mrPct / 100) * plotW}
                    cy={padT + (1 - (activePt.height - stats.min) / zSpan) * plotH}
                    r="4.5"
                    fill="#fbbf24"
                  />
                </g>
              )}
            </svg>
          </div>
          <p className="text-[11px] text-slate-400">
            Material ratio <strong>Mr</strong> spans from 0% (highest peak{' '}
            {stats.max.toFixed(2)} {uLabel}) to 100% (deepest valley {stats.min.toFixed(2)}{' '}
            {uLabel}). 10%–90% functional core depth:{' '}
            <strong className="text-sky-300">
              {curve.skCore.toFixed(3)} {uLabel}
            </strong>
            .
          </p>
        </div>
      </div>
    </div>
  );
};
