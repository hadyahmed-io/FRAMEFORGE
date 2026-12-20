import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Hand,
  Lock,
  Magnet,
  Maximize2,
  MousePointer2,
  Plus,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { Microseconds, Track, TrackType } from '@shared/types';
import { MICROSECONDS_PER_SECOND } from '@shared/types';
import { clamp } from '@shared/utils';
import {
  buildTimelineContextMenu,
  resolveTimelineContextTarget,
  type TimelineCommandActions,
  type TimelineCommandContext,
  type TimelineContextTarget,
} from '@core/commands';
import { computeProjectDurationUs } from '@core/project';
import { formatDurationShort } from '@core/time';
import {
  computeTrackRows,
  hitTestTimeline,
  renderTimelineCanvas,
  RULER_HEIGHT,
  snapTimestamp,
  timeUsToX,
  xToTimeUs,
  type TimelineViewport,
} from '@core/timeline';
import { editorClipboard, editorPlaybackClock, useEditorStore } from '@stores/useEditorStore';
import { useContextMenu } from '@components/context-menu';
import { Button } from '@components/ui';

const MIN_PPS = 0.5;
const MAX_PPS = 600;
const SCROLLBAR_HEIGHT = 18;
const V_SCROLLBAR_WIDTH = 12;

function sliderToPps(sliderVal: number): number {
  return MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, clamp(sliderVal, 0, 100) / 100);
}

function ppsToSlider(pps: number): number {
  const clamped = clamp(pps, MIN_PPS, MAX_PPS);
  return (100 * Math.log(clamped / MIN_PPS)) / Math.log(MAX_PPS / MIN_PPS);
}

type ActivePointerInteraction =
  | { kind: 'scrub' }
  | {
      kind: 'pan';
      startClientX: number;
      startClientY: number;
      startScrollLeft: number;
      startScrollTop: number;
    }
  | {
      kind: 'drag-clips';
      clipIds: string[];
      originTimeUs: Microseconds;
      startX: number;
      currentDeltaUs: Microseconds;
      targetTrackId: string | null;
    }
  | {
      kind: 'trim-left';
      clipId: string;
      initialStartUs: Microseconds;
      startX: number;
    }
  | {
      kind: 'trim-right';
      clipId: string;
      initialEndUs: Microseconds;
      startX: number;
    }
  | {
      kind: 'marquee';
      startX: number;
      startY: number;
      curX: number;
      curY: number;
    };

export function TimelineWorkspace() {
  const project = useEditorStore((s) => s.project);
  const playback = useEditorStore((s) => s.playback);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const selectedTransitionId = useEditorStore((s) => s.selectedTransitionId);
  const activeTool = useEditorStore((s) => s.activeTool);
  const editInsertMode = useEditorStore((s) => s.editInsertMode);
  const pixelsPerSecond = useEditorStore((s) => s.pixelsPerSecond);
  const precisionMode = useEditorStore((s) => s.precisionMode);
  const layout = useEditorStore((s) => s.layout);
  const renderRevision = useEditorStore((s) => s.renderRevision);
  const timelineScrollRequestUs = useEditorStore((s) => s.timelineScrollRequestUs);

  const setActiveTool = useEditorStore((s) => s.setActiveTool);
  const setEditInsertMode = useEditorStore((s) => s.setEditInsertMode);
  const setPixelsPerSecond = useEditorStore((s) => s.setPixelsPerSecond);
  const setPrecisionMode = useEditorStore((s) => s.setPrecisionMode);
  const setSelectedClipIds = useEditorStore((s) => s.setSelectedClipIds);
  const selectTransition = useEditorStore((s) => s.selectTransition);
  const seek = useEditorStore((s) => s.seek);
  const updatePreferences = useEditorStore((s) => s.updatePreferences);
  const updateLayout = useEditorStore((s) => s.updateLayout);
  const setActiveContextDialog = useEditorStore((s) => s.setActiveContextDialog);
  const requestScrollToTimeUs = useEditorStore((s) => s.requestScrollToTimeUs);

  const addTrack = useEditorStore((s) => s.addTrack);
  const deleteTrack = useEditorStore((s) => s.deleteTrack);
  const reorderTracks = useEditorStore((s) => s.reorderTracks);
  const updateTrack = useEditorStore((s) => s.updateTrack);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const moveClips = useEditorStore((s) => s.moveClips);
  const trimClipStart = useEditorStore((s) => s.trimClipStart);
  const trimClipEnd = useEditorStore((s) => s.trimClipEnd);
  const splitClipsAtTime = useEditorStore((s) => s.splitClipsAtTime);
  const removeClips = useEditorStore((s) => s.removeClips);
  const duplicateSelectedClips = useEditorStore((s) => s.duplicateSelectedClips);
  const addMarkerAtPlayhead = useEditorStore((s) => s.addMarkerAtPlayhead);

  const { openMenu, closeMenu } = useContextMenu();

  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hScrollTrackRef = useRef<HTMLDivElement>(null);
  const vScrollTrackRef = useRef<HTMLDivElement>(null);

  const [viewportSize, setViewportSize] = useState({ width: 900, height: 240 });
  const [scrollLeftPx, setScrollLeftPx] = useState(0);
  const [scrollTopPx, setScrollTopPx] = useState(0);
  const [panMode, setPanMode] = useState(false);
  const [hoveredClipId, setHoveredClipId] = useState<string | null>(null);
  const [snapGuideUs, setSnapGuideUs] = useState<Microseconds | null>(null);
  const [cursorStyle, setCursorStyle] = useState<string>('default');
  const [addTrackMenuOpen, setAddTrackMenuOpen] = useState(false);

  const interactionRef = useRef<ActivePointerInteraction | null>(null);
  const hThumbDragRef = useRef<{ startX: number; startScrollLeft: number } | null>(null);
  const vThumbDragRef = useRef<{ startY: number; startScrollTop: number } | null>(null);

  const [dragGhostState, setDragGhostState] = useState<{
    clipIds: Set<string>;
    deltaUs: Microseconds;
    targetTrackId: string | null;
  } | null>(null);
  const [marqueeState, setMarqueeState] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  // ResizeObserver for crisp high-DPI canvas sizing
  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      setViewportSize({
        width: Math.max(100, Math.floor(rect.width)),
        height: Math.max(80, Math.floor(rect.height)),
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute full scrollable timeline width & vertical track extent
  const projectDurationUs = project ? computeProjectDurationUs(project) : 0;
  const totalTimelineDurationUs = Math.max(projectDurationUs + 30_000_000, 60_000_000);
  const contentWidthPx = Math.max(
    viewportSize.width,
    Math.ceil((totalTimelineDurationUs / MICROSECONDS_PER_SECOND) * pixelsPerSecond)
  );
  const maxScrollLeftPx = Math.max(0, contentWidthPx - viewportSize.width);

  const totalTracksHeight = project ? project.tracks.reduce((acc, t) => acc + t.height, 0) : 0;
  const trackAreaHeight = Math.max(40, viewportSize.height - RULER_HEIGHT);
  const maxScrollTopPx = Math.max(0, totalTracksHeight - trackAreaHeight + 24);

  // Clamp scroll offsets when zooming out or deleting tracks
  useEffect(() => {
    setScrollLeftPx((prev) => clamp(prev, 0, maxScrollLeftPx));
  }, [maxScrollLeftPx]);

  useEffect(() => {
    setScrollTopPx((prev) => clamp(prev, 0, maxScrollTopPx));
  }, [maxScrollTopPx]);

  // Honor programmatic scroll requests (e.g. "Center Clip in Timeline")
  useEffect(() => {
    if (timelineScrollRequestUs === null) return;
    const targetCenterX = (timelineScrollRequestUs / MICROSECONDS_PER_SECOND) * pixelsPerSecond;
    const nextScroll = clamp(targetCenterX - viewportSize.width * 0.35, 0, maxScrollLeftPx);
    setScrollLeftPx(nextScroll);
    requestScrollToTimeUs(null);
  }, [timelineScrollRequestUs, pixelsPerSecond, viewportSize.width, maxScrollLeftPx, requestScrollToTimeUs]);

  const viewport: TimelineViewport = {
    width: viewportSize.width,
    height: viewportSize.height,
    scrollLeftPx,
    scrollTopPx,
    pixelsPerSecond,
  };

  // Ref snapshot so direct PlaybackClock ticks repaint the Canvas 2D timeline at locked 60fps
  // without React useEffect cancelling requestAnimationFrame on every playback tick.
  const drawStateRef = useRef({
    project,
    viewport,
    maxScrollLeftPx,
    selectedClipIds,
    selectedTransitionId,
    hoveredClipId,
    snapGuideUs,
    marqueeState,
    dragGhostState,
  });
  drawStateRef.current = {
    project,
    viewport,
    maxScrollLeftPx,
    selectedClipIds,
    selectedTransitionId,
    hoveredClipId,
    snapGuideUs,
    marqueeState,
    dragGhostState,
  };

  const paintScheduledRef = useRef(false);
  const paintRafIdRef = useRef<number | null>(null);

  const scheduleCanvasPaint = () => {
    if (paintScheduledRef.current) return;
    paintScheduledRef.current = true;
    paintRafIdRef.current = requestAnimationFrame(() => {
      paintScheduledRef.current = false;
      paintRafIdRef.current = null;
      const canvas = canvasRef.current;
      const snap = drawStateRef.current;
      if (!canvas || !snap.project) return;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.floor(snap.viewport.width * dpr);
      const targetH = Math.floor(snap.viewport.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const clockState = editorPlaybackClock.getState();

      // Auto-follow playhead horizontally during playback when it nears the right viewport edge
      if (clockState.isPlaying) {
        const playheadX = timeUsToX(clockState.currentTimeUs, snap.viewport);
        if (playheadX > snap.viewport.width - 40) {
          const nextScroll = clamp(
            snap.viewport.scrollLeftPx + snap.viewport.width * 0.65,
            0,
            snap.maxScrollLeftPx
          );
          setScrollLeftPx(nextScroll);
        } else if (playheadX < 0 && snap.viewport.scrollLeftPx > 0) {
          setScrollLeftPx(Math.max(0, snap.viewport.scrollLeftPx + playheadX - 40));
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      renderTimelineCanvas(ctx, {
        viewport: snap.viewport,
        tracks: snap.project.tracks,
        clips: snap.project.clips,
        transitions: snap.project.transitions,
        markers: snap.project.markers,
        frameRate: snap.project.settings.frameRate,
        playheadUs: clockState.currentTimeUs,
        selectedClipIds: new Set(snap.selectedClipIds),
        selectedTransitionId: snap.selectedTransitionId,
        hoveredClipId: snap.hoveredClipId,
        snapGuideUs: snap.snapGuideUs,
        inPointUs: clockState.inPointUs,
        outPointUs: clockState.outPointUs,
        marqueeRect: snap.marqueeState,
        dragGhost: snap.dragGhostState,
      });
      ctx.restore();
    });
  };

  // Subscribe directly to PlaybackClock so playhead glides smoothly at 60fps
  useEffect(() => {
    const unsubscribe = editorPlaybackClock.subscribe(() => {
      scheduleCanvasPaint();
    });
    return () => {
      unsubscribe();
      if (paintRafIdRef.current !== null) {
        cancelAnimationFrame(paintRafIdRef.current);
        paintRafIdRef.current = null;
        paintScheduledRef.current = false;
      }
    };
  }, []);

  // Also repaint immediately whenever non-clock timeline state changes
  useEffect(() => {
    if (!project) return;
    scheduleCanvasPaint();
  }, [
    project,
    viewport.width,
    viewport.height,
    viewport.scrollLeftPx,
    viewport.scrollTopPx,
    viewport.pixelsPerSecond,
    selectedClipIds,
    selectedTransitionId,
    hoveredClipId,
    snapGuideUs,
    marqueeState,
    dragGhostState,
    renderRevision,
  ]);

  const fitTimelineToWindow = useCallback(() => {
    const curProject = useEditorStore.getState().project;
    if (!curProject) return;
    const durUs = Math.max(computeProjectDurationUs(curProject), 10_000_000);
    const durSec = durUs / MICROSECONDS_PER_SECOND;
    const targetPps = clamp((viewportSize.width - 48) / durSec, MIN_PPS, MAX_PPS);
    setPixelsPerSecond(targetPps);
    setScrollLeftPx(0);
  }, [viewportSize.width, setPixelsPerSecond]);

  const resetTimelineView = useCallback(() => {
    setPixelsPerSecond(70);
    setScrollLeftPx(0);
    setScrollTopPx(0);
  }, [setPixelsPerSecond]);

  const buildCommandActions = useCallback((): TimelineCommandActions => {
    const s = () => useEditorStore.getState();
    return {
      setSelectedClipIds: (ids) => s().setSelectedClipIds(ids),
      selectTransition: (id) => s().selectTransition(id),
      setSelectedAssetId: (id) => s().setSelectedAssetId(id),
      revealAssetInLibrary: (assetId) => {
        s().updateLayout({ mediaCollapsed: false });
        s().setSelectedAssetId(assetId);
        const asset = s().project?.assets.find((a) => a.id === assetId);
        if (asset) {
          s().pushToast('info', `Selected "${asset.label}" in Media Library.`);
        }
      },
      openInspectorForClip: (clipId, tab) => {
        s().updateLayout({ inspectorCollapsed: false });
        s().openInspectorForClip(clipId, tab);
      },
      openGraphEditor: () => s().updateLayout({ graphEditorOpen: true }),
      scrollToTimeUs: (timeUs) => s().requestScrollToTimeUs(timeUs),
      fitTimelineToWindow,
      resetTimelineView,

      cutClips: (clipIds) => s().cutClips(clipIds),
      copyClips: (clipIds) => s().copyClips(clipIds),
      pasteClips: (atTimeUs, preferredTrackId) => s().pasteClips(atTimeUs, preferredTrackId),
      duplicateClips: (clipIds) => s().duplicateSelectedClips(clipIds),
      removeClips: (clipIds, ripple) => s().removeClips(clipIds, ripple),
      moveClipsToTrack: (clipIds, targetTrackId) => s().moveClips(clipIds, 0, targetTrackId),
      splitClipsAtTime: (timeUs, targetClipIds) => s().splitClipsAtTime(timeUs, targetClipIds),
      trimClipStart: (clipId, newStartUs) => s().trimClipStart(clipId, newStartUs, false),
      trimClipEnd: (clipId, newEndUs) => s().trimClipEnd(clipId, newEndUs, false),
      insertGapAtTime: (trackId, atTimeUs, durationUs) =>
        s().insertGapAtTime(trackId, atTimeUs, durationUs),
      deleteGapAtTime: (trackId, atTimeUs) => s().deleteGapAtTime(trackId, atTimeUs),
      reverseClipOrder: (clipIds) => s().reverseClipOrder(clipIds),
      alignClipStarts: (clipIds) => s().alignClipStarts(clipIds),
      alignClipEnds: (clipIds) => s().alignClipEnds(clipIds),
      distributeClipsEvenly: (clipIds) => s().distributeClipsEvenly(clipIds),

      updateClipFields: (clipId, patch) => s().updateClipFields(clipId, patch),
      batchUpdateClipFields: (clipIds, patch) => s().batchUpdateClipFields(clipIds, patch),
      updateClipTransform: (clipId, patch) => s().updateClipTransform(clipId, patch),
      updateClipText: (clipId, patch) => s().updateClipText(clipId, patch),
      changeClipSpeed: (clipId, rate) => s().changeClipSpeed(clipId, rate),
      updateClipAudio: (clipId, patch) => s().updateClipAudio(clipId, patch),
      batchUpdateClipAudio: (clipIds, patch) => s().batchUpdateClipAudio(clipIds, patch),
      normalizeClipAudio: (clipId) => {
        void s().normalizeClipAudio(clipId);
      },
      detachAudio: (clipId) => s().detachAudio(clipId),
      linkClips: (clipIds) => s().linkClips(clipIds),
      unlinkClips: (clipIds) => s().unlinkClips(clipIds),
      selectLinkedClips: (clipId) => s().selectLinkedClips(clipId),
      regenerateAssetWaveform: (assetId) => {
        void s().regenerateAssetWaveform(assetId);
      },
      bringClipLayer: (clipId, dir) => s().bringClipLayer(clipId, dir),

      addEffect: (clipId, type) => s().addEffect(clipId, type),
      batchAddEffect: (clipIds, type) => s().batchAddEffect(clipIds, type),
      batchSetEffectsEnabled: (clipIds, enabled) => s().batchSetEffectsEnabled(clipIds, enabled),
      batchClearEffects: (clipIds) => s().batchClearEffects(clipIds),
      batchResetEffects: (clipIds) => s().batchResetEffects(clipIds),
      addTransitionForClip: (clipId, type, mode) => s().addTransitionForClip(clipId, type, mode),
      updateTransition: (transitionId, patch) => s().updateTransition(transitionId, patch),
      removeTransition: (transitionId) => s().removeTransition(transitionId),
      upsertKeyframe: (clipId, property, timeUs, value) =>
        s().upsertKeyframe({ clipId, property, timeUs, value }),
      removeKeyframeAtTime: (clipId, localTimeUs) => {
        const clip = s().project?.clips.find((c) => c.id === clipId);
        if (!clip) return;
        const hits = clip.keyframes.filter((kf) => Math.abs(kf.timeUs - localTimeUs) < 25_000);
        for (const kf of hits) {
          s().removeKeyframe(clipId, kf.id);
        }
      },
      copyClipKeyframes: (clipId) => s().copyClipKeyframes(clipId),
      pasteClipKeyframes: (clipId) => s().pasteClipKeyframes(clipId),
      clearClipKeyframes: (clipId, property) => s().clearClipKeyframes(clipId, property),
      copyClipAttributes: (clipId) => s().copyClipAttributes(clipId),

      insertTrackAt: (type, index) => s().insertTrackAt(type, index),
      addTrack: (type) => s().addTrack(type),
      duplicateTrack: (trackId, includeClips) => s().duplicateTrack(trackId, includeClips),
      reorderTracks: (fromIdx, toIdx) => s().reorderTracks(fromIdx, toIdx),
      updateTrack: (trackId, patch) => s().updateTrack(trackId, patch),
      deleteTrackImmediate: (trackId) => s().deleteTrack(trackId),
      removeEmptyGapsOnTrack: (trackId) => s().removeEmptyGapsOnTrack(trackId),
      deleteAllClipsOnTrack: (trackId) => s().deleteAllClipsOnTrack(trackId),
      showAllTracks: () => {
        const cur = s().project;
        if (!cur) return;
        for (const tr of cur.tracks) {
          if (!tr.visible) s().updateTrack(tr.id, { visible: true });
        }
      },

      seek: (timeUs) => s().seek(timeUs),
      playFrom: (timeUs) => {
        s().seek(timeUs);
        s().play(1);
      },
      setLoop: (loop) => s().setLoop(loop),
      setInPoint: (timeUs) => s().setInPoint(timeUs),
      setOutPoint: (timeUs) => s().setOutPoint(timeUs),
      setSnapEnabled: (enabled) => s().updatePreferences({ snapEnabled: enabled }),
      zoomIn: () => s().setPixelsPerSecond(s().pixelsPerSecond * 1.35),
      zoomOut: () => s().setPixelsPerSecond(s().pixelsPerSecond / 1.35),
      addMarkerAtTime: (timeUs, label, color) => s().addMarkerAtTime(timeUs, label, color),
      updateMarker: (markerId, patch) => s().updateMarker(markerId, patch),
      duplicateMarker: (markerId) => s().duplicateMarker(markerId),
      removeMarker: (markerId) => s().removeMarker(markerId),
      openTimelineSettings: () => s().setActiveModal('projectSettings'),

      openDialog: (dialog) => s().setActiveContextDialog(dialog),
    };
  }, [fitTimelineToWindow, resetTimelineView]);

  const openTimelineMenuForTarget = useCallback(
    (clientX: number, clientY: number, target: TimelineContextTarget, overrideSelectedIds?: string[]) => {
      const store = useEditorStore.getState();
      const curProject = store.project;
      if (!curProject) return;

      const clock = editorPlaybackClock.getState();
      const selIds = overrideSelectedIds ?? store.selectedClipIds;
      const selSet = new Set(selIds);
      const selectedClips = curProject.clips.filter((c) => selSet.has(c.id));

      const ctx: TimelineCommandContext = {
        project: curProject,
        target,
        selectedClipIds: selIds,
        selectedClips,
        playheadUs: clock.currentTimeUs,
        inPointUs: clock.inPointUs,
        outPointUs: clock.outPointUs,
        loop: clock.loop,
        activeTool: store.activeTool,
        clipboard: editorClipboard.getSnapshot(),
        assetsById: new Map(curProject.assets.map((a) => [a.id, a])),
        tracksById: new Map(curProject.tracks.map((t) => [t.id, t])),
        actions: buildCommandActions(),
      };

      const items = buildTimelineContextMenu(ctx);
      if (items.length === 0) return;

      openMenu({
        x: clientX,
        y: clientY,
        items,
        ariaLabel: `Timeline ${target.kind} context menu`,
      });
    },
    [buildCommandActions, openMenu]
  );

  if (!project) return null;

  const snapThresholdUs = Math.round(
    ((project.preferences.snapThresholdPx || 10) / Math.max(0.5, pixelsPerSecond)) *
      MICROSECONDS_PER_SECOND
  );

  const getLocalCoords = (
    e:
      | React.PointerEvent<HTMLCanvasElement>
      | React.DragEvent<HTMLCanvasElement>
      | React.MouseEvent<HTMLCanvasElement>
      | React.WheelEvent<HTMLCanvasElement>
  ) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handleCanvasContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.stopPropagation();

    const { x, y } = getLocalCoords(e);
    const clock = editorPlaybackClock.getState();
    const pointerTimeUs = xToTimeUs(x, viewport);

    const hit = hitTestTimeline(x, y, {
      viewport,
      tracks: project.tracks,
      clips: project.clips,
      transitions: project.transitions,
      markers: project.markers,
      playheadUs: clock.currentTimeUs,
    });

    const resolved = resolveTimelineContextTarget({
      hit,
      selectedClipIds,
      pointerTimeUs,
    });

    if (resolved.nextSelectedClipIds !== null) {
      setSelectedClipIds(resolved.nextSelectedClipIds);
    }

    openTimelineMenuForTarget(
      e.clientX,
      e.clientY,
      resolved.target,
      resolved.nextSelectedClipIds ?? selectedClipIds
    );
  };

  const handleTrackHeaderContextMenu = (e: React.MouseEvent<HTMLDivElement>, track: Track) => {
    e.preventDefault();
    e.stopPropagation();
    openTimelineMenuForTarget(e.clientX, e.clientY, {
      kind: 'track-header',
      track,
      pointerTimeUs: editorPlaybackClock.getState().currentTimeUs,
    });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // Never trigger drag/marquee/selection-clear on right-click; let onContextMenu handle it!
    if (e.button === 2) return;

    closeMenu();

    // Middle-mouse drag or Pan tool pans the timeline smoothly in both axes
    if (e.button === 1 || (e.button === 0 && panMode)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      interactionRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startScrollLeft: scrollLeftPx,
        startScrollTop: scrollTopPx,
      };
      setCursorStyle('grabbing');
      return;
    }

    if (e.button !== 0) return;

    const { x, y } = getLocalCoords(e);
    const clock = editorPlaybackClock.getState();
    const hit = hitTestTimeline(x, y, {
      viewport,
      tracks: project.tracks,
      clips: project.clips,
      transitions: project.transitions,
      markers: project.markers,
      playheadUs: clock.currentTimeUs,
    });

    e.currentTarget.setPointerCapture(e.pointerId);

    if (hit.kind === 'marker') {
      seek(hit.marker.timeUs);
      return;
    }

    if (hit.kind === 'ruler' || hit.kind === 'playhead') {
      interactionRef.current = { kind: 'scrub' };
      seek(hit.timeUs);
      return;
    }

    if (hit.kind === 'transition') {
      selectTransition(hit.transition.id);
      return;
    }

    if (hit.kind === 'clip-body' || hit.kind === 'clip-trim-left' || hit.kind === 'clip-trim-right') {
      const { clip, track } = hit;

      // Razor split tool cuts clip directly on click
      if (activeTool === 'razor') {
        if (!track.locked && !clip.locked) {
          splitClipsAtTime(xToTimeUs(x, viewport), [clip.id]);
        }
        return;
      }

      // Multi-selection support
      let nextSelection = selectedClipIds;
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        nextSelection = selectedClipIds.includes(clip.id)
          ? selectedClipIds.filter((id) => id !== clip.id)
          : [...selectedClipIds, clip.id];
      } else if (!selectedClipIds.includes(clip.id)) {
        nextSelection = [clip.id];
      }
      setSelectedClipIds(nextSelection);

      if (track.locked || clip.locked) return;

      if (hit.kind === 'clip-trim-left') {
        interactionRef.current = {
          kind: 'trim-left',
          clipId: clip.id,
          initialStartUs: clip.timelineStartUs,
          startX: x,
        };
      } else if (hit.kind === 'clip-trim-right') {
        interactionRef.current = {
          kind: 'trim-right',
          clipId: clip.id,
          initialEndUs: clip.timelineStartUs + clip.durationUs,
          startX: x,
        };
      } else {
        interactionRef.current = {
          kind: 'drag-clips',
          clipIds: nextSelection.length > 0 ? nextSelection : [clip.id],
          originTimeUs: clip.timelineStartUs,
          startX: x,
          currentDeltaUs: 0,
          targetTrackId: null,
        };
      }
      return;
    }

    // Clicked empty lane: seek on Alt+click or start marquee selection
    if (e.altKey) {
      seek(hit.timeUs);
      return;
    }
    setSelectedClipIds([]);
    selectTransition(null);
    interactionRef.current = { kind: 'marquee', startX: x, startY: y, curX: x, curY: y };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocalCoords(e);
    const active = interactionRef.current;
    const speedFactor = precisionMode ? 0.25 : 1;

    if (!active) {
      if (panMode) {
        setCursorStyle('grab');
        return;
      }
      const clock = editorPlaybackClock.getState();
      const hit = hitTestTimeline(x, y, {
        viewport,
        tracks: project.tracks,
        clips: project.clips,
        transitions: project.transitions,
        markers: project.markers,
        playheadUs: clock.currentTimeUs,
      });
      if (hit.kind === 'clip-trim-left' || hit.kind === 'clip-trim-right') {
        setCursorStyle('ew-resize');
        setHoveredClipId(hit.clip.id);
      } else if (hit.kind === 'clip-body') {
        setCursorStyle(activeTool === 'razor' ? 'crosshair' : 'grab');
        setHoveredClipId(hit.clip.id);
      } else if (hit.kind === 'ruler' || hit.kind === 'playhead') {
        setCursorStyle('ew-resize');
        setHoveredClipId(null);
      } else if (hit.kind === 'marker' || hit.kind === 'transition') {
        setCursorStyle('pointer');
        setHoveredClipId(null);
      } else {
        setCursorStyle('default');
        setHoveredClipId(null);
      }
      return;
    }

    if (active.kind === 'pan') {
      const dx = e.clientX - active.startClientX;
      const dy = e.clientY - active.startClientY;
      setScrollLeftPx(clamp(active.startScrollLeft - dx, 0, maxScrollLeftPx));
      setScrollTopPx(clamp(active.startScrollTop - dy, 0, maxScrollTopPx));
      return;
    }

    if (active.kind === 'scrub') {
      seek(xToTimeUs(x, viewport));
      return;
    }

    if (active.kind === 'drag-clips') {
      const dxPx = (x - active.startX) * speedFactor;
      const rawDeltaUs = Math.round((dxPx / Math.max(0.5, pixelsPerSecond)) * MICROSECONDS_PER_SECOND);
      const rawTargetStart = Math.max(0, active.originTimeUs + rawDeltaUs);
      const excludeSet = new Set(active.clipIds);

      const snapped = snapTimestamp({
        targetUs: rawTargetStart,
        clips: project.clips,
        markers: project.markers,
        playheadUs: playback.currentTimeUs,
        excludeClipIds: excludeSet,
        thresholdUs: snapThresholdUs,
        snapEnabled: project.preferences.snapEnabled && !precisionMode,
        frameRate: project.settings.frameRate,
      });

      const finalDeltaUs = snapped.snappedUs - active.originTimeUs;
      const rows = computeTrackRows(project.tracks, scrollTopPx);
      const rowUnder = rows.find((r) => y >= r.topY && y < r.bottomY);
      const targetTrackId = active.clipIds.length === 1 && rowUnder ? rowUnder.track.id : null;

      active.currentDeltaUs = finalDeltaUs;
      active.targetTrackId = targetTrackId;
      setSnapGuideUs(snapped.guideUs);
      setDragGhostState({
        clipIds: excludeSet,
        deltaUs: finalDeltaUs,
        targetTrackId,
      });
      return;
    }

    if (active.kind === 'trim-left') {
      const dxPx = (x - active.startX) * speedFactor;
      const rawStart = Math.max(
        0,
        active.initialStartUs + Math.round((dxPx / Math.max(0.5, pixelsPerSecond)) * MICROSECONDS_PER_SECOND)
      );
      const snapped = snapTimestamp({
        targetUs: rawStart,
        clips: project.clips,
        markers: project.markers,
        playheadUs: playback.currentTimeUs,
        excludeClipIds: new Set([active.clipId]),
        thresholdUs: snapThresholdUs,
        snapEnabled: project.preferences.snapEnabled && !precisionMode,
        frameRate: project.settings.frameRate,
      });
      setSnapGuideUs(snapped.guideUs);
      trimClipStart(active.clipId, snapped.snappedUs, activeTool === 'ripple' || project.preferences.rippleMode);
      return;
    }

    if (active.kind === 'trim-right') {
      const dxPx = (x - active.startX) * speedFactor;
      const rawEnd = Math.max(
        0,
        active.initialEndUs + Math.round((dxPx / Math.max(0.5, pixelsPerSecond)) * MICROSECONDS_PER_SECOND)
      );
      const snapped = snapTimestamp({
        targetUs: rawEnd,
        clips: project.clips,
        markers: project.markers,
        playheadUs: playback.currentTimeUs,
        excludeClipIds: new Set([active.clipId]),
        thresholdUs: snapThresholdUs,
        snapEnabled: project.preferences.snapEnabled && !precisionMode,
        frameRate: project.settings.frameRate,
      });
      setSnapGuideUs(snapped.guideUs);
      trimClipEnd(active.clipId, snapped.snappedUs, activeTool === 'ripple' || project.preferences.rippleMode);
      return;
    }

    if (active.kind === 'marquee') {
      active.curX = x;
      active.curY = y;
      const mx = Math.min(active.startX, x);
      const my = Math.min(active.startY, y);
      const mw = Math.abs(x - active.startX);
      const mh = Math.abs(y - active.startY);
      setMarqueeState({ x: mx, y: my, width: mw, height: mh });

      const rows = computeTrackRows(project.tracks, scrollTopPx);
      const rowMap = new Map(rows.map((r) => [r.track.id, r]));
      const hits: string[] = [];
      for (const clip of project.clips) {
        const row = rowMap.get(clip.trackId);
        if (!row) continue;
        const cx1 = timeUsToX(clip.timelineStartUs, viewport);
        const cx2 = timeUsToX(clip.timelineStartUs + clip.durationUs, viewport);
        const intersectsX = cx2 >= mx && cx1 <= mx + mw;
        const intersectsY = row.bottomY >= my && row.topY <= my + mh;
        if (intersectsX && intersectsY) hits.push(clip.id);
      }
      setSelectedClipIds(hits);
    }
  };

  const handlePointerUp = () => {
    const active = interactionRef.current;
    interactionRef.current = null;
    setSnapGuideUs(null);
    setDragGhostState(null);
    setMarqueeState(null);
    if (active?.kind === 'pan') {
      setCursorStyle(panMode ? 'grab' : 'default');
    }

    if (active && active.kind === 'drag-clips' && (active.currentDeltaUs !== 0 || active.targetTrackId)) {
      moveClips(active.clipIds, active.currentDeltaUs, active.targetTrackId ?? undefined);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocalCoords(e);

    // Ctrl / Cmd / Alt + Wheel zooms around pointer X anchor
    if (e.ctrlKey || e.metaKey || e.altKey) {
      e.preventDefault();
      const pointerUs = xToTimeUs(x, viewport);
      const factor = e.deltaY < 0 ? 1.22 : 1 / 1.22;
      const nextPps = clamp(pixelsPerSecond * factor, MIN_PPS, MAX_PPS);
      const nextContentW = Math.max(
        viewport.width,
        Math.ceil((totalTimelineDurationUs / MICROSECONDS_PER_SECOND) * nextPps)
      );
      const nextMaxScroll = Math.max(0, nextContentW - viewport.width);
      const nextScroll = clamp(
        (pointerUs / MICROSECONDS_PER_SECOND) * nextPps - x,
        0,
        nextMaxScroll
      );
      setPixelsPerSecond(nextPps);
      setScrollLeftPx(nextScroll);
      return;
    }

    // Shift + Wheel, horizontal wheel/trackpad, scrolling over ruler, or when tracks fit vertically -> scroll horizontally
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || y <= RULER_HEIGHT || maxScrollTopPx <= 0) {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      setScrollLeftPx((prev) => clamp(prev + delta, 0, maxScrollLeftPx));
    } else {
      setScrollTopPx((prev) => clamp(prev + e.deltaY, 0, maxScrollTopPx));
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const assetId = e.dataTransfer.getData('application/x-frameforge-asset');
    if (!assetId) return;
    const { x, y } = getLocalCoords(e);
    const dropTimeUs = xToTimeUs(x, viewport);
    const rows = computeTrackRows(project.tracks, scrollTopPx);
    const row = rows.find((r) => y >= r.topY && y < r.bottomY);
    addAssetToTimeline(assetId, row?.track.id, dropTimeUs);
  };

  // Horizontal scrollbar geometry & pointer handlers
  const hThumbPct = contentWidthPx > 0 ? clamp((viewport.width / contentWidthPx) * 100, 5, 100) : 100;
  const hScrollProgress = maxScrollLeftPx > 0 ? scrollLeftPx / maxScrollLeftPx : 0;
  const hThumbLeftPct = hScrollProgress * (100 - hThumbPct);
  const playheadPct =
    totalTimelineDurationUs > 0
      ? clamp((playback.currentTimeUs / totalTimelineDurationUs) * 100, 0, 100)
      : 0;

  const handleHTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || maxScrollLeftPx <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickRatio = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const thumbFraction = hThumbPct / 100;
    const centeredProgress = clamp(
      (clickRatio - thumbFraction / 2) / Math.max(0.001, 1 - thumbFraction),
      0,
      1
    );
    setScrollLeftPx(centeredProgress * maxScrollLeftPx);
  };

  const handleHThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (maxScrollLeftPx <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    hThumbDragRef.current = { startX: e.clientX, startScrollLeft: scrollLeftPx };
  };

  const handleHThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = hThumbDragRef.current;
    const trackEl = hScrollTrackRef.current;
    if (!drag || !trackEl || maxScrollLeftPx <= 0) return;
    const trackW = trackEl.getBoundingClientRect().width;
    const thumbW = Math.max(24, (hThumbPct / 100) * trackW);
    const usableW = Math.max(1, trackW - thumbW);
    const dx = e.clientX - drag.startX;
    const next = clamp(drag.startScrollLeft + (dx / usableW) * maxScrollLeftPx, 0, maxScrollLeftPx);
    setScrollLeftPx(next);
  };

  const handleHThumbPointerUp = () => {
    hThumbDragRef.current = null;
  };

  // Vertical scrollbar geometry & pointer handlers
  const vThumbPct =
    totalTracksHeight > 0 ? clamp((trackAreaHeight / (totalTracksHeight + 24)) * 100, 15, 100) : 100;
  const vScrollProgress = maxScrollTopPx > 0 ? scrollTopPx / maxScrollTopPx : 0;
  const vThumbTopPct = vScrollProgress * (100 - vThumbPct);

  const handleVThumbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (maxScrollTopPx <= 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    vThumbDragRef.current = { startY: e.clientY, startScrollTop: scrollTopPx };
  };

  const handleVThumbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = vThumbDragRef.current;
    const trackEl = vScrollTrackRef.current;
    if (!drag || !trackEl || maxScrollTopPx <= 0) return;
    const trackH = trackEl.getBoundingClientRect().height;
    const thumbH = Math.max(20, (vThumbPct / 100) * trackH);
    const usableH = Math.max(1, trackH - thumbH);
    const dy = e.clientY - drag.startY;
    setScrollTopPx(clamp(drag.startScrollTop + (dy / usableH) * maxScrollTopPx, 0, maxScrollTopPx));
  };

  const handleVThumbPointerUp = () => {
    vThumbDragRef.current = null;
  };

  const handleRequestDeleteTrack = (track: Track) => {
    const hasClips = project.clips.some((c) => c.trackId === track.id);
    if (hasClips) {
      setActiveContextDialog({ kind: 'delete-track-confirm', trackId: track.id });
    } else {
      deleteTrack(track.id);
    }
  };

  return (
    <section
      className="h-full bg-[#0d1015] border-t border-[#222a38] flex flex-col overflow-hidden select-none"
      aria-label="Timeline Workspace"
    >
      {/* Timeline Tools Bar */}
      <div className="h-9 px-2.5 bg-[#11151d] border-b border-[#202736] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="xs"
            active={!panMode && activeTool === 'select'}
            onClick={() => {
              setPanMode(false);
              setActiveTool('select');
            }}
            title="Select / Move Tool (V)"
          >
            <MousePointer2 className="h-3.5 w-3.5" />
            Select
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={!panMode && activeTool === 'razor'}
            onClick={() => {
              setPanMode(false);
              setActiveTool('razor');
            }}
            title="Razor Split Tool (C)"
          >
            <Scissors className="h-3.5 w-3.5" />
            Razor
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={panMode}
            onClick={() => setPanMode((p) => !p)}
            title="Hand / Pan Tool (or hold Middle-Mouse anywhere to drag timeline)"
            data-testid="timeline-pan-btn"
          >
            <Hand className="h-3.5 w-3.5" />
            Pan
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={project.preferences.rippleMode}
            onClick={() => updatePreferences({ rippleMode: !project.preferences.rippleMode })}
            title="Ripple Edit Mode (closes gaps on delete/trim)"
          >
            Ripple
          </Button>

          <div className="w-[1px] h-4 bg-[#252e3f] mx-1" />

          <Button
            variant="ghost"
            size="xs"
            onClick={() => splitClipsAtTime()}
            title="Split Selected Clip at Playhead (S)"
          >
            <Scissors className="h-3 w-3" />
            Split
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={selectedClipIds.length === 0}
            onClick={() => duplicateSelectedClips()}
            title="Duplicate Selected Clip (Ctrl+D)"
          >
            <Copy className="h-3 w-3" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            disabled={selectedClipIds.length === 0}
            onClick={() => removeClips(selectedClipIds)}
            title="Delete Selected Clips (Del)"
          >
            <Trash2 className="h-3 w-3 text-[#f87171]" />
          </Button>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => addMarkerAtPlayhead()}
            title="Add Timeline Marker at Playhead (M)"
          >
            <Bookmark className="h-3 w-3 text-[#22c55e]" />
          </Button>

          <div className="w-[1px] h-4 bg-[#252e3f] mx-1" />

          <Button
            variant="ghost"
            size="xs"
            active={project.preferences.snapEnabled}
            onClick={() => updatePreferences({ snapEnabled: !project.preferences.snapEnabled })}
            title="Toggle Magnetic Snapping (N)"
          >
            <Magnet className="h-3.5 w-3.5" />
            Snap
          </Button>
          <Button
            variant="ghost"
            size="xs"
            active={precisionMode}
            onClick={() => setPrecisionMode(!precisionMode)}
            title="Precision Mode (fine 0.25× drag/trim resolution)"
          >
            <Crosshair className="h-3.5 w-3.5" />
            Precision
          </Button>
          <select
            aria-label="Edit Insert Mode"
            value={editInsertMode}
            onChange={(e) => setEditInsertMode(e.target.value as 'overwrite' | 'insert')}
            title="Clip placement mode: Overwrite vs Insert"
            className="h-6 px-1.5 text-[10.5px] bg-[#0a0d12] border border-[#242d3e] rounded-[3px] text-[#a5b2c7]"
          >
            <option value="overwrite">Overwrite</option>
            <option value="insert">Insert</option>
          </select>
        </div>

        {/* Right Controls: Graph Editor, Add Track, Fit & Zoom */}
        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="xs"
            active={layout.graphEditorOpen}
            onClick={() => updateLayout({ graphEditorOpen: !layout.graphEditorOpen })}
            title="Toggle Keyframe Curve Graph Editor"
          >
            <SlidersHorizontal className="h-3 w-3 text-[#fbbf24]" />
            Curves
          </Button>

          <div className="relative">
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setAddTrackMenuOpen((o) => !o)}
            >
              <Plus className="h-3 w-3" />
              Track
            </Button>
            {addTrackMenuOpen && (
              <div className="absolute right-0 bottom-8 z-30 w-36 bg-[#141923] border border-[#2b3548] rounded-[4px] shadow-xl py-1">
                {(['video', 'overlay', 'text', 'graphics', 'audio'] as TrackType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      addTrack(type);
                      setAddTrackMenuOpen(false);
                    }}
                    className="w-full px-3 py-1.5 text-left text-[11.5px] capitalize text-[#d6dde8] hover:bg-[#1e2736] cursor-pointer"
                  >
                    + {type} Track
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 ml-1">
            <Button
              variant="ghost"
              size="xs"
              onClick={fitTimelineToWindow}
              title="Fit Entire Timeline to Window"
              data-testid="timeline-fit-btn"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setPixelsPerSecond(clamp(pixelsPerSecond / 1.35, MIN_PPS, MAX_PPS))}
              title="Zoom Out (-)"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <input
              type="range"
              aria-label="Timeline Horizontal Zoom"
              min={0}
              max={100}
              step={0.5}
              value={ppsToSlider(pixelsPerSecond)}
              onChange={(e) => setPixelsPerSecond(sliderToPps(parseFloat(e.target.value)))}
              className="ff-slider w-20"
            />
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setPixelsPerSecond(clamp(pixelsPerSecond * 1.35, MIN_PPS, MAX_PPS))}
              title="Zoom In (+)"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Track Headers + Canvas Surface */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Structural Track Header Column */}
        <div className="w-[216px] shrink-0 bg-[#10141c] border-r border-[#212937] flex flex-col overflow-hidden">
          {/* Corner Box aligning with Time Ruler */}
          <div
            className="shrink-0 bg-[#131822] border-b border-[#262f3f] px-2.5 flex items-center justify-between text-[10.5px] font-mono-tech text-[#7d8a9f]"
            style={{ height: RULER_HEIGHT }}
          >
            <span>TRACKS ({project.tracks.length})</span>
            <span>{project.clips.length} CLIPS</span>
          </div>

          {/* Track Rows synced to scrollTopPx */}
          <div
            className="flex-1 overflow-hidden relative"
            onWheel={(e) => {
              if (maxScrollTopPx > 0) {
                setScrollTopPx((prev) => clamp(prev + e.deltaY, 0, maxScrollTopPx));
              }
            }}
          >
            <div style={{ transform: `translateY(${-scrollTopPx}px)` }}>
              {project.tracks.map((track, idx) => (
                <div
                  key={track.id}
                  data-testid={`track-header-${track.id}`}
                  data-track-name={track.name}
                  style={{ height: track.height }}
                  onContextMenu={(e) => handleTrackHeaderContextMenu(e, track)}
                  className="px-2 py-1 border-b border-[#1f2633] flex flex-col justify-between bg-[#10141c] hover:bg-[#141924]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        style={track.colorTag ? { backgroundColor: track.colorTag } : undefined}
                        className={`w-1.5 h-3.5 rounded-[1px] shrink-0 ${
                          track.colorTag
                            ? ''
                            : track.type === 'audio'
                              ? 'bg-[#14b8a6]'
                              : track.type === 'text'
                                ? 'bg-[#8b5cf6]'
                                : track.type === 'graphics'
                                  ? 'bg-[#f59e0b]'
                                  : 'bg-[#3b82f6]'
                        }`}
                      />
                      <span className="text-[11px] font-medium text-[#dce3ee] truncate" title={track.name}>
                        {track.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => reorderTracks(idx, idx - 1)}
                        disabled={idx === 0}
                        title="Move track up"
                        className="p-0.5 text-[#6d7b91] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => reorderTracks(idx, idx + 1)}
                        disabled={idx === project.tracks.length - 1}
                        title="Move track down"
                        className="p-0.5 text-[#6d7b91] hover:text-white disabled:opacity-25 cursor-pointer"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteTrack(track)}
                        disabled={track.locked || project.tracks.length <= 1}
                        title="Delete track"
                        className="p-0.5 text-[#6d7b91] hover:text-[#f87171] disabled:opacity-25 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      {track.type !== 'audio' && (
                        <button
                          type="button"
                          onClick={() => updateTrack(track.id, { visible: !track.visible })}
                          title={track.visible ? 'Hide track' : 'Show track'}
                          className={`h-5 w-5 flex items-center justify-center rounded-[3px] cursor-pointer ${
                            track.visible ? 'text-[#93c5fd] bg-[#1a2638]' : 'text-[#556075] bg-[#131720]'
                          }`}
                        >
                          {track.visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { muted: !track.muted })}
                        title={track.muted ? 'Unmute track' : 'Mute track'}
                        className={`h-5 w-5 flex items-center justify-center rounded-[3px] cursor-pointer ${
                          track.muted ? 'text-[#f87171] bg-[#3b1518]' : 'text-[#8997ad] bg-[#151a24]'
                        }`}
                      >
                        {track.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                      </button>
                      {track.type === 'audio' && (
                        <button
                          type="button"
                          onClick={() => updateTrack(track.id, { solo: !track.solo })}
                          title="Solo audio track"
                          className={`h-5 px-1.5 text-[10px] font-mono-tech rounded-[3px] cursor-pointer ${
                            track.solo ? 'bg-[#854d0e] text-[#fef08a]' : 'bg-[#151a24] text-[#7c899e]'
                          }`}
                        >
                          S
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => updateTrack(track.id, { locked: !track.locked })}
                        title={track.locked ? 'Unlock track' : 'Lock track'}
                        className={`h-5 w-5 flex items-center justify-center rounded-[3px] cursor-pointer ${
                          track.locked ? 'text-[#fbbf24] bg-[#3a2a12]' : 'text-[#7c899e] bg-[#151a24]'
                        }`}
                      >
                        {track.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                      </button>
                    </div>

                    {track.type === 'audio' && (
                      <input
                        type="range"
                        aria-label={`${track.name} volume`}
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={track.volume}
                        onChange={(e) => updateTrack(track.id, { volume: parseFloat(e.target.value) })}
                        className="ff-slider w-16"
                        title={`Track gain: ${Math.round(track.volume * 100)}%`}
                      />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Left Footer Strip aligning with Horizontal Scrollbar */}
          <div
            style={{ height: SCROLLBAR_HEIGHT }}
            className="shrink-0 bg-[#0d1118] border-t border-[#1f2735] px-2 flex items-center justify-between text-[9.5px] font-mono-tech text-[#6c7a91]"
          >
            <span>LEN {formatDurationShort(projectDurationUs)}</span>
            <span>{pixelsPerSecond >= 10 ? `${Math.round(pixelsPerSecond)}` : pixelsPerSecond.toFixed(1)} px/s</span>
          </div>
        </div>

        {/* Right Side: Canvas 2D Surface + Vertical Scrollbar + Bottom Horizontal Scrollbar */}
        <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[#0d1015]">
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* High-DPI Canvas 2D Timeline Surface */}
            <div
              ref={canvasContainerRef}
              className="flex-1 min-w-0 h-full relative overflow-hidden bg-[#0d1015]"
            >
              <canvas
                ref={canvasRef}
                data-testid="timeline-canvas"
                style={{ width: viewport.width, height: viewport.height, cursor: cursorStyle }}
                className="block"
                onContextMenu={handleCanvasContextMenu}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('application/x-frameforge-asset')) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'copy';
                  }
                }}
                onDrop={handleCanvasDrop}
              />
            </div>

            {/* Vertical Track Scrollbar (visible whenever tracks overflow vertically) */}
            {maxScrollTopPx > 0 && (
              <div
                ref={vScrollTrackRef}
                style={{ width: V_SCROLLBAR_WIDTH }}
                className="shrink-0 h-full bg-[#0c1017] border-l border-[#1f2735] relative flex flex-col"
              >
                <div style={{ height: RULER_HEIGHT }} className="shrink-0 border-b border-[#1f2735]" />
                <div className="flex-1 relative">
                  <div
                    role="scrollbar"
                    aria-orientation="vertical"
                    aria-label="Timeline vertical track scroll"
                    aria-valuenow={Math.round(vScrollProgress * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    onPointerDown={handleVThumbPointerDown}
                    onPointerMove={handleVThumbPointerMove}
                    onPointerUp={handleVThumbPointerUp}
                    onPointerCancel={handleVThumbPointerUp}
                    style={{
                      top: `${vThumbTopPct}%`,
                      height: `${vThumbPct}%`,
                    }}
                    className="absolute left-[2px] right-[2px] rounded-full bg-[#2c374c] hover:bg-[#3f5070] cursor-grab active:cursor-grabbing transition-colors"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Interactive Horizontal Timeline Scrollbar / Range Navigator */}
          <div
            style={{ height: SCROLLBAR_HEIGHT }}
            className="shrink-0 bg-[#0d1118] border-t border-[#1f2735] flex items-center gap-0.5 px-0.5"
          >
            <button
              type="button"
              onClick={() => setScrollLeftPx((p) => clamp(p - viewport.width * 0.25, 0, maxScrollLeftPx))}
              disabled={scrollLeftPx <= 0}
              aria-label="Scroll timeline left"
              className="h-4 w-4 flex items-center justify-center text-[#7c899f] hover:text-white disabled:opacity-30 cursor-pointer shrink-0"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>

            <div
              ref={hScrollTrackRef}
              data-testid="timeline-h-scrollbar"
              onPointerDown={handleHTrackPointerDown}
              className="flex-1 h-3 rounded-[3px] bg-[#141923] border border-[#1f2735] relative overflow-hidden cursor-pointer"
            >
              {/* Playhead overview tick inside scrollbar */}
              <div
                style={{ left: `${playheadPct}%` }}
                className="absolute top-0 bottom-0 w-[1.5px] bg-[#ef4444]/80 pointer-events-none z-10"
              />
              {/* Draggable Horizontal Thumb */}
              <div
                data-testid="timeline-h-thumb"
                role="scrollbar"
                aria-orientation="horizontal"
                aria-label="Timeline horizontal scroll"
                aria-valuenow={Math.round(hScrollProgress * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
                onPointerDown={handleHThumbPointerDown}
                onPointerMove={handleHThumbPointerMove}
                onPointerUp={handleHThumbPointerUp}
                onPointerCancel={handleHThumbPointerUp}
                style={{
                  left: `${hThumbLeftPct}%`,
                  width: `${hThumbPct}%`,
                  minWidth: '32px',
                }}
                className={`absolute top-[1px] bottom-[1px] rounded-[2px] transition-colors ${
                  maxScrollLeftPx > 0
                    ? 'bg-[#33415a] hover:bg-[#4a5f82] cursor-grab active:cursor-grabbing border border-[#4a5d7c]/60'
                    : 'bg-[#222a3a] cursor-default'
                }`}
              />
            </div>

            <button
              type="button"
              onClick={() => setScrollLeftPx((p) => clamp(p + viewport.width * 0.25, 0, maxScrollLeftPx))}
              disabled={scrollLeftPx >= maxScrollLeftPx}
              aria-label="Scroll timeline right"
              className="h-4 w-4 flex items-center justify-center text-[#7c899f] hover:text-white disabled:opacity-30 cursor-pointer shrink-0"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
