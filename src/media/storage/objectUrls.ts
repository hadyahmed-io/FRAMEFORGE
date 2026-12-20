interface ManagedUrlEntry {
  readonly url: string;
  refCount: number;
}

/**
 * Reference-counted ObjectURL lifecycle manager.
 * Prevents retaining object URLs indefinitely and ensures deterministic
 * revocation on asset removal, project close, or page teardown.
 */
export class ObjectUrlManager {
  private readonly entries = new Map<string, ManagedUrlEntry>();

  acquire(key: string, blob: Blob): string {
    const existing = this.entries.get(key);
    if (existing) {
      existing.refCount += 1;
      return existing.url;
    }
    const url = URL.createObjectURL(blob);
    this.entries.set(key, { url, refCount: 1 });
    return url;
  }

  getExisting(key: string): string | null {
    return this.entries.get(key)?.url ?? null;
  }

  release(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    existing.refCount -= 1;
    if (existing.refCount <= 0) {
      URL.revokeObjectURL(existing.url);
      this.entries.delete(key);
    }
  }

  revokeKey(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    URL.revokeObjectURL(existing.url);
    this.entries.delete(key);
  }

  revokeAll(): void {
    for (const entry of this.entries.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.entries.clear();
  }

  get activeCount(): number {
    return this.entries.size;
  }
}

export const globalObjectUrlManager = new ObjectUrlManager();
