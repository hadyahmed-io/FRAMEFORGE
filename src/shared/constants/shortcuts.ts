export interface ShortcutDefinition {
  readonly id: string;
  readonly label: string;
  readonly category: 'Playback' | 'Editing' | 'Timeline' | 'Project' | 'Tools';
  readonly defaultCombo: string;
  readonly description: string;
}

export const DEFAULT_SHORTCUTS: readonly ShortcutDefinition[] = [
  { id: 'playback.toggle', label: 'Play / Pause', category: 'Playback', defaultCombo: 'Space', description: 'Toggle timeline playback' },
  { id: 'playback.reverse', label: 'Shuttle Reverse', category: 'Playback', defaultCombo: 'KeyJ', description: 'Play in reverse or increase reverse speed' },
  { id: 'playback.stop', label: 'Stop / Pause', category: 'Playback', defaultCombo: 'KeyK', description: 'Pause playback immediately' },
  { id: 'playback.forward', label: 'Shuttle Forward', category: 'Playback', defaultCombo: 'KeyL', description: 'Play forward or increase forward speed' },
  { id: 'playback.prevFrame', label: 'Previous Frame', category: 'Playback', defaultCombo: 'ArrowLeft', description: 'Step back one frame' },
  { id: 'playback.nextFrame', label: 'Next Frame', category: 'Playback', defaultCombo: 'ArrowRight', description: 'Step forward one frame' },
  { id: 'playback.start', label: 'Jump to Start', category: 'Playback', defaultCombo: 'Home', description: 'Seek playhead to 00:00:00:00' },
  { id: 'playback.end', label: 'Jump to End', category: 'Playback', defaultCombo: 'End', description: 'Seek playhead to end of composition' },
  { id: 'playback.setIn', label: 'Set In Point', category: 'Playback', defaultCombo: 'KeyI', description: 'Mark export/loop range start at playhead' },
  { id: 'playback.setOut', label: 'Set Out Point', category: 'Playback', defaultCombo: 'KeyO', description: 'Mark export/loop range end at playhead' },
  { id: 'edit.cut', label: 'Cut Selected Clips', category: 'Editing', defaultCombo: 'Mod+KeyX', description: 'Cut selected clips to internal timeline clipboard' },
  { id: 'edit.copy', label: 'Copy Selected Clips', category: 'Editing', defaultCombo: 'Mod+KeyC', description: 'Copy selected clips to internal timeline clipboard' },
  { id: 'edit.paste', label: 'Paste Clips', category: 'Editing', defaultCombo: 'Mod+KeyV', description: 'Paste copied clips at playhead position' },
  { id: 'edit.split', label: 'Split Clip at Playhead', category: 'Editing', defaultCombo: 'KeyS', description: 'Split selected clips (or clip under playhead)' },
  { id: 'edit.delete', label: 'Delete Selected Clips', category: 'Editing', defaultCombo: 'Delete', description: 'Remove selected clips from timeline (Lift)' },
  { id: 'edit.rippleDelete', label: 'Ripple Delete', category: 'Editing', defaultCombo: 'Shift+Delete', description: 'Delete selected clips and close gap' },
  { id: 'edit.duplicate', label: 'Duplicate Clip', category: 'Editing', defaultCombo: 'Mod+KeyD', description: 'Duplicate selected clip(s)' },
  { id: 'edit.undo', label: 'Undo', category: 'Editing', defaultCombo: 'Mod+KeyZ', description: 'Undo last edit command' },
  { id: 'edit.redo', label: 'Redo', category: 'Editing', defaultCombo: 'Mod+Shift+KeyZ', description: 'Redo undone edit command' },
  { id: 'edit.selectAll', label: 'Select All Clips', category: 'Editing', defaultCombo: 'Mod+KeyA', description: 'Select all unlocked clips on timeline' },
  { id: 'edit.deselectAll', label: 'Deselect All', category: 'Editing', defaultCombo: 'Mod+Shift+KeyA', description: 'Clear timeline clip selection' },
  { id: 'timeline.addMarker', label: 'Add Marker at Playhead', category: 'Timeline', defaultCombo: 'KeyM', description: 'Insert a timeline marker at the playhead' },
  { id: 'timeline.zoomIn', label: 'Zoom In Timeline', category: 'Timeline', defaultCombo: 'Equal', description: 'Increase timeline horizontal zoom' },
  { id: 'timeline.zoomOut', label: 'Zoom Out Timeline', category: 'Timeline', defaultCombo: 'Minus', description: 'Decrease timeline horizontal zoom' },
  { id: 'timeline.toggleSnap', label: 'Toggle Snapping', category: 'Timeline', defaultCombo: 'KeyN', description: 'Enable/disable magnetic snapping' },
  { id: 'tools.select', label: 'Selection Tool', category: 'Tools', defaultCombo: 'KeyV', description: 'Switch to standard select/move tool' },
  { id: 'tools.razor', label: 'Razor Split Tool', category: 'Tools', defaultCombo: 'KeyC', description: 'Switch to razor split tool' },
  { id: 'project.save', label: 'Save Project', category: 'Project', defaultCombo: 'Mod+KeyS', description: 'Save project immediately to local storage' },
  { id: 'project.export', label: 'Open Export Dialog', category: 'Project', defaultCombo: 'Mod+KeyE', description: 'Open video render & export panel' },
  { id: 'help.shortcuts', label: 'Keyboard Shortcuts', category: 'Project', defaultCombo: 'Shift+Slash', description: 'Open searchable shortcut reference' },
];

export function formatShortcutCombo(combo: string): string {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
  return combo
    .split('+')
    .map((part) => {
      if (part === 'Mod') return isMac ? '⌘' : 'Ctrl';
      if (part === 'Shift') return isMac ? '⇧' : 'Shift';
      if (part === 'Alt') return isMac ? '⌥' : 'Alt';
      if (part === 'Space') return 'Space';
      if (part === 'Equal') return '+';
      if (part === 'Minus') return '-';
      if (part === 'Slash') return '?';
      if (part === 'ArrowLeft') return '←';
      if (part === 'ArrowRight') return '→';
      if (part.startsWith('Key')) return part.slice(3);
      return part;
    })
    .join(' + ');
}

export function eventToShortcutCombo(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');
  const code = e.code === 'Backspace' ? 'Delete' : e.code === 'NumpadAdd' ? 'Equal' : e.code === 'NumpadSubtract' ? 'Minus' : e.code;
  parts.push(code);
  return parts.join('+');
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}
