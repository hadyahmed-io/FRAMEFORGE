import type {
  MediaStorageBackend,
  PortableProjectPackage,
  ProjectDocument,
  ProjectSummary,
  ThumbnailStrip,
  WaveformData,
} from '@shared/types';
import { validateAndMigrateProject } from '@core/project';
import {
  idbDeleteBlob,
  idbDeleteProject,
  idbGetBlob,
  idbListBackups,
  idbListProjectSummaries,
  idbLoadProject,
  idbLoadThumbnailStrip,
  idbLoadWaveform,
  idbPutBlob,
  idbSaveBackup,
  idbSaveProject,
  idbSaveThumbnailStrip,
  idbSaveWaveform,
  type ProjectBackupEntry,
} from './indexedDb';
import { globalObjectUrlManager } from './objectUrls';
import { getStorageQuotaInfo, isOpfsSupported, opfsDeleteBlob, opfsReadBlob, opfsWriteBlob, type StorageQuotaInfo } from './opfs';

const memoryBlobFallback = new Map<string, Blob>();

export interface StoredAssetResult {
  readonly backend: MediaStorageBackend;
  readonly storageKey: string;
}

export async function storeAssetBlob(
  projectId: string,
  assetId: string,
  blob: Blob
): Promise<StoredAssetResult> {
  const storageKey = `${projectId}__${assetId}`;

  // Prefer OPFS for larger media payloads when available
  if (await isOpfsSupported()) {
    try {
      await opfsWriteBlob(storageKey, blob);
      return { backend: 'opfs', storageKey };
    } catch (err) {
      if (isQuotaError(err)) {
        throw new Error('Browser storage quota exceeded while saving media asset to OPFS.');
      }
      // Fall through to IndexedDB if OPFS write is restricted
    }
  }

  try {
    const idbKey = await idbPutBlob(projectId, assetId, blob);
    return { backend: 'indexeddb', storageKey: idbKey };
  } catch (err) {
    if (isQuotaError(err)) {
      throw new Error('Browser storage quota exceeded while saving media asset.');
    }
    memoryBlobFallback.set(storageKey, blob);
    return { backend: 'memory', storageKey };
  }
}

export async function loadAssetBlob(
  backend: MediaStorageBackend,
  storageKey: string | null
): Promise<Blob | null> {
  if (!storageKey || backend === 'missing') return null;

  if (backend === 'opfs') {
    const file = await opfsReadBlob(storageKey);
    if (file) return file;
  }

  if (backend === 'indexeddb') {
    const blob = await idbGetBlob(storageKey);
    if (blob) return blob;
  }

  if (backend === 'memory') {
    return memoryBlobFallback.get(storageKey) ?? null;
  }

  // Cross-backend recovery attempt
  const fallbackIdb = await idbGetBlob(storageKey);
  if (fallbackIdb) return fallbackIdb;
  return memoryBlobFallback.get(storageKey) ?? null;
}

export async function deleteAssetBlob(
  backend: MediaStorageBackend,
  storageKey: string | null
): Promise<void> {
  if (!storageKey) return;
  globalObjectUrlManager.revokeKey(storageKey);
  if (backend === 'opfs') {
    await opfsDeleteBlob(storageKey);
  } else if (backend === 'indexeddb') {
    await idbDeleteBlob(storageKey);
  }
  memoryBlobFallback.delete(storageKey);
}

export async function saveProject(project: ProjectDocument, createBackup = false): Promise<void> {
  try {
    await idbSaveProject(project);
    if (createBackup) {
      await idbSaveBackup(project);
    }
  } catch (err) {
    if (isQuotaError(err)) {
      throw new Error('Storage quota exceeded while saving project metadata.');
    }
    throw err;
  }
}

export async function loadProject(projectId: string): Promise<ProjectDocument | null> {
  return idbLoadProject(projectId);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  return idbListProjectSummaries();
}

export async function deleteProject(projectId: string): Promise<void> {
  const existing = await idbLoadProject(projectId).catch(() => null);
  if (existing) {
    for (const asset of existing.assets) {
      if (asset.storageBackend === 'opfs' && asset.storageKey) {
        await opfsDeleteBlob(asset.storageKey);
      }
      if (asset.storageKey) {
        globalObjectUrlManager.revokeKey(asset.storageKey);
      }
    }
  }
  await idbDeleteProject(projectId);
}

export async function listProjectBackups(projectId: string): Promise<ProjectBackupEntry[]> {
  return idbListBackups(projectId);
}

export async function saveWaveformCache(waveform: WaveformData): Promise<void> {
  await idbSaveWaveform(waveform);
}

export async function loadWaveformCache(assetId: string): Promise<WaveformData | null> {
  return idbLoadWaveform(assetId);
}

export async function saveThumbnailCache(strip: ThumbnailStrip): Promise<void> {
  await idbSaveThumbnailStrip(strip);
}

export async function loadThumbnailCache(assetId: string): Promise<ThumbnailStrip | null> {
  return idbLoadThumbnailStrip(assetId);
}

export async function getStorageStatus(): Promise<StorageQuotaInfo> {
  return getStorageQuotaInfo();
}

/**
 * Exports either a lightweight project manifest (assets marked as external references)
 * or a self-contained portable package with embedded base64 media payloads (for projects
 * within practical browser JSON limits).
 */
export async function exportProjectPackage(
  project: ProjectDocument,
  options: { includeMedia: boolean; maxBundleBytes?: number }
): Promise<{ json: string; bundledCount: number; omittedAssets: string[] }> {
  const maxBytes = options.maxBundleBytes ?? 40 * 1024 * 1024; // 40 MiB cap for portable JSON bundle
  const bundledMedia: Record<string, { mimeType: string; fileName: string; base64: string }> = {};
  const omittedAssets: string[] = [];
  let runningBytes = 0;

  if (options.includeMedia) {
    for (const asset of project.assets) {
      const blob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (!blob) {
        omittedAssets.push(asset.label);
        continue;
      }
      if (runningBytes + blob.size > maxBytes) {
        omittedAssets.push(`${asset.label} (exceeds bundle size limit)`);
        continue;
      }
      const base64 = await blobToBase64(blob);
      bundledMedia[asset.id] = {
        mimeType: asset.metadata.mimeType || blob.type || 'application/octet-stream',
        fileName: asset.metadata.fileName,
        base64,
      };
      runningBytes += blob.size;
    }
  }

  const pkg: PortableProjectPackage = {
    format: 'FRAMEFORGE_PACKAGE',
    version: 1,
    exportedAt: new Date().toISOString(),
    includesMedia: options.includeMedia && Object.keys(bundledMedia).length > 0,
    project,
    ...(options.includeMedia ? { bundledMedia } : {}),
  };

  return {
    json: JSON.stringify(pkg, null, 2),
    bundledCount: Object.keys(bundledMedia).length,
    omittedAssets,
  };
}

/**
 * Imports either a raw FRAMEFORGE ProjectDocument JSON or a PortableProjectPackage JSON.
 * Restores bundled assets into local storage and explicitly flags unbundled assets as 'missing'
 * so the user can relink them cleanly.
 */
export async function importProjectFromJson(
  jsonText: string
): Promise<{ project: ProjectDocument; missingAssets: string[]; warnings: string[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('File is not valid JSON.');
  }

  let rawProject: unknown = parsed;
  let bundledMedia: PortableProjectPackage['bundledMedia'] | undefined;

  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    (parsed as Record<string, unknown>).format === 'FRAMEFORGE_PACKAGE'
  ) {
    const pkg = parsed as PortableProjectPackage;
    rawProject = pkg.project;
    bundledMedia = pkg.bundledMedia;
  }

  const validation = validateAndMigrateProject(rawProject);
  if (!validation.valid || !validation.migrated) {
    throw new Error(`Invalid project file: ${validation.errors.join(' ')}`);
  }

  const missingAssets: string[] = [];
  const restoredAssets = [];

  for (const asset of validation.migrated.assets) {
    const bundled = bundledMedia?.[asset.id];
    if (bundled) {
      const blob = base64ToBlob(bundled.base64, bundled.mimeType);
      const stored = await storeAssetBlob(validation.migrated.id, asset.id, blob);
      restoredAssets.push({
        ...asset,
        status: 'ready' as const,
        storageBackend: stored.backend,
        storageKey: stored.storageKey,
        errorMessage: null,
      });
    } else {
      const existingBlob = await loadAssetBlob(asset.storageBackend, asset.storageKey);
      if (existingBlob) {
        restoredAssets.push({ ...asset, status: 'ready' as const });
      } else {
        missingAssets.push(asset.label);
        restoredAssets.push({
          ...asset,
          status: 'missing' as const,
          storageBackend: 'missing' as const,
          errorMessage: 'Media file not bundled with project. Use Relink to attach original file.',
        });
      }
    }
  }

  const restored: ProjectDocument = {
    ...validation.migrated,
    assets: restoredAssets,
    updatedAt: new Date().toISOString(),
  };

  await saveProject(restored, true);
  return { project: restored, missingAssets, warnings: [...validation.warnings] };
}

function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export * from './objectUrls';
export * from './opfs';
export * from './indexedDb';
