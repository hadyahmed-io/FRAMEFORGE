import type {
  ClipAudioSettings,
  GraphicOverlayConfig,
  ProjectPreferences,
  ProjectPreset,
  ProjectSettings,
  RationalFrameRate,
  TextOverlayConfig,
  TransformProperties,
} from '../types';

export const STANDARD_FRAME_RATES: readonly {
  readonly id: string;
  readonly label: string;
  readonly rate: RationalFrameRate;
  readonly dropFrame: boolean;
}[] = [
  { id: '23.976', label: '23.976 fps (Film NTSC)', rate: { numerator: 24000, denominator: 1001 }, dropFrame: false },
  { id: '24', label: '24 fps (Cinema)', rate: { numerator: 24, denominator: 1 }, dropFrame: false },
  { id: '25', label: '25 fps (PAL)', rate: { numerator: 25, denominator: 1 }, dropFrame: false },
  { id: '29.97', label: '29.97 fps (NTSC)', rate: { numerator: 30000, denominator: 1001 }, dropFrame: true },
  { id: '30', label: '30 fps (Standard)', rate: { numerator: 30, denominator: 1 }, dropFrame: false },
  { id: '50', label: '50 fps (PAL High)', rate: { numerator: 50, denominator: 1 }, dropFrame: false },
  { id: '59.94', label: '59.94 fps (NTSC High)', rate: { numerator: 60000, denominator: 1001 }, dropFrame: true },
  { id: '60', label: '60 fps (Smooth)', rate: { numerator: 60, denominator: 1 }, dropFrame: false },
];

export const PROJECT_PRESETS: readonly ProjectPreset[] = [
  {
    id: '1080p-24',
    name: '1080p Cinema (24 FPS)',
    description: 'Full HD 1920×1080 at 24 fps cinematic cadence',
    resolution: { width: 1920, height: 1080 },
    frameRate: { numerator: 24, denominator: 1 },
    aspectLabel: '16:9',
  },
  {
    id: '1080p-30',
    name: '1080p Standard (30 FPS)',
    description: 'Full HD 1920×1080 at 30 fps for web & broadcast',
    resolution: { width: 1920, height: 1080 },
    frameRate: { numerator: 30, denominator: 1 },
    aspectLabel: '16:9',
  },
  {
    id: '1080p-60',
    name: '1080p Smooth (60 FPS)',
    description: 'Full HD 1920×1080 at 60 fps high-motion playback',
    resolution: { width: 1920, height: 1080 },
    frameRate: { numerator: 60, denominator: 1 },
    aspectLabel: '16:9',
  },
  {
    id: '720p-30',
    name: '720p Compact (30 FPS)',
    description: 'HD 1280×720 at 30 fps for fast editing & smaller exports',
    resolution: { width: 1280, height: 720 },
    frameRate: { numerator: 30, denominator: 1 },
    aspectLabel: '16:9',
  },
  {
    id: 'vertical-30',
    name: 'Vertical 1080×1920 (30 FPS)',
    description: '9:16 portrait format at 30 fps',
    resolution: { width: 1080, height: 1920 },
    frameRate: { numerator: 30, denominator: 1 },
    aspectLabel: '9:16',
  },
  {
    id: 'vertical-60',
    name: 'Vertical 1080×1920 (60 FPS)',
    description: '9:16 portrait format at 60 fps',
    resolution: { width: 1080, height: 1920 },
    frameRate: { numerator: 60, denominator: 1 },
    aspectLabel: '9:16',
  },
];

export const DEFAULT_PROJECT_SETTINGS: ProjectSettings = {
  frameRate: { numerator: 30, denominator: 1 },
  resolution: { width: 1920, height: 1080 },
  audioSampleRate: 48000,
  audioChannels: 2,
  colorSpace: 'srgb',
  backgroundColor: '#000000',
};

export const DEFAULT_PROJECT_PREFERENCES: ProjectPreferences = {
  snapEnabled: true,
  snapThresholdPx: 10,
  rippleMode: false,
  defaultTransitionDurationUs: 500_000,
  previewQuality: 'half',
  autosaveIntervalMs: 4000,
};

export const DEFAULT_TRANSFORM: TransformProperties = {
  positionX: 0,
  positionY: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  anchorX: 0.5,
  anchorY: 0.5,
  opacity: 1,
  blendMode: 'normal',
  aspectMode: 'contain',
};

export const DEFAULT_CLIP_AUDIO: ClipAudioSettings = {
  volume: 1,
  pan: 0,
  muted: false,
  fadeInUs: 0,
  fadeOutUs: 0,
  fadeInCurve: 'linear',
  fadeOutCurve: 'linear',
};

export const DEFAULT_TEXT_CONFIG: TextOverlayConfig = {
  text: 'TITLE TEXT',
  templateId: null,
  fontFamily: 'Inter, system-ui, sans-serif',
  fontSize: 72,
  fontWeight: 700,
  color: '#f8fafc',
  align: 'center',
  lineHeight: 1.2,
  letterSpacing: 2,
  backgroundColor: '#000000',
  backgroundOpacity: 0,
  backgroundPadding: 18,
  borderColor: '#3b82f6',
  borderWidth: 0,
  borderRadius: 4,
  shadowColor: 'rgba(0, 0, 0, 0.75)',
  shadowBlur: 12,
  shadowOffsetX: 0,
  shadowOffsetY: 4,
  boxWidth: null,
};

export const DEFAULT_GRAPHIC_CONFIG: GraphicOverlayConfig = {
  shape: 'rectangle',
  fillColor: '#1e293b',
  fillOpacity: 0.85,
  strokeColor: '#3b82f6',
  strokeWidth: 2,
  cornerRadius: 4,
  width: 600,
  height: 120,
};

export interface TextTemplatePreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly config: TextOverlayConfig;
  readonly defaultPositionY: number;
  readonly defaultPositionX: number;
}

export const TEXT_TEMPLATES: readonly TextTemplatePreset[] = [
  {
    id: 'cinematic-title',
    name: 'Cinematic Title',
    description: 'Wide-tracked uppercase hero title with soft shadow',
    defaultPositionX: 0,
    defaultPositionY: 0,
    config: {
      ...DEFAULT_TEXT_CONFIG,
      templateId: 'cinematic-title',
      text: 'THE LAST TRANSMISSION',
      fontSize: 84,
      fontWeight: 700,
      letterSpacing: 14,
      shadowBlur: 24,
      shadowOffsetY: 6,
    },
  },
  {
    id: 'lower-third',
    name: 'Broadcast Lower Third',
    description: 'Left-aligned slate lower-third panel with blue accent border',
    defaultPositionX: -480,
    defaultPositionY: 360,
    config: {
      ...DEFAULT_TEXT_CONFIG,
      templateId: 'lower-third',
      text: 'ORBITAL RELAY 07\nSIGNAL TELEMETRY FEED',
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 30,
      fontWeight: 600,
      align: 'left',
      letterSpacing: 1.5,
      lineHeight: 1.35,
      backgroundColor: '#0f172a',
      backgroundOpacity: 0.82,
      backgroundPadding: 20,
      borderColor: '#3b82f6',
      borderWidth: 2,
      borderRadius: 4,
      shadowBlur: 10,
      boxWidth: 680,
    },
  },
  {
    id: 'subtitle-clean',
    name: 'Clean Subtitle',
    description: 'Readable bottom-centered caption bar',
    defaultPositionX: 0,
    defaultPositionY: 420,
    config: {
      ...DEFAULT_TEXT_CONFIG,
      templateId: 'subtitle-clean',
      text: 'All stations confirm signal acquisition.',
      fontSize: 38,
      fontWeight: 500,
      letterSpacing: 0.4,
      backgroundColor: '#090b0f',
      backgroundOpacity: 0.72,
      backgroundPadding: 14,
      borderRadius: 4,
      shadowBlur: 4,
    },
  },
  {
    id: 'timecode-stamp',
    name: 'Technical HUD Stamp',
    description: 'Monospaced technical overlay label',
    defaultPositionX: -660,
    defaultPositionY: -440,
    config: {
      ...DEFAULT_TEXT_CONFIG,
      templateId: 'timecode-stamp',
      text: 'REC ● CAM-A // 24FPS // SECTOR 4',
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 22,
      fontWeight: 500,
      color: '#93c5fd',
      align: 'left',
      letterSpacing: 2,
      backgroundColor: '#0b0d10',
      backgroundOpacity: 0.65,
      backgroundPadding: 10,
      borderColor: '#1e3a5f',
      borderWidth: 1,
      borderRadius: 2,
      shadowBlur: 0,
    },
  },
];

export const FALLBACK_FONT_FAMILIES: readonly string[] = [
  'Inter, system-ui, sans-serif',
  '"JetBrains Mono", ui-monospace, monospace',
  'Georgia, Cambria, serif',
  '"Segoe UI", system-ui, sans-serif',
  'Impact, Haettenschweiler, sans-serif',
  '"Courier New", Courier, monospace',
];

export const EXPORT_RESOLUTION_PRESETS = [
  { label: '720p HD (1280×720)', width: 1280, height: 720 },
  { label: '1080p Full HD (1920×1080)', width: 1920, height: 1080 },
  { label: '1440p QHD (2560×1440)', width: 2560, height: 1440 },
  { label: '2160p 4K UHD (3840×2160)', width: 3840, height: 2160 },
  { label: 'Vertical 1080×1920', width: 1080, height: 1920 },
] as const;

export const MAX_IMPORT_FILE_SIZE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB safety limit
export const MIN_CLIP_DURATION_US = 33_333; // ~1 frame at 30fps
export const DEFAULT_IMAGE_CLIP_DURATION_US = 5_000_000; // 5s
export const DEFAULT_TEXT_CLIP_DURATION_US = 4_000_000; // 4s
export const DEFAULT_TRACK_HEIGHT = 64;
export const MIN_TRACK_HEIGHT = 40;
export const MAX_TRACK_HEIGHT = 180;
