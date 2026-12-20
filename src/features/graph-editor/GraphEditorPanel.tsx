import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { AnimatableProperty, InterpolationMode, Keyframe } from '@shared/types';
import { clamp } from '@shared/utils';
import { evaluateSortedKeyframes, getSortedPropertyKeyframes } from '@core/animation';
import { getEffectDefinition } from '@core/effects';
import { formatDurationShort, secondsToUs, usToSeconds } from '@core/time';
import { useEditorStore } from '@stores/useEditorStore';
import { Button } from '@components/ui';

const BASE_PROPERTIES: { id: AnimatableProperty; label: string; min: number; max: number }[] = [
  { id: 'opacity', label: 'Opacity', min: 0, max: 1 },
  { id: 'positionX', label: 'Position X', min: -960, max: 960 },
  { id: 'positionY', label: 'Position Y', min: -540, max: 540 },
  { id: 'scaleX', label: 'Scale X', min: 0.1, max: 3 },
  { id: 'scaleY', label: 'Scale Y', min: 0.1, max: 3 },
  { id: 'rotation', label: 'Rotation', min: -180, max: 180 },
  { id: 'volume', label: 'Audio Volume', min: 0, max: 2 },
  { id: 'pan', label: 'Stereo Pan', min: -1, max: 1 },
];

export function GraphEditorPanel() {
  const project = useEditorStore((s) => s.project);
  const playback = useEditorStore((s) => s.playback);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const upsertKeyframe = useEditorStore((s) => s.upsertKeyframe);
  const removeKeyframe = useEditorStore((s) => s.removeKeyframe);
  const updateKeyframe = useEditorStore((s) => s.updateKeyframe);
  const updateLayout = useEditorStore((s) => s.updateLayout);

  const [selectedProperty, setSelectedProperty] = useState<AnimatableProperty>('opacity');
  const [selectedKfId, setSelectedKfId] = useState<string | null>(null);

  const clip =
    project && selectedClipIds.length > 0
      ? project.clips.find((c) => c.id === selectedClipIds[0]) ?? null
      : null;

  const availableProperties = useMemo(() => {
    const list = [...BASE_PROPERTIES];
    if (clip) {
      for (const fx of clip.effects) {
        const def = getEffectDefinition(fx.type);
        for (const param of def.parameters) {
          if (!param.animatable || param.type !== 'number') continue;
          list.push({
            id: `effect:${fx.id}:${param.key}` as AnimatableProperty,
            label: `${def.name} · ${param.label}`,
            min: param.min ?? -1,
            max: param.max ?? 1,
          });
        }
      }
    }
    return list;
  }, [clip]);

  const sortedKeyframes = useMemo(() => {
    if (!clip) return [];
    return getSortedPropertyKeyframes(clip.keyframes, selectedProperty);
  }, [clip, selectedProperty]);

  const propMeta =
    availableProperties.find((p) => p.id === selectedProperty) ?? {
      id: selectedProperty,
      label: selectedProperty,
      min: -2,
      max: 2,
    };

  if (!clip) {
    return (
      <div className="h-44 bg-[#0f131a] border-t border-[#222a38] flex items-center justify-between px-4">
        <span className="text-[12px] text-[#7c899e]">
          Keyframe Graph Editor — Select a clip on the timeline to inspect or animate property curves.
        </span>
        <Button variant="ghost" size="xs" onClick={() => updateLayout({ graphEditorOpen: false })}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  const clipLocalUs = clamp(playback.currentTimeUs - clip.timelineStartUs, 0, clip.durationUs);
  const selectedKf: Keyframe | null =
    sortedKeyframes.find((k) => k.id === selectedKfId) ?? sortedKeyframes[0] ?? null;

  // Dynamic Y bounds encompassing all keyframes and default property range
  let yMin = propMeta.min;
  let yMax = propMeta.max;
  for (const kf of sortedKeyframes) {
    if (kf.value < yMin) yMin = kf.value;
    if (kf.value > yMax) yMax = kf.value;
  }
  const ySpan = Math.max(0.001, yMax - yMin);

  const svgW = 640;
  const svgH = 112;
  const padX = 16;
  const padY = 12;

  const tToSvgX = (tUs: number) =>
    padX + (clamp(tUs / Math.max(1, clip.durationUs), 0, 1)) * (svgW - padX * 2);
  const vToSvgY = (val: number) =>
    svgH - padY - ((val - yMin) / ySpan) * (svgH - padY * 2);

  // Sample exact interpolated curve for visual feedback
  const curvePoints: string[] = [];
  const samples = 96;
  for (let i = 0; i <= samples; i++) {
    const tUs = Math.round((i / samples) * clip.durationUs);
    const val = evaluateSortedKeyframes(sortedKeyframes, tUs, (yMin + yMax) * 0.5);
    curvePoints.push(`${tToSvgX(tUs).toFixed(1)},${vToSvgY(val).toFixed(1)}`);
  }

  const readCurrentPropertyValue = (): number => {
    if (selectedProperty.startsWith('effect:')) {
      const parts = selectedProperty.split(':');
      const fx = clip.effects.find((e) => e.id === parts[1]);
      const raw = fx && parts[2] ? fx.params[parts[2]] : undefined;
      return typeof raw === 'number' ? raw : 0;
    }
    switch (selectedProperty) {
      case 'opacity':
        return clip.transform.opacity;
      case 'positionX':
        return clip.transform.positionX;
      case 'positionY':
        return clip.transform.positionY;
      case 'scaleX':
        return clip.transform.scaleX;
      case 'scaleY':
        return clip.transform.scaleY;
      case 'rotation':
        return clip.transform.rotation;
      case 'volume':
        return clip.audio.volume;
      case 'pan':
        return clip.audio.pan;
      default:
        return 0;
    }
  };

  const handleAddAtPlayhead = () => {
    const baseVal = readCurrentPropertyValue();
    const defaultVal =
      sortedKeyframes.length > 0
        ? evaluateSortedKeyframes(sortedKeyframes, clipLocalUs, baseVal)
        : baseVal;
    upsertKeyframe({
      clipId: clip.id,
      property: selectedProperty,
      timeUs: clipLocalUs,
      value: defaultVal,
      interpolation: 'easeInOut',
    });
    // Immediately select the newly added/updated keyframe at the playhead so edits target it
    const updatedClip = useEditorStore.getState().project?.clips.find((c) => c.id === clip.id);
    const addedKf = updatedClip?.keyframes.find(
      (k) => k.property === selectedProperty && Math.abs(k.timeUs - clipLocalUs) < 25_000
    );
    if (addedKf) {
      setSelectedKfId(addedKf.id);
    }
  };

  return (
    <div className="h-48 bg-[#0e1218] border-t border-[#232b39] flex flex-col overflow-hidden shrink-0">
      <div className="h-8 px-3 bg-[#121720] border-b border-[#202736] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#fbbf24]">
            Keyframe Graph — {clip.name}
          </span>
          <select
            aria-label="Animated Property"
            value={selectedProperty}
            onChange={(e) => {
              setSelectedProperty(e.target.value as AnimatableProperty);
              setSelectedKfId(null);
            }}
            className="h-6 px-2 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[3px]"
          >
            {availableProperties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} ({clip.keyframes.filter((k) => k.property === p.id).length})
              </option>
            ))}
          </select>
          <Button variant="secondary" size="xs" onClick={handleAddAtPlayhead}>
            <Plus className="h-3 w-3" /> Add Keyframe @ Playhead
          </Button>
        </div>

        <Button variant="ghost" size="xs" onClick={() => updateLayout({ graphEditorOpen: false })}>
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="flex-1 min-h-0 flex">
        {/* SVG Curve Viewport */}
        <div className="flex-1 p-2 flex items-center justify-center bg-[#0a0d12] overflow-hidden">
          <svg
            viewBox={`0 0 ${svgW} ${svgH}`}
            className="w-full h-full max-h-[140px] border border-[#1d2432] rounded-[4px] bg-[#090c11]"
            preserveAspectRatio="none"
          >
            {/* Reference grid lines */}
            {[0.25, 0.5, 0.75].map((f) => (
              <line
                key={f}
                x1={padX}
                x2={svgW - padX}
                y1={padY + f * (svgH - padY * 2)}
                y2={padY + f * (svgH - padY * 2)}
                stroke="#1c2433"
                strokeWidth="1"
              />
            ))}

            {/* Playhead line */}
            <line
              x1={tToSvgX(clipLocalUs)}
              x2={tToSvgX(clipLocalUs)}
              y1={0}
              y2={svgH}
              stroke="#ef4444"
              strokeWidth="1.2"
              strokeDasharray="3 2"
            />

            {/* Evaluated Interpolation Curve */}
            {sortedKeyframes.length > 0 && (
              <polyline
                fill="none"
                stroke="#fbbf24"
                strokeWidth="2"
                points={curvePoints.join(' ')}
              />
            )}

            {/* Keyframe Diamonds */}
            {sortedKeyframes.map((kf) => {
              const cx = tToSvgX(kf.timeUs);
              const cy = vToSvgY(kf.value);
              const isSel = selectedKf?.id === kf.id;
              return (
                <g
                  key={kf.id}
                  onClick={() => setSelectedKfId(kf.id)}
                  className="cursor-pointer"
                >
                  <polygon
                    points={`${cx},${cy - 6} ${cx + 6},${cy} ${cx},${cy + 6} ${cx - 6},${cy}`}
                    fill={isSel ? '#60a5fa' : '#fbbf24'}
                    stroke="#090c11"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
          </svg>
        </div>

        {/* Selected Keyframe Editor Sidebar */}
        <div className="w-72 shrink-0 border-l border-[#202736] bg-[#11151d] p-2.5 overflow-y-auto space-y-2 text-[11px]">
          {selectedKf ? (
            <>
              <div className="flex items-center justify-between">
                <span className="font-mono-tech text-[#93c5fd]">
                  KF @ {formatDurationShort(selectedKf.timeUs)}
                </span>
                <Button
                  variant="danger"
                  size="xs"
                  onClick={() => removeKeyframe(clip.id, selectedKf.id)}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-0.5">
                  <span className="text-[#7c899e]">Time (s)</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={usToSeconds(clip.durationUs)}
                    value={Number(usToSeconds(selectedKf.timeUs).toFixed(2))}
                    onChange={(e) => {
                      const sec = parseFloat(e.target.value);
                      if (Number.isFinite(sec)) {
                        updateKeyframe(clip.id, selectedKf.id, {
                          timeUs: clamp(secondsToUs(sec), 0, clip.durationUs),
                        });
                      }
                    }}
                    className="w-full h-6 px-1.5 font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[3px]"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[#7c899e]">Value</span>
                  <input
                    type="number"
                    step={0.05}
                    value={Number(selectedKf.value.toFixed(3))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      if (Number.isFinite(val)) {
                        updateKeyframe(clip.id, selectedKf.id, { value: val });
                      }
                    }}
                    className="w-full h-6 px-1.5 font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[3px]"
                  />
                </label>
              </div>

              <label className="block space-y-0.5">
                <span className="text-[#7c899e]">Interpolation</span>
                <select
                  value={selectedKf.interpolation}
                  onChange={(e) =>
                    updateKeyframe(clip.id, selectedKf.id, {
                      interpolation: e.target.value as InterpolationMode,
                    })
                  }
                  className="w-full h-6 px-1.5 bg-[#0a0d12] border border-[#252e3f] rounded-[3px]"
                >
                  <option value="linear">Linear</option>
                  <option value="easeIn">Ease In</option>
                  <option value="easeOut">Ease Out</option>
                  <option value="easeInOut">Ease In Out</option>
                  <option value="step">Step (Hold)</option>
                  <option value="cubicBezier">Cubic Bezier</option>
                </select>
              </label>

              {selectedKf.interpolation === 'cubicBezier' && (
                <div className="grid grid-cols-4 gap-1 pt-1">
                  {(['x1', 'y1', 'x2', 'y2'] as const).map((axis) => {
                    const bez = selectedKf.bezier ?? { x1: 0.42, y1: 0, x2: 0.58, y2: 1 };
                    return (
                      <label key={axis} className="text-[10px] text-[#7c899e]">
                        {axis}
                        <input
                          type="number"
                          step={0.05}
                          min={axis.startsWith('x') ? 0 : -1}
                          max={axis.startsWith('x') ? 1 : 2}
                          value={bez[axis]}
                          onChange={(e) => {
                            const n = parseFloat(e.target.value);
                            if (Number.isFinite(n)) {
                              updateKeyframe(clip.id, selectedKf.id, {
                                bezier: { ...bez, [axis]: n },
                              });
                            }
                          }}
                          className="w-full h-6 px-1 font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[3px]"
                        />
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="text-[#748299] pt-2">
              No keyframes on <span className="text-[#e6ebf2]">{propMeta.label}</span> yet. Click
              &quot;Add Keyframe @ Playhead&quot; to animate.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
