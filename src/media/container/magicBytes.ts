import { MAX_IMPORT_FILE_SIZE_BYTES } from '@shared/constants';
import type { MediaCategory } from '@shared/types';

export interface FileSignatureResult {
  readonly safe: boolean;
  readonly detectedContainer: string | null;
  readonly detectedMime: string | null;
  readonly category: MediaCategory | null;
  readonly reason?: string;
}

function matchAscii(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Security-first magic-byte inspector for untrusted user files.
 * Never trusts filename extensions alone; blocks scripts, HTML, and raw SVG uploads.
 */
export async function validateMediaFileSignature(file: Blob, fileName: string): Promise<FileSignatureResult> {
  if (file.size === 0) {
    return { safe: false, detectedContainer: null, detectedMime: null, category: null, reason: 'File is empty (0 bytes).' };
  }
  if (file.size > MAX_IMPORT_FILE_SIZE_BYTES) {
    return {
      safe: false,
      detectedContainer: null,
      detectedMime: null,
      category: null,
      reason: `File exceeds the ${(MAX_IMPORT_FILE_SIZE_BYTES / (1024 * 1024 * 1024)).toFixed(0)} GiB safety limit.`,
    };
  }

  const headLen = Math.min(file.size, 64);
  const headBuf = await file.slice(0, headLen).arrayBuffer();
  const b = new Uint8Array(headBuf);

  // Reject dangerous script / HTML / SVG payloads regardless of extension
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(b).trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<svg') ||
    headText.includes('<svg') ||
    file.type === 'image/svg+xml' ||
    fileName.toLowerCase().endsWith('.svg') ||
    fileName.toLowerCase().endsWith('.html') ||
    fileName.toLowerCase().endsWith('.js')
  ) {
    return {
      safe: false,
      detectedContainer: null,
      detectedMime: null,
      category: null,
      reason: 'HTML, script, and raw SVG files are blocked for security. Use raster PNG/JPEG/WebP graphics.',
    };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { safe: true, detectedContainer: 'PNG', detectedMime: 'image/png', category: 'image' };
  }

  // JPEG: FF D8 FF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return { safe: true, detectedContainer: 'JPEG', detectedMime: 'image/jpeg', category: 'image' };
  }

  // GIF: GIF87a / GIF89a
  if (matchAscii(b, 0, 'GIF87a') || matchAscii(b, 0, 'GIF89a')) {
    return { safe: true, detectedContainer: 'GIF', detectedMime: 'image/gif', category: 'image' };
  }

  // RIFF -> WEBP or WAVE
  if (matchAscii(b, 0, 'RIFF') && b.length >= 12) {
    if (matchAscii(b, 8, 'WEBP')) {
      return { safe: true, detectedContainer: 'WebP', detectedMime: 'image/webp', category: 'image' };
    }
    if (matchAscii(b, 8, 'WAVE')) {
      return { safe: true, detectedContainer: 'WAVE', detectedMime: 'audio/wav', category: 'audio' };
    }
  }

  // ISO BMFF (MP4 / MOV / M4A) — 'ftyp' at byte 4
  if (matchAscii(b, 4, 'ftyp')) {
    const brand = new TextDecoder().decode(b.subarray(8, 12));
    if (brand === 'M4A ' || brand === 'M4B ' || file.type.startsWith('audio/')) {
      return { safe: true, detectedContainer: 'MP4/M4A', detectedMime: 'audio/mp4', category: 'audio' };
    }
    if (brand === 'qt  ') {
      return { safe: true, detectedContainer: 'QuickTime MOV', detectedMime: 'video/quicktime', category: 'video' };
    }
    return { safe: true, detectedContainer: 'MP4', detectedMime: 'video/mp4', category: 'video' };
  }

  // EBML (WebM / Matroska MKV): 1A 45 DF A3
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    const isAudio = file.type.startsWith('audio/');
    return {
      safe: true,
      detectedContainer: file.type.includes('matroska') || fileName.toLowerCase().endsWith('.mkv') ? 'Matroska (MKV)' : 'WebM',
      detectedMime: isAudio ? 'audio/webm' : 'video/webm',
      category: isAudio ? 'audio' : 'video',
    };
  }

  // Ogg container: OggS
  if (matchAscii(b, 0, 'OggS')) {
    const isVideo = file.type.startsWith('video/');
    return { safe: true, detectedContainer: 'Ogg', detectedMime: isVideo ? 'video/ogg' : 'audio/ogg', category: isVideo ? 'video' : 'audio' };
  }

  // FLAC: fLaC
  if (matchAscii(b, 0, 'fLaC')) {
    return { safe: true, detectedContainer: 'FLAC', detectedMime: 'audio/flac', category: 'audio' };
  }

  // MP3 (ID3 tag or MPEG frame sync FF Ex / FF Fx)
  if (
    matchAscii(b, 0, 'ID3') ||
    (b.length >= 2 && b[0] === 0xff && ((b[1]! & 0xe0) === 0xe0))
  ) {
    return { safe: true, detectedContainer: 'MP3', detectedMime: 'audio/mpeg', category: 'audio' };
  }

  return {
    safe: false,
    detectedContainer: null,
    detectedMime: null,
    category: null,
    reason: `Unrecognized or unsupported media file format for "${fileName}". Supported: MP4, MOV, WebM, MKV, WAV, MP3, Ogg, FLAC, PNG, JPEG, WebP, GIF.`,
  };
}
