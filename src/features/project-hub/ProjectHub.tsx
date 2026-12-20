import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Copy,
  Film,
  FolderOpen,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Cpu,
  HardDrive,
  Sliders,
} from 'lucide-react';
import { PROJECT_PRESETS, STANDARD_FRAME_RATES } from '@shared/constants';
import { formatBytes } from '@shared/utils';
import { formatDurationShort, formatFrameRate } from '@core/time';
import { importProjectFromJson } from '@media/storage';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, Modal } from '@components/ui';

export function ProjectHub() {
  const navigate = useNavigate();
  const projects = useEditorStore((s) => s.projects);
  const capabilities = useEditorStore((s) => s.capabilities);
  const storageInfo = useEditorStore((s) => s.storageInfo);
  const demoGeneratingMessage = useEditorStore((s) => s.demoGeneratingMessage);
  const refreshProjectsList = useEditorStore((s) => s.refreshProjectsList);
  const refreshDiagnostics = useEditorStore((s) => s.refreshDiagnostics);
  const createAndOpenProject = useEditorStore((s) => s.createAndOpenProject);
  const openOrCreateDemoProject = useEditorStore((s) => s.openOrCreateDemoProject);
  const duplicateProject = useEditorStore((s) => s.duplicateProject);
  const deleteProject = useEditorStore((s) => s.deleteProject);
  const pushToast = useEditorStore((s) => s.pushToast);

  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [name, setName] = useState('Untitled Sequence');
  const [description, setDescription] = useState('');
  const [presetId, setPresetId] = useState('1080p-30');
  const [customWidth, setCustomWidth] = useState(1920);
  const [customHeight, setCustomHeight] = useState(1080);
  const [customFpsId, setCustomFpsId] = useState('30');
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void refreshProjectsList();
    void refreshDiagnostics();
  }, [refreshProjectsList, refreshDiagnostics]);

  const handleSelectPreset = (id: string) => {
    setPresetId(id);
    const preset = PROJECT_PRESETS.find((p) => p.id === id);
    if (preset) {
      setCustomWidth(preset.resolution.width);
      setCustomHeight(preset.resolution.height);
      const match = STANDARD_FRAME_RATES.find(
        (f) =>
          f.rate.numerator === preset.frameRate.numerator &&
          f.rate.denominator === preset.frameRate.denominator
      );
      if (match) setCustomFpsId(match.id);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fpsEntry = STANDARD_FRAME_RATES.find((f) => f.id === customFpsId) ?? STANDARD_FRAME_RATES[4]!;
    const doc = await createAndOpenProject({
      name: name.trim() || 'Untitled Sequence',
      description,
      width: Math.max(320, Math.min(7680, Math.round(customWidth / 2) * 2)),
      height: Math.max(240, Math.min(4320, Math.round(customHeight / 2) * 2)),
      frameRate: fpsEntry.rate,
    });
    setCreateOpen(false);
    navigate(`/editor/${doc.id}`);
  };

  const handleLaunchDemo = async (reset = false) => {
    const doc = await openOrCreateDemoProject(reset);
    navigate(`/editor/${doc.id}`);
  };

  const handleImportProjectFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = await importProjectFromJson(text);
      await refreshProjectsList();
      if (result.missingAssets.length > 0) {
        pushToast(
          'warning',
          `Imported "${result.project.name}". ${result.missingAssets.length} asset(s) need relinking.`
        );
      } else {
        pushToast('success', `Imported project "${result.project.name}".`);
      }
      navigate(`/editor/${result.project.id}`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to import project file.');
    }
  };

  return (
    <div className="h-full w-full bg-[#0a0c10] text-[#e6ebf2] flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-12 px-5 border-b border-[#202734] bg-[#0f131a] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="h-7 w-7 rounded-[4px] bg-[#1e3a5f] border border-[#3b82f6]/60 flex items-center justify-center">
            <Film className="h-4 w-4 text-[#93c5fd]" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-semibold tracking-[0.14em] text-[13px] text-white">
                FRAMEFORGE
              </span>
              <span className="text-[10px] font-mono-tech px-1.5 py-0.5 rounded-[3px] bg-[#18202c] text-[#93c5fd] border border-[#28354a]">
                NLE ENGINE v1.0
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,.ffproj,.ffpkg"
            className="hidden"
            onChange={handleImportProjectFile}
          />
          <Button variant="secondary" onClick={() => importInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            Import Project
          </Button>
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Project
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-6 py-6 max-w-6xl w-full mx-auto space-y-6">
        {/* Hero / Quick Start Banner */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-[#11151d] border border-[#232b39] rounded-[6px] p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[#60a5fa] mb-1">
                Local-First Browser Non-Linear Video Editor
              </div>
              <h1 className="text-[20px] font-semibold text-white tracking-tight">
                Project Workspace Manager
              </h1>
              <p className="text-[12.5px] text-[#95a2b7] mt-1.5 leading-relaxed max-w-2xl">
                All media decoding, multi-track compositing, WebGL2 effects, Web Audio mixing, and
                WebCodecs video export execute locally in your browser with persistent OPFS and
                IndexedDB storage. Zero cloud uploads required.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button variant="primary" size="md" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" />
                Create New Project
              </Button>
              <Button
                variant="secondary"
                size="md"
                disabled={demoGeneratingMessage !== null}
                onClick={() => void handleLaunchDemo(false)}
              >
                <Sparkles className="h-4 w-4 text-[#f59e0b]" />
                {demoGeneratingMessage ? demoGeneratingMessage : 'Open Demo: THE LAST TRANSMISSION'}
              </Button>
              {projects.some((p) => p.isDemoProject) && (
                <Button
                  variant="ghost"
                  size="md"
                  disabled={demoGeneratingMessage !== null}
                  onClick={() => void handleLaunchDemo(true)}
                  title="Regenerate clean demonstration project"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Demo
                </Button>
              )}
            </div>
          </div>

          {/* Runtime Capability Card */}
          <div className="bg-[#11151d] border border-[#232b39] rounded-[6px] p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8e9bb0] flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-[#60a5fa]" />
                Browser Engine Status
              </span>
              <span className="text-[10px] font-mono-tech text-[#647084]">
                {capabilities ? `${capabilities.hardwareConcurrency} cores` : 'Probing…'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono-tech">
              <CapabilityPill label="WebCodecs" ok={Boolean(capabilities?.webCodecsAvailable)} />
              <CapabilityPill label="WebGL2 GPU" ok={Boolean(capabilities?.webgl2Available)} />
              <CapabilityPill label="OPFS Disk" ok={Boolean(capabilities?.opfsAvailable)} />
              <CapabilityPill label="Web Audio" ok={Boolean(capabilities?.webAudioAvailable)} />
            </div>

            <div className="pt-2 border-t border-[#1e2533] flex items-center justify-between text-[11px] text-[#8a97ac]">
              <span className="flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5" />
                Local Storage
              </span>
              <span className="font-mono-tech text-[#cbd5e1]">
                {storageInfo?.usageBytes !== null && storageInfo?.usageBytes !== undefined
                  ? `${formatBytes(storageInfo.usageBytes)} / ${formatBytes(storageInfo.quotaBytes)}`
                  : 'IndexedDB Active'}
              </span>
            </div>
          </div>
        </section>

        {/* Recent Projects List */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold uppercase tracking-wider text-[#97a3b6]">
              Local Projects ({projects.length})
            </h2>
          </div>

          {projects.length === 0 ? (
            <div className="border border-dashed border-[#263042] bg-[#0e1218] rounded-[6px] p-10 text-center space-y-3">
              <FolderOpen className="h-8 w-8 text-[#4b5870] mx-auto" />
              <div>
                <p className="text-[13px] font-medium text-[#cbd5e1]">No local projects yet</p>
                <p className="text-[12px] text-[#78859b] mt-0.5">
                  Create a blank timeline sequence or launch the procedural demonstration project.
                </p>
              </div>
              <div className="flex justify-center gap-2 pt-1">
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" />
                  New Project
                </Button>
                <Button
                  variant="secondary"
                  disabled={demoGeneratingMessage !== null}
                  onClick={() => void handleLaunchDemo(false)}
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#f59e0b]" />
                  Launch Demo Project
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="bg-[#11151d] border border-[#232b39] hover:border-[#37455c] rounded-[6px] p-4 flex flex-col justify-between gap-3 transition-colors"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/editor/${p.id}`)}
                        className="text-left font-semibold text-[14px] text-[#f1f5f9] hover:text-[#60a5fa] truncate cursor-pointer"
                      >
                        {p.name}
                      </button>
                      {p.isDemoProject && (
                        <span className="shrink-0 text-[10px] font-mono-tech px-1.5 py-0.5 rounded-[3px] bg-[#451a03] text-[#fbbf24] border border-[#b45309]/50">
                          DEMO
                        </span>
                      )}
                    </div>
                    {p.description && (
                      <p className="text-[11.5px] text-[#8492a7] line-clamp-2">{p.description}</p>
                    )}
                    <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[11px] font-mono-tech text-[#95a3b8]">
                      <span>
                        {p.resolution.width}×{p.resolution.height}
                      </span>
                      <span>{formatFrameRate(p.frameRate)} fps</span>
                      <span>{formatDurationShort(p.durationUs)}</span>
                      <span>{p.clipCount} clips</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-[#1e2532]">
                    <span className="text-[10.5px] text-[#647084]">
                      Updated {new Date(p.updatedAt).toLocaleDateString()}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        title="Duplicate project"
                        onClick={() => void duplicateProject(p.id)}
                      >
                        <Copy className="h-3 w-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        title="Delete project"
                        onClick={() => setConfirmDeleteId(p.id)}
                      >
                        <Trash2 className="h-3 w-3 text-[#f87171]" />
                      </Button>
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={() => navigate(`/editor/${p.id}`)}
                      >
                        Open
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {/* Create Project Modal */}
      {createOpen && (
        <Modal
          title="Create New Editing Project"
          subtitle="Select a broadcast preset or configure custom resolution and rational frame rate."
          onClose={() => setCreateOpen(false)}
          widthClass="max-w-xl"
        >
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="project-name-input" className="block text-[11.5px] font-medium text-[#a3b0c4]">
                Project Name
              </label>
              <input
                id="project-name-input"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Documentary Cut 01"
                className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#2a3446] rounded-[4px] text-[#f1f5f9]"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="project-desc-input" className="block text-[11.5px] font-medium text-[#a3b0c4]">
                Description (Optional)
              </label>
              <input
                id="project-desc-input"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Notes, target delivery spec, client…"
                className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#2a3446] rounded-[4px] text-[#f1f5f9]"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11.5px] font-medium text-[#a3b0c4]">Sequence Preset</span>
              <div className="grid grid-cols-2 gap-2">
                {PROJECT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`p-2.5 text-left rounded-[4px] border cursor-pointer transition-colors ${
                      presetId === preset.id
                        ? 'bg-[#17253b] border-[#3b82f6] text-white'
                        : 'bg-[#0c0f15] border-[#232b39] text-[#a5b2c7] hover:border-[#36435a]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium">{preset.name}</span>
                      <span className="text-[10px] font-mono-tech text-[#60a5fa]">{preset.aspectLabel}</span>
                    </div>
                    <div className="text-[10.5px] text-[#758399] mt-0.5">{preset.description}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 pt-2 border-t border-[#1e2533]">
              <div>
                <label className="block text-[11px] text-[#8d9ab0] mb-1">Width (px)</label>
                <input
                  type="number"
                  min={320}
                  max={7680}
                  step={2}
                  value={customWidth}
                  onChange={(e) => {
                    setPresetId('custom');
                    setCustomWidth(parseInt(e.target.value, 10) || 1920);
                  }}
                  className="w-full h-8 px-2 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8d9ab0] mb-1">Height (px)</label>
                <input
                  type="number"
                  min={240}
                  max={4320}
                  step={2}
                  value={customHeight}
                  onChange={(e) => {
                    setPresetId('custom');
                    setCustomHeight(parseInt(e.target.value, 10) || 1080);
                  }}
                  className="w-full h-8 px-2 font-mono-tech bg-[#0a0d12] border border-[#2a3446] rounded-[4px]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#8d9ab0] mb-1 flex items-center gap-1">
                  <Sliders className="h-3 w-3" /> Frame Rate
                </label>
                <select
                  value={customFpsId}
                  onChange={(e) => {
                    setPresetId('custom');
                    setCustomFpsId(e.target.value);
                  }}
                  className="w-full h-8 px-2 bg-[#0a0d12] border border-[#2a3446] rounded-[4px] text-[12px]"
                >
                  {STANDARD_FRAME_RATES.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#1e2533]">
              <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Create & Open Editor
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId && (
        <Modal
          title="Delete Project?"
          subtitle="This permanently removes the project and its local stored media blobs."
          onClose={() => setConfirmDeleteId(null)}
          widthClass="max-w-md"
        >
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setConfirmDeleteId(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                const id = confirmDeleteId;
                setConfirmDeleteId(null);
                await deleteProject(id);
              }}
            >
              Delete Permanently
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function CapabilityPill({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="flex items-center justify-between px-2 py-1 rounded-[4px] bg-[#0c0f15] border border-[#1f2634]">
      <span className="text-[#95a2b8]">{label}</span>
      <span className={ok ? 'text-[#22c55e]' : 'text-[#f59e0b]'}>{ok ? 'READY' : 'FALLBACK'}</span>
    </div>
  );
}
