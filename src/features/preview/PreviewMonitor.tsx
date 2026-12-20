import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FastForward,
  Pause,
  Play,
  Repeat,
  Rewind,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PreviewQuality } from '@shared/types';
import { evaluateCompositionAtTime, previewQualityToScale } from '@core/composition';
import { computeProjectDurationUs } from '@core/project';
import { formatFrameRate, formatTimecode } from '@core/time';
import {
  editorAudioEngine,
  editorCompositionRenderer,
  editorFrameProvider,
  editorPlaybackClock,
  useEditorStore,
} from '@stores/useEditorStore';
import { Button } from '@components/ui';

export function PreviewMonitor() {
  const project = useEditorStore((s) => s.project);
  const playback = useEditorStore((s) => s.playback);
  const previewQuality = useEditorStore((s) => s.previewQuality);
  const renderRevision = useEditorStore((s) => s.renderRevision);
  const masterVolume = useEditorStore((s) => s.masterVolume);
  const masterMuted = useEditorStore((s) => s.masterMuted);

  const togglePlay = useEditorStore((s) => s.togglePlay);
  const stop = useEditorStore((s) => s.stop);
  const seek = useEditorStore((s) => s.seek);
  const stepFrames = useEditorStore((s) => s.stepFrames);
  const shuttle = useEditorStore((s) => s.shuttle);
  const setLoop = useEditorStore((s) => s.setLoop);
  const setInPoint = useEditorStore((s) => s.setInPoint);
  const setOutPoint = useEditorStore((s) => s.setOutPoint);
  const setPreviewQuality = useEditorStore((s) => s.setPreviewQuality);
  const setMasterVolume = useEditorStore((s) => s.setMasterVolume);
  const setMasterMuted = useEditorStore((s) => s.setMasterMuted);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderInFlightRef = useRef(false);
  const pendingRenderRef = useRef(false);
  const mountedRef = useRef(true);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [vuLevel, setVuLevel] = useState(0);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: Math.max(0, rect.width - 24), height: Math.max(0, rect.height - 24) });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const durationUs = project ? computeProjectDurationUs(project) : 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /**
   * Coalesced non-cancelling frame painter.
   * Never cancels an in-flight decode on incoming clock ticks; instead finishes the
   * frame cleanly and immediately paints the latest timestamp if queued.
   */
  const requestCompositionRender = useCallback(() => {
    if (renderInFlightRef.current) {
      pendingRenderRef.current = true;
      return;
    }

    const run = async () => {
      renderInFlightRef.current = true;
      try {
        do {
          pendingRenderRef.current = false;
          if (!mountedRef.current) break;

          const canvas = canvasRef.current;
          const store = useEditorStore.getState();
          const currentProject = store.project;
          if (!canvas || !currentProject) break;

          const scale = previewQualityToScale(store.previewQuality);
          const renderW = Math.max(160, Math.round(currentProject.settings.resolution.width * scale));
          const renderH = Math.max(90, Math.round(currentProject.settings.resolution.height * scale));

          if (canvas.width !== renderW || canvas.height !== renderH) {
            canvas.width = renderW;
            canvas.height = renderH;
          }
          const ctx = canvas.getContext('2d');
          if (!ctx) break;

          const clockState = editorPlaybackClock.getState();
          const layers = evaluateCompositionAtTime(currentProject, clockState.currentTimeUs);
          const activeVideoSync = layers
            .filter((l) => l.clip.kind === 'video' && l.clip.assetId)
            .map((l) => ({
              assetId: l.clip.assetId!,
              sourceTimeUs: l.sourceTimeUs,
              effectiveRate: l.clip.playbackRate * clockState.playbackRate,
            }));

          editorFrameProvider.syncVideoPlayback(activeVideoSync, clockState.isPlaying);

          await editorCompositionRenderer.renderFrame(
            currentProject,
            clockState.currentTimeUs,
            ctx,
            editorFrameProvider,
            {
              width: renderW,
              height: renderH,
              projectWidth: currentProject.settings.resolution.width,
              projectHeight: currentProject.settings.resolution.height,
              backgroundColor: currentProject.settings.backgroundColor,
              isPlaying: clockState.isPlaying,
            }
          );
        } while (pendingRenderRef.current && mountedRef.current);
      } finally {
        renderInFlightRef.current = false;
      }
    };

    void run();
  }, []);

  // Re-render on edits, project load, or preview quality change
  useEffect(() => {
    if (!project) return;
    requestCompositionRender();
  }, [project, previewQuality, renderRevision, requestCompositionRender]);

  // Direct subscription to PlaybackClock (decoupled from React effect teardown so playback never cancels frames!)
  useEffect(() => {
    const unsubscribe = editorPlaybackClock.subscribe(() => {
      requestCompositionRender();
    });
    return unsubscribe;
  }, [requestCompositionRender]);

  // Live audio VU meter during playback
  useEffect(() => {
    if (!playback.isPlaying) {
      setVuLevel(0);
      return;
    }
    let raf = 0;
    const poll = () => {
      setVuLevel(editorAudioEngine.getMeterLevel());
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [playback.isPlaying]);

  if (!project) return null;

  const { width: projW, height: projH } = project.settings.resolution;
  const aspect = projW / Math.max(1, projH);

  // Compute exact pixel-accurate centered aspect-fitted frame inside the stage
  let boxStyle: CSSProperties;
  if (stageSize.width > 0 && stageSize.height > 0) {
    const scale = Math.min(stageSize.width / projW, stageSize.height / projH);
    boxStyle = {
      width: `${Math.max(160, Math.floor(projW * scale))}px`,
      height: `${Math.max(90, Math.floor(projH * scale))}px`,
    };
  } else {
    boxStyle = { aspectRatio: `${aspect}`, width: '100%', maxHeight: '100%' };
  }

  return (
    <section className="flex-1 min-w-0 bg-[#0b0d11] flex flex-col overflow-hidden select-none">
      {/* Monitor Top Info Bar */}
      <div className="h-8 px-3 border-b border-[#1d2431] bg-[#0f131a] flex items-center justify-between text-[11px] shrink-0">
        <div className="flex items-center gap-2.5 font-mono-tech text-[#8f9cb2]">
          <span className="text-[#cbd5e1] font-medium">PROGRAM</span>
          <span>
            {projW}×{projH}
          </span>
          <span>{formatFrameRate(project.settings.frameRate)} fps</span>
          <span className="px-1.5 py-0.5 rounded-[3px] bg-[#161c27] text-[#7dd3fc] text-[10px]">
            FX: {editorCompositionRenderer.effectBackend.toUpperCase()}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[10.5px] text-[#738096]">Preview Quality</span>
          <select
            aria-label="Preview Quality"
            value={previewQuality}
            onChange={(e) => setPreviewQuality(e.target.value as PreviewQuality)}
            className="h-6 px-1.5 text-[11px] font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[3px] text-[#d8e0ec]"
          >
            <option value="full">Full (100%)</option>
            <option value="half">Half (50%)</option>
            <option value="quarter">Quarter (25%)</option>
          </select>
        </div>
      </div>

      {/* Viewport Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 flex items-center justify-center p-3 bg-[#080a0d] relative overflow-hidden"
      >
        <div
          className="relative shadow-2xl border border-[#222a38] bg-black flex items-center justify-center overflow-hidden"
          style={boxStyle}
        >
          <canvas
            ref={canvasRef}
            data-testid="preview-canvas"
            className="w-full h-full block"
          />
          {project.clips.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center px-6">
              <span className="text-[12px] font-mono-tech text-[#647084] tracking-wider">
                NO ACTIVE CLIPS ON TIMELINE
              </span>
              <span className="text-[11px] text-[#4b566a] mt-1">
                Import media or add a Title from the left panel to begin editing
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Transport & Audio Monitor Bar */}
      <div className="h-11 px-3 border-t border-[#1e2533] bg-[#10141b] flex items-center justify-between gap-3 shrink-0">
        {/* Timecode Display */}
        <div className="flex items-center gap-2 min-w-[195px]">
          <span
            data-testid="current-timecode"
            className="font-mono-tech text-[14px] font-semibold text-[#60a5fa] tracking-tight"
          >
            {formatTimecode(playback.currentTimeUs, project.settings.frameRate)}
          </span>
          <span className="text-[#4a5568] font-mono-tech text-[11px]">/</span>
          <span className="font-mono-tech text-[11.5px] text-[#7d8a9f]">
            {formatTimecode(durationUs, project.settings.frameRate)}
          </span>
          {Math.abs(playback.playbackRate - 1) > 0.01 && playback.isPlaying && (
            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#1e293b] text-[#fbbf24] text-[10px] font-mono-tech">
              {playback.playbackRate}×
            </span>
          )}
        </div>

        {/* Center Transport Controls */}
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="xs" onClick={() => seek(0)} title="Jump to Start (Home)">
            <SkipBack className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="xs" onClick={() => stepFrames(-1)} title="Previous Frame (←)">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="xs" onClick={() => shuttle('reverse')} title="Shuttle Reverse (J)">
            <Rewind className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={togglePlay}
            aria-label={playback.isPlaying ? 'Pause' : 'Play'}
            title="Play / Pause (Space)"
            className="w-9"
          >
            {playback.isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </Button>
          <Button variant="ghost" size="xs" onClick={stop} title="Stop (K)">
            <Square className="h-3 w-3" />
          </Button>
          <Button variant="ghost" size="xs" onClick={() => shuttle('forward')} title="Shuttle Forward (L)">
            <FastForward className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="xs" onClick={() => stepFrames(1)} title="Next Frame (→)">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="xs" onClick={() => seek(durationUs)} title="Jump to End (End)">
            <SkipForward className="h-3.5 w-3.5" />
          </Button>

          <div className="w-[1px] h-4 bg-[#252d3d] mx-1" />

          <Button
            variant="ghost"
            size="xs"
            active={playback.loop}
            onClick={() => setLoop(!playback.loop)}
            title="Toggle Loop Playback"
          >
            <Repeat className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={playback.inPointUs !== null}
            onClick={() =>
              setInPoint(playback.inPointUs === playback.currentTimeUs ? null : playback.currentTimeUs)
            }
            title="Set In Point (I)"
            className="font-mono-tech text-[10.5px]"
          >
            I
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={playback.outPointUs !== null}
            onClick={() =>
              setOutPoint(playback.outPointUs === playback.currentTimeUs ? null : playback.currentTimeUs)
            }
            title="Set Out Point (O)"
            className="font-mono-tech text-[10.5px]"
          >
            O
          </Button>
        </div>

        {/* Right Audio Meter & Master Volume */}
        <div className="flex items-center gap-2 min-w-[165px] justify-end">
          {/* Mini VU Bar */}
          <div
            className="w-16 h-2 bg-[#0a0d12] border border-[#232b39] rounded-[2px] overflow-hidden"
            title="Master Output Peak Meter"
          >
            <div
              className="h-full transition-[width] duration-75"
              style={{
                width: `${Math.min(100, vuLevel * 100)}%`,
                backgroundColor: vuLevel > 0.85 ? '#ef4444' : vuLevel > 0.65 ? '#f59e0b' : '#22c55e',
              }}
            />
          </div>
          <button
            type="button"
            onClick={() => setMasterMuted(!masterMuted)}
            aria-label={masterMuted ? 'Unmute master audio' : 'Mute master audio'}
            className="text-[#94a3b8] hover:text-white cursor-pointer"
          >
            {masterMuted || masterVolume === 0 ? (
              <VolumeX className="h-3.5 w-3.5 text-[#f87171]" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" />
            )}
          </button>
          <input
            type="range"
            aria-label="Master Volume"
            min={0}
            max={1.5}
            step={0.05}
            value={masterMuted ? 0 : masterVolume}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (masterMuted && v > 0) setMasterMuted(false);
              setMasterVolume(v);
            }}
            className="ff-slider w-16"
          />
        </div>
      </div>
    </section>
  );
}
