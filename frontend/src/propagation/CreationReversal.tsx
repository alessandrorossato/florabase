import { ActionButton } from "../components/Action";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

import type { components } from "../api/schema";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { propagationCatalog } from "../i18n/catalogs/propagation";
const t = getT(propagationCatalog);

type Eligibility = components["schemas"]["PropagationReversalEligibility"];
export type CreationReversalResponse =
  | components["schemas"]["SowingCreationReversalResponse"]
  | components["schemas"]["PlantCreationReversalResponse"]
  | components["schemas"]["PlantGroupCreationReversalResponse"];
type Kind = "sowing" | "plant" | "plant_group";
const paths = {
  sowing: "sowings",
  plant: "plants",
  plant_group: "plant-groups",
};
const labels = {
  sowing: t("creationReversal.sowing"),
  plant: t("creationReversal.plant"),
  plant_group: t("creationReversal.plantGroup"),
};
const entityPaths = {
  seed_lot: "seeds",
  vegetative_lot: "cuttings/lots",
  propagation_attempt: "cuttings/attempts",
  ...paths,
};

export function CreationReversal({
  kind,
  id,
  lifecycle,
  revision,
  onReversed,
  inMoreMenu = false,
  moreActions,
  triggerRef,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  kind: Kind;
  id: string;
  lifecycle: string;
  revision: string;
  onReversed: (result: CreationReversalResponse) => void;
  inMoreMenu?: boolean;
  moreActions?: ReactNode;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const titleId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };
  const internalTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? internalTrigger;
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [completed, setCompleted] = useState(false);
  const submitting = useRef(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const targetKey = `${kind}:${id}`;
  const [lastTargetKey, setLastTargetKey] = useState(targetKey);
  if (lastTargetKey !== targetKey) {
    setLastTargetKey(targetKey);
    setUncontrolledOpen(false);
    setEligibility(null);
    setAttempt(0);
    setError("");
    setPending(false);
    setConfirmed(false);
    setCompleted(false);
  }
  const activeTarget = useRef(targetKey);
  useEffect(() => {
    activeTarget.current = targetKey;
    submitting.current = false;
  }, [targetKey]);
  const url = `/api/v1/${paths[kind]}/${encodeURIComponent(id)}`;
  useEffect(() => {
    if (!authorized || !open || lifecycle === "reversed" || completed) return;
    const controller = new AbortController();
    void requestJson<Eligibility>(`${url}/creation-reversal`, {
      capability,
      signal: controller.signal,
    })
      .then((value) => {
        if (
          !["safe", "confirmation_required", "blocked"].includes(
            value.status,
          ) ||
          !Array.isArray(value.reasons) ||
          !Array.isArray(value.retained_observation_ids)
        ) {
          throw new Error(
            t("creationReversal.invalidReversalEligibilityResponse"),
          );
        }
        if (!controller.signal.aborted) setEligibility(value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setError(t("creationReversal.florabaseCouldNotCheckReversal"));
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    url,
    lifecycle,
    revision,
    attempt,
    open,
    completed,
    sessionExpired,
  ]);

  async function submit() {
    const csrfToken = activeCsrfToken(auth.state);
    if (
      submitting.current ||
      !eligibility ||
      eligibility.status === "blocked" ||
      !csrfToken
    )
      return;
    if (eligibility.status === "confirmation_required" && !confirmed) return;
    const submittedTarget = targetKey;
    submitting.current = true;
    setPending(true);
    setError("");
    try {
      const result = await requestJson<CreationReversalResponse>(
        `${url}/reverse-creation`,
        {
          capability,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
          },
          body: JSON.stringify({ confirm_retained_observations: confirmed }),
        },
      );
      if (activeTarget.current !== submittedTarget) return;
      setCompleted(true);
      onReversed(result);
      window.setTimeout(() => feedback.current?.focus(), 0);
    } catch (error: unknown) {
      if (activeTarget.current !== submittedTarget) return;
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else {
        setError(
          error instanceof ApiError && error.status === 409
            ? t("creationReversal.theRecordChangedOrReversal")
            : t("creationReversal.florabaseCouldNotReverseThis"),
        );
        setEligibility(null);
      }
    } finally {
      if (activeTarget.current === submittedTarget) {
        submitting.current = false;
        setPending(false);
      }
    }
  }

  return (
    <>
      {hideTrigger ? null : inMoreMenu ? (
        <OverflowMenu
          ariaLabel={t("creationReversal.moreRecordActions")}
          triggerRef={trigger}
        >
          {moreActions}
          <button
            type="button"
            onClick={() => {
              setEligibility(null);
              setError("");
              setConfirmed(false);
              setOpen(true);
            }}
          >
            {lifecycle === "reversed" || completed
              ? t("creationReversal.creationReversed")
              : t("creationReversal.undoCreation")}
          </button>
        </OverflowMenu>
      ) : (
        <button
          type="button"
          className="button--secondary"
          ref={trigger}
          onClick={() => {
            setEligibility(null);
            setError("");
            setConfirmed(false);
            setOpen(true);
          }}
        >
          {lifecycle === "reversed" || completed
            ? t("creationReversal.creationReversed")
            : t("creationReversal.undoCreation")}
        </button>
      )}
      {open && (
        <TaskDialog
          title={t("creationReversal.undoValueCreation", {
            value: labels[kind],
          })}
          className="creation-reversal-dialog"
          returnFocusTo={trigger}
          onClose={() => {
            if (!pending) setOpen(false);
          }}
        >
          <h3 id={titleId}>
            {t("creationReversal.undoValueCreation", { value: labels[kind] })}
          </h3>
          {lifecycle === "reversed" || completed ? (
            <p role="status" tabIndex={-1} ref={feedback}>
              {t("creationReversal.creationReversedTheSourceSnapshot")}
            </p>
          ) : (
            <>
              <p className="record-state">
                {eligibility
                  ? eligibility.status === "blocked"
                    ? t("creationReversal.cannotUndo")
                    : eligibility.status === "confirmation_required"
                      ? t("creationReversal.canUndoWithConfirmation")
                      : t("creationReversal.canUndo")
                  : t("creationReversal.checkingEligibility")}
              </p>
              <p>
                {t("creationReversal.thisRestoresTheRecordedSource", {
                  value: labels[kind],
                })}
              </p>
              {error && <p role="alert">{error}</p>}
              {!eligibility && !error && (
                <p role="status">
                  {t("creationReversal.checkingReversalEligibility")}
                </p>
              )}
              {error && (
                <ActionButton
                  icon="refresh"
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    setEligibility(null);
                    setError("");
                    setConfirmed(false);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("creationReversal.refreshEligibility")}
                </ActionButton>
              )}
              {eligibility && (
                <>
                  {eligibility.reasons.length > 0 && (
                    <ul>
                      {eligibility.reasons.map((reason, index) => (
                        <li key={`${reason.code}:${String(index)}`}>
                          {reason.code === "propagation_receipt_not_found"
                            ? t("creationReversal.thisRecordHasNoCreation")
                            : reason.message}
                          {reason.entity_id && reason.entity_type && (
                            <>
                              {" "}
                              <a
                                href={`#/${entityPaths[reason.entity_type]}/${reason.entity_id}`}
                              >
                                {t("creationReversal.openRelatedRecord")}
                              </a>
                            </>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {eligibility.status === "confirmation_required" && (
                    <label className="retained-history-confirmation">
                      <input
                        type="checkbox"
                        checked={confirmed}
                        disabled={pending}
                        onChange={(event) => {
                          setConfirmed(event.currentTarget.checked);
                        }}
                      />
                      {t("creationReversal.iConfirmThatObservationFlowering", {
                        length: String(
                          eligibility.retained_observation_ids.length,
                        ),
                      })}
                    </label>
                  )}
                  <details className="operation-explanation">
                    <summary>{t("creationReversal.whatUndoPreserves")}</summary>
                    {eligibility.reasons
                      .filter(
                        (reason) =>
                          reason.code === "propagation_receipt_not_found",
                      )
                      .map((reason) => (
                        <p key={reason.code}>{reason.message}</p>
                      ))}
                    <p>
                      {t("creationReversal.undoRestoresTheSourceLifecycle")}
                    </p>
                    <p>{t("creationReversal.theResultIsNotDeleted")}</p>
                  </details>
                </>
              )}
            </>
          )}
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={() => {
                setOpen(false);
              }}
            >
              {eligibility?.status === "blocked" ||
              lifecycle === "reversed" ||
              completed
                ? t("creationReversal.close")
                : t("creationReversal.cancel")}
            </button>
            {eligibility &&
              eligibility.status !== "blocked" &&
              lifecycle !== "reversed" &&
              !completed && (
                <button
                  type="button"
                  className="button--danger"
                  disabled={
                    pending ||
                    (eligibility.status === "confirmation_required" &&
                      !confirmed)
                  }
                  onClick={() => {
                    void submit();
                  }}
                >
                  {pending
                    ? t("creationReversal.reversing")
                    : t("creationReversal.undoValueCreation", {
                        value: labels[kind],
                      })}
                </button>
              )}
          </div>
        </TaskDialog>
      )}
    </>
  );
}
