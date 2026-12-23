import { useCanWrite } from "../auth/useCanWrite";
import "./status.css";
import { useId, useRef, type MouseEventHandler, type ReactNode } from "react";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import { useFocusAfterRemoval } from "./async/focusAfterRemoval";
import { SkeletonValue } from "./async/Skeleton";
import { ErrorReference } from "../shell/ServerErrorNotice";
const t = getT(componentsCatalog);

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
  /** `undefined` while the count is loading; it is never shown as 0. */
  value: number | undefined;
  context: string;
  href: string;
}) {
  const contextId = useId();
  return (
    <a
      className="ui-metric"
      href={href}
      aria-label={value === undefined ? label : `${label}: ${String(value)}`}
      aria-describedby={contextId}
    >
      <span className="ui-metric__label">{label}</span>
      <strong className="ui-metric__value">{value ?? <SkeletonValue />}</strong>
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
      /** Starts a change; not offered where the session cannot save. */
      writes?: boolean;
    }
  | {
      label: string;
      onClick: () => void;
      href?: undefined;
      disabled?: boolean;
      variant?: "primary" | "secondary";
      writes?: boolean;
    };

export function EmptyState({
  title,
  children,
  action: offered,
  role,
}: {
  title?: string;
  children?: ReactNode;
  action?: EmptyStateAction | null;
  role?: "status";
}) {
  const canWrite = useCanWrite();
  const action = offered?.writes && !canWrite ? null : offered;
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
                  ? "button-link button--primary"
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
  const ref = useRef<HTMLDivElement>(null);
  useFocusAfterRemoval(ref);
  return (
    <div className="ui-state ui-state--error" role="alert" ref={ref}>
      <p>{children}</p>
      {requestId && <ErrorReference requestId={requestId} />}
      <button type="button" className="button--secondary" onClick={onRetry}>
        {t("workspaceUI.retry")}
      </button>
    </div>
  );
}
