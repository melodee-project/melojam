import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

export function EmptyState({
  icon,
  title,
  message,
  children,
  compact = false,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  children?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={`empty-state ${compact ? "empty-state--compact" : ""}`}>
      <div className="empty-state__icon">{icon}</div>
      <h3>{title}</h3>
      <p>{message}</p>
      {children}
    </div>
  );
}

export function LoadingBlock({ label = "Loading…", rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="loading-block" aria-live="polite">
      <span className="loading-block__spinner">
        <LoaderCircle size={17} className="spin" />
      </span>
      <span>{label}</span>
      <div className="loading-block__rows" aria-hidden="true">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="skeleton skeleton--row" style={{ animationDelay: `${index * 80}ms` }} />
        ))}
      </div>
    </div>
  );
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="inline-error" role="alert">
      <div>
        <strong>Could not load this just now.</strong>
        <span>{message}</span>
      </div>
      {onRetry ? (
        <button type="button" className="button button--quiet button--small" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}
