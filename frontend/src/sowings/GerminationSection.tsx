import { useCanWrite } from "../auth/useCanWrite";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { FieldLabel } from "../components/FieldLabel";
import { Icon } from "../components/Icon";
import { OverflowMenu } from "../components/ReferenceUI";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { clearEntryRequest, hasEntryRequest } from "../events/entryRequest";

import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldHelp } from "../components/ContextualHelp";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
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

export function GerminationSection({
  sowingId,
  onAlignTotal,
}: {
  sowingId: string;
  /** R5: Called only after the user explicitly clicks Align and confirms. */
  onAlignTotal?: (observedTotal: number) => Promise<void>;
}) {
  const canWrite = useCanWrite();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [detail, setDetail] = useState<SowingGerminationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [alignConfirmOpen, setAlignConfirmOpen] = useState(false);
  const [aligning, setAligning] = useState(false);
  const [alignError, setAlignError] = useState("");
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
  const observed = editor?.kind === "edit" ? editor.observation : null;
  const { dismiss, discardDialog } = useFormDismissal({
    busy: saving,
    onClose: close,
    isDirty: () =>
      editor?.kind !== "delete" &&
      (date !== (observed?.observed_on ?? "") ||
        count !== String(observed?.newly_germinated_count ?? "") ||
        // A half-typed date or number reads as an empty value.
        [...(dialogRef.current?.querySelectorAll("input") ?? [])].some(
          (input) => input.validity.badInput,
        )),
  });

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

  async function confirmAlign() {
    if (!onAlignTotal || !detail || aligning) return;
    setAligning(true);
    setAlignError("");
    try {
      await onAlignTotal(detail.summary.observed_cumulative_count);
      setAlignConfirmOpen(false);
      setRetry((value) => value + 1);
    } catch {
      setAlignError(t("germinationSection.alignFailed"));
    } finally {
      setAligning(false);
    }
  }

  const summary = detail.summary;
  const positiveExactCount =
    detail.quantity?.kind === "seed_count" &&
    !detail.quantity.is_approximate &&
    Number.isSafeInteger(Number(detail.quantity.value)) &&
    Number(detail.quantity.value) > 0;
  const exactDate = detail.sowing_date?.precision === "day";
  const canEdit = canWrite && auth.state.status === "authenticated";
  const hasDiscrepancy =
    summary.observed_cumulative_count > 0 &&
    detail.simple_germinated_count !== summary.observed_cumulative_count;

  const milestones = (() => {
    const dated = summary.cumulative_series.filter(
      (pt): pt is typeof pt & { days_since_sowing: number } =>
        pt.days_since_sowing !== null,
    );
    if (dated.length === 0) return [];
    const atDay = (target: number) => {
      let best = 0;
      for (const pt of dated) {
        if (pt.days_since_sowing <= target) {
          best = pt.cumulative_germinated_count;
        }
      }
      return best;
    };
    const denom = positiveExactCount
      ? Number(detail.quantity?.value ?? 1)
      : Math.max(summary.observed_cumulative_count, 1);
    const points = [
      { day: 7, count: atDay(7) },
      { day: 14, count: atDay(14) },
    ];
    const lastDay = dated[dated.length - 1].days_since_sowing;
    if (lastDay > 14) {
      points.push({ day: lastDay, count: summary.observed_cumulative_count });
    }
    return points.map((p) => ({
      ...p,
      pct: Math.min(100, Math.round((p.count / Math.max(denom, 1)) * 100)),
    }));
  })();

  return (
    <section
      className="germination-section"
      aria-labelledby="germination-title"
    >
      <div className="germination-heading">
        <div>
          <h2 id="germination-title">{t("germinationSection.germination")}</h2>
          <p className="field-help">
            {positiveExactCount && summary.germination_percentage !== null
              ? t("germinationSection.summaryWithPercent", {
                  observed: String(summary.observed_cumulative_count),
                  sown: detail.quantity?.value ?? "",
                  percent: decimal(summary.germination_percentage),
                })
              : t("germinationSection.summaryObservedOnly", {
                  observed: String(summary.observed_cumulative_count),
                })}
            {summary.days_to_first_germination !== null
              ? ` · ${t("germinationSection.firstAfterDays", {
                  days: summary.days_to_first_germination,
                })}`
              : ""}
            {summary.last_observation_on
              ? ` · ${t("germinationSection.lastChecked", {
                  last_observation_on: summary.last_observation_on,
                })}`
              : ""}
          </p>
        </div>
        {canEdit && (
          <button
            className="button--primary"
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

      {hasDiscrepancy && (
        <div
          className="notice notice--warning"
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-3)",
            flexWrap: "wrap",
          }}
        >
          <span>
            {detail.simple_germinated_count === null
              ? t("germinationSection.discrepancyUnsetNotice", {
                  observed: String(summary.observed_cumulative_count),
                })
              : t("germinationSection.discrepancyNotice", {
                  simple: String(detail.simple_germinated_count),
                  observed: String(summary.observed_cumulative_count),
                })}
          </span>
          {canEdit && onAlignTotal && (
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setAlignError("");
                setAlignConfirmOpen(true);
              }}
            >
              {t("germinationSection.align")}
            </button>
          )}
        </div>
      )}

      {milestones.length > 0 && (
        <div
          className="germination-mini-chart"
          aria-label={t("germinationSection.miniChartLabel")}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${String(milestones.length)}, minmax(0, 1fr))`,
            gap: "var(--space-3)",
            padding: "var(--space-3)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius-normal)",
            background: "var(--surface)",
          }}
        >
          {milestones.map((m) => (
            <div
              key={m.day}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-1)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  font: "var(--type-small)",
                }}
              >
                <span>
                  {t("germinationSection.dayMilestone", { day: String(m.day) })}
                </span>
                <strong>{m.count}</strong>
              </div>
              <div
                style={{
                  height: "6px",
                  borderRadius: "999px",
                  background: "var(--surface-subtle)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${String(m.pct)}%`,
                    height: "100%",
                    background: "var(--primary)",
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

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
      <div className="germination-heading">
        <h3>{t("germinationSection.observationHistory")}</h3>
      </div>
      {detail.observations.length === 0 ? (
        <DetailEmptyState>
          {t("germinationSection.noObservationsYet")}
        </DetailEmptyState>
      ) : (
        <div className="record-table-wrap">
          <table className="record-table germination-history">
            <thead>
              <tr>
                <th scope="col">{t("germinationSection.date")}</th>
                <th scope="col">{t("germinationSection.new")}</th>
                <th scope="col">{t("germinationSection.cumulative")}</th>
                <th scope="col">{t("germinationSection.daysSinceSowing")}</th>
                <th scope="col">
                  <span className="sr-only">
                    {t("germinationSection.actions")}
                  </span>
                </th>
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
                    <td data-label="New">
                      {observation.newly_germinated_count}
                    </td>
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
                        <OverflowMenu
                          label={t("germinationSection.rowActions")}
                          ariaLabel={t("germinationSection.rowActions")}
                          triggerContent={<Icon name="more" />}
                        >
                          <div
                            className="record-actions__menu-list"
                            role="menu"
                          >
                            <button
                              type="button"
                              role="menuitem"
                              className="record-actions__item"
                              onClick={(event) => {
                                open(
                                  { kind: "edit", observation },
                                  event.currentTarget,
                                );
                              }}
                            >
                              {t("germinationSection.edit")}
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="record-actions__item record-actions__item--danger"
                              onClick={(event) => {
                                open(
                                  { kind: "delete", observation },
                                  event.currentTarget,
                                );
                              }}
                            >
                              {t("germinationSection.delete")}
                            </button>
                          </div>
                        </OverflowMenu>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {alignConfirmOpen && (
        <TaskDialog
          title={t("germinationSection.alignConfirmTitle")}
          className="context-dialog"
          onClose={() => {
            if (!aligning) setAlignConfirmOpen(false);
          }}
        >
          <h3>{t("germinationSection.alignConfirmTitle")}</h3>
          <p>
            {t("germinationSection.alignConfirmBody", {
              observed: String(summary.observed_cumulative_count),
            })}
          </p>
          {alignError && (
            <p className="notice notice--error" role="alert">
              {alignError}
            </p>
          )}
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={aligning}
              onClick={() => {
                setAlignConfirmOpen(false);
              }}
            >
              {t("germinationSection.cancel")}
            </button>
            <button
              type="button"
              disabled={aligning}
              onClick={() => void confirmAlign()}
            >
              {aligning
                ? t("germinationSection.aligning")
                : t("germinationSection.alignConfirmButton")}
            </button>
          </div>
        </TaskDialog>
      )}
      {editor && (
        <TaskDialog
          title={
            editor.kind === "add"
              ? t("germinationSection.addGerminationObservation")
              : editor.kind === "edit"
                ? t("germinationSection.editGerminationObservation")
                : t("germinationSection.deleteGerminationObservation")
          }
          className="context-dialog"
          dismissOnBackdrop={editor.kind !== "delete"}
          onClose={dismiss}
        >
          <div ref={dialogRef}>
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
                    onClick={dismiss}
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
        </TaskDialog>
      )}
      {discardDialog}
    </section>
  );
}
