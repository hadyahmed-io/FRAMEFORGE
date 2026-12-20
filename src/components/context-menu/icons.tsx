import type { ReactNode } from 'react';
import {
  AlignHorizontalJustifyCenter,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  AudioLines,
  Bookmark,
  Check,
  ClipboardPaste,
  Copy,
  Diamond,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Gauge,
  Info,
  Layers,
  Link2,
  ListChecks,
  Lock,
  Magnet,
  Maximize2,
  Move,
  Palette,
  Pencil,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  RotateCw,
  Scissors,
  Settings2,
  SlidersHorizontal,
  Space,
  Sparkles,
  SquareDashed,
  Trash2,
  Type,
  Unlink2,
  Unlock,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { CommandIconName } from '@core/commands';

export function renderCommandIcon(name?: CommandIconName): ReactNode {
  if (!name) return null;
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (name) {
    case 'scissors':
    case 'split':
      return <Scissors className={cls} />;
    case 'copy':
      return <Copy className={cls} />;
    case 'clipboard':
      return <ClipboardPaste className={cls} />;
    case 'duplicate':
      return <Copy className={cls} />;
    case 'trash':
      return <Trash2 className={cls} />;
    case 'ripple':
      return <Space className={cls} />;
    case 'trimLeft':
      return <ArrowRight className={cls} />;
    case 'trimRight':
      return <ArrowLeft className={cls} />;
    case 'gap':
      return <Space className={cls} />;
    case 'lock':
      return <Lock className={cls} />;
    case 'unlock':
      return <Unlock className={cls} />;
    case 'eye':
      return <Eye className={cls} />;
    case 'eyeOff':
      return <EyeOff className={cls} />;
    case 'volume':
      return <Volume2 className={cls} />;
    case 'volumeMute':
      return <VolumeX className={cls} />;
    case 'waveform':
      return <AudioLines className={cls} />;
    case 'transform':
      return <Move className={cls} />;
    case 'rotateCw':
      return <RotateCw className={cls} />;
    case 'rotateCcw':
      return <RotateCcw className={cls} />;
    case 'flipH':
      return <FlipHorizontal2 className={cls} />;
    case 'flipV':
      return <FlipVertical2 className={cls} />;
    case 'speed':
      return <Gauge className={cls} />;
    case 'sparkles':
      return <Sparkles className={cls} />;
    case 'wand':
      return <Wand2 className={cls} />;
    case 'keyframe':
      return <Diamond className={cls} />;
    case 'link':
      return <Link2 className={cls} />;
    case 'unlink':
      return <Unlink2 className={cls} />;
    case 'layers':
      return <Layers className={cls} />;
    case 'track':
      return <SlidersHorizontal className={cls} />;
    case 'marker':
      return <Bookmark className={cls} />;
    case 'play':
      return <Play className={cls} />;
    case 'loop':
      return <Repeat className={cls} />;
    case 'zoomIn':
      return <ZoomIn className={cls} />;
    case 'zoomOut':
      return <ZoomOut className={cls} />;
    case 'fit':
      return <Maximize2 className={cls} />;
    case 'magnet':
      return <Magnet className={cls} />;
    case 'rename':
      return <Pencil className={cls} />;
    case 'palette':
      return <Palette className={cls} />;
    case 'folder':
      return <FolderOpen className={cls} />;
    case 'replace':
      return <RefreshCw className={cls} />;
    case 'info':
      return <Info className={cls} />;
    case 'settings':
      return <Settings2 className={cls} />;
    case 'align':
      return <AlignHorizontalJustifyCenter className={cls} />;
    case 'arrowUp':
      return <ArrowUp className={cls} />;
    case 'arrowDown':
      return <ArrowDown className={cls} />;
    case 'arrowLeft':
      return <ArrowLeft className={cls} />;
    case 'arrowRight':
      return <ArrowRight className={cls} />;
    case 'type':
      return <Type className={cls} />;
    case 'reset':
      return <RotateCcw className={cls} />;
    case 'check':
      return <Check className={cls} />;
    case 'selectAll':
      return <ListChecks className={cls} />;
    case 'deselect':
      return <SquareDashed className={cls} />;
  }
}
