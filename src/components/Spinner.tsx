interface SpinnerProps {
  label?: string;
  size?: number;
  light?: boolean;
}

export function Spinner({ label, size = 24, light = false }: SpinnerProps) {
  return (
    <span className={`spinner-wrap ${light ? 'is-light' : ''}`} role="status" aria-live="polite">
      <span className="spinner" style={{ width: size, height: size }} aria-hidden="true" />
      {label ? <span className="spinner-label">{label}</span> : <span className="sr-only">Carregando</span>}
    </span>
  );
}
