import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  History,
  Keyboard,
  LayoutGrid,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_SHORTCUTS,
  eventToShortcutCombo,
  formatShortcutCombo,
  STANDARD_FRAME_RATES,
} from '@shared/constants';
import { formatBytes, sanitizeFileName } from '@shared/utils';
import {
  exportProjectPackage,
  listProjectBackups,
  type ProjectBackupEntry,
} from '@media/storage';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, Modal } from '@components/ui';

export function SettingsModal({ onClose }: { onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const capabilities = useEditorStore((s) => s.capabilities);
  const storageInfo = useEditorStore((s) => s.storageInfo);
  const refreshDiagnostics = useEditorStore((s) => s.refreshDiagnostics);
  const restoreProjectSnapshot = useEditorStore((s) => s.restoreProjectSnapshot);
  const resetLayout = useEditorStore((s) => s.resetLayout);
  const pushToast = useEditorStore((s) => s.pushToast);

  const [tab, setTab] = useState<'capabilities' | 'packaging' | 'backups'>('capabilities');
  const [backups, setBackups] = useState<ProjectBackupEntry[]>([]);
  const [packagingBusy, setPackagingBusy] = useState(false);

  useEffect(() => {
    void refreshDiagnostics();
    if (project) {
      void listProjectBackups(project.id).then(setBackups).catch(() => setBackups([]));
    }
  }, [project, refreshDiagnostics]);

  const handleExportProjectFile = async (includeMedia: boolean) => {
    if (!project) return;
    setPackagingBusy(true);
    try {
      const res = await exportProjectPackage(project, { includeMedia });
      const blob = new Blob([res.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${sanitizeFileName(project.name)}.${includeMedia ? 'ffpkg.json' : 'ffproj.json'}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast(
        'success',
        includeMedia
          ? `Exported portable package (${res.bundledCount} media asset(s) bundled).`
          : 'Exported lightweight project manifest.'
      );
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Project export failed.');
    } finally {
      setPackagingBusy(false);
    }
  };

  return (
    <Modal
      title="Settings, Persistence & Browser Capabilities"
      subtitle="Runtime codec probes, storage diagnostics, portable project packaging, and crash-recovery backups."
      onClose={onClose}
      widthClass="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-1 border-b border-[#202736] pb-2">
          {(
            [
              ['capabilities', 'Browser Capability Report'],
              ['packaging', 'Project Packaging & Layout'],
              ['backups', `Backups (${backups.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-[4px] text-[12px] font-medium cursor-pointer ${
                tab === id ? 'bg-[#1c2433] text-white' : 'text-[#8794a9] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* CAPABILITIES REPORT */}
        {tab === 'capabilities' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-[#8d9ab0]">
                Live API & WebCodecs <code className="font-mono-tech text-[#93c5fd]">isConfigSupported()</code> probe results
              </span>
              <Button variant="secondary" size="xs" onClick={() => void refreshDiagnostics(true)}>
                <RefreshCw className="h-3 w-3" /> Re-probe
              </Button>
            </div>

            {capabilities && (
              <>
                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono-tech">
                  <StatusItem label="WebCodecs VideoEncoder" ok={capabilities.videoEncoderAvailable} />
                  <StatusItem label="WebCodecs VideoDecoder" ok={capabilities.videoDecoderAvailable} />
                  <StatusItem label="WebCodecs AudioEncoder" ok={capabilities.audioEncoderAvailable} />
                  <StatusItem label="OffscreenCanvas" ok={capabilities.offscreenCanvasAvailable} />
                  <StatusItem label="WebGL2 Shaders" ok={capabilities.webgl2Available} />
                  <StatusItem label="Web Audio API" ok={capabilities.webAudioAvailable} />
                  <StatusItem label="OPFS Binary Disk" ok={capabilities.opfsAvailable} />
                  <StatusItem label="IndexedDB Store" ok={capabilities.indexedDbAvailable} />
                  <StatusItem label="AudioWorklet" ok={capabilities.audioWorkletAvailable} />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-3 rounded-[4px] bg-[#0b0e14] border border-[#1f2634] space-y-1.5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#97a3b6]">
                      Video Encoders
                    </h4>
                    {capabilities.videoEncoders.map((enc) => (
                      <div key={enc.codec} className="flex items-center justify-between text-[11px] font-mono-tech">
                        <span className="text-[#dce3ee] uppercase">{enc.codec}</span>
                        <span className={enc.supported ? 'text-[#22c55e]' : 'text-[#ef4444]'}>
                          {enc.supported ? (enc.hardwareAccelerated ? 'HW ACCEL' : 'SUPPORTED') : 'UNAVAILABLE'}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="p-3 rounded-[4px] bg-[#0b0e14] border border-[#1f2634] space-y-1.5">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#97a3b6]">
                      Audio Encoders & Storage
                    </h4>
                    {capabilities.audioEncoders.map((enc) => (
                      <div key={enc.codec} className="flex items-center justify-between text-[11px] font-mono-tech">
                        <span className="text-[#dce3ee] uppercase">{enc.codec}</span>
                        <span className={enc.supported ? 'text-[#22c55e]' : 'text-[#ef4444]'}>
                          {enc.supported ? 'SUPPORTED' : 'UNAVAILABLE'}
                        </span>
                      </div>
                    ))}
                    <div className="pt-2 border-t border-[#1c2330] flex items-center justify-between text-[11px] font-mono-tech">
                      <span className="text-[#8a97ad]">Origin Storage</span>
                      <span className="text-[#93c5fd]">
                        {formatBytes(storageInfo?.usageBytes ?? null)} /{' '}
                        {formatBytes(storageInfo?.quotaBytes ?? null)}
                      </span>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* PACKAGING & LAYOUT */}
        {tab === 'packaging' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-[4px] bg-[#0b0e14] border border-[#202736] space-y-2">
                <div className="text-[12.5px] font-semibold text-white flex items-center gap-1.5">
                  <Download className="h-4 w-4 text-[#60a5fa]" />
                  Project Manifest (.ffproj.json)
                </div>
                <p className="text-[11.5px] text-[#8391a8]">
                  Exports timeline structure, effects, keyframes, and asset references without media
                  binaries. Importing on another device prompts to relink referenced files.
                </p>
                <Button
                  variant="secondary"
                  disabled={!project || packagingBusy}
                  onClick={() => void handleExportProjectFile(false)}
                >
                  Export Manifest Only
                </Button>
              </div>

              <div className="p-3.5 rounded-[4px] bg-[#0b0e14] border border-[#202736] space-y-2">
                <div className="text-[12.5px] font-semibold text-white flex items-center gap-1.5">
                  <Package className="h-4 w-4 text-[#22c55e]" />
                  Portable Project Package (.ffpkg.json)
                </div>
                <p className="text-[11.5px] text-[#8391a8]">
                  Bundles project schema together with media payloads (up to 40 MB) for self-contained
                  transfer between browsers.
                </p>
                <Button
                  variant="primary"
                  disabled={!project || packagingBusy}
                  onClick={() => void handleExportProjectFile(true)}
                >
                  Export Portable Package
                </Button>
              </div>
            </div>

            <div className="p-3.5 rounded-[4px] bg-[#0b0e14] border border-[#202736] flex items-center justify-between">
              <div>
                <div className="text-[12px] font-semibold text-white flex items-center gap-1.5">
                  <LayoutGrid className="h-3.5 w-3.5 text-[#93c5fd]" />
                  Workspace Panel Layout
                </div>
                <p className="text-[11px] text-[#8391a8] mt-0.5">
                  Restore default Media Library, Inspector, and Timeline split dimensions.
                </p>
              </div>
              <Button variant="secondary" onClick={resetLayout}>
                <RotateCcw className="h-3.5 w-3.5" /> Restore Default Layout
              </Button>
            </div>
          </div>
        )}

        {/* BACKUPS */}
        {tab === 'backups' && (
          <div className="space-y-2">
            {backups.length === 0 ? (
              <p className="text-[12px] text-[#7c899e] py-4 text-center">
                No manual backup snapshots recorded for this project yet. Press Ctrl+S to create a backup snapshot.
              </p>
            ) : (
              backups.map((b) => (
                <div
                  key={b.id}
                  className="p-2.5 rounded-[4px] bg-[#0b0e14] border border-[#202736] flex items-center justify-between"
                >
                  <div>
                    <div className="text-[12px] font-medium text-[#e6ebf2] flex items-center gap-1.5">
                      <History className="h-3.5 w-3.5 text-[#60a5fa]" />
                      {new Date(b.savedAt).toLocaleString()}
                    </div>
                    <div className="text-[10.5px] font-mono-tech text-[#7d8ba3] mt-0.5">
                      {b.project.clips.length} clips · {b.project.assets.length} assets ·{' '}
                      {b.project.transitions.length} transitions
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={async () => {
                      await restoreProjectSnapshot(b.project);
                      onClose();
                    }}
                  >
                    Restore Snapshot
                  </Button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function ProjectSettingsModal({ onClose }: { onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const renameActiveProject = useEditorStore((s) => s.renameActiveProject);
  const updateActiveProjectSettings = useEditorStore((s) => s.updateActiveProjectSettings);

  const [name, setName] = useState(project?.name ?? '');
  const [width, setWidth] = useState(project?.settings.resolution.width ?? 1920);
  const [height, setHeight] = useState(project?.settings.resolution.height ?? 1080);
  const [fpsId, setFpsId] = useState(() => {
    const cur = project?.settings.frameRate;
    const match = STANDARD_FRAME_RATES.find(
      (f) => f.rate.numerator === cur?.numerator && f.rate.denominator === cur?.denominator
    );
    return match?.id ?? '30';
  });
  const [bgColor, setBgColor] = useState(project?.settings.backgroundColor ?? '#000000');

  if (!project) return null;

  const handleSave = () => {
    renameActiveProject(name);
    const fps = STANDARD_FRAME_RATES.find((f) => f.id === fpsId)?.rate ?? project.settings.frameRate;
    updateActiveProjectSettings({
      resolution: {
        width: Math.max(320, Math.round(width / 2) * 2),
        height: Math.max(240, Math.round(height / 2) * 2),
      },
      frameRate: fps,
      backgroundColor: bgColor,
    });
    onClose();
  };

  return (
    <Modal
      title="Sequence & Project Settings"
      subtitle="Configure canonical project resolution, rational frame rate, and canvas background."
      onClose={onClose}
      widthClass="max-w-lg"
    >
      <div className="space-y-3">
        <div>
          <label className="block text-[11px] text-[#8d9ab0] mb-1">Project Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-[11px] text-[#8d9ab0] mb-1">Width</label>
            <input
              type="number"
              step={2}
              value={width}
              onChange={(e) => setWidth(parseInt(e.target.value, 10) || 1920)}
              className="w-full h-8 px-2 font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8d9ab0] mb-1">Height</label>
            <input
              type="number"
              step={2}
              value={height}
              onChange={(e) => setHeight(parseInt(e.target.value, 10) || 1080)}
              className="w-full h-8 px-2 font-mono-tech bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8d9ab0] mb-1">Frame Rate</label>
            <select
              value={fpsId}
              onChange={(e) => setFpsId(e.target.value)}
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px]"
            >
              {STANDARD_FRAME_RATES.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex items-center justify-between pt-1">
          <span className="text-[11.5px] text-[#97a3b6]">Canvas Background Color</span>
          <input
            type="color"
            value={bgColor}
            onChange={(e) => setBgColor(e.target.value)}
            className="h-7 w-10 bg-transparent border-0 cursor-pointer"
          />
        </div>
        <div className="flex justify-end gap-2 pt-3 border-t border-[#1e2533]">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Apply Settings
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const customShortcuts = useEditorStore((s) => s.customShortcuts);
  const setCustomShortcut = useEditorStore((s) => s.setCustomShortcut);
  const resetShortcuts = useEditorStore((s) => s.resetShortcuts);

  const [query, setQuery] = useState('');
  const [capturingId, setCapturingId] = useState<string | null>(null);

  useEffect(() => {
    if (!capturingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturingId(null);
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      const combo = eventToShortcutCombo(e);
      setCustomShortcut(capturingId, combo);
      setCapturingId(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingId, setCustomShortcut]);

  const filtered = DEFAULT_SHORTCUTS.filter((s) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      s.label.toLowerCase().includes(q) ||
      s.category.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
    );
  });

  return (
    <Modal
      title="Keyboard Shortcuts Reference"
      subtitle="Search commands or click any binding to customize it."
      onClose={onClose}
      widthClass="max-w-2xl"
    >
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="h-3.5 w-3.5 text-[#647084] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter shortcuts…"
              className="w-full h-8 pl-8 pr-2.5 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={resetShortcuts}>
            <RotateCcw className="h-3.5 w-3.5" /> Reset Defaults
          </Button>
        </div>

        <div className="max-h-[52vh] overflow-y-auto divide-y divide-[#1d2432] border border-[#202736] rounded-[4px]">
          {filtered.map((s) => {
            const combo = customShortcuts[s.id] ?? s.defaultCombo;
            const isCapturing = capturingId === s.id;
            return (
              <div
                key={s.id}
                className="px-3 py-2 flex items-center justify-between gap-3 bg-[#0c0f15] hover:bg-[#111621]"
              >
                <div>
                  <div className="text-[12px] font-medium text-[#e6ebf2] flex items-center gap-2">
                    <span>{s.label}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-[3px] bg-[#171d29] text-[#7c899e]">
                      {s.category}
                    </span>
                  </div>
                  <div className="text-[10.5px] text-[#78869c]">{s.description}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setCapturingId(isCapturing ? null : s.id)}
                  className={`px-2.5 py-1 rounded-[4px] font-mono-tech text-[11px] border cursor-pointer shrink-0 flex items-center gap-1.5 ${
                    isCapturing
                      ? 'bg-[#1e3a5f] border-[#60a5fa] text-white'
                      : 'bg-[#141923] border-[#293244] text-[#cbd5e1] hover:border-[#3b82f6]'
                  }`}
                >
                  <Keyboard className="h-3 w-3 text-[#647084]" />
                  {isCapturing ? 'Press key…' : formatShortcutCombo(combo)}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

function StatusItem({ label, ok }: { label: string; ok: boolean }) {
  return (
    <div className="p-2 rounded-[4px] bg-[#0b0e14] border border-[#1f2634] flex items-center justify-between gap-2">
      <span className="text-[#9fb0c8] truncate">{label}</span>
      {ok ? (
        <CheckCircle2 className="h-3.5 w-3.5 text-[#22c55e] shrink-0" />
      ) : (
        <XCircle className="h-3.5 w-3.5 text-[#f59e0b] shrink-0" />
      )}
    </div>
  );
}
