import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Layers,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  Wand2,
} from 'lucide-react';
import { FALLBACK_FONT_FAMILIES } from '@shared/constants';
import type {
  AnimatableProperty,
  AudioFadeCurve,
  BlendMode,
  Clip,
  EffectCategory,
  EffectType,
  GraphicShapeType,
  TransformProperties,
  TransitionType,
} from '@shared/types';
import { formatBytes, formatDb } from '@shared/utils';
import { ClipAnimationTrackIndex } from '@core/animation';
import { EFFECT_DEFINITIONS, getEffectDefinition } from '@core/effects';
import { formatDurationShort, formatTimecode, secondsToUs, usToSeconds } from '@core/time';
import { TRANSITION_DEFINITIONS } from '@core/transitions';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, ScrubberField } from '@components/ui';

export function InspectorPanel() {
  const project = useEditorStore((s) => s.project);
  const playback = useEditorStore((s) => s.playback);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectedTransitionId = useEditorStore((s) => s.selectedTransitionId);
  const selectedAssetId = useEditorStore((s) => s.selectedAssetId);

  const updateClipFields = useEditorStore((s) => s.updateClipFields);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);
  const updateClipAudio = useEditorStore((s) => s.updateClipAudio);
  const updateClipText = useEditorStore((s) => s.updateClipText);
  const updateClipGraphic = useEditorStore((s) => s.updateClipGraphic);
  const changeClipSpeed = useEditorStore((s) => s.changeClipSpeed);
  const replaceClipMedia = useEditorStore((s) => s.replaceClipMedia);
  const addEffect = useEditorStore((s) => s.addEffect);
  const removeEffect = useEditorStore((s) => s.removeEffect);
  const reorderEffects = useEditorStore((s) => s.reorderEffects);
  const toggleEffect = useEditorStore((s) => s.toggleEffect);
  const updateEffectParam = useEditorStore((s) => s.updateEffectParam);
  const resetEffect = useEditorStore((s) => s.resetEffect);
  const addTransitionForClip = useEditorStore((s) => s.addTransitionForClip);
  const updateTransition = useEditorStore((s) => s.updateTransition);
  const removeTransition = useEditorStore((s) => s.removeTransition);
  const upsertKeyframe = useEditorStore((s) => s.upsertKeyframe);
  const updateLayout = useEditorStore((s) => s.updateLayout);
  const tab = useEditorStore((s) => s.inspectorTab);
  const setTab = useEditorStore((s) => s.setInspectorTab);

  const [effectCategory, setEffectCategory] = useState<EffectCategory>('color');

  if (!project) return null;

  const selectedTransition = selectedTransitionId
    ? project.transitions.find((tr) => tr.id === selectedTransitionId) ?? null
    : null;
  const selectedClip: Clip | null =
    selectedClipIds.length > 0
      ? project.clips.find((c) => c.id === selectedClipIds[0]) ?? null
      : null;
  const selectedAsset = selectedAssetId
    ? project.assets.find((a) => a.id === selectedAssetId) ?? null
    : null;

  // 1. Transition Inspector
  if (selectedTransition) {
    return (
      <aside className="h-full bg-[#11141a] border-l border-[#212835] flex flex-col overflow-hidden">
        <div className="h-9 px-3 border-b border-[#212835] bg-[#0f1218] flex items-center justify-between shrink-0">
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#fbbf24]">
            Transition Inspector
          </span>
          <Button variant="danger" size="xs" onClick={() => removeTransition(selectedTransition.id)}>
            <Trash2 className="h-3 w-3" /> Remove
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="space-y-1.5">
            <label className="block text-[11px] text-[#8d9ab0]">Transition Type</label>
            <select
              value={selectedTransition.type}
              onChange={(e) =>
                updateTransition(selectedTransition.id, { type: e.target.value as TransitionType })
              }
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
            >
              {TRANSITION_DEFINITIONS.map((def) => (
                <option key={def.type} value={def.type}>
                  {def.name}
                </option>
              ))}
            </select>
          </div>

          <ScrubberField
            label="Duration"
            value={usToSeconds(selectedTransition.durationUs)}
            min={0.1}
            max={4}
            step={0.05}
            unit="s"
            onChange={(sec) =>
              updateTransition(selectedTransition.id, { durationUs: secondsToUs(sec) })
            }
          />

          <ScrubberField
            label="Softness / Feather"
            value={selectedTransition.softness}
            min={0}
            max={1}
            step={0.02}
            onChange={(val) => updateTransition(selectedTransition.id, { softness: val })}
          />

          <div className="p-2.5 rounded-[4px] bg-[#0c0f15] border border-[#1f2634] text-[11px] text-[#8694aa] space-y-1 font-mono-tech">
            <div>Anchor Mode: {selectedTransition.position.toUpperCase()}</div>
            <div>Outgoing Clip: {selectedTransition.fromClipId ?? 'None'}</div>
            <div>Incoming Clip: {selectedTransition.toClipId ?? 'None'}</div>
          </div>
        </div>
      </aside>
    );
  }

  // 2. Clip Inspector
  if (selectedClip) {
    const clipLocalTimeUs = Math.max(
      0,
      Math.min(selectedClip.durationUs, playback.currentTimeUs - selectedClip.timelineStartUs)
    );
    const anim = new ClipAnimationTrackIndex(selectedClip.keyframes);

    const toggleKf = (property: AnimatableProperty, currentVal: number) => {
      upsertKeyframe({
        clipId: selectedClip.id,
        property,
        timeUs: clipLocalTimeUs,
        value: currentVal,
      });
    };

    const compatibleAssets = project.assets.filter(
      (a) =>
        a.status === 'ready' &&
        ((selectedClip.kind === 'audio' && a.category === 'audio') ||
          (selectedClip.kind !== 'audio' && (a.category === 'video' || a.category === 'image')))
    );

    const currentPosX = anim.evaluate('positionX', clipLocalTimeUs, selectedClip.transform.positionX);
    const currentPosY = anim.evaluate('positionY', clipLocalTimeUs, selectedClip.transform.positionY);
    const currentScaleX = anim.evaluate('scaleX', clipLocalTimeUs, selectedClip.transform.scaleX);
    const currentScaleY = anim.evaluate('scaleY', clipLocalTimeUs, selectedClip.transform.scaleY);
    const currentRot = anim.evaluate('rotation', clipLocalTimeUs, selectedClip.transform.rotation);
    const currentOpacity = anim.evaluate('opacity', clipLocalTimeUs, selectedClip.transform.opacity);
    const currentVol = anim.evaluate('volume', clipLocalTimeUs, selectedClip.audio.volume);
    const currentPan = anim.evaluate('pan', clipLocalTimeUs, selectedClip.audio.pan);

    return (
      <aside className="h-full bg-[#11141a] border-l border-[#212835] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="h-9 px-2.5 border-b border-[#212835] bg-[#0f1218] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-0.5">
            {(
              [
                ['properties', 'Clip', Sliders],
                ['effects', 'FX', Sparkles],
                ['audio', 'Audio', Volume2],
                ['transitions', 'Trans', Wand2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-2 h-7 rounded-[4px] text-[11px] font-medium flex items-center gap-1 cursor-pointer ${
                  tab === id
                    ? 'bg-[#1c2331] text-white'
                    : 'text-[#8794a9] hover:text-[#d6dde8]'
                }`}
              >
                <Icon className="h-3 w-3" />
                {label}
                {id === 'effects' && selectedClip.effects.length > 0 && (
                  <span className="text-[9.5px] font-mono-tech text-[#60a5fa]">
                    {selectedClip.effects.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          <Button
            variant="ghost"
            size="xs"
            onClick={() => updateLayout({ graphEditorOpen: true })}
            title="Open Keyframe Curve Editor"
          >
            ◆ {selectedClip.keyframes.length}
          </Button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* PROPERTIES TAB */}
          {tab === 'properties' && (
            <>
              <div className="space-y-2">
                <input
                  type="text"
                  aria-label="Clip Name"
                  value={selectedClip.name}
                  onChange={(e) => updateClipFields(selectedClip.id, { name: e.target.value })}
                  className="w-full h-7 px-2 text-[12px] font-medium bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-white"
                />

                <div className="grid grid-cols-2 gap-1.5 text-[10.5px] font-mono-tech text-[#8f9cb2] bg-[#0c0f15] p-2 rounded-[4px] border border-[#1d2432]">
                  <div>Start: {formatTimecode(selectedClip.timelineStartUs, project.settings.frameRate)}</div>
                  <div>Dur: {formatDurationShort(selectedClip.durationUs)}</div>
                  <div>Src In: {formatDurationShort(selectedClip.sourceInUs)}</div>
                  <div>Src Out: {formatDurationShort(selectedClip.sourceOutUs)}</div>
                </div>

                <ScrubberField
                  label="Playback Speed"
                  value={selectedClip.playbackRate}
                  min={0.25}
                  max={4}
                  step={0.05}
                  unit="×"
                  onChange={(rate) => changeClipSpeed(selectedClip.id, rate)}
                />

                {selectedClip.assetId && compatibleAssets.length > 1 && (
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#8d9ab0]">Source Media</label>
                    <select
                      value={selectedClip.assetId}
                      onChange={(e) => replaceClipMedia(selectedClip.id, e.target.value)}
                      className="w-full h-7 px-2 text-[11.5px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                    >
                      {compatibleAssets.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {/* Transform Section for Visual Clips */}
              {selectedClip.kind !== 'audio' && (
                <div className="space-y-2.5 pt-3 border-t border-[#1e2533]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#97a3b6]">
                      Transform
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        updateClipTransform(selectedClip.id, {
                          positionX: 0,
                          positionY: 0,
                          scaleX: 1,
                          scaleY: 1,
                          rotation: 0,
                          anchorX: 0.5,
                          anchorY: 0.5,
                          opacity: 1,
                        })
                      }
                      className="text-[10.5px] text-[#7c899e] hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" /> Reset
                    </button>
                  </div>

                  <ScrubberField
                    label="Position X"
                    value={currentPosX}
                    min={-1920}
                    max={1920}
                    step={1}
                    unit="px"
                    keyframed={anim.hasProperty('positionX')}
                    onToggleKeyframe={() => toggleKf('positionX', currentPosX)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { positionX: v })}
                  />
                  <ScrubberField
                    label="Position Y"
                    value={currentPosY}
                    min={-1080}
                    max={1080}
                    step={1}
                    unit="px"
                    keyframed={anim.hasProperty('positionY')}
                    onToggleKeyframe={() => toggleKf('positionY', currentPosY)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { positionY: v })}
                  />
                  <ScrubberField
                    label="Scale X"
                    value={currentScaleX}
                    min={0.05}
                    max={5}
                    step={0.01}
                    keyframed={anim.hasProperty('scaleX')}
                    onToggleKeyframe={() => toggleKf('scaleX', currentScaleX)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { scaleX: v })}
                  />
                  <ScrubberField
                    label="Scale Y"
                    value={currentScaleY}
                    min={0.05}
                    max={5}
                    step={0.01}
                    keyframed={anim.hasProperty('scaleY')}
                    onToggleKeyframe={() => toggleKf('scaleY', currentScaleY)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { scaleY: v })}
                  />
                  <ScrubberField
                    label="Rotation"
                    value={currentRot}
                    min={-360}
                    max={360}
                    step={0.5}
                    unit="°"
                    keyframed={anim.hasProperty('rotation')}
                    onToggleKeyframe={() => toggleKf('rotation', currentRot)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { rotation: v })}
                  />
                  <ScrubberField
                    label="Opacity"
                    value={currentOpacity}
                    min={0}
                    max={1}
                    step={0.01}
                    keyframed={anim.hasProperty('opacity')}
                    onToggleKeyframe={() => toggleKf('opacity', currentOpacity)}
                    onChange={(v) => updateClipTransform(selectedClip.id, { opacity: v })}
                  />

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <label className="block text-[10.5px] text-[#8492a8] mb-1">Blend Mode</label>
                      <select
                        value={selectedClip.transform.blendMode}
                        onChange={(e) =>
                          updateClipTransform(selectedClip.id, { blendMode: e.target.value as BlendMode })
                        }
                        className="w-full h-7 px-1.5 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                      >
                        {(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'add'] as BlendMode[]).map(
                          (m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[#8492a8] mb-1">Aspect Fit</label>
                      <select
                        value={selectedClip.transform.aspectMode}
                        onChange={(e) =>
                          updateClipTransform(selectedClip.id, {
                            aspectMode: e.target.value as TransformProperties['aspectMode'],
                          })
                        }
                        className="w-full h-7 px-1.5 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                      >
                        <option value="contain">Contain</option>
                        <option value="cover">Cover</option>
                        <option value="stretch">Stretch</option>
                        <option value="none">Native</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {/* Text Overlay Controls */}
              {selectedClip.kind === 'text' && selectedClip.text && (
                <div className="space-y-2.5 pt-3 border-t border-[#1e2533]">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#a78bfa]">
                    Typography & Panel
                  </h3>
                  <textarea
                    rows={3}
                    aria-label="Text Content"
                    value={selectedClip.text.text}
                    onChange={(e) => updateClipText(selectedClip.id, { text: e.target.value })}
                    className="w-full p-2 text-[12px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-white resize-y"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10.5px] text-[#8492a8] mb-1">Font Family</label>
                      <select
                        value={selectedClip.text.fontFamily}
                        onChange={(e) => updateClipText(selectedClip.id, { fontFamily: e.target.value })}
                        className="w-full h-7 px-1.5 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                      >
                        {FALLBACK_FONT_FAMILIES.map((f) => (
                          <option key={f} value={f}>
                            {f.split(',')[0]?.replace(/"/g, '')}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10.5px] text-[#8492a8] mb-1">Alignment</label>
                      <select
                        value={selectedClip.text.align}
                        onChange={(e) =>
                          updateClipText(selectedClip.id, {
                            align: e.target.value as 'left' | 'center' | 'right',
                          })
                        }
                        className="w-full h-7 px-1.5 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                      >
                        <option value="left">Left</option>
                        <option value="center">Center</option>
                        <option value="right">Right</option>
                      </select>
                    </div>
                  </div>
                  <ScrubberField
                    label="Font Size"
                    value={selectedClip.text.fontSize}
                    min={12}
                    max={240}
                    step={1}
                    unit="px"
                    onChange={(v) => updateClipText(selectedClip.id, { fontSize: v })}
                  />
                  <ScrubberField
                    label="Letter Spacing"
                    value={selectedClip.text.letterSpacing}
                    min={-5}
                    max={40}
                    step={0.5}
                    unit="px"
                    onChange={(v) => updateClipText(selectedClip.id, { letterSpacing: v })}
                  />
                  <ScrubberField
                    label="Line Height"
                    value={selectedClip.text.lineHeight}
                    min={0.8}
                    max={2.5}
                    step={0.05}
                    onChange={(v) => updateClipText(selectedClip.id, { lineHeight: v })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between text-[11px] text-[#97a3b6] bg-[#0c0f15] px-2 py-1 rounded-[4px] border border-[#202736]">
                      Text Color
                      <input
                        type="color"
                        value={selectedClip.text.color}
                        onChange={(e) => updateClipText(selectedClip.id, { color: e.target.value })}
                        className="h-5 w-7 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center justify-between text-[11px] text-[#97a3b6] bg-[#0c0f15] px-2 py-1 rounded-[4px] border border-[#202736]">
                      BG Panel
                      <input
                        type="color"
                        value={selectedClip.text.backgroundColor}
                        onChange={(e) =>
                          updateClipText(selectedClip.id, { backgroundColor: e.target.value })
                        }
                        className="h-5 w-7 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                  </div>
                  <ScrubberField
                    label="Panel Opacity"
                    value={selectedClip.text.backgroundOpacity}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(v) => updateClipText(selectedClip.id, { backgroundOpacity: v })}
                  />
                  <ScrubberField
                    label="Shadow Blur"
                    value={selectedClip.text.shadowBlur}
                    min={0}
                    max={40}
                    step={1}
                    unit="px"
                    onChange={(v) => updateClipText(selectedClip.id, { shadowBlur: v })}
                  />
                </div>
              )}

              {/* Graphic Overlay Controls */}
              {selectedClip.kind === 'graphic' && selectedClip.graphic && (
                <div className="space-y-2.5 pt-3 border-t border-[#1e2533]">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#f59e0b]">
                    Graphic Geometry
                  </h3>
                  <select
                    value={selectedClip.graphic.shape}
                    onChange={(e) =>
                      updateClipGraphic(selectedClip.id, { shape: e.target.value as GraphicShapeType })
                    }
                    className="w-full h-7 px-2 text-[11.5px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                  >
                    <option value="rectangle">Rectangle</option>
                    <option value="ellipse">Ellipse</option>
                    <option value="lowerThirdBar">Lower Third Bar</option>
                    <option value="frameBorder">Frame Border</option>
                    <option value="line">Line</option>
                  </select>
                  <ScrubberField
                    label="Width"
                    value={selectedClip.graphic.width}
                    min={20}
                    max={1920}
                    step={2}
                    unit="px"
                    onChange={(v) => updateClipGraphic(selectedClip.id, { width: v })}
                  />
                  <ScrubberField
                    label="Height"
                    value={selectedClip.graphic.height}
                    min={4}
                    max={1080}
                    step={2}
                    unit="px"
                    onChange={(v) => updateClipGraphic(selectedClip.id, { height: v })}
                  />
                  <ScrubberField
                    label="Fill Opacity"
                    value={selectedClip.graphic.fillOpacity}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(v) => updateClipGraphic(selectedClip.id, { fillOpacity: v })}
                  />
                  <ScrubberField
                    label="Stroke Width"
                    value={selectedClip.graphic.strokeWidth}
                    min={0}
                    max={24}
                    step={0.5}
                    unit="px"
                    onChange={(v) => updateClipGraphic(selectedClip.id, { strokeWidth: v })}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex items-center justify-between text-[11px] text-[#97a3b6] bg-[#0c0f15] px-2 py-1 rounded-[4px] border border-[#202736]">
                      Fill
                      <input
                        type="color"
                        value={selectedClip.graphic.fillColor}
                        onChange={(e) => updateClipGraphic(selectedClip.id, { fillColor: e.target.value })}
                        className="h-5 w-7 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center justify-between text-[11px] text-[#97a3b6] bg-[#0c0f15] px-2 py-1 rounded-[4px] border border-[#202736]">
                      Stroke
                      <input
                        type="color"
                        value={selectedClip.graphic.strokeColor}
                        onChange={(e) => updateClipGraphic(selectedClip.id, { strokeColor: e.target.value })}
                        className="h-5 w-7 bg-transparent border-0 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}
            </>
          )}

          {/* EFFECTS STACK TAB */}
          {tab === 'effects' && (
            <div className="space-y-3">
              {selectedClip.kind === 'audio' ? (
                <p className="text-[11.5px] text-[#7f8da3]">
                  Visual effects apply to video, image, text, and graphic clips. Use the Audio tab for gain and fades.
                </p>
              ) : (
                <>
                  {/* Add Effect Picker */}
                  <div className="p-2.5 rounded-[4px] bg-[#0c0f15] border border-[#202736] space-y-2">
                    <div className="flex items-center gap-1">
                      {(['color', 'blur', 'image', 'geometry'] as EffectCategory[]).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setEffectCategory(cat)}
                          className={`px-2 py-0.5 text-[10.5px] capitalize rounded-[3px] cursor-pointer ${
                            effectCategory === cat
                              ? 'bg-[#1e3a5f] text-[#bfdbfe]'
                              : 'text-[#8492a8] hover:bg-[#171d29]'
                          }`}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {EFFECT_DEFINITIONS.filter((d) => d.category === effectCategory).map((def) => (
                        <button
                          key={def.type}
                          type="button"
                          onClick={() => addEffect(selectedClip.id, def.type as EffectType)}
                          title={def.description}
                          className="px-2 py-1 text-[10.5px] bg-[#151b26] hover:bg-[#1f293b] border border-[#283246] rounded-[3px] text-[#dce3ee] flex items-center gap-1 cursor-pointer"
                        >
                          <Plus className="h-2.5 w-2.5 text-[#60a5fa]" />
                          {def.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Active Effect Stack */}
                  {selectedClip.effects.length === 0 ? (
                    <div className="py-6 text-center text-[11.5px] text-[#6d7b91]">
                      No effects applied. Choose an effect above to append to the deterministic stack.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {selectedClip.effects.map((fx, idx) => {
                        const def = getEffectDefinition(fx.type);
                        return (
                          <div
                            key={fx.id}
                            className="p-2.5 rounded-[4px] bg-[#0c1017] border border-[#232b3a] space-y-2.5"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <label className="flex items-center gap-1.5 text-[12px] font-medium text-[#e6ebf2] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={fx.enabled}
                                  onChange={() => toggleEffect(selectedClip.id, fx.id)}
                                />
                                {def.name}
                              </label>
                              <div className="flex items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => reorderEffects(selectedClip.id, idx, idx - 1)}
                                  className="p-1 text-[#7b899f] hover:text-white disabled:opacity-25 cursor-pointer"
                                  title="Move effect up"
                                >
                                  <ArrowUp className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === selectedClip.effects.length - 1}
                                  onClick={() => reorderEffects(selectedClip.id, idx, idx + 1)}
                                  className="p-1 text-[#7b899f] hover:text-white disabled:opacity-25 cursor-pointer"
                                  title="Move effect down"
                                >
                                  <ArrowDown className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => resetEffect(selectedClip.id, fx.id)}
                                  className="p-1 text-[#7b899f] hover:text-white cursor-pointer"
                                  title="Reset effect parameters"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeEffect(selectedClip.id, fx.id)}
                                  className="p-1 text-[#7b899f] hover:text-[#f87171] cursor-pointer"
                                  title="Remove effect"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            {fx.enabled && (
                              <div className="space-y-2">
                                {def.parameters.map((param) => {
                                  const rawVal = fx.params[param.key] ?? param.defaultValue;
                                  if (param.type === 'boolean') {
                                    return (
                                      <label
                                        key={param.key}
                                        className="flex items-center justify-between text-[11px] text-[#97a3b6]"
                                      >
                                        <span>{param.label}</span>
                                        <input
                                          type="checkbox"
                                          checked={Boolean(rawVal)}
                                          onChange={(e) =>
                                            updateEffectParam(selectedClip.id, fx.id, param.key, e.target.checked)
                                          }
                                        />
                                      </label>
                                    );
                                  }
                                  const propKey = `effect:${fx.id}:${param.key}` as const;
                                  const val = anim.evaluate(propKey, clipLocalTimeUs, Number(rawVal));
                                  return (
                                    <ScrubberField
                                      key={param.key}
                                      label={param.label}
                                      value={val}
                                      min={param.min ?? -1}
                                      max={param.max ?? 1}
                                      step={param.step ?? 0.01}
                                      unit={param.unit}
                                      keyframed={anim.hasProperty(propKey)}
                                      onToggleKeyframe={
                                        param.animatable ? () => toggleKf(propKey, val) : undefined
                                      }
                                      onChange={(v) =>
                                        updateEffectParam(selectedClip.id, fx.id, param.key, v)
                                      }
                                    />
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* AUDIO TAB */}
          {tab === 'audio' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-[#d6dde8]">Clip Audio Mixer</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tech text-[11px] text-[#2dd4bf]">
                    {formatDb(selectedClip.audio.muted ? 0 : currentVol)}
                  </span>
                  <Button
                    variant={selectedClip.audio.muted ? 'danger' : 'secondary'}
                    size="xs"
                    onClick={() =>
                      updateClipAudio(selectedClip.id, { muted: !selectedClip.audio.muted })
                    }
                  >
                    {selectedClip.audio.muted ? 'Muted' : 'Mute'}
                  </Button>
                </div>
              </div>

              <ScrubberField
                label="Volume Gain"
                value={currentVol}
                min={0}
                max={2}
                step={0.02}
                keyframed={anim.hasProperty('volume')}
                onToggleKeyframe={() => toggleKf('volume', currentVol)}
                onChange={(v) => updateClipAudio(selectedClip.id, { volume: v })}
              />

              <ScrubberField
                label="Stereo Pan"
                value={currentPan}
                min={-1}
                max={1}
                step={0.02}
                keyframed={anim.hasProperty('pan')}
                onToggleKeyframe={() => toggleKf('pan', currentPan)}
                onChange={(v) => updateClipAudio(selectedClip.id, { pan: v })}
              />

              <div className="pt-2 border-t border-[#1e2533] space-y-2.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#97a3b6]">
                  Audio Fades
                </h4>
                <ScrubberField
                  label="Fade In"
                  value={usToSeconds(selectedClip.audio.fadeInUs)}
                  min={0}
                  max={Math.max(0.1, usToSeconds(selectedClip.durationUs))}
                  step={0.05}
                  unit="s"
                  onChange={(sec) =>
                    updateClipAudio(selectedClip.id, { fadeInUs: secondsToUs(sec) })
                  }
                />
                <select
                  aria-label="Fade In Curve"
                  value={selectedClip.audio.fadeInCurve}
                  onChange={(e) =>
                    updateClipAudio(selectedClip.id, { fadeInCurve: e.target.value as AudioFadeCurve })
                  }
                  className="w-full h-7 px-2 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                >
                  <option value="linear">Fade In: Linear</option>
                  <option value="exponential">Fade In: Exponential</option>
                  <option value="logarithmic">Fade In: Logarithmic</option>
                  <option value="sCurve">Fade In: S-Curve</option>
                </select>

                <ScrubberField
                  label="Fade Out"
                  value={usToSeconds(selectedClip.audio.fadeOutUs)}
                  min={0}
                  max={Math.max(0.1, usToSeconds(selectedClip.durationUs))}
                  step={0.05}
                  unit="s"
                  onChange={(sec) =>
                    updateClipAudio(selectedClip.id, { fadeOutUs: secondsToUs(sec) })
                  }
                />
                <select
                  aria-label="Fade Out Curve"
                  value={selectedClip.audio.fadeOutCurve}
                  onChange={(e) =>
                    updateClipAudio(selectedClip.id, { fadeOutCurve: e.target.value as AudioFadeCurve })
                  }
                  className="w-full h-7 px-2 text-[11px] bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
                >
                  <option value="linear">Fade Out: Linear</option>
                  <option value="exponential">Fade Out: Exponential</option>
                  <option value="logarithmic">Fade Out: Logarithmic</option>
                  <option value="sCurve">Fade Out: S-Curve</option>
                </select>
              </div>
            </div>
          )}

          {/* TRANSITIONS TAB */}
          {tab === 'transitions' && (
            <div className="space-y-2.5">
              <p className="text-[11px] text-[#8492a8]">
                Apply a transition between this clip and an adjacent clip on the same track, or attach as an In/Out edge transition.
              </p>
              {TRANSITION_DEFINITIONS.map((def) => (
                <div
                  key={def.type}
                  className="p-2.5 rounded-[4px] bg-[#0c0f15] border border-[#202736] space-y-1.5"
                >
                  <div className="text-[12px] font-medium text-[#e6ebf2]">{def.name}</div>
                  <div className="text-[10.5px] text-[#7a879d]">{def.description}</div>
                  <div className="flex items-center gap-1.5 pt-1">
                    {def.supportsBetween && (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => addTransitionForClip(selectedClip.id, def.type, 'between')}
                      >
                        Cut / Join
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => addTransitionForClip(selectedClip.id, def.type, 'in')}
                    >
                      Fade In
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => addTransitionForClip(selectedClip.id, def.type, 'out')}
                    >
                      Fade Out
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>
    );
  }

  // 3. Asset Metadata Inspector when a Media Asset is selected
  if (selectedAsset) {
    const m = selectedAsset.metadata;
    return (
      <aside className="h-full bg-[#11141a] border-l border-[#212835] flex flex-col overflow-hidden">
        <div className="h-9 px-3 border-b border-[#212835] bg-[#0f1218] flex items-center shrink-0">
          <span className="text-[11.5px] font-semibold uppercase tracking-wider text-[#97a3b6]">
            Media Metadata
          </span>
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {selectedAsset.posterDataUrl && (
            <img
              src={selectedAsset.posterDataUrl}
              alt={selectedAsset.label}
              className="w-full h-32 object-cover rounded-[4px] border border-[#232b39] bg-black"
            />
          )}
          <div className="text-[13px] font-semibold text-white">{selectedAsset.label}</div>
          <dl className="grid grid-cols-2 gap-y-1.5 gap-x-2 text-[11px] font-mono-tech bg-[#0c0f15] p-2.5 rounded-[4px] border border-[#1f2634]">
            <MetaRow label="File" value={m.fileName} />
            <MetaRow label="Size" value={formatBytes(m.fileSize)} />
            <MetaRow label="Container" value={m.containerFormat ?? 'Unavailable'} />
            <MetaRow label="MIME" value={m.mimeType} />
            <MetaRow label="Duration" value={m.durationUs !== null ? formatDurationShort(m.durationUs) : 'N/A'} />
            <MetaRow
              label="Resolution"
              value={m.width && m.height ? `${m.width}×${m.height}` : 'Unavailable'}
            />
            <MetaRow label="Frame Rate" value={m.frameRate ? `${m.frameRate} fps` : 'Unavailable'} />
            <MetaRow label="Video Codec" value={m.videoCodec ?? 'Unavailable'} />
            <MetaRow label="Audio Codec" value={m.audioCodec ?? 'Unavailable'} />
            <MetaRow
              label="Audio"
              value={
                m.audioSampleRate
                  ? `${m.audioSampleRate} Hz / ${m.audioChannels ?? '?'} ch`
                  : 'Unavailable'
              }
            />
            <MetaRow label="Storage" value={selectedAsset.storageBackend.toUpperCase()} />
            <MetaRow label="Status" value={selectedAsset.status.toUpperCase()} />
          </dl>
        </div>
      </aside>
    );
  }

  // Empty Inspector State
  return (
    <aside className="h-full bg-[#11141a] border-l border-[#212835] flex flex-col items-center justify-center p-6 text-center">
      <Layers className="h-7 w-7 text-[#3b475d] mb-2" />
      <p className="text-[12px] font-medium text-[#97a3b6]">Inspector</p>
      <p className="text-[11px] text-[#647084] mt-1">
        Select a clip, transition, or media asset to inspect transforms, color effects, audio mix, and keyframes.
      </p>
    </aside>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-[#6f7d94]">{label}</dt>
      <dd className="text-[#dce3ee] truncate text-right" title={value}>
        {value}
      </dd>
    </>
  );
}
