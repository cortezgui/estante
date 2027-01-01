import type { BookFormat } from '../types';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${random}`;
}

const numberFormatter = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${numberFormatter.format(value)} ${units[index]}`;
}

export function formatPercent(fraction: number): string {
  return `${Math.round(clamp(fraction, 0, 1) * 100)}%`;
}

/** Formata durações de leitura de maneira legível (segundos, minutos e horas). */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0 s';
  const totalSeconds = Math.max(1, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    const seconds = totalSeconds % 60;
    return seconds > 0 && totalMinutes < 10 ? `${totalMinutes} min ${seconds} s` : `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
}

const dateFormatter = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
const dateTimeFormatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatDate(timestamp?: number): string {
  if (!timestamp) return '—';
  return dateFormatter.format(new Date(timestamp)).replace('.', '');
}

export function formatDateTime(timestamp?: number): string {
  if (!timestamp) return '—';
  return dateTimeFormatter.format(new Date(timestamp)).replace('.', '');
}

export function normalizeSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const naturalCollator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

export function stripExtension(fileName: string): string {
  const lastSlash = Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\'));
  const base = lastSlash >= 0 ? fileName.slice(lastSlash + 1) : fileName;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

export function extensionOf(fileName: string): string {
  const clean = fileName.split(/[?#]/)[0];
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : '';
}

export function formatFromExtension(fileName: string): BookFormat | null {
  switch (extensionOf(fileName)) {
    case 'pdf':
      return 'pdf';
    case 'epub':
      return 'epub';
    case 'cbz':
      return 'cbz';
    case 'cbr':
      return 'cbr';
    default:
      return null;
  }
}

export function titleFromFileName(fileName: string): string {
  const title = stripExtension(fileName)
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return title || 'Livro sem título';
}

export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'estante';
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFileName(fileName);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.84): Promise<Blob> {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Não foi possível gerar a imagem da capa.'));
        },
        type,
        quality,
      );
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Não foi possível gerar a imagem da capa.'));
    }
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Formato de imagem não suportado pelo navegador.'));
    };
    image.src = url;
  });
}

/**
 * Gera uma miniatura JPEG a partir de uma imagem, limitada a maxWidth × maxHeight.
 * Retorna null quando o navegador não consegue decodificar a imagem.
 */
export async function createThumbnailFromBlob(
  blob: Blob,
  maxWidth = 480,
  maxHeight = 720,
): Promise<Blob | null> {
  try {
    const image = await loadImageFromBlob(blob);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const scale = Math.min(maxWidth / width, maxHeight / height, 1.5);
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#f5f0e6';
    context.fillRect(0, 0, targetWidth, targetHeight);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, targetWidth, targetHeight);
    return await canvasToBlob(canvas, 'image/jpeg', 0.84);
  } catch {
    return null;
  }
}

export function guessMimeTypeFromName(fileName: string): string {
  const ext = extensionOf(fileName);
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    avif: 'image/avif',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
  };
  return map[ext] ?? 'application/octet-stream';
}

export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const navigatorStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return navigatorStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const iOS = /iPad|iPhone|iPod/.test(ua);
  const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  return iOS || iPadOS;
}

export function isSafariBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /Safari/.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR|Android/.test(ua);
}

/**
 * O TypeScript 5.9 tipa buffers de bibliotecas de terceiros como
 * Uint8Array<ArrayBufferLike>, que não é aceito diretamente como BlobPart.
 * Em tempo de execução o valor já é um ArrayBuffer comum, então evitamos
 * copiar arquivos grandes apenas para satisfazer o tipo.
 */
export function asBlobPart(bytes: Uint8Array): BlobPart {
  return bytes as unknown as BlobPart;
}

export function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Falha ao ler o arquivo.'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Tamanho descompactado declarado de uma entrada do JSZip. O JSZip lê esse
 * campo como inteiro de 32 bits com sinal, então valores entre 2 GB e 4 GB
 * chegam negativos; somamos 2^32 para recuperar o valor real e impedir que
 * arquivos maliciosos contornem os limites de expansão.
 */
export function zipEntryUncompressedSize(entry: unknown): number {
  const raw = (entry as { _data?: { uncompressedSize?: unknown } } | null | undefined)?._data?.uncompressedSize;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  if (raw < 0) return raw + 0x1_0000_0000;
  return raw;
}

export function formatDurationLabel(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  return `${Math.round(seconds / 60)} min`;
}
