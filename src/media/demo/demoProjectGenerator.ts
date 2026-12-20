import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  WebMOutputFormat,
} from 'mediabunny';
import type { Clip, MediaAsset, ProjectDocument } from '@shared/types';
import {
  DEFAULT_CLIP_AUDIO,
  DEFAULT_TRANSFORM,
  TEXT_TEMPLATES,
} from '@shared/constants';
import { createId } from '@shared/utils';
import { createEffectInstance } from '@core/effects';
import { createEmptyProject } from '@core/project';
import { createGraphicClip, createTextClip } from '@core/timeline';
import { createTransition } from '@core/transitions';
import { detectBrowserCapabilities, resolveVideoCodecString } from '@media/capabilities';
import { importMediaAsset } from '@media/import';
import { saveProject } from '@media/storage';

export const DEMO_PROJECT_NAME = 'THE LAST TRANSMISSION';

/**
 * Generates a 100% original, zero-copyright cinematic demonstration project
 * ("THE LAST TRANSMISSION") containing genuine encoded video clips (when WebCodecs
 * encoding is available, or crisp synthetic raster clips as fallback), real stereo
 * RIFF/WAV music and SFX, animated titles, color grading effects, crossfade/dissolve
 * transitions, audio fades, and keyframed motion + volume automation.
 */
export async function generateDemoProject(
  onStatus?: (message: string) => void
): Promise<ProjectDocument> {
  onStatus?.('Initializing THE LAST TRANSMISSION project…');

  const base = createEmptyProject({
    name: DEMO_PROJECT_NAME,
    description:
      'Procedural multi-track cinematic demonstration featuring synthesized orbital footage, original ambient score, radio SFX, color grading, transitions, and keyframe animation.',
    width: 1280,
    height: 720,
    frameRate: { numerator: 24, denominator: 1 },
    audioSampleRate: 48000,
    isDemoProject: true,
  });

  const caps = await detectBrowserCapabilities();
  const canEncodeVideo = caps.recommendedVideoCodec !== null && caps.recommendedExportContainer !== null;

  const assets: MediaAsset[] = [];

  // 1. Generate 3 cinematic visual clips (real encoded video files when WebCodecs VideoEncoder works, else PNG frames)
  const clipSpecs = [
    {
      name: '01_Orbital_Relay_Approach',
      durationSec: 3.5,
      scene: 'orbital' as const,
    },
    {
      name: '02_Signal_Telemetry_Array',
      durationSec: 3.5,
      scene: 'telemetry' as const,
    },
    {
      name: '03_Deep_Space_Horizon',
      durationSec: 3.0,
      scene: 'horizon' as const,
    },
  ];

  const visualAssets: MediaAsset[] = [];
  for (let i = 0; i < clipSpecs.length; i++) {
    const spec = clipSpecs[i]!;
    onStatus?.(`Synthesizing clip ${i + 1}/3: ${spec.name}…`);
    let blob: Blob;
    let fileName: string;

    if (canEncodeVideo && caps.recommendedExportContainer && caps.recommendedVideoCodec) {
      const encoded = await synthesizeProceduralVideoBlob({
        scene: spec.scene,
        width: 640,
        height: 360,
        fps: 24,
        durationSec: spec.durationSec,
        container: caps.recommendedExportContainer,
        codec: caps.recommendedVideoCodec,
      }).catch(() => null);

      if (encoded) {
        blob = encoded.blob;
        fileName = `${spec.name}.${encoded.ext}`;
      } else {
        blob = await synthesizeProceduralPngBlob(spec.scene, 1280, 720);
        fileName = `${spec.name}.png`;
      }
    } else {
      blob = await synthesizeProceduralPngBlob(spec.scene, 1280, 720);
      fileName = `${spec.name}.png`;
    }

    const asset = await importMediaAsset({
      projectId: base.id,
      file: blob,
      fileName,
      label: spec.name.replace(/_/g, ' '),
      isDemoAsset: true,
    });
    visualAssets.push(asset);
    assets.push(asset);
  }

  // 2. Synthesize genuine stereo WAV background score & radio transmission SFX
  onStatus?.('Synthesizing original ambient score & telemetry SFX…');
  const scoreWav = synthesizeAmbientScoreWav(9.5, 48000);
  const scoreAsset = await importMediaAsset({
    projectId: base.id,
    file: scoreWav,
    fileName: 'Last_Transmission_Score.wav',
    label: 'Last Transmission Score',
    isDemoAsset: true,
  });
  assets.push(scoreAsset);

  const sfxWav = synthesizeTelemetrySfxWav(3.0, 48000);
  const sfxAsset = await importMediaAsset({
    projectId: base.id,
    file: sfxWav,
    fileName: 'Relay_Signal_Ping_SFX.wav',
    label: 'Relay Signal Ping SFX',
    isDemoAsset: true,
  });
  assets.push(sfxAsset);

  // 3. Assemble multi-track timeline
  onStatus?.('Assembling multi-track timeline, effects, transitions & keyframes…');
  const v1 = base.tracks[0]!;
  const v2 = base.tracks[1]!;
  const t1 = base.tracks[2]!;
  const a1 = base.tracks[3]!;
  const a2 = base.tracks[4]!;

  const clip1Id = createId('clp');
  const clip2Id = createId('clp');
  const clip3Id = createId('clp');

  const c1Dur = visualAssets[0]!.category === 'video'
    ? Math.min(3_500_000, visualAssets[0]!.metadata.durationUs ?? 3_500_000)
    : 3_500_000;
  const c2Dur = visualAssets[1]!.category === 'video'
    ? Math.min(3_500_000, visualAssets[1]!.metadata.durationUs ?? 3_500_000)
    : 3_500_000;
  const c3Dur = visualAssets[2]!.category === 'video'
    ? Math.min(3_000_000, visualAssets[2]!.metadata.durationUs ?? 3_000_000)
    : 3_000_000;

  const clip1: Clip = {
    id: clip1Id,
    trackId: v1.id,
    assetId: visualAssets[0]!.id,
    kind: visualAssets[0]!.category === 'video' ? 'video' : 'image',
    name: 'Scene 01 — Orbital Relay',
    timelineStartUs: 0,
    durationUs: c1Dur,
    sourceInUs: 0,
    sourceOutUs: c1Dur,
    sourceDurationUs: visualAssets[0]!.category === 'video' ? visualAssets[0]!.metadata.durationUs : null,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM, scaleX: 1.04, scaleY: 1.04 },
    audio: { ...DEFAULT_CLIP_AUDIO, muted: true },
    effects: [
      createEffectInstance('contrast', { amount: 0.14 }),
      createEffectInstance('vignette', { intensity: 0.45, softness: 0.6 }),
    ],
    keyframes: [
      { id: createId('kf'), clipId: clip1Id, property: 'scaleX', timeUs: 0, value: 1.0, interpolation: 'easeInOut' },
      { id: createId('kf'), clipId: clip1Id, property: 'scaleX', timeUs: c1Dur, value: 1.08, interpolation: 'easeInOut' },
      { id: createId('kf'), clipId: clip1Id, property: 'scaleY', timeUs: 0, value: 1.0, interpolation: 'easeInOut' },
      { id: createId('kf'), clipId: clip1Id, property: 'scaleY', timeUs: c1Dur, value: 1.08, interpolation: 'easeInOut' },
    ],
  };

  const clip2Start = c1Dur;
  const clip2: Clip = {
    id: clip2Id,
    trackId: v1.id,
    assetId: visualAssets[1]!.id,
    kind: visualAssets[1]!.category === 'video' ? 'video' : 'image',
    name: 'Scene 02 — Signal Array',
    timelineStartUs: clip2Start,
    durationUs: c2Dur,
    sourceInUs: 0,
    sourceOutUs: c2Dur,
    sourceDurationUs: visualAssets[1]!.category === 'video' ? visualAssets[1]!.metadata.durationUs : null,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO, muted: true },
    effects: [
      createEffectInstance('temperature', { amount: -0.18 }),
      createEffectInstance('saturation', { amount: 0.22 }),
    ],
    keyframes: [],
  };

  const clip3Start = clip2Start + c2Dur;
  const clip3: Clip = {
    id: clip3Id,
    trackId: v1.id,
    assetId: visualAssets[2]!.id,
    kind: visualAssets[2]!.category === 'video' ? 'video' : 'image',
    name: 'Scene 03 — Deep Horizon',
    timelineStartUs: clip3Start,
    durationUs: c3Dur,
    sourceInUs: 0,
    sourceOutUs: c3Dur,
    sourceDurationUs: visualAssets[2]!.category === 'video' ? visualAssets[2]!.metadata.durationUs : null,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: { ...DEFAULT_CLIP_AUDIO, muted: true },
    effects: [
      createEffectInstance('exposure', { stops: 0.15 }),
      createEffectInstance('vignette', { intensity: 0.52, softness: 0.55 }),
    ],
    keyframes: [],
  };

  // Overlay HUD frame graphic on V2
  const hudGraphic = createGraphicClip({
    trackId: v2.id,
    timelineStartUs: 2_800_000,
    durationUs: 4_200_000,
    name: 'HUD Telemetry Frame',
    positionX: 0,
    positionY: 0,
    graphic: {
      shape: 'frameBorder',
      fillColor: '#000000',
      fillOpacity: 0,
      strokeColor: '#38bdf8',
      strokeWidth: 2,
      cornerRadius: 6,
      width: 1180,
      height: 620,
    },
  });

  // Animated Title on T1
  const heroTemplate = TEXT_TEMPLATES[0]!;
  const titleClipBase = createTextClip({
    trackId: t1.id,
    timelineStartUs: 400_000,
    durationUs: 3_200_000,
    name: 'Title — THE LAST TRANSMISSION',
    text: {
      ...heroTemplate.config,
      text: 'THE LAST TRANSMISSION',
      fontSize: 56,
      letterSpacing: 10,
    },
    positionX: 0,
    positionY: 0,
  });

  const titleClip: Clip = {
    ...titleClipBase,
    keyframes: [
      { id: createId('kf'), clipId: titleClipBase.id, property: 'opacity', timeUs: 0, value: 0, interpolation: 'easeOut' },
      { id: createId('kf'), clipId: titleClipBase.id, property: 'opacity', timeUs: 700_000, value: 1, interpolation: 'linear' },
      { id: createId('kf'), clipId: titleClipBase.id, property: 'opacity', timeUs: 2_500_000, value: 1, interpolation: 'easeIn' },
      { id: createId('kf'), clipId: titleClipBase.id, property: 'opacity', timeUs: 3_200_000, value: 0, interpolation: 'linear' },
      { id: createId('kf'), clipId: titleClipBase.id, property: 'positionY', timeUs: 0, value: 24, interpolation: 'easeOut' },
      { id: createId('kf'), clipId: titleClipBase.id, property: 'positionY', timeUs: 900_000, value: 0, interpolation: 'linear' },
    ],
  };

  // Lower Third telemetry caption on T1
  const ltTemplate = TEXT_TEMPLATES[1]!;
  const lowerThird = createTextClip({
    trackId: t1.id,
    timelineStartUs: 4_100_000,
    durationUs: 3_400_000,
    name: 'Lower Third — Relay 07',
    text: {
      ...ltTemplate.config,
      fontSize: 22,
      boxWidth: 460,
    },
    positionX: -320,
    positionY: 220,
  });

  // Audio clips
  const sfxClipId = createId('clp');
  const sfxClip: Clip = {
    id: sfxClipId,
    trackId: a1.id,
    assetId: sfxAsset.id,
    kind: 'audio',
    name: 'Telemetry Ping SFX',
    timelineStartUs: 3_100_000,
    durationUs: Math.min(3_000_000, sfxAsset.metadata.durationUs ?? 3_000_000),
    sourceInUs: 0,
    sourceOutUs: Math.min(3_000_000, sfxAsset.metadata.durationUs ?? 3_000_000),
    sourceDurationUs: sfxAsset.metadata.durationUs ?? 3_000_000,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: {
      ...DEFAULT_CLIP_AUDIO,
      volume: 0.72,
      fadeInUs: 150_000,
      fadeOutUs: 350_000,
      fadeInCurve: 'linear',
      fadeOutCurve: 'sCurve',
    },
    effects: [],
    keyframes: [],
  };

  const scoreClipId = createId('clp');
  const scoreDur = Math.min(9_500_000, scoreAsset.metadata.durationUs ?? 9_500_000);
  const scoreClip: Clip = {
    id: scoreClipId,
    trackId: a2.id,
    assetId: scoreAsset.id,
    kind: 'audio',
    name: 'Last Transmission Score',
    timelineStartUs: 0,
    durationUs: scoreDur,
    sourceInUs: 0,
    sourceOutUs: scoreDur,
    sourceDurationUs: scoreAsset.metadata.durationUs ?? scoreDur,
    playbackRate: 1,
    visible: true,
    locked: false,
    transform: { ...DEFAULT_TRANSFORM },
    audio: {
      ...DEFAULT_CLIP_AUDIO,
      volume: 0.85,
      fadeInUs: 900_000,
      fadeOutUs: 1_400_000,
      fadeInCurve: 'sCurve',
      fadeOutCurve: 'exponential',
    },
    effects: [],
    keyframes: [
      { id: createId('kf'), clipId: scoreClipId, property: 'volume', timeUs: 0, value: 0.85, interpolation: 'linear' },
      { id: createId('kf'), clipId: scoreClipId, property: 'volume', timeUs: 3_000_000, value: 0.55, interpolation: 'easeInOut' },
      { id: createId('kf'), clipId: scoreClipId, property: 'volume', timeUs: 6_200_000, value: 0.9, interpolation: 'easeInOut' },
    ],
  };

  const transitions = [
    createTransition({
      trackId: v1.id,
      type: 'crossfade',
      position: 'between',
      fromClipId: clip1Id,
      toClipId: clip2Id,
      durationUs: 650_000,
    }),
    createTransition({
      trackId: v1.id,
      type: 'dissolve',
      position: 'between',
      fromClipId: clip2Id,
      toClipId: clip3Id,
      durationUs: 700_000,
    }),
  ];

  const project: ProjectDocument = {
    ...base,
    assets,
    clips: [clip1, clip2, clip3, hudGraphic, titleClip, lowerThird, sfxClip, scoreClip],
    transitions,
    markers: [
      { id: createId('mrk'), timeUs: 400_000, label: 'Title In', color: '#3b82f6' },
      { id: createId('mrk'), timeUs: clip2Start, label: 'Signal Acquisition', color: '#22c55e' },
      { id: createId('mrk'), timeUs: clip3Start, label: 'Horizon Reveal', color: '#f59e0b' },
    ],
  };

  await saveProject(project, true);
  onStatus?.('Demo project ready.');
  return project;
}

type ProceduralScene = 'orbital' | 'telemetry' | 'horizon';

function drawProceduralSceneFrame(
  ctx: CanvasRenderingContext2D,
  scene: ProceduralScene,
  width: number,
  height: number,
  tNorm: number
): void {
  // Deep-space backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, height);
  if (scene === 'orbital') {
    bg.addColorStop(0, '#040712');
    bg.addColorStop(0.65, '#0b1830');
    bg.addColorStop(1, '#12294a');
  } else if (scene === 'telemetry') {
    bg.addColorStop(0, '#060c14');
    bg.addColorStop(0.5, '#0b1f2c');
    bg.addColorStop(1, '#09111a');
  } else {
    bg.addColorStop(0, '#090612');
    bg.addColorStop(0.55, '#1d1436');
    bg.addColorStop(1, '#3b1d2e');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Deterministic parallax starfield
  ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
  for (let i = 0; i < 65; i++) {
    const seed = Math.sin(i * 127.1) * 43758.5453;
    const fx = ((seed - Math.floor(seed)) + tNorm * 0.04 * ((i % 3) + 1)) % 1;
    const seedY = Math.sin(i * 311.7) * 43758.5453;
    const fy = seedY - Math.floor(seedY);
    const sz = i % 5 === 0 ? 2.2 : 1.2;
    ctx.globalAlpha = 0.3 + 0.6 * Math.abs(Math.sin(tNorm * Math.PI * 2 + i));
    ctx.fillRect(fx * width, fy * height * 0.8, sz, sz);
  }
  ctx.globalAlpha = 1;

  if (scene === 'orbital') {
    // Illuminated planetary limb
    const planetY = height * 1.38;
    const planetR = height * 0.85;
    const limb = ctx.createRadialGradient(width * 0.5, planetY, planetR * 0.88, width * 0.5, planetY, planetR * 1.06);
    limb.addColorStop(0, '#040914');
    limb.addColorStop(0.84, '#0c2340');
    limb.addColorStop(0.95, '#38bdf8');
    limb.addColorStop(1, 'rgba(56,189,248,0)');
    ctx.fillStyle = limb;
    ctx.beginPath();
    ctx.arc(width * 0.5, planetY, planetR * 1.06, 0, Math.PI * 2);
    ctx.fill();

    // Moving orbital relay silhouette
    const sx = width * (0.28 + tNorm * 0.44);
    const sy = height * (0.42 - Math.sin(tNorm * Math.PI) * 0.08);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.18 + tNorm * 0.22);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(-38, -5, 76, 10);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(-56, -24, 16, 48);
    ctx.fillRect(40, -24, 16, 48);
    // Beacon blink
    ctx.fillStyle = Math.sin(tNorm * Math.PI * 10) > 0 ? '#ef4444' : '#7f1d1d';
    ctx.beginPath();
    ctx.arc(0, -10, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (scene === 'telemetry') {
    // Precision radar grid + live waveform sweep
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1;
    const step = Math.round(width / 16);
    for (let x = 0; x <= width; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Concentric orbital rings
    const cx = width * 0.5;
    const cy = height * 0.5;
    for (let r = 1; r <= 3; r++) {
      ctx.strokeStyle = `rgba(56, 189, 248, ${0.42 - r * 0.09})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r * height * 0.14, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Rotating radar sweep
    const angle = tNorm * Math.PI * 4;
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * height * 0.42, cy + Math.sin(angle) * height * 0.42);
    ctx.stroke();

    // Signal sine carrier trace
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let x = 0; x < width; x += 4) {
      const nx = x / width;
      const env = Math.sin(nx * Math.PI);
      const wave =
        Math.sin(nx * 26 + tNorm * 18) * 28 +
        Math.sin(nx * 64 - tNorm * 28) * 12;
      const y = cy + wave * env;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else {
    // Atmospheric horizon glow + drifting volumetric light rays
    const sunX = width * (0.35 + tNorm * 0.3);
    const sunY = height * 0.52;
    const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, width * 0.52);
    glow.addColorStop(0, 'rgba(251, 146, 60, 0.92)');
    glow.addColorStop(0.32, 'rgba(244, 63, 94, 0.42)');
    glow.addColorStop(0.7, 'rgba(99, 102, 241, 0.16)');
    glow.addColorStop(1, 'rgba(9, 6, 18, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Horizon silhouette ridge
    ctx.fillStyle = '#07060d';
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 24) {
      const nx = x / width;
      const ridge = height * 0.72 + Math.sin(nx * 7 + tNorm * 0.8) * 18 + Math.cos(nx * 19) * 8;
      ctx.lineTo(x, ridge);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
  }
}

async function synthesizeProceduralPngBlob(
  scene: ProceduralScene,
  width: number,
  height: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  drawProceduralSceneFrame(ctx, scene, width, height, 0.35);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Canvas PNG export failed'));
    }, 'image/png');
  });
}

async function synthesizeProceduralVideoBlob(params: {
  scene: ProceduralScene;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  container: 'mp4' | 'webm';
  codec: 'avc' | 'vp9' | 'vp8' | 'av1';
}): Promise<{ blob: Blob; ext: 'mp4' | 'webm' } | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = params.width;
  canvas.height = params.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const target = new BufferTarget();
  const format =
    params.container === 'mp4'
      ? new Mp4OutputFormat({ fastStart: 'in-memory' })
      : new WebMOutputFormat();
  const output = new Output({ format, target });
  const source = new EncodedVideoPacketSource(params.codec);
  output.addVideoTrack(source, { frameRate: params.fps });

  let muxChain = Promise.resolve();
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const pkt = EncodedPacket.fromEncodedChunk(chunk);
      muxChain = muxChain.then(() => source.add(pkt, meta));
    },
    error: () => {},
  });

  const codecStr = resolveVideoCodecString(params.codec, params.width, params.height);
  const cfg: VideoEncoderConfig = {
    codec: codecStr,
    width: params.width,
    height: params.height,
    bitrate: 1_400_000,
    framerate: params.fps,
    ...(params.codec === 'avc' ? { avc: { format: 'avc' as const } } : {}),
  };

  const support = await VideoEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
  if (!support.supported) {
    encoder.close();
    return null;
  }

  try {
    await output.start();
    encoder.configure(cfg);

    const totalFrames = Math.max(1, Math.round(params.durationSec * params.fps));
    const frameDurUs = Math.round(1_000_000 / params.fps);

    for (let i = 0; i < totalFrames; i++) {
      const tNorm = i / Math.max(1, totalFrames - 1);
      drawProceduralSceneFrame(ctx, params.scene, params.width, params.height, tNorm);
      const vf = new VideoFrame(canvas, {
        timestamp: i * frameDurUs,
        duration: frameDurUs,
      });
      try {
        encoder.encode(vf, { keyFrame: i % params.fps === 0 });
      } finally {
        vf.close();
      }
      if (encoder.encodeQueueSize > 5) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await encoder.flush();
    await muxChain;
    source.close();
    await output.finalize();

    if (!target.buffer) return null;
    const mime = params.container === 'mp4' ? 'video/mp4' : 'video/webm';
    return { blob: new Blob([target.buffer], { type: mime }), ext: params.container };
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

/**
 * Generates a real stereo 16-bit PCM RIFF/WAV ambient sci-fi synthesizer score.
 */
export function synthesizeAmbientScoreWav(durationSec: number, sampleRate = 48000): Blob {
  const numSamples = Math.floor(durationSec * sampleRate);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);
  const chordHz = [110.0, 164.81, 220.0, 261.63, 329.63]; // A minor cinematic pad

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.8) * Math.min(1, (durationSec - t) / 1.0);
    const pulse = 0.65 + 0.35 * Math.sin(2 * Math.PI * 1.25 * t);

    let l = 0;
    let r = 0;
    for (let c = 0; c < chordHz.length; c++) {
      const f = chordHz[c]!;
      const detune = (c % 2 === 0 ? 1 : -1) * 0.35;
      l += Math.sin(2 * Math.PI * (f + detune) * t) * 0.11;
      r += Math.sin(2 * Math.PI * (f - detune) * t) * 0.11;
    }

    // Sub bass + gentle arpeggio shimmer
    const sub = Math.sin(2 * Math.PI * 55 * t) * 0.22 * pulse;
    const stepIdx = Math.floor(t * 2) % 4;
    const arpFreqs = [440, 523.25, 659.25, 587.33];
    const arpEnv = Math.exp(-((t * 2) % 1) * 4.5);
    const arp = Math.sin(2 * Math.PI * arpFreqs[stepIdx]! * t) * 0.08 * arpEnv;

    left[i] = (l + sub + arp * 0.85) * env;
    right[i] = (r + sub + arp * 1.15) * env;
  }

  return encodeStereoWavBlob(left, right, sampleRate);
}

/**
 * Generates a real stereo RIFF/WAV radio telemetry ping & static burst SFX.
 */
export function synthesizeTelemetrySfxWav(durationSec: number, sampleRate = 48000): Blob {
  const numSamples = Math.floor(durationSec * sampleRate);
  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  let noiseState = 1337;
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    // Deterministic PRNG static crackle
    noiseState = (noiseState * 16807) % 2147483647;
    const white = (noiseState / 2147483647) * 2 - 1;
    const staticBurst = white * 0.04 * (0.4 + 0.6 * Math.sin(t * 7));

    // Telemetry sonar pings at t = 0.2s, 1.1s, 2.0s
    let ping = 0;
    for (const trigger of [0.2, 1.1, 2.0]) {
      const dt = t - trigger;
      if (dt >= 0 && dt < 0.65) {
        const freq = trigger === 1.1 ? 1320 : 987.77;
        ping += Math.sin(2 * Math.PI * freq * dt) * Math.exp(-dt * 7.5) * 0.35;
      }
    }

    const fade = Math.min(1, t / 0.05) * Math.min(1, (durationSec - t) / 0.15);
    left[i] = (ping * 0.9 + staticBurst) * fade;
    right[i] = (ping * 1.1 - staticBurst * 0.7) * fade;
  }

  return encodeStereoWavBlob(left, right, sampleRate);
}

export function encodeStereoWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const numSamples = Math.min(left.length, right.length);
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, left[i]!));
    const r = Math.max(-1, Math.min(1, right[i]!));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}
