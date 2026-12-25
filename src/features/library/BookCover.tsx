import { BookOpen } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { BookRecord } from '../../types';

const PALETTES: Array<{ from: string; to: string; accent: string; ink: string }> = [
  { from: '#1d4b40', to: '#0f2e28', accent: '#efbf7a', ink: '#fff9ed' },
  { from: '#6b2f25', to: '#3c1814', accent: '#f3c897', ink: '#fff8ee' },
  { from: '#2b3e63', to: '#151f36', accent: '#e9c27a', ink: '#f8f5ed' },
  { from: '#5a3f6b', to: '#2e1f3c', accent: '#f1c9a0', ink: '#fbf5f0' },
  { from: '#72561f', to: '#3e2e0e', accent: '#fbe6b5', ink: '#fff9eb' },
  { from: '#24565d', to: '#102c33', accent: '#f2c58a', ink: '#f7fbfa' },
  { from: '#7a3f4b', to: '#411d27', accent: '#f4d0a4', ink: '#fff7f2' },
  { from: '#3f5133', to: '#1d2817', accent: '#f0d28d', ink: '#fbf9ef' },
];

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

interface BookCoverProps {
  book: BookRecord;
  coverUrl?: string;
  className?: string;
}

export function BookCover({ book, coverUrl, className = '' }: BookCoverProps) {
  if (coverUrl) {
    return (
      <div className={`book-cover has-image ${className}`} aria-hidden="true">
        <img src={coverUrl} alt="" loading="lazy" decoding="async" draggable={false} />
      </div>
    );
  }

  const palette = PALETTES[hashString(`${book.title}|${book.author ?? ''}|${book.id}`) % PALETTES.length];
  const style = {
    '--cover-from': palette.from,
    '--cover-to': palette.to,
    '--cover-accent': palette.accent,
    '--cover-ink': palette.ink,
  } as CSSProperties;

  return (
    <div className={`book-cover fallback ${className}`} style={style} aria-hidden="true">
      <div className="cover-fallback-inner">
        <span className="cover-fallback-brand">
          <BookOpen size={13} strokeWidth={2.2} />
          Estante
        </span>
        <span className="cover-fallback-rule" />
        <span className="cover-fallback-title">{book.title}</span>
        {book.author ? <span className="cover-fallback-author">{book.author}</span> : null}
        <span className="cover-fallback-format">{book.format.toUpperCase()}</span>
      </div>
    </div>
  );
}
