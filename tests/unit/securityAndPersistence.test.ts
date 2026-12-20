import { describe, expect, it } from 'vitest';
import { createEmptyProject, validateAndMigrateProject } from '@core/project';
import { validateMediaFileSignature } from '@media/container';
import { synthesizeAmbientScoreWav } from '@media/demo/demoProjectGenerator';
import {
  deleteProject,
  exportProjectPackage,
  importProjectFromJson,
  listProjectBackups,
  loadProject,
  saveProject,
} from '@media/storage';

describe('Media Security & Project Persistence', () => {
  it('blocks SVG, HTML, and script payloads even when renamed to .png or .mp4', async () => {
    const fakeSvg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], {
      type: 'image/png',
    });
    const res1 = await validateMediaFileSignature(fakeSvg, 'innocent.png');
    expect(res1.safe).toBe(false);

    const fakeHtml = new Blob(['<!DOCTYPE html><html><body>xss</body></html>'], { type: 'video/mp4' });
    const res2 = await validateMediaFileSignature(fakeHtml, 'clip.mp4');
    expect(res2.safe).toBe(false);
  });

  it('accepts genuine PNG and WAV binary signatures', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pngRes = await validateMediaFileSignature(new Blob([pngBytes], { type: 'image/png' }), 'frame.png');
    expect(pngRes.safe).toBe(true);
    expect(pngRes.category).toBe('image');

    const wav = synthesizeAmbientScoreWav(0.2, 48000);
    const wavRes = await validateMediaFileSignature(wav, 'score.wav');
    expect(wavRes.safe).toBe(true);
    expect(wavRes.category).toBe('audio');
  });

  it('rejects corrupt or incompatible project schemas with clear diagnostics', () => {
    expect(validateAndMigrateProject(null).valid).toBe(false);
    expect(validateAndMigrateProject({ format: 'UNKNOWN', version: 1 }).valid).toBe(false);
    expect(validateAndMigrateProject({ format: 'FRAMEFORGE', version: 999 }).valid).toBe(false);
  });

  it('persists, reloads, backs up, exports portable packages, and imports projects in IndexedDB', async () => {
    const project = createEmptyProject({ name: 'Persistence Check' });
    await saveProject(project, true);

    const reloaded = await loadProject(project.id);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.name).toBe('Persistence Check');

    const backups = await listProjectBackups(project.id);
    expect(backups.length).toBeGreaterThanOrEqual(1);

    const pkg = await exportProjectPackage(project, { includeMedia: true });
    const imported = await importProjectFromJson(pkg.json);
    expect(imported.project.id).toBe(project.id);

    await deleteProject(project.id);
    const afterDel = await loadProject(project.id);
    expect(afterDel).toBeNull();
  });
});
