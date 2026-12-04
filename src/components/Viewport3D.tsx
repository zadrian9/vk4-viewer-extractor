import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Box, Camera, Grid3X3 } from 'lucide-react';
import {
  ColormapName,
  DisplayRangeConfig,
  ProcessedScan,
  ThemeMode,
  Viewport3DRenderMode,
  Viewport3DShading,
  Vk4Scan,
} from '../types/vk4';
import { getColormapLut, sampleColormap } from '../core/colormaps';
import { computeDisplayRange, unitLabel } from '../core/processing';

interface Viewport3DProps {
  scan: Vk4Scan;
  processed: ProcessedScan;
  colormap: ColormapName;
  displayRangeConfig: DisplayRangeConfig;
  fileBaseName: string;
  theme?: ThemeMode;
}

type PreviewRes = 256 | 512 | 1024 | 0; // 0 = Full

export const Viewport3D: React.FC<Viewport3DProps> = ({
  scan,
  processed,
  colormap,
  displayRangeConfig,
  fileBaseName,
  theme = 'dark',
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [renderMode, setRenderMode] = useState<Viewport3DRenderMode>('mesh');
  const [shading, setShading] = useState<Viewport3DShading>('height');
  const [zExaggeration, setZExaggeration] = useState<number>(1.5);
  const [previewMaxDim, setPreviewMaxDim] = useState<PreviewRes>(512);
  const [pointSize, setPointSize] = useState<number>(2);
  const [showZeroPlane, setShowZeroPlane] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showAxes, setShowAxes] = useState<boolean>(true);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [hover3D, setHover3D] = useState<{ x: number; y: number; z: number } | null>(
    null
  );

  const zExagRef = useRef(zExaggeration);
  zExagRef.current = zExaggeration;

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    surfaceGroup: THREE.Group;
    surfaceMesh: THREE.Object3D | null;
    gridHelper: THREE.GridHelper | null;
    axesHelper: THREE.AxesHelper | null;
    scanId: string | null;
    extent: { maxSpan: number; zCenter: number; cx: number; cy: number; zBase: number };
  } | null>(null);

  const disposeObject = (obj: THREE.Object3D) => {
    obj.traverse((child) => {
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.Points ||
        child instanceof THREE.LineSegments
      ) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material.dispose();
        }
      }
    });
  };

  // Initialize Three.js WebGL context once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setClearColor(0x090d14, 1);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      45,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      100000
    );
    camera.up.set(0, 0, 1);
    camera.position.set(500, -500, 450);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;

    const ambient = new THREE.AmbientLight(0xffffff, 0.68);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    keyLight.position.set(1, -1.2, 2.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.35);
    fillLight.position.set(-1.5, 1.2, 1.0);
    scene.add(fillLight);

    const surfaceGroup = new THREE.Group();
    scene.add(surfaceGroup);

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      surfaceGroup,
      surfaceMesh: null,
      gridHelper: null,
      axesHelper: null,
      scanId: null,
      extent: { maxSpan: 100, zCenter: 0, cx: 50, cy: 50, zBase: 0 },
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let lastProbe = 0;

    const onPointerMove = (e: PointerEvent) => {
      const ctx = sceneRef.current;
      if (!ctx || !ctx.surfaceMesh || e.buttons !== 0) {
        setHover3D(null);
        return;
      }
      const now = performance.now();
      if (now - lastProbe < 45) return;
      lastProbe = now;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.params.Points.threshold = Math.max(1e-6, ctx.extent.maxSpan * 0.015);
      raycaster.setFromCamera(pointer, ctx.camera);
      const hits = raycaster.intersectObject(ctx.surfaceMesh, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        setHover3D({
          x: pt.x + ctx.extent.cx,
          y: pt.y + ctx.extent.cy,
          z: pt.z / Math.max(0.001, zExagRef.current) + ctx.extent.zBase,
        });
      } else {
        setHover3D(null);
      }
    };

    const onPointerLeave = () => setHover3D(null);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(container);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      disposeObject(surfaceGroup);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
    };
  }, []);

  // Rebuild 3D geometry whenever scan, renderMode, shading, colormap, display range, or preview res changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    while (ctx.surfaceGroup.children.length > 0) {
      const child = ctx.surfaceGroup.children[0];
      ctx.surfaceGroup.remove(child);
      disposeObject(child);
    }
    ctx.surfaceMesh = null;

    const { width, height, xStep, yStep, z, rgb, light, stats } = processed;
    const maxDim = Math.max(width, height);
    const previewStride =
      previewMaxDim > 0 && maxDim > previewMaxDim
        ? Math.ceil(maxDim / previewMaxDim)
        : 1;

    const pW = Math.max(2, Math.floor((width - 1) / previewStride) + 1);
    const pH = Math.max(2, Math.floor((height - 1) / previewStride) + 1);
    const count = pW * pH;

    const totalW = (width - 1) * xStep;
    const totalH = (height - 1) * yStep;
    const cx = totalW * 0.5;
    const cy = totalH * 0.5;
    const zBase = stats.min;

    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const validMask = new Uint8Array(count);

    const lut = getColormapLut(colormap, scan.nativeHeightLut);
    const displayRange = computeDisplayRange(z, stats, displayRangeConfig);
    const zSpan =
      displayRange.max - displayRange.min > 1e-12
        ? displayRange.max - displayRange.min
        : 1;
    const colorTmp: [number, number, number] = [0, 0, 0];

    let lightMin = 65535;
    let lightMax = 0;
    if (shading === 'light' && light) {
      for (let i = 0; i < light.length; i += previewStride) {
        if (light[i] < lightMin) lightMin = light[i];
        if (light[i] > lightMax) lightMax = light[i];
      }
    }
    const lightSpan = Math.max(1, lightMax - lightMin);

    for (let r = 0; r < pH; r++) {
      const sr = Math.min(height - 1, r * previewStride);
      const y = (height - 1 - sr) * yStep - cy;
      for (let c = 0; c < pW; c++) {
        const sc = Math.min(width - 1, c * previewStride);
        const sIdx = sr * width + sc;
        const dst = r * pW + c;
        const d3 = dst * 3;
        const zv = z[sIdx];

        positions[d3] = sc * xStep - cx;
        positions[d3 + 1] = y;
        if (Number.isFinite(zv)) {
          positions[d3 + 2] = zv - zBase;
          validMask[dst] = 1;
        } else {
          positions[d3 + 2] = 0;
          validMask[dst] = 0;
        }

        if (shading === 'rgb' && rgb) {
          colors[d3] = rgb[sIdx * 3] / 255;
          colors[d3 + 1] = rgb[sIdx * 3 + 1] / 255;
          colors[d3 + 2] = rgb[sIdx * 3 + 2] / 255;
        } else if (shading === 'light' && light) {
          const g = (light[sIdx] - lightMin) / lightSpan;
          colors[d3] = g;
          colors[d3 + 1] = g;
          colors[d3 + 2] = g;
        } else {
          const t = Number.isFinite(zv) ? (zv - displayRange.min) / zSpan : 0;
          sampleColormap(lut, t, colorTmp);
          colors[d3] = colorTmp[0] / 255;
          colors[d3 + 1] = colorTmp[1] / 255;
          colors[d3 + 2] = colorTmp[2] / 255;
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    if (renderMode === 'mesh') {
      const indices: number[] = [];
      for (let r = 0; r < pH - 1; r++) {
        const r0 = r * pW;
        const r1 = (r + 1) * pW;
        for (let c = 0; c < pW - 1; c++) {
          const i00 = r0 + c;
          const i10 = r0 + c + 1;
          const i01 = r1 + c;
          const i11 = r1 + c + 1;
          if (validMask[i00] && validMask[i01] && validMask[i10]) {
            indices.push(i00, i01, i10);
          }
          if (validMask[i10] && validMask[i01] && validMask[i11]) {
            indices.push(i10, i01, i11);
          }
        }
      }
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.55,
        metalness: 0.12,
        side: THREE.DoubleSide,
        wireframe,
      });
      const mesh = new THREE.Mesh(geometry, material);
      ctx.surfaceGroup.add(mesh);
      ctx.surfaceMesh = mesh;
    } else {
      const material = new THREE.PointsMaterial({
        size: pointSize,
        sizeAttenuation: false,
        vertexColors: true,
      });
      const pts = new THREE.Points(geometry, material);
      ctx.surfaceGroup.add(pts);
      ctx.surfaceMesh = pts;
    }

    // Translucent Z = 0 datum plane when heights span above & below Z = 0
    if (showZeroPlane && stats.min < 0 && stats.max > 0) {
      const planeGeom = new THREE.PlaneGeometry(totalW * 1.06, totalH * 1.06);
      const planeMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const zeroPlane = new THREE.Mesh(planeGeom, planeMat);
      zeroPlane.position.set(0, 0, -zBase);
      ctx.surfaceGroup.add(zeroPlane);

      const edgesGeom = new THREE.EdgesGeometry(planeGeom);
      const edgesMat = new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.65,
      });
      const outline = new THREE.LineSegments(edgesGeom, edgesMat);
      outline.position.set(0, 0, -zBase);
      ctx.surfaceGroup.add(outline);
    }

    ctx.surfaceGroup.scale.set(1, 1, zExaggeration);

    const prevScanId = ctx.scanId;
    const prevMaxSpan = ctx.extent.maxSpan;
    const maxSpan = Math.max(totalW, totalH, stats.sz, 1e-6);
    ctx.extent = {
      maxSpan,
      zCenter: stats.sz * zExaggeration * 0.5,
      cx,
      cy,
      zBase,
    };

    // Update ground reference grid & dynamically scaled XYZ axes helper
    if (ctx.gridHelper) {
      ctx.scene.remove(ctx.gridHelper);
      ctx.gridHelper.geometry.dispose();
      if (Array.isArray(ctx.gridHelper.material)) {
        ctx.gridHelper.material.forEach((m) => m.dispose());
      } else {
        ctx.gridHelper.material.dispose();
      }
    }
    const grid = new THREE.GridHelper(
      maxSpan * 1.4,
      14,
      theme === 'light' ? 0x64748b : 0x334155,
      theme === 'light' ? 0xcbd5e1 : 0x1e293b
    );
    grid.rotation.x = Math.PI / 2;
    grid.visible = showGrid;
    ctx.scene.add(grid);
    ctx.gridHelper = grid;

    if (ctx.axesHelper) {
      ctx.scene.remove(ctx.axesHelper);
      ctx.axesHelper.geometry.dispose();
      if (Array.isArray(ctx.axesHelper.material)) {
        ctx.axesHelper.material.forEach((m) => m.dispose());
      } else {
        ctx.axesHelper.material.dispose();
      }
    }
    const axes = new THREE.AxesHelper(maxSpan * 0.25);
    axes.visible = showAxes;
    ctx.scene.add(axes);
    ctx.axesHelper = axes;

    ctx.camera.near = Math.max(1e-6, maxSpan * 0.001);
    ctx.camera.far = Math.max(1e-3, maxSpan * 50);
    ctx.camera.updateProjectionMatrix();

    if (prevScanId !== scan.id || prevMaxSpan <= 0) {
      ctx.scanId = scan.id;
      setCameraPreset('iso');
    } else {
      const ratio = maxSpan / Math.max(1e-9, prevMaxSpan);
      if (ratio > 1.3 || ratio < 0.75) {
        const prevTarget = ctx.controls.target.clone();
        const offset = ctx.camera.position.clone().sub(prevTarget).multiplyScalar(ratio);
        const nextTarget = new THREE.Vector3(
          prevTarget.x * ratio,
          prevTarget.y * ratio,
          ctx.extent.zCenter
        );
        const dist = offset.length();
        const minDist = maxSpan * 0.3;
        const maxDist = maxSpan * 8;
        if (dist > 0 && (dist < minDist || dist > maxDist)) {
          offset.setLength(Math.min(maxDist, Math.max(minDist, dist)));
        }
        ctx.controls.target.copy(nextTarget);
        ctx.camera.position.copy(nextTarget).add(offset);
        ctx.controls.update();
      }
    }
  }, [
    scan.id,
    processed,
    renderMode,
    shading,
    colormap,
    displayRangeConfig,
    showZeroPlane,
    wireframe,
    previewMaxDim,
    pointSize,
    theme,
  ]);

  // Update Three.js clear color & Grid/Axes visibility without rebuilding geometry
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.renderer.setClearColor(theme === 'light' ? 0xf1f5f9 : 0x090d14, 1);
    if (ctx.gridHelper) ctx.gridHelper.visible = showGrid;
    if (ctx.axesHelper) ctx.axesHelper.visible = showAxes;
  }, [theme, showGrid, showAxes]);

  // Apply Z-Exaggeration instantly without rebuilding geometry
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.surfaceGroup.scale.set(1, 1, zExaggeration);
    ctx.extent.zCenter = processed.stats.sz * zExaggeration * 0.5;
  }, [zExaggeration, processed.stats.sz]);

  const setCameraPreset = (preset: 'iso' | 'top' | 'front' | 'side') => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const { maxSpan, zCenter } = ctx.extent;
    const d = maxSpan * 1.35;
    ctx.controls.target.set(0, 0, zCenter);
    if (preset === 'iso') ctx.camera.position.set(d * 0.85, -d * 0.85, d * 0.75);
    else if (preset === 'top') ctx.camera.position.set(0, -0.01, d * 1.25);
    else if (preset === 'front') ctx.camera.position.set(0, -d * 1.25, zCenter + d * 0.15);
    else if (preset === 'side') ctx.camera.position.set(d * 1.25, 0, zCenter + d * 0.15);
    ctx.controls.update();
  };

  const handleSnapshot = () => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.renderer.render(ctx.scene, ctx.camera);
    ctx.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileBaseName}_3d.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }, 'image/png');
  };

  const uLabel = unitLabel(processed.unit);

  return (
    <div className="flex flex-col h-full bg-[#090d14] select-none">
      {/* 3D Toolbar (wraps cleanly in narrow split panes) */}
      <div className="min-h-9 py-1 shrink-0 flex flex-wrap items-center justify-between gap-1.5 px-2 bg-slate-900/90 border-b border-slate-800 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded bg-slate-950 border border-slate-700 p-0.5">
            <button
              onClick={() => setRenderMode('mesh')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                renderMode === 'mesh'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Box className="w-3 h-3" />
              Mesh
            </button>
            <button
              onClick={() => setRenderMode('points')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                renderMode === 'points'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              Pts
            </button>
          </div>

          <select
            value={shading}
            onChange={(e) => setShading(e.target.value as Viewport3DShading)}
            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="height">Height</option>
            {processed.rgb && <option value="rgb">Optical RGB</option>}
            {processed.light && <option value="light">Laser</option>}
          </select>

          <select
            value={previewMaxDim}
            onChange={(e) => setPreviewMaxDim(Number(e.target.value) as PreviewRes)}
            className="bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-300 focus:outline-none focus:border-sky-500"
            title="3D preview resolution (exports always use processing stride)"
          >
            <option value={256}>256px</option>
            <option value={512}>512px</option>
            <option value={1024}>1024px</option>
            <option value={0}>Full</option>
          </select>

          {renderMode === 'mesh' && (
            <button
              onClick={() => setWireframe((w) => !w)}
              className={`px-1.5 py-0.5 rounded text-[11px] border transition cursor-pointer ${
                wireframe
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                  : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
              title="Toggle wireframe shading"
            >
              Wire
            </button>
          )}

          <button
            onClick={() => setShowGrid((g) => !g)}
            className={`px-1.5 py-0.5 rounded text-[11px] border transition cursor-pointer ${
              showGrid
                ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle 3D reference grid"
          >
            Grid
          </button>

          <button
            onClick={() => setShowAxes((a) => !a)}
            className={`px-1.5 py-0.5 rounded text-[11px] border transition cursor-pointer ${
              showAxes
                ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Toggle XYZ origin axes"
          >
            Axes
          </button>

          {processed.stats.min < 0 && processed.stats.max > 0 && (
            <button
              onClick={() => setShowZeroPlane((v) => !v)}
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono border transition cursor-pointer ${
                showZeroPlane
                  ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                  : 'bg-slate-950 border-slate-700 text-slate-400 hover:text-slate-200'
              }`}
              title="Toggle translucent Z = 0 datum plane"
            >
              Z=0
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <label className="flex items-center gap-1 text-[11px] text-slate-300">
            <span>Z</span>
            <input
              type="range"
              min="0.2"
              max="20"
              step="0.2"
              value={zExaggeration}
              onChange={(e) => setZExaggeration(Number(e.target.value))}
              className="w-14 accent-sky-400"
            />
            <span className="font-mono tabular-nums text-sky-300 w-8 text-right">
              {zExaggeration.toFixed(1)}×
            </span>
          </label>

          {renderMode === 'points' && (
            <label className="flex items-center gap-1 text-[11px] text-slate-300">
              <span>Pt</span>
              <input
                type="range"
                min="1"
                max="6"
                step="0.5"
                value={pointSize}
                onChange={(e) => setPointSize(Number(e.target.value))}
                className="w-10 accent-sky-400"
              />
            </label>
          )}

          <div className="inline-flex rounded bg-slate-950 border border-slate-700 p-0.5 text-[10px]">
            {(
              [
                { id: 'iso', label: 'Iso' },
                { id: 'top', label: 'Top' },
                { id: 'front', label: 'Frt' },
                { id: 'side', label: 'Side' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                onClick={() => setCameraPreset(p.id)}
                className="px-1.5 py-0.5 rounded text-slate-400 hover:text-sky-300 hover:bg-slate-800 uppercase cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleSnapshot}
            className="p-1 rounded bg-slate-950 border border-slate-700 text-slate-300 hover:text-sky-300 cursor-pointer"
            title="Save 3D PNG snapshot"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* WebGL Canvas Container */}
      <div className="relative flex-1 min-h-0">
        <div ref={mountRef} className="w-full h-full" />
        {hover3D && (
          <div className="absolute bottom-2.5 left-2.5 px-2.5 py-1 rounded bg-slate-950/85 border border-slate-800 text-[11px] font-mono tabular-nums text-slate-200 pointer-events-none flex items-center gap-3">
            <span>X: {hover3D.x.toFixed(2)} {uLabel}</span>
            <span>Y: {hover3D.y.toFixed(2)} {uLabel}</span>
            <span className="text-sky-300 font-semibold">
              Z: {hover3D.z.toFixed(3)} {uLabel}
            </span>
          </div>
        )}
        <div className="absolute bottom-2.5 right-2.5 px-2 py-1 rounded bg-slate-950/80 border border-slate-800 text-[10px] font-mono text-slate-400 pointer-events-none">
          Orbit: Left · Pan: Right · Zoom: Scroll · Z-up ({uLabel})
        </div>
      </div>
    </div>
  );
};
