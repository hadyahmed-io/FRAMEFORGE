import { describe, expect, it } from 'vitest';
import { synthesizeAmbientScoreWav } from '@media/demo/demoProjectGenerator';
import { useEditorStore } from '@stores/useEditorStore';

describe('Full Editing Workflow Integration', () => {
  it('executes create -> import -> timeline edit -> effects -> keyframes -> undo/redo -> save -> reload', async () => {
    const store = useEditorStore.getState();

    // 1. Create project
    const created = await store.createAndOpenProject({
      name: 'Integration Sequence',
      width: 1280,
      height: 720,
      frameRate: { numerator: 30, denominator: 1 },
    });
    expect(useEditorStore.getState().project?.id).toBe(created.id);

    // 2. Import synthetic PNG image + real WAV audio
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const pngFile = new File([pngBytes], 'still_frame.png', { type: 'image/png' });
    const wavBlob = synthesizeAmbientScoreWav(2.0, 48000);
    const wavBytes = new Uint8Array(await wavBlob.arrayBuffer());
    const wavFile = new File([wavBytes], 'music_bed.wav', { type: 'audio/wav' });

    const imported = await useEditorStore.getState().importMediaFiles([pngFile, wavFile]);
    const errorToasts = useEditorStore.getState().toasts.filter((t) => t.level === 'error');
    expect(errorToasts).toEqual([]);
    expect(imported).toHaveLength(2);

    // 3. Place both onto timeline
    useEditorStore.getState().addAssetToTimeline(imported[0]!.id, undefined, 0);
    useEditorStore.getState().addAssetToTimeline(imported[1]!.id, undefined, 0);
    useEditorStore.getState().addTextClipToTimeline({ text: 'CHAPTER ONE' });

    let proj = useEditorStore.getState().project!;
    expect(proj.clips).toHaveLength(3);

    const imageClip = proj.clips.find((c) => c.kind === 'image')!;
    const audioClip = proj.clips.find((c) => c.kind === 'audio')!;

    // 4. Trim & split image clip, apply effect, transition, and keyframe
    useEditorStore.getState().trimClipEnd(imageClip.id, 4_000_000);
    useEditorStore.getState().splitClipsAtTime(2_000_000, [imageClip.id]);
    proj = useEditorStore.getState().project!;
    expect(proj.clips).toHaveLength(4);

    useEditorStore.getState().addEffect(imageClip.id, 'contrast');
    useEditorStore.getState().addTransitionForClip(imageClip.id, 'crossfade', 'between');
    useEditorStore.getState().upsertKeyframe({
      clipId: audioClip.id,
      property: 'volume',
      timeUs: 1_000_000,
      value: 0.4,
      interpolation: 'easeInOut',
    });

    proj = useEditorStore.getState().project!;
    expect(proj.transitions).toHaveLength(1);
    expect(proj.clips.find((c) => c.id === imageClip.id)!.effects).toHaveLength(1);
    expect(proj.clips.find((c) => c.id === audioClip.id)!.keyframes).toHaveLength(1);

    // 5. Undo & Redo keyframe addition
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project!.clips.find((c) => c.id === audioClip.id)!.keyframes).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().project!.clips.find((c) => c.id === audioClip.id)!.keyframes).toHaveLength(1);

    // 6. Save, close, reload from IndexedDB and verify complete restoration
    await useEditorStore.getState().saveActiveProject(true);
    useEditorStore.getState().closeActiveProject();
    expect(useEditorStore.getState().project).toBeNull();

    const reloaded = await useEditorStore.getState().openProjectById(created.id);
    expect(reloaded).not.toBeNull();
    expect(reloaded!.clips).toHaveLength(4);
    expect(reloaded!.transitions).toHaveLength(1);
    expect(reloaded!.assets).toHaveLength(2);
    expect(reloaded!.clips.find((c) => c.kind === 'text')!.text?.text).toBe('CHAPTER ONE');

    await useEditorStore.getState().deleteProject(created.id);
  });
});
