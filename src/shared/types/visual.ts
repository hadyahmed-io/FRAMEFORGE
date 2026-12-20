export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'add';

export type AspectMode = 'contain' | 'cover' | 'stretch' | 'none';

export interface TransformProperties {
  /** Horizontal offset in project-space pixels from center */
  readonly positionX: number;
  /** Vertical offset in project-space pixels from center */
  readonly positionY: number;
  /** Horizontal scale factor (1.0 = 100%) */
  readonly scaleX: number;
  /** Vertical scale factor (1.0 = 100%) */
  readonly scaleY: number;
  /** Clockwise rotation in degrees */
  readonly rotation: number;
  /** Normalized anchor point X (0..1, 0.5 = center) */
  readonly anchorX: number;
  /** Normalized anchor point Y (0..1, 0.5 = center) */
  readonly anchorY: number;
  /** Opacity (0..1) */
  readonly opacity: number;
  readonly blendMode: BlendMode;
  readonly aspectMode: AspectMode;
}

export type EffectCategory = 'color' | 'blur' | 'image' | 'geometry';

export type EffectType =
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'exposure'
  | 'temperature'
  | 'tint'
  | 'gamma'
  | 'highlights'
  | 'shadows'
  | 'gaussianBlur'
  | 'boxBlur'
  | 'sharpen'
  | 'vignette'
  | 'grayscale'
  | 'sepia'
  | 'invert'
  | 'opacity'
  | 'pixelate'
  | 'crop'
  | 'mirror'
  | 'flip';

export type EffectParamValue = number | boolean | string;

export interface EffectParameterSchema {
  readonly key: string;
  readonly label: string;
  readonly type: 'number' | 'boolean';
  readonly defaultValue: number | boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly animatable?: boolean;
}

export interface EffectDefinition {
  readonly type: EffectType;
  readonly name: string;
  readonly description: string;
  readonly category: EffectCategory;
  readonly gpuAccelerated: boolean;
  readonly parameters: readonly EffectParameterSchema[];
}

export interface EffectInstance {
  readonly id: string;
  readonly type: EffectType;
  readonly enabled: boolean;
  readonly params: Record<string, number | boolean>;
}

export interface TextOverlayConfig {
  readonly text: string;
  readonly templateId: string | null;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly fontWeight: number;
  readonly color: string;
  readonly align: 'left' | 'center' | 'right';
  readonly lineHeight: number;
  readonly letterSpacing: number;
  readonly backgroundColor: string;
  readonly backgroundOpacity: number;
  readonly backgroundPadding: number;
  readonly borderColor: string;
  readonly borderWidth: number;
  readonly borderRadius: number;
  readonly shadowColor: string;
  readonly shadowBlur: number;
  readonly shadowOffsetX: number;
  readonly shadowOffsetY: number;
  readonly boxWidth: number | null;
}

export type GraphicShapeType =
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'lowerThirdBar'
  | 'frameBorder';

export interface GraphicOverlayConfig {
  readonly shape: GraphicShapeType;
  readonly fillColor: string;
  readonly fillOpacity: number;
  readonly strokeColor: string;
  readonly strokeWidth: number;
  readonly cornerRadius: number;
  readonly width: number;
  readonly height: number;
}
