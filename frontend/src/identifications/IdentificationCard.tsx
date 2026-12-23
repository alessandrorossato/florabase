import { useCanWrite } from "../auth/useCanWrite";
import { useEffect, useId, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import { BotanicalName } from "../components/ReferenceUI";
import { formatPartialDate } from "../events/eventData";
import {
  deleteIdentification,
  identificationErrorMessage,
  listIdentifications,
  type IdentificationHistoryResponse,
  type IdentificationResponse,
  type IdentificationTargetKind,
} from "./api";
import {
  BACKFILLED_DATE_NOTICE,
  formatBasis,
  formatQualifier,
  formatQualifierShort,
  formatVerificationLevel,
  isProvisionalQualifier,
} from "./format";
import "./identifications.css";
import { ReidentifyDialog } from "./ReidentifyDialog";
import { getT } from "../i18n";
import { identificationsCatalog } from "../i18n/catalogs/identifications";
const t = getT(identificationsCatalog);

function formatEntryDate(entry: IdentificationResponse): string {
  if (entry.determined_on) {
    return formatPartialDate(entry.determined_on);
  }
  if (entry.is_backfilled) {
    return BACKFILLED_DATE_NOTICE;
  }
  return t("identificationCard.dateNotRecorded");
}

export function ReadOnlyIdentityField({
  label = t("identificationCard.botanicalIdentity"),
  displayLabel,
  onReidentify,
  disabled = false,
}: {
  label?: string;
  displayLabel: string;
  onReidentify?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="identification-readonly-field">
        <BotanicalName label={displayLabel} />
        {onReidentify && !disabled && (
          <button
            type="button"
            className="button--secondary"
            onClick={onReidentify}
          >
            {t("identificationCard.reIdentify")}
          </button>
        )}
      </div>
      <p className="field-help">
        {t("identificationCard.changeTheTaxonViaRe")}
      </p>
    </div>
  );
}

export function IdentificationCard({
  kind,
  recordId,
  recordLabel,
  currentIdentityId,
  identities,
  refreshKey,
  onChanged,
  onRequestReidentify,
  onIdentityCreated,
}: {
  kind: IdentificationTargetKind;
  recordId: string;
  recordLabel?: string;
  currentIdentityId: string;
  identities?: BotanicalIdentityResponse[];
  /** Increment or pass updated_at so the card refetches after external mutations. */
  refreshKey?: string | number;
  onChanged?: () => void;
  onRequestReidentify?: () => void;
  onIdentityCreated?: (identity: BotanicalIdentityResponse) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const csrfToken = activeCsrfToken(auth.state);
  const canWrite = useCanWrite();

  const [reloadTick, setReloadTick] = useState(0);
  const fetchKey = `${kind}:${recordId}:${String(refreshKey ?? "")}:${String(reloadTick)}`;
  const [fetchState, setFetchState] = useState<{
    key: string;
    history: IdentificationHistoryResponse | null;
    error: string | null;
  } | null>(null);
  const history = fetchState?.key === fetchKey ? fetchState.history : null;
  const error = fetchState?.key === fetchKey ? fetchState.error : null;
  const loading = fetchState?.key !== fetchKey;
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [editing, setEditing] = useState<IdentificationResponse | null>(null);
  const [reidentifyingLocal, setReidentifyingLocal] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const editButtonRef = useRef<HTMLButtonElement>(null);
  const reidentifyButtonRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const historyListId = useId();

  useEffect(() => {
    const controller = new AbortController();
    void listIdentifications(
      kind,
      recordId,
      capability,
      controller.signal,
    ).then(
      (data) => {
        if (!controller.signal.aborted) {
          setFetchState({ key: fetchKey, history: data, error: null });
        }
      },
      (failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        setFetchState({
          key: fetchKey,
          history: null,
          error: t("identificationCard.couldNotLoadIdentificationHistory"),
        });
      },
    );
    return () => {
      controller.abort();
    };
  }, [capability, fetchKey, kind, recordId, sessionExpired]);

  async function handleDelete(identificationId: string) {
    if (!csrfToken || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteIdentification(
        kind,
        recordId,
        identificationId,
        csrfToken,
        capability,
      );
      setConfirmDeleteId(null);
      setReloadTick((n) => n + 1);
      onChanged?.();
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401) {
        sessionExpired();
        return;
      }
      setDeleteError(identificationErrorMessage(failure));
    } finally {
      setDeleting(false);
    }
  }

  const current = history?.current ?? null;
  const total = history?.total ?? 0;

  return (
    <section className="identification-card" aria-labelledby={headingId}>
      <div className="identification-card__header">
        <div className="identification-card__title-group">
          <h4 id={headingId}>{t("identificationCard.identification")}</h4>
          {current && isProvisionalQualifier(current.qualifier) && (
            <span className="identification-badge identification-badge--provisional">
              {formatQualifierShort(current.qualifier)}
            </span>
          )}
        </div>
        {canWrite && current && current.can_edit && (
          <div className="identification-card__actions">
            <button
              ref={editButtonRef}
              type="button"
              className="button--secondary"
              onClick={() => {
                setEditing(current);
              }}
            >
              {t("identificationCard.editDetails")}
            </button>
            <button
              ref={reidentifyButtonRef}
              type="button"
              className="button--secondary"
              onClick={() => {
                if (onRequestReidentify) onRequestReidentify();
                else setReidentifyingLocal(true);
              }}
            >
              {t("identificationCard.reIdentify")}
            </button>
          </div>
        )}
      </div>

      {loading && !history ? (
        <p className="field-help" role="status">
          {t("identificationCard.loadingIdentification")}
        </p>
      ) : error && !history ? (
        <div>
          <p className="form-error" role="alert">
            {error}
          </p>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setReloadTick((n) => n + 1);
            }}
          >
            {t("identificationCard.retry")}
          </button>
        </div>
      ) : current ? (
        <>
          <dl className="detail-grid identification-card__summary">
            <div>
              <dt>{t("identificationCard.currentName")}</dt>
              <dd className="identification-card__name-row">
                <a href={`#/identities/${current.botanical_identity_id}`}>
                  <BotanicalName label={current.qualified_display_label} />
                </a>
                {current.received_as && (
                  <span className="identification-badge">
                    {t("identificationCard.receivedAs")}
                  </span>
                )}
                {current.is_backfilled && (
                  <span className="identification-badge">
                    {t("identificationCard.backfilled")}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>{t("identificationCard.basis")}</dt>
              <dd>{formatBasis(current.basis)}</dd>
            </div>
            {isProvisionalQualifier(current.qualifier) && (
              <div>
                <dt>{t("identificationCard.qualifier")}</dt>
                <dd>{formatQualifier(current.qualifier)}</dd>
              </div>
            )}
            <div>
              <dt>{t("identificationCard.determinedOn")}</dt>
              <dd>{formatEntryDate(current)}</dd>
            </div>
            {current.determined_by && (
              <div>
                <dt>{t("identificationCard.determinedBy")}</dt>
                <dd>{current.determined_by}</dd>
              </div>
            )}
            {current.verification_level !== null && (
              <div>
                <dt>{t("identificationCard.verificationLevel")}</dt>
                <dd>{formatVerificationLevel(current.verification_level)}</dd>
              </div>
            )}
            {current.remarks && (
              <div>
                <dt>{t("identificationCard.remarks")}</dt>
                <dd>
                  <p className="identification-card__remarks">
                    {current.remarks}
                  </p>
                </dd>
              </div>
            )}
          </dl>

          <div className="identification-card__history-toggle">
            <button
              type="button"
              className="button--secondary"
              aria-expanded={historyExpanded}
              aria-controls={historyListId}
              onClick={() => {
                setHistoryExpanded((open) => !open);
                setConfirmDeleteId(null);
                setDeleteError(null);
              }}
            >
              {t("identificationCard.history", { total: String(total) })}
            </button>
          </div>

          {historyExpanded && history && (
            <ol id={historyListId} className="identification-history">
              {history.items.map((item) => (
                <li key={item.id} className="identification-history__item">
                  <div className="identification-history__item-head">
                    <div className="identification-card__name-row">
                      <a href={`#/identities/${item.botanical_identity_id}`}>
                        <BotanicalName label={item.qualified_display_label} />
                      </a>
                      <div className="identification-history__pills">
                        {item.is_current && (
                          <span className="identification-badge identification-badge--current">
                            {t("identificationCard.current")}
                          </span>
                        )}
                        {isProvisionalQualifier(item.qualifier) && (
                          <span className="identification-badge identification-badge--provisional">
                            {formatQualifierShort(item.qualifier)}
                          </span>
                        )}
                        {item.received_as && (
                          <span className="identification-badge">
                            {t("identificationCard.receivedAs")}
                          </span>
                        )}
                        {item.is_backfilled && (
                          <span className="identification-badge">
                            {t("identificationCard.backfilled")}
                          </span>
                        )}
                      </div>
                    </div>
                    {canWrite &&
                      item.can_delete &&
                      confirmDeleteId !== item.id && (
                        <button
                          type="button"
                          className="button--quiet"
                          onClick={() => {
                            setConfirmDeleteId(item.id);
                            setDeleteError(null);
                          }}
                        >
                          {t("identificationCard.remove")}
                        </button>
                      )}
                  </div>
                  <p className="identification-history__meta">
                    <span>
                      {t("identificationCard.basisBasis", {
                        basis: formatBasis(item.basis),
                      })}
                    </span>
                    <span>{formatEntryDate(item)}</span>
                    {item.determined_by && (
                      <span>
                        {t("identificationCard.by", {
                          determined_by: item.determined_by,
                        })}
                      </span>
                    )}
                    {item.verification_level !== null && (
                      <span>
                        {formatVerificationLevel(item.verification_level)}
                      </span>
                    )}
                  </p>
                  {item.remarks && (
                    <p className="identification-card__remarks">
                      {item.remarks}
                    </p>
                  )}
                  {confirmDeleteId === item.id && (
                    <div
                      className="identification-history__confirm"
                      role="region"
                      aria-label={t(
                        "identificationCard.confirmIdentificationRemoval",
                      )}
                    >
                      <p>
                        {t(
                          "identificationCard.removeThisIdentificationAndRestore",
                        )}
                      </p>
                      {deleteError && (
                        <p className="form-error" role="alert">
                          {deleteError}
                        </p>
                      )}
                      <div className="dialog-actions">
                        <button
                          type="button"
                          className="button--secondary"
                          disabled={deleting}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            setDeleteError(null);
                          }}
                        >
                          {t("identificationCard.cancel")}
                        </button>
                        <button
                          type="button"
                          className="button--danger"
                          disabled={deleting}
                          onClick={() => void handleDelete(item.id)}
                        >
                          {deleting
                            ? t("identificationCard.removing")
                            : t("identificationCard.removeAndRestorePrevious")}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </>
      ) : null}

      {editing && (
        <ReidentifyDialog
          kind={kind}
          recordId={recordId}
          recordLabel={recordLabel}
          currentIdentityId={currentIdentityId}
          editing={editing}
          returnFocusTo={editButtonRef}
          onClose={() => {
            setEditing(null);
          }}
          onSaved={() => {
            setEditing(null);
            setReloadTick((n) => n + 1);
            onChanged?.();
          }}
        />
      )}

      {reidentifyingLocal && (
        <ReidentifyDialog
          kind={kind}
          recordId={recordId}
          recordLabel={recordLabel}
          currentIdentityId={currentIdentityId}
          identities={identities}
          returnFocusTo={reidentifyButtonRef}
          onClose={() => {
            setReidentifyingLocal(false);
          }}
          onSaved={() => {
            setReidentifyingLocal(false);
            setReloadTick((n) => n + 1);
            onChanged?.();
          }}
          onIdentityCreated={onIdentityCreated}
        />
      )}
    </section>
  );
}
