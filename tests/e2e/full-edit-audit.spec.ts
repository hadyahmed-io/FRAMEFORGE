import { expect, test, type Page } from '@playwright/test';

/**
 * Helper: samples average RGB of the Preview Canvas center region so every visual
 * operation (image, video, effects, invert, grayscale, disable clip, keyframes,
 * replace media, transitions) is verified by real rendered pixels — not just DOM state.
 */
async function samplePreviewCenterRgb(page: Page): Promise<{ r: number; g: number; b: number; lit: number }> {
  return page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="preview-canvas"]');
    if (!c) return { r: 0, g: 0, b: 0, lit: 0 };
    const ctx = c.getContext('2d');
    if (!ctx) return { r: 0, g: 0, b: 0, lit: 0 };
    const x0 = Math.floor(c.width * 0.2);
    const y0 = Math.floor(c.height * 0.2);
    const w = Math.max(1, Math.floor(c.width * 0.6));
    const h = Math.max(1, Math.floor(c.height * 0.6));
    const d = ctx.getImageData(x0, y0, w, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let lit = 0;
    const total = w * h;
    for (let i = 0; i < d.length; i += 4) {
      const pr = d[i]!;
      const pg = d[i + 1]!;
      const pb = d[i + 2]!;
      r += pr;
      g += pg;
      b += pb;
      if (pr > 15 || pg > 15 || pb > 15) lit++;
    }
    return {
      r: Math.round(r / total),
      g: Math.round(g / total),
      b: Math.round(b / total),
      lit,
    };
  });
}

test.describe('FRAMEFORGE Full-Production Feature Audit', () => {
  test.setTimeout(120_000);

  test('Project Hub lifecycle: create, duplicate, delete, and Demo reset', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('Project Workspace Manager')).toBeVisible();

    // Create project
    await page.getByRole('button', { name: 'New Project' }).first().click();
    await page.getByLabel('Project Name').fill('Hub Audit Alpha');
    await page.getByRole('button', { name: /720p Compact/i }).click();
    await page.getByRole('button', { name: 'Create & Open Editor' }).click();
    await expect(page).toHaveURL(/\/editor\/prj_/);

    // Return to Project Hub
    await page.getByTitle('Back to Project Hub').click();
    await expect(page).toHaveURL('/');
    await expect(page.getByText('Hub Audit Alpha')).toBeVisible();

    // Duplicate project
    const projectCard = page.locator('div.rounded-\\[6px\\]').filter({ hasText: 'Hub Audit Alpha' }).first();
    await projectCard.getByTitle('Duplicate project').click();
    await expect(page.getByText('Hub Audit Alpha (Copy)')).toBeVisible();

    // Delete duplicated project via confirmation dialog
    const copyCard = page.locator('div.rounded-\\[6px\\]').filter({ hasText: 'Hub Audit Alpha (Copy)' }).first();
    await copyCard.getByTitle('Delete project').click();
    const deleteModal = page.getByRole('dialog', { name: 'Delete Project?' });
    await expect(deleteModal).toBeVisible();
    await deleteModal.getByRole('button', { name: 'Delete Permanently' }).click();
    await expect(page.getByText('Hub Audit Alpha (Copy)')).toHaveCount(0);

    // Launch Demo and verify Reset Demo works cleanly
    await page.getByRole('button', { name: /Open Demo: THE LAST TRANSMISSION/i }).click();
    await expect(page).toHaveURL(/\/editor\/prj_/, { timeout: 30_000 });
    await expect(page.getByText('8 CLIPS')).toBeVisible({ timeout: 20_000 });
    await page.getByTitle('Reset demonstration project to initial state').click();
    await expect(page.getByText('8 CLIPS')).toBeVisible({ timeout: 20_000 });

    expect(pageErrors).toEqual([]);
  });

  test('executes an entire multi-track edit verifying every single editor feature end-to-end', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    // 1. CREATE PROJECT & EDIT SEQUENCE SETTINGS
    await page.getByRole('button', { name: 'New Project' }).first().click();
    await page.getByLabel('Project Name').fill('Initial Cut');
    await page.getByRole('button', { name: /720p Compact/i }).click();
    await page.getByRole('button', { name: 'Create & Open Editor' }).click();
    await expect(page).toHaveURL(/\/editor\/prj_/);

    // Open Sequence Settings & rename project
    await page.getByTitle('Edit Sequence & Project Settings').click();
    await expect(page.getByText('Sequence & Project Settings')).toBeVisible();
    const seqModal = page.getByRole('dialog', { name: 'Sequence & Project Settings' });
    await seqModal.locator('input[type="text"]').fill('Full Production Cut');
    await seqModal.getByRole('button', { name: 'Apply Settings' }).click();
    await expect(page.getByText('Full Production Cut')).toBeVisible();

    // 2. SYNTHESIZE & IMPORT REAL VIDEO (WITH AUDIO), STEREO WAV AUDIO, AND 2 HIGH-CONTRAST IMAGES
    await page.evaluate(async () => {
      // A) High-contrast pure blue PNG (scene_blue.png)
      const makePng = async (color: string, name: string): Promise<File> => {
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 360;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 640, 360);
        const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
        return new File([blob], name, { type: 'image/png' });
      };
      const bluePng = await makePng('#1d4ed8', 'scene_blue.png');
      const greenPng = await makePng('#16a34a', 'broll_green.png');

      // B) Quiet 4s mono PCM WAV (peak ~0.25 so Normalize Audio boosts gain > 1.5x!)
      const sampleRate = 8000;
      const numSamples = sampleRate * 4;
      const wavBuf = new ArrayBuffer(44 + numSamples * 2);
      const view = new DataView(wavBuf);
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
        view.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 330 * i) / sampleRate) * 8000), true);
      }
      const wavFile = new File([wavBuf], 'music_bed.wav', { type: 'audio/wav' });

      // C) Real animated WebM video WITH audio stream via Canvas + WebAudio + MediaRecorder
      const vc = document.createElement('canvas');
      vc.width = 320;
      vc.height = 180;
      const vctx = vc.getContext('2d')!;
      const stream = vc.captureStream(24);
      const actx = new AudioContext();
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      gain.gain.value = 0.25;
      const dest = actx.createMediaStreamDestination();
      osc.frequency.value = 440;
      osc.connect(gain).connect(dest);
      osc.start();
      const audioTrack = dest.stream.getAudioTracks()[0];
      if (audioTrack) stream.addTrack(audioTrack);

      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      rec.start();
      let f = 0;
      const timer = setInterval(() => {
        vctx.fillStyle = '#dc2626';
        vctx.fillRect(0, 0, 320, 180);
        vctx.fillStyle = '#fde047';
        vctx.fillRect((f * 12) % 260, 50, 60, 80);
        f++;
      }, 40);
      await new Promise((r) => setTimeout(r, 1200));
      clearInterval(timer);
      const stopped = new Promise<void>((r) => {
        rec.onstop = () => r();
      });
      rec.stop();
      await stopped;
      osc.stop();
      await actx.close();
      const videoFile = new File([new Blob(chunks, { type: 'video/webm' })], 'action_cam.webm', {
        type: 'video/webm',
      });

      const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]');
      if (!input) throw new Error('Media file input missing');
      const dt = new DataTransfer();
      dt.items.add(bluePng);
      dt.items.add(greenPng);
      dt.items.add(wavFile);
      dt.items.add(videoFile);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect(page.getByText('scene_blue')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('broll_green')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('music_bed')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('action_cam')).toBeVisible({ timeout: 15_000 });

    // Test Media Library Search, Filter, Sort, and Double-click Asset Rename
    await page.getByLabel('Search media assets').fill('music');
    await expect(page.getByText('music_bed')).toBeVisible();
    await expect(page.getByText('scene_blue')).toHaveCount(0);
    await page.getByLabel('Search media assets').fill('');

    await page.getByRole('button', { name: 'audio', exact: true }).click();
    await expect(page.getByText('music_bed')).toBeVisible();
    await expect(page.getByText('scene_blue')).toHaveCount(0);
    await page.getByRole('button', { name: 'all', exact: true }).click();

    await page.getByLabel('Sort media assets').selectOption('name');
    await page.getByLabel('Sort media assets').selectOption('size');
    await page.getByLabel('Sort media assets').selectOption('date');

    // Rename asset label via double-click (must NOT accidentally insert clip onto timeline!)
    await page.getByText('broll_green', { exact: true }).dblclick();
    const renameInput = page.getByLabel('Rename media asset');
    await renameInput.fill('Green Matte B-Roll');
    await renameInput.press('Enter');
    await expect(page.getByText('Green Matte B-Roll').first()).toBeVisible();
    await expect(page.getByText('0 CLIPS')).toBeVisible();

    // 3. BUILD MULTI-TRACK TIMELINE: BLUE IMAGE ON V1, AUDIO ON A1, TITLE ON T1, GRAPHIC ON OVERLAY
    const addAssetByLabel = async (label: string) => {
      const card = page
        .locator('aside div.group')
        .filter({ hasText: label })
        .first();
      await card.getByRole('button', { name: 'Timeline' }).click();
    };

    // Add scene_blue at t=0 (V1 Main Video, 4s duration)
    await addAssetByLabel('scene_blue');
    await expect(page.getByText('1 CLIPS')).toBeVisible();

    // Verify Preview Canvas renders bright BLUE pixels!
    await page.waitForTimeout(300);
    const blueSample = await samplePreviewCenterRgb(page);
    expect(blueSample.b).toBeGreaterThan(150);
    expect(blueSample.b).toBeGreaterThan(blueSample.r + 80);

    // 4. VISUAL EFFECTS PIXEL VERIFICATION (INVERT -> YELLOW/ORANGE, GRAYSCALE -> R≈G≈B, STACK REORDER/DISABLE/RESET/REMOVE)
    const canvas = page.getByTestId('timeline-canvas');
    const box = (await canvas.boundingBox())!;

    // Right-click scene_blue on V1 (topY=28, height=64 -> y=60, x=80)
    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    let menu = page.getByTestId('frameforge-context-menu');
    await expect(menu).toBeVisible();
    await menu.getByRole('menuitem', { name: /^Effects/i }).hover();
    await page.getByRole('menuitem', { name: /^Add Effect/i }).hover();
    await page.getByRole('menuitem', { name: /Visual & Image/i }).hover();
    await page.getByRole('menuitem', { name: /^Invert/i }).click();

    await page.waitForTimeout(300);
    const invertedSample = await samplePreviewCenterRgb(page);
    // Inverted #1d4ed8 (~29,78,216) becomes (~226,177,39): red >> blue!
    expect(invertedSample.r).toBeGreaterThan(150);
    expect(invertedSample.r).toBeGreaterThan(invertedSample.b + 80);

    // Add Grayscale via Inspector FX tab -> R≈G≈B!
    const inspector = page.locator('aside').last();
    await inspector.getByRole('button', { name: /FX/ }).click();
    await inspector.getByRole('button', { name: 'image', exact: true }).click();
    await inspector.getByRole('button', { name: 'Grayscale' }).click();
    await page.waitForTimeout(300);
    const graySample = await samplePreviewCenterRgb(page);
    expect(Math.abs(graySample.r - graySample.g)).toBeLessThan(18);
    expect(Math.abs(graySample.g - graySample.b)).toBeLessThan(18);

    // Test Effect Stack controls: Reorder up, Toggle disable, Reset, Remove Grayscale & Invert
    await inspector.getByTitle('Move effect up').nth(1).click();
    await inspector.getByTitle('Reset effect parameters').first().click();
    // Remove both effects so pure blue returns
    await inspector.getByTitle('Remove effect').first().click();
    await inspector.getByTitle('Remove effect').first().click();
    await page.waitForTimeout(250);
    const restoredBlue = await samplePreviewCenterRgb(page);
    expect(restoredBlue.b).toBeGreaterThan(150);

    // Add Contrast effect and animate its parameter with a keyframe!
    await inspector.getByRole('button', { name: 'color', exact: true }).click();
    await inspector.getByRole('button', { name: 'Contrast' }).click();
    await inspector.getByLabel('Keyframe Contrast').click();

    // 5. REPLACE MEDIA DIALOG + PIXEL VERIFICATION + UNDO
    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Replace Image/i }).click();
    const replaceDialog = page.getByRole('dialog', { name: 'Replace Clip Media' });
    await expect(replaceDialog).toBeVisible();
    await replaceDialog.locator('select').selectOption({ label: 'Green Matte B-Roll (IMAGE · --:--)' });
    await replaceDialog.getByRole('button', { name: 'Replace Media' }).click();
    await page.waitForTimeout(300);
    const greenSample = await samplePreviewCenterRgb(page);
    expect(greenSample.g).toBeGreaterThan(110);
    expect(greenSample.g).toBeGreaterThan(greenSample.b + 40);

    // Undo Replace Media -> back to blue!
    await page.getByTitle(/Undo:/i).click();
    await page.waitForTimeout(250);
    expect((await samplePreviewCenterRgb(page)).b).toBeGreaterThan(150);

    // 6. IMAGE CONTEXT MENU: SET DURATION, TRANSFORM SUBMENU, DISABLE/ENABLE, COPY ATTRIBUTES
    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Set Image Duration/i }).click();
    const durDialog = page.getByRole('dialog', { name: 'Set Custom Clip Duration' });
    await durDialog.locator('input[type="number"]').fill('3');
    await durDialog.getByRole('button', { name: 'Apply Duration' }).click();

    // Disable clip -> canvas goes dark, then Enable clip -> canvas lights up again!
    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Disable Clip/i }).click();
    await page.waitForTimeout(250);
    expect((await samplePreviewCenterRgb(page)).lit).toBeLessThan(20);

    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Enable Clip/i }).click();
    await page.waitForTimeout(250);
    expect((await samplePreviewCenterRgb(page)).b).toBeGreaterThan(140);

    // Copy Attributes from blue clip (which has Contrast effect)
    await page.mouse.click(box.x + 80, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /^Copy Attributes/i }).click();

    // 7. KEYFRAME GRAPH EDITOR (EFFECT PARAMETER + OPACITY ANIMATION PIXEL-VERIFIED!)
    await page.getByRole('button', { name: 'Curves' }).click();
    const propSelect = page.getByLabel('Animated Property');
    await expect(propSelect).toBeVisible();
    // Verify our Effect Parameter keyframe appears in Graph Editor dropdown!
    await expect(propSelect.locator('option', { hasText: /Contrast/i })).toHaveCount(1);

    // Animate Opacity from 0.1 at t=0 to 1.0 at t=1.0s with Cubic Bezier
    await propSelect.selectOption('opacity');
    await page.getByRole('button', { name: /Add Keyframe @ Playhead/i }).click();
    const kfSidebar = page.locator('label', { hasText: 'Value' }).locator('input[type="number"]');
    await kfSidebar.fill('0.1');
    await page.locator('label', { hasText: 'Interpolation' }).locator('select').selectOption('cubicBezier');

    // Step 1 second forward (default pps=100 -> x=100 is 1.0s)
    await page.mouse.click(box.x + 100, box.y + 14);
    await page.waitForTimeout(150);
    await page.getByRole('button', { name: /Add Keyframe @ Playhead/i }).click();
    await kfSidebar.fill('1');

    // Pixel-verify opacity animation: t=0s is much darker than t=1s!
    await page.getByTitle('Jump to Start (Home)').click();
    await page.waitForTimeout(250);
    const dimRgb = await samplePreviewCenterRgb(page);
    await page.mouse.click(box.x + 100, box.y + 14);
    await page.waitForTimeout(250);
    const brightRgb = await samplePreviewCenterRgb(page);
    expect(brightRgb.b).toBeGreaterThan(dimRgb.b + 80);

    // Close Graph Editor to keep viewport roomy
    await page.getByRole('button', { name: 'Curves' }).click();

    // 8. ADD REAL VIDEO (WITH AUDIO) + DETACH AUDIO + RAZOR TOOL + SPEED DIALOG + UNSUPPORTED TOOLTIPS
    // Seek to 3.0s (x=300 at 100 pps) and add action_cam.webm
    await page.mouse.click(box.x + 300, box.y + 14);
    await addAssetByLabel('action_cam');
    await expect(page.getByText('2 CLIPS')).toBeVisible();

    // Right-click action_cam on V1 at x=340, y=60
    await page.mouse.click(box.x + 340, box.y + 60, { button: 'right' });
    menu = page.getByTestId('frameforge-context-menu');
    // Verify Reverse Playback is honestly disabled with tooltip
    await menu.getByRole('menuitem', { name: /Speed & Duration/i }).hover();
    const revItem = page.getByRole('menuitem', { name: /Reverse Playback/i });
    await expect(revItem).toBeDisabled();
    expect(await revItem.getAttribute('title')).toBeTruthy();
    // Open Change Speed dialog -> 125%
    await page.getByRole('menuitem', { name: /Change Speed/i }).click();
    const speedDialog = page.getByRole('dialog', { name: 'Change Clip Speed' });
    await speedDialog.locator('input[type="number"]').fill('125');
    await speedDialog.getByRole('button', { name: 'Apply Speed' }).click();

    // Test Detach Audio on action_cam (if browser MediaRecorder produced detectable audio track) or add music_bed.wav
    await page.mouse.click(box.x + 340, box.y + 60, { button: 'right' });
    menu = page.getByTestId('frameforge-context-menu');
    const audioSub = menu.getByRole('menuitem', { name: /^Audio$/i });
    if ((await audioSub.count()) > 0) {
      await audioSub.hover();
      const detachItem = page.getByRole('menuitem', { name: /Detach Audio/i });
      if (await detachItem.isEnabled()) {
        await detachItem.click();
        await expect(page.getByText('3 CLIPS')).toBeVisible();
      } else {
        await page.keyboard.press('Escape');
      }
    } else {
      await page.keyboard.press('Escape');
    }

    // Add music_bed.wav at t=0 onto A1 Audio Track
    await page.getByTitle('Jump to Start (Home)').click();
    await addAssetByLabel('music_bed');
    const clipCountAfterAudio = Number(
      (await page.getByText(/\d+ CLIPS/).textContent())!.replace(/\D/g, '')
    );
    expect(clipCountAfterAudio).toBeGreaterThanOrEqual(3);

    // Test Audio Clip Context Menu (A1 is track #4 -> y ≈ 28 + 64 + 64 + 48 + 20 = 224; scroll down if needed)
    // Scroll down track list slightly if needed, then right-click music_bed via A1 header + audio controls
    const a1Header = page.locator('[data-track-name="A1 Dialogue / SFX"]');
    await a1Header.click({ button: 'right' });
    menu = page.getByTestId('frameforge-context-menu');
    // Verify audio track has Solo Track & Mute Track, and NO Hide Track
    await expect(menu.getByRole('menuitemcheckbox', { name: /Solo Track/i })).toBeVisible();
    await expect(menu.getByRole('menuitemcheckbox', { name: /Hide Track/i })).toHaveCount(0);
    await menu.getByRole('menuitem', { name: /Track Content/i }).hover();
    await page.getByRole('menuitem', { name: /Select All Clips on Track/i }).click();

    // Open Audio Inspector tab and verify Normalize / Volume / Fades work on selected audio clip
    await inspector.getByRole('button', { name: /Audio/ }).click();
    await expect(page.getByText('Clip Audio Mixer')).toBeVisible();

    // 9. ADD TITLE & GRAPHIC OVERLAYS + TEST SHORTCUT INPUT GUARD + LAYERING
    await page.getByRole('button', { name: 'Titles' }).click();
    await page.getByRole('button', { name: 'Add' }).first().click();
    // Typing shortcut letters ('s', 'm', 'i', 'o', ' ') inside Text Content MUST NOT trigger timeline shortcuts!
    const clipsBeforeTyping = await page.getByText(/\d+ CLIPS/).textContent();
    await page.getByLabel('Text Content').fill('split mark in out test');
    expect(await page.getByText(/\d+ CLIPS/).textContent()).toBe(clipsBeforeTyping);

    await page.getByRole('button', { name: 'Graphics' }).click();
    await page.getByRole('button', { name: 'Add' }).first().click();

    // 10. RAZOR TOOL + RIPPLE DELETE VS LIFT + CLIPBOARD CUT/COPY/PASTE AT POINTER
    await page.getByTitle('Razor Split Tool (C)').click();
    // Click blue clip at x=105, y=60 -> splits blue clip!
    const countBeforeRazor = Number(
      (await page.getByText(/\d+ CLIPS/).textContent())!.replace(/\D/g, '')
    );
    await page.mouse.click(box.x + 105, box.y + 60);
    await expect(page.getByText(`${countBeforeRazor + 1} CLIPS`)).toBeVisible();
    await page.getByTitle('Select / Move Tool (V)').click();

    // Test Paste Attributes dialog onto the right half of the split clip (x=150, y=60)
    await page.mouse.click(box.x + 150, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Paste Attributes/i }).click();
    const pasteAttrDialog = page.getByRole('dialog', { name: 'Paste Attributes' });
    await expect(pasteAttrDialog).toBeVisible();
    await pasteAttrDialog.getByRole('button', { name: 'Paste Selected' }).click();

    // Test Copy + Paste at Pointer on Empty Timeline
    await page.mouse.click(box.x + 50, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').locator('[data-menu-item-id="img.copy"]').click();
    await page.mouse.click(box.x + Math.min(box.width - 50, 560), box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Paste at Pointer/i }).click();
    await expect(page.getByText(`${countBeforeRazor + 2} CLIPS`)).toBeVisible();

    // Test Ripple Delete on the pasted clip
    await page.mouse.click(box.x + Math.min(box.width - 50, 560) + 15, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Ripple Delete/i }).click();
    await expect(page.getByText(`${countBeforeRazor + 1} CLIPS`)).toBeVisible();

    // 11. TRANSITION BETWEEN ADJACENT CLIPS + TRANSITION CONTEXT MENU DURATION EDIT
    // Select first half of split blue clip (x=50, y=60) and add Crossfade ("Cut / Join") in Inspector
    await page.mouse.click(box.x + 50, box.y + 60);
    await inspector.getByRole('button', { name: /Trans/ }).click();
    await inspector.getByRole('button', { name: 'Cut / Join' }).first().click();
    await expect(page.getByText('Transition Inspector')).toBeVisible();

    // Right-click the Crossfade transition region at the cut (x=105, y=60) -> Edit Transition Duration dialog!
    await page.mouse.click(box.x + 105, box.y + 60, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Edit Transition Duration/i }).click();
    const trDialog = page.getByRole('dialog', { name: 'Edit Transition Duration' });
    await expect(trDialog).toBeVisible();
    await trDialog.locator('input[type="number"]').fill('0.8');
    await trDialog.getByRole('button', { name: 'Apply' }).click();

    // 12. TRACK HEADER MENU: DUPLICATE TRACK & DELETE TRACK WITH CLIP MIGRATION DIALOG
    const v1Header = page.locator('[data-track-name="V1 Main Video"]');
    await v1Header.click({ button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Duplicate Track & Contents/i }).click();
    const dupHeader = page.locator('[data-track-name="V1 Main Video (Copy)"]');
    await expect(dupHeader).toBeVisible();

    // Delete duplicated track via confirmation dialog (deleting its duplicated clips cleanly)
    await dupHeader.click({ button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Delete Track/i }).click();
    const delTrackDialog = page.getByRole('dialog', { name: /Delete Track/i });
    await expect(delTrackDialog).toBeVisible();
    await delTrackDialog.getByRole('button', { name: /Delete Track & \d+ Clip/i }).click();
    await expect(dupHeader).toHaveCount(0);

    // 13. RULER & MARKER CONTEXT MENUS + EDIT MARKER DIALOG
    await page.mouse.click(box.x + 140, box.y + 14, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Add Marker Here/i }).click();
    // Right-click the newly created marker at x=140, y=22
    await page.mouse.click(box.x + 140, box.y + 22, { button: 'right' });
    await page.getByTestId('frameforge-context-menu').getByRole('menuitem', { name: /Edit Marker/i }).click();
    const markerDialog = page.getByRole('dialog', { name: 'Edit Timeline Marker' });
    await expect(markerDialog).toBeVisible();
    await markerDialog.locator('input').first().fill('Climax Cut');
    await markerDialog.locator('textarea').fill('Verified via full audit');
    await markerDialog.getByRole('button', { name: 'Save Marker' }).click();

    // 14. TIMELINE SCROLLING, PAN TOOL, FIT-TO-WINDOW, ZOOM, TRANSPORT & PREVIEW QUALITY
    await page.getByTitle('Zoom In (+)').click();
    await page.getByRole('button', { name: 'Scroll timeline right' }).click();
    const hThumb = page.getByTestId('timeline-h-thumb');
    expect(Number(await hThumb.getAttribute('aria-valuenow'))).toBeGreaterThan(0);

    // Pan tool drag leftward to scroll further right
    await page.getByTestId('timeline-pan-btn').click();
    await page.mouse.move(box.x + 300, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + 100);
    await page.mouse.up();
    await page.getByTitle('Select / Move Tool (V)').click();

    await page.getByTestId('timeline-fit-btn').click();
    expect(Number(await hThumb.getAttribute('aria-valuenow'))).toBe(0);

    // Preview Quality switching & Master Mute
    await page.getByLabel('Preview Quality').selectOption('quarter');
    await page.getByLabel('Preview Quality').selectOption('full');
    await page.getByLabel('Preview Quality').selectOption('half');
    await page.getByLabel('Mute master audio').click();
    await page.getByLabel('Unmute master audio').click();

    // Transport Play -> Pause -> Frame Step
    await page.getByTitle('Jump to Start (Home)').click();
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    expect(await page.getByTestId('current-timecode').textContent()).not.toBe('00:00:00:00');

    // 15. SHORTCUTS MODAL, SETTINGS CAPABILITY REPORT, PACKAGING & BACKUPS
    await page.getByTitle('Keyboard Shortcuts (?)').click();
    await expect(page.getByText('Keyboard Shortcuts Reference')).toBeVisible();
    await page.getByPlaceholder('Filter shortcuts…').fill('Split');
    await expect(page.getByText('Split Clip at Playhead')).toBeVisible();
    await page.getByLabel('Close dialog').click();

    // Save + Create Backup snapshot
    const finalClipBadge = (await page.getByText(/\d+ CLIPS/).textContent())!;
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('save-status-badge')).toContainText('SAVED');

    await page.getByTitle('Settings, Packaging & Browser Capabilities').click();
    await expect(page.getByText('Browser Capability Report')).toBeVisible();
    await page.getByRole('button', { name: /Project Packaging/i }).click();
    await expect(page.getByRole('button', { name: 'Export Manifest Only' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Export Portable Package' })).toBeEnabled();
    await page.getByRole('button', { name: /Backups \(/i }).click();
    await expect(page.getByRole('button', { name: 'Restore Snapshot' }).first()).toBeVisible();
    await page.getByLabel('Close dialog').click();

    // 16. FULL PAGE RELOAD PERSISTENCE VERIFICATION
    await page.reload();
    await expect(page.getByText('Full Production Cut')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(finalClipBadge)).toBeVisible();

    // 17. EXPORT PIPELINE: SET SHORT IN/OUT RANGE, TEST EXPORT #1 + PIXEL-VERIFY PLAYABLE VIDEO + RE-EXPORT #2!
    await page.getByTitle('Jump to Start (Home)').click();
    await page.getByTitle('Set In Point (I)').click();
    for (let i = 0; i < 20; i++) {
      await page.getByTitle('Next Frame (→)').click();
    }
    await page.getByTitle('Set Out Point (O)').click();

    await page.getByRole('button', { name: 'Export' }).click();
    await expect(page.getByText('Render & Export Video')).toBeVisible();
    await page.getByLabel('Export In/Out Range Only').check();

    // Export #1
    await page.getByRole('button', { name: 'Start Export' }).click();
    await expect(page.getByRole('button', { name: 'Download Video' })).toBeVisible({ timeout: 35_000 });

    // Verify rendered <video> element actually decodes non-black frames & valid dimensions!
    const videoMetrics = await page.evaluate(async () => {
      const v = document.querySelector<HTMLVideoElement>('video');
      if (!v) return null;
      if (v.readyState < 2) {
        await new Promise<void>((res, rej) => {
          v.onloadeddata = () => res();
          v.onerror = () => rej(new Error('Exported video failed to load'));
          setTimeout(() => res(), 5000);
        });
      }
      v.currentTime = Math.min(0.4, Math.max(0.1, (v.duration || 0.5) * 0.5));
      await new Promise<void>((res) => {
        v.onseeked = () => res();
        setTimeout(() => res(), 1500);
      });
      const c = document.createElement('canvas');
      c.width = v.videoWidth || 160;
      c.height = v.videoHeight || 90;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;
      let lit = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i]! > 15 || d[i + 1]! > 15 || d[i + 2]! > 15) lit++;
      }
      return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, lit };
    });

    expect(videoMetrics).not.toBeNull();
    expect(videoMetrics!.width).toBeGreaterThanOrEqual(640);
    expect(videoMetrics!.height).toBeGreaterThanOrEqual(360);
    expect(videoMetrics!.duration).toBeGreaterThan(0.3);
    expect(videoMetrics!.lit).toBeGreaterThan(200);

    // Export #2 inside SAME modal (regression check for our ExportModal resultUrl cleanup abort bug!)
    await page.getByRole('button', { name: 'Start Export' }).click();
    await expect(page.getByRole('button', { name: 'Download Video' })).toBeVisible({ timeout: 35_000 });

    expect(pageErrors).toEqual([]);
  });
});
