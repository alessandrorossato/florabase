import { ActionButton } from "../components/Action";
import { useEffect, useState, type ReactNode } from "react";
import { isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { Field } from "../components/form/Field";
import { OrderTransaction } from "./PurchaseContext";
import { getOrder, listOrders, orderDate, orderTitle, type Order } from "./api";
import { getT } from "../i18n";
import { ordersCatalog } from "../i18n/catalogs/orders";
const t = getT(ordersCatalog);

/** Bounded, searchable transaction selection in the normal SeedLot editor. */
export function OrderPicker({
  value,
  onChange,
  disabled,
  supplierId = "",
  refreshKey = "",
  independentFields,
  retainedKnowledge,
  reviewAction,
}: {
  value: string;
  onChange: (id: string) => void;
  disabled: boolean;
  supplierId?: string;
  refreshKey?: string;
  independentFields?: ReactNode;
  retainedKnowledge?: ReactNode;
  reviewAction?: ReactNode;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [allSuppliers, setAllSuppliers] = useState(false);
  const supplierFilter = allSuppliers ? "" : supplierId;
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [items, setItems] = useState<Order[]>([]);
  const [selected, setSelected] = useState<Order | null>(null);
  const [contextError, setContextError] = useState("");
  const [total, setTotal] = useState(0);
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${query}:${supplierFilter}:${String(offset)}:${String(attempt)}`;
  const loading = loadedKey !== requestKey;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    listOrders(query, supplierFilter, offset, capability, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems(page.items);
        setTotal(page.total);
        setLoadedKey(requestKey);
        setError(false);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (
          failure instanceof Error &&
          "status" in failure &&
          failure.status === 401
        )
          sessionExpired();
        else {
          setError(true);
          setLoadedKey(requestKey);
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    query,
    supplierFilter,
    offset,
    attempt,
    requestKey,
    authorized,
    capability,
    sessionExpired,
  ]);
  useEffect(() => {
    if (!value || !authorized) return;
    const controller = new AbortController();
    getOrder(value, 0, capability, controller.signal)
      .then((order) => {
        if (!controller.signal.aborted) {
          setSelected(order);
          setContextError("");
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (
          failure instanceof Error &&
          "status" in failure &&
          failure.status === 401
        )
          sessionExpired();
        else {
          setSelected(null);
          setContextError(value);
        }
      });
    return () => {
      controller.abort();
    };
  }, [value, refreshKey, attempt, authorized, capability, sessionExpired]);
  const currentItems = loading ? [] : items;
  const choices =
    selected?.id === value &&
    !currentItems.some((item) => item.id === selected.id)
      ? [selected, ...currentItems]
      : currentItems;
  return (
    <fieldset
      className={`form-section${independentFields ? " acquisition-order" : ""}`}
    >
      <legend>{t("orderPicker.purchaseOrder")}</legend>
      {!independentFields && (
        <p className="field-help">
          {t("orderPicker.linkingOpensAReviewBefore")}
        </p>
      )}
      <div className="order-picker__search-row">
        <div className="field">
          <label htmlFor="seed-order-search">
            {t("orderPicker.findAnOrder")}
          </label>
          <input
            id="seed-order-search"
            type="search"
            maxLength={200}
            placeholder={t("orderPicker.referenceSupplierOrNotes")}
            value={query}
            disabled={disabled}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setOffset(0);
            }}
          />
        </div>
        <Field name="order_id" id="seed-order" label={t("orderPicker.order")}>
          {(control) => (
            <select
              {...control}
              value={value}
              disabled={disabled}
              onChange={(event) => {
                onChange(event.currentTarget.value);
              }}
            >
              <option value="">{t("orderPicker.noOrder")}</option>
              {value && !choices.some((item) => item.id === value) && (
                <option value={value}>
                  {t("orderPicker.linkedOrder", { value })}
                </option>
              )}
              {choices.map((item) => (
                <option value={item.id} key={item.id}>
                  {orderTitle(item)} · {orderDate(item.ordered_on)} ·{" "}
                  {item.supplier?.name ?? t("orderPicker.supplierUnknown")}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {error && (
        <div role="alert">
          {t("orderPicker.couldNotLoadOrders")}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("orderPicker.retryOrderChoices")}
          </button>
        </div>
      )}
      {selected?.id === value && !independentFields && (
        <OrderTransaction order={selected} />
      )}
      {value &&
        selected?.id !== value &&
        (contextError === value ? (
          <div role="alert">
            {t("orderPicker.couldNotLoadOrderTransaction")}{" "}
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setAttempt((current) => current + 1);
              }}
            >
              {t("orderPicker.retryTransactionInformation")}
            </button>
          </div>
        ) : (
          <p role="status">
            {t("orderPicker.loadingOrderTransactionInformation")}
          </p>
        ))}
      {loading && <p role="status">{t("orderPicker.loadingOrderChoices")}</p>}
      <div className="actions order-picker__actions">
        {supplierId && (
          <label className="checkbox-field">
            <input
              type="checkbox"
              aria-label={t("orderPicker.showAllSuppliersOrdersIncluding")}
              checked={allSuppliers}
              disabled={disabled}
              onChange={(event) => {
                setAllSuppliers(event.currentTarget.checked);
                setOffset(0);
              }}
            />
            <span>
              {independentFields
                ? t("orderPicker.allSuppliersOrders")
                : t("orderPicker.showAllSuppliersOrdersIncluding")}
            </span>
          </label>
        )}

        <a
          href="#/orders?action=create"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("orderPicker.createOrderNewTab")}
        </a>
        <ActionButton
          icon="refresh"
          variant="quiet"
          type="button"
          disabled={disabled || loading}
          onClick={() => {
            setAttempt((current) => current + 1);
          }}
        >
          {t("orderPicker.refreshOrderChoices")}
        </ActionButton>
        {offset > 0 && (
          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => {
              setOffset((value) => Math.max(0, value - 50));
            }}
          >
            {t("orderPicker.previousOrderChoices")}
          </button>
        )}
        {offset + items.length < total && (
          <button
            type="button"
            disabled={disabled || loading}
            onClick={() => {
              setOffset((value) => value + 50);
            }}
          >
            {t("orderPicker.nextOrderChoices")}
          </button>
        )}
      </div>
      {independentFields &&
        (!value ? (
          <div className="acquisition-independent">{independentFields}</div>
        ) : selected?.id === value ? (
          <section
            className="acquisition-linked"
            aria-label={t("orderPicker.orderTransactionInformation")}
          >
            <dl className="acquisition-transaction-facts">
              <div aria-label={t("orderPicker.supplierFromLinkedOrder")}>
                <dt>{t("orderPicker.supplier")}</dt>
                <dd>
                  {selected.supplier ? (
                    <a href={`#/suppliers/${selected.supplier.id}`}>
                      {selected.supplier.name}
                    </a>
                  ) : (
                    t("orderPicker.notRecorded")
                  )}
                </dd>
                <dd className="field-help">
                  {t("orderPicker.fromLinkedOrder")}
                </dd>
              </div>
              <div>
                <dt>{t("orderPicker.orderDate")}</dt>
                <dd>{orderDate(selected.ordered_on)}</dd>
                <dd className="field-help">
                  {t("orderPicker.fromLinkedOrder")}
                </dd>
              </div>
            </dl>
            {retainedKnowledge}
            <div className="acquisition-linked-actions">
              <a href={`#/orders/${selected.id}`}>{orderTitle(selected)}</a>
              {reviewAction}
              <p className="field-help">
                {t("orderPicker.unlinkKeepsRecordedLotFacts")}
              </p>
            </div>
          </section>
        ) : null)}
    </fieldset>
  );
}
