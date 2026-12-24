import { useCanWrite } from "../../auth/useCanWrite";
import type { ReactNode } from "react";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export interface FactRow {
  id: string;
  label: string;
  value: ReactNode;
  hidden?: boolean;
}

/** Inline "Not recorded · Add" (or "Not recorded · Record") prompt for missing single values. */
export function NotRecordedInline({
  actionLabel,
  onAction,
  href,
  variant = "add",
}: {
  actionLabel?: string;
  onAction?: () => void;
  href?: string;
  variant?: "add" | "record";
}) {
  const canWrite = useCanWrite();
  const label =
    actionLabel ??
    (variant === "record" ? t("detail.record") : t("detail.add"));
  return (
    <span className="facts-list__muted">
      {t("detail.notRecorded")}
      {canWrite && (Boolean(onAction) || Boolean(href)) && (
        <>
          {" · "}
          {href ? (
            <a href={href} onClick={onAction}>
              {label}
            </a>
          ) : (
            <button
              type="button"
              className="facts-list__inline-action"
              onClick={onAction}
            >
              {label}
            </button>
          )}
        </>
      )}
    </span>
  );
}

/**
 * Collapsed one-line Identification fact (UI-POLISH-008):
 * Shows `<name> · since creation · Re-identify` when there is only the initial
 * unknown/backfilled determination; shows `History (n)` when there are > 1
 * determinations or a non-unknown basis.
 */
export function IdentificationFact({
  name,
  href,
  determinationCount = 1,
  basis,
  onReidentify,
  onOpenHistory,
}: {
  name: ReactNode;
  href?: string;
  determinationCount?: number;
  basis?: string | null;
  onReidentify?: () => void;
  onOpenHistory?: () => void;
}) {
  const canWrite = useCanWrite();
  const hasRealHistory =
    determinationCount > 1 ||
    (Boolean(basis) && basis !== "unknown" && basis !== "backfilled");
  return (
    <span>
      {href ? (
        <a href={href} className="record-header__scientific">
          {name}
        </a>
      ) : (
        <span className="record-header__scientific">{name}</span>
      )}
      {!hasRealHistory && (
        <span className="facts-list__muted">
          {" · "}
          {t("detail.identificationSinceCreation")}
        </span>
      )}
      {hasRealHistory && onOpenHistory && (
        <>
          {" · "}
          <button
            type="button"
            className="facts-list__inline-action"
            onClick={onOpenHistory}
          >
            {t("detail.identificationHistory", { count: determinationCount })}
          </button>
        </>
      )}
      {canWrite && onReidentify && (
        <>
          {" · "}
          <button
            type="button"
            className="facts-list__inline-action"
            onClick={onReidentify}
          >
            {t("detail.reidentify")}
          </button>
        </>
      )}
    </span>
  );
}

/** Narrow ruled facts list for the Details column of record detail Overview tabs. */
export function FactsList({
  heading = t("detail.details"),
  headingId,
  rows,
  showEmptySectionsHint = false,
  hint,
}: {
  heading?: string;
  headingId?: string;
  rows: FactRow[];
  showEmptySectionsHint?: boolean;
  hint?: ReactNode;
}) {
  const visible = rows.filter(
    (row) => !row.hidden && row.value !== null && row.value !== undefined,
  );
  return (
    <section className="facts-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="facts-section__heading">
        {heading}
      </h2>
      <dl className="facts-list">
        {visible.map((row) => (
          <div key={row.id} className="facts-list__row">
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
      {showEmptySectionsHint && (
        <p className="facts-list__hint">
          {hint ?? t("detail.emptySectionsHint")}
        </p>
      )}
    </section>
  );
}
