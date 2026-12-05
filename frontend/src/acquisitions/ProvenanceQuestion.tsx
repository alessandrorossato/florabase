/**
 * ACQUISITION-001 (O-12): the create forms open with "Where did it come from?". Each answer
 * reveals only its fields. The record's own origin pickers are passed in as slots, so each
 * screen keeps its existing fields and payload; this component adds only the question and
 * the accession / wild-collection fields.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { useAuth } from "../auth/context";
import { FieldHelp } from "../components/ContextualHelp";
import { FieldLabel } from "../components/FieldLabel";
import { previewAccession, provenanceTypeLabels, provenanceTypes } from "./api";
import {
  provenanceAnswers,
  revealedFields,
  suggestedProvenanceType,
  type AccessionDraft,
  type ProvenanceAnswer,
} from "./provenance";
import "./acquisitions.css";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

export interface ProvenanceSlots {
  /** Supplier picker (Bought, Gift or swap, Something else). */
  supplier?: ReactNode;
  /** Order / purchase context (Bought only). */
  order?: ReactNode;
  /** Material provenance place and site (every answer except My own and Unknown). */
  place?: ReactNode;
  /** The record's own-collection fields: sowing, producer or mother pickers. */
  own?: ReactNode;
  /** "Other" detail input. */
  detail?: ReactNode;
  /** Extra fields shown for every answer except Unknown, e.g. a date. */
  common?: ReactNode;
}

function useNextAccession(): string | null {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const abort = new AbortController();
    void previewAccession(capability, abort.signal)
      .then((preview) => {
        setNext(preview.next_accession_number);
      })
      .catch(() => {
        // A hint only: a typed number or the server allocation still works.
      });
    return () => {
      abort.abort();
    };
  }, [authorized, capability]);
  return next;
}

export function ProvenanceQuestion({
  answer,
  onAnswer,
  accession,
  onAccession,
  slots,
  inherits = false,
  disabled = false,
}: {
  answer: ProvenanceAnswer;
  onAnswer: (answer: ProvenanceAnswer) => void;
  accession: AccessionDraft;
  onAccession: (draft: AccessionDraft) => void;
  slots: ProvenanceSlots;
  /** The record will come from a parent record and show that record's acquisition. */
  inherits?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const next = useNextAccession();
  const shown = revealedFields(answer);
  const set = (key: keyof AccessionDraft, value: string) => {
    onAccession({ ...accession, [key]: value });
  };
  const numberField = (
    <div className="field">
      <label htmlFor={`${id}-accession`}>
        {t("provenanceQuestion.accessionNumber")}
      </label>
      <input
        id={`${id}-accession`}
        maxLength={64}
        value={accession.accessionNumber}
        disabled={disabled}
        placeholder={
          next
            ? t("provenanceQuestion.next", { next })
            : t("provenanceQuestion.notRecorded")
        }
        aria-describedby={`${id}-accession-help`}
        onChange={(event) => {
          set("accessionNumber", event.currentTarget.value);
        }}
      />
      <FieldHelp id={`${id}-accession-help`}>
        {next
          ? t("provenanceQuestion.leaveEmptyToUseThe")
          : t("provenanceQuestion.optionalGroupsEverythingReceivedTogether")}
      </FieldHelp>
    </div>
  );

  return (
    <div className="provenance-question field--full">
      <fieldset className="provenance-question__answers">
        <legend>{t("provenanceQuestion.whereDidItComeFrom")}</legend>
        {provenanceAnswers.map((option) => (
          <label className="checkbox-label" key={option.value}>
            <input
              type="radio"
              name={`${id}-answer`}
              value={option.value}
              checked={answer === option.value}
              disabled={disabled}
              onChange={() => {
                onAnswer(option.value);
              }}
            />
            {option.label}
          </label>
        ))}
        {answer === "other" ? (
          <label className="checkbox-label">
            <input
              type="radio"
              name={`${id}-answer`}
              value="other"
              checked
              disabled={disabled}
              readOnly
            />
            {t("provenanceQuestion.somethingElse")}
          </label>
        ) : (
          <button
            type="button"
            className="button--quiet provenance-question__other"
            disabled={disabled}
            onClick={() => {
              onAnswer("other");
            }}
          >
            {t("provenanceQuestion.somethingElseEllipsis")}
          </button>
        )}
      </fieldset>

      <div className="provenance-question__fields">
        {shown.own && slots.own}
        {shown.detail && slots.detail}
        {shown.supplier && slots.supplier}
        {shown.order && slots.order}
        {shown.place && slots.place}
        {answer !== "unknown" && slots.common}
      </div>

      {inherits ? (
        <p className="field-help provenance-question__inherits">
          {t("provenanceQuestion.thisRecordWillShowThe")}
        </p>
      ) : shown.wild ? (
        <fieldset className="provenance-question__wild">
          <legend>
            {t("provenanceQuestion.wildCollectionItf2ProvenanceW")}
          </legend>
          {numberField}
          <div className="field">
            <label htmlFor={`${id}-collector`}>
              {t("provenanceQuestion.collector")}
            </label>
            <input
              id={`${id}-collector`}
              maxLength={200}
              value={accession.collector}
              disabled={disabled}
              onChange={(event) => {
                set("collector", event.currentTarget.value);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-collector-number`}>
              {t("provenanceQuestion.collectorNumber")}
            </label>
            <input
              id={`${id}-collector-number`}
              maxLength={64}
              value={accession.collectorNumber}
              disabled={disabled}
              onChange={(event) => {
                set("collectorNumber", event.currentTarget.value);
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-permit`}>
              {t("provenanceQuestion.permitReference")}
            </label>
            <input
              id={`${id}-permit`}
              maxLength={255}
              value={accession.permitReference}
              disabled={disabled}
              aria-describedby={`${id}-permit-help`}
              onChange={(event) => {
                set("permitReference", event.currentTarget.value);
              }}
            />
            <FieldHelp id={`${id}-permit-help`}>
              {t("provenanceQuestion.theCollectingOrExportPermit")}
            </FieldHelp>
          </div>
        </fieldset>
      ) : (
        <details className="provenance-question__accession">
          <summary>{t("provenanceQuestion.accessionDetails")}</summary>
          {numberField}
          <div className="field">
            <FieldLabel htmlFor={`${id}-itf2`}>
              {t("provenanceQuestion.itf2ProvenanceType")}
            </FieldLabel>
            <select
              id={`${id}-itf2`}
              value={accession.provenanceType}
              disabled={disabled}
              aria-describedby={`${id}-itf2-help`}
              onChange={(event) => {
                set("provenanceType", event.currentTarget.value);
              }}
            >
              <option value="">{t("provenanceQuestion.notSet")}</option>
              {provenanceTypes.map((type) => (
                <option key={type} value={type}>
                  {provenanceTypeLabels[type]}
                </option>
              ))}
            </select>
            <FieldHelp id={`${id}-itf2-help`}>
              {t("provenanceQuestion.anAcquisitionIsRecordedOnly", {
                suggestedProvenanceType: suggestedProvenanceType(answer),
              })}
            </FieldHelp>
          </div>
        </details>
      )}
    </div>
  );
}
