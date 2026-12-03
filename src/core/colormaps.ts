import { ColormapName } from '../types/vk4';

type RGB = [number, number, number];

const STOPS: Record<Exclude<ColormapName, 'keyence'>, RGB[]> = {
  turbo: [
    [48, 18, 59],
    [65, 69, 171],
    [70, 125, 240],
    [39, 180, 226],
    [45, 224, 152],
    [136, 245, 76],
    [224, 220, 49],
    [253, 158, 41],
    [237, 81, 30],
    [180, 26, 20],
    [122, 4, 3],
  ],
  viridis: [
    [68, 1, 84],
    [72, 40, 120],
    [62, 74, 137],
    [49, 104, 142],
    [38, 130, 142],
    [31, 158, 137],
    [53, 183, 121],
    [109, 205, 89],
    [180, 222, 44],
    [253, 231, 37],
  ],
  plasma: [
    [13, 8, 135],
    [75, 3, 161],
    [125, 3, 168],
    [168, 34, 150],
    [203, 70, 121],
    [229, 107, 93],
    [248, 148, 65],
    [253, 195, 40],
    [240, 249, 33],
  ],
  inferno: [
    [0, 0, 4],
    [27, 12, 65],
    [74, 12, 107],
    [120, 28, 109],
    [165, 44, 96],
    [207, 68, 70],
    [237, 105, 37],
    [251, 155, 6],
    [247, 209, 61],
    [252, 255, 164],
  ],
  jet: [
    [0, 0, 131],
    [0, 60, 170],
    [5, 255, 255],
    [255, 255, 0],
    [250, 0, 0],
    [128, 0, 0],
  ],
  grayscale: [
    [0, 0, 0],
    [255, 255, 255],
  ],
};

function buildLutFromStops(stops: RGB[]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  const segCount = stops.length - 1;
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    const scaled = t * segCount;
    const idx = Math.min(segCount - 1, Math.floor(scaled));
    const frac = scaled - idx;
    const a = stops[idx];
    const b = stops[idx + 1];
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * frac);
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * frac);
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * frac);
  }
  return lut;
}

const PRECOMPUTED_LUTS: Record<Exclude<ColormapName, 'keyence'>, Uint8Array> = {
  turbo: buildLutFromStops(STOPS.turbo),
  viridis: buildLutFromStops(STOPS.viridis),
  plasma: buildLutFromStops(STOPS.plasma),
  inferno: buildLutFromStops(STOPS.inferno),
  jet: buildLutFromStops(STOPS.jet),
  grayscale: buildLutFromStops(STOPS.grayscale),
};

export function getColormapLut(
  name: ColormapName,
  nativeLut?: Uint8Array | null
): Uint8Array {
  if (name === 'keyence') {
    if (nativeLut && nativeLut.length >= 256 * 3) {
      return nativeLut;
    }
    return PRECOMPUTED_LUTS.jet;
  }
  return PRECOMPUTED_LUTS[name];
}

export function sampleColormap(
  lut: Uint8Array,
  t: number,
  out?: [number, number, number]
): [number, number, number] {
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const idx = Math.min(255, Math.max(0, Math.round(clamped * 255))) * 3;
  if (out) {
    out[0] = lut[idx];
    out[1] = lut[idx + 1];
    out[2] = lut[idx + 2];
    return out;
  }
  return [lut[idx], lut[idx + 1], lut[idx + 2]];
}

export const COLORMAP_OPTIONS: { value: ColormapName; label: string }[] = [
  { value: 'turbo', label: 'Turbo' },
  { value: 'viridis', label: 'Viridis' },
  { value: 'plasma', label: 'Plasma' },
  { value: 'inferno', label: 'Inferno' },
  { value: 'jet', label: 'Jet' },
  { value: 'keyence', label: 'Keyence Native' },
  { value: 'grayscale', label: 'Grayscale' },
];
