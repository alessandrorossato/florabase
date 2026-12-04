import { ActionButton } from "../components/Action";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { clearEntryRequest, hasEntryRequest } from "../events/entryRequest";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldHelp } from "../components/ContextualHelp";
import {
  deleteGerminationObservation,
  getSowingGermination,
  saveGerminationObservation,
  type GerminationObservationResponse,
  type SowingGerminationDetail,
} from "./api";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
const t = getT(sowingsCatalog);

type Editor =
  | { kind: "add" }
  | { kind: "edit"; observation: GerminationObservationResponse }
  | { kind: "delete"; observation: GerminationObservationResponse };

function metric(value: string | number | null, unavailable: string): string {
  return value === null ? unavailable : String(value);
}

function decimal(value: string): string {
  const [whole, fraction = ""] = value.split(".");
  const hundredths = fraction.slice(0, 2).padEnd(2, "0");
  const rounded =
    BigInt(whole) * 100n +
    BigInt(hundredths) +
    (Number(fraction.charAt(2) || "0") >= 5 ? 1n : 0n);
  const integer = String(rounded / 100n);
  const decimals = String(rounded % 100n)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return decimals ? `${integer}.${decimals}` : integer;
}

function errorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    typeof error.body === "object" &&
    error.body !== null
  ) {
    const detail = "detail" in error.body ? error.body.detail : null;
    if (
      typeof detail === "object" &&
      detail !== null &&
      "message" in detail &&
      typeof detail.message === "string"
    )
      return detail.message;
  }
  if (error instanceof ApiError && error.status === 422)
    return t("germinationSection.enterAnExactDateAnd");
  return t("germinationSection.florabaseCouldNotSaveThe");
}

export function GerminationSection({ sowingId }: { sowingId: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [detail, setDetail] = useState<SowingGerminationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  // "?entry=new" (Record sheet, palette) opens the add form once; see entryRequest.ts.
  const [editor, setEditor] = useState<Editor | null>(() =>
    auth.state.status === "authenticated" && hasEntryRequest()
      ? { kind: "add" }
      : null,
  );
  const addTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!hasEntryRequest()) return;
    clearEntryRequest();
    // Closing the form returns focus to the section's own Add observation button.
    returnFocus.current ??= addTrigger.current;
  }, []);
  const [date, setDate] = useState("");
  const [count, setCount] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getSowingGermination(sowingId, capability, controller.signal)
      .then((value) => {
        setDetail(value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setLoadError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, retry, sowingId]);

  useEffect(() => {
    if (!editor) return;
    dialogRef.current?.querySelector<HTMLElement>("input, button")?.focus();
  }, [editor]);

  function open(next: Editor, trigger: HTMLElement) {
    returnFocus.current = trigger;
    setEditor(next);
    setDate(next.kind === "add" ? "" : next.observation.observed_on);
    setCount(
      next.kind === "add"
        ? ""
        : String(next.observation.newly_germinated_count),
    );
    setFeedback("");
  }

  function close() {
    setEditor(null);
    setFeedback("");
    window.setTimeout(() => returnFocus.current?.focus(), 0);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (!editor || editor.kind === "delete" || saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(0|[1-9]\d*)$/.test(count)) {
      setFeedback(t("germinationSection.enterAnExactDateAnd"));
      return;
    }
    const csrfToken = activeCsrfToken(auth.state);
    if (!csrfToken) return;
    setSaving(true);
    setFeedback("");
    try {
      const value = await saveGerminationObservation(
        sowingId,
        { observed_on: date, newly_germinated_count: Number(count) },
        csrfToken,
        capability,
        editor.kind === "edit" ? editor.observation.id : undefined,
      );
      setDetail(value);
      close();
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setFeedback(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const csrfToken = activeCsrfToken(auth.state);
    if (editor?.kind !== "delete" || saving || !csrfToken) return;
    setSaving(true);
    setFeedback("");
    try {
      const value = await deleteGerminationObservation(
        sowingId,
        editor.observation.id,
        csrfToken,
        capability,
      );
      setDetail(value);
      close();
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setFeedback(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (loading)
    return (
      <p role="status">
        {t("germinationSection.loadingGerminationObservations")}
      </p>
    );
  if (loadError || !detail)
    return (
      <div className="notice notice--error" role="alert">
        {t("germinationSection.couldNotLoadGerminationObservations")}{" "}
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setLoadError(false);
            setRetry((value) => value + 1);
          }}
        >
          {t("germinationSection.retry")}
        </button>
      </div>
    );

  const summary = detail.summary;
  const positiveExactCount =
    detail.quantity?.kind === "seed_count" &&
    !detail.quantity.is_approximate &&
    Number.isSafeInteger(Number(detail.quantity.value)) &&
    Number(detail.quantity.value) > 0;
  const exactDate = detail.sowing_date?.precision === "day";
  const canEdit = auth.state.status === "authenticated";
  return (
    <section
      className="germination-section"
      aria-labelledby="germination-title"
    >
      <div className="germination-heading">
        <div>
          <h3 id="germination-title">{t("germinationSection.germination")}</h3>
          <p className="field-help">
            {t("germinationSection.theSimpleTotalIsMaintained")}
          </p>
        </div>
        {canEdit && (
          <button
            ref={addTrigger}
            type="button"
            onClick={(event) => {
              open({ kind: "add" }, event.currentTarget);
            }}
          >
            {t("germinationSection.addObservation")}
          </button>
        )}
      </div>
      <dl className="germination-metrics">
        <div>
          <dt>{t("germinationSection.simpleGerminatedTotal")}</dt>
          <dd>
            {metric(
              detail.simple_germinated_count,
              t("germinationSection.notRecorded"),
            )}
          </dd>
        </div>
        <div>
          <dt>{t("germinationSection.observedGerminations")}</dt>
          <dd>{summary.observed_cumulative_count}</dd>
        </div>
        {positiveExactCount && summary.germination_percentage !== null && (
          <div>
            <dt>{t("germinationSection.observedGermination")}</dt>
            <dd>{decimal(summary.germination_percentage)}%</dd>
          </div>
        )}
        {summary.first_germination_on && (
          <div>
            <dt>{t("germinationSection.firstGermination")}</dt>
            <dd>{summary.first_germination_on}</dd>
          </div>
        )}
        {summary.days_to_first_germination !== null && (
          <div>
            <dt>{t("germinationSection.daysToFirst")}</dt>
            <dd>
              {t("germinationSection.days", {
                days_to_first_germination: String(
                  summary.days_to_first_germination,
                ),
              })}
            </dd>
          </div>
        )}
        {positiveExactCount && summary.t50_days !== null && (
          <div>
            <dt>{t("germinationSection.timeTo50T50")}</dt>
            <dd>
              {t("germinationSection.estimatedDays", {
                decimal: decimal(summary.t50_days),
              })}
            </dd>
          </div>
        )}
      </dl>
      {summary.observed_cumulative_count === 0 && (
        <p className="field-help">
          {t("germinationSection.addDatedObservationsToSee")}
        </p>
      )}
      {!positiveExactCount && (
        <p className="field-help">
          {t("germinationSection.aPositiveExactSeedCount")}
        </p>
      )}
      {!exactDate && (
        <p className="field-help">
          {t("germinationSection.anExactSowingDateIs")}
        </p>
      )}
      {positiveExactCount &&
        exactDate &&
        summary.observed_cumulative_count > 0 &&
        summary.t50_days === null && (
          <p className="field-help">
            {t("germinationSection.theObservedSeriesHasNot")}
          </p>
        )}
      <div className="germination-heading">
        <h4>{t("germinationSection.observationHistory")}</h4>
        {summary.last_observation_on && (
          <small>
            {t("germinationSection.lastChecked", {
              last_observation_on: summary.last_observation_on,
            })}
          </small>
        )}
      </div>
      {detail.observations.length === 0 ? (
        <DetailEmptyState>
          {t("germinationSection.noObservationsYet")}
        </DetailEmptyState>
      ) : (
        <table className="germination-history">
          <thead>
            <tr>
              <th scope="col">{t("germinationSection.date")}</th>
              <th scope="col">{t("germinationSection.new")}</th>
              <th scope="col">{t("germinationSection.cumulative")}</th>
              <th scope="col">{t("germinationSection.daysSinceSowing")}</th>
              <th scope="col">{t("germinationSection.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {detail.observations.map((observation, index) => {
              const point = summary.cumulative_series[index];
              return (
                <tr key={observation.id}>
                  <th scope="row" data-label="Date">
                    {observation.observed_on}
                  </th>
                  <td data-label="New">{observation.newly_germinated_count}</td>
                  <td data-label="Cumulative">
                    {point.cumulative_germinated_count}
                  </td>
                  <td data-label="Days since sowing">
                    {metric(
                      point.days_since_sowing,
                      t("germinationSection.notAvailable"),
                    )}
                  </td>
                  <td data-label="Actions" className="germination-actions">
                    {canEdit && (
                      <>
                        <ActionButton
                          icon="edit"
                          type="button"
                          className="button--secondary"
                          onClick={(event) => {
                            open(
                              { kind: "edit", observation },
                              event.currentTarget,
                            );
                          }}
                        >
                          {t("germinationSection.edit")}
                        </ActionButton>
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={(event) => {
                            open(
                              { kind: "delete", observation },
                              event.currentTarget,
                            );
                          }}
                        >
                          {t("germinationSection.delete")}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {editor && (
        <div
          className="dialog-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) close();
          }}
        >
          <div
            className="context-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="germination-dialog-title"
            ref={dialogRef}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !saving) close();
              if (event.key !== "Tab" || !dialogRef.current) return;
              const focusable = Array.from(
                dialogRef.current.querySelectorAll<HTMLElement>(
                  "button:not([disabled]), input:not([disabled])",
                ),
              );
              if (event.shiftKey && document.activeElement === focusable[0]) {
                event.preventDefault();
                focusable.at(-1)?.focus();
              } else if (
                !event.shiftKey &&
                document.activeElement === focusable.at(-1)
              ) {
                event.preventDefault();
                focusable[0]?.focus();
              }
            }}
          >
            <h3 id="germination-dialog-title">
              {editor.kind === "add"
                ? t("germinationSection.addGerminationObservation")
                : editor.kind === "edit"
                  ? t("germinationSection.editGerminationObservation")
                  : t("germinationSection.deleteGerminationObservation")}
            </h3>
            {editor.kind === "delete" ? (
              <>
                <p>
                  {t("germinationSection.removeTheObservationFromDerived", {
                    observed_on: editor.observation.observed_on,
                  })}
                </p>
                <div className="actions">
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={saving}
                    onClick={close}
                  >
                    {t("germinationSection.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void remove()}
                  >
                    {saving
                      ? t("germinationSection.deleting")
                      : t("germinationSection.deleteObservation")}
                  </button>
                </div>
              </>
            ) : (
              <form onSubmit={(event) => void submit(event)}>
                <div className="field">
                  <FieldLabel required htmlFor="germination-observed-on">
                    {t("germinationSection.date")}
                  </FieldLabel>
                  <input
                    id="germination-observed-on"
                    type="date"
                    required
                    value={date}
                    disabled={saving}
                    onChange={(event) => {
                      setDate(event.currentTarget.value);
                    }}
                  />
                </div>
                <div className="field">
                  <FieldLabel required htmlFor="germination-new-count">
                    {t("germinationSection.newlyGerminated")}
                  </FieldLabel>
                  <input
                    id="germination-new-count"
                    aria-describedby="germination-new-count-help"
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={count}
                    disabled={saving}
                    onChange={(event) => {
                      setCount(event.currentTarget.value);
                    }}
                  />
                  <FieldHelp id="germination-new-count-help">
                    {t("germinationSection.countNewGerminationsSinceThe")}
                  </FieldHelp>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={saving}
                    onClick={close}
                  >
                    {t("germinationSection.cancel")}
                  </button>
                  <button type="submit" disabled={saving}>
                    {saving
                      ? t("germinationSection.saving")
                      : t("germinationSection.saveObservation")}
                  </button>
                </div>
              </form>
            )}
            {feedback && (
              <p className="notice notice--error" role="alert">
                {feedback}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
