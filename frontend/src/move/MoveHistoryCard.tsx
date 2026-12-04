/** MOVE-001: the movement history list shown on each material record's Overview. */
import { useEffect, useId, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { formatPartialDate } from "../events/eventData";
import { listMoves, type MoveHistory, type MoveKind } from "./api";
import "./move.css";
import { getT } from "../i18n";
import { moveCatalog } from "../i18n/catalogs/move";
import { formatDate } from "../i18n/format";
const t = getT(moveCatalog);

function sinceLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : formatDate(
        date,
        { year: "numeric", month: "long", day: "numeric" },
        "device",
      );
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
        <h4 id={headingId}>{t("moveHistoryCard.moves")}</h4>
        {onRequestMove && (
          <button
            type="button"
            className="button--secondary"
            onClick={onRequestMove}
          >
            {t("moveHistoryCard.move")}
          </button>
        )}
      </div>
      {!current ? (
        <p className="field-help" role="status">
          {t("moveHistoryCard.loadingMoves")}
        </p>
      ) : current.failed ? (
        <p className="field-help" role="status">
          {t("moveHistoryCard.couldNotLoadMoves")}
        </p>
      ) : items.length === 0 ? (
        <p className="field-help">
          {since
            ? t("moveHistoryCard.noMovesRecordedSince", {
                sinceLabel: sinceLabel(since),
              })
            : t("moveHistoryCard.noMovesRecorded")}
        </p>
      ) : (
        <>
          <ol className="move-history__list">
            {items.map((item) => (
              <li key={item.id}>
                <span className="move-history__date">
                  {item.occurred_on
                    ? formatPartialDate(item.occurred_on)
                    : t("moveHistoryCard.dateNotRecorded")}
                </span>
                <span>
                  {item.from_location?.display_path ??
                    t("moveHistoryCard.notRecorded")}{" "}
                  → <strong>{item.to_location.display_path}</strong>
                </span>
                {item.reason && (
                  <span className="move-history__reason">{item.reason}</span>
                )}
              </li>
            ))}
          </ol>
          {since && (
            <p className="field-help">
              {t("moveHistoryCard.movesBeforeWereNotRecorded", {
                sinceLabel: sinceLabel(since),
              })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
