import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, TrendingUp, X } from 'lucide-react';
import { ProfileSample, UnitType } from '../types/vk4';
import { unitLabel } from '../core/processing';

interface ProfileChartProps {
  samples: ProfileSample[];
  unit: UnitType;
  fileBaseName: string;
  onHoverIndex: (idx: number | null) => void;
  onClose: () => void;
}

export const ProfileChart: React.FC<ProfileChartProps> = ({
  samples,
  unit,
  fileBaseName,
  onHoverIndex,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(720);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [cursorA, setCursorA] = useState<number | null>(null);
  const [cursorB, setCursorB] = useState<number | null>(null);
  const uLabel = unitLabel(unit);

  useEffect(() => {
    setCursorA(null);
    setCursorB(null);
  }, [samples]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = Math.max(260, Math.floor(el.clientWidth));
      if (w > 0) setChartWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const metrics = useMemo(() => {
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const s of samples) {
      if (Number.isFinite(s.z)) {
        if (s.z < minZ) minZ = s.z;
        if (s.z > maxZ) maxZ = s.z;
      }
    }
    const maxDist = samples.length > 0 ? samples[samples.length - 1].dist : 1;
    if (!Number.isFinite(minZ)) {
      return { minZ: 0, maxZ: 1, deltaZ: 0, maxDist };
    }
    return { minZ, maxZ, deltaZ: maxZ - minZ, maxDist: Math.max(1e-6, maxDist) };
  }, [samples]);

  const svgW = chartWidth;
  const svgH = 128;
  const padL = 56;
  const padR = 18;
  const padT = 12;
  const padB = 22;
  const plotW = Math.max(100, svgW - padL - padR);
  const plotH = svgH - padT - padB;
  const zSpan = metrics.maxZ - metrics.minZ > 1e-9 ? metrics.maxZ - metrics.minZ : 1;

  const { polylinePoints, areaPath } = useMemo(() => {
    const pts: string[] = [];
    for (const s of samples) {
      if (!Number.isFinite(s.z)) continue;
      const x = padL + (s.dist / metrics.maxDist) * plotW;
      const y = padT + (1 - (s.z - metrics.minZ) / zSpan) * plotH;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    const lineStr = pts.join(' ');
    const areaStr =
      pts.length >= 2
        ? `M ${pts[0]} L ${pts.slice(1).join(' L ')} L ${(padL + plotW).toFixed(1)},${(padT + plotH).toFixed(1)} L ${padL.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
        : '';
    return { polylinePoints: lineStr, areaPath: areaStr };
  }, [samples, metrics, padL, plotW, padT, plotH, zSpan]);

  const activeSample = hoverIdx !== null ? samples[hoverIdx] : null;
  const sampleA = cursorA !== null ? samples[cursorA] : null;
  const sampleB = cursorB !== null ? samples[cursorB] : null;
  const hasZeroDatum = metrics.minZ < 0 && metrics.maxZ > 0;
  const zeroY = padT + (1 - (0 - metrics.minZ) / zSpan) * plotH;

  const stepMetrics = useMemo(() => {
    if (!sampleA || !sampleB) return null;
    if (!Number.isFinite(sampleA.z) || !Number.isFinite(sampleB.z)) return null;
    const dx = Math.abs(sampleB.dist - sampleA.dist);
    const dz = sampleB.z - sampleA.z;
    const slopeDeg = dx > 1e-9 ? (Math.atan2(dz, dx) * 180) / Math.PI : 0;
    return { dx, dz, slopeDeg };
  }, [sampleA, sampleB]);

  const getIndexFromPointer = (svgEl: SVGSVGElement, clientX: number, clientY: number) => {
    let svgX: number;
    const ctm = svgEl.getScreenCTM();
    if (ctm) {
      const pt = svgEl.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      svgX = pt.matrixTransform(ctm.inverse()).x;
    } else {
      const rect = svgEl.getBoundingClientRect();
      svgX = ((clientX - rect.left) / rect.width) * svgW;
    }
    const t = Math.min(1, Math.max(0, (svgX - padL) / plotW));
    return Math.round(t * (samples.length - 1));
  };

  const handleExportProfileCsv = () => {
    const lines = [`Distance_${unit},Height_${unit},Col,Row`];
    for (const s of samples) {
      lines.push(
        `${s.dist.toFixed(5)},${Number.isFinite(s.z) ? s.z.toFixed(5) : ''},${s.col},${s.row}`
      );
    }
    const blob = new Blob([lines.join('\n') + '\n'], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBaseName}_profile.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div className="border-t border-slate-800 bg-slate-900/95 px-3 py-2 shrink-0">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
            <TrendingUp className="w-3.5 h-3.5" />
            Profile
          </span>
          <span className="font-mono tabular-nums text-slate-300">
            L: {metrics.maxDist.toFixed(2)} {uLabel}
          </span>
          <span className="font-mono tabular-nums text-emerald-300">
            ΔZ (Sz): {metrics.deltaZ.toFixed(3)} {uLabel}
          </span>
          {stepMetrics ? (
            <span className="font-mono tabular-nums text-pink-300 bg-pink-500/10 px-1.5 py-0.5 rounded border border-pink-500/30">
              A→B: ΔX={stepMetrics.dx.toFixed(2)} {uLabel} · ΔZ={stepMetrics.dz.toFixed(3)} {uLabel} · {stepMetrics.slopeDeg.toFixed(1)}°
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">
              Click plot to set A/B step cursors
            </span>
          )}
          {activeSample && Number.isFinite(activeSample.z) && (
            <span className="font-mono tabular-nums text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/30">
              d={activeSample.dist.toFixed(2)} {uLabel}, Z={activeSample.z.toFixed(3)} {uLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(cursorA !== null || cursorB !== null) && (
            <button
              onClick={() => {
                setCursorA(null);
                setCursorB(null);
              }}
              className="px-1.5 py-0.5 rounded text-[11px] bg-slate-800 hover:bg-slate-700 text-pink-300 border border-slate-700 cursor-pointer"
            >
              Clear A/B
            </button>
          )}
          <button
            onClick={handleExportProfileCsv}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
            title="Download cross-section profile as CSV"
          >
            <Download className="w-3 h-3 text-sky-400" />
            CSV
          </button>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
            title="Clear profile line"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div ref={containerRef} className="w-full">
        <svg
          width={svgW}
          height={svgH}
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full h-32 block select-none bg-slate-950/70 rounded border border-slate-800 cursor-crosshair"
          onClick={(e) => {
            const idx = getIndexFromPointer(e.currentTarget, e.clientX, e.clientY);
            if (cursorA === null || cursorB !== null) {
              setCursorA(idx);
              setCursorB(null);
            } else {
              setCursorB(idx);
            }
          }}
          onMouseMove={(e) => {
            const idx = getIndexFromPointer(e.currentTarget, e.clientX, e.clientY);
            setHoverIdx(idx);
            onHoverIndex(idx);
          }}
          onMouseLeave={() => {
            setHoverIdx(null);
            onHoverIndex(null);
          }}
        >
          <defs>
            <linearGradient id="profileAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid & Labels */}
          {[0, 0.5, 1].map((frac) => {
            const y = padT + frac * plotH;
            const val = metrics.maxZ - frac * zSpan;
            return (
              <g key={frac}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke="#1e293b"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {val.toFixed(2)}
                </text>
              </g>
            );
          })}

          {/* Z = 0 Datum Line when scan spans positive & negative */}
          {hasZeroDatum && (
            <g>
              <line
                x1={padL}
                y1={zeroY}
                x2={svgW - padR}
                y2={zeroY}
                stroke="#94a3b8"
                strokeOpacity="0.5"
                strokeDasharray="4 3"
              />
              <text
                x={svgW - padR - 4}
                y={zeroY - 3}
                textAnchor="end"
                className="fill-slate-400 text-[10px] font-mono"
              >
                Z=0
              </text>
            </g>
          )}

          {/* Shaded A-B Span */}
          {sampleA && sampleB && (
            <rect
              x={Math.min(
                padL + (sampleA.dist / metrics.maxDist) * plotW,
                padL + (sampleB.dist / metrics.maxDist) * plotW
              )}
              y={padT}
              width={Math.abs(
                ((sampleB.dist - sampleA.dist) / metrics.maxDist) * plotW
              )}
              height={plotH}
              fill="#f472b6"
              fillOpacity="0.1"
            />
          )}

          {/* X axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const x = padL + frac * plotW;
            return (
              <text
                key={frac}
                x={x}
                y={svgH - 6}
                textAnchor={frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}
                className="fill-slate-400 text-[10px] font-mono"
              >
                {(frac * metrics.maxDist).toFixed(1)} {uLabel}
              </text>
            );
          })}

          {/* Subtle translucent fill under curve */}
          {areaPath && <path d={areaPath} fill="url(#profileAreaGrad)" />}

          {/* Profile curve */}
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            strokeLinejoin="round"
            points={polylinePoints}
          />

          {/* A & B Step Height Cursors */}
          {[
            { label: 'A', sample: sampleA, color: '#f472b6' },
            { label: 'B', sample: sampleB, color: '#a78bfa' },
          ].map(
            (m) =>
              m.sample &&
              Number.isFinite(m.sample.z) && (
                <g key={m.label}>
                  <line
                    x1={padL + (m.sample.dist / metrics.maxDist) * plotW}
                    y1={padT}
                    x2={padL + (m.sample.dist / metrics.maxDist) * plotW}
                    y2={padT + plotH}
                    stroke={m.color}
                    strokeWidth="1.5"
                  />
                  <circle
                    cx={padL + (m.sample.dist / metrics.maxDist) * plotW}
                    cy={padT + (1 - (m.sample.z - metrics.minZ) / zSpan) * plotH}
                    r="4"
                    fill={m.color}
                    stroke="#0f172a"
                    strokeWidth="1.5"
                  />
                  <text
                    x={padL + (m.sample.dist / metrics.maxDist) * plotW + 5}
                    y={padT + 11}
                    fill={m.color}
                    className="text-[10px] font-mono font-bold"
                  >
                    {m.label}
                  </text>
                </g>
              )
          )}

          {/* Hover cursor */}
          {activeSample && Number.isFinite(activeSample.z) && (
            <g>
              <line
                x1={padL + (activeSample.dist / metrics.maxDist) * plotW}
                y1={padT}
                x2={padL + (activeSample.dist / metrics.maxDist) * plotW}
                y2={padT + plotH}
                stroke="#fbbf24"
                strokeWidth="1.5"
                strokeDasharray="2 2"
              />
              <circle
                cx={padL + (activeSample.dist / metrics.maxDist) * plotW}
                cy={padT + (1 - (activeSample.z - metrics.minZ) / zSpan) * plotH}
                r="4"
                fill="#fbbf24"
                stroke="#0f172a"
                strokeWidth="1.5"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};
