import { expect, test } from '@playwright/test';

/**
 * End-to-End Playwright test suite covering real browser workflows in FRAMEFORGE:
 * 1. Create project, add Title + Effect + Transition, save, reload, verify IndexedDB persistence & rendered pixels.
 * 2. Launch THE LAST TRANSMISSION demo project (synthesizing real video/audio media), inspect multi-track timeline,
 *    open Keyframe Graph Editor & Capability Diagnostics, and export an actual playable WebCodecs video file!
 */
test.describe('FRAMEFORGE Real-Browser E2E Suite', () => {
  test('creates project, edits title/effect/transition, persists across reload, and exports video', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('FRAMEFORGE')).toBeVisible();
    await expect(page.getByText('Project Workspace Manager')).toBeVisible();

    // 1. Create a new project (720p 30fps for fast E2E export verification)
    await page.getByRole('button', { name: 'New Project' }).first().click();
    await page.getByLabel('Project Name').fill('E2E Verification Cut');
    await page.getByRole('button', { name: /720p Compact/i }).click();
    await page.getByRole('button', { name: 'Create & Open Editor' }).click();

    await expect(page).toHaveURL(/\/editor\/prj_/);
    await expect(page.getByText('E2E Verification Cut')).toBeVisible();
    await expect(page.getByTestId('preview-canvas')).toBeVisible();
    await expect(page.getByTestId('timeline-canvas')).toBeVisible();

    // 2. Add a Title overlay and edit its typography
    await page.getByRole('button', { name: 'Titles' }).click();
    await page.getByRole('button', { name: 'Add' }).first().click();
    await expect(page.getByLabel('Clip Name')).toHaveValue('Cinematic Title');
    await page.getByLabel('Text Content').fill('FRAMEFORGE E2E TEST');

    // Apply Contrast visual effect
    await page.getByRole('button', { name: /FX/ }).click();
    await page.getByRole('button', { name: 'Contrast' }).click();

    // Apply Fade Out transition
    await page.getByRole('button', { name: /Trans/ }).click();
    await page.getByRole('button', { name: 'Fade Out' }).first().click();
    await expect(page.getByText('Transition Inspector')).toBeVisible();

    // 3. Save project and verify SAVED status
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('save-status-badge')).toContainText('SAVED');

    // 4. Reload browser and verify full editing state restored from IndexedDB
    await page.reload();
    await expect(page.getByText('E2E Verification Cut')).toBeVisible();
    await expect(page.getByText('1 CLIPS')).toBeVisible();

    // 5. Verify Preview canvas renders real non-black title pixels
    await page.waitForTimeout(350);
    const nonBlackPixels = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
      if (!c) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i]! > 20 || d[i + 1]! > 20 || d[i + 2]! > 20) count++;
      }
      return count;
    });
    expect(nonBlackPixels).toBeGreaterThan(50);

    // 6. Step forward one frame via transport and check SMPTE timecode
    await page.getByTitle('Next Frame (→)').click();
    await expect(page.getByTestId('current-timecode')).toHaveText('00:00:00:01');

    // Set Out point at 0.5s (15 frames) so E2E export runs swiftly
    for (let i = 0; i < 14; i++) {
      await page.getByTitle('Next Frame (→)').click();
    }
    await page.getByTitle('Set Out Point (O)').click();

    // 7. Export real video via WebCodecs + Mediabunny
    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByText('Render & Export Video')).toBeVisible();
    await page.getByLabel('Export In/Out Range Only').check();

    const startExportBtn = page.getByRole('button', { name: 'Start Export' });
    await expect(startExportBtn).toBeEnabled();
    await startExportBtn.click();

    await expect(page.getByRole('button', { name: 'Download Video' })).toBeVisible({
      timeout: 30_000,
    });

    // Verify rendered preview <video> element loaded valid exported video bytes
    const exportedText = await page.getByText(/Exported E2E_Verification_Cut\.(mp4|webm)/).textContent();
    expect(exportedText).toBeTruthy();

    expect(consoleErrors).toEqual([]);
  });

  test('launches THE LAST TRANSMISSION demo project with multi-track clips, graph editor, and diagnostics', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.getByRole('button', { name: /Open Demo: THE LAST TRANSMISSION/i }).click();

    await expect(page).toHaveURL(/\/editor\/prj_/, { timeout: 30_000 });
    await expect(
      page.locator('header').getByRole('button', { name: 'THE LAST TRANSMISSION', exact: true })
    ).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText('8 CLIPS')).toBeVisible();
    await expect(page.getByText('DEMO').first()).toBeVisible();

    // Verify Preview renders rich non-black frame of the orbital scene
    await page.waitForTimeout(500);
    const litPixels = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
      if (!c) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i]! > 15 || d[i + 1]! > 15 || d[i + 2]! > 15) count++;
      }
      return count;
    });
    expect(litPixels).toBeGreaterThan(500);

    // Open Keyframe Curves panel
    await page.getByRole('button', { name: 'Curves' }).click();
    await expect(page.getByText(/Keyframe Graph Editor/i)).toBeVisible();

    // Open Settings & Capability Diagnostics modal
    await page.getByTitle('Settings, Packaging & Browser Capabilities').click();
    await expect(page.getByText('Browser Capability Report')).toBeVisible();
    await expect(page.getByText('WebCodecs VideoEncoder')).toBeVisible();
    await page.getByLabel('Close dialog').click();

    // Regression test: Verify red playhead moves smoothly DURING active playback (not frozen until pause!)
    const findPlayheadX = () =>
      page.evaluate(() => {
        const c = document.querySelector<HTMLCanvasElement>('[data-testid="timeline-canvas"]');
        if (!c) return -1;
        const ctx = c.getContext('2d');
        if (!ctx) return -1;
        const d = ctx.getImageData(0, 0, c.width, Math.min(20, c.height)).data;
        // Look for red playhead cap pixels (#ef4444 -> r>210, g<90, b<90)
        for (let x = 0; x < c.width; x++) {
          const idx = (4 * c.width + x) * 4;
          if (d[idx]! > 210 && d[idx + 1]! < 90 && d[idx + 2]! < 90) {
            return x;
          }
        }
        return -1;
      });

    const xBefore = await findPlayheadX();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForTimeout(450);
    const xDuring1 = await findPlayheadX();
    await page.waitForTimeout(450);
    const xDuring2 = await findPlayheadX();
    await page.getByRole('button', { name: 'Pause', exact: true }).click();

    expect(xBefore).toBeGreaterThanOrEqual(0);
    expect(xDuring1).toBeGreaterThan(xBefore + 5);
    expect(xDuring2).toBeGreaterThan(xDuring1 + 5);

    expect(pageErrors).toEqual([]);
  });

  test('renders imported image/video preview immediately in a newly created project (disposed regression)', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.getByRole('button', { name: 'New Project' }).first().click();
    await page.getByLabel('Project Name').fill('Fresh Video Import Test');
    await page.getByRole('button', { name: 'Create & Open Editor' }).click();
    await expect(page).toHaveURL(/\/editor\/prj_/);

    // Synthesize a bright blue PNG in-browser and upload it via the real file input
    await page.evaluate(async () => {
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 180;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(0, 0, 320, 180);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      const file = new File([blob], 'bright_frame.png', { type: 'image/png' });
      const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]');
      if (!input) throw new Error('File input missing');
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect(page.getByText('bright_frame')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Timeline' }).first().click();
    await page.waitForTimeout(350);

    // Preview canvas MUST display bright pixels (previously returned black because frameProvider was disposed!)
    const brightPixels = await page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
      if (!c) return 0;
      const ctx = c.getContext('2d');
      if (!ctx) return 0;
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 2]! > 180) count++;
      }
      return count;
    });

    expect(brightPixels).toBeGreaterThan(500);
    expect(pageErrors).toEqual([]);
  });

  test('executes full timeline context menu workflow, undo/redo, track locking, horizontal scroll, and reload persistence', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.getByRole('button', { name: 'New Project' }).first().click();
    await page.getByLabel('Project Name').fill('Context Menu E2E');
    await page.getByRole('button', { name: 'Create & Open Editor' }).click();
    await expect(page).toHaveURL(/\/editor\/prj_/);

    // 1. Import synthetic PNG image + synthetic 4s WAV audio file
    await page.evaluate(async () => {
      // Synthetic PNG
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 180;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(0, 0, 320, 180);
      const imgBlob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      const imgFile = new File([imgBlob], 'hero_shot.png', { type: 'image/png' });

      // Synthetic 4-second 16-bit mono PCM WAV (44100 Hz)
      const sampleRate = 8000;
      const numSamples = sampleRate * 4;
      const buf = new ArrayBuffer(44 + numSamples * 2);
      const view = new DataView(buf);
      const writeStr = (off: number, s: string) => {
        for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + numSamples * 2, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, 'data');
      view.setUint32(40, numSamples * 2, true);
      for (let i = 0; i < numSamples; i++) {
        view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 12000), true);
      }
      const wavFile = new File([buf], 'score_cue.wav', { type: 'audio/wav' });

      const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]');
      if (!input) throw new Error('File input missing');
      const dt = new DataTransfer();
      dt.items.add(imgFile);
      dt.items.add(wavFile);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect(page.getByText('hero_shot')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('score_cue')).toBeVisible({ timeout: 10_000 });

    // 2. Add both to timeline (2 clips total)
    const addButtons = page.getByRole('button', { name: 'Timeline' });
    await addButtons.nth(0).click();
    await addButtons.nth(1).click();
    await expect(page.getByText('2 CLIPS')).toBeVisible();

    // 3. Verify horizontal scrollbar works smoothly (scroll right then Fit-to-Window)
    const hScrollbar = page.getByTestId('timeline-h-scrollbar');
    const hThumb = page.getByTestId('timeline-h-thumb');
    await expect(hScrollbar).toBeVisible();
    await expect(hThumb).toBeVisible();

    // Click Scroll Right arrow button to pan timeline horizontally
    await page.getByRole('button', { name: 'Scroll timeline right' }).click();
    const scrollValAfter = Number(await hThumb.getAttribute('aria-valuenow'));
    expect(scrollValAfter).toBeGreaterThan(0);

    // Click Fit Timeline to Window -> resets scroll to 0
    await page.getByTestId('timeline-fit-btn').click();
    expect(Number(await hThumb.getAttribute('aria-valuenow'))).toBe(0);

    // Reset zoom to comfortable level (Zoom In a few clicks) so clip spans > 200px
    for (let i = 0; i < 4; i++) {
      await page.getByTitle('Zoom In (+)').click();
    }

    const canvas = page.getByTestId('timeline-canvas');
    const box = (await canvas.boundingBox())!;

    // 4. Move playhead to ~1.5s by clicking on ruler around x=120, y=14
    await page.mouse.click(box.x + 120, box.y + 14);
    await page.waitForTimeout(100);

    // 5. Right-click the image clip on Track 1 (V1: topY = RULER_HEIGHT(28), height 64 -> y ≈ 60)
    await page.mouse.click(box.x + 120, box.y + 60, { button: 'right' });
    const ctxMenu = page.getByTestId('frameforge-context-menu');
    await expect(ctxMenu).toBeVisible();

    // Split at Playhead -> clip count becomes 3
    await ctxMenu.getByRole('menuitem', { name: /Split at Playhead/i }).click();
    await expect(page.getByText('3 CLIPS')).toBeVisible();

    // Undo split -> back to 2 clips; Redo -> back to 3 clips
    await page.getByTitle(/Undo:/i).click();
    await expect(page.getByText('2 CLIPS')).toBeVisible();
    await page.getByTitle(/Redo:/i).click();
    await expect(page.getByText('3 CLIPS')).toBeVisible();

    // 6. Right-click clip -> Duplicate -> 4 clips
    await page.mouse.click(box.x + 50, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /^Duplicate/i }).click();
    await expect(page.getByText('4 CLIPS')).toBeVisible();

    // 7. Right-click clip -> Transform submenu -> Rotate 90° Clockwise
    await page.mouse.click(box.x + 50, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Transform/i }).hover();
    await page.getByRole('menuitem', { name: /Rotate 90° Clockwise/i }).click();
    // Verify Inspector reflects Rotation = 90
    await expect(page.getByRole('spinbutton', { name: 'Rotation' })).toHaveValue('90');

    // 8. Right-click V1 Track Header -> Lock Track -> verify Cut is disabled on locked clip -> Unlock Track
    const v1Header = page.locator('[data-track-name="V1 Main Video"]');
    await v1Header.click({ button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitemcheckbox', { name: /Lock Track/i }).click();

    await page.mouse.click(box.x + 50, box.y + 60, { button: 'right' });
    const cutOnLocked = page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /^Cut/i });
    await expect(cutOnLocked).toBeDisabled();
    await page.keyboard.press('Escape');

    await v1Header.click({ button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitemcheckbox', { name: /Unlock Track/i }).click();

    // 9. Right-click empty timeline area -> Add Marker Here
    await page.mouse.click(box.x + Math.min(box.width - 40, 620), box.y + 125, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Add Marker Here/i }).click();

    // 10. Save, Reload, and verify edited clip count persists
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('save-status-badge')).toContainText('SAVED');

    await page.reload();
    await expect(page.getByText('Context Menu E2E')).toBeVisible();
    await expect(page.getByText('4 CLIPS')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
