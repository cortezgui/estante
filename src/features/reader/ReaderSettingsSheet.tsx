import { useEffect, useState } from 'react';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  Check,
  Columns2,
  EyeOff,
  FileText,
  GalleryHorizontal,
  Hand,
  Maximize2,
  Minus,
  MoveHorizontal,
  Plus,
  RotateCcw,
  Rows3,
  Scan,
  SlidersHorizontal,
  Sparkles,
  Type,
} from 'lucide-react';
import { Sheet } from '../../components/Sheet';
import { clamp } from '../../lib/utils';
import {
  EPUB_THEMES,
  type BookFormat,
  type ComicPreferences,
  type EpubFontFamily,
  type EpubPreferences,
  type EpubTextAlign,
  type EpubTheme,
  type GestureSettings,
  type PdfPreferences,
} from '../../types';
import type {
  ResolvedComicPreferences,
  ResolvedEpubPreferences,
  ResolvedPdfPreferences,
} from '../../lib/preferences';

interface ReaderSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  format: BookFormat;
  epub: ResolvedEpubPreferences;
  pdf: ResolvedPdfPreferences;
  comic: ResolvedComicPreferences;
  gestures: GestureSettings;
  viewportWidth: number;
  fullscreen: boolean;
  onChangeEpub: (patch: Partial<EpubPreferences>) => void;
  onChangePdf: (patch: Partial<PdfPreferences>) => void;
  onChangeComic: (patch: Partial<ComicPreferences>) => void;
  onChangeGestures: (patch: Partial<GestureSettings>) => void;
  onResetDefaults: () => void;
  onSaveGlobal: () => void;
  onToggleFullscreen: () => void;
  onHideControls: () => void;
}

type TabId = 'texto' | 'pagina' | 'layout' | 'gestos';

const EPUB_THEME_ORDER: EpubTheme[] = ['claro', 'papel', 'sepia', 'cinza', 'escuro', 'personalizado'];

const FONT_OPTIONS: Array<{ value: EpubFontFamily; label: string; stack?: string }> = [
  { value: 'original', label: 'Original' },
  { value: 'serif', label: 'Serifada', stack: "Georgia, 'Iowan Old Style', 'Palatino Linotype', serif" },
  { value: 'sans', label: 'Sem serifa', stack: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif" },
  { value: 'mono', label: 'Monoespaçada', stack: "'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace" },
  { value: 'georgia', label: 'Georgia', stack: 'Georgia, serif' },
  { value: 'arial', label: 'Arial', stack: 'Arial, Helvetica, sans-serif' },
];

const LINE_HEIGHTS = [
  { value: 1.4, label: 'Compacto' },
  { value: 1.65, label: 'Padrão' },
  { value: 1.9, label: 'Confortável' },
  { value: 2.15, label: 'Amplo' },
];

const ALIGN_OPTIONS: Array<{ value: EpubTextAlign; label: string; icon: React.ReactNode }> = [
  { value: 'original', label: 'Original', icon: <FileText size={16} aria-hidden="true" /> },
  { value: 'left', label: 'Esquerda', icon: <AlignLeft size={16} aria-hidden="true" /> },
  { value: 'justify', label: 'Justificado', icon: <AlignJustify size={16} aria-hidden="true" /> },
  { value: 'center', label: 'Centralizado', icon: <AlignCenter size={16} aria-hidden="true" /> },
];

const PDF_FIT_OPTIONS: Array<{ value: PdfPreferences['fitMode']; label: string }> = [
  { value: 'width', label: 'Largura' },
  { value: 'height', label: 'Altura' },
  { value: 'page', label: 'Página' },
  { value: 'custom', label: 'Livre' },
];

function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
  testId,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <label className={`setting-toggle ${disabled ? 'is-disabled' : ''}`}>
      <span className="setting-toggle-copy">
        <strong>{label}</strong>
        {description ? <small>{description}</small> : null}
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        data-testid={testId}
      />
      <span className="setting-switch" aria-hidden="true" />
    </label>
  );
}

function RangeRow({
  label,
  valueLabel,
  min,
  max,
  step,
  value,
  onChange,
  testId,
}: {
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  testId?: string;
}) {
  return (
    <div className="appearance-group">
      <div className="appearance-label-row">
        <span className="appearance-label">{label}</span>
        <span className="setting-value">{valueLabel}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label={label}
        data-testid={testId}
      />
    </div>
  );
}

function ChoiceChips<T extends string | number>({
  label,
  options,
  value,
  onChange,
  ariaLabel,
  icons,
}: {
  label?: string;
  options: Array<{ value: T; label: string; icon?: React.ReactNode; disabled?: boolean }>;
  value: T | null;
  onChange: (value: T) => void;
  ariaLabel?: string;
  icons?: boolean;
}) {
  return (
    <div className="appearance-group">
      {label ? <span className="appearance-label">{label}</span> : null}
      <div className="chip-group" role="group" aria-label={ariaLabel ?? label}>
        {options.map((option) => {
          const active = value === option.value;
          return (
            <button
              key={String(option.value)}
              type="button"
              className={`option-chip ${active ? 'is-active' : ''} ${icons ? 'has-icon' : ''}`}
              onClick={() => onChange(option.value)}
              aria-pressed={active}
              disabled={option.disabled}
              title={option.disabled ? 'Disponível apenas em telas largas' : undefined}
            >
              {option.icon}
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReaderSettingsSheet({
  open,
  onClose,
  format,
  epub,
  pdf,
  comic,
  gestures,
  viewportWidth,
  fullscreen,
  onChangeEpub,
  onChangePdf,
  onChangeComic,
  onChangeGestures,
  onResetDefaults,
  onSaveGlobal,
  onToggleFullscreen,
  onHideControls,
}: ReaderSettingsSheetProps) {
  const defaultTab: TabId = format === 'epub' ? 'texto' : 'pagina';
  const [tab, setTab] = useState<TabId>(defaultTab);
  const wideEnough = viewportWidth >= 760;
  const animationsEnabled = format === 'epub' ? epub.animations : format === 'pdf' ? pdf.animations : comic.animations;
  const changeAnimations = (animations: boolean) => {
    if (format === 'epub') onChangeEpub({ animations });
    else if (format === 'pdf') onChangePdf({ animations });
    else onChangeComic({ animations });
  };

  useEffect(() => {
    if (open) setTab(format === 'epub' ? 'texto' : 'pagina');
  }, [open, format]);

  const activeTab: TabId = format === 'epub' && tab === 'pagina' ? 'texto' : tab;
  const theme =
    epub.theme === 'personalizado'
      ? {
          ...EPUB_THEMES.personalizado,
          background: epub.customBackground ?? EPUB_THEMES.personalizado.background,
          foreground: epub.customForeground ?? EPUB_THEMES.personalizado.foreground,
          link: epub.customLink ?? EPUB_THEMES.personalizado.link,
        }
      : EPUB_THEMES[epub.theme] ?? EPUB_THEMES.papel;

  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode }> =
    format === 'epub'
      ? [
          { id: 'texto', label: 'Texto e tema', icon: <Type size={16} aria-hidden="true" /> },
          { id: 'layout', label: 'Layout', icon: <Columns2 size={16} aria-hidden="true" /> },
          { id: 'gestos', label: 'Gestos', icon: <Hand size={16} aria-hidden="true" /> },
        ]
      : [
          { id: 'pagina', label: format === 'pdf' ? 'Página e zoom' : 'Leitura e zoom', icon: <Scan size={16} aria-hidden="true" /> },
          { id: 'layout', label: 'Layout', icon: <Rows3 size={16} aria-hidden="true" /> },
          { id: 'gestos', label: 'Gestos', icon: <Hand size={16} aria-hidden="true" /> },
        ];

  const fontStackForPreview =
    epub.fontFamily === 'sans'
      ? "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif"
      : epub.fontFamily === 'mono'
        ? "Menlo, Consolas, monospace"
        : epub.fontFamily === 'georgia'
          ? 'Georgia, serif'
          : epub.fontFamily === 'arial'
            ? 'Arial, sans-serif'
            : epub.fontFamily === 'original'
              ? 'inherit'
              : "Georgia, 'Times New Roman', serif";

  const setFontFamily = (fontFamily: EpubFontFamily) => {
    onChangeEpub({
      fontFamily,
      preserveOriginal: false,
      ...(fontFamily === 'sans' ? { font: 'sans' as const } : fontFamily === 'serif' ? { font: 'serif' as const } : {}),
    });
  };

  const changeZoom = (next: number) => clamp(Math.round(next * 100) / 100, 1, 3);

  return (
    <Sheet open={open} onClose={onClose} labelledBy="appearance-title" className="appearance-sheet">
      <div className="sheet-header">
        <div>
          <span className="eyebrow">Leitura</span>
          <h2 id="appearance-title">Aparência e ajustes</h2>
        </div>
        <button type="button" className="icon-btn subtle" onClick={onClose} aria-label="Fechar aparência">
          <span aria-hidden="true">×</span>
        </button>
      </div>

      <div className="settings-tabs" role="tablist" aria-label="Categorias de ajustes">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            className={`settings-tab ${activeTab === item.id ? 'is-active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </div>

      <div className="appearance-body reader-settings-body">
        {format === 'epub' && activeTab === 'texto' ? (
          <>
            <div
              className="appearance-preview"
              style={{ background: theme.background, color: theme.foreground }}
              aria-hidden="true"
            >
              <p
                style={{
                  fontFamily: fontStackForPreview,
                  fontSize: `${Math.round(16 * (epub.fontSize / 100) * 10) / 10}px`,
                  lineHeight: epub.lineHeight,
                  letterSpacing: `${epub.letterSpacing}em`,
                  fontWeight: epub.fontWeight === 'bold' ? 700 : 400,
                  textAlign: epub.textAlign === 'original' ? 'left' : epub.textAlign,
                  textIndent: epub.paragraphIndent > 0 ? `${epub.paragraphIndent}em` : undefined,
                  marginBottom: `${epub.paragraphSpacing}em`,
                }}
              >
                Ler é voltar a si mesmo <span style={{ color: theme.muted }}>em silêncio</span>.
              </p>
              <p
                style={{
                  fontFamily: fontStackForPreview,
                  fontSize: `${Math.round(14 * (epub.fontSize / 100) * 10) / 10}px`,
                  lineHeight: epub.lineHeight,
                  letterSpacing: `${epub.letterSpacing}em`,
                  fontWeight: epub.fontWeight === 'bold' ? 700 : 400,
                  textAlign: epub.textAlign === 'original' ? 'left' : epub.textAlign,
                  marginBottom: 0,
                  color: theme.muted,
                }}
              >
                Um livro aberto é uma conversa tranquila com outra mente.
              </p>
            </div>

            {epub.preserveOriginal ? (
              <div className="inline-note">
                <Sparkles size={17} aria-hidden="true" />
                <span>
                  Estilo original do livro preservado. Ajustes de tipografia voltam a valer quando você alterar uma
                  opção abaixo ou tocar em restaurar.
                </span>
              </div>
            ) : null}

            <div className="appearance-group">
              <div className="appearance-label-row">
                <span className="appearance-label">Tamanho do texto</span>
                <span className="appearance-value">{epub.fontSize}%</span>
              </div>
              <div className="font-size-row">
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangeEpub({ fontSize: clamp(epub.fontSize - 5, 80, 180), preserveOriginal: false })}
                  disabled={epub.fontSize <= 80}
                  aria-label="Diminuir tamanho do texto"
                >
                  <Minus size={18} aria-hidden="true" />
                </button>
                <input
                  type="range"
                  min={80}
                  max={180}
                  step={5}
                  value={epub.fontSize}
                  onChange={(event) => onChangeEpub({ fontSize: Number(event.target.value), preserveOriginal: false })}
                  aria-label="Tamanho do texto"
                  data-testid="epub-font-size"
                />
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangeEpub({ fontSize: clamp(epub.fontSize + 5, 80, 180), preserveOriginal: false })}
                  disabled={epub.fontSize >= 180}
                  aria-label="Aumentar tamanho do texto"
                >
                  <Plus size={18} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="appearance-group">
              <span className="appearance-label">Fonte</span>
              <div className="chip-group" role="group" aria-label="Tipo de fonte">
                {FONT_OPTIONS.map((option) => {
                  const active = epub.fontFamily === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={`option-chip font-chip ${active ? 'is-active' : ''}`}
                      onClick={() => setFontFamily(option.value)}
                      aria-pressed={active}
                      style={option.stack ? { fontFamily: option.stack } : undefined}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-two-columns">
              <div className="appearance-group">
                <span className="appearance-label">Peso</span>
                <div className="segmented-control compact" role="group" aria-label="Peso da fonte">
                  <button
                    type="button"
                    className={epub.fontWeight !== 'bold' ? 'is-active' : ''}
                    onClick={() => onChangeEpub({ fontWeight: 'normal', preserveOriginal: false })}
                    aria-pressed={epub.fontWeight !== 'bold'}
                  >
                    Normal
                  </button>
                  <button
                    type="button"
                    className={epub.fontWeight === 'bold' ? 'is-active' : ''}
                    onClick={() => onChangeEpub({ fontWeight: 'bold', preserveOriginal: false })}
                    aria-pressed={epub.fontWeight === 'bold'}
                  >
                    Negrito
                  </button>
                </div>
              </div>
              <div className="appearance-group">
                <span className="appearance-label">Alinhamento</span>
                <div className="chip-group" role="group" aria-label="Alinhamento do texto">
                  {ALIGN_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`option-chip option-chip-icon ${epub.textAlign === option.value ? 'is-active' : ''}`}
                      onClick={() => onChangeEpub({ textAlign: option.value, preserveOriginal: false })}
                      aria-pressed={epub.textAlign === option.value}
                      aria-label={option.label}
                      title={option.label}
                    >
                      {option.icon}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="appearance-group">
              <span className="appearance-label">Altura de linha</span>
              <div className="chip-group" role="group" aria-label="Espaçamento entre linhas">
                {LINE_HEIGHTS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`option-chip ${Math.abs(epub.lineHeight - option.value) < 0.03 ? 'is-active' : ''}`}
                    onClick={() => onChangeEpub({ lineHeight: option.value, preserveOriginal: false })}
                    aria-pressed={Math.abs(epub.lineHeight - option.value) < 0.03}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <RangeRow
                label="Ajuste fino da altura de linha"
                valueLabel={epub.lineHeight.toFixed(2)}
                min={1.2}
                max={2.2}
                step={0.05}
                value={epub.lineHeight}
                onChange={(value) => onChangeEpub({ lineHeight: value, preserveOriginal: false })}
              />
            </div>

            <RangeRow
              label="Espaçamento entre letras"
              valueLabel={`${epub.letterSpacing.toFixed(2)} em`}
              min={0}
              max={0.2}
              step={0.01}
              value={epub.letterSpacing}
              onChange={(value) => onChangeEpub({ letterSpacing: value, preserveOriginal: false })}
            />
            <RangeRow
              label="Recuo da primeira linha"
              valueLabel={`${epub.paragraphIndent.toFixed(1)} em`}
              min={0}
              max={3}
              step={0.1}
              value={epub.paragraphIndent}
              onChange={(value) => onChangeEpub({ paragraphIndent: value, preserveOriginal: false })}
            />
            <RangeRow
              label="Espaçamento entre parágrafos"
              valueLabel={`${epub.paragraphSpacing.toFixed(1)} em`}
              min={0}
              max={1.5}
              step={0.1}
              value={epub.paragraphSpacing}
              onChange={(value) => onChangeEpub({ paragraphSpacing: value, preserveOriginal: false })}
            />

            <div className="appearance-group">
              <span className="appearance-label">Tema e cores</span>
              <div className="theme-swatches" role="group" aria-label="Tema de leitura">
                {EPUB_THEME_ORDER.map((key) => {
                  const item = EPUB_THEMES[key];
                  const active = epub.theme === key;
                  const swatchBg =
                    key === 'personalizado'
                      ? epub.customBackground ?? item.background
                      : item.background;
                  const swatchFg =
                    key === 'personalizado'
                      ? epub.customForeground ?? item.foreground
                      : item.foreground;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`theme-swatch ${active ? 'is-active' : ''}`}
                      onClick={() => onChangeEpub({ theme: key })}
                      aria-pressed={active}
                      aria-label={`Tema ${item.label}`}
                      data-testid={`epub-theme-${key}`}
                    >
                      <span
                        className="theme-swatch-circle"
                        style={{ background: swatchBg, color: swatchFg, borderColor: item.link }}
                      >
                        Aa
                      </span>
                      <span className="theme-swatch-label">{item.label}</span>
                    </button>
                  );
                })}
              </div>
              {epub.theme === 'personalizado' ? (
                <div className="custom-colors">
                  <label className="color-field">
                    <span>Fundo</span>
                    <input
                      type="color"
                      value={epub.customBackground}
                      onChange={(event) => onChangeEpub({ customBackground: event.target.value })}
                      aria-label="Cor de fundo personalizada"
                    />
                  </label>
                  <label className="color-field">
                    <span>Texto</span>
                    <input
                      type="color"
                      value={epub.customForeground}
                      onChange={(event) => onChangeEpub({ customForeground: event.target.value })}
                      aria-label="Cor do texto personalizada"
                    />
                  </label>
                  <label className="color-field">
                    <span>Links</span>
                    <input
                      type="color"
                      value={epub.customLink}
                      onChange={(event) => onChangeEpub({ customLink: event.target.value })}
                      aria-label="Cor dos links personalizada"
                    />
                  </label>
                </div>
              ) : null}
            </div>

            <RangeRow
              label="Brilho da leitura (ajuste do app)"
              valueLabel={`${Math.round(epub.brightness * 100)}%`}
              min={0.4}
              max={1}
              step={0.05}
              value={epub.brightness}
              onChange={(value) => onChangeEpub({ brightness: value })}
              testId="epub-brightness"
            />
            <p className="settings-hint">
              O brilho acima é uma camada de escurecimento do aplicativo; ele não altera o brilho físico da tela do
              iPhone.
            </p>

            <ToggleRow
              label="Reduzir elementos visuais"
              description="Atenua sombras, bordas e fundos decorativos do livro para uma leitura mais limpa."
              checked={epub.reduceVisuals}
              onChange={(value) => onChangeEpub({ reduceVisuals: value })}
            />

            <div className="settings-actions">
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={() => onChangeEpub({ preserveOriginal: true })}
              >
                <Sparkles size={16} aria-hidden="true" />
                Restaurar estilo original do livro
              </button>
            </div>
          </>
        ) : null}

        {format === 'epub' && activeTab === 'layout' ? (
          <>
            <ChoiceChips
              label="Modo de leitura"
              ariaLabel="Layout do EPUB"
              options={[
                { value: 'paginated', label: 'Paginado' },
                { value: 'scroll', label: 'Rolagem vertical' },
              ]}
              value={epub.layout}
              onChange={(layout) => onChangeEpub({ layout })}
            />
            <ChoiceChips
              label="Páginas lado a lado"
              ariaLabel="Páginas lado a lado"
              options={[
                { value: 'single', label: 'Uma página' },
                { value: 'double', label: 'Duas páginas', disabled: !wideEnough },
              ]}
              value={epub.spread}
              onChange={(spread) => onChangeEpub({ spread })}
            />
            {!wideEnough ? (
              <p className="settings-hint">
                Duas páginas só ficam disponíveis em telas largas (tablet ou computador). No iPhone, o texto continua em
                uma página por vez para manter a leitura confortável.
              </p>
            ) : null}
            <RangeRow
              label="Largura máxima da coluna"
              valueLabel={epub.columnWidth === 0 ? 'Automática' : `${epub.columnWidth} px`}
              min={0}
              max={1200}
              step={20}
              value={epub.columnWidth}
              onChange={(columnWidth) => onChangeEpub({ columnWidth })}
            />
            <RangeRow
              label="Margens laterais"
              valueLabel={`${epub.margin} px`}
              min={0}
              max={64}
              step={2}
              value={epub.margin}
              onChange={(margin) => onChangeEpub({ margin })}
            />
          </>
        ) : null}

        {format === 'pdf' && activeTab === 'pagina' ? (
          <>
            <ChoiceChips
              label="Ajuste da página"
              ariaLabel="Ajuste da página"
              options={PDF_FIT_OPTIONS}
              value={pdf.fitMode}
              onChange={(fitMode) =>
                onChangePdf(fitMode === 'custom' ? { fitMode } : { fitMode, zoom: 1 })
              }
            />
            <ChoiceChips
              label="Tamanho original"
              options={[
                { value: 'original', label: 'Tamanho original (100%)' },
                { value: 'livre', label: 'Personalizado (usar zoom abaixo)' },
              ]}
              value={pdf.fitMode === 'custom' && Math.abs(pdf.zoom - 1) < 0.001 ? 'original' : 'livre'}
              onChange={(value) =>
                value === 'original' ? onChangePdf({ fitMode: 'custom', zoom: 1 }) : onChangePdf({ fitMode: 'custom' })
              }
            />
            <div className="appearance-group">
              <div className="appearance-label-row">
                <span className="appearance-label">Zoom</span>
                <span className="setting-value">{Math.round(pdf.zoom * 100)}%</span>
              </div>
              <div className="font-size-row">
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangePdf({ zoom: changeZoom(pdf.zoom - 0.25) })}
                  disabled={pdf.zoom <= 1}
                  aria-label="Diminuir zoom"
                >
                  <Minus size={18} aria-hidden="true" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={pdf.zoom}
                  onChange={(event) => onChangePdf({ zoom: Number(event.target.value) })}
                  aria-label="Zoom do PDF"
                />
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangePdf({ zoom: changeZoom(pdf.zoom + 0.25) })}
                  disabled={pdf.zoom >= 3}
                  aria-label="Aumentar zoom"
                >
                  <Plus size={18} aria-hidden="true" />
                </button>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => onChangePdf({ fitMode: 'width', zoom: 1 })}
              >
                <RotateCcw size={15} aria-hidden="true" />
                Restaurar zoom e ajuste
              </button>
            </div>
            <ChoiceChips
              label="Filtro de cor (apenas exibição)"
              ariaLabel="Filtro de cor do PDF"
              options={[
                { value: 'none', label: 'Original' },
                { value: 'sepia', label: 'Sépia' },
                { value: 'gray', label: 'Cinza' },
                { value: 'night', label: 'Noturno' },
              ]}
              value={pdf.colorFilter ?? 'none'}
              onChange={(colorFilter) => onChangePdf({ colorFilter: colorFilter as PdfPreferences['colorFilter'] })}
            />
            <ToggleRow
              label="Modo texto (experimental)"
              description="Extrai a camada de texto do PDF e reorganiza em uma página legível. Colunas, imagens e a diagramação original não são preservadas; funciona melhor em PDFs com texto selecionável."
              checked={pdf.textMode ?? false}
              onChange={(textMode) => onChangePdf({ textMode })}
              testId="pdf-text-mode"
            />
          </>
        ) : null}

        {format === 'pdf' && activeTab === 'layout' ? (
          <>
            <ChoiceChips
              label="Layout de leitura"
              ariaLabel="Layout do PDF"
              options={[
                { value: 'single', label: 'Página individual' },
                { value: 'vertical', label: 'Rolagem vertical' },
              ]}
              value={pdf.layout ?? 'single'}
              onChange={(layout) => onChangePdf({ layout: layout as PdfPreferences['layout'] })}
            />
            <ChoiceChips
              label="Páginas lado a lado"
              ariaLabel="Páginas lado a lado no PDF"
              options={[
                { value: 'single', label: 'Uma página' },
                {
                  value: 'double',
                  label: 'Duas páginas',
                  disabled: !wideEnough || (pdf.layout ?? 'single') === 'vertical' || Boolean(pdf.textMode),
                },
              ]}
              value={pdf.spread ?? 'single'}
              onChange={(spread) => onChangePdf({ spread: spread as PdfPreferences['spread'] })}
            />
            <p className="settings-hint">
              Duas páginas exigem uma tela larga (tablet ou computador) e o layout de página individual. No iPhone,
              uma página por vez.
            </p>
            <RangeRow
              label="Margens"
              valueLabel={`${pdf.margin ?? 12} px`}
              min={0}
              max={48}
              step={2}
              value={pdf.margin ?? 12}
              onChange={(margin) => onChangePdf({ margin })}
            />
            <RangeRow
              label="Espaçamento entre páginas"
              valueLabel={`${pdf.pageGap ?? 16} px`}
              min={0}
              max={64}
              step={2}
              value={pdf.pageGap ?? 16}
              onChange={(pageGap) => onChangePdf({ pageGap })}
            />
            <RangeRow
              label="Largura máxima no modo vertical"
              valueLabel={(pdf.maxWidth ?? 0) === 0 ? 'Sem limite' : `${pdf.maxWidth} px`}
              min={0}
              max={1600}
              step={40}
              value={pdf.maxWidth ?? 0}
              onChange={(maxWidth) => onChangePdf({ maxWidth })}
            />
            <ChoiceChips
              label="Rotação da página"
              ariaLabel="Rotação da página"
              options={[
                { value: 0, label: '0°' },
                { value: 90, label: '90°' },
                { value: 180, label: '180°' },
                { value: 270, label: '270°' },
              ]}
              value={pdf.rotation ?? 0}
              onChange={(rotation) => onChangePdf({ rotation: rotation as PdfPreferences['rotation'] })}
            />
          </>
        ) : null}

        {format !== 'epub' && format !== 'pdf' && activeTab === 'pagina' ? (
          <>
            <ChoiceChips
              label="Modo de leitura"
              ariaLabel="Modo de leitura"
              options={[
                {
                  value: 'horizontal',
                  label: 'Página a página',
                  icon: <GalleryHorizontal size={15} aria-hidden="true" />,
                },
                { value: 'vertical', label: 'Rolagem vertical', icon: <Rows3 size={15} aria-hidden="true" /> },
              ]}
              value={comic.mode}
              onChange={(mode) => onChangeComic({ mode: mode as ComicPreferences['mode'] })}
              icons
            />
            <ChoiceChips
              label="Ajuste da página"
              ariaLabel="Ajuste da página"
              options={[
                { value: 'contain', label: 'Tela' },
                { value: 'width', label: 'Largura' },
                { value: 'height', label: 'Altura' },
                { value: 'original', label: 'Original' },
              ]}
              value={comic.fit}
              onChange={(fit) => onChangeComic({ fit: fit as ComicPreferences['fit'] })}
            />
            <ChoiceChips
              label="Páginas lado a lado"
              ariaLabel="Páginas lado a lado"
              options={[
                { value: 'single', label: 'Uma página' },
                { value: 'double', label: 'Duas páginas', disabled: !wideEnough || comic.mode === 'vertical' },
              ]}
              value={comic.spread}
              onChange={(spread) => onChangeComic({ spread })}
            />
            {!wideEnough ? (
              <p className="settings-hint">
                Duas páginas exigem uma tela larga e o modo página a página. No iPhone, uma página por vez.
              </p>
            ) : null}
            <div className="appearance-group">
              <div className="appearance-label-row">
                <span className="appearance-label">Zoom</span>
                <span className="setting-value">{Math.round(comic.zoom * 100)}%</span>
              </div>
              <div className="font-size-row">
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangeComic({ zoom: changeZoom(comic.zoom - 0.25) })}
                  disabled={comic.zoom <= 1}
                  aria-label="Diminuir zoom"
                >
                  <Minus size={18} aria-hidden="true" />
                </button>
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={comic.zoom}
                  onChange={(event) => onChangeComic({ zoom: Number(event.target.value) })}
                  aria-label="Zoom dos quadrinhos"
                />
                <button
                  type="button"
                  className="round-btn"
                  onClick={() => onChangeComic({ zoom: changeZoom(comic.zoom + 0.25) })}
                  disabled={comic.zoom >= 3}
                  aria-label="Aumentar zoom"
                >
                  <Plus size={18} aria-hidden="true" />
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => onChangeComic({ zoom: 1 })}>
                <RotateCcw size={15} aria-hidden="true" />
                Restaurar zoom (100%)
              </button>
            </div>
          </>
        ) : null}

        {format !== 'epub' && activeTab === 'layout' ? (
          <>
            <RangeRow
              label="Margens"
              valueLabel={`${comic.margin ?? 12} px`}
              min={0}
              max={48}
              step={2}
              value={comic.margin ?? 12}
              onChange={(margin) => onChangeComic({ margin })}
            />
            <RangeRow
              label="Espaçamento entre páginas"
              valueLabel={`${comic.pageGap ?? 10} px`}
              min={0}
              max={64}
              step={2}
              value={comic.pageGap ?? 10}
              onChange={(pageGap) => onChangeComic({ pageGap })}
            />
            <div className="inline-note">
              <MoveHorizontal size={17} aria-hidden="true" />
              <span>
                A orientação acompanha o aparelho: gire o iPhone para alternar entre retrato e paisagem. Em paisagem,
                as páginas usam melhor a largura disponível.
              </span>
            </div>
          </>
        ) : null}

        {activeTab === 'gestos' ? (
          <>
            <ToggleRow
              label="Ativar gestos de leitura"
              description="Desative para usar apenas os botões e a rolagem nativa."
              checked={gestures.enabled}
              onChange={(enabled) => onChangeGestures({ enabled })}
            />
            <div className={gestures.enabled ? '' : 'settings-disabled-group'}>
              <ToggleRow
                label="Toque lateral para virar página"
                description="Toque nos 28% laterais da tela: direita avança, esquerda volta."
                checked={gestures.tapNavigation}
                disabled={!gestures.enabled}
                onChange={(tapNavigation) => onChangeGestures({ tapNavigation })}
              />
              <ToggleRow
                label="Deslizar para virar página"
                description="Deslize horizontalmente quando a página não estiver ampliada."
                checked={gestures.swipeNavigation}
                disabled={!gestures.enabled}
                onChange={(swipeNavigation) => onChangeGestures({ swipeNavigation })}
              />
              <ToggleRow
                label="Toque duplo para ampliar"
                description="Alterna entre 100% e 200% no ponto tocado."
                checked={gestures.doubleTapZoom}
                disabled={!gestures.enabled}
                onChange={(doubleTapZoom) => onChangeGestures({ doubleTapZoom })}
              />
              <ToggleRow
                label="Pinça para ampliar"
                description="Aproxime ou afaste dois dedos para ajustar o zoom."
                checked={gestures.pinchZoom}
                disabled={!gestures.enabled}
                onChange={(pinchZoom) => onChangeGestures({ pinchZoom })}
              />
              <ToggleRow
                label="Toque no centro oculta os controles"
                description="Toque na região central para mostrar ou ocultar as barras."
                checked={gestures.tapCenterControls}
                disabled={!gestures.enabled}
                onChange={(tapCenterControls) => onChangeGestures({ tapCenterControls })}
              />
            </div>
            <p className="settings-hint">
              Os gestos respeitam as áreas seguras do iPhone. O zoom por pinça e o arrasto de página ampliada ficam
              disponíveis em PDF e quadrinhos; no EPUB, a pinça ajusta o tamanho do texto.
            </p>
          </>
        ) : null}

        <ToggleRow
          label="Animações e transições"
          description="Transições suaves ao trocar tema, abrir painéis e atualizar a leitura. Desative para respostas imediatas ou para reduzir movimento."
          checked={animationsEnabled}
          onChange={changeAnimations}
        />

        <div className="settings-footer">
          <button type="button" className="btn btn-secondary btn-small" onClick={onToggleFullscreen}>
            {fullscreen ? <MinimizeIcon /> : <Maximize2 size={16} aria-hidden="true" />}
            {fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
          </button>
          <button type="button" className="btn btn-secondary btn-small" onClick={onHideControls}>
            <EyeOff size={16} aria-hidden="true" />
            Ocultar controles
          </button>
        </div>

        <div className="settings-footer settings-footer-end">
          <button type="button" className="btn btn-secondary btn-small" onClick={onSaveGlobal}>
            <Check size={16} aria-hidden="true" />
            Salvar como padrão global
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={onResetDefaults}>
            <RotateCcw size={15} aria-hidden="true" />
            Restaurar padrões
          </button>
        </div>
      </div>
    </Sheet>
  );
}

function MinimizeIcon() {
  return <SlidersHorizontal size={16} aria-hidden="true" />;
}

