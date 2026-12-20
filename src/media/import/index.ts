import type { MediaAsset } from '@shared/types';
import { createId } from '@shared/utils';
import { extractMediaMetadata } from '../container';
import { deleteAssetBlob, storeAssetBlob } from '../storage';
import { loadOrGenerateThumbnails } from '../thumbnails';
import { generateWaveformForBlob } from '../waveform';

export interface ImportAssetOptions {
  readonly projectId: string;
  readonly file: File | Blob;
  readonly fileName?: string;
  readonly label?: string;
  readonly isDemoAsset?: boolean;
}

/**
 * Full safe media import pipeline:
 * 1. Magic-byte validation + security checks
 * 2. Container demuxing & metadata extraction (Mediabunny + fallback)
 * 3. Persistent local storage (OPFS preferred, IndexedDB fallback)
 * 4. Thumbnail strip generation (video/image) & Waveform peak pyramid (audio/video)
 */
export async function importMediaAsset(options: ImportAssetOptions): Promise<MediaAsset> {
  const fileName = options.fileName ?? (options.file instanceof File ? options.file.name : 'media_asset');
  const assetId = createId('ast');

  // 1 & 2. Security validation + real container metadata
  const extracted = await extractMediaMetadata(options.file, fileName);

  // 3. Persist binary payload locally
  const stored = await storeAssetBlob(options.projectId, assetId, options.file);

  // 4. Generate thumbnails and waveforms
  let posterDataUrl: string | null = null;
  let hasWaveform = false;

  if (extracted.category === 'video' || extracted.category === 'image') {
    const thumbRes = await loadOrGenerateThumbnails({
      assetId,
      blob: options.file,
      category: extracted.category,
      durationUs: extracted.metadata.durationUs,
    }).catch(() => ({ posterDataUrl: null, strip: null }));
    posterDataUrl = thumbRes.posterDataUrl;
  }

  if (extracted.metadata.hasAudio || extracted.category === 'audio') {
    const wf = await generateWaveformForBlob(assetId, options.file).catch(() => null);
    hasWaveform = wf !== null;
  }

  const label = options.label?.trim() || stripExtension(fileName);

  return {
    id: assetId,
    projectId: options.projectId,
    label,
    category: extracted.category,
    status: 'ready',
    storageBackend: stored.backend,
    storageKey: stored.storageKey,
    isDemoAsset: Boolean(options.isDemoAsset),
    importedAt: new Date().toISOString(),
    metadata: extracted.metadata,
    posterDataUrl,
    posterTimeUs: 0,
    hasWaveform,
    errorMessage: null,
  };
}

/**
 * Relinks a missing media asset to a user-provided replacement file while keeping
 * the same asset ID so all timeline clips stay intact.
 */
export async function relinkMediaAsset(
  existing: MediaAsset,
  file: File
): Promise<MediaAsset> {
  const extracted = await extractMediaMetadata(file, file.name);
  if (existing.storageKey && existing.storageBackend !== 'missing') {
    await deleteAssetBlob(existing.storageBackend, existing.storageKey).catch(() => {});
  }
  const stored = await storeAssetBlob(existing.projectId, existing.id, file);

  let posterDataUrl = existing.posterDataUrl;
  if (extracted.category === 'video' || extracted.category === 'image') {
    const thumbRes = await loadOrGenerateThumbnails({
      assetId: existing.id,
      blob: file,
      category: extracted.category,
      durationUs: extracted.metadata.durationUs,
    }).catch(() => ({ posterDataUrl: null, strip: null }));
    posterDataUrl = thumbRes.posterDataUrl;
  }

  let hasWaveform = existing.hasWaveform;
  if (extracted.metadata.hasAudio || extracted.category === 'audio') {
    const wf = await generateWaveformForBlob(existing.id, file).catch(() => null);
    hasWaveform = wf !== null;
  }

  return {
    ...existing,
    status: 'ready',
    storageBackend: stored.backend,
    storageKey: stored.storageKey,
    metadata: extracted.metadata,
    posterDataUrl,
    hasWaveform,
    errorMessage: null,
  };
}

function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx > 0 ? fileName.slice(0, idx) : fileName;
}
