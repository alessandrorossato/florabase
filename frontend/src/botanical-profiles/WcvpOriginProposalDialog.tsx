import { useEffect, useRef, useState, type RefObject } from "react";

import { ApiError } from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
import {
  applyProfileFieldEnrichment,
  type BotanicalProfileResponse,
  type WcvpProfileEnrichmentResponse,
} from "./api";
import { ProfileFieldAttributionLine } from "./ProfileFieldAttributionLine";

const t = getT(botanicalProfilesCatalog);

export interface WcvpOriginProposalDialogProps {
  identityId: string;
  csrfToken: string;
  enrichment: WcvpProfileEnrichmentResponse;
  returnFocusTo: RefObject<HTMLElement | null>;
  onClose: () => void;
  onApplied: (profile: BotanicalProfileResponse) => void;
  onReload: () => Promise<void>;
}

export function WcvpOriginProposalDialog({
  identityId,
  csrfToken,
  enrichment,
  returnFocusTo,
  onClose,
  onApplied,
  onReload,
}: WcvpOriginProposalDialogProps) {
  const { capability, sessionExpired } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [errorState, setErrorState] = useState<{
    stale: boolean;
    message: string;
  } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (errorState) {
      alertRef.current?.focus();
    }
  }, [errorState]);

  const proposal = enrichment.origin_distribution;
  const source = enrichment.source;
  const resolvedTaxon = enrichment.resolved_taxon;
  const isReplace = proposal?.action_required === "replace";
  const canApply =
    Boolean(
      !enrichment.link_stale &&
      enrichment.link_version &&
      source &&
      resolvedTaxon &&
      proposal?.status === "available" &&
      proposal.action_required &&
      proposal.proposed_value,
    ) &&
    !submitting &&
    !reloading;

  async function handleApply(): Promise<void> {
    if (
      !canApply ||
      !enrichment.link_version ||
      !source ||
      !resolvedTaxon ||
      !proposal?.action_required
    ) {
      return;
    }
    setSubmitting(true);
    setErrorState(null);
    try {
      const result = await applyProfileFieldEnrichment(
        identityId,
        {
          field: "origin_distribution",
          provider: "wcvp",
          action: proposal.action_required,
          expected_current_hash: proposal.current_value_hash,
          expected_link_version: enrichment.link_version,
          expected_source_record_id: resolvedTaxon.external_id,
          expected_source_checksum: source.checksum,
        },
        csrfToken,
        capability,
      );
      onApplied(result.profile);
      onClose();
    } catch (caught: unknown) {
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      if (caught instanceof ApiError && caught.status === 409) {
        setErrorState({
          stale: true,
          message: t("wcvpOriginDialog.staleConflict"),
        });
      } else {
        setErrorState({
          stale: false,
          message: t("wcvpOriginDialog.failedApply"),
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReload(): Promise<void> {
    setReloading(true);
    setErrorState(null);
    try {
      await onReload();
    } finally {
      setReloading(false);
    }
  }

  return (
    <TaskDialog
      title={t("wcvpOriginDialog.title")}
      returnFocusTo={returnFocusTo}
      onClose={onClose}
    >
      <div className="wcvp-origin-dialog">
        {enrichment.link_stale && (
          <p className="notice notice--error" role="alert">
            {t("wcvpOriginDialog.linkStaleNotice")}
          </p>
        )}

        {resolvedTaxon?.resolved_via_synonym && (
          <p className="field-help">
            {t("wcvpOriginDialog.synonymResolvedNotice", {
              name: resolvedTaxon.name,
              externalId: resolvedTaxon.external_id,
            })}
          </p>
        )}

        {proposal?.status === "not_available" && (
          <p>{t("wcvpOriginDialog.notAvailable")}</p>
        )}

        {proposal?.status === "unchanged" && source && (
          <p>{t("wcvpOriginDialog.unchanged", { version: source.version })}</p>
        )}

        {proposal?.status === "available" && proposal.proposed_value && (
          <>
            <p>
              {isReplace
                ? t("wcvpOriginDialog.descriptionReplace")
                : t("wcvpOriginDialog.descriptionEmpty")}
            </p>
            <div
              className={
                isReplace
                  ? "wcvp-origin-dialog__compare wcvp-origin-dialog__compare--split"
                  : "wcvp-origin-dialog__compare"
              }
            >
              {isReplace && proposal.current_value && (
                <section className="wcvp-origin-dialog__box">
                  <h4>{t("wcvpOriginDialog.currentHeading")}</h4>
                  <p>{proposal.current_value}</p>
                </section>
              )}
              <section className="wcvp-origin-dialog__box">
                <h4>{t("wcvpOriginDialog.proposedHeading")}</h4>
                <p>{proposal.proposed_value}</p>
              </section>
            </div>
          </>
        )}

        {source && (
          <ProfileFieldAttributionLine
            provider={source.provider}
            sourceVersion={source.version}
            licenceLabel={source.licence_label}
            licenceUrl={source.licence_url}
            sourceUrl={source.source_url}
            attributionText={source.attribution_text}
          />
        )}

        {errorState && (
          <div
            className="notice notice--error"
            role="alert"
            ref={alertRef}
            tabIndex={-1}
          >
            <p>{errorState.message}</p>
            {errorState.stale && (
              <button
                type="button"
                className="button--secondary"
                disabled={reloading}
                onClick={() => {
                  void handleReload();
                }}
              >
                {t("wcvpOriginDialog.reloadProposal")}
              </button>
            )}
          </div>
        )}

        <div className="wcvp-origin-dialog__actions">
          <button
            type="button"
            className="button--secondary"
            disabled={submitting}
            onClick={onClose}
          >
            {t("wcvpOriginDialog.keep")}
          </button>
          {proposal?.status === "available" && proposal.action_required && (
            <button
              className="button--primary"
              type="button"
              disabled={!canApply}
              onClick={() => {
                void handleApply();
              }}
            >
              {submitting
                ? isReplace
                  ? t("wcvpOriginDialog.replacing")
                  : t("wcvpOriginDialog.applying")
                : isReplace
                  ? t("wcvpOriginDialog.replace")
                  : t("wcvpOriginDialog.apply")}
            </button>
          )}
        </div>
      </div>
    </TaskDialog>
  );
}
