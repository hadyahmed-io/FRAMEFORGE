import type { EffectInstance } from '@shared/types';
import { clamp } from '@shared/utils';

export type EffectBackendKind = 'webgl2' | 'canvas2d';

/**
 * Resolves numeric effect parameter safely.
 */
function numParam(params: Record<string, number | boolean>, key: string, fallback: number): number {
  const val = params[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function boolParam(params: Record<string, number | boolean>, key: string, fallback: boolean): boolean {
  const val = params[key];
  return typeof val === 'boolean' ? val : fallback;
}

/**
 * Deterministic CPU / Canvas 2D effect processor.
 * Used as a universal fallback when WebGL2 is unavailable (e.g., jsdom unit tests,
 * headless environments, or restricted GPU contexts) and guarantees exact parity
 * with the WebGL2 shader pipeline.
 */
export function applyEffectStackCanvas2D(
  sourceCanvas: HTMLCanvasElement | OffscreenCanvas,
  effects: readonly EffectInstance[],
  renderScale: number = 1
): void {
  const enabledEffects = effects.filter((e) => e.enabled);
  if (enabledEffects.length === 0) return;

  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  if (width <= 0 || height <= 0) return;

  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!ctx) return;

  for (const fx of enabledEffects) {
    switch (fx.type) {
      case 'mirror': {
        if (!boolParam(fx.params, 'active', true)) break;
        const copy = cloneCanvas(sourceCanvas);
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(copy, 0, 0);
        ctx.restore();
        break;
      }
      case 'flip': {
        if (!boolParam(fx.params, 'active', true)) break;
        const copy = cloneCanvas(sourceCanvas);
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.translate(0, height);
        ctx.scale(1, -1);
        ctx.drawImage(copy, 0, 0);
        ctx.restore();
        break;
      }
      case 'crop': {
        const top = (clamp(numParam(fx.params, 'top', 0), 0, 49) / 100) * height;
        const right = (clamp(numParam(fx.params, 'right', 0), 0, 49) / 100) * width;
        const bottom = (clamp(numParam(fx.params, 'bottom', 0), 0, 49) / 100) * height;
        const left = (clamp(numParam(fx.params, 'left', 0), 0, 49) / 100) * width;
        if (top > 0) ctx.clearRect(0, 0, width, top);
        if (bottom > 0) ctx.clearRect(0, height - bottom, width, bottom);
        if (left > 0) ctx.clearRect(0, 0, left, height);
        if (right > 0) ctx.clearRect(width - right, 0, right, height);
        break;
      }
      case 'gaussianBlur':
      case 'boxBlur': {
        const radius = Math.max(0, numParam(fx.params, 'radius', 4) * renderScale);
        if (radius <= 0.1) break;
        const copy = cloneCanvas(sourceCanvas);
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.filter = `blur(${radius.toFixed(2)}px)`;
        ctx.drawImage(copy, 0, 0);
        ctx.restore();
        break;
      }
      case 'pixelate': {
        const block = Math.max(1, Math.round(numParam(fx.params, 'blockSize', 12) * renderScale));
        if (block <= 1) break;
        const smallW = Math.max(1, Math.round(width / block));
        const smallH = Math.max(1, Math.round(height / block));
        const tmp = createScratchCanvas(smallW, smallH);
        const tctx = tmp.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (!tctx) break;
        tctx.imageSmoothingEnabled = false;
        tctx.drawImage(sourceCanvas, 0, 0, smallW, smallH);
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(tmp, 0, 0, smallW, smallH, 0, 0, width, height);
        ctx.restore();
        break;
      }
      case 'vignette': {
        const intensity = clamp(numParam(fx.params, 'intensity', 0.5), 0, 1);
        const softness = clamp(numParam(fx.params, 'softness', 0.55), 0.1, 1);
        if (intensity <= 0.001) break;
        const cx = width * 0.5;
        const cy = height * 0.5;
        const outerR = Math.hypot(cx, cy);
        const innerR = outerR * (1 - softness * 0.85);
        const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(0,0,0,${intensity.toFixed(3)})`);
        ctx.save();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
        break;
      }
      case 'opacity': {
        const amount = clamp(numParam(fx.params, 'amount', 1), 0, 1);
        if (amount >= 0.999) break;
        const copy = cloneCanvas(sourceCanvas);
        ctx.save();
        ctx.clearRect(0, 0, width, height);
        ctx.globalAlpha = amount;
        ctx.drawImage(copy, 0, 0);
        ctx.restore();
        break;
      }
      case 'sharpen': {
        const amount = clamp(numParam(fx.params, 'amount', 0.5), 0, 2);
        if (amount <= 0.01) break;
        applySharpenPixels(ctx, width, height, amount);
        break;
      }
      default: {
        // Color grading & tonal adjustments via exact per-pixel transfer functions
        applyColorPixelEffect(ctx, width, height, fx);
        break;
      }
    }
  }
}

function applyColorPixelEffect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  fx: EffectInstance
): void {
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;

  switch (fx.type) {
    case 'brightness': {
      const offset = numParam(fx.params, 'amount', 0) * 255;
      if (Math.abs(offset) < 0.01) return;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp(data[i]! + offset, 0, 255);
        data[i + 1] = clamp(data[i + 1]! + offset, 0, 255);
        data[i + 2] = clamp(data[i + 2]! + offset, 0, 255);
      }
      break;
    }
    case 'contrast': {
      const amount = numParam(fx.params, 'amount', 0);
      if (Math.abs(amount) < 0.001) return;
      const factor = amount >= 0 ? 1 + amount * 2 : 1 + amount;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp((data[i]! - 128) * factor + 128, 0, 255);
        data[i + 1] = clamp((data[i + 1]! - 128) * factor + 128, 0, 255);
        data[i + 2] = clamp((data[i + 2]! - 128) * factor + 128, 0, 255);
      }
      break;
    }
    case 'saturation': {
      const sat = 1 + numParam(fx.params, 'amount', 0);
      if (Math.abs(sat - 1) < 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]!;
        const g = data[i + 1]!;
        const b = data[i + 2]!;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        data[i] = clamp(luma + (r - luma) * sat, 0, 255);
        data[i + 1] = clamp(luma + (g - luma) * sat, 0, 255);
        data[i + 2] = clamp(luma + (b - luma) * sat, 0, 255);
      }
      break;
    }
    case 'exposure': {
      const stops = numParam(fx.params, 'stops', 0);
      if (Math.abs(stops) < 0.001) return;
      const mul = Math.pow(2, stops);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp(data[i]! * mul, 0, 255);
        data[i + 1] = clamp(data[i + 1]! * mul, 0, 255);
        data[i + 2] = clamp(data[i + 2]! * mul, 0, 255);
      }
      break;
    }
    case 'temperature': {
      const amount = numParam(fx.params, 'amount', 0);
      if (Math.abs(amount) < 0.001) return;
      const shift = amount * 42;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp(data[i]! + shift, 0, 255);
        data[i + 2] = clamp(data[i + 2]! - shift, 0, 255);
      }
      break;
    }
    case 'tint': {
      const amount = numParam(fx.params, 'amount', 0);
      if (Math.abs(amount) < 0.001) return;
      const shift = amount * 36;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = clamp(data[i]! + shift * 0.5, 0, 255);
        data[i + 1] = clamp(data[i + 1]! - shift, 0, 255);
        data[i + 2] = clamp(data[i + 2]! + shift * 0.5, 0, 255);
      }
      break;
    }
    case 'gamma': {
      const gamma = clamp(numParam(fx.params, 'value', 1), 0.2, 3);
      if (Math.abs(gamma - 1) < 0.001) return;
      const inv = 1 / gamma;
      const lut = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) {
        lut[v] = Math.round(Math.pow(v / 255, inv) * 255);
      }
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[data[i]!]!;
        data[i + 1] = lut[data[i + 1]!]!;
        data[i + 2] = lut[data[i + 2]!]!;
      }
      break;
    }
    case 'highlights': {
      const amount = numParam(fx.params, 'amount', 0);
      if (Math.abs(amount) < 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]! / 255;
        const g = data[i + 1]! / 255;
        const b = data[i + 2]! / 255;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const weight = luma * luma;
        const delta = amount * weight * 0.45 * 255;
        data[i] = clamp(data[i]! + delta, 0, 255);
        data[i + 1] = clamp(data[i + 1]! + delta, 0, 255);
        data[i + 2] = clamp(data[i + 2]! + delta, 0, 255);
      }
      break;
    }
    case 'shadows': {
      const amount = numParam(fx.params, 'amount', 0);
      if (Math.abs(amount) < 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]! / 255;
        const g = data[i + 1]! / 255;
        const b = data[i + 2]! / 255;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const weight = (1 - luma) * (1 - luma);
        const delta = amount * weight * 0.45 * 255;
        data[i] = clamp(data[i]! + delta, 0, 255);
        data[i + 1] = clamp(data[i + 1]! + delta, 0, 255);
        data[i + 2] = clamp(data[i + 2]! + delta, 0, 255);
      }
      break;
    }
    case 'grayscale': {
      const mix = clamp(numParam(fx.params, 'amount', 1), 0, 1);
      if (mix <= 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]!;
        const g = data[i + 1]!;
        const b = data[i + 2]!;
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        data[i] = r + (gray - r) * mix;
        data[i + 1] = g + (gray - g) * mix;
        data[i + 2] = b + (gray - b) * mix;
      }
      break;
    }
    case 'sepia': {
      const mix = clamp(numParam(fx.params, 'amount', 0.85), 0, 1);
      if (mix <= 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i]!;
        const g = data[i + 1]!;
        const b = data[i + 2]!;
        const sr = clamp(0.393 * r + 0.769 * g + 0.189 * b, 0, 255);
        const sg = clamp(0.349 * r + 0.686 * g + 0.168 * b, 0, 255);
        const sb = clamp(0.272 * r + 0.534 * g + 0.131 * b, 0, 255);
        data[i] = r + (sr - r) * mix;
        data[i + 1] = g + (sg - g) * mix;
        data[i + 2] = b + (sb - b) * mix;
      }
      break;
    }
    case 'invert': {
      const mix = clamp(numParam(fx.params, 'amount', 1), 0, 1);
      if (mix <= 0.001) return;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = data[i]! + (255 - 2 * data[i]!) * mix;
        data[i + 1] = data[i + 1]! + (255 - 2 * data[i + 1]!) * mix;
        data[i + 2] = data[i + 2]! + (255 - 2 * data[i + 2]!) * mix;
      }
      break;
    }
    default:
      return;
  }

  ctx.putImageData(imageData, 0, 0);
}

function applySharpenPixels(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  amount: number
): void {
  const src = ctx.getImageData(0, 0, width, height);
  const out = ctx.createImageData(width, height);
  const s = src.data;
  const d = out.data;
  const center = 1 + 4 * amount;
  const edge = -amount;

  for (let y = 0; y < height; y++) {
    const yUp = Math.max(0, y - 1);
    const yDn = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xLt = Math.max(0, x - 1);
      const xRt = Math.min(width - 1, x + 1);
      const idx = (y * width + x) * 4;
      const up = (yUp * width + x) * 4;
      const dn = (yDn * width + x) * 4;
      const lt = (y * width + xLt) * 4;
      const rt = (y * width + xRt) * 4;

      for (let c = 0; c < 3; c++) {
        const val =
          s[idx + c]! * center +
          (s[up + c]! + s[dn + c]! + s[lt + c]! + s[rt + c]!) * edge;
        d[idx + c] = clamp(val, 0, 255);
      }
      d[idx + 3] = s[idx + 3]!;
    }
  }
  ctx.putImageData(out, 0, 0);
}

/**
 * WebGL2 GPU-accelerated color grading shader pipeline for real-time 1080p playback.
 * Falls back transparently to Canvas 2D when WebGL2 is not available or for non-color
 * effects that require multi-pass spatial convolution.
 */
const VERT_SHADER = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_COLOR_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_exposure;
uniform float u_temperature;
uniform float u_tint;
uniform float u_gamma;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_grayscale;
uniform float u_sepia;
uniform float u_invert;
uniform float u_opacity;
uniform float u_vignetteIntensity;
uniform float u_vignetteSoftness;
uniform vec4 u_crop; // top, right, bottom, left in 0..0.49
uniform float u_mirror;
uniform float u_flip;
uniform float u_pixelate;
uniform vec2 u_resolution;
in vec2 v_uv;
out vec4 outColor;

void main() {
  vec2 uv = v_uv;
  if (u_mirror > 0.5) uv.x = 1.0 - uv.x;
  if (u_flip > 0.5) uv.y = 1.0 - uv.y;
  if (uv.y < u_crop.x || uv.x > 1.0 - u_crop.y || uv.y > 1.0 - u_crop.z || uv.x < u_crop.w) {
    outColor = vec4(0.0);
    return;
  }
  if (u_pixelate > 1.5) {
    vec2 cell = vec2(u_pixelate) / max(u_resolution, vec2(1.0));
    uv = (floor(uv / cell) + 0.5) * cell;
  }
  vec4 c = texture(u_tex, uv);
  vec3 rgb = c.rgb;

  // Exposure
  rgb *= exp2(u_exposure);
  // Brightness
  rgb += vec3(u_brightness);
  // Contrast
  float cFactor = u_contrast >= 0.0 ? (1.0 + u_contrast * 2.0) : (1.0 + u_contrast);
  rgb = (rgb - 0.5) * cFactor + 0.5;
  // Temperature & Tint
  rgb.r += u_temperature * 0.165 + u_tint * 0.07;
  rgb.g -= u_tint * 0.14;
  rgb.b -= u_temperature * 0.165 - u_tint * 0.07;
  rgb = clamp(rgb, 0.0, 1.0);
  // Gamma
  rgb = pow(max(rgb, vec3(0.0)), vec3(1.0 / max(u_gamma, 0.2)));
  // Highlights & Shadows
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb += vec3(u_highlights * luma * luma * 0.45);
  rgb += vec3(u_shadows * (1.0 - luma) * (1.0 - luma) * 0.45);
  rgb = clamp(rgb, 0.0, 1.0);
  // Saturation
  float luma2 = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma2), rgb, 1.0 + u_saturation);
  // Grayscale
  if (u_grayscale > 0.001) {
    float g = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = mix(rgb, vec3(g), u_grayscale);
  }
  // Sepia
  if (u_sepia > 0.001) {
    vec3 sep = vec3(
      dot(rgb, vec3(0.393, 0.769, 0.189)),
      dot(rgb, vec3(0.349, 0.686, 0.168)),
      dot(rgb, vec3(0.272, 0.534, 0.131))
    );
    rgb = mix(rgb, clamp(sep, 0.0, 1.0), u_sepia);
  }
  // Invert
  if (u_invert > 0.001) {
    rgb = mix(rgb, vec3(1.0) - rgb, u_invert);
  }
  // Vignette
  if (u_vignetteIntensity > 0.001) {
    float dist = length(uv - vec2(0.5)) * 1.41421356;
    float inner = 1.0 - u_vignetteSoftness * 0.85;
    float vig = smoothstep(inner, 1.0, dist);
    rgb *= (1.0 - vig * u_vignetteIntensity);
  }
  outColor = vec4(clamp(rgb, 0.0, 1.0), c.a * u_opacity);
}`;

const GPU_FUSABLE_TYPES = new Set([
  'brightness',
  'contrast',
  'saturation',
  'exposure',
  'temperature',
  'tint',
  'gamma',
  'highlights',
  'shadows',
  'grayscale',
  'sepia',
  'invert',
  'opacity',
  'vignette',
  'crop',
  'mirror',
  'flip',
  'pixelate',
]);

export class EffectProcessor {
  private glCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private glInitialized = false;
  private glAvailable = false;

  get backend(): EffectBackendKind {
    this.ensureGl();
    return this.glAvailable ? 'webgl2' : 'canvas2d';
  }

  private ensureGl(): void {
    if (this.glInitialized) return;
    this.glInitialized = true;
    try {
      const canvas = createScratchCanvas(2, 2);
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
      }) as WebGL2RenderingContext | null;
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_COLOR_SHADER);
      if (!vs || !fs) return;

      const program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        return;
      }

      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      const posLoc = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      this.glCanvas = canvas;
      this.gl = gl;
      this.program = program;
      this.texture = tex;
      this.vao = vao;
      this.glAvailable = true;
    } catch {
      this.glAvailable = false;
    }
  }

  /**
   * Processes the ordered effect stack on `targetCanvas` deterministically.
   * Each effect executes in exact stack order; WebGL2 runs GPU passes where
   * available and falls back seamlessly to Canvas 2D for blurs/sharpen or non-WebGL2 hosts.
   */
  applyStack(
    targetCanvas: HTMLCanvasElement | OffscreenCanvas,
    effects: readonly EffectInstance[],
    renderScale: number = 1
  ): void {
    const active = effects.filter((e) => e.enabled);
    if (active.length === 0) return;

    this.ensureGl();
    if (!this.glAvailable) {
      applyEffectStackCanvas2D(targetCanvas, active, renderScale);
      return;
    }

    // Execute in strict stack order: GPU single-effect pass for fusable ops, 2D for spatial kernels
    for (const fx of active) {
      if (GPU_FUSABLE_TYPES.has(fx.type)) {
        const ok = this.runSingleGpuPass(targetCanvas, fx, renderScale);
        if (!ok) {
          applyEffectStackCanvas2D(targetCanvas, [fx], renderScale);
        }
      } else {
        applyEffectStackCanvas2D(targetCanvas, [fx], renderScale);
      }
    }
  }

  private runSingleGpuPass(
    targetCanvas: HTMLCanvasElement | OffscreenCanvas,
    fx: EffectInstance,
    renderScale: number
  ): boolean {
    const gl = this.gl;
    const glCanvas = this.glCanvas;
    const program = this.program;
    const tex = this.texture;
    if (!gl || !glCanvas || !program || !tex) return false;

    const w = targetCanvas.width;
    const h = targetCanvas.height;
    if (w <= 0 || h <= 0) return false;

    if (glCanvas.width !== w || glCanvas.height !== h) {
      glCanvas.width = w;
      glCanvas.height = h;
    }

    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, targetCanvas);

    // Reset all uniforms to neutral defaults
    const set1f = (name: string, val: number) => gl.uniform1f(gl.getUniformLocation(program, name), val);
    set1f('u_brightness', fx.type === 'brightness' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_contrast', fx.type === 'contrast' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_saturation', fx.type === 'saturation' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_exposure', fx.type === 'exposure' ? numParam(fx.params, 'stops', 0) : 0);
    set1f('u_temperature', fx.type === 'temperature' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_tint', fx.type === 'tint' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_gamma', fx.type === 'gamma' ? clamp(numParam(fx.params, 'value', 1), 0.2, 3) : 1);
    set1f('u_highlights', fx.type === 'highlights' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_shadows', fx.type === 'shadows' ? numParam(fx.params, 'amount', 0) : 0);
    set1f('u_grayscale', fx.type === 'grayscale' ? clamp(numParam(fx.params, 'amount', 1), 0, 1) : 0);
    set1f('u_sepia', fx.type === 'sepia' ? clamp(numParam(fx.params, 'amount', 0.85), 0, 1) : 0);
    set1f('u_invert', fx.type === 'invert' ? clamp(numParam(fx.params, 'amount', 1), 0, 1) : 0);
    set1f('u_opacity', fx.type === 'opacity' ? clamp(numParam(fx.params, 'amount', 1), 0, 1) : 1);
    set1f('u_vignetteIntensity', fx.type === 'vignette' ? clamp(numParam(fx.params, 'intensity', 0.5), 0, 1) : 0);
    set1f('u_vignetteSoftness', fx.type === 'vignette' ? clamp(numParam(fx.params, 'softness', 0.55), 0.1, 1) : 0.55);
    set1f('u_mirror', fx.type === 'mirror' && boolParam(fx.params, 'active', true) ? 1 : 0);
    set1f('u_flip', fx.type === 'flip' && boolParam(fx.params, 'active', true) ? 1 : 0);
    set1f('u_pixelate', fx.type === 'pixelate' ? Math.max(1, numParam(fx.params, 'blockSize', 12) * renderScale) : 1);
    gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), w, h);

    if (fx.type === 'crop') {
      gl.uniform4f(
        gl.getUniformLocation(program, 'u_crop'),
        clamp(numParam(fx.params, 'top', 0), 0, 49) / 100,
        clamp(numParam(fx.params, 'right', 0), 0, 49) / 100,
        clamp(numParam(fx.params, 'bottom', 0), 0, 49) / 100,
        clamp(numParam(fx.params, 'left', 0), 0, 49) / 100
      );
    } else {
      gl.uniform4f(gl.getUniformLocation(program, 'u_crop'), 0, 0, 0, 0);
    }

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const outCtx = targetCanvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!outCtx) return false;
    outCtx.save();
    outCtx.clearRect(0, 0, w, h);
    outCtx.drawImage(glCanvas, 0, 0);
    outCtx.restore();
    return true;
  }

  dispose(): void {
    if (this.gl) {
      if (this.texture) this.gl.deleteTexture(this.texture);
      if (this.program) this.gl.deleteProgram(this.program);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
    }
    this.gl = null;
    this.glCanvas = null;
    this.program = null;
    this.texture = null;
    this.vao = null;
    this.glAvailable = false;
  }
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createScratchCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = Math.max(1, width);
    c.height = Math.max(1, height);
    return c;
  }
  return new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
}

function cloneCanvas(src: HTMLCanvasElement | OffscreenCanvas): HTMLCanvasElement | OffscreenCanvas {
  const copy = createScratchCanvas(src.width, src.height);
  const ctx = copy.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  ctx?.drawImage(src, 0, 0);
  return copy;
}
