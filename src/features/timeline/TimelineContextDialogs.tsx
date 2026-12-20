import { useState } from 'react';
import { DEFAULT_PASTE_ATTRIBUTES_MASK, type PasteAttributesMask } from '@core/clipboard';
import { MARKER_COLOR_SWATCHES } from '@core/commands';
import { formatDurationShort, formatTimecode, secondsToUs, usToSeconds } from '@core/time';
import { isTrackCompatibleWithClip } from '@core/timeline';
import { formatBytes, formatDb } from '@shared/utils';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, Modal } from '@components/ui';

export function TimelineContextDialogs() {
  const dialog = useEditorStore((s) => s.activeContextDialog);
  const project = useEditorStore((s) => s.project);
  const close = useEditorStore((s) => s.setActiveContextDialog);

  if (!dialog || !project) return null;

  switch (dialog.kind) {
    case 'rename-clip':
      return <RenameClipDialog clipId={dialog.clipId} onClose={() => close(null)} />;
    case 'rename-track':
      return <RenameTrackDialog trackId={dialog.trackId} onClose={() => close(null)} />;
    case 'custom-speed':
      return <CustomSpeedDialog clipId={dialog.clipId} onClose={() => close(null)} />;
    case 'custom-duration':
      return <CustomDurationDialog clipId={dialog.clipId} onClose={() => close(null)} />;
    case 'adjust-volume':
      return <AdjustVolumeDialog clipIds={dialog.clipIds} onClose={() => close(null)} />;
    case 'create-gap':
      return <CreateGapDialog trackId={dialog.trackId} timeUs={dialog.timeUs} onClose={() => close(null)} />;
    case 'edit-marker':
      return <EditMarkerDialog markerId={dialog.markerId} onClose={() => close(null)} />;
    case 'paste-attributes':
      return <PasteAttributesDialog clipIds={dialog.clipIds} onClose={() => close(null)} />;
    case 'replace-media':
      return <ReplaceMediaDialog clipId={dialog.clipId} onClose={() => close(null)} />;
    case 'delete-track-confirm':
      return <DeleteTrackConfirmDialog trackId={dialog.trackId} onClose={() => close(null)} />;
    case 'delete-all-markers-confirm':
      return <DeleteAllMarkersConfirmDialog onClose={() => close(null)} />;
    case 'clip-metadata':
      return <ClipMetadataDialog clipId={dialog.clipId} onClose={() => close(null)} />;
    case 'track-properties':
      return <TrackPropertiesDialog trackId={dialog.trackId} onClose={() => close(null)} />;
    case 'edit-transition-duration':
      return <EditTransitionDurationDialog transitionId={dialog.transitionId} onClose={() => close(null)} />;
  }
}

function RenameClipDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const clip = useEditorStore((s) => s.project?.clips.find((c) => c.id === clipId));
  const updateClipFields = useEditorStore((s) => s.updateClipFields);
  const [name, setName] = useState(clip?.name ?? '');
  if (!clip) return null;
  return (
    <Modal title="Rename Clip" onClose={onClose} widthClass="max-w-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) updateClipFields(clipId, { name: name.trim() });
          onClose();
        }}
        className="space-y-3"
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#2a3446] rounded-[4px] text-white"
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Rename</Button>
        </div>
      </form>
    </Modal>
  );
}

function RenameTrackDialog({ trackId, onClose }: { trackId: string; onClose: () => void }) {
  const track = useEditorStore((s) => s.project?.tracks.find((t) => t.id === trackId));
  const updateTrack = useEditorStore((s) => s.updateTrack);
  const [name, setName] = useState(track?.name ?? '');
  if (!track) return null;
  return (
    <Modal title="Rename Track" onClose={onClose} widthClass="max-w-sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) updateTrack(trackId, { name: name.trim() });
          onClose();
        }}
        className="space-y-3"
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#2a3446] rounded-[4px] text-white"
        />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save Name</Button>
        </div>
      </form>
    </Modal>
  );
}

function CustomSpeedDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const clip = useEditorStore((s) => s.project?.clips.find((c) => c.id === clipId));
  const changeClipSpeed = useEditorStore((s) => s.changeClipSpeed);
  const [pct, setPct] = useState(Math.round((clip?.playbackRate ?? 1) * 100));
  if (!clip) return null;
  const sourceSpan = clip.sourceOutUs - clip.sourceInUs;
  const previewDur = Math.round(sourceSpan / Math.max(0.1, pct / 100));
  return (
    <Modal title="Change Clip Speed" subtitle={clip.name} onClose={onClose} widthClass="max-w-sm">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          changeClipSpeed(clipId, Math.max(0.1, Math.min(8, pct / 100)));
          onClose();
        }}
        className="space-y-3"
      >
        <div className="space-y-1">
          <label className="text-[11.5px] text-[#97a3b6]">Playback Speed (%)</label>
          <input
            type="number"
            min={10}
            max={800}
            step={5}
            value={pct}
            onChange={(e) => setPct(parseFloat(e.target.value) || 100)}
            className="w-full h-8 px-2.5 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
        </div>
        <div className="text-[11px] font-mono-tech text-[#8d9ab0]">
          Resulting timeline duration: <span className="text-[#93c5fd]">{formatDurationShort(previewDur)}</span>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Apply Speed</Button>
        </div>
      </form>
    </Modal>
  );
}

function CustomDurationDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const clip = useEditorStore((s) => s.project?.clips.find((c) => c.id === clipId));
  const setClipCustomDuration = useEditorStore((s) => s.setClipCustomDuration);
  const [sec, setSec] = useState(Number(usToSeconds(clip?.durationUs ?? 3_000_000).toFixed(2)));
  if (!clip) return null;
  const maxSec =
    clip.sourceDurationUs !== null
      ? usToSeconds((clip.sourceDurationUs - clip.sourceInUs) / clip.playbackRate)
      : null;
  return (
    <Modal title="Set Custom Clip Duration" subtitle={clip.name} onClose={onClose} widthClass="max-w-sm">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setClipCustomDuration(clipId, secondsToUs(Math.max(0.05, sec)));
          onClose();
        }}
        className="space-y-3"
      >
        <div className="space-y-1">
          <label className="text-[11.5px] text-[#97a3b6]">Duration (seconds)</label>
          <input
            type="number"
            min={0.05}
            max={maxSec ?? 7200}
            step={0.05}
            value={sec}
            onChange={(e) => setSec(parseFloat(e.target.value) || 1)}
            className="w-full h-8 px-2.5 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
          {maxSec !== null && (
            <p className="text-[10.5px] text-[#7c899e]">
              Maximum available source duration: {maxSec.toFixed(2)}s
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Apply Duration</Button>
        </div>
      </form>
    </Modal>
  );
}

function AdjustVolumeDialog({ clipIds, onClose }: { clipIds: readonly string[]; onClose: () => void }) {
  const firstClip = useEditorStore((s) => s.project?.clips.find((c) => c.id === clipIds[0]));
  const batchUpdateClipAudio = useEditorStore((s) => s.batchUpdateClipAudio);
  const [vol, setVol] = useState(firstClip?.audio.volume ?? 1);
  return (
    <Modal
      title={clipIds.length > 1 ? `Adjust Volume (${clipIds.length} Clips)` : 'Adjust Clip Volume'}
      onClose={onClose}
      widthClass="max-w-sm"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between text-[12px] font-mono-tech">
          <span>{Math.round(vol * 100)}%</span>
          <span className="text-[#2dd4bf]">{formatDb(vol)}</span>
        </div>
        <input
          type="range"
          min={0}
          max={2}
          step={0.02}
          value={vol}
          onChange={(e) => setVol(parseFloat(e.target.value))}
          className="ff-slider w-full"
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              batchUpdateClipAudio([...clipIds], { volume: vol, muted: vol === 0 });
              onClose();
            }}
          >
            Apply Volume
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CreateGapDialog({
  trackId,
  timeUs,
  onClose,
}: {
  trackId: string | null;
  timeUs: number;
  onClose: () => void;
}) {
  const insertGapAtTime = useEditorStore((s) => s.insertGapAtTime);
  const [sec, setSec] = useState(2);
  return (
    <Modal
      title="Create Timeline Gap"
      subtitle={`Shift clips at or after ${formatDurationShort(timeUs)} rightward.`}
      onClose={onClose}
      widthClass="max-w-sm"
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          insertGapAtTime(trackId, timeUs, secondsToUs(Math.max(0.05, sec)));
          onClose();
        }}
        className="space-y-3"
      >
        <div className="space-y-1">
          <label className="text-[11.5px] text-[#97a3b6]">Gap Duration (seconds)</label>
          <input
            type="number"
            min={0.25}
            max={600}
            step={0.25}
            value={sec}
            onChange={(e) => setSec(parseFloat(e.target.value) || 1)}
            className="w-full h-8 px-2.5 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Insert Gap</Button>
        </div>
      </form>
    </Modal>
  );
}

function EditMarkerDialog({ markerId, onClose }: { markerId: string; onClose: () => void }) {
  const marker = useEditorStore((s) => s.project?.markers.find((m) => m.id === markerId));
  const updateMarker = useEditorStore((s) => s.updateMarker);
  const [label, setLabel] = useState(marker?.label ?? '');
  const [description, setDescription] = useState(marker?.description ?? '');
  const [color, setColor] = useState(marker?.color ?? '#22c55e');
  if (!marker) return null;

  return (
    <Modal title="Edit Timeline Marker" onClose={onClose} widthClass="max-w-md">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          updateMarker(markerId, { label: label.trim() || 'Marker', description, color });
          onClose();
        }}
        className="space-y-3"
      >
        <div>
          <label className="block text-[11px] text-[#8d9ab0] mb-1">Marker Name</label>
          <input
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#8d9ab0] mb-1">Description / Notes</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Scene note, cue point, VFX reminder…"
            className="w-full p-2 bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
        </div>
        <div>
          <label className="block text-[11px] text-[#8d9ab0] mb-1.5">Marker Color</label>
          <div className="flex items-center gap-2">
            {MARKER_COLOR_SWATCHES.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                title={sw.name}
                onClick={() => setColor(sw.hex)}
                className={`h-6 w-6 rounded-full border-2 cursor-pointer ${
                  color === sw.hex ? 'border-white scale-110' : 'border-transparent'
                }`}
                style={{ backgroundColor: sw.hex }}
              />
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Save Marker</Button>
        </div>
      </form>
    </Modal>
  );
}

function PasteAttributesDialog({ clipIds, onClose }: { clipIds: readonly string[]; onClose: () => void }) {
  const pasteClipAttributes = useEditorStore((s) => s.pasteClipAttributes);
  const [mask, setMask] = useState<PasteAttributesMask>({ ...DEFAULT_PASTE_ATTRIBUTES_MASK });

  const toggle = (key: keyof PasteAttributesMask) =>
    setMask((prev) => ({ ...prev, [key]: !prev[key] }));

  return (
    <Modal
      title="Paste Attributes"
      subtitle={`Choose which copied editing attributes to apply to ${clipIds.length} clip(s). Source media and timing are preserved.`}
      onClose={onClose}
      widthClass="max-w-sm"
    >
      <div className="space-y-2.5">
        {(
          [
            ['transform', 'Transform (Position, Scale, Rotation, Aspect, Blend)'],
            ['opacity', 'Opacity'],
            ['effects', 'Visual Effects Stack'],
            ['audio', 'Audio Settings (Volume, Pan, Fades)'],
            ['speed', 'Playback Speed'],
            ['keyframes', 'Keyframe Animation Curves'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-[12px] text-[#d6dde8] cursor-pointer">
            <input type="checkbox" checked={mask[key]} onChange={() => toggle(key)} />
            <span>{label}</span>
          </label>
        ))}
        <div className="flex justify-end gap-2 pt-3 border-t border-[#1f2634]">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={() => {
              pasteClipAttributes([...clipIds], mask);
              onClose();
            }}
          >
            Paste Selected
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function ReplaceMediaDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const replaceClipMedia = useEditorStore((s) => s.replaceClipMedia);
  const clip = project?.clips.find((c) => c.id === clipId) ?? null;

  const compatible = project && clip
    ? project.assets.filter(
        (a) =>
          a.status === 'ready' &&
          ((clip.kind === 'audio' && a.category === 'audio') ||
            (clip.kind !== 'audio' && (a.category === 'video' || a.category === 'image')))
      )
    : [];
  const [chosenId, setChosenId] = useState(compatible[0]?.id ?? '');

  if (!project || !clip) return null;
  const chosenAsset = compatible.find((a) => a.id === chosenId);
  const isShorter =
    chosenAsset &&
    chosenAsset.metadata.durationUs !== null &&
    chosenAsset.metadata.durationUs < clip.durationUs;

  return (
    <Modal
      title="Replace Clip Media"
      subtitle={`Replace source asset for "${clip.name}" while preserving effects, transform, and keyframes.`}
      onClose={onClose}
      widthClass="max-w-md"
    >
      <div className="space-y-3">
        {compatible.length === 0 ? (
          <p className="text-[12px] text-[#f59e0b]">
            No compatible ready media assets available in the Project Library. Import a matching file first.
          </p>
        ) : (
          <>
            <select
              value={chosenId}
              onChange={(e) => setChosenId(e.target.value)}
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
            >
              {compatible.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.category.toUpperCase()} · {formatDurationShort(a.metadata.durationUs)})
                </option>
              ))}
            </select>
            {isShorter && (
              <p className="text-[11px] text-[#fbbf24]">
                Note: Replacement media ({formatDurationShort(chosenAsset.metadata.durationUs)}) is shorter
                than the current clip ({formatDurationShort(clip.durationUs)}). The clip duration will be
                clamped safely to match.
              </p>
            )}
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!chosenId}
            onClick={() => {
              replaceClipMedia(clipId, chosenId);
              onClose();
            }}
          >
            Replace Media
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DeleteTrackConfirmDialog({ trackId, onClose }: { trackId: string; onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const deleteTrackWithOptions = useEditorStore((s) => s.deleteTrackWithOptions);
  const track = project?.tracks.find((t) => t.id === trackId) ?? null;

  const trackClips = project && track ? project.clips.filter((c) => c.trackId === trackId) : [];
  const compatibleTargets = project && track
    ? project.tracks.filter(
        (t) =>
          t.id !== trackId &&
          !t.locked &&
          trackClips.every((c) => isTrackCompatibleWithClip(t.type, c.kind))
      )
    : [];
  const [moveDestId, setMoveDestId] = useState(compatibleTargets[0]?.id ?? '');

  if (!project || !track) return null;

  return (
    <Modal
      title={`Delete Track "${track.name}"?`}
      subtitle={`This track contains ${trackClips.length} clip(s). Choose whether to move or delete them.`}
      onClose={onClose}
      widthClass="max-w-md"
    >
      <div className="space-y-4">
        {compatibleTargets.length > 0 && (
          <div className="p-3 rounded-[4px] bg-[#0b0e14] border border-[#202736] space-y-2">
            <label className="block text-[11.5px] text-[#a3b0c4]">
              Move clips to another track before deleting:
            </label>
            <div className="flex gap-2">
              <select
                value={moveDestId}
                onChange={(e) => setMoveDestId(e.target.value)}
                className="flex-1 h-8 px-2 bg-[#11151d] border border-[#2a3446] rounded-[4px] text-[12px]"
              >
                {compatibleTargets.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <Button
                variant="primary"
                onClick={() => {
                  deleteTrackWithOptions(trackId, moveDestId);
                  onClose();
                }}
              >
                Move & Delete Track
              </Button>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="danger"
            onClick={() => {
              deleteTrackWithOptions(trackId);
              onClose();
            }}
          >
            Delete Track & {trackClips.length} Clip(s)
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function DeleteAllMarkersConfirmDialog({ onClose }: { onClose: () => void }) {
  const count = useEditorStore((s) => s.project?.markers.length ?? 0);
  const clearAllMarkers = useEditorStore((s) => s.clearAllMarkers);
  return (
    <Modal
      title={`Delete All ${count} Markers?`}
      subtitle="This action can be undone with Ctrl+Z."
      onClose={onClose}
      widthClass="max-w-sm"
    >
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="danger"
          onClick={() => {
            clearAllMarkers();
            onClose();
          }}
        >
          Delete All Markers
        </Button>
      </div>
    </Modal>
  );
}

function ClipMetadataDialog({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const clip = project?.clips.find((c) => c.id === clipId);
  const asset = clip?.assetId ? project?.assets.find((a) => a.id === clip.assetId) : null;
  if (!project || !clip) return null;

  return (
    <Modal title="Clip Metadata & Diagnostics" subtitle={clip.name} onClose={onClose} widthClass="max-w-md">
      <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-[11.5px] font-mono-tech">
        <dt className="text-[#7c899e]">Clip ID</dt><dd className="text-right">{clip.id}</dd>
        <dt className="text-[#7c899e]">Kind</dt><dd className="text-right uppercase">{clip.kind}</dd>
        <dt className="text-[#7c899e]">Timeline Start</dt><dd className="text-right">{formatTimecode(clip.timelineStartUs, project.settings.frameRate)}</dd>
        <dt className="text-[#7c899e]">Duration</dt><dd className="text-right">{formatDurationShort(clip.durationUs)}</dd>
        <dt className="text-[#7c899e]">Source In / Out</dt><dd className="text-right">{formatDurationShort(clip.sourceInUs)} → {formatDurationShort(clip.sourceOutUs)}</dd>
        <dt className="text-[#7c899e]">Playback Speed</dt><dd className="text-right">{clip.playbackRate}×</dd>
        <dt className="text-[#7c899e]">Effects / Keyframes</dt><dd className="text-right">{clip.effects.length} FX · {clip.keyframes.length} KF</dd>
        {asset && (
          <>
            <dt className="text-[#7c899e]">Source File</dt><dd className="text-right truncate">{asset.metadata.fileName}</dd>
            <dt className="text-[#7c899e]">File Size</dt><dd className="text-right">{formatBytes(asset.metadata.fileSize)}</dd>
            <dt className="text-[#7c899e]">Resolution</dt><dd className="text-right">{asset.metadata.width ?? '—'}×{asset.metadata.height ?? '—'}</dd>
            <dt className="text-[#7c899e]">Codecs</dt><dd className="text-right">{asset.metadata.videoCodec ?? '—'} / {asset.metadata.audioCodec ?? '—'}</dd>
          </>
        )}
      </dl>
    </Modal>
  );
}

function TrackPropertiesDialog({ trackId, onClose }: { trackId: string; onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const updateTrack = useEditorStore((s) => s.updateTrack);
  const track = project?.tracks.find((t) => t.id === trackId);
  if (!project || !track) return null;
  const clipCount = project.clips.filter((c) => c.trackId === trackId).length;

  return (
    <Modal title={`Track Properties — ${track.name}`} onClose={onClose} widthClass="max-w-sm">
      <div className="space-y-3 text-[12px]">
        <div className="flex justify-between font-mono-tech text-[#8d9ab0]">
          <span>Type: {track.type.toUpperCase()}</span>
          <span>Clips: {clipCount}</span>
        </div>
        <label className="block space-y-1">
          <span className="text-[11px] text-[#8d9ab0]">Track Height ({track.height}px)</span>
          <input
            type="range"
            min={40}
            max={180}
            step={4}
            value={track.height}
            onChange={(e) => updateTrack(track.id, { height: parseInt(e.target.value, 10) })}
            className="ff-slider w-full"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-[11px] text-[#8d9ab0]">Track Volume ({Math.round(track.volume * 100)}%)</span>
          <input
            type="range"
            min={0}
            max={2}
            step={0.05}
            value={track.volume}
            onChange={(e) => updateTrack(track.id, { volume: parseFloat(e.target.value) })}
            className="ff-slider w-full"
          />
        </label>
        <div className="flex justify-end pt-2">
          <Button variant="primary" onClick={onClose}>Done</Button>
        </div>
      </div>
    </Modal>
  );
}

function EditTransitionDurationDialog({ transitionId, onClose }: { transitionId: string; onClose: () => void }) {
  const tr = useEditorStore((s) => s.project?.transitions.find((t) => t.id === transitionId));
  const updateTransition = useEditorStore((s) => s.updateTransition);
  const [sec, setSec] = useState(Number(usToSeconds(tr?.durationUs ?? 500_000).toFixed(2)));
  if (!tr) return null;
  return (
    <Modal title="Edit Transition Duration" subtitle={tr.type} onClose={onClose} widthClass="max-w-sm">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          updateTransition(transitionId, { durationUs: secondsToUs(Math.max(0.05, Math.min(5, sec))) });
          onClose();
        }}
        className="space-y-3"
      >
        <label className="block space-y-1">
          <span className="text-[11.5px] text-[#97a3b6]">Duration (seconds)</span>
          <input
            type="number"
            min={0.05}
            max={5}
            step={0.05}
            value={sec}
            onChange={(e) => setSec(parseFloat(e.target.value) || 0.5)}
            className="w-full h-8 px-2.5 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary">Apply</Button>
        </div>
      </form>
    </Modal>
  );
}
