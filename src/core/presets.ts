import { ExportOptions, ProcessingSettings } from '../types/vk4';

const PRESETS_KEY = 'vk4_custom_presets_v1';

export interface WorkflowPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  settings: Partial<ProcessingSettings>;
  exportOptions?: Partial<ExportOptions>;
}

export const BUILT_IN_PRESETS: WorkflowPreset[] = [
  {
    id: 'builtin-3d-print',
    name: '3D Print Solid (mm)',
    builtIn: true,
    settings: {
      unit: 'mm',
      zOrigin: 'min',
      leveling: 'plane',
      planeAsZero: false,
      maskZeroHeights: true,
      spikeFilter: true,
      holeFill: true,
    },
    exportOptions: {
      activeTab: 'stl',
      stl: {
        binary: true,
        solid: true,
        baseThickness: 0.5,
        downsample: 2,
        downsampleMethod: 'average',
        compressZip: false,
      },
    },
  },
  {
    id: 'builtin-metrology-z0',
    name: 'Metrology Plane Z=0 (µm)',
    builtIn: true,
    settings: {
      unit: 'um',
      leveling: 'plane',
      planeAsZero: true,
      maskZeroHeights: true,
      spikeFilter: false,
      holeFill: false,
      gaussianFilter: 'none',
      stride: 1,
    },
    exportOptions: {
      activeTab: 'csv',
    },
  },
  {
    id: 'builtin-textured-glb',
    name: 'Textured GLB (2× Fast)',
    builtIn: true,
    settings: {
      unit: 'mm',
      zOrigin: 'min',
      leveling: 'plane',
      planeAsZero: false,
      holeFill: true,
    },
    exportOptions: {
      activeTab: 'textured',
      textured: {
        format: 'glb',
        downsample: 2,
        downsampleMethod: 'average',
        textureSource: 'rgb',
        matchViewportContrast: true,
      },
    },
  },
];

export function loadCustomPresets(): WorkflowPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: WorkflowPreset[]): void {
  try {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // ignore
  }
}
