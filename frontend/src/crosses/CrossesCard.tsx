/** CROSS-001: crosses this Plant or Plant group took part in, on its Overview. */
import { useEffect, useId, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { formatPartialDate } from "../events/eventData";
import { recordHref } from "../lineage/useRecordedLineage";
import {
  crossError,
  crossName,
  crossStatusLabels,
  listCrosses,
  pollenLabel,
  updateCross,
  type Cross,
  type CrossList,
  type CrossStatus,
  type ParentKind,
} from "./api";
import "./crosses.css";

const MANUAL: Exclude<CrossStatus, "harvested">[] = [
  "pollinated",
  "set",
  "failed",
];

export function CrossesCard({
  kind,
  recordId,
  refreshKey,
  canWrite,
  onRequestCross,
}: {
  kind: ParentKind;
  recordId: string;
  refreshKey?: string | number;
  canWrite: boolean;
  onRequestCross?: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState<{
    key: string;
    list: CrossList | null;
  } | null>(null);
  const [error, setError] = useState("");
  const fetchKey = `${kind}:${recordId}:${String(refreshKey ?? "")}:${String(version)}`;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listCrosses(
      { parentKind: kind, parentId: recordId },
      capability,
      controller.signal,
    )
      .then((list) => {
        if (!controller.signal.aborted) setAnswer({ key: fetchKey, list });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setAnswer({ key: fetchKey, list: null });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, fetchKey, kind, recordId, sessionExpired]);
  const current = answer?.key === fetchKey ? answer : null;
  const items = current?.list?.items ?? [];

  function changeStatus(cross: Cross, status: CrossStatus) {
    if (status === "harvested") return;
    setError("");
    void updateCross(cross, { status }, activeCsrfToken(auth.state), capability)
      .then(() => {
        setVersion((value) => value + 1);
      })
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(crossError(failure, "Could not change the status."));
      });
  }

  return (
    <section className="crosses-card" aria-labelledby={headingId}>
      <div className="crosses-card__header">
        <h4 id={headingId}>Crosses</h4>
        {canWrite && onRequestCross && (
          <button
            type="button"
            className="button--secondary"
            onClick={onRequestCross}
          >
            Record a cross…
          </button>
        )}
      </div>
      {!current ? (
        <p className="field-help" role="status">
          Loading crosses…
        </p>
      ) : !current.list ? (
        <p className="field-help" role="status">
          Could not load crosses.
        </p>
      ) : items.length === 0 ? (
        <p className="field-help">No crosses recorded.</p>
      ) : (
        <ul className="crosses-card__list">
          {items.map((cross) => {
            const asSeed =
              cross.seed_parent.kind === kind &&
              cross.seed_parent.id === recordId;
            return (
              <li key={cross.id}>
                <strong>{crossName(cross)}</strong>
                <span>
                  {asSeed ? "Seed parent" : "Pollen parent"} ·{" "}
                  {formatPartialDate(cross.occurred_on)} · Pollen:{" "}
                  {pollenLabel(cross)}
                </span>
                {cross.seed_lots.length > 0 && (
                  <span>
                    Seed lots:{" "}
                    {cross.seed_lots.map((lot, index) => (
                      <span key={lot.id}>
                        {index > 0 && ", "}
                        <a href={recordHref("seed_lot", lot.id)}>
                          {lot.label ?? "Unlabelled seed lot"}
                        </a>
                        {lot.lifecycle === "reversed" && " (reversed)"}
                      </span>
                    ))}
                  </span>
                )}
                {canWrite && cross.status !== "harvested" ? (
                  <label className="crosses-card__status">
                    Status
                    <select
                      value={cross.status}
                      onChange={(event) => {
                        changeStatus(
                          cross,
                          event.currentTarget.value as CrossStatus,
                        );
                      }}
                    >
                      {MANUAL.map((status) => (
                        <option key={status} value={status}>
                          {crossStatusLabels[status]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <span className="crosses-card__badge">
                    {crossStatusLabels[cross.status]}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
