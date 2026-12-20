import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Architecture Boundaries', () => {
  it('enforces zero React, Zustand, or UI imports in src/core and src/media', () => {
    const coreFiles = collectTsFiles(path.resolve(process.cwd(), 'src/core'));
    const mediaFiles = collectTsFiles(path.resolve(process.cwd(), 'src/media'));
    const forbidden = [
      /from\s+['"]react['"]/,
      /from\s+['"]react-dom/,
      /from\s+['"]zustand/,
      /from\s+['"]@features\//,
      /from\s+['"]@components\//,
      /from\s+['"]@stores\//,
    ];

    const violations: string[] = [];
    for (const file of [...coreFiles, ...mediaFiles]) {
      const content = fs.readFileSync(file, 'utf8');
      for (const rule of forbidden) {
        if (rule.test(content)) {
          violations.push(`${path.relative(process.cwd(), file)} matched ${rule}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
