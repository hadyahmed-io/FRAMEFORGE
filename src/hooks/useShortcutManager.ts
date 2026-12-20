import { useEffect } from 'react';
import {
  DEFAULT_SHORTCUTS,
  eventToShortcutCombo,
  isEditableElement,
} from '@shared/constants';
import { computeProjectDurationUs } from '@core/project';
import { useEditorStore } from '@stores/useEditorStore';

/**
 * Centralized keyboard shortcut manager.
 * Respects focused inputs/textareas and supports user-customized bindings.
 */
export function useShortcutManager(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const store = useEditorStore.getState();
      // Ignore shortcuts while a modal or context dialog is open
      if (store.activeModal !== null || store.activeContextDialog !== null) return;

      const editable = isEditableElement(e.target);
      const combo = eventToShortcutCombo(e);

      // Build reverse lookup map respecting custom overrides
      let matchedAction: string | null = null;
      for (const def of DEFAULT_SHORTCUTS) {
        const bound = store.customShortcuts[def.id] ?? def.defaultCombo;
        if (bound === combo) {
          matchedAction = def.id;
          break;
        }
      }

      if (!matchedAction) return;

      // Inside editable text fields, only permit Ctrl/Cmd+S save
      if (editable && matchedAction !== 'project.save') return;

      e.preventDefault();
      const project = store.project;
      if (!project) return;

      switch (matchedAction) {
        case 'playback.toggle':
          store.togglePlay();
          break;
        case 'playback.reverse':
          store.shuttle('reverse');
          break;
        case 'playback.stop':
          store.shuttle('stop');
          break;
        case 'playback.forward':
          store.shuttle('forward');
          break;
        case 'playback.prevFrame':
          store.stepFrames(-1);
          break;
        case 'playback.nextFrame':
          store.stepFrames(1);
          break;
        case 'playback.start':
          store.seek(0);
          break;
        case 'playback.end':
          store.seek(computeProjectDurationUs(project));
          break;
        case 'playback.setIn':
          store.setInPoint(store.playback.currentTimeUs);
          break;
        case 'playback.setOut':
          store.setOutPoint(store.playback.currentTimeUs);
          break;
        case 'edit.cut':
          store.cutClips(store.selectedClipIds);
          break;
        case 'edit.copy':
          store.copyClips(store.selectedClipIds);
          break;
        case 'edit.paste':
          store.pasteClips(store.playback.currentTimeUs);
          break;
        case 'edit.split':
          store.splitClipsAtTime();
          break;
        case 'edit.delete':
          store.removeClips(store.selectedClipIds, false);
          break;
        case 'edit.rippleDelete':
          store.removeClips(store.selectedClipIds, true);
          break;
        case 'edit.duplicate':
          store.duplicateSelectedClips();
          break;
        case 'edit.undo':
          store.undo();
          break;
        case 'edit.redo':
          store.redo();
          break;
        case 'edit.selectAll': {
          const lockedTrackIds = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
          store.setSelectedClipIds(
            project.clips
              .filter((c) => !c.locked && !lockedTrackIds.has(c.trackId))
              .map((c) => c.id)
          );
          break;
        }
        case 'edit.deselectAll':
          store.setSelectedClipIds([]);
          store.selectTransition(null);
          break;
        case 'timeline.addMarker':
          store.addMarkerAtPlayhead();
          break;
        case 'timeline.zoomIn':
          store.setPixelsPerSecond(store.pixelsPerSecond * 1.25);
          break;
        case 'timeline.zoomOut':
          store.setPixelsPerSecond(store.pixelsPerSecond / 1.25);
          break;
        case 'timeline.toggleSnap':
          store.updatePreferences({ snapEnabled: !project.preferences.snapEnabled });
          break;
        case 'tools.select':
          store.setActiveTool('select');
          break;
        case 'tools.razor':
          store.setActiveTool('razor');
          break;
        case 'project.save':
          void store.saveActiveProject(true);
          break;
        case 'project.export':
          store.setActiveModal('export');
          break;
        case 'help.shortcuts':
          store.setActiveModal('shortcuts');
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled]);
}
