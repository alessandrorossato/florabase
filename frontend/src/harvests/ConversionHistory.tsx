import { useCanWrite } from "../auth/useCanWrite";
import { useEffect, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import {
  listConversions,
  reversalEligibility,
  reverseConversion,
  type Conversion,
  type Eligibility,
} from "./conversionApi";
import { inventoryError, remainingLabel } from "./inventoryApi";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
import { formatDateTime } from "../i18n/format";
const t = getT(harvestsCatalog);

export function ConversionHistory({
  kind,
  id,
  onChanged,
  refreshKey,
  triggerClassName = "button--secondary",
}: {
  kind: "inventory_id" | "seed_lot_id";
  id: string;
  onChanged?: () => void;
  refreshKey?: string;
  triggerClassName?: string;
}) {
  const canWrite = useCanWrite();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [open, setOpen] = useState(kind === "seed_lot_id");
  const [rows, setRows] = useState<Conversion[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Conversion | null>(null);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!authorized || !open) return;
    const controller = new AbortController();
    void listConversions(kind, id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data);
          setError(null);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(t("conversionHistory.couldNotLoadSeedLot"));
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    open,
    kind,
    id,
    attempt,
    refreshKey,
    sessionExpired,
  ]);
  useEffect(() => {
    if (!authorized || !selected) return;
    const controller = new AbortController();
    void reversalEligibility(selected.id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setEligibility(data);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(t("conversionHistory.couldNotCheckUndoEligibility"));
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, selected, sessionExpired]);
  async function undo() {
    if (!selected || pending) return;
    setPending(true);
    try {
      await reverseConversion(
        selected.id,
        activeCsrfToken(auth.state),
        capability,
      );
      setSelected(null);
      setAttempt((v) => v + 1);
      onChanged?.();
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else {
        setError(inventoryError(failure));
        setEligibility({
          status: "blocked",
          reasons: [inventoryError(failure)],
        });
      }
    } finally {
      setPending(false);
    }
  }
  return (
    <section aria-label={t("conversionHistory.seedLotConversionHistory")}>
      {kind === "inventory_id" ? (
        <button
          type="button"
          className={triggerClassName}
          aria-expanded={open}
          onClick={() => {
            setOpen((v) => !v);
          }}
        >
          {open ? t("conversionHistory.hide") : t("conversionHistory.show")}{" "}
          {t("conversionHistory.seedLotConversions")}
        </button>
      ) : (
        <h4>{t("conversionHistory.harvestedSeedOrigin")}</h4>
      )}
      {open && (
        <>
          {error && (
            <p role="alert">
              {error}{" "}
              <button
                type="button"
                onClick={() => {
                  setAttempt((v) => v + 1);
                }}
              >
                {t("conversionHistory.retryConversions")}
              </button>
            </p>
          )}
          {!rows && !error ? (
            <p role="status">
              {t("conversionHistory.loadingSeedLotConversions")}
            </p>
          ) : rows?.length === 0 ? (
            <p>{t("conversionHistory.noSeedLotConversionsRecorded")}</p>
          ) : (
            <ul>
              {rows?.map((row) => (
                <li key={row.id}>
                  <a href={`#/seeds/${row.seed_lot_id}`}>
                    {row.seed_lot_label ?? t("conversionHistory.seedLot")}
                  </a>{" "}
                  ·{" "}
                  {row.status === "reversed"
                    ? t("conversionHistory.reversed")
                    : t("conversionHistory.created")}
                  <p>
                    {t("conversionHistory.transferred")}{" "}
                    {row.quantity
                      ? `${row.quantity.is_approximate ? t("conversionHistory.about") : ""}${row.quantity.value} ${row.quantity.kind === "seed_count" ? t("conversionHistory.seeds") : (row.quantity.unit ?? "")}`
                      : t("conversionHistory.unknownQuantity")}
                  </p>
                  <a href={`#/harvests/${row.harvest_id}`}>
                    {t("conversionHistory.openOriginatingHarvestAndStored")}
                  </a>
                  {canWrite && row.status === "applied" && (
                    <div className="actions">
                      <button
                        type="button"
                        className="button--secondary"
                        onClick={() => {
                          setSelected(row);
                          setEligibility(null);
                          setError(null);
                        }}
                      >
                        {t("conversionHistory.undoSeedLotCreation")}
                      </button>
                    </div>
                  )}
                  {row.reversed_at && (
                    <p>
                      {t("conversionHistory.undone", {
                        localeString: formatDateTime(
                          new Date(row.reversed_at),
                          undefined,
                          "device",
                        ),
                      })}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {selected && (
        <TaskDialog
          title={t("conversionHistory.undoSeedLotCreation")}
          onClose={() => {
            if (!pending) setSelected(null);
          }}
        >
          <h3>{t("conversionHistory.undoSeedLotCreationQuestion")}</h3>
          <p>
            {t("conversionHistory.theSeedLotWillRemain", {
              remainingLabel: remainingLabel(selected.before),
            })}
          </p>
          <p>{t("conversionHistory.laterSourceChangesOrUnresolved")}</p>
          {!eligibility ? (
            error ? (
              <p role="alert">{error}</p>
            ) : (
              <p role="status">
                {t("conversionHistory.checkingWhetherUndoIsSafe")}
              </p>
            )
          ) : eligibility.status === "blocked" ? (
            <div role="alert">
              <p>{t("conversionHistory.undoIsUnavailable")}</p>
              <ul>
                {eligibility.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p>{t("conversionHistory.currentMaterialAndSeedLot")}</p>
          )}
          <div className="actions">
            <button
              type="button"
              className="button--danger"
              disabled={pending || eligibility?.status !== "safe"}
              onClick={() => {
                void undo();
              }}
            >
              {pending
                ? t("conversionHistory.undoing")
                : t("conversionHistory.confirmUndo")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={() => {
                setSelected(null);
              }}
            >
              {t("conversionHistory.cancel")}
            </button>
          </div>
        </TaskDialog>
      )}
    </section>
  );
}
