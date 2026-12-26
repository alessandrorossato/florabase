import { PageFrame } from "../components/PageFrame";
import { useEffect, useId, useMemo, useState } from "react";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";

import { getT } from "../i18n";
import { fieldCaptureCatalog } from "../i18n/catalogs/fieldCapture";
import type { PartialDate } from "../seed-lots/api";
import { fieldCaptureRecordHref } from "./api";
import { useFieldOutbox } from "./outbox/context";
import { getOutboxPhotoBlob } from "./outbox/db";
import type {
  ActionOutboxEntry,
  OutboxEntry,
  OutboxEntryStatus,
} from "./outbox/types";
import { ActionEntryCard } from "../offline-actions/ActionEntryCard";
import "./field-capture.css";

const t = getT(fieldCaptureCatalog);

function formatCapturedOn(value: PartialDate): string {
  const year = String(value.year).padStart(4, "0");
  if (value.precision === "year" || value.month == null) return year;
  const month = String(value.month).padStart(2, "0");
  if (value.precision === "month" || value.day == null)
    return `${year}-${month}`;
  return `${year}-${month}-${String(value.day).padStart(2, "0")}`;
}

function statusLabel(status: OutboxEntryStatus): string {
  switch (status) {
    case "pending":
      return t("fieldCaptureOutbox.statusPending");
    case "sending":
      return t("fieldCaptureOutbox.statusSending");
    case "photo_pending":
      return t("fieldCaptureOutbox.statusPhotoPending");
    case "needs_attention":
      return t("fieldCaptureOutbox.statusNeedsAttention");
    case "sent":
      return t("fieldCaptureOutbox.statusSent");
  }
}

function statusRank(status: OutboxEntryStatus): number {
  switch (status) {
    case "needs_attention":
      return 0;
    case "sending":
      return 1;
    case "photo_pending":
      return 2;
    case "pending":
      return 3;
    case "sent":
      return 4;
  }
}

function canEditEntry(entry: OutboxEntry): boolean {
  if (entry.status !== "needs_attention") return false;
  const kind = entry.lastError?.kind;
  if (kind === "record_gone") return false;
  if (kind === "conflict" && entry.remoteId !== undefined) return false;
  return true;
}

function isPhotoDiscardOnly(entry: OutboxEntry): boolean {
  return (
    entry.status === "needs_attention" &&
    entry.remoteId !== undefined &&
    (entry.lastError?.kind === "record_gone" ||
      entry.lastError?.kind === "conflict")
  );
}

function OutboxEntryThumb({
  entry,
}: {
  entry: Exclude<OutboxEntry, ActionOutboxEntry>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const shouldLoad = Boolean(entry.photo) && entry.status !== "sent";

  useEffect(() => {
    if (!shouldLoad) return;
    let active = true;
    let objectUrl: string | null = null;
    void getOutboxPhotoBlob(entry.id)
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (objectUrl !== null) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [entry.id, shouldLoad]);

  const effectiveUrl = shouldLoad ? url : null;

  if (!effectiveUrl) {
    return (
      <div className="field-capture-draft-card__thumb">
        <span>
          {shouldLoad
            ? t("fieldCaptureOutbox.photoAttached")
            : t("fieldCaptureOutbox.noPhoto")}
        </span>
      </div>
    );
  }

  return (
    <div className="field-capture-draft-card__thumb">
      <img
        src={effectiveUrl}
        alt={t("fieldCaptureDrafts.thumbnailAlt", {
          date: formatCapturedOn(entry.payload.captured_on),
        })}
      />
    </div>
  );
}

/** FIELD-OUTBOX-001: Waiting-to-send queue screen for offline field captures and drafts. */
export function FieldOutboxScreen() {
  const auth = useAuth();
  const outbox = useFieldOutbox();
  const titleId = useId();
  const [discardTarget, setDiscardTarget] = useState<OutboxEntry | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const isOffline =
    auth.state.status === "offline" ||
    (typeof navigator !== "undefined" && !navigator.onLine);

  const sortedEntries = useMemo(() => {
    // What was saved at once has nothing to report here.
    const shown = outbox.entries.filter(
      (entry) => entry.kind !== "action" || !entry.savedDirectly,
    );
    return shown.sort((a, b) => {
      const rankDiff = statusRank(a.status) - statusRank(b.status);
      if (rankDiff !== 0) return rankDiff;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [outbox.entries]);

  async function confirmDiscard() {
    if (!discardTarget || discarding) return;
    setDiscarding(true);
    try {
      await outbox.discardEntry(discardTarget.id);
      setDiscardTarget(null);
    } finally {
      setDiscarding(false);
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className="workspace ui-page field-capture-page field-capture-page--wide"
    >
      <PageFrame
        titleId={titleId}
        eyebrow={t("fieldCaptureScreen.collection")}
        title={t("fieldCaptureOutbox.title")}
        description={t("fieldCaptureOutbox.subtitle")}
        actions={
          <div className="field-capture-card__actions">
            {outbox.waitingCount > 0 && (
              <button
                type="button"
                className="button button--primary"
                disabled={outbox.flushing || isOffline || outbox.pausedForAuth}
                onClick={() => {
                  void outbox.sendNow();
                }}
              >
                {outbox.flushing
                  ? t("fieldCaptureOutbox.sendingNow")
                  : t("fieldCaptureOutbox.sendNow")}
              </button>
            )}
            <a href="#/field-capture" className="button-link button--secondary">
              {t("fieldCaptureOutbox.backToCapture")}
            </a>
          </div>
        }
      />

      {isOffline && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="status"
        >
          <p>{t("fieldCaptureOutbox.offlineNotice")}</p>
          {auth.state.status === "offline" && (
            <div className="field-capture-notice__actions">
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  auth.retryRestoration();
                }}
              >
                {t("fieldCaptureOutbox.retryConnection")}
              </button>
            </div>
          )}
        </div>
      )}

      {outbox.pausedForAuth && (
        <div
          className="field-capture-notice field-capture-notice--warning"
          role="alert"
        >
          <p>{t("fieldCaptureOutbox.authPaused")}</p>
        </div>
      )}

      {outbox.needsAttentionCount > 0 && (
        <div
          className="field-capture-notice field-capture-notice--error"
          role="alert"
        >
          <p>
            {t("fieldCaptureOutbox.attentionBanner", {
              count: outbox.needsAttentionCount,
            })}
          </p>
        </div>
      )}

      {sortedEntries.length === 0 ? (
        <section className="field-capture-card">
          <p>{t("fieldCaptureOutbox.empty")}</p>
          <div className="field-capture-card__actions">
            <a href="#/field-capture" className="button-link button--primary">
              {t("fieldCaptureOutbox.backToCapture")}
            </a>
          </div>
        </section>
      ) : (
        <ul className="field-capture-drafts-list">
          {sortedEntries.map((entry) => {
            if (entry.kind === "action")
              return (
                <ActionEntryCard
                  key={entry.id}
                  entry={entry}
                  status={statusLabel(entry.status)}
                  canSend={
                    !outbox.flushing && !isOffline && !outbox.pausedForAuth
                  }
                />
              );
            const dateText = formatCapturedOn(entry.payload.captured_on);
            const heading =
              entry.kind === "capture"
                ? entry.displaySpeciesName
                : t("fieldCaptureOutbox.kindDraft");
            const showEdit = canEditEntry(entry);
            const photoDiscard = isPhotoDiscardOnly(entry);
            const showRetry =
              entry.status === "pending" || entry.status === "photo_pending";
            const showDiscard = entry.status !== "sent";

            return (
              <li key={entry.id} className="field-capture-draft-card">
                <div className="field-capture-draft-card__top">
                  <OutboxEntryThumb entry={entry} />
                  <div className="field-capture-draft-card__meta">
                    <div className="field-capture-outbox-pills">
                      <span className="field-capture-badge field-capture-badge--muted">
                        {entry.kind === "capture"
                          ? t("fieldCaptureOutbox.kindCapture")
                          : t("fieldCaptureOutbox.kindDraft")}
                      </span>
                      <span
                        className={`field-capture-badge field-capture-badge--${entry.status}`}
                      >
                        {statusLabel(entry.status)}
                      </span>
                    </div>
                    <strong className="field-capture-draft-card__date">
                      {heading}
                    </strong>
                    <span className="field-help">{dateText}</span>
                    {entry.payload.notes && (
                      <p className="field-capture-draft-card__notes">
                        {entry.payload.notes}
                      </p>
                    )}
                    {entry.status === "photo_pending" && (
                      <p className="field-help">
                        {t("fieldCaptureOutbox.photoPendingNote")}
                      </p>
                    )}
                  </div>
                </div>

                {entry.lastError && entry.status !== "sent" && (
                  <div
                    className={
                      entry.status === "needs_attention"
                        ? "field-capture-notice field-capture-notice--error"
                        : "field-capture-notice field-capture-notice--warning"
                    }
                    role={
                      entry.status === "needs_attention" ? "alert" : "status"
                    }
                  >
                    <p>{entry.lastError.message}</p>
                  </div>
                )}

                <div className="field-capture-draft-card__actions">
                  {entry.status === "sent" &&
                    entry.kind === "capture" &&
                    entry.remoteRecordKind &&
                    entry.remoteRecordId && (
                      <a
                        className="button-link button--secondary"
                        href={fieldCaptureRecordHref({
                          record_kind: entry.remoteRecordKind,
                          record_id: entry.remoteRecordId,
                        })}
                      >
                        {t("fieldCaptureOutbox.openRecord")}
                      </a>
                    )}
                  {entry.status === "sent" && entry.kind === "draft" && (
                    <a
                      className="button-link button--secondary"
                      href="#/field-capture/drafts"
                    >
                      {t("fieldCaptureOutbox.openToComplete")}
                    </a>
                  )}
                  {showRetry && (
                    <button
                      type="button"
                      className="button button--secondary"
                      disabled={
                        outbox.flushing || isOffline || outbox.pausedForAuth
                      }
                      onClick={() => {
                        void outbox.retryEntry(entry.id);
                      }}
                    >
                      {t("fieldCaptureOutbox.retry")}
                    </button>
                  )}
                  {showEdit && (
                    <a
                      className="button-link button--primary"
                      href={`#/field-capture?outbox=${encodeURIComponent(entry.id)}`}
                    >
                      {t("fieldCaptureOutbox.edit")}
                    </a>
                  )}
                  {showDiscard && (
                    <button
                      type="button"
                      className="button button--danger"
                      disabled={entry.status === "sending"}
                      onClick={() => {
                        setDiscardTarget(entry);
                      }}
                    >
                      {photoDiscard
                        ? t("fieldCaptureOutbox.discardPhoto")
                        : t("fieldCaptureOutbox.discard")}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {discardTarget !== null && (
        <ConfirmDialog
          title={t("fieldCaptureOutbox.discardTitle")}
          description={
            isPhotoDiscardOnly(discardTarget)
              ? t("fieldCaptureOutbox.discardPhotoConfirm")
              : t("fieldCaptureOutbox.discardConfirm")
          }
          confirmLabel={
            isPhotoDiscardOnly(discardTarget)
              ? t("fieldCaptureOutbox.discardPhoto")
              : t("fieldCaptureOutbox.discard")
          }
          pendingLabel={t("fieldCaptureOutbox.discarding")}
          pending={discarding}
          onConfirm={() => {
            void confirmDiscard();
          }}
          onClose={() => {
            if (!discarding) setDiscardTarget(null);
          }}
        />
      )}
    </section>
  );
}
