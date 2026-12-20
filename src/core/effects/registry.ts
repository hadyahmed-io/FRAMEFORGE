import type { EffectDefinition, EffectInstance, EffectType } from '@shared/types';
import { clamp, createId } from '@shared/utils';

export const EFFECT_DEFINITIONS: readonly EffectDefinition[] = [
  // --- Color Adjustments ---
  {
    type: 'brightness',
    name: 'Brightness',
    description: 'Linear additive brightness offset across all RGB channels.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Brightness', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'contrast',
    name: 'Contrast',
    description: 'Scales luminance divergence around mid-gray (0.5).',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Contrast', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'saturation',
    name: 'Saturation',
    description: 'Adjusts chroma intensity relative to Rec.709 luma.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Saturation', type: 'number', defaultValue: 0, min: -1, max: 2, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'exposure',
    name: 'Exposure',
    description: 'Photographic exposure compensation in EV stops (2^EV).',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'stops', label: 'Exposure (EV)', type: 'number', defaultValue: 0, min: -3, max: 3, step: 0.05, unit: 'EV', animatable: true },
    ],
  },
  {
    type: 'temperature',
    name: 'Temperature',
    description: 'Warm (amber) to cool (blue) white-balance shift.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Temperature', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'tint',
    name: 'Tint',
    description: 'Green-to-magenta color balance correction.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Tint', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'gamma',
    name: 'Gamma',
    description: 'Midtone power curve response adjustment.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'value', label: 'Gamma', type: 'number', defaultValue: 1, min: 0.2, max: 3, step: 0.02, animatable: true },
    ],
  },
  {
    type: 'highlights',
    name: 'Highlights',
    description: 'Recovers or boosts upper tonal luminance range.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Highlights', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'shadows',
    name: 'Shadows',
    description: 'Lifts or deepens lower shadow luminance range.',
    category: 'color',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Shadows', type: 'number', defaultValue: 0, min: -1, max: 1, step: 0.01, animatable: true },
    ],
  },
  // --- Blur & Focus ---
  {
    type: 'gaussianBlur',
    name: 'Gaussian Blur',
    description: 'Smooth bell-curve optical blur.',
    category: 'blur',
    gpuAccelerated: true,
    parameters: [
      { key: 'radius', label: 'Radius', type: 'number', defaultValue: 6, min: 0, max: 64, step: 0.5, unit: 'px', animatable: true },
    ],
  },
  {
    type: 'boxBlur',
    name: 'Box Blur',
    description: 'Fast uniform kernel blur.',
    category: 'blur',
    gpuAccelerated: true,
    parameters: [
      { key: 'radius', label: 'Radius', type: 'number', defaultValue: 4, min: 0, max: 40, step: 1, unit: 'px', animatable: true },
    ],
  },
  {
    type: 'sharpen',
    name: 'Sharpen',
    description: '3×3 unsharp convolution kernel enhancing local micro-contrast.',
    category: 'blur',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Strength', type: 'number', defaultValue: 0.5, min: 0, max: 2, step: 0.05, animatable: true },
    ],
  },
  {
    type: 'vignette',
    name: 'Vignette',
    description: 'Radial edge darkening for cinematic focus.',
    category: 'blur',
    gpuAccelerated: true,
    parameters: [
      { key: 'intensity', label: 'Intensity', type: 'number', defaultValue: 0.5, min: 0, max: 1, step: 0.01, animatable: true },
      { key: 'softness', label: 'Softness', type: 'number', defaultValue: 0.55, min: 0.1, max: 1, step: 0.01, animatable: true },
    ],
  },
  // --- Image Effects ---
  {
    type: 'grayscale',
    name: 'Grayscale',
    description: 'Monochrome luminance conversion.',
    category: 'image',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Mix', type: 'number', defaultValue: 1, min: 0, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'sepia',
    name: 'Sepia',
    description: 'Warm archival film toning matrix.',
    category: 'image',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Mix', type: 'number', defaultValue: 0.85, min: 0, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'invert',
    name: 'Invert',
    description: 'Inverts RGB color values.',
    category: 'image',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Mix', type: 'number', defaultValue: 1, min: 0, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'opacity',
    name: 'Layer Opacity FX',
    description: 'Effect-stack opacity multiplier.',
    category: 'image',
    gpuAccelerated: true,
    parameters: [
      { key: 'amount', label: 'Opacity', type: 'number', defaultValue: 1, min: 0, max: 1, step: 0.01, animatable: true },
    ],
  },
  {
    type: 'pixelate',
    name: 'Pixelate',
    description: 'Quantizes image into crisp mosaic blocks.',
    category: 'image',
    gpuAccelerated: true,
    parameters: [
      { key: 'blockSize', label: 'Block Size', type: 'number', defaultValue: 12, min: 1, max: 128, step: 1, unit: 'px', animatable: true },
    ],
  },
  // --- Geometry ---
  {
    type: 'crop',
    name: 'Crop',
    description: 'Percentage inset mask from top, right, bottom, and left edges.',
    category: 'geometry',
    gpuAccelerated: true,
    parameters: [
      { key: 'top', label: 'Top %', type: 'number', defaultValue: 0, min: 0, max: 49, step: 0.5, unit: '%', animatable: true },
      { key: 'right', label: 'Right %', type: 'number', defaultValue: 0, min: 0, max: 49, step: 0.5, unit: '%', animatable: true },
      { key: 'bottom', label: 'Bottom %', type: 'number', defaultValue: 0, min: 0, max: 49, step: 0.5, unit: '%', animatable: true },
      { key: 'left', label: 'Left %', type: 'number', defaultValue: 0, min: 0, max: 49, step: 0.5, unit: '%', animatable: true },
    ],
  },
  {
    type: 'mirror',
    name: 'Mirror (Horizontal)',
    description: 'Flips frame horizontally across the vertical center axis.',
    category: 'geometry',
    gpuAccelerated: true,
    parameters: [
      { key: 'active', label: 'Enabled', type: 'boolean', defaultValue: true },
    ],
  },
  {
    type: 'flip',
    name: 'Flip (Vertical)',
    description: 'Flips frame vertically across the horizontal center axis.',
    category: 'geometry',
    gpuAccelerated: true,
    parameters: [
      { key: 'active', label: 'Enabled', type: 'boolean', defaultValue: true },
    ],
  },
];

const DEFINITION_MAP = new Map<EffectType, EffectDefinition>(
  EFFECT_DEFINITIONS.map((def) => [def.type, def])
);

export function getEffectDefinition(type: EffectType): EffectDefinition {
  const def = DEFINITION_MAP.get(type);
  if (!def) {
    throw new Error(`Unknown effect type: ${type}`);
  }
  return def;
}

export function createEffectInstance(
  type: EffectType,
  overrides?: Partial<Record<string, number | boolean>>
): EffectInstance {
  const def = getEffectDefinition(type);
  const params: Record<string, number | boolean> = {};
  for (const schema of def.parameters) {
    const raw = overrides?.[schema.key] ?? schema.defaultValue;
    params[schema.key] = validateEffectParam(def, schema.key, raw);
  }
  return {
    id: createId('fx'),
    type,
    enabled: true,
    params,
  };
}

export function validateEffectParam(
  def: EffectDefinition,
  key: string,
  value: number | boolean
): number | boolean {
  const schema = def.parameters.find((p) => p.key === key);
  if (!schema) return value;
  if (schema.type === 'boolean') return Boolean(value);
  const num = typeof value === 'number' ? value : Number(value);
  const min = schema.min ?? -Infinity;
  const max = schema.max ?? Infinity;
  return clamp(Number.isFinite(num) ? num : (schema.defaultValue as number), min, max);
}

export function resetEffectParams(effect: EffectInstance): EffectInstance {
  const def = getEffectDefinition(effect.type);
  const params: Record<string, number | boolean> = {};
  for (const schema of def.parameters) {
    params[schema.key] = schema.defaultValue;
  }
  return { ...effect, params };
}
