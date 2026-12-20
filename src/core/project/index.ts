import {
  DEFAULT_CLIP_AUDIO,
  DEFAULT_PROJECT_PREFERENCES,
  DEFAULT_PROJECT_SETTINGS,
  DEFAULT_TRANSFORM,
} from '@shared/constants';
import {
  PROJECT_FORMAT_IDENTIFIER,
  PROJECT_SCHEMA_VERSION,
  type ProjectDocument,
  type ProjectSummary,
  type Track,
} from '@shared/types';
import { createId } from '@shared/utils';

export interface ProjectValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  readonly migrated?: ProjectDocument;
}

export function createDefaultTracks(): Track[] {
  return [
    {
      id: createId('trk'),
      name: 'V1 Main Video',
      type: 'video',
      order: 0,
      visible: true,
      muted: false,
      locked: false,
      solo: false,
      height: 68,
      volume: 1,
      pan: 0,
    },
    {
      id: createId('trk'),
      name: 'V2 Overlay',
      type: 'overlay',
      order: 1,
      visible: true,
      muted: false,
      locked: false,
      solo: false,
      height: 60,
      volume: 1,
      pan: 0,
    },
    {
      id: createId('trk'),
      name: 'T1 Titles & Text',
      type: 'text',
      order: 2,
      visible: true,
      muted: false,
      locked: false,
      solo: false,
      height: 54,
      volume: 1,
      pan: 0,
    },
    {
      id: createId('trk'),
      name: 'A1 Dialogue / SFX',
      type: 'audio',
      order: 3,
      visible: true,
      muted: false,
      locked: false,
      solo: false,
      height: 64,
      volume: 1,
      pan: 0,
    },
    {
      id: createId('trk'),
      name: 'A2 Music Bed',
      type: 'audio',
      order: 4,
      visible: true,
      muted: false,
      locked: false,
      solo: false,
      height: 64,
      volume: 0.85,
      pan: 0,
    },
  ];
}

export function createEmptyProject(params: {
  name: string;
  description?: string;
  width?: number;
  height?: number;
  frameRate?: { numerator: number; denominator: number };
  audioSampleRate?: number;
  isDemoProject?: boolean;
}): ProjectDocument {
  const now = new Date().toISOString();
  return {
    format: PROJECT_FORMAT_IDENTIFIER,
    version: PROJECT_SCHEMA_VERSION,
    id: createId('prj'),
    name: params.name.trim() || 'Untitled Project',
    description: params.description?.trim() ?? '',
    createdAt: now,
    updatedAt: now,
    isDemoProject: params.isDemoProject,
    settings: {
      ...DEFAULT_PROJECT_SETTINGS,
      resolution: {
        width: params.width ?? DEFAULT_PROJECT_SETTINGS.resolution.width,
        height: params.height ?? DEFAULT_PROJECT_SETTINGS.resolution.height,
      },
      frameRate: params.frameRate ?? DEFAULT_PROJECT_SETTINGS.frameRate,
      audioSampleRate: params.audioSampleRate ?? DEFAULT_PROJECT_SETTINGS.audioSampleRate,
    },
    preferences: { ...DEFAULT_PROJECT_PREFERENCES },
    assets: [],
    tracks: createDefaultTracks(),
    clips: [],
    transitions: [],
    markers: [],
  };
}

export function computeProjectDurationUs(project: ProjectDocument): number {
  let maxEnd = 0;
  for (const clip of project.clips) {
    const end = clip.timelineStartUs + clip.durationUs;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

export function toProjectSummary(project: ProjectDocument): ProjectSummary {
  return {
    id: project.id,
    name: project.name,
    description: project.description,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    isDemoProject: project.isDemoProject,
    resolution: project.settings.resolution,
    frameRate: project.settings.frameRate,
    clipCount: project.clips.length,
    assetCount: project.assets.length,
    durationUs: computeProjectDurationUs(project),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates and migrates raw JSON into a strictly verified ProjectDocument.
 * Corrupt or incompatible project files return explicit diagnostic errors.
 */
export function validateAndMigrateProject(raw: unknown): ProjectValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isRecord(raw)) {
    return { valid: false, errors: ['Project payload must be a JSON object.'], warnings };
  }

  if (raw.format !== PROJECT_FORMAT_IDENTIFIER) {
    return {
      valid: false,
      errors: [`Unsupported project format "${String(raw.format)}". Expected "${PROJECT_FORMAT_IDENTIFIER}".`],
      warnings,
    };
  }

  const version = typeof raw.version === 'number' ? raw.version : -1;
  if (version < 1 || !Number.isInteger(version)) {
    return { valid: false, errors: [`Invalid project schema version: ${String(raw.version)}`], warnings };
  }
  if (version > PROJECT_SCHEMA_VERSION) {
    return {
      valid: false,
      errors: [
        `Project was created with a newer schema version (v${version}). This build supports up to v${PROJECT_SCHEMA_VERSION}.`,
      ],
      warnings,
    };
  }

  if (typeof raw.id !== 'string' || raw.id.trim().length === 0) {
    errors.push('Project is missing a valid string "id".');
  }
  if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
    errors.push('Project is missing a valid string "name".');
  }

  if (!isRecord(raw.settings)) {
    errors.push('Project is missing "settings" configuration.');
  } else {
    const res = raw.settings.resolution;
    const fps = raw.settings.frameRate;
    if (!isRecord(res) || typeof res.width !== 'number' || typeof res.height !== 'number' || res.width < 16 || res.height < 16) {
      errors.push('Project settings contain an invalid resolution.');
    }
    if (
      !isRecord(fps) ||
      typeof fps.numerator !== 'number' ||
      typeof fps.denominator !== 'number' ||
      fps.numerator <= 0 ||
      fps.denominator <= 0
    ) {
      errors.push('Project settings contain an invalid rational frameRate.');
    }
  }

  if (!Array.isArray(raw.tracks)) errors.push('Project "tracks" must be an array.');
  if (!Array.isArray(raw.clips)) errors.push('Project "clips" must be an array.');
  if (!Array.isArray(raw.assets)) errors.push('Project "assets" must be an array.');

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  const rawSettings = raw.settings as Record<string, unknown>;
  const rawPrefs = isRecord(raw.preferences) ? raw.preferences : {};
  const tracks = (raw.tracks as unknown[]).filter(isRecord).map((t, idx) => ({
    id: typeof t.id === 'string' ? t.id : createId('trk'),
    name: typeof t.name === 'string' ? t.name : `Track ${idx + 1}`,
    type: (typeof t.type === 'string' ? t.type : 'video') as Track['type'],
    order: typeof t.order === 'number' ? t.order : idx,
    visible: typeof t.visible === 'boolean' ? t.visible : true,
    muted: typeof t.muted === 'boolean' ? t.muted : false,
    locked: typeof t.locked === 'boolean' ? t.locked : false,
    solo: typeof t.solo === 'boolean' ? t.solo : false,
    height: typeof t.height === 'number' ? t.height : 64,
    volume: typeof t.volume === 'number' ? t.volume : 1,
    pan: typeof t.pan === 'number' ? t.pan : 0,
    colorTag: typeof t.colorTag === 'string' ? t.colorTag : undefined,
  }));

  const trackIds = new Set(tracks.map((t) => t.id));
  const rawClips = raw.clips as unknown[];
  const clips: ProjectDocument['clips'][number][] = [];
  for (const item of rawClips) {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.trackId !== 'string') {
      warnings.push('Skipped a malformed clip entry during project validation.');
      continue;
    }
    if (!trackIds.has(item.trackId)) {
      warnings.push(`Clip "${item.id}" referenced missing track "${item.trackId}" and was skipped.`);
      continue;
    }
    if (typeof item.timelineStartUs !== 'number' || typeof item.durationUs !== 'number' || item.durationUs <= 0) {
      warnings.push(`Clip "${item.id}" had invalid timing and was skipped.`);
      continue;
    }
    clips.push({
      id: item.id,
      trackId: item.trackId,
      assetId: typeof item.assetId === 'string' ? item.assetId : null,
      kind: (typeof item.kind === 'string' ? item.kind : 'video') as ProjectDocument['clips'][number]['kind'],
      name: typeof item.name === 'string' ? item.name : 'Clip',
      timelineStartUs: Math.max(0, Math.round(item.timelineStartUs)),
      durationUs: Math.round(item.durationUs),
      sourceInUs: typeof item.sourceInUs === 'number' ? Math.max(0, Math.round(item.sourceInUs)) : 0,
      sourceOutUs:
        typeof item.sourceOutUs === 'number'
          ? Math.max(0, Math.round(item.sourceOutUs))
          : Math.round(item.durationUs),
      sourceDurationUs: typeof item.sourceDurationUs === 'number' ? Math.round(item.sourceDurationUs) : null,
      playbackRate: typeof item.playbackRate === 'number' && item.playbackRate > 0 ? item.playbackRate : 1,
      visible: typeof item.visible === 'boolean' ? item.visible : true,
      locked: typeof item.locked === 'boolean' ? item.locked : false,
      transform: isRecord(item.transform)
        ? { ...DEFAULT_TRANSFORM, ...(item.transform as Partial<typeof DEFAULT_TRANSFORM>) }
        : { ...DEFAULT_TRANSFORM },
      audio: isRecord(item.audio)
        ? { ...DEFAULT_CLIP_AUDIO, ...(item.audio as Partial<typeof DEFAULT_CLIP_AUDIO>) }
        : { ...DEFAULT_CLIP_AUDIO },
      effects: Array.isArray(item.effects) ? (item.effects as ProjectDocument['clips'][number]['effects']) : [],
      keyframes: Array.isArray(item.keyframes) ? (item.keyframes as ProjectDocument['clips'][number]['keyframes']) : [],
      text: isRecord(item.text) ? (item.text as unknown as ProjectDocument['clips'][number]['text']) : undefined,
      graphic: isRecord(item.graphic) ? (item.graphic as unknown as ProjectDocument['clips'][number]['graphic']) : undefined,
      colorTag: typeof item.colorTag === 'string' ? item.colorTag : undefined,
      linkedGroupId: typeof item.linkedGroupId === 'string' ? item.linkedGroupId : null,
      showWaveform: typeof item.showWaveform === 'boolean' ? item.showWaveform : true,
      waveformScale: typeof item.waveformScale === 'number' ? item.waveformScale : 1,
    });
  }

  const clipIds = new Set(clips.map((c) => c.id));
  const rawTransitions = Array.isArray(raw.transitions) ? raw.transitions : [];
  const transitions = rawTransitions
    .filter(isRecord)
    .filter((tr) => {
      const fromOk = tr.fromClipId === null || (typeof tr.fromClipId === 'string' && clipIds.has(tr.fromClipId));
      const toOk = tr.toClipId === null || (typeof tr.toClipId === 'string' && clipIds.has(tr.toClipId));
      if (!fromOk || !toOk) {
        warnings.push(`Removed orphaned transition "${String(tr.id)}" referencing missing clip.`);
        return false;
      }
      return typeof tr.id === 'string' && typeof tr.trackId === 'string' && trackIds.has(tr.trackId);
    }) as unknown as ProjectDocument['transitions'];

  const migrated: ProjectDocument = {
    format: PROJECT_FORMAT_IDENTIFIER,
    version: PROJECT_SCHEMA_VERSION,
    id: raw.id as string,
    name: raw.name as string,
    description: typeof raw.description === 'string' ? raw.description : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    isDemoProject: typeof raw.isDemoProject === 'boolean' ? raw.isDemoProject : undefined,
    settings: {
      ...DEFAULT_PROJECT_SETTINGS,
      ...(rawSettings as Partial<ProjectDocument['settings']>),
    },
    preferences: {
      ...DEFAULT_PROJECT_PREFERENCES,
      ...(rawPrefs as Partial<ProjectDocument['preferences']>),
    },
    assets: raw.assets as ProjectDocument['assets'],
    tracks,
    clips,
    transitions,
    markers: Array.isArray(raw.markers) ? (raw.markers as ProjectDocument['markers']) : [],
  };

  return { valid: true, errors: [], warnings, migrated };
}
