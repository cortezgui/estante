import JSZip from 'jszip';
import { asBlobPart, createThumbnailFromBlob, titleFromFileName, zipEntryUncompressedSize } from '../../lib/utils';
import type { BookMetadata } from '../../types';
import { ImportError } from './errors';
import type { PreparedBook, ProgressReporter } from './types';

export const EPUB_MIME = 'application/epub+zip';

const EPUB_CSP = [
  "default-src 'none'",
  "img-src data: blob:",
  "style-src 'unsafe-inline' blob:",
  "font-src data: blob:",
  "media-src data: blob:",
  "script-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const TEXT_MARKUP_EXTENSIONS = new Set(['xhtml', 'html', 'htm']);
const XML_MARKUP_EXTENSIONS = new Set(['xml', 'opf', 'ncx', 'svg']);
const IMAGE_MEDIA_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'avif']);

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
  path: string;
}

function decodeUriSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function normalizeZipPath(input: string): string {
  const parts = input.replace(/\\/g, '/').split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(part);
  }
  return resolved.join('/');
}

function resolveFromDirectory(baseDir: string, href: string): string {
  const clean = href.split('#')[0].split('?')[0];
  const decoded = decodeUriSafe(clean);
  const combined = baseDir ? `${baseDir}/${decoded}` : decoded;
  return normalizeZipPath(combined);
}

function zipEntryExtension(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot + 1).toLowerCase() : '';
}

function parseXml(text: string, label: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new ImportError(`${label} está corrompido ou não segue o padrão XML.`);
  }
  return doc;
}

function elementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  return Array.from(root.getElementsByTagName('*')).filter(
    (element) => (element.localName || element.nodeName.split(':').pop() || '').toLowerCase() === target,
  );
}

function firstText(root: Document, localName: string): string {
  const matches = elementsByLocalName(root, localName);
  for (const element of matches) {
    const text = cleanMetadataText(element.textContent ?? '');
    if (text) return text;
  }
  return '';
}

function cleanMetadataText(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

function cleanTitle(value: string): string {
  const text = cleanMetadataText(value);
  if (!text) return '';
  if (/^(untitled|sem t[ií]tulo|unknown|t[ií]tulo|documento sem t[ií]tulo)$/i.test(text)) return '';
  return text.slice(0, 300);
}

function cleanAuthor(value: string): string {
  const text = cleanMetadataText(value);
  if (!text) return '';
  if (/^(unknown|desconhecido|anonymous|an[oô]nimo|autor desconhecido)$/i.test(text)) return '';
  return text.slice(0, 200);
}

/**
 * Remove qualquer conteúdo ativo de um documento XHTML/SVG antes de ele ser
 * entregue ao epub.js. O epub.js também carrega o iframe em sandbox, mas a
 * higienização em profundidade reduz a superfície de ataque e evita que o
 * conteúdo tente acessar a rede.
 */
export function sanitizeEpubMarkup(source: string, kind: 'html' | 'xml' = 'html'): string {
  let output = source.replace(/^\uFEFF/, '');

  // Elementos com conteúdo ativo ou que poderiam navegar/capturar dados.
  output = output.replace(
    /<(script|iframe|object|embed|applet|form|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    '',
  );
  output = output.replace(/<(script|iframe|object|embed|applet|base)\b[^>]*\/?>/gi, '');
  output = output.replace(/<\/?(script|iframe|object|embed|applet|form|template|base)\b[^>]*>/gi, '');
  output = output.replace(
    /<meta\b[^>]*http-equiv\s*=\s*(?:"(?:refresh|content-security-policy)"|'(?:refresh|content-security-policy)'|(?:refresh|content-security-policy))[^>]*>/gi,
    '',
  );
  output = output.replace(/<link\b[^>]*rel\s*=\s*(?:"import"|'import'|import)[^>]*>/gi, '');

  // Atributos de evento (onclick, onerror, onload...).
  output = output.replace(/\son[a-z][\w:-]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // srcdoc sempre pode embutir documentos arbitrários.
  output = output.replace(/\ssrcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // URLs perigosas ou externas em atributos de navegação/carregamento
  // (inclui entidades). Nenhum recurso remoto deve ser buscado pelo EPUB.
  output = output.replace(
    /\s(href|xlink:href|src|action|formaction|poster|data|background)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,
    (match, _attribute: string, rawValue: string) => {
      const decoded = decodeEntitiesForCheck(rawValue.replace(/^["']|["']$/g, ''))
        .replace(/[\u0000-\u0020\u007f]+/g, '')
        .toLowerCase();
      if (/^(javascript|vbscript|data:text\/html|data:application\/xhtml|https?:|\/\/)/.test(decoded)) {
        return '';
      }
      return match;
    },
  );

  // srcset pode disparar várias buscas externas e não é necessário em e-books.
  output = output.replace(/\ssrcset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // CSS embutido em atributos style e blocos <style>.
  output = output.replace(/\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, (_match, quoted: string) => {
    const quote = quoted[0];
    const css = quoted.slice(1, -1);
    return ` style=${quote}${sanitizeCss(css)}${quote}`;
  });
  output = output.replace(
    /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
    (_match, open: string, css: string, close: string) => `${open}${sanitizeCss(css)}${close}`,
  );

  if (kind === 'html') {
    const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${EPUB_CSP}"/>`;
    if (/<head\b[^>]*>/i.test(output)) {
      output = output.replace(/<head\b[^>]*>/i, (head) => `${head}\n${cspMeta}`);
    } else {
      // Documento sem <head>: injeta antes do primeiro elemento de conteúdo.
      output = output.replace(/(<html\b[^>]*>)/i, `$1<head>${cspMeta}</head>`);
    }
  }

  return output;
}

function decodeEntitiesForCheck(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);?/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '')
    .replace(/&newline;/gi, '')
    .replace(/&amp;/gi, '&');
}

export function sanitizeCss(css: string): string {
  return css
    .replace(/@import\s+(?:url\s*\([^)]*\)|"[^"]*"|'[^']*'|[^;])*\s*;?/gi, '')
    .replace(/expression\s*\(/gi, 'blocked(')
    .replace(/javascript\s*:/gi, 'blocked:')
    .replace(/(?:-moz-binding|behavior)\s*:[^;}]+;?/gi, '')
    .replace(/url\(\s*['"]?\s*(?:https?:)?\/\/[^)]*\)/gi, 'none');
}

function findZipFile(zip: JSZip, wantedPath: string): JSZip.JSZipObject | null {
  const normalized = normalizeZipPath(wantedPath);
  const direct = zip.file(normalized);
  if (direct) return direct;
  const decoded = normalizeZipPath(decodeUriSafe(wantedPath));
  const decodedDirect = zip.file(decoded);
  if (decodedDirect) return decodedDirect;
  const lower = normalized.toLowerCase();
  for (const name of Object.keys(zip.files)) {
    if (name.toLowerCase() === lower) return zip.files[name];
  }
  return null;
}

function directoryOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index > 0 ? path.slice(0, index) : '';
}

interface OpfInfo {
  opfPath: string;
  opfDir: string;
  doc: Document;
  manifest: ManifestItem[];
  spineCount: number;
  coverPath: string | null;
  title: string;
  author: string | undefined;
  metadata: BookMetadata;
}

function findOpfPath(containerXml: string): string {
  const containerDoc = parseXml(containerXml, 'O arquivo de estrutura do EPUB');
  const rootfiles = elementsByLocalName(containerDoc, 'rootfile');
  const fullPath =
    rootfiles.map((element) => element.getAttribute('full-path') ?? '').find((value) => value.trim()) ??
    containerXml.match(/full-path\s*=\s*["']([^"']+)["']/i)?.[1] ??
    '';
  if (!fullPath) {
    throw new ImportError('O EPUB não possui um arquivo de conteúdo (OPF) válido.');
  }
  return normalizeZipPath(decodeUriSafe(fullPath));
}

async function readOpfInfo(zip: JSZip, containerXml: string, fallbackTitle: string): Promise<OpfInfo> {
  const opfPath = findOpfPath(containerXml);
  const opfEntry = findZipFile(zip, opfPath);
  if (!opfEntry) {
    throw new ImportError('O arquivo de conteúdo (OPF) do EPUB está ausente ou corrompido.');
  }
  const opfText = await opfEntry.async('string');
  const doc = parseXml(opfText, 'O arquivo de conteúdo (OPF) do EPUB');
  const opfDir = directoryOf(opfPath);

  const manifest: ManifestItem[] = elementsByLocalName(doc, 'item').map((element) => {
    const href = element.getAttribute('href') ?? '';
    return {
      id: element.getAttribute('id') ?? '',
      href,
      mediaType: (element.getAttribute('media-type') ?? '').toLowerCase(),
      properties: (element.getAttribute('properties') ?? '').split(/\s+/).filter(Boolean),
      path: resolveFromDirectory(opfDir, href),
    };
  });

  const spineCount = elementsByLocalName(doc, 'itemref').length;

  const metaCoverId =
    elementsByLocalName(doc, 'meta')
      .find((element) => (element.getAttribute('name') ?? '').toLowerCase() === 'cover')
      ?.getAttribute('content') ?? '';

  let coverItem: ManifestItem | undefined;
  if (metaCoverId) coverItem = manifest.find((item) => item.id === metaCoverId);
  if (!coverItem) coverItem = manifest.find((item) => item.properties.includes('cover-image'));
  if (!coverItem) {
    coverItem = manifest.find((item) => {
      const ext = zipEntryExtension(item.href);
      const looksLikeImage = item.mediaType.startsWith('image/') || IMAGE_MEDIA_EXTENSIONS.has(ext);
      return looksLikeImage && /(^|[/_-])cover([._-]|$)/i.test(item.href);
    });
  }
  if (coverItem && !(coverItem.mediaType.startsWith('image/') || IMAGE_MEDIA_EXTENSIONS.has(zipEntryExtension(coverItem.href)))) {
    coverItem = undefined;
  }

  const rawTitle = cleanTitle(firstText(doc, 'title'));
  const rawAuthor = cleanAuthor(firstText(doc, 'creator'));
  const language = cleanMetadataText(firstText(doc, 'language'));
  const publisher = cleanAuthor(firstText(doc, 'publisher'));
  const description = cleanMetadataText(elementsByLocalName(doc, 'description')[0]?.textContent ?? '').slice(0, 1200);

  const metadata: BookMetadata = {
    chapterCount: spineCount || undefined,
    language: language || undefined,
    publisher: publisher || undefined,
    description: description || undefined,
  };

  return {
    opfPath,
    opfDir,
    doc,
    manifest,
    spineCount,
    coverPath: coverItem?.path ?? null,
    title: rawTitle || fallbackTitle,
    author: rawAuthor || undefined,
    metadata,
  };
}

async function unzipEpub(buffer: ArrayBuffer): Promise<JSZip> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new ImportError('O arquivo EPUB não é um pacote ZIP válido ou está corrompido.');
  }
  const mimetype = findZipFile(zip, 'mimetype');
  if (mimetype) {
    const value = await mimetype.async('string').catch(() => '');
    if (value.trim() && value.trim() !== EPUB_MIME) {
      throw new ImportError('O arquivo tem extensão EPUB, mas não segue o padrão de e-books EPUB.');
    }
  }
  return zip;
}

async function readContainer(zip: JSZip): Promise<string> {
  const container = findZipFile(zip, 'META-INF/container.xml');
  if (!container) {
    throw new ImportError('O EPUB não possui o arquivo META-INF/container.xml e não pode ser aberto.');
  }
  return container.async('string');
}

/** Verifica limites de expansão para reduzir riscos de ZIP bombs. */
function assertSafeExpansion(zip: JSZip, label: string): void {
  let total = 0;
  const limit = 1024 * 1024 * 1024; // 1 GB descompactado
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    total += zipEntryUncompressedSize(entry);
    if (total > limit) {
      throw new ImportError(
        `${label} ultrapassa o limite de 1 GB de conteúdo descompactado e não pode ser importado com segurança.`,
      );
    }
  }
}

async function extractCover(zip: JSZip, coverPath: string | null): Promise<Blob | null> {
  if (!coverPath) return null;
  const entry = findZipFile(zip, coverPath);
  if (!entry) return null;
  try {
    const bytes = await entry.async('uint8array');
    const ext = zipEntryExtension(coverPath);
    const mime =
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'gif'
            ? 'image/gif'
            : ext === 'svg'
              ? 'image/svg+xml'
              : 'image/jpeg';
    const blob = new Blob([asBlobPart(bytes)], { type: mime });
    return await createThumbnailFromBlob(blob, 480, 720);
  } catch {
    return null;
  }
}

/**
 * Recria o EPUB com todos os documentos higienizados, mantendo o mimetype como
 * primeira entrada e sem compressão, conforme a especificação EPUB.
 */
export async function sanitizeEpubBuffer(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await unzipEpub(buffer);
  const containerXml = await readContainer(zip);
  await readOpfInfo(zip, containerXml, '');
  assertSafeExpansion(zip, 'O EPUB');

  const output = new JSZip();
  output.file('mimetype', EPUB_MIME, { compression: 'STORE' });

  for (const [name, entry] of Object.entries(zip.files)) {
    if (name === 'mimetype' || entry.dir) continue;
    const extension = zipEntryExtension(name);
    if (TEXT_MARKUP_EXTENSIONS.has(extension)) {
      const source = await entry.async('string');
      const sanitized = sanitizeEpubMarkup(source, 'html');
      output.file(name, sanitized, { compression: 'DEFLATE' });
    } else if (XML_MARKUP_EXTENSIONS.has(extension)) {
      const source = await entry.async('string');
      const sanitized = sanitizeEpubMarkup(source, 'xml');
      output.file(name, sanitized, { compression: 'DEFLATE' });
    } else if (extension === 'css') {
      const source = await entry.async('string');
      output.file(name, sanitizeCss(source), { compression: 'DEFLATE' });
    } else {
      const bytes = await entry.async('uint8array');
      output.file(name, bytes, { compression: 'DEFLATE' });
    }
  }

  return output.generateAsync({
    type: 'arraybuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    mimeType: EPUB_MIME,
  });
}

export async function inspectEpub(
  fileName: string,
  buffer: ArrayBuffer,
  report: ProgressReporter,
): Promise<PreparedBook> {
  report(0.1, 'Validando EPUB');
  const zip = await unzipEpub(buffer);
  const containerXml = await readContainer(zip);
  report(0.3, 'Lendo metadados');
  const fallbackTitle = titleFromFileName(fileName);
  const info = await readOpfInfo(zip, containerXml, fallbackTitle);

  report(0.55, 'Extraindo capa');
  const cover = await extractCover(zip, info.coverPath);

  report(0.75, 'Protegendo o conteúdo');
  const storedData = await sanitizeEpubBuffer(buffer);

  return {
    format: 'epub',
    title: info.title,
    author: info.author,
    metadata: {
      ...info.metadata,
      chapterCount: info.spineCount || info.metadata.chapterCount,
    },
    cover,
    storedData,
    mimeType: EPUB_MIME,
    fileName,
    size: storedData.byteLength,
  };
}

/** Usado na restauração de backups para nunca confiar no conteúdo de um EPUB externo. */
export async function sanitizeEpubBlob(blob: Blob): Promise<Blob> {
  const buffer = await blob.arrayBuffer();
  const sanitized = await sanitizeEpubBuffer(buffer);
  return new Blob([sanitized], { type: EPUB_MIME });
}

// Mantém o tipo JSZip referenciado em builds de produção.
export type { JSZip };
