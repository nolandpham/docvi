import { type LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  cta?: string;
  ctaDisabled?: boolean;
  onCtaClick?: () => void;
}

export function EmptyState({
  icon: Icon,
  title,
  subtitle,
  cta,
  ctaDisabled,
  onCtaClick
}: EmptyStateProps): JSX.Element {
  return (
    <div className="empty-state">
      <Icon size={40} strokeWidth={1.5} className="empty-icon" />
      <h3 className="empty-title">{title}</h3>
      {subtitle && <p className="empty-subtitle">{subtitle}</p>}
      {cta && (
        <button className="empty-cta" disabled={ctaDisabled} onClick={onCtaClick}>
          {cta}
        </button>
      )}
    </div>
  );
}
