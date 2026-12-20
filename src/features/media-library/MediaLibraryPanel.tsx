import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Film,
  Image as ImageIcon,
  Link2,
  Plus,
  Search,
  Shapes,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { TEXT_TEMPLATES } from '@shared/constants';
import type { GraphicShapeType, MediaAsset, MediaCategory } from '@shared/types';
import { formatBytes } from '@shared/utils';
import { formatDurationShort } from '@core/time';
import { useEditorStore } from '@stores/useEditorStore';
import { Button } from '@components/ui';

type SortKey = 'date' | 'name' | 'size' | 'duration';
type LibraryTab = 'media' | 'titles' | 'graphics';

export function MediaLibraryPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedAssetId = useEditorStore((s) => s.selectedAssetId);
  const importingCount = useEditorStore((s) => s.importingCount);
  const importMediaFiles = useEditorStore((s) => s.importMediaFiles);
  const renameAsset = useEditorStore((s) => s.renameAsset);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const relinkAsset = useEditorStore((s) => s.relinkAsset);
  const setSelectedAssetId = useEditorStore((s) => s.setSelectedAssetId);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const addTextClipToTimeline = useEditorStore((s) => s.addTextClipToTimeline);
  const addGraphicClipToTimeline = useEditorStore((s) => s.addGraphicClipToTimeline);

  const [tab, setTab] = useState<LibraryTab>('media');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | MediaCategory>('all');
  const [sortBy, setSortBy] = useState<SortKey>('date');
  const [isDragOver, setIsDragOver] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [relinkTargetId, setRelinkTargetId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);

  const filteredAssets = useMemo(() => {
    const assets = project?.assets ?? [];
    const q = search.trim().toLowerCase();
    const list = assets.filter((a) => {
      if (filter !== 'all' && a.category !== filter) return false;
      if (q && !a.label.toLowerCase().includes(q) && !a.metadata.fileName.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'name':
          return a.label.localeCompare(b.label);
        case 'size':
          return b.metadata.fileSize - a.metadata.fileSize;
        case 'duration':
          return (b.metadata.durationUs ?? 0) - (a.metadata.durationUs ?? 0);
        case 'date':
        default:
          return Date.parse(b.importedAt) - Date.parse(a.importedAt);
      }
    });
  }, [project?.assets, search, filter, sortBy]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void importMediaFiles(e.dataTransfer.files);
    }
  };

  const handleStartDragAsset = (e: React.DragEvent, asset: MediaAsset) => {
    e.dataTransfer.setData('application/x-frameforge-asset', asset.id);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const graphicPresets: { shape: GraphicShapeType; label: string; desc: string }[] = [
    { shape: 'lowerThirdBar', label: 'Lower Third Accent Bar', desc: 'Dark panel with left accent stripe' },
    { shape: 'rectangle', label: 'Background Panel', desc: 'Solid translucent rectangle overlay' },
    { shape: 'frameBorder', label: 'HUD Frame Border', desc: 'Clean technical perimeter frame' },
    { shape: 'ellipse', label: 'Focus Ellipse', desc: 'Circular spotlight or callout badge' },
    { shape: 'line', label: 'Divider Rule', desc: 'Crisp horizontal graphic line' },
  ];

  return (
    <aside
      className="h-full bg-[#11141a] border-r border-[#212835] flex flex-col overflow-hidden select-none"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,audio/*,image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void importMediaFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,audio/*,image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && relinkTargetId) {
            void relinkAsset(relinkTargetId, f);
          }
          setRelinkTargetId(null);
          e.target.value = '';
        }}
      />

      {/* Panel Tabs */}
      <div className="h-9 px-2 border-b border-[#212835] flex items-center justify-between bg-[#0f1218] shrink-0">
        <div className="flex items-center gap-0.5">
          {(
            [
              ['media', 'Media'],
              ['titles', 'Titles'],
              ['graphics', 'Graphics'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-2.5 h-7 rounded-[4px] text-[11.5px] font-medium cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-[#1c2331] text-white'
                  : 'text-[#8794a9] hover:text-[#d6dde8]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'media' && (
          <Button
            variant="primary"
            size="xs"
            onClick={() => fileInputRef.current?.click()}
            title="Import video, audio, or image files"
          >
            <Upload className="h-3 w-3" />
            Import
          </Button>
        )}
      </div>

      {/* Media Tab */}
      {tab === 'media' && (
        <>
          <div className="p-2 border-b border-[#1d2330] space-y-2 shrink-0">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#647084] absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search media assets…"
                aria-label="Search media assets"
                className="w-full h-7 pl-7 pr-2 text-[11.5px] bg-[#0a0d12] border border-[#232b39] rounded-[4px] text-[#e6ebf2] placeholder:text-[#5c687d]"
              />
            </div>

            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                {(['all', 'video', 'audio', 'image'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFilter(cat)}
                    className={`px-1.5 py-0.5 text-[10.5px] rounded-[3px] capitalize cursor-pointer ${
                      filter === cat
                        ? 'bg-[#1e3a5f] text-[#bfdbfe]'
                        : 'text-[#7e8ba1] hover:bg-[#19202c]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <select
                aria-label="Sort media assets"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                className="h-6 px-1.5 text-[10.5px] bg-[#0a0d12] border border-[#232b39] rounded-[3px] text-[#a3b0c4]"
              >
                <option value="date">Date</option>
                <option value="name">Name</option>
                <option value="size">Size</option>
                <option value="duration">Duration</option>
              </select>
            </div>
          </div>

          <div
            className={`flex-1 overflow-y-auto p-2 space-y-1.5 ${
              isDragOver ? 'bg-[#162235]/60 ring-2 ring-inset ring-[#3b82f6]' : ''
            }`}
          >
            {importingCount > 0 && (
              <div className="px-2.5 py-2 rounded-[4px] bg-[#162033] border border-[#2b4269] text-[11px] text-[#93c5fd] font-mono-tech">
                Processing {importingCount} imported file(s)…
              </div>
            )}

            {filteredAssets.length === 0 ? (
              <div className="h-48 border border-dashed border-[#242c3b] rounded-[5px] flex flex-col items-center justify-center p-4 text-center gap-2">
                <Upload className="h-6 w-6 text-[#4e5b72]" />
                <p className="text-[11.5px] text-[#8a97ad]">
                  Drop MP4, WebM, WAV, MP3, PNG, or JPEG files here
                </p>
                <Button variant="secondary" size="xs" onClick={() => fileInputRef.current?.click()}>
                  Browse Local Files
                </Button>
              </div>
            ) : (
              filteredAssets.map((asset) => {
                const isSelected = selectedAssetId === asset.id;
                const isMissing = asset.status === 'missing';
                return (
                  <div
                    key={asset.id}
                    draggable={!isMissing}
                    onDragStart={(e) => handleStartDragAsset(e, asset)}
                    onClick={() => setSelectedAssetId(asset.id)}
                    onDoubleClick={() => {
                      if (!isMissing) addAssetToTimeline(asset.id);
                    }}
                    className={`group rounded-[4px] border p-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#172132] border-[#3b82f6]'
                        : 'bg-[#0d1016] border-[#1f2633] hover:border-[#323e54]'
                    }`}
                  >
                    <div className="flex gap-2.5">
                      {/* Thumbnail / Category Preview */}
                      <div className="w-16 h-10 shrink-0 rounded-[3px] bg-[#080a0e] border border-[#1e2532] overflow-hidden flex items-center justify-center relative">
                        {asset.posterDataUrl ? (
                          <img
                            src={asset.posterDataUrl}
                            alt={asset.label}
                            className="w-full h-full object-cover"
                            draggable={false}
                          />
                        ) : asset.category === 'audio' ? (
                          <AudioLines className="h-4 w-4 text-[#2dd4bf]" />
                        ) : asset.category === 'image' ? (
                          <ImageIcon className="h-4 w-4 text-[#818cf8]" />
                        ) : (
                          <Film className="h-4 w-4 text-[#60a5fa]" />
                        )}
                        {asset.isDemoAsset && (
                          <span className="absolute top-0.5 left-0.5 text-[8px] font-mono-tech px-1 bg-black/80 text-[#fbbf24] rounded-[2px]">
                            DEMO
                          </span>
                        )}
                      </div>

                      {/* Info */}
                      <div className="min-w-0 flex-1">
                        {editingId === asset.id ? (
                          <input
                            autoFocus
                            aria-label="Rename media asset"
                            value={editingLabel}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            onBlur={() => {
                              renameAsset(asset.id, editingLabel);
                              setEditingId(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                renameAsset(asset.id, editingLabel);
                                setEditingId(null);
                              } else if (e.key === 'Escape') {
                                setEditingId(null);
                              }
                            }}
                            className="w-full h-5 px-1 text-[11.5px] bg-[#0a0d12] border border-[#3b82f6] rounded-[2px]"
                          />
                        ) : (
                          <div
                            onClick={(e) => {
                              if (e.detail === 2) {
                                e.stopPropagation();
                                setEditingId(asset.id);
                                setEditingLabel(asset.label);
                              }
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setEditingId(asset.id);
                              setEditingLabel(asset.label);
                            }}
                            className="text-[11.5px] font-medium text-[#e6ebf2] truncate"
                            title={`${asset.label} (double-click title to rename)`}
                          >
                            {asset.label}
                          </div>
                        )}

                        <div className="flex items-center gap-2 text-[10px] font-mono-tech text-[#7a879d] mt-0.5">
                          <span className="uppercase">{asset.category}</span>
                          {asset.metadata.durationUs !== null && (
                            <span>{formatDurationShort(asset.metadata.durationUs)}</span>
                          )}
                          {asset.metadata.width && asset.metadata.height && (
                            <span>
                              {asset.metadata.width}×{asset.metadata.height}
                            </span>
                          )}
                          <span>{formatBytes(asset.metadata.fileSize)}</span>
                        </div>

                        {isMissing && (
                          <div className="flex items-center gap-1 text-[10px] text-[#f59e0b] mt-1">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>Missing file</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Row Actions */}
                    <div className="flex items-center justify-end gap-1 mt-1.5 pt-1.5 border-t border-[#1a202c]">
                      {isMissing ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            setRelinkTargetId(asset.id);
                            relinkInputRef.current?.click();
                          }}
                        >
                          <Link2 className="h-3 w-3 text-[#fbbf24]" />
                          Relink
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={(e) => {
                            e.stopPropagation();
                            addAssetToTimeline(asset.id);
                          }}
                          title="Insert clip at playhead"
                        >
                          <Plus className="h-3 w-3" />
                          Timeline
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={(e) => {
                          e.stopPropagation();
                          void removeAsset(asset.id);
                        }}
                        title="Remove asset from project"
                      >
                        <Trash2 className="h-3 w-3 text-[#94a3b8] hover:text-[#f87171]" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {/* Titles Tab */}
      {tab === 'titles' && (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          <p className="text-[11px] text-[#7f8da3]">
            Text overlays render directly into both real-time preview and exported video.
          </p>
          {TEXT_TEMPLATES.map((tpl) => (
            <div
              key={tpl.id}
              className="p-2.5 rounded-[4px] bg-[#0d1016] border border-[#202736] hover:border-[#3b82f6]/60 space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium text-[#e6ebf2] flex items-center gap-1.5">
                  <Type className="h-3.5 w-3.5 text-[#a78bfa]" />
                  {tpl.name}
                </span>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() =>
                    addTextClipToTimeline(
                      tpl.config,
                      { x: tpl.defaultPositionX, y: tpl.defaultPositionY },
                      tpl.name
                    )
                  }
                >
                  <Plus className="h-3 w-3" /> Add
                </Button>
              </div>
              <p className="text-[10.5px] text-[#7c899e]">{tpl.description}</p>
            </div>
          ))}
        </div>
      )}

      {/* Graphics Tab */}
      {tab === 'graphics' && (
        <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
          <p className="text-[11px] text-[#7f8da3]">
            Add procedural graphic panels, lower-third bars, borders, and shapes.
          </p>
          {graphicPresets.map((item) => (
            <div
              key={item.shape}
              className="p-2.5 rounded-[4px] bg-[#0d1016] border border-[#202736] hover:border-[#d97706]/60 flex items-center justify-between gap-2"
            >
              <div>
                <div className="text-[12px] font-medium text-[#e6ebf2] flex items-center gap-1.5">
                  <Shapes className="h-3.5 w-3.5 text-[#f59e0b]" />
                  {item.label}
                </div>
                <div className="text-[10.5px] text-[#7c899e] mt-0.5">{item.desc}</div>
              </div>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => addGraphicClipToTimeline({ shape: item.shape }, item.label)}
              >
                <Plus className="h-3 w-3" /> Add
              </Button>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
