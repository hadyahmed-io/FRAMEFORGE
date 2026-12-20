import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Film, XCircle } from 'lucide-react';
import { EXPORT_RESOLUTION_PRESETS } from '@shared/constants';
import type {
  ExportAudioCodec,
  ExportContainer,
  ExportProgress,
  ExportResult,
  ExportSettings,
  ExportVideoCodec,
} from '@shared/types';
import { formatBytes, sanitizeFileName } from '@shared/utils';
import {
  computeExportFramePlan,
  ExportCancelledError,
  exportProjectVideo,
  validateExportConfiguration,
} from '@core/export';
import { formatDurationShort, formatFrameRate } from '@core/time';
import { useEditorStore } from '@stores/useEditorStore';
import { Button, Modal } from '@components/ui';

export function ExportModal({ onClose }: { onClose: () => void }) {
  const project = useEditorStore((s) => s.project);
  const playback = useEditorStore((s) => s.playback);
  const capabilities = useEditorStore((s) => s.capabilities);
  const refreshDiagnostics = useEditorStore((s) => s.refreshDiagnostics);
  const pause = useEditorStore((s) => s.pause);

  useEffect(() => {
    pause();
    if (!capabilities) {
      void refreshDiagnostics();
    }
  }, [capabilities, pause, refreshDiagnostics]);

  const defaultContainer: ExportContainer = capabilities?.recommendedExportContainer ?? 'mp4';
  const defaultVideoCodec: ExportVideoCodec =
    capabilities?.recommendedVideoCodec ?? (defaultContainer === 'mp4' ? 'avc' : 'vp9');
  const defaultAudioCodec: ExportAudioCodec =
    capabilities?.recommendedAudioCodec ?? (defaultContainer === 'mp4' ? 'aac' : 'opus');

  const [container, setContainer] = useState<ExportContainer>(defaultContainer);
  const [videoCodec, setVideoCodec] = useState<ExportVideoCodec>(defaultVideoCodec);
  const [audioCodec, setAudioCodec] = useState<ExportAudioCodec>(defaultAudioCodec);
  const [userCustomizedCodec, setUserCustomizedCodec] = useState(false);

  // Auto-sync to verified browser capabilities once capability probe completes
  useEffect(() => {
    if (!capabilities || userCustomizedCodec) return;
    if (capabilities.recommendedExportContainer) {
      setContainer(capabilities.recommendedExportContainer);
    }
    if (capabilities.recommendedVideoCodec) {
      setVideoCodec(capabilities.recommendedVideoCodec);
    }
    if (capabilities.recommendedAudioCodec) {
      setAudioCodec(capabilities.recommendedAudioCodec);
    }
  }, [capabilities, userCustomizedCodec]);
  const [width, setWidth] = useState(project?.settings.resolution.width ?? 1280);
  const [height, setHeight] = useState(project?.settings.resolution.height ?? 720);
  const [videoBitrateMbps, setVideoBitrateMbps] = useState(6);
  const [audioBitrateKbps, setAudioBitrateKbps] = useState(192);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [useInOutRange, setUseInOutRange] = useState(false);
  const [fileName, setFileName] = useState(sanitizeFileName(project?.name ?? 'frameforge_export'));

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Abort in-flight export only on modal unmount (never when clearing previous resultUrl for a re-export!)
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Revoke previous object URL cleanly whenever a new export replaces it or modal unmounts
  useEffect(() => {
    return () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    };
  }, [resultUrl]);

  if (!project) return null;

  const settings: ExportSettings = {
    container,
    videoCodec,
    audioCodec,
    width,
    height,
    frameRate: project.settings.frameRate,
    videoBitrate: Math.round(videoBitrateMbps * 1_000_000),
    audioBitrate: Math.round(audioBitrateKbps * 1_000),
    audioSampleRate: project.settings.audioSampleRate,
    audioChannels: project.settings.audioChannels,
    includeAudio,
    rangeStartUs: useInOutRange ? playback.inPointUs : null,
    rangeEndUs: useInOutRange ? playback.outPointUs : null,
    fileName,
  };

  const validation = validateExportConfiguration(project, settings);
  const framePlan = computeExportFramePlan(project, settings);

  const isVideoCodecSupported = (codec: ExportVideoCodec): boolean => {
    if (!capabilities) return true;
    return capabilities.videoEncoders.some((e) => e.codec === codec && e.supported);
  };

  const isAudioCodecSupported = (codec: ExportAudioCodec): boolean => {
    if (!capabilities) return true;
    return capabilities.audioEncoders.some((e) => e.codec === codec && e.supported);
  };

  const handleContainerChange = (next: ExportContainer) => {
    setUserCustomizedCodec(true);
    setContainer(next);
    if (next === 'mp4') {
      if (videoCodec === 'vp8') setVideoCodec('avc');
      setAudioCodec('aac');
    } else {
      if (videoCodec === 'avc') setVideoCodec(isVideoCodecSupported('vp9') ? 'vp9' : 'vp8');
      setAudioCodec('opus');
    }
  };

  const handleStartExport = async () => {
    if (resultUrl) {
      URL.revokeObjectURL(resultUrl);
      setResultUrl(null);
    }
    setResult(null);
    setExportError(null);
    setIsExporting(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await exportProjectVideo({
        project,
        settings,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
      });
      const url = URL.createObjectURL(res.blob);
      setResult(res);
      setResultUrl(url);
    } catch (err) {
      if (!(err instanceof ExportCancelledError)) {
        setExportError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setIsExporting(false);
      abortRef.current = null;
    }
  };

  const handleDownload = () => {
    if (!result || !resultUrl) return;
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = result.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <Modal
      title="Render & Export Video"
      subtitle="Client-side WebCodecs encoding & Mediabunny container muxing — full composition parity."
      onClose={() => {
        if (isExporting) abortRef.current?.abort();
        onClose();
      }}
      widthClass="max-w-2xl"
    >
      <div className="space-y-4">
        {capabilities && !capabilities.videoEncoderAvailable && (
          <div className="p-3 rounded-[4px] bg-[#3b1518] border border-[#dc2626]/60 text-[12px] text-[#fecaca] flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <strong>WebCodecs VideoEncoder Unavailable:</strong> This browser does not expose the
              WebCodecs encoding API required to render MP4/WebM files locally. Open FRAMEFORGE in a
              modern Chromium, Safari 17.4+, or Firefox 130+ desktop browser.
            </div>
          </div>
        )}

        {/* Configuration Grid */}
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-[11px] text-[#8d9ab0]">Output File Name</label>
            <input
              type="text"
              disabled={isExporting}
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="w-full h-8 px-2.5 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] font-mono-tech text-[12px]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#8d9ab0]">Container Format</label>
            <select
              disabled={isExporting}
              value={container}
              onChange={(e) => handleContainerChange(e.target.value as ExportContainer)}
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
            >
              <option value="mp4">MP4 (.mp4 — ISO BMFF)</option>
              <option value="webm">WebM (.webm — Matroska)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#8d9ab0]">Video Codec</label>
            <select
              disabled={isExporting}
              value={videoCodec}
              onChange={(e) => setVideoCodec(e.target.value as ExportVideoCodec)}
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
            >
              {container === 'mp4' ? (
                <>
                  <option value="avc" disabled={!isVideoCodecSupported('avc')}>
                    H.264 / AVC {!isVideoCodecSupported('avc') ? '(Unsupported in this browser)' : ''}
                  </option>
                  <option value="vp9" disabled={!isVideoCodecSupported('vp9')}>
                    VP9 {!isVideoCodecSupported('vp9') ? '(Unsupported)' : ''}
                  </option>
                  <option value="av1" disabled={!isVideoCodecSupported('av1')}>
                    AV1 {!isVideoCodecSupported('av1') ? '(Unsupported)' : ''}
                  </option>
                </>
              ) : (
                <>
                  <option value="vp9" disabled={!isVideoCodecSupported('vp9')}>
                    VP9 {!isVideoCodecSupported('vp9') ? '(Unsupported)' : ''}
                  </option>
                  <option value="vp8" disabled={!isVideoCodecSupported('vp8')}>
                    VP8 {!isVideoCodecSupported('vp8') ? '(Unsupported)' : ''}
                  </option>
                  <option value="av1" disabled={!isVideoCodecSupported('av1')}>
                    AV1 {!isVideoCodecSupported('av1') ? '(Unsupported)' : ''}
                  </option>
                </>
              )}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#8d9ab0]">Resolution Preset</label>
            <select
              disabled={isExporting}
              value={`${width}x${height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map((n) => parseInt(n, 10));
                if (w && h) {
                  setWidth(w);
                  setHeight(h);
                }
              }}
              className="w-full h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
            >
              <option value={`${project.settings.resolution.width}x${project.settings.resolution.height}`}>
                Project Native ({project.settings.resolution.width}×{project.settings.resolution.height})
              </option>
              {EXPORT_RESOLUTION_PRESETS.filter(
                (p) =>
                  p.width !== project.settings.resolution.width ||
                  p.height !== project.settings.resolution.height
              ).map((preset) => (
                <option key={preset.label} value={`${preset.width}x${preset.height}`}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#8d9ab0]">
              Video Bitrate ({videoBitrateMbps} Mbps)
            </label>
            <input
              type="range"
              disabled={isExporting}
              min={1}
              max={25}
              step={0.5}
              value={videoBitrateMbps}
              onChange={(e) => setVideoBitrateMbps(parseFloat(e.target.value))}
              className="ff-slider w-full mt-2"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-[#8d9ab0]">Audio Track</label>
              <label className="flex items-center gap-1.5 text-[11px] text-[#cbd5e1] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isExporting}
                  checked={includeAudio}
                  onChange={(e) => setIncludeAudio(e.target.checked)}
                />
                Include Audio
              </label>
            </div>
            <div className="flex gap-2">
              <select
                disabled={isExporting || !includeAudio}
                value={audioCodec}
                onChange={(e) => setAudioCodec(e.target.value as ExportAudioCodec)}
                className="flex-1 h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px]"
              >
                {container === 'mp4' ? (
                  <option value="aac">
                    AAC {!isAudioCodecSupported('aac') ? '(Browser fallback if unavailable)' : ''}
                  </option>
                ) : (
                  <option value="opus">
                    Opus {!isAudioCodecSupported('opus') ? '(Browser fallback if unavailable)' : ''}
                  </option>
                )}
              </select>
              <select
                disabled={isExporting || !includeAudio}
                value={audioBitrateKbps}
                onChange={(e) => setAudioBitrateKbps(parseInt(e.target.value, 10))}
                className="w-24 h-8 px-2 bg-[#0a0d12] border border-[#252e3f] rounded-[4px] text-[12px] font-mono-tech"
              >
                <option value={128}>128k</option>
                <option value={192}>192k</option>
                <option value={256}>256k</option>
                <option value={320}>320k</option>
              </select>
            </div>
          </div>
        </div>

        {/* Range & Plan Summary */}
        <div className="p-3 rounded-[4px] bg-[#0b0e14] border border-[#1f2634] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tech">
          <div className="flex items-center gap-4 text-[#9fb0c8]">
            <span>Duration: {formatDurationShort(framePlan.durationUs)}</span>
            <span>Frames: {framePlan.totalFrames}</span>
            <span>FPS: {formatFrameRate(settings.frameRate)}</span>
            <span>
              Output: {width}×{height}
            </span>
          </div>
          {(playback.inPointUs !== null || playback.outPointUs !== null) && (
            <label className="flex items-center gap-1.5 text-[#93c5fd] cursor-pointer">
              <input
                type="checkbox"
                disabled={isExporting}
                checked={useInOutRange}
                onChange={(e) => setUseInOutRange(e.target.checked)}
              />
              Export In/Out Range Only
            </label>
          )}
        </div>

        {/* Validation Errors / Warnings */}
        {validation.errors.length > 0 && (
          <div className="p-2.5 rounded-[4px] bg-[#3b1518] border border-[#dc2626]/60 text-[11.5px] text-[#fecaca] space-y-1">
            {validation.errors.map((err) => (
              <div key={err}>• {err}</div>
            ))}
          </div>
        )}
        {validation.warnings.length > 0 && (
          <div className="p-2.5 rounded-[4px] bg-[#3a280a] border border-[#d97706]/50 text-[11.5px] text-[#fde68a] space-y-1">
            {validation.warnings.map((w) => (
              <div key={w}>• {w}</div>
            ))}
          </div>
        )}

        {/* Active Progress Bar */}
        {progress && (
          <div className="p-3 rounded-[4px] bg-[#0c1017] border border-[#242e40] space-y-2">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-medium text-[#e6ebf2]">{progress.message}</span>
              <span className="font-mono-tech text-[#60a5fa]">{progress.percent.toFixed(0)}%</span>
            </div>
            <div className="w-full h-2 bg-[#161c28] rounded-[2px] overflow-hidden">
              <div
                className="h-full bg-[#3b82f6] transition-[width] duration-100"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[10.5px] font-mono-tech text-[#7d8ba3]">
              <span>
                Frame {progress.currentFrame} / {progress.totalFrames}
              </span>
              <span>
                {progress.encodedFps > 0 ? `${progress.encodedFps.toFixed(1)} fps` : '—'}
                {progress.estimatedRemainingMs !== null
                  ? ` · ETA ${(progress.estimatedRemainingMs / 1000).toFixed(1)}s`
                  : ''}
              </span>
            </div>
          </div>
        )}

        {exportError && (
          <div className="p-3 rounded-[4px] bg-[#3b1518] border border-[#dc2626]/60 text-[12px] text-[#fecaca] flex items-center gap-2">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{exportError}</span>
          </div>
        )}

        {/* Completed Output Card + Instant Verification Player */}
        {result && resultUrl && (
          <div className="p-3 rounded-[4px] bg-[#0c1f17] border border-[#16a34a]/50 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#86efac] text-[12.5px] font-medium">
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  Exported {result.fileName} ({formatBytes(result.sizeBytes)} in{' '}
                  {(result.elapsedMs / 1000).toFixed(1)}s)
                </span>
              </div>
              <Button variant="primary" size="sm" onClick={handleDownload}>
                <Download className="h-3.5 w-3.5" />
                Download Video
              </Button>
            </div>
            <video
              src={resultUrl}
              controls
              className="w-full max-h-48 rounded-[4px] bg-black border border-[#1f3d2d]"
            />
            {result.warnings.length > 0 && (
              <div className="text-[11px] text-[#fde68a]">
                Notes: {result.warnings.join(' ')}
              </div>
            )}
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1e2533]">
          {isExporting ? (
            <Button variant="danger" onClick={() => abortRef.current?.abort()}>
              Cancel Export
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="primary"
                disabled={!validation.valid || Boolean(capabilities && !capabilities.videoEncoderAvailable)}
                onClick={() => void handleStartExport()}
              >
                <Film className="h-3.5 w-3.5" />
                Start Export
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
