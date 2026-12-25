import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';

interface ReaderTopBarProps {
  title: string;
  subtitle?: string;
  onBack: () => void;
  actions?: ReactNode;
}

export function ReaderTopBar({ title, subtitle, onBack, actions }: ReaderTopBarProps) {
  return (
    <header className="reader-topbar">
      <button type="button" className="reader-icon-btn" onClick={onBack} aria-label="Voltar à biblioteca">
        <ArrowLeft size={22} aria-hidden="true" />
      </button>
      <div className="reader-title-block">
        <strong className="reader-title" title={title}>
          {title}
        </strong>
        {subtitle ? <span className="reader-subtitle">{subtitle}</span> : null}
      </div>
      <div className="reader-topbar-actions">{actions}</div>
    </header>
  );
}
