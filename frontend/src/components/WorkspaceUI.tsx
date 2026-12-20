import "./status.css";
import { useId, type MouseEventHandler, type ReactNode } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import { ErrorReference } from "../shell/ServerErrorNotice";
const t = getT(componentsCatalog);

/** UI Foundation v0.1. PageHeader remains in ReferenceUI for existing consumers. */
export function Page({
  titleId,
  children,
  className = "",
}: {
  titleId: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={titleId}
      className={`workspace ui-page ${className}`}
    >
      {children}
    </section>
  );
}
export function SectionHeader({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="ui-section-header">
      <h3 id={id}>{title}</h3>
      {children}
    </div>
  );
}
export function Metric({
  label,
  value,
  context,
  href,
}: {
  label: string;
  value: number;
  context: string;
  href: string;
}) {
  const contextId = useId();
  return (
    <a
      className="ui-metric"
      href={href}
      aria-label={`${label}: ${String(value)}`}
      aria-describedby={contextId}
    >
      <span className="ui-metric__label">{label}</span>
      <strong className="ui-metric__value">{value}</strong>
      <span id={contextId} className="ui-metric__context">
        {context}
      </span>
    </a>
  );
}
export function StatusBadge({
  children,
  attention = false,
  compactState,
}: {
  children: ReactNode;
  attention?: boolean;
  compactState?: "active" | "inactive";
}) {
  const statusLabel =
    typeof children === "string"
      ? children
      : compactState === "active"
        ? t("workspaceUI.active")
        : t("workspaceUI.inactive");
  if (compactState)
    return (
      <LifecycleStatus state={compactState}>{statusLabel}</LifecycleStatus>
    );
  return (
    <span className={`ui-badge${attention ? " ui-badge--attention" : ""}`}>
      {children}
    </span>
  );
}

/** Preserve domain state text; color conveys a consistent secondary meaning. */
export function LifecycleStatus({
  state,
  children,
}: {
  state: string;
  children?: ReactNode;
}) {
  const tones: Record<string, string> = {
    active: "success",
    completed: "success",
    dead: "danger",
    failed: "danger",
    abandoned: "muted",
    lost: "danger",
    transferred: "warning",
    cancelled: "warning",
    canceled: "warning",
    exhausted: "muted",
    discarded: "muted",
    reintegrated: "muted",
    depleted: "muted",
    archived: "muted",
    retired: "muted",
    reversed: "muted",
    inactive: "muted",
    unknown: "muted",
  };
  return (
    <span
      className={`ui-status-chip ui-status-chip--${tones[state] ?? "muted"}`}
      data-status={state}
    >
      {children ?? state.charAt(0).toUpperCase() + state.slice(1)}
    </span>
  );
}
export type EmptyStateAction =
  | {
      label: string;
      href: string;
      onClick?: MouseEventHandler<HTMLAnchorElement>;
      variant?: "primary" | "secondary";
    }
  | {
      label: string;
      onClick: () => void;
      href?: undefined;
      disabled?: boolean;
      variant?: "primary" | "secondary";
    };

export function EmptyState({
  title,
  children,
  action,
  role,
}: {
  title?: string;
  children?: ReactNode;
  action?: EmptyStateAction | null;
  role?: "status";
}) {
  if (!action && !title)
    return (
      <p className="ui-state" role={role}>
        {children}
      </p>
    );
  const variant = action?.variant ?? "secondary";
  return (
    <div className="ui-state ui-state--empty" role={role}>
      {title && <h3>{title}</h3>}
      {children && <p>{children}</p>}
      {action && (
        <div className="ui-state__actions">
          {action.href !== undefined ? (
            <a
              className={
                variant === "primary"
                  ? "button-link"
                  : "button-link button--secondary"
              }
              href={action.href}
              onClick={action.onClick}
            >
              {action.label}
            </a>
          ) : (
            <button
              type="button"
              className={
                variant === "primary" ? "button--primary" : "button--secondary"
              }
              disabled={action.disabled}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
export function LoadingState({ children }: { children: ReactNode }) {
  return (
    <p className="ui-state" role="status">
      {children}
    </p>
  );
}
export function ErrorState({
  children,
  onRetry,
  requestId,
}: {
  children: ReactNode;
  onRetry: () => void;
  requestId?: string | null;
}) {
  return (
    <div className="ui-state ui-state--error" role="alert">
      <p>{children}</p>
      {requestId && <ErrorReference requestId={requestId} />}
      <button type="button" className="button--secondary" onClick={onRetry}>
        {t("workspaceUI.retry")}
      </button>
    </div>
  );
}
