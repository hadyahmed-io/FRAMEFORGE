const OPFS_ROOT_DIR = 'frameforge_assets';

export async function isOpfsSupported(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      return false;
    }
    const root = await navigator.storage.getDirectory();
    return Boolean(root && typeof root.getDirectoryHandle === 'function');
  } catch {
    return false;
  }
}

async function getAssetsDirectory(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
}

export async function opfsWriteBlob(storageKey: string, blob: Blob): Promise<void> {
  const dir = await getAssetsDirectory();
  const safeName = storageKey.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileHandle = await dir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    await writable.abort().catch(() => {});
    throw err;
  }
}

export async function opfsReadBlob(storageKey: string): Promise<File | null> {
  try {
    const dir = await getAssetsDirectory();
    const safeName = storageKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileHandle = await dir.getFileHandle(safeName);
    return await fileHandle.getFile();
  } catch {
    return null;
  }
}

export async function opfsDeleteBlob(storageKey: string): Promise<void> {
  try {
    const dir = await getAssetsDirectory();
    const safeName = storageKey.replace(/[^a-zA-Z0-9._-]/g, '_');
    await dir.removeEntry(safeName);
  } catch {
    // Ignore missing entry
  }
}

export interface StorageQuotaInfo {
  readonly quotaBytes: number | null;
  readonly usageBytes: number | null;
  readonly percentUsed: number | null;
  readonly opfsSupported: boolean;
}

export async function getStorageQuotaInfo(): Promise<StorageQuotaInfo> {
  const opfsSupported = await isOpfsSupported();
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const quotaBytes = typeof est.quota === 'number' ? est.quota : null;
      const usageBytes = typeof est.usage === 'number' ? est.usage : null;
      const percentUsed =
        quotaBytes && usageBytes !== null && quotaBytes > 0
          ? Math.min(100, (usageBytes / quotaBytes) * 100)
          : null;
      return { quotaBytes, usageBytes, percentUsed, opfsSupported };
    }
  } catch {
    // Ignore estimation failure
  }
  return { quotaBytes: null, usageBytes: null, percentUsed: null, opfsSupported };
}
