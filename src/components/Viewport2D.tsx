import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Crop,
  Crosshair,
  Maximize2,
  MousePointer,
  Ruler,
  TrendingUp,
  RotateCcw,
} from 'lucide-react';
import {
  ColormapName,
  DisplayRangeConfig,
  PixelPoint,
  ProcessedScan,
  ProfileLine,
  RoiRect,
  RulerPoints,
  ThemeMode,
  Viewport2DLayer,
  Vk4Scan,
} from '../types/vk4';
import { getColormapLut, sampleColormap } from '../core/colormaps';
import {
  computeDisplayRange,
  computeEnclosedVolume,
  unitLabel,
} from '../core/processing';

export type Tool2D = 'pan' | 'roi' | 'profile' | 'ruler' | 'three-point' | 'volume';

interface Viewport2DProps {
  scan: Vk4Scan;
  processed: ProcessedScan;
  colormap: ColormapName;
  displayRangeConfig: DisplayRangeConfig;
  theme?: ThemeMode;
  fitTrigger?: number;
  layer: Viewport2DLayer;
  onLayerChange: (layer: Viewport2DLayer) => void;
  activeTool: Tool2D;
  onToolChange: (tool: Tool2D) => void;
  roi: RoiRect | null;
  onRoiChange: (roi: RoiRect | null) => void;
  profileLine: ProfileLine | null;
  onProfileLineChange: (line: ProfileLine | null) => void;
  profileHoverPoint: PixelPoint | null;
  ruler: RulerPoints | null;
  onRulerChange: (ruler: RulerPoints | null) => void;
  threePoints: PixelPoint[];
  onAddThreePoint: (pt: PixelPoint) => void;
}

export const Viewport2D: React.FC<Viewport2DProps> = ({
  scan,
  processed,
  colormap,
  displayRangeConfig,
  theme = 'dark',
  fitTrigger = 0,
  layer,
  onLayerChange,
  activeTool,
  onToolChange,
  roi,
  onRoiChange,
  profileLine,
  onProfileLineChange,
  profileHoverPoint,
  ruler,
  onRulerChange,
  threePoints,
  onAddThreePoint,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [volumePoly, setVolumePoly] = useState<PixelPoint[]>([]);
  const [volumeClosed, setVolumeClosed] = useState(false);
  const [volumeDatum, setVolumeDatum] = useState<'zero' | 'mean'>('zero');
  const [showEmbeddedLines, setShowEmbeddedLines] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{
    col: number;
    row: number;
    x: number;
    y: number;
    z: number;
    light?: number;
    rgb?: [number, number, number];
  } | null>(null);

  const dragRef = useRef<{
    mode: 'pan' | 'roi' | 'profile' | null;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    startPixel: PixelPoint | null;
  }>({
    mode: null,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
    startPixel: null,
  });

  const [draftRoi, setDraftRoi] = useState<RoiRect | null>(null);
  const [draftProfile, setDraftProfile] = useState<ProfileLine | null>(null);
  const [rulerStart, setRulerStart] = useState<PixelPoint | null>(null);

  const lut = useMemo(
    () => getColormapLut(colormap, scan.nativeHeightLut),
    [colormap, scan.nativeHeightLut]
  );

  const displayRange = useMemo(
    () => computeDisplayRange(processed.z, processed.stats, displayRangeConfig),
    [processed.z, processed.stats, displayRangeConfig]
  );

  // Build offscreen bitmap for the current processed scan & selected layer
  useEffect(() => {
    const { width, height, z, rgb, light } = processed;
    const off = offscreenRef.current ?? document.createElement('canvas');
    off.width = width;
    off.height = height;
    offscreenRef.current = off;

    const ctx = off.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(width, height);
    const data = img.data;
    const span = displayRange.max - displayRange.min > 1e-12 ? displayRange.max - displayRange.min : 1;
    const colorTmp: [number, number, number] = [0, 0, 0];

    // If user requests color_light from full scan, map via sourceRoi & stride
    const useColorLight = layer === 'color_light' && scan.colorLightRgb !== null;
    let lightMin = 65535;
    let lightMax = 0;
    if (layer === 'light' && light) {
      for (let i = 0; i < light.length; i++) {
        if (light[i] < lightMin) lightMin = light[i];
        if (light[i] > lightMax) lightMax = light[i];
      }
    }
    const lightSpan = Math.max(1, lightMax - lightMin);

    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const idx = r * width + c;
        const i4 = idx * 4;

        if (layer === 'color_peak' && rgb) {
          const i3 = idx * 3;
          data[i4] = rgb[i3];
          data[i4 + 1] = rgb[i3 + 1];
          data[i4 + 2] = rgb[i3 + 2];
          data[i4 + 3] = 255;
        } else if (useColorLight && scan.colorLightRgb) {
          const srcR = processed.sourceRoi.y0 + r * processed.stride;
          const srcC = processed.sourceRoi.x0 + c * processed.stride;
          const s3 = (srcR * scan.width + srcC) * 3;
          data[i4] = scan.colorLightRgb[s3];
          data[i4 + 1] = scan.colorLightRgb[s3 + 1];
          data[i4 + 2] = scan.colorLightRgb[s3 + 2];
          data[i4 + 3] = 255;
        } else if (layer === 'light' && light) {
          const g = Math.round(((light[idx] - lightMin) / lightSpan) * 255);
          data[i4] = g;
          data[i4 + 1] = g;
          data[i4 + 2] = g;
          data[i4 + 3] = 255;
        } else {
          const zv = z[idx];
          if (!Number.isFinite(zv)) {
            data[i4] = 15;
            data[i4 + 1] = 23;
            data[i4 + 2] = 42;
            data[i4 + 3] = 255;
          } else {
            sampleColormap(lut, (zv - displayRange.min) / span, colorTmp);
            data[i4] = colorTmp[0];
            data[i4 + 1] = colorTmp[1];
            data[i4 + 2] = colorTmp[2];
            data[i4 + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);
    drawOverlay();
  }, [processed, scan, layer, lut, displayRange]);

  const fitView = () => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const pad = 28;
    const availW = Math.max(50, rect.width - pad * 2);
    const availH = Math.max(50, rect.height - pad * 2);
    const scale = Math.min(availW / processed.width, availH / processed.height);
    setZoom(scale);
    setPan({
      x: (rect.width - processed.width * scale) / 2,
      y: (rect.height - processed.height * scale) / 2,
    });
  };

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const drawOverlayRef = useRef<() => void>(() => {});

  useEffect(() => {
    fitView();
  }, [scan.id, processed.width, processed.height, fitTrigger]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => {
      drawOverlayRef.current();
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, []);

  // Attach native non-passive wheel listener to zoom smoothly without browser console warnings
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const nextZoom = Math.min(30, Math.max(0.1, curZoom * factor));
      const ratio = nextZoom / curZoom;
      setPan({
        x: mx - (mx - curPan.x) * ratio,
        y: my - (my - curPan.y) * ratio,
      });
      setZoom(nextZoom);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const clientToPixel = (clientX: number, clientY: number): PixelPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { col: 0, row: 0 };
    const rect = canvas.getBoundingClientRect();
    const cx = clientX - rect.left;
    const cy = clientY - rect.top;
    const col = Math.min(
      processed.width - 1,
      Math.max(0, Math.floor((cx - pan.x) / zoom))
    );
    const row = Math.min(
      processed.height - 1,
      Math.max(0, Math.floor((cy - pan.y) / zoom))
    );
    return { col, row };
  };

  const drawOverlay = () => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const off = offscreenRef.current;
    if (!canvas || !container || !off) return;

    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme === 'light' ? '#e2e8f0' : '#090d14';
    ctx.fillRect(0, 0, w, h);

    ctx.imageSmoothingEnabled = zoom < 2;
    ctx.drawImage(off, pan.x, pan.y, processed.width * zoom, processed.height * zoom);

    const toScreenX = (col: number) => pan.x + (col + 0.5) * zoom;
    const toScreenY = (row: number) => pan.y + (row + 0.5) * zoom;

    // Draw draft ROI box while dragging
    const activeRoi = draftRoi;
    if (activeRoi) {
      const x0 = pan.x + Math.min(activeRoi.x0, activeRoi.x1) * zoom;
      const y0 = pan.y + Math.min(activeRoi.y0, activeRoi.y1) * zoom;
      const rw = (Math.abs(activeRoi.x1 - activeRoi.x0) + 1) * zoom;
      const rh = (Math.abs(activeRoi.y1 - activeRoi.y0) + 1) * zoom;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(x0, y0, rw, rh);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
      ctx.fillRect(x0, y0, rw, rh);
    }

    // Draw Cross-section Profile Line
    const pLine = draftProfile ?? profileLine;
    if (pLine) {
      const sx = toScreenX(pLine.start.col);
      const sy = toScreenY(pLine.start.row);
      const ex = toScreenX(pLine.end.col);
      const ey = toScreenY(pLine.end.row);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      for (const [px, py] of [
        [sx, sy],
        [ex, ey],
      ]) {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      if (profileHoverPoint) {
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(
          toScreenX(profileHoverPoint.col),
          toScreenY(profileHoverPoint.row),
          5,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }

    // Draw Ruler
    if (ruler) {
      const sx = toScreenX(ruler.start.col);
      const sy = toScreenY(ruler.start.row);
      const ex = toScreenX(ruler.end.col);
      const ey = toScreenY(ruler.end.row);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      for (const [px, py] of [
        [sx, sy],
        [ex, ey],
      ]) {
        ctx.fillStyle = '#34d399';
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (rulerStart) {
      ctx.fillStyle = '#34d399';
      ctx.beginPath();
      ctx.arc(toScreenX(rulerStart.col), toScreenY(rulerStart.row), 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw 3-Point Leveling markers (mapped from raw scan coords)
    if (threePoints.length > 0) {
      threePoints.forEach((pt, idx) => {
        const localCol = (pt.col - processed.sourceRoi.x0) / processed.stride;
        const localRow = (pt.row - processed.sourceRoi.y0) / processed.stride;
        const sx = toScreenX(localCol);
        const sy = toScreenY(localRow);
        ctx.fillStyle = '#f472b6';
        ctx.strokeStyle = '#090d14';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#f472b6';
        ctx.font = 'bold 11px monospace';
        ctx.fillText(`P${idx + 1}`, sx + 7, sy - 6);
      });
    }

    // Draw Volume Polygon
    if (volumePoly.length > 0) {
      ctx.strokeStyle = '#10b981';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(toScreenX(volumePoly[0].col), toScreenY(volumePoly[0].row));
      for (let i = 1; i < volumePoly.length; i++) {
        ctx.lineTo(toScreenX(volumePoly[i].col), toScreenY(volumePoly[i].row));
      }
      if (volumeClosed && volumePoly.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
        ctx.fill();
      }
      ctx.stroke();
      for (const vp of volumePoly) {
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc(toScreenX(vp.col), toScreenY(vp.row), 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Draw Embedded Keyence VK4 measurement lines if toggled
    if (showEmbeddedLines && scan.metadata.embeddedLines && scan.metadata.embeddedLines.length > 0) {
      for (const el of scan.metadata.embeddedLines) {
        const c0 = (el.x0 - processed.sourceRoi.x0) / processed.stride;
        const r0 = (el.y0 - processed.sourceRoi.y0) / processed.stride;
        const c1 = (el.x1 - processed.sourceRoi.x0) / processed.stride;
        const r1 = (el.y1 - processed.sourceRoi.y0) / processed.stride;
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(toScreenX(c0), toScreenY(r0));
        ctx.lineTo(toScreenX(c1), toScreenY(r1));
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  };

  useEffect(() => {
    setVolumePoly([]);
    setVolumeClosed(false);
  }, [scan.id, processed.width, processed.height]);

  useEffect(() => {
    drawOverlayRef.current = drawOverlay;
    drawOverlay();
  }, [
    zoom,
    pan,
    theme,
    draftRoi,
    roi,
    draftProfile,
    profileLine,
    profileHoverPoint,
    ruler,
    rulerStart,
    threePoints,
    volumePoly,
    volumeClosed,
    showEmbeddedLines,
  ]);

  const volumeResult = useMemo(() => {
    if (!volumeClosed || volumePoly.length < 3) return null;
    return computeEnclosedVolume(processed, volumePoly, volumeDatum);
  }, [processed, volumePoly, volumeClosed, volumeDatum]);

  const rulerMetrics = useMemo(() => {
    if (!ruler) return null;
    const dx = (ruler.end.col - ruler.start.col) * processed.xStep;
    const dy = -(ruler.end.row - ruler.start.row) * processed.yStep;
    const xyDist = Math.hypot(dx, dy);
    const z1 = processed.z[ruler.start.row * processed.width + ruler.start.col];
    const z2 = processed.z[ruler.end.row * processed.width + ruler.end.col];
    const dz = Number.isFinite(z1) && Number.isFinite(z2) ? z2 - z1 : Number.NaN;
    const dist3d = Number.isFinite(dz) ? Math.hypot(xyDist, dz) : Number.NaN;
    return { dx, dy, xyDist, dz, dist3d };
  }, [ruler, processed]);

  const uLabel = unitLabel(processed.unit);

  return (
    <div className="flex flex-col h-full bg-[#090d14] select-none">
      {/* 2D Toolbar (wraps cleanly in narrow split panes) */}
      <div className="min-h-9 py-1 shrink-0 flex flex-wrap items-center justify-between gap-1.5 px-2 bg-slate-900/90 border-b border-slate-800 text-xs">
        <div className="flex flex-wrap items-center gap-1">
          {[
            { id: 'pan' as Tool2D, icon: MousePointer, label: 'Inspect' },
            { id: 'roi' as Tool2D, icon: Crop, label: 'ROI' },
            { id: 'profile' as Tool2D, icon: TrendingUp, label: 'Profile' },
            { id: 'ruler' as Tool2D, icon: Ruler, label: 'Ruler' },
            { id: 'three-point' as Tool2D, icon: Crosshair, label: '3-Pt' },
            { id: 'volume' as Tool2D, icon: Box, label: 'Volume' },
          ].map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                onClick={() => onToolChange(tool.id)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/50'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tool.label}</span>
              </button>
            );
          })}

          {roi && (
            <button
              onClick={() => onRoiChange(null)}
              className="inline-flex items-center gap-1 ml-1 px-2 py-1 rounded text-[11px] bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 cursor-pointer"
              title="Reset ROI Crop to full scan"
            >
              <RotateCcw className="w-3 h-3" />
              Reset ROI
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded bg-slate-950 border border-slate-700 p-0.5">
            {(
              [
                { id: 'height' as Viewport2DLayer, label: 'Height', show: true },
                { id: 'color_peak' as Viewport2DLayer, label: 'RGB', show: Boolean(scan.colorPeakRgb) },
                { id: 'light' as Viewport2DLayer, label: 'Laser', show: Boolean(scan.lightRaw) },
                { id: 'color_light' as Viewport2DLayer, label: 'C+L', show: Boolean(scan.colorLightRgb) },
              ]
            )
              .filter((item) => item.show)
              .map((item) => (
                <button
                  key={item.id}
                  onClick={() => onLayerChange(item.id)}
                  className={`px-2 py-0.5 rounded text-[11px] transition cursor-pointer ${
                    layer === item.id
                      ? 'bg-sky-500/20 text-sky-300 font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
          </div>

          {scan.metadata.embeddedLines && scan.metadata.embeddedLines.length > 0 && (
            <button
              onClick={() => setShowEmbeddedLines((v) => !v)}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                showEmbeddedLines
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                  : 'bg-slate-950 border-slate-700 text-slate-400'
              }`}
              title="Toggle Keyence embedded line overlays"
            >
              VK4 Lines
            </button>
          )}

          <button
            onClick={fitView}
            className="p-1 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:text-sky-300 cursor-pointer"
            title="Fit to view"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Canvas Stage + Colorbar */}
      <div className="relative flex-1 min-h-0 flex">
        <div ref={containerRef} className="relative flex-1 min-w-0 h-full overflow-hidden">
          <canvas
            ref={canvasRef}
            className={`w-full h-full block ${
              activeTool === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
            }`}
            onMouseDown={(e) => {
              const pxPt = clientToPixel(e.clientX, e.clientY);
              // Middle mouse or Pan tool pans
              if (e.button === 1 || activeTool === 'pan') {
                dragRef.current = {
                  mode: 'pan',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startPanX: pan.x,
                  startPanY: pan.y,
                  startPixel: null,
                };
                return;
              }
              if (e.button !== 0) return;

              if (activeTool === 'roi') {
                dragRef.current = {
                  mode: 'roi',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startPanX: pan.x,
                  startPanY: pan.y,
                  startPixel: pxPt,
                };
                setDraftRoi({ x0: pxPt.col, y0: pxPt.row, x1: pxPt.col, y1: pxPt.row });
              } else if (activeTool === 'profile') {
                dragRef.current = {
                  mode: 'profile',
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startPanX: pan.x,
                  startPanY: pan.y,
                  startPixel: pxPt,
                };
                setDraftProfile({ start: pxPt, end: pxPt });
              } else if (activeTool === 'ruler') {
                if (!rulerStart) {
                  setRulerStart(pxPt);
                  onRulerChange(null);
                } else {
                  onRulerChange({ start: rulerStart, end: pxPt });
                  setRulerStart(null);
                }
              } else if (activeTool === 'three-point') {
                // Convert local processed pixel back to raw scan pixel
                onAddThreePoint({
                  col: processed.sourceRoi.x0 + pxPt.col * processed.stride,
                  row: processed.sourceRoi.y0 + pxPt.row * processed.stride,
                });
              } else if (activeTool === 'volume') {
                if (volumeClosed) {
                  setVolumePoly([pxPt]);
                  setVolumeClosed(false);
                } else if (
                  volumePoly.length >= 3 &&
                  Math.hypot(
                    (pxPt.col - volumePoly[0].col) * zoom,
                    (pxPt.row - volumePoly[0].row) * zoom
                  ) < 12
                ) {
                  setVolumeClosed(true);
                } else {
                  setVolumePoly((prev) => [...prev, pxPt]);
                }
              }
            }}
            onDoubleClick={() => {
              if (activeTool === 'volume' && volumePoly.length >= 3) {
                setVolumeClosed(true);
              }
            }}
            onMouseMove={(e) => {
              const pxPt = clientToPixel(e.clientX, e.clientY);
              const idx = pxPt.row * processed.width + pxPt.col;
              const zVal = processed.z[idx];
              setHoverInfo({
                col: pxPt.col,
                row: pxPt.row,
                x: pxPt.col * processed.xStep,
                y: (processed.height - 1 - pxPt.row) * processed.yStep,
                z: zVal,
                light: processed.light ? processed.light[idx] : undefined,
                rgb: processed.rgb
                  ? [
                      processed.rgb[idx * 3],
                      processed.rgb[idx * 3 + 1],
                      processed.rgb[idx * 3 + 2],
                    ]
                  : undefined,
              });

              const d = dragRef.current;
              if (d.mode === 'pan') {
                setPan({
                  x: d.startPanX + (e.clientX - d.startClientX),
                  y: d.startPanY + (e.clientY - d.startClientY),
                });
              } else if (d.mode === 'roi' && d.startPixel) {
                setDraftRoi({
                  x0: d.startPixel.col,
                  y0: d.startPixel.row,
                  x1: pxPt.col,
                  y1: pxPt.row,
                });
              } else if (d.mode === 'profile' && d.startPixel) {
                setDraftProfile({ start: d.startPixel, end: pxPt });
              }
            }}
            onMouseUp={(e) => {
              const d = dragRef.current;
              const pxPt = clientToPixel(e.clientX, e.clientY);
              if (d.mode === 'roi' && d.startPixel) {
                const rawRoi: RoiRect = {
                  x0: processed.sourceRoi.x0 + Math.min(d.startPixel.col, pxPt.col) * processed.stride,
                  y0: processed.sourceRoi.y0 + Math.min(d.startPixel.row, pxPt.row) * processed.stride,
                  x1: processed.sourceRoi.x0 + Math.max(d.startPixel.col, pxPt.col) * processed.stride,
                  y1: processed.sourceRoi.y0 + Math.max(d.startPixel.row, pxPt.row) * processed.stride,
                };
                if (rawRoi.x1 - rawRoi.x0 >= 4 && rawRoi.y1 - rawRoi.y0 >= 4) {
                  onRoiChange(rawRoi);
                }
                setDraftRoi(null);
              } else if (d.mode === 'profile' && d.startPixel) {
                if (
                  Math.abs(pxPt.col - d.startPixel.col) >= 2 ||
                  Math.abs(pxPt.row - d.startPixel.row) >= 2
                ) {
                  onProfileLineChange({ start: d.startPixel, end: pxPt });
                }
                setDraftProfile(null);
              }
              dragRef.current.mode = null;
            }}
            onMouseLeave={() => {
              dragRef.current.mode = null;
              setHoverInfo(null);
            }}
          />

          {/* Floating Ruler Measurement Badge */}
          {rulerMetrics && (
            <div className="absolute top-2.5 left-2.5 px-2.5 py-1.5 rounded-md bg-slate-950/90 border border-emerald-500/40 text-[11px] font-mono tabular-nums text-emerald-300 shadow-lg flex items-center gap-3">
              <span>XY: {rulerMetrics.xyDist.toFixed(2)} {uLabel}</span>
              <span>
                ΔZ: {Number.isFinite(rulerMetrics.dz) ? rulerMetrics.dz.toFixed(3) : 'N/A'} {uLabel}
              </span>
              <span>
                3D: {Number.isFinite(rulerMetrics.dist3d) ? rulerMetrics.dist3d.toFixed(2) : 'N/A'} {uLabel}
              </span>
              <button
                onClick={() => onRulerChange(null)}
                className="text-slate-400 hover:text-white ml-1 cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Floating Volume Polygon Hint / Result */}
          {activeTool === 'volume' && !volumeResult && (
            <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded bg-slate-950/90 border border-emerald-500/40 text-[11px] text-emerald-300 pointer-events-none">
              {volumePoly.length === 0
                ? 'Click points to outline volume region'
                : `${volumePoly.length} pts · double-click or click start to close`}
            </div>
          )}
          {volumeResult && (
            <div className="absolute top-2.5 right-2.5 px-2.5 py-1.5 rounded-md bg-slate-950/92 border border-emerald-500/50 text-[11px] font-mono tabular-nums text-emerald-300 shadow-lg flex flex-wrap items-center gap-2.5">
              <span>Area: {volumeResult.projectedArea.toFixed(1)} {uLabel}²</span>
              <span>V+: {volumeResult.positiveVol.toFixed(1)} {uLabel}³</span>
              <span>V−: {volumeResult.negativeVol.toFixed(1)} {uLabel}³</span>
              <span className="text-sky-300">Net: {volumeResult.netVol.toFixed(1)} {uLabel}³</span>
              <button
                onClick={() =>
                  setVolumeDatum((d) => (d === 'zero' ? 'mean' : 'zero'))
                }
                className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] text-slate-200 cursor-pointer"
              >
                Datum: {volumeDatum === 'zero' ? 'Z=0' : 'Mean'}
              </button>
              <button
                onClick={() => {
                  setVolumePoly([]);
                  setVolumeClosed(false);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ×
              </button>
            </div>
          )}

          {/* Hover Coordinate HUD */}
          {hoverInfo && (
            <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded bg-slate-950/85 border border-slate-800 text-[11px] font-mono tabular-nums text-slate-200 pointer-events-none flex flex-wrap items-center gap-3">
              <span className="text-slate-400">
                ({hoverInfo.col}, {hoverInfo.row})
              </span>
              <span>X: {hoverInfo.x.toFixed(2)} {uLabel}</span>
              <span>Y: {hoverInfo.y.toFixed(2)} {uLabel}</span>
              <span className="text-sky-300 font-semibold">
                Z: {Number.isFinite(hoverInfo.z) ? `${hoverInfo.z.toFixed(3)} ${uLabel}` : 'Masked'}
              </span>
              {hoverInfo.light !== undefined && (
                <span className="text-amber-300">L: {hoverInfo.light}</span>
              )}
              {hoverInfo.rgb && (
                <span className="text-slate-300">
                  RGB({hoverInfo.rgb[0]},{hoverInfo.rgb[1]},{hoverInfo.rgb[2]})
                </span>
              )}
            </div>
          )}
        </div>

        {/* Colorbar for Height Mode */}
        {layer === 'height' && (
          <div className="w-16 border-l border-slate-800 bg-slate-900/70 flex flex-col items-center justify-between py-2.5 px-1.5 text-[10px] font-mono tabular-nums text-slate-300 shrink-0 min-h-0 overflow-hidden">
            <span>{displayRange.max.toFixed(2)}</span>
            <div className="relative flex-1 min-h-0 w-4 my-1.5 rounded-sm border border-slate-700 overflow-hidden">
              <ColorbarGradient lut={lut} />
              {displayRange.min < 0 && displayRange.max > 0 && (
                <div
                  className="absolute left-0 right-0 h-px bg-white/90 shadow-[0_0_2px_rgba(0,0,0,0.9)] pointer-events-none"
                  style={{
                    top: `${((displayRange.max - 0) / Math.max(1e-9, displayRange.max - displayRange.min)) * 100}%`,
                  }}
                  title="Z = 0 datum"
                />
              )}
            </div>
            <span>{displayRange.min.toFixed(2)}</span>
            <span className="text-slate-400 mt-0.5 text-center leading-tight">
              {uLabel}
              {(displayRangeConfig.minPct > 0 || displayRangeConfig.maxPct < 100) && (
                <span className="block text-[9px] text-sky-400">
                  {displayRangeConfig.minPct}–{displayRangeConfig.maxPct}%
                </span>
              )}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

const ColorbarGradient: React.FC<{ lut: Uint8Array }> = ({ lut }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(1, 256);
    for (let y = 0; y < 256; y++) {
      const idx = (255 - y) * 3;
      const d = y * 4;
      img.data[d] = lut[idx];
      img.data[d + 1] = lut[idx + 1];
      img.data[d + 2] = lut[idx + 2];
      img.data[d + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [lut]);

  return (
    <canvas
      ref={ref}
      width={1}
      height={256}
      className="absolute inset-0 w-full h-full block"
    />
  );
};
