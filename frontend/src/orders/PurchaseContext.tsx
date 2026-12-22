import { ActionButton } from "../components/Action";
import "./orders.css";
import { useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import {
  orderDate,
  orderError,
  orderTotal,
  orderTitle,
  type Order,
} from "./api";
import {
  applyPurchase,
  previewPurchase,
  purchaseChoices,
  type AcquisitionContext,
  type PurchasePreview,
  type PurchaseResolution,
  type PurchaseSeedPage,
} from "./purchaseApi";
import { getT } from "../i18n";
import { ordersCatalog } from "../i18n/catalogs/orders";
const t = getT(ordersCatalog);

export function OrderTransaction({
  order,
  showSupplier = true,
}: {
  order: Order;
  showSupplier?: boolean;
}) {
  return (
    <section
      className="order-transaction"
      aria-label={t("purchaseContext.orderTransactionInformation")}
    >
      <h4>{t("purchaseContext.orderTransactionInformation")}</h4>
      <a href={`#/orders/${order.id}`}>{orderTitle(order)}</a>
      <dl>
        {showSupplier && (
          <div>
            <dt>{t("purchaseContext.orderSupplier")}</dt>
            <dd>
              {order.supplier?.name ?? t("purchaseContext.supplierUnknown")}
            </dd>
          </div>
        )}
        <div>
          <dt>{t("purchaseContext.orderDate")}</dt>
          <dd>{orderDate(order.ordered_on)}</dd>
        </div>
        <div>
          <dt>{t("purchaseContext.orderTotal")}</dt>
          <dd>{orderTotal(order)}</dd>
        </div>
      </dl>
      <p className="field-help">
        {t("purchaseContext.totalTransactionInformationOnlyThis")}
      </p>
    </section>
  );
}
const sourceName = (value: string) => value.replaceAll("_", " ");
export function PurchaseContextDialog({
  orderId,
  seedLotId,
  seedLotLabel,
  context,
  expectedSeedVersion,
  csrf,
  onApplied,
  onCancel,
}: {
  orderId: string;
  seedLotId?: string;
  seedLotLabel?: string;
  context?: AcquisitionContext;
  expectedSeedVersion?: string;
  csrf: string;
  onApplied: (result: PurchaseResolution) => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [review, setReview] = useState<PurchasePreview | null>(null);
  const [useSupplier, setUseSupplier] = useState(false);
  const [useDate, setUseDate] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Capture the invocation draft. Refresh deliberately previews current stored acquisition fields.
  const [initial] = useState({
    context,
    seed_lot_id: seedLotId,
    expected_seed_lot_updated_at: expectedSeedVersion,
  });
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    previewPurchase(
      orderId,
      attempt && seedLotId ? { seed_lot_id: seedLotId } : initial,
      capability,
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setReview(result);
        setUseSupplier(result.supplier_action === "fill");
        // PROD-FIX-001: an empty lot date takes the Order date by default, like the supplier.
        setUseDate(result.date_action === "copy");
        setError("");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setError(orderError(error));
      });
    return () => {
      controller.abort();
    };
  }, [
    orderId,
    seedLotId,
    attempt,
    initial,
    authorized,
    capability,
    sessionExpired,
  ]);
  async function apply() {
    if (!review || pending || !csrf) return;
    setPending(true);
    setError("");
    try {
      const result = await applyPurchase(
        orderId,
        {
          seed_lot_id: review.seed_lot_id,
          context: review.current,
          expected_seed_lot_updated_at: review.seed_lot_updated_at,
          expected_order_updated_at: review.order.updated_at,
          use_order_supplier: useSupplier,
          use_order_date: useDate,
        },
        csrf,
        capability,
      );
      onApplied(result);
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401) sessionExpired();
      else setError(orderError(error));
    } finally {
      setPending(false);
    }
  }
  return (
    <TaskDialog
      title={t("purchaseContext.reviewPurchaseContext")}
      className="order-review-dialog"
      dismissOnBackdrop
      onClose={() => {
        if (!pending) onCancel();
      }}
    >
      <div className="order-review-dialog__header">
        <h3>{t("purchaseContext.reviewPurchaseContext")}</h3>
      </div>
      <div className="order-review-dialog__body">
        {review ? (
          <>
            <p className="purchase-target">
              {seedLotId ? (
                <>
                  {t.rich("purchaseContext.physicalSeedLot", {
                    value: seedLotLabel ?? seedLotId,
                    a: (chunks) => (
                      <a href={`#/seeds/${seedLotId}`}>{chunks}</a>
                    ),
                  })}
                </>
              ) : (
                t("purchaseContext.newPhysicalSeedLotDraft")
              )}
            </p>
            <OrderTransaction order={review.order} />
            {review.current.order_id && review.current.order_id !== orderId && (
              <p>
                {t("purchaseContext.thisReplacesTheCurrentOrder", {
                  order_id: review.current.order_id,
                })}
              </p>
            )}
            {review.stored &&
              (review.stored.source_kind !== review.current.source_kind ||
                review.stored.supplier_id !== review.current.supplier_id ||
                JSON.stringify(review.stored.acquisition_date) !==
                  JSON.stringify(review.current.acquisition_date)) && (
                <p className="notice">
                  {t("purchaseContext.savedAcquisitionContext", {
                    sourceName: sourceName(review.stored.source_kind),
                  })}{" "}
                  {review.stored_supplier?.name ??
                    t("purchaseContext.supplierUnknown")}{" "}
                  {t("purchaseContext.theChangesBelowIncludeYour", {
                    orderDate: orderDate(review.stored.acquisition_date),
                  })}
                </p>
              )}
            <dl className="purchase-changes">
              <div>
                <dt>{t("purchaseContext.source")}</dt>
                <dd>
                  {sourceName(review.current.source_kind)} →{" "}
                  {sourceName(review.proposed_source)}
                </dd>
              </div>
              <div>
                <dt>{t("purchaseContext.seedlotSupplier")}</dt>
                <dd>
                  {review.current_supplier?.name ??
                    t("purchaseContext.unknown")}{" "}
                  →{" "}
                  {useSupplier
                    ? review.order.supplier?.name
                    : (review.current_supplier?.name ??
                      t("purchaseContext.unknown"))}
                </dd>
              </div>
              <div>
                <dt>{t("purchaseContext.acquisitionDate")}</dt>
                <dd>
                  {orderDate(review.current.acquisition_date)} →{" "}
                  {orderDate(
                    useDate
                      ? review.order.ordered_on
                      : review.current.acquisition_date,
                  )}
                </dd>
              </div>
            </dl>
            {review.supplier_action !== "keep" && (
              <label className="checkbox-field order-review-dialog__option">
                <input
                  type="checkbox"
                  checked={useSupplier}
                  disabled={pending}
                  onChange={(event) => {
                    setUseSupplier(event.currentTarget.checked);
                  }}
                />
                <span>
                  {review.supplier_action === "replace"
                    ? t("purchaseContext.replaceKnownSupplierUseOrder")
                    : t("purchaseContext.fillUnknownSupplierFromOrder")}
                </span>
              </label>
            )}
            {review.date_action !== "keep" && (
              <label className="checkbox-field order-review-dialog__option">
                <input
                  type="checkbox"
                  checked={useDate}
                  disabled={pending}
                  onChange={(event) => {
                    setUseDate(event.currentTarget.checked);
                  }}
                />
                <span>
                  {review.date_action === "replace"
                    ? t("purchaseContext.replaceAcquisitionDateWithOrder")
                    : t("purchaseContext.useOrderDateAsAcquisition")}{" "}
                  {t("purchaseContext.proposedCopyReceiptMayBe")}
                </span>
              </label>
            )}
            {review.conflict && (
              <p role="alert" className="notice notice--error">
                {review.conflict}
              </p>
            )}
            <p>
              {t("purchaseContext.identityQuantityOriginProvenanceLocation")}
            </p>
            <p className="field-help">
              {seedLotId
                ? t("purchaseContext.applySavesTheseAcquisitionFields")
                : t("purchaseContext.applyPreparesThisDraftThe")}
            </p>
          </>
        ) : (
          <p role="status">{t("purchaseContext.loadingPurchasePreview")}</p>
        )}
        {error && (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        )}
      </div>
      <div className="actions order-review-dialog__footer">
        <button
          className="button--primary"
          type="button"
          disabled={
            pending ||
            !review?.can_apply ||
            (review.supplier_action === "replace" && !useSupplier)
          }
          onClick={() => void apply()}
        >
          {pending
            ? t("purchaseContext.applying")
            : t("purchaseContext.applyPurchaseContext")}
        </button>
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={onCancel}
        >
          {t("purchaseContext.cancel")}
        </button>
        {error && (
          <ActionButton
            icon="refresh"
            type="button"
            disabled={pending}
            onClick={() => {
              setReview(null);
              setAttempt((value) => value + 1);
            }}
          >
            {t("purchaseContext.refreshPurchasePreview")}
          </ActionButton>
        )}
      </div>
    </TaskDialog>
  );
}

export function LinkExistingSeedLot({
  orderId,
  csrf,
  onApplied,
  onCancel,
}: {
  orderId: string;
  csrf: string;
  onApplied: () => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<PurchaseSeedPage | null>(null);
  const [loaded, setLoaded] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [seedId, setSeedId] = useState("");
  const [seedLabel, setSeedLabel] = useState("");
  const key = `${q}:${String(offset)}:${String(attempt)}`;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    purchaseChoices(orderId, q, offset, capability, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setPage(result);
          setLoaded(key);
          setError("");
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else {
          setError(orderError(error));
          setLoaded(key);
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    orderId,
    q,
    offset,
    attempt,
    key,
    authorized,
    capability,
    sessionExpired,
  ]);
  if (seedId)
    return (
      <PurchaseContextDialog
        orderId={orderId}
        seedLotId={seedId}
        seedLotLabel={seedLabel}
        csrf={csrf}
        onApplied={onApplied}
        onCancel={() => {
          setSeedId("");
        }}
      />
    );
  const current = loaded === key ? page : null;
  const hasPagination =
    current !== null &&
    (offset > 0 || offset + current.items.length < current.total);
  return (
    <TaskDialog
      title={t("purchaseContext.linkExistingSeedLot")}
      className="order-link-dialog"
      dismissOnBackdrop
      onClose={onCancel}
    >
      <h3>{t("purchaseContext.linkExistingSeedLot")}</h3>
      <p>{t("purchaseContext.purchasedPurchasedFruitAndUnknown")}</p>
      <label htmlFor="purchase-seed-search">
        {t("purchaseContext.findASeedLot")}
      </label>
      <input
        id="purchase-seed-search"
        type="search"
        maxLength={200}
        value={q}
        onChange={(event) => {
          setQ(event.currentTarget.value);
          setOffset(0);
        }}
      />
      {error ? (
        <div role="alert">
          {error}
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("purchaseContext.retrySeedLots")}
          </button>
        </div>
      ) : !current ? (
        <p role="status">{t("purchaseContext.loadingSeedLots")}</p>
      ) : (
        <>
          <p className="order-link-count">
            {t("purchaseContext.eligiblePhysicalSeedLots", {
              total: current.total,
            })}
          </p>
          <ul className="order-link-list">
            {current.items.map((lot) => (
              <li key={lot.id}>
                <button
                  type="button"
                  className="order-link-choice"
                  onClick={() => {
                    setSeedLabel(lot.label);
                    setSeedId(lot.id);
                  }}
                >
                  <strong>{lot.label}</strong>
                  <span className="order-link-meta">
                    {sourceName(lot.source_kind)} ·{" "}
                    {lot.supplier?.name ?? t("purchaseContext.supplierUnknown")}
                  </span>
                  {lot.order_id && (
                    <span className="order-link-status">
                      {t("purchaseContext.alreadyLinkedToAnOrder")}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="order-link-footer">
        <div className="order-link-pagination">
          {hasPagination && offset > 0 && (
            <button
              type="button"
              onClick={() => {
                setOffset((value) => Math.max(0, value - 50));
              }}
            >
              {t("purchaseContext.previousSeedChoices")}
            </button>
          )}
          {hasPagination && offset + current.items.length < current.total && (
            <button
              type="button"
              onClick={() => {
                setOffset((value) => value + 50);
              }}
            >
              {t("purchaseContext.nextSeedChoices")}
            </button>
          )}
        </div>
        <button type="button" className="button--secondary" onClick={onCancel}>
          {t("purchaseContext.cancel")}
        </button>
      </div>
    </TaskDialog>
  );
}
