export type UnitType = 'um' | 'mm' | 'nm';
export type ZOriginMode = 'min' | 'mean' | 'raw';
export type LevelingMode = 'none' | 'plane' | 'three-point';
export type GaussianFilterMode = 'none' | 'lowpass' | 'highpass';
export type ColormapName =
  | 'turbo'
  | 'viridis'
  | 'plasma'
  | 'inferno'
  | 'jet'
  | 'grayscale'
  | 'keyence';

export type Viewport2DLayer = 'height' | 'color_peak' | 'light' | 'color_light';
export type Viewport3DRenderMode = 'mesh' | 'points';
export type Viewport3DShading = 'height' | 'rgb' | 'light';

export interface PixelPoint {
  col: number;
  row: number;
}

export interface RoiRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Vk4Metadata {
  fileName: string;
  sourceFormat: 'vk4' | 'vk6' | 'demo';
  title: string;
  lensName: string;
  capturedAt: string;
  diffUtcMinutes: number;
  width: number;
  height: number;
  xLengthPerPixelPm: number;
  yLengthPerPixelPm: number;
  zLengthPerDigitPm: number;
  zScanRangePm: number;
  zPitchNm: number;
  lensMag: number;
  calibrated: boolean;
  hasColorPeak: boolean;
  hasColorLight: boolean;
  hasLight: boolean;
  heightBpp: number;
  lightBpp: number;
  paletteMinRaw: number;
  paletteMaxRaw: number;
}

export interface Vk4Scan {
  id: string;
  width: number;
  height: number;
  heightRaw: Uint32Array;
  lightRaw: Uint16Array | null;
  colorPeakRgb: Uint8Array | null;
  colorLightRgb: Uint8Array | null;
  nativeHeightLut: Uint8Array | null; // 256 * 3 RGB
  metadata: Vk4Metadata;
}

export interface DisplayRangeConfig {
  minPct: number; // 0..99
  maxPct: number; // 1..100
}

export interface ProcessingSettings {
  unit: UnitType;
  zOrigin: ZOriginMode;
  zScale: number;
  leveling: LevelingMode;
  planeAsZero: boolean;
  threePoints: PixelPoint[];
  maskZeroHeights: boolean;
  spikeFilter: boolean;
  spikeThresholdSigma: number;
  holeFill: boolean;
  holeFillIterations: number;
  gaussianFilter: GaussianFilterMode;
  gaussianSigmaPx: number;
  roi: RoiRect | null;
  stride: number;
}

export interface SurfaceStats {
  min: number;
  max: number;
  mean: number;
  sz: number;
  sa: number;
  sq: number;
  validCount: number;
  totalCount: number;
}

export interface ProcessedScan {
  width: number;
  height: number;
  xStep: number;
  yStep: number;
  unit: UnitType;
  z: Float32Array; // NaN for masked invalid pixels
  rgb: Uint8Array | null; // 3 * width * height
  light: Uint16Array | null;
  stats: SurfaceStats;
  appliedTilt: { xDeg: number; yDeg: number } | null;
  histogram: number[]; // 48-bin normalized counts
  sourceRoi: RoiRect;
  stride: number;
}

export interface ProfileLine {
  start: PixelPoint;
  end: PixelPoint;
}

export interface ProfileSample {
  dist: number;
  z: number;
  col: number;
  row: number;
}

export interface RulerPoints {
  start: PixelPoint;
  end: PixelPoint;
}

export type ExportFormat = 'stl' | 'textured' | 'ply' | 'xyz' | 'csv' | 'images';

export interface TexturedMeshExportOptions {
  format: 'glb' | 'obj-zip';
  downsample: number;
  downsampleMethod: 'average' | 'subsample';
  textureSource: 'rgb' | 'height';
}

export interface StlExportOptions {
  binary: boolean;
  solid: boolean;
  baseThickness: number; // in active unit
  downsample: number; // 1 = Original, 2..16 = downsize factor
  downsampleMethod: 'average' | 'subsample';
  compressZip: boolean; // false = raw .stl, true = .stl.zip
}

export interface PointCloudExportOptions {
  format: 'ply' | 'xyz';
  binary: boolean; // PLY only
  includeRgb: boolean;
  includeIntensity: boolean; // PLY only
}

export interface CsvExportOptions {
  layout: 'table' | 'matrix';
  includeHeader: boolean;
  includeRgb: boolean;
  includeIntensity: boolean;
  precision: number;
}

export interface ExportOptions {
  activeTab: ExportFormat;
  stl: StlExportOptions;
  textured: TexturedMeshExportOptions;
  pointCloud: PointCloudExportOptions;
  csv: CsvExportOptions;
}

export interface LoadedFileEntry {
  id: string;
  fileName: string;
  fileSize: number;
  scan: Vk4Scan;
  settings: ProcessingSettings;
  processed: ProcessedScan | null;
  rawBlob?: Blob | null;
  updatedAt: number;
}
