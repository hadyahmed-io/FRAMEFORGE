import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  Film,
  HardDrive,
  Keyboard,
  Loader2,
  PanelLeft,
  PanelRight,
  Redo2,
  RotateCcw,
  Save,
  Settings,
  Sliders,
  Undo2,
} from 'lucide-react';
import { clamp, formatBytes } from '@shared/utils';
import { formatFrameRate } from '@core/time';
import { useShortcutManager } from '../../hooks/useShortcutManager';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, ResizeHandle } from '@components/ui';
import { ContextMenuProvider } from '@components/context-menu';
import { ExportModal } from '@features/export/ExportModal';
import { GraphEditorPanel } from '@features/graph-editor/GraphEditorPanel';
import { InspectorPanel } from '@features/inspector/InspectorPanel';
import { MediaLibraryPanel } from '@features/media-library/MediaLibraryPanel';
import { PreviewMonitor } from '@features/preview/PreviewMonitor';
import {
  ProjectSettingsModal,
  SettingsModal,
  ShortcutsModal,
} from '@features/settings/SettingsModals';
import { TimelineContextDialogs } from '@features/timeline/TimelineContextDialogs';
import { TimelineWorkspace } from '@features/timeline/TimelineWorkspace';

export function EditorWorkspace() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();

  const project = useEditorStore((s) => s.project);
  const loadingProject = useEditorStore((s) => s.loadingProject);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const history = useEditorStore((s) => s.history);
  const playback = useEditorStore((s) => s.playback);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const layout = useEditorStore((s) => s.layout);
  const activeModal = useEditorStore((s) => s.activeModal);
  const storageInfo = useEditorStore((s) => s.storageInfo);

  const openProjectById = useEditorStore((s) => s.openProjectById);
  const closeActiveProject = useEditorStore((s) => s.closeActiveProject);
  const openOrCreateDemoProject = useEditorStore((s) => s.openOrCreateDemoProject);
  const refreshDiagnostics = useEditorStore((s) => s.refreshDiagnostics);
  const saveActiveProject = useEditorStore((s) => s.saveActiveProject);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const pause = useEditorStore((s) => s.pause);
  const updateLayout = useEditorStore((s) => s.updateLayout);
  const setActiveModal = useEditorStore((s) => s.setActiveModal);

  useShortcutManager(Boolean(project));

  useEffect(() => {
    void refreshDiagnostics();
  }, [refreshDiagnostics]);

  useEffect(() => {
    if (!projectId) return;
    if (project?.id === projectId) return;
    void openProjectById(projectId).then((loaded) => {
      if (!loaded) navigate('/');
    });
  }, [projectId, project?.id, openProjectById, navigate]);

  // Pause playback cleanly if browser tab becomes hidden
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) pause();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [pause]);

  if (loadingProject || !project) {
    return (
      <div className="h-full w-full bg-[#0a0c10] flex flex-col items-center justify-center gap-3 text-[#97a3b6]">
        <Loader2 className="h-6 w-6 animate-spin text-[#3b82f6]" />
        <span className="text-[12.5px] font-mono-tech">Loading FRAMEFORGE project…</span>
      </div>
    );
  }

  const missingAssetCount = project.assets.filter((a) => a.status === 'missing').length;

  return (
    <ContextMenuProvider projectId={project.id}>
    <div className="h-full w-full bg-[#0a0c10] text-[#e6ebf2] flex flex-col overflow-hidden">
      {/* Narrow-screen compatibility guard */}
      <div className="flex md:hidden h-full w-full flex-col items-center justify-center p-6 text-center gap-3 bg-[#0a0c10]">
        <Film className="h-8 w-8 text-[#3b82f6]" />
        <h1 className="text-[16px] font-semibold text-white">Desktop Viewport Recommended</h1>
        <p className="text-[12.5px] text-[#8d9ab0] max-w-sm">
          FRAMEFORGE is a multi-track non-linear video editor designed for desktop screens (≥ 768px
          wide). Please maximize your browser window or switch to a desktop display.
        </p>
        <Button variant="secondary" onClick={() => navigate('/')}>
          Return to Project Hub
        </Button>
      </div>

      {/* Full Desktop NLE Workspace */}
      <div className="hidden md:flex flex-col h-full w-full overflow-hidden">
        {/* TOP TOOLBAR */}
        <header className="h-11 px-3 bg-[#0f131a] border-b border-[#202736] flex items-center justify-between gap-3 shrink-0 select-none">
          {/* Left: Brand + Project Identity + Save Status */}
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                void saveActiveProject(false);
                closeActiveProject();
                navigate('/');
              }}
              title="Back to Project Hub"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </Button>

            <div className="flex items-center gap-1.5 pr-2 border-r border-[#222a38]">
              <div className="h-6 w-6 rounded-[4px] bg-[#1e3a5f] border border-[#3b82f6]/60 flex items-center justify-center">
                <Film className="h-3.5 w-3.5 text-[#93c5fd]" />
              </div>
              <span className="font-semibold text-[11.5px] tracking-[0.12em] text-[#dce3ee] hidden lg:inline">
                FRAMEFORGE
              </span>
            </div>

            <button
              type="button"
              onClick={() => setActiveModal('projectSettings')}
              className="flex items-center gap-1.5 px-2 py-1 rounded-[4px] hover:bg-[#19202d] min-w-0 cursor-pointer"
              title="Edit Sequence & Project Settings"
            >
              <span className="font-medium text-[12.5px] text-white truncate max-w-[200px]">
                {project.name}
              </span>
              <Sliders className="h-3 w-3 text-[#6c7a91] shrink-0" />
            </button>

            <span
              data-testid="save-status-badge"
              className={`text-[10.5px] font-mono-tech px-1.5 py-0.5 rounded-[3px] flex items-center gap-1 shrink-0 ${
                saveStatus === 'saved'
                  ? 'text-[#4ade80] bg-[#0f291c]'
                  : saveStatus === 'saving'
                    ? 'text-[#93c5fd] bg-[#16253b]'
                    : saveStatus === 'error'
                      ? 'text-[#f87171] bg-[#3b1518]'
                      : 'text-[#fbbf24] bg-[#36270c]'
              }`}
            >
              {saveStatus === 'saved' && <Check className="h-3 w-3" />}
              {saveStatus === 'saving' && <Loader2 className="h-3 w-3 animate-spin" />}
              {saveStatus.toUpperCase()}
            </span>
          </div>

          {/* Center: History & Panel Layout Toggles */}
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="xs"
              disabled={!history.canUndo}
              onClick={undo}
              title={history.undoLabel ? `Undo: ${history.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Undo</span>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              disabled={!history.canRedo}
              onClick={redo}
              title={history.redoLabel ? `Redo: ${history.redoLabel} (Ctrl+Shift+Z)` : 'Redo (Ctrl+Shift+Z)'}
            >
              <Redo2 className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Redo</span>
            </Button>

            <div className="w-[1px] h-4 bg-[#242d3e] mx-1" />

            <Button
              variant="ghost"
              size="xs"
              active={!layout.mediaCollapsed}
              onClick={() => updateLayout({ mediaCollapsed: !layout.mediaCollapsed })}
              title="Toggle Media Library Panel"
            >
              <PanelLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              active={!layout.inspectorCollapsed}
              onClick={() => updateLayout({ inspectorCollapsed: !layout.inspectorCollapsed })}
              title="Toggle Inspector Panel"
            >
              <PanelRight className="h-3.5 w-3.5" />
            </Button>
          </div>

          {/* Right: Save, Reset Demo, Shortcuts, Settings, Export */}
          <div className="flex items-center gap-1.5">
            {project.isDemoProject && (
              <Button
                variant="ghost"
                size="xs"
                onClick={async () => {
                  const resetDoc = await openOrCreateDemoProject(true);
                  navigate(`/editor/${resetDoc.id}`, { replace: true });
                }}
                title="Reset demonstration project to initial state"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">Reset Demo</span>
              </Button>
            )}
            <Button
              variant="secondary"
              size="xs"
              onClick={() => void saveActiveProject(true)}
              title="Save Project & Create Backup (Ctrl+S)"
            >
              <Save className="h-3.5 w-3.5" />
              Save
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setActiveModal('shortcuts')}
              title="Keyboard Shortcuts (?)"
            >
              <Keyboard className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setActiveModal('settings')}
              title="Settings, Packaging & Browser Capabilities"
            >
              <Settings className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setActiveModal('export')}
              title="Render & Export Video (Ctrl+E)"
            >
              <Download className="h-3.5 w-3.5" />
              Export
            </Button>
          </div>
        </header>

        {/* UPPER SPLIT: MEDIA LIBRARY | PREVIEW MONITOR | INSPECTOR */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {!layout.mediaCollapsed && (
            <>
              <div style={{ width: layout.mediaWidth }} className="shrink-0 h-full overflow-hidden">
                <MediaLibraryPanel />
              </div>
              <ResizeHandle
                orientation="vertical"
                onDragDelta={(dx) =>
                  updateLayout({ mediaWidth: clamp(layout.mediaWidth + dx, 200, 480) })
                }
              />
            </>
          )}

          <PreviewMonitor />

          {!layout.inspectorCollapsed && (
            <>
              <ResizeHandle
                orientation="vertical"
                onDragDelta={(dx) =>
                  updateLayout({ inspectorWidth: clamp(layout.inspectorWidth - dx, 240, 520) })
                }
              />
              <div style={{ width: layout.inspectorWidth }} className="shrink-0 h-full overflow-hidden">
                <InspectorPanel />
              </div>
            </>
          )}
        </div>

        {/* OPTIONAL KEYFRAME GRAPH EDITOR */}
        {layout.graphEditorOpen && <GraphEditorPanel />}

        {/* RESIZABLE LOWER TIMELINE WORKSPACE */}
        <ResizeHandle
          orientation="horizontal"
          onDragDelta={(dy) =>
            updateLayout({ timelineHeight: clamp(layout.timelineHeight - dy, 180, 560) })
          }
        />
        <div style={{ height: layout.timelineHeight }} className="shrink-0 overflow-hidden">
          <TimelineWorkspace />
        </div>

        {/* BOTTOM STATUS BAR */}
        <footer className="h-6 px-3 bg-[#0c0f15] border-t border-[#1e2533] flex items-center justify-between text-[10.5px] font-mono-tech text-[#7d8ba3] shrink-0 select-none">
          <div className="flex items-center gap-3">
            <span>
              {project.settings.resolution.width}×{project.settings.resolution.height} ·{' '}
              {formatFrameRate(project.settings.frameRate)} fps · {project.settings.audioSampleRate / 1000} kHz
            </span>
            <span className={playback.isPlaying ? 'text-[#22c55e]' : ''}>
              {playback.isPlaying ? `PLAYING (${playback.playbackRate}×)` : 'READY'}
            </span>
            <span>
              {selectedClipIds.length > 0
                ? `${selectedClipIds.length} clip${selectedClipIds.length > 1 ? 's' : ''} selected`
                : 'No selection'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {missingAssetCount > 0 && (
              <span className="text-[#fbbf24] flex items-center gap-1">
                <AlertTriangle className="h-3 w-3" />
                {missingAssetCount} missing asset(s)
              </span>
            )}
            <span className="flex items-center gap-1">
              <HardDrive className="h-3 w-3" />
              {storageInfo?.usageBytes !== null && storageInfo?.usageBytes !== undefined
                ? `${formatBytes(storageInfo.usageBytes)} used`
                : 'Local Storage'}
            </span>
          </div>
        </footer>
      </div>

      {/* MODALS */}
      {activeModal === 'export' && <ExportModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'settings' && <SettingsModal onClose={() => setActiveModal(null)} />}
      {activeModal === 'projectSettings' && (
        <ProjectSettingsModal onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'shortcuts' && <ShortcutsModal onClose={() => setActiveModal(null)} />}
      <TimelineContextDialogs />
    </div>
    </ContextMenuProvider>
  );
}
