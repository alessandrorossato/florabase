/** MOVE-001: the movement history list shown on each material record's Overview. */
import { useEffect, useId, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { formatPartialDate } from "../events/eventData";
import { listMoves, type MoveHistory, type MoveKind } from "./api";
import "./move.css";

function sinceLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
}

export function MoveHistoryCard({
  kind,
  recordId,
  refreshKey,
  onRequestMove,
}: {
  kind: MoveKind;
  recordId: string;
  /** Pass updated_at (or a counter) so the list refetches after a move. */
  refreshKey?: string | number;
  onRequestMove?: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const [answer, setAnswer] = useState<{
    key: string;
    history: MoveHistory | null;
    failed: boolean;
  } | null>(null);
  const fetchKey = `${kind}:${recordId}:${String(refreshKey ?? "")}`;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listMoves(kind, recordId, capability, controller.signal)
      .then((history) => {
        if (!controller.signal.aborted)
          setAnswer({ key: fetchKey, history, failed: false });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setAnswer({ key: fetchKey, history: null, failed: true });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, fetchKey, kind, recordId, sessionExpired]);
  const current = answer?.key === fetchKey ? answer : null;
  const items = current?.history?.items ?? [];
  const since = current?.history?.recorded_since;
  return (
    <section className="move-history" aria-labelledby={headingId}>
      <div className="move-history__header">
        <h4 id={headingId}>Moves</h4>
        {onRequestMove && (
          <button
            type="button"
            className="button--secondary"
            onClick={onRequestMove}
          >
            Move…
          </button>
        )}
      </div>
      {!current ? (
        <p className="field-help" role="status">
          Loading moves…
        </p>
      ) : current.failed ? (
        <p className="field-help" role="status">
          Could not load moves.
        </p>
      ) : items.length === 0 ? (
        <p className="field-help">
          {since
            ? `No moves recorded since ${sinceLabel(since)}.`
            : "No moves recorded."}
        </p>
      ) : (
        <>
          <ol className="move-history__list">
            {items.map((item) => (
              <li key={item.id}>
                <span className="move-history__date">
                  {item.occurred_on
                    ? formatPartialDate(item.occurred_on)
                    : "Date not recorded"}
                </span>
                <span>
                  {item.from_location?.display_path ?? "Not recorded"} →{" "}
                  <strong>{item.to_location.display_path}</strong>
                </span>
                {item.reason && (
                  <span className="move-history__reason">{item.reason}</span>
                )}
              </li>
            ))}
          </ol>
          {since && (
            <p className="field-help">
              Moves before {sinceLabel(since)} were not recorded.
            </p>
          )}
        </>
      )}
    </section>
  );
}
