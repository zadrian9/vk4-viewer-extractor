import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Columns2, Layers, Loader2, Maximize2 } from 'lucide-react';
import {
  ColormapName,
  DisplayRangeConfig,
  LoadedFileEntry,
  ProcessedScan,
  ThemeMode,
} from '../types/vk4';
import { getColormapLut, sampleColormap } from '../core/colormaps';
import {
  computeDisplayRange,
  unitLabel,
  unitMultiplierFromUm,
} from '../core/processing';

interface CompareViewProps {
  files: LoadedFileEntry[];
  scanAId: string | null;
  scanBId: string | null;
  onSelectA: (id: string) => void;
  onSelectB: (id: string) => void;
  colormap: ColormapName;
  displayRangeConfig: DisplayRangeConfig;
  theme?: ThemeMode;
}

type CompareMode = 'side-by-side' | 'diff';

function paintProcessedToCanvas(
  processed: ProcessedScan,
  colormap: ColormapName,
  displayRangeConfig: DisplayRangeConfig,
  nativeLut?: Uint8Array | null
): HTMLCanvasElement {
  const { width, height, z, stats } = processed;
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const ctx = off.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const lut = getColormapLut(colormap, nativeLut);
  const range = computeDisplayRange(z, stats, displayRangeConfig);
  const span = range.max - range.min > 1e-12 ? range.max - range.min : 1;
  const rgbTmp: [number, number, number] = [0, 0, 0];

  for (let i = 0; i < width * height; i++) {
    const v = z[i];
    const p4 = i * 4;
    if (!Number.isFinite(v)) {
      img.data[p4] = 28;
      img.data[p4 + 1] = 35;
      img.data[p4 + 2] = 48;
      img.data[p4 + 3] = 255;
    } else {
      sampleColormap(lut, (v - range.min) / span, rgbTmp);
      img.data[p4] = rgbTmp[0];
      img.data[p4 + 1] = rgbTmp[1];
      img.data[p4 + 2] = rgbTmp[2];
      img.data[p4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return off;
}

export const CompareView: React.FC<CompareViewProps> = ({
  files,
  scanAId,
  scanBId,
  onSelectA,
  onSelectB,
  colormap,
  displayRangeConfig,
  theme = 'dark',
}) => {
  const [mode, setMode] = useState<CompareMode>('side-by-side');
  const [hoverPx, setHoverPx] = useState<{ col: number; row: number } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasARef = useRef<HTMLCanvasElement>(null);
  const canvasBRef = useRef<HTMLCanvasElement>(null);
  const canvasDiffRef = useRef<HTMLCanvasElement>(null);

  const [, setForcePaint] = useState(0);

  // Trigger clean canvas resize repaint when layout changes
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setForcePaint((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Synchronized pan/zoom transform across canvases
  const viewRef = useRef({ scale: 1, panX: 0, panY: 0, initialized: false });
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const entryA = useMemo(
    () => files.find((f) => f.id === scanAId) ?? null,
    [files, scanAId]
  );
  const entryB = useMemo(
    () => files.find((f) => f.id === scanBId) ?? null,
    [files, scanBId]
  );

  // Compute Difference Map & Quantitative Deltas (in Scan A's unit)
  const diffData = useMemo(() => {
    const pA = entryA?.processed;
    const pB = entryB?.processed;
    if (!pA || !pB) return null;

    const unitScaleBtoA =
      unitMultiplierFromUm(pA.unit) / unitMultiplierFromUm(pB.unit);
    const w = pA.width;
    const h = pA.height;
    const diff = new Float32Array(w * h);
    let sum = 0;
    let sumSq = 0;
    let absMax = 0;
    let validCount = 0;
    const sameGrid = w === pB.width && h === pB.height;

    for (let r = 0; r < h; r++) {
      const br = sameGrid ? r : Math.min(pB.height - 1, Math.round((r / Math.max(1, h - 1)) * (pB.height - 1)));
      for (let c = 0; c < w; c++) {
        const bc = sameGrid ? c : Math.min(pB.width - 1, Math.round((c / Math.max(1, w - 1)) * (pB.width - 1)));
        const idxA = r * w + c;
        const idxB = br * pB.width + bc;
        const za = pA.z[idxA];
        const zb = pB.z[idxB] * unitScaleBtoA;
        if (!Number.isFinite(za) || !Number.isFinite(zb)) {
          diff[idxA] = Number.NaN;
        } else {
          const d = za - zb;
          diff[idxA] = d;
          sum += d;
          sumSq += d * d;
          const ad = Math.abs(d);
          if (ad > absMax) absMax = ad;
          validCount++;
        }
      }
    }

    const meanDiff = validCount > 0 ? sum / validCount : 0;
    const rmsDiff = validCount > 0 ? Math.sqrt(sumSq / validCount) : 0;

    return {
      width: w,
      height: h,
      diff,
      absMax: Math.max(1e-6, absMax),
      meanDiff,
      rmsDiff,
      dSz: pA.stats.sz - pB.stats.sz * unitScaleBtoA,
      dSa: pA.stats.sa - pB.stats.sa * unitScaleBtoA,
      dSq: pA.stats.sq - pB.stats.sq * unitScaleBtoA,
      resampled: !sameGrid,
      uLabel: unitLabel(pA.unit),
    };
  }, [entryA?.processed, entryB?.processed]);

  const offscreenA = useMemo(() => {
    if (!entryA?.processed) return null;
    return paintProcessedToCanvas(
      entryA.processed,
      colormap,
      displayRangeConfig,
      entryA.scan?.nativeHeightLut
    );
  }, [entryA?.processed, entryA?.scan?.nativeHeightLut, colormap, displayRangeConfig]);

  const offscreenB = useMemo(() => {
    if (!entryB?.processed) return null;
    return paintProcessedToCanvas(
      entryB.processed,
      colormap,
      displayRangeConfig,
      entryB.scan?.nativeHeightLut
    );
  }, [entryB?.processed, entryB?.scan?.nativeHeightLut, colormap, displayRangeConfig]);

  const offscreenDiff = useMemo(() => {
    if (!diffData) return null;
    const { width, height, diff, absMax } = diffData;
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const ctx = off.getContext('2d')!;
    const img = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i++) {
      const d = diff[i];
      const p4 = i * 4;
      if (!Number.isFinite(d)) {
        img.data[p4] = 30;
        img.data[p4 + 1] = 41;
        img.data[p4 + 2] = 59;
        img.data[p4 + 3] = 255;
      } else {
        // Diverging palette: Blue (-absMax) -> Slate/White (0) -> Red (+absMax)
        const n = Math.max(-1, Math.min(1, d / absMax));
        if (n >= 0) {
          img.data[p4] = 244;
          img.data[p4 + 1] = Math.round(244 * (1 - n * 0.78));
          img.data[p4 + 2] = Math.round(244 * (1 - n * 0.85));
        } else {
          const k = -n;
          img.data[p4] = Math.round(244 * (1 - k * 0.85));
          img.data[p4 + 1] = Math.round(244 * (1 - k * 0.48));
          img.data[p4 + 2] = 248;
        }
        img.data[p4 + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return off;
  }, [diffData]);

  // Reset / Fit view helper
  const fitAll = useMemo(() => {
    return () => {
      const targetCanvas =
        mode === 'diff' ? canvasDiffRef.current : canvasARef.current;
      const src = offscreenA;
      if (!targetCanvas || !src) return;
      const pad = 20;
      const cw = Math.max(100, targetCanvas.clientWidth);
      const ch = Math.max(100, targetCanvas.clientHeight);
      const scale = Math.min(
        (cw - pad * 2) / src.width,
        (ch - pad * 2) / src.height
      );
      viewRef.current = {
        scale: Math.max(0.05, scale),
        panX: (cw - src.width * scale) * 0.5,
        panY: (ch - src.height * scale) * 0.5,
        initialized: true,
      };
    };
  }, [mode, offscreenA]);

  useEffect(() => {
    viewRef.current.initialized = false;
  }, [scanAId, scanBId, mode]);

  // Render synchronized canvases
  useEffect(() => {
    const drawPane = (
      canvas: HTMLCanvasElement | null,
      off: HTMLCanvasElement | null
    ) => {
      if (!canvas || !off) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) return;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (!viewRef.current.initialized) {
        const pad = 20;
        const scale = Math.min((w - pad * 2) / off.width, (h - pad * 2) / off.height);
        viewRef.current = {
          scale: Math.max(0.05, scale),
          panX: (w - off.width * scale) * 0.5,
          panY: (h - off.height * scale) * 0.5,
          initialized: true,
        };
      }

      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = theme === 'light' ? '#f1f5f9' : '#090d14';
      ctx.fillRect(0, 0, w, h);

      const { scale, panX, panY } = viewRef.current;
      ctx.save();
      ctx.translate(panX, panY);
      ctx.scale(scale, scale);
      ctx.imageSmoothingEnabled = scale < 3;
      ctx.drawImage(off, 0, 0);
      ctx.restore();

      if (hoverPx) {
        const hx = panX + hoverPx.col * scale;
        const hy = panY + hoverPx.row * scale;
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx - 10, hy);
        ctx.lineTo(hx + 10, hy);
        ctx.moveTo(hx, hy - 10);
        ctx.lineTo(hx, hy + 10);
        ctx.stroke();
      }
    };

    if (mode === 'side-by-side') {
      drawPane(canvasARef.current, offscreenA);
      drawPane(canvasBRef.current, offscreenB);
    } else {
      drawPane(canvasDiffRef.current, offscreenDiff);
    }
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      viewRef.current.panX += dx;
      viewRef.current.panY += dy;
    }
    const { scale, panX, panY } = viewRef.current;
    const col = Math.floor((x - panX) / Math.max(1e-6, scale));
    const row = Math.floor((y - panY) / Math.max(1e-6, scale));
    if (
      entryA?.processed &&
      col >= 0 &&
      row >= 0 &&
      col < entryA.processed.width &&
      row < entryA.processed.height
    ) {
      setHoverPx({ col, row });
    } else {
      setHoverPx(null);
    }
  };

  const handlePointerUp = () => {
    dragRef.current.active = false;
  };

  const applyZoom = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const v = viewRef.current;
    const nextScale = Math.min(40, Math.max(0.05, v.scale * factor));
    const ratio = nextScale / v.scale;
    v.panX = cx - (cx - v.panX) * ratio;
    v.panY = cy - (cy - v.panY) * ratio;
    v.scale = nextScale;
    setForcePaint((n) => n + 1);
  };

  const hoverValues = useMemo(() => {
    if (!hoverPx || !entryA?.processed || !entryB?.processed) return null;
    const pA = entryA.processed;
    const pB = entryB.processed;
    const unitScaleBtoA =
      unitMultiplierFromUm(pA.unit) / unitMultiplierFromUm(pB.unit);
    const za = pA.z[hoverPx.row * pA.width + hoverPx.col];
    const br = Math.min(
      pB.height - 1,
      Math.round((hoverPx.row / Math.max(1, pA.height - 1)) * (pB.height - 1))
    );
    const bc = Math.min(
      pB.width - 1,
      Math.round((hoverPx.col / Math.max(1, pA.width - 1)) * (pB.width - 1))
    );
    const zb = pB.z[br * pB.width + bc] * unitScaleBtoA;
    const d = Number.isFinite(za) && Number.isFinite(zb) ? za - zb : Number.NaN;
    return { za, zb, d, uLabel: unitLabel(pA.unit) };
  }, [hoverPx, entryA?.processed, entryB?.processed]);

  return (
    <div ref={containerRef} className="flex flex-col h-full bg-[#090d14] select-none">
      {/* Top Compare Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/95 border-b border-slate-800 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 font-semibold">
              A
            </span>
            <select
              value={scanAId ?? ''}
              onChange={(e) => onSelectA(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 max-w-44 truncate"
            >
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.fileName}
                </option>
              ))}
            </select>
          </label>

          <button
            onClick={() => {
              if (scanAId && scanBId) {
                onSelectA(scanBId);
                onSelectB(scanAId);
              }
            }}
            className="p-1 rounded bg-slate-950 border border-slate-700 text-slate-400 hover:text-sky-300 cursor-pointer"
            title="Swap Scan A and Scan B"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>

          <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-semibold">
              B
            </span>
            <select
              value={scanBId ?? ''}
              onChange={(e) => onSelectB(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200 max-w-44 truncate"
            >
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.fileName}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded bg-slate-950 border border-slate-700 p-0.5">
            <button
              onClick={() => setMode('side-by-side')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                mode === 'side-by-side'
                  ? 'bg-sky-500/20 text-sky-300 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3 h-3" />
              Side-by-Side
            </button>
            <button
              onClick={() => setMode('diff')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                mode === 'diff'
                  ? 'bg-sky-500/20 text-sky-300 font-medium'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3 h-3" />
              Diff (A − B)
            </button>
          </div>

          <button
            onClick={() => {
              fitAll();
              setForcePaint((n) => n + 1);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:text-sky-300 text-[11px] cursor-pointer"
            title="Fit synchronized views"
          >
            <Maximize2 className="w-3 h-3" />
            Fit
          </button>
        </div>
      </div>

      {/* Main Comparison Canvas Area */}
      {!entryA?.processed || !entryB?.processed ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
          <span className="text-xs font-mono">
            {files.length < 2
              ? 'Load another scan to compare two surfaces, or select any scan above.'
              : 'Loading selected comparison scans...'}
          </span>
        </div>
      ) : mode === 'side-by-side' ? (
        <div className="flex-1 min-h-0 grid grid-cols-2 divide-x divide-slate-800">
          <div className="relative min-w-0 min-h-0">
            <div className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-mono text-sky-300 pointer-events-none">
              A: {entryA.fileName} ({entryA.processed.width}×{entryA.processed.height})
            </div>
            <canvas
              ref={canvasARef}
              onPointerDown={handlePointerDown}
              onPointerMove={(e) => {
                handlePointerMove(e);
                setForcePaint((n) => n + 1);
              }}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                handlePointerUp();
                setHoverPx(null);
              }}
              onWheel={applyZoom}
              className="w-full h-full block cursor-grab active:cursor-grabbing"
            />
          </div>

          <div className="relative min-w-0 min-h-0">
            <div className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-mono text-emerald-300 pointer-events-none">
              B: {entryB.fileName} ({entryB.processed.width}×{entryB.processed.height})
            </div>
            <canvas
              ref={canvasBRef}
              onPointerDown={handlePointerDown}
              onPointerMove={(e) => {
                handlePointerMove(e);
                setForcePaint((n) => n + 1);
              }}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                handlePointerUp();
                setHoverPx(null);
              }}
              onWheel={applyZoom}
              className="w-full h-full block cursor-grab active:cursor-grabbing"
            />
          </div>
        </div>
      ) : (
        <div className="relative flex-1 min-h-0">
          {diffData && (
            <div className="absolute top-2 left-2 z-10 px-2.5 py-1 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-mono text-slate-200 pointer-events-none flex items-center gap-3">
              <span>Difference Map: A − B (±{diffData.absMax.toFixed(3)} {diffData.uLabel})</span>
              <span className="text-sky-400">Blue = B higher</span>
              <span className="text-rose-400">Red = A higher</span>
              {diffData.resampled && (
                <span className="text-amber-300">B resampled to A grid</span>
              )}
            </div>
          )}
          <canvas
            ref={canvasDiffRef}
            onPointerDown={handlePointerDown}
            onPointerMove={(e) => {
              handlePointerMove(e);
              setForcePaint((n) => n + 1);
            }}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              handlePointerUp();
              setHoverPx(null);
            }}
            onWheel={applyZoom}
            className="w-full h-full block cursor-grab active:cursor-grabbing"
          />
        </div>
      )}

      {/* Bottom Quantitative Delta HUD */}
      {diffData && (
        <div className="shrink-0 px-3 py-1.5 bg-slate-900/95 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-300">
          <div className="flex flex-wrap items-center gap-4">
            <span>
              ΔSz:{' '}
              <strong className={diffData.dSz >= 0 ? 'text-rose-300' : 'text-sky-300'}>
                {diffData.dSz >= 0 ? '+' : ''}
                {diffData.dSz.toFixed(3)} {diffData.uLabel}
              </strong>
            </span>
            <span>
              ΔSa:{' '}
              <strong className={diffData.dSa >= 0 ? 'text-rose-300' : 'text-sky-300'}>
                {diffData.dSa >= 0 ? '+' : ''}
                {diffData.dSa.toFixed(3)} {diffData.uLabel}
              </strong>
            </span>
            <span>
              ΔSq:{' '}
              <strong className={diffData.dSq >= 0 ? 'text-rose-300' : 'text-sky-300'}>
                {diffData.dSq >= 0 ? '+' : ''}
                {diffData.dSq.toFixed(3)} {diffData.uLabel}
              </strong>
            </span>
            <span>
              Mean(A−B):{' '}
              <strong className="text-slate-100">
                {diffData.meanDiff >= 0 ? '+' : ''}
                {diffData.meanDiff.toFixed(3)} {diffData.uLabel}
              </strong>
            </span>
            <span>
              RMS Diff:{' '}
              <strong className="text-amber-300">
                {diffData.rmsDiff.toFixed(3)} {diffData.uLabel}
              </strong>
            </span>
          </div>

          {hoverValues && hoverPx && (
            <div className="text-sky-300">
              [{hoverPx.col},{hoverPx.row}] A:{' '}
              {Number.isFinite(hoverValues.za) ? hoverValues.za.toFixed(2) : '—'} · B:{' '}
              {Number.isFinite(hoverValues.zb) ? hoverValues.zb.toFixed(2) : '—'} · Δ:{' '}
              {Number.isFinite(hoverValues.d)
                ? `${hoverValues.d >= 0 ? '+' : ''}${hoverValues.d.toFixed(3)}`
                : '—'}{' '}
              {hoverValues.uLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
