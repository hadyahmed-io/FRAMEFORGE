import type { ProjectDocument, ProjectSummary, ThumbnailStrip, WaveformData } from '@shared/types';
import { toProjectSummary, validateAndMigrateProject } from '@core/project';

const DB_NAME = 'frameforge-db';
const DB_VERSION = 1;

const STORE_PROJECTS = 'projects';
const STORE_BACKUPS = 'backups';
const STORE_BLOBS = 'asset_blobs';
const STORE_WAVEFORMS = 'waveforms';
const STORE_THUMBNAILS = 'thumbnails';

export interface ProjectBackupEntry {
  readonly id: string;
  readonly projectId: string;
  readonly savedAt: string;
  readonly project: ProjectDocument;
}

interface AssetBlobRecord {
  readonly key: string;
  readonly projectId: string;
  readonly assetId: string;
  readonly blob: Blob;
  readonly updatedAt: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function resetIndexedDbConnectionForTests(): void {
  dbPromise = null;
}

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        const store = db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const store = db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WAVEFORMS)) {
        db.createObjectStore(STORE_WAVEFORMS, { keyPath: 'assetId' });
      }
      if (!db.objectStoreNames.contains(STORE_THUMBNAILS)) {
        db.createObjectStore(STORE_THUMBNAILS, { keyPath: 'assetId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open FRAMEFORGE IndexedDB.'));
    };
  });
  return dbPromise;
}

function txRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
  });
}

export async function idbSaveProject(project: ProjectDocument): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  tx.objectStore(STORE_PROJECTS).put({
    ...project,
    updatedAt: new Date().toISOString(),
  });
  await waitTx(tx);
}

export async function idbLoadProject(projectId: string): Promise<ProjectDocument | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const raw = await txRequest<unknown>(tx.objectStore(STORE_PROJECTS).get(projectId));
  if (!raw) return null;
  const validated = validateAndMigrateProject(raw);
  if (!validated.valid || !validated.migrated) {
    throw new Error(`Project "${projectId}" failed validation: ${validated.errors.join(' ')}`);
  }
  return validated.migrated;
}

export async function idbListProjectSummaries(): Promise<ProjectSummary[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const all = await txRequest<unknown[]>(tx.objectStore(STORE_PROJECTS).getAll());
  const summaries: ProjectSummary[] = [];
  for (const raw of all) {
    const res = validateAndMigrateProject(raw);
    if (res.valid && res.migrated) {
      summaries.push(toProjectSummary(res.migrated));
    }
  }
  return summaries.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export async function idbDeleteProject(projectId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROJECTS, STORE_BACKUPS, STORE_BLOBS], 'readwrite');
  tx.objectStore(STORE_PROJECTS).delete(projectId);

  const backupIndex = tx.objectStore(STORE_BACKUPS).index('projectId');
  const backupKeys = await txRequest<IDBValidKey[]>(backupIndex.getAllKeys(projectId));
  for (const key of backupKeys) {
    tx.objectStore(STORE_BACKUPS).delete(key);
  }

  const blobIndex = tx.objectStore(STORE_BLOBS).index('projectId');
  const blobKeys = await txRequest<IDBValidKey[]>(blobIndex.getAllKeys(projectId));
  for (const key of blobKeys) {
    tx.objectStore(STORE_BLOBS).delete(key);
  }

  await waitTx(tx);
}

export async function idbSaveBackup(project: ProjectDocument, maxBackupsPerProject = 5): Promise<void> {
  const db = await openDatabase();
  const entry: ProjectBackupEntry = {
    id: `${project.id}_${Date.now()}`,
    projectId: project.id,
    savedAt: new Date().toISOString(),
    project,
  };
  const tx = db.transaction(STORE_BACKUPS, 'readwrite');
  const store = tx.objectStore(STORE_BACKUPS);
  store.put(entry);

  const existing = await txRequest<ProjectBackupEntry[]>(store.index('projectId').getAll(project.id));
  if (existing.length > maxBackupsPerProject) {
    const sorted = existing.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
    for (const stale of sorted.slice(maxBackupsPerProject)) {
      store.delete(stale.id);
    }
  }
  await waitTx(tx);
}

export async function idbListBackups(projectId: string): Promise<ProjectBackupEntry[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BACKUPS, 'readonly');
  const entries = await txRequest<ProjectBackupEntry[]>(
    tx.objectStore(STORE_BACKUPS).index('projectId').getAll(projectId)
  );
  return entries.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
}

export async function idbPutBlob(projectId: string, assetId: string, blob: Blob): Promise<string> {
  const key = `${projectId}/${assetId}`;
  const db = await openDatabase();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  const rec: AssetBlobRecord = {
    key,
    projectId,
    assetId,
    blob,
    updatedAt: new Date().toISOString(),
  };
  tx.objectStore(STORE_BLOBS).put(rec);
  await waitTx(tx);
  return key;
}

export async function idbGetBlob(key: string): Promise<Blob | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BLOBS, 'readonly');
  const rec = await txRequest<AssetBlobRecord | undefined>(tx.objectStore(STORE_BLOBS).get(key));
  return rec?.blob ?? null;
}

export async function idbDeleteBlob(key: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_BLOBS, 'readwrite');
  tx.objectStore(STORE_BLOBS).delete(key);
  await waitTx(tx);
}

export async function idbSaveWaveform(waveform: WaveformData): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_WAVEFORMS, 'readwrite');
  tx.objectStore(STORE_WAVEFORMS).put(waveform);
  await waitTx(tx);
}

export async function idbLoadWaveform(assetId: string): Promise<WaveformData | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_WAVEFORMS, 'readonly');
  const res = await txRequest<WaveformData | undefined>(tx.objectStore(STORE_WAVEFORMS).get(assetId));
  return res ?? null;
}

export async function idbSaveThumbnailStrip(strip: ThumbnailStrip): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_THUMBNAILS, 'readwrite');
  tx.objectStore(STORE_THUMBNAILS).put(strip);
  await waitTx(tx);
}

export async function idbLoadThumbnailStrip(assetId: string): Promise<ThumbnailStrip | null> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_THUMBNAILS, 'readonly');
  const res = await txRequest<ThumbnailStrip | undefined>(tx.objectStore(STORE_THUMBNAILS).get(assetId));
  return res ?? null;
}
