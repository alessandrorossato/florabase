import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEventHandler,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { ActionButton } from "../components/Action";
import {
  DirectoryCard,
  DirectoryPage,
  DirectoryRecordActions,
  DirectoryRecordContent,
  DirectoryRecords,
  DirectoryRow,
  DirectoryTrigger,
  DirectoryViewSwitcher,
  DirectoryWorkspace,
} from "../components/DirectoryPage";
import { useDirectoryPresentation } from "../components/directoryPresentation";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  Breadcrumbs,
  CollectionCard,
  DetailHeader,
  DetailPage,
  DetailTabs,
  WorkspaceIntro,
  DetailLoading,
  SpecimenLabel,
  SpecimenPlate,
} from "../components/CollectionUI";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { EditWorkspace } from "../components/EditWorkspace";
import { FieldLabel } from "../components/FieldLabel";
import { DirectorySearch } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import {
  closeCollectionPage,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useEditRoute } from "../components/useEditRoute";
import { RecordVisual } from "../photos/RecordVisual";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { PartialDate } from "../seed-lots/api";
import { listSuppliers, type SupplierListResponse } from "../suppliers/api";

import { LinkExistingSeedLot } from "./PurchaseContext";
import {
  deleteOrder,
  getOrder,
  listOrders,
  orderDate,
  orderError,
  orderPrice,
  orderTitle,
  saveOrder,
  type Order,
  type OrderCreate,
  type OrderDetail,
  type OrderPage,
} from "./api";
import "./orders.css";
import { getT } from "../i18n";
import { ordersCatalog } from "../i18n/catalogs/orders";
const t = getT(ordersCatalog);

type OrderRecord = Order | OrderDetail;
type OrderTab = "overview" | "seed-lots";

const orderPage = {
  eyebrow: t("orderScreen.sourcing"),
  title: t("orderScreen.orders"),
  directory: true,
  titleId: "orders-title",
  description: t("orderScreen.trackPurchaseTransactionsAndThe"),
};

const lifecycleLabels: Record<string, string> = {
  active: t("orderScreen.active"),
  exhausted: t("orderScreen.exhausted"),
  discarded: t("orderScreen.discarded"),
  lost: t("orderScreen.lost"),
  transferred: t("orderScreen.transferred"),
  completed: t("orderScreen.completed"),
  dead: t("orderScreen.dead"),
  reversed: t("orderScreen.reversed"),
  reintegrated: t("orderScreen.reintegrated"),
};

interface OrderFormValues {
  supplier: string;
  orderedOn: PartialDate | null;
  reference: string;
  price: string;
  currency: string;
  notes: string;
}

function orderFormValues(initial?: OrderRecord): OrderFormValues {
  return {
    supplier: initial?.supplier_id ?? "",
    orderedOn: initial?.ordered_on ?? null,
    reference: initial?.order_reference ?? "",
    price: initial?.total_price ?? "",
    currency: initial?.currency ?? "",
    notes: initial?.notes ?? "",
  };
}

function orderPayload(values: OrderFormValues): OrderCreate {
  return {
    supplier_id: values.supplier || null,
    ordered_on: values.orderedOn,
    order_reference: values.reference || null,
    total_price: values.price.trim() || null,
    currency: values.currency || null,
    notes: values.notes || null,
  };
}

function seedLotTitle(lot: {
  label: string | null;
  botanical_identity: { display_label: string };
}): string {
  return lot.label ?? lot.botanical_identity.display_label;
}

function OrderForm({
  initial,
  suppliers,
  pending,
  error,
  errorRef,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  initial?: OrderRecord;
  suppliers: SupplierListResponse[];
  pending: boolean;
  error: string;
  errorRef: RefObject<HTMLDivElement | null>;
  onSave: (payload: OrderCreate) => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [values, setValues] = useState<OrderFormValues>(() =>
    orderFormValues(initial),
  );
  const baseline = useRef(JSON.stringify(orderFormValues(initial)));
  const hasPrice = Boolean(values.price.trim());
  const hasCurrency = Boolean(values.currency);
  const supplierChoices = useMemo(() => {
    const choices = suppliers.map((supplier) => ({
      id: supplier.id,
      label: supplier.name,
      retired: Boolean(supplier.retired_at),
      inactiveLabel: t("orderScreen.retired"),
    }));
    if (
      initial?.supplier_id &&
      !choices.some(({ id }) => id === initial.supplier_id)
    )
      choices.push({
        id: initial.supplier_id,
        label: initial.supplier?.name ?? t("orderScreen.unavailableSupplier"),
        retired: true,
        inactiveLabel: t("orderScreen.unavailable"),
      });
    return choices;
  }, [initial, suppliers]);

  function change(patch: Partial<OrderFormValues>) {
    const next = { ...values, ...patch };
    setValues(next);
    onDirtyChange(JSON.stringify(next) !== baseline.current);
  }

  function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (pending) return;
    onSave(orderPayload(values));
  }

  return (
    <form className="order-form collection-form" onSubmit={submit}>
      <header className="order-form__header">
        <p className="eyebrow">
          {initial
            ? t("orderScreen.purchaseTransaction")
            : t("orderScreen.newPurchaseTransaction")}
        </p>
        <h3>
          {initial ? t("orderScreen.editOrder") : t("orderScreen.newOrder")}
        </h3>
        <p>{t("orderScreen.recordTheTransactionFirstPhysical")}</p>
      </header>
      {error && (
        <div
          className="notice notice--error"
          ref={errorRef}
          role="alert"
          tabIndex={-1}
        >
          {error}
        </div>
      )}
      <div className="order-form__grid">
        <section className="order-form__column" aria-labelledby="order-context">
          <h4 id="order-context">{t("orderScreen.orderContext")}</h4>
          <ReferencePicker
            label={t("orderScreen.supplier")}
            choices={supplierChoices}
            value={values.supplier}
            onChange={(supplier) => {
              change({ supplier });
            }}
            disabled={pending}
            placeholder={t("orderScreen.noSupplierSelected")}
            openOnFocus={false}
          />
          <PartialDateField
            id="order-date"
            label={t("orderScreen.orderDate")}
            value={values.orderedOn}
            disabled={pending}
            showHelp={false}
            hidePrecisionLabel
            onChange={(orderedOn) => {
              change({ orderedOn });
            }}
          />
          <div className="field">
            <label htmlFor="order-reference">
              {t("orderScreen.orderReference")}
            </label>
            <input
              id="order-reference"
              name="reference"
              maxLength={255}
              disabled={pending}
              value={values.reference}
              onChange={(event) => {
                change({ reference: event.currentTarget.value });
              }}
            />
          </div>
        </section>
        <section
          className="order-form__column"
          aria-labelledby="order-transaction-fields"
        >
          <h4 id="order-transaction-fields">
            {t("orderScreen.transactionAndNotes")}
          </h4>
          <div className="order-form__pair">
            <div className="field">
              <FieldLabel htmlFor="order-price" required={hasCurrency}>
                {t("orderScreen.totalPrice")}
              </FieldLabel>
              <input
                id="order-price"
                aria-required={hasCurrency || undefined}
                aria-describedby="order-price-help"
                name="price"
                type="text"
                inputMode="decimal"
                pattern="[0-9]{1,24}(\.[0-9]{1,24})?"
                disabled={pending}
                value={values.price}
                onChange={(event) => {
                  change({ price: event.currentTarget.value });
                }}
              />
            </div>
            <div className="field">
              <FieldLabel htmlFor="order-currency" required={hasPrice}>
                {t("orderScreen.currency")}
              </FieldLabel>
              <input
                id="order-currency"
                aria-required={hasPrice || undefined}
                aria-describedby="order-price-help"
                name="currency"
                maxLength={3}
                pattern="[A-Z]{3}"
                placeholder={"EUR"}
                disabled={pending}
                value={values.currency}
                onChange={(event) => {
                  change({ currency: event.currentTarget.value });
                }}
              />
            </div>
          </div>
          <p id="order-price-help" className="field-help">
            {t("orderScreen.exactAmountAndThreeLetter")}
          </p>
          <div className="field">
            <label htmlFor="order-notes">{t("orderScreen.notes")}</label>
            <textarea
              id="order-notes"
              name="notes"
              maxLength={20000}
              rows={3}
              disabled={pending}
              value={values.notes}
              onChange={(event) => {
                change({ notes: event.currentTarget.value });
              }}
            />
          </div>
        </section>
      </div>
      <div className="order-form__footer">
        <button
          className="button--secondary"
          type="button"
          disabled={pending}
          onClick={onCancel}
        >
          {t("orderScreen.cancel")}
        </button>
        <button type="submit" disabled={pending}>
          {pending
            ? t("orderScreen.saving")
            : initial
              ? t("orderScreen.saveChanges")
              : t("orderScreen.createOrder")}
        </button>
      </div>
    </form>
  );
}

function OrderDetailView({
  order,
  initialTab,
  headingRef,
  onEdit,
  onLink,
  onDelete,
  onLotOffset,
}: {
  order: OrderDetail;
  initialTab?: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEdit: MouseEventHandler<HTMLButtonElement>;
  onLink: () => void;
  onDelete: () => void;
  onLotOffset: (offset: number) => void;
}) {
  const [tab, setTab] = useState<OrderTab>(
    initialTab === "seed-lots" ? "seed-lots" : "overview",
  );
  const hasLinkedLots = order.seed_lots_total > 0;
  const lotOffset = order.seed_lots_offset;

  function selectTab(next: OrderTab) {
    setTab(next);
    window.history.replaceState(null, "", `#/orders/${order.id}?tab=${next}`);
  }

  return (
    <DetailPage
      aria-label={t("orderScreen.orderDetail")}
      className="order-detail collection-detail"
    >
      <Breadcrumbs
        items={[
          { label: t("orderScreen.sourcing"), href: "#/dashboard" },
          { label: t("orderScreen.orders"), href: "#/orders" },
          { label: orderTitle(order) },
        ]}
      />
      <DetailHeader
        label={
          <SpecimenLabel
            kind={t("orderScreen.order")}
            name={t("orderScreen.currentOrderState")}
            rows={[
              {
                label: t("orderScreen.orderDate"),
                value: orderDate(order.ordered_on),
              },
              { label: t("orderScreen.totalPrice"), value: orderPrice(order) },
              {
                label: t("orderScreen.physicalSeedLots"),
                value: order.seed_lots_total,
              },
            ]}
            note={
              <p className="field-help">
                {t("orderScreen.theTotalTransactionPriceIs")}
              </p>
            }
          />
        }
        headingRef={headingRef}
        plate={
          <SpecimenPlate>
            <RecordVisual kind="order" label={orderTitle(order)} photo={null} />
          </SpecimenPlate>
        }
        eyebrow={t("orderScreen.purchaseOrder")}
        title={orderTitle(order)}
        secondary={
          order.supplier ? (
            <a href={`#/suppliers/${order.supplier.id}`}>
              {order.supplier.name}
            </a>
          ) : (
            <span>{t("orderScreen.supplierUnknown")}</span>
          )
        }
        status={
          <span className="order-count">
            {t("orderScreen.physicalSeed", {
              seed_lots_total: String(order.seed_lots_total),
              value: t("orderScreen.lots", { count: order.seed_lots_total }),
            })}
          </span>
        }
        primaryActions={
          <>
            <a
              className="button-link"
              href={`#/seeds?action=create&order=${order.id}`}
            >
              {t("orderScreen.addSeedLot")}
            </a>
            <button
              className="button--secondary"
              type="button"
              onClick={onLink}
            >
              {t("orderScreen.linkExistingSeedLot")}
            </button>
          </>
        }
        editLabel={t("orderScreen.editOrder")}
        onEdit={onEdit}
      />
      <DetailTabs
        tabs={[
          { id: "overview", label: t("orderScreen.overview") },
          {
            id: "seed-lots",
            label: t("orderScreen.seedLots", {
              seed_lots_total: String(order.seed_lots_total),
            }),
          },
        ]}
        selected={tab}
        onSelect={selectTab}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel order-overview collection-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <section
            className="order-fact-group"
            aria-labelledby="order-transaction-title"
          >
            <h4 id="order-transaction-title">
              {t("orderScreen.transactionDetails")}
            </h4>
            <dl>
              <div>
                <dt>{t("orderScreen.reference")}</dt>
                <dd>{order.order_reference ?? t("orderScreen.notRecorded")}</dd>
              </div>
              <div>
                <dt>{t("orderScreen.notes")}</dt>
                <dd className="preserve-lines">
                  {order.notes ?? t("orderScreen.noNotesRecorded")}
                </dd>
              </div>
            </dl>
            <p className="field-help">
              {t("orderScreen.supplierIsOptionalTheOrder")}
            </p>
          </section>
          <section
            className="order-fact-group"
            aria-labelledby="order-lots-summary-title"
          >
            <h4 id="order-lots-summary-title">
              {t("orderScreen.physicalSeedLots")}
            </h4>
            <p>
              {hasLinkedLots
                ? t("orderScreen.distinctLotsRemainIndependentEach", {
                    count: order.seed_lots_total,
                  })
                : t("orderScreen.noPhysicalSeedLotsAre")}
            </p>
            {hasLinkedLots && (
              <p>
                <button
                  className="button--quiet"
                  type="button"
                  onClick={() => {
                    selectTab("seed-lots");
                  }}
                >
                  {t("orderScreen.viewPhysicalSeedLots")}
                </button>
              </p>
            )}
            <p className="field-help">
              {t("orderScreen.unlinkInSeedlotEditThat")}
            </p>
          </section>
          <section
            className="order-fact-group order-overview-wide order-danger"
            aria-labelledby="order-delete-title"
          >
            <h4 id="order-delete-title">{t("orderScreen.removeThisOrder")}</h4>
            <p>
              {hasLinkedLots
                ? t("orderScreen.unlinkEveryPhysicalSeedLot")
                : t("orderScreen.thisRemovesThePurchaseTransaction")}
            </p>
            <button
              className="button--secondary order-danger__button"
              type="button"
              disabled={hasLinkedLots}
              aria-describedby="order-delete-help"
              onClick={onDelete}
            >
              {t("orderScreen.deleteOrder")}
            </button>
            <p id="order-delete-help" className="field-help">
              {hasLinkedLots
                ? t("orderScreen.linkedSeedLotsRetainThis")
                : t("orderScreen.onlyOrdersWithoutLinkedSeed")}
            </p>
          </section>
        </div>
      )}
      {tab === "seed-lots" && (
        <div
          id="panel-seed-lots"
          className="detail-tab-panel order-seed-lots"
          role="tabpanel"
          aria-labelledby="tab-seed-lots"
        >
          <section
            className="order-fact-group"
            aria-labelledby="order-lots-title"
          >
            <h4 id="order-lots-title">
              {t("orderScreen.physicalSeedLotsSeedLotsTotal", {
                seed_lots_total: String(order.seed_lots_total),
              })}
            </h4>
            <p className="field-help">
              {t("orderScreen.eachLotRemainsIndependentLink")}
            </p>
            {order.seed_lots_total === 0 ? (
              <DetailEmptyState>
                {t("orderScreen.noSeedLotsLinkedYet")}
              </DetailEmptyState>
            ) : (
              <>
                <div className="card-grid">
                  {order.seed_lots.map((lot) => (
                    <CollectionCard
                      key={lot.id}
                      eyebrow={t("orderScreen.seedlot")}
                      title={seedLotTitle(lot)}
                      href={`#/seeds/${lot.id}`}
                    >
                      <p>
                        <a href={`#/identities/${lot.botanical_identity.id}`}>
                          {seedLotTitle(lot) ===
                          lot.botanical_identity.display_label
                            ? t("orderScreen.viewBotanicalIdentity")
                            : lot.botanical_identity.display_label}
                        </a>
                      </p>
                      <p>
                        {lot.acquisition_date
                          ? t("orderScreen.acquiredOn", {
                              date: orderDate(lot.acquisition_date),
                            })
                          : t("orderScreen.acquisitionDateUnknown")}{" "}
                        · {lifecycleLabels[lot.lifecycle] ?? lot.lifecycle}
                      </p>
                    </CollectionCard>
                  ))}
                </div>
                <div className="actions">
                  {lotOffset > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onLotOffset(
                          Math.max(0, lotOffset - order.seed_lots_limit),
                        );
                      }}
                    >
                      {t("orderScreen.previousSeedLots")}
                    </button>
                  )}
                  {lotOffset + order.seed_lots.length <
                    order.seed_lots_total && (
                    <button
                      type="button"
                      onClick={() => {
                        onLotOffset(lotOffset + order.seed_lots_limit);
                      }}
                    >
                      {t("orderScreen.nextSeedLots")}
                    </button>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </DetailPage>
  );
}

export function OrderScreen({
  initialId,
  initialTab,
  startCreating = false,
}: {
  initialId?: string;
  initialTab?: string;
  startCreating?: boolean;
} = {}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const presentation = useDirectoryPresentation("orders");
  const selectedTrigger = useRef<HTMLButtonElement | null>(null);
  const directoryList = useRef<HTMLUListElement | null>(null);
  const DirectoryItem =
    presentation.view === "gallery" ? DirectoryCard : DirectoryRow;

  const [offset, setOffset] = useState(0);
  const [pageSize, setPageSize] = useState("20");
  const [lotOffsetState, setLotOffsetState] = useState({
    id: initialId ?? "",
    offset: 0,
  });
  const [storedPage, setStoredPage] = useState<OrderPage | null>(null);
  const [storedDetail, setStoredDetail] = useState<OrderDetail | null>(null);
  const [pageLoadedKey, setPageLoadedKey] = useState("");
  const [detailLoadedKey, setDetailLoadedKey] = useState("");
  const [storedPageError, setStoredPageError] = useState("");
  const [pageErrorKey, setPageErrorKey] = useState("");
  const [storedDetailError, setStoredDetailError] = useState("");
  const [detailErrorKey, setDetailErrorKey] = useState("");
  const [suppliers, setSuppliers] = useState<SupplierListResponse[] | null>(
    null,
  );
  const [suppliersError, setSuppliersError] = useState("");
  const [supplierAttempt, setSupplierAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialId ?? null,
  );
  const [target, setTarget] = useState<OrderRecord | null>(null);
  const [editing, setEditing] = useState(false);
  const [formOpen, setFormOpen] = useState(startCreating);
  const [formDirty, setFormDirty] = useState(false);
  const [formError, setFormError] = useState("");
  const [savePending, setSavePending] = useState(false);
  const [success, setSuccess] = useState("");
  const [linking, setLinking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const view = useDirectoryView("orders", () => {
    setOffset(0);
  });
  const lotOffset =
    lotOffsetState.id === (initialId ?? "") ? lotOffsetState.offset : 0;
  const pageRequestKey = `${view.state.q}:${view.state.supplier_id}:${view.state.sort}:${String(
    offset,
  )}:${pageSize}:${String(attempt)}`;
  const detailRequestKey = `${initialId ?? ""}:${String(lotOffset)}:${String(
    attempt,
  )}`;
  const page = pageLoadedKey === pageRequestKey ? storedPage : null;
  const detail =
    initialId && detailLoadedKey === detailRequestKey ? storedDetail : null;
  const pageError = pageErrorKey === pageRequestKey ? storedPageError : "";
  const detailError =
    initialId && detailErrorKey === detailRequestKey ? storedDetailError : "";
  const setLotOffset = (offset: number) => {
    setLotOffsetState({ id: initialId ?? "", offset });
  };
  const detailFeedback = useRef<HTMLDivElement>(null);
  const formFeedback = useRef<HTMLDivElement>(null);
  const deleteFeedback = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const directEditHandled = useRef(false);
  const restoreDirectoryEdit = useRef(false);
  const restoreDetailHeading = useRef(false);
  const previousCreateRoute = useRef(startCreating);

  const edit = useEditRoute({
    routeIsEdit: initialTab === "edit",
    canDismiss: () => {
      if (savePending) return false;
      return (
        !formDirty ||
        window.confirm(t("orderScreen.discardUnsavedOrderChanges"))
      );
    },
    onDismiss: () => {
      setEditing(false);
      setTarget(null);
      setFormDirty(false);
      setFormError("");
      if (!edit.modal && initialId) {
        restoreDetailHeading.current = true;
        setRecordRoute(`#/orders/${initialId}`, true);
      }
    },
  });

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listSuppliers(capability, controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        setSuppliers(items);
        setSuppliersError("");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setSuppliersError(t("orderScreen.florabaseCouldNotLoadSuppliers"));
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, supplierAttempt]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const limit = pageSize === "all" ? 100 : Number(pageSize);
    void listOrders(
      view.state.q,
      view.state.supplier_id,
      offset,
      capability,
      controller.signal,
      limit,
      view.state.sort,
    )
      .then(async (firstPage) => {
        if (controller.signal.aborted || pageSize !== "all") return firstPage;
        const pages = Math.ceil(firstPage.total / limit);
        const remainder = await Promise.all(
          Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
            listOrders(
              view.state.q,
              view.state.supplier_id,
              (index + 1) * limit,
              capability,
              controller.signal,
              limit,
              view.state.sort,
            ),
          ),
        );
        return {
          ...firstPage,
          items: [
            ...firstPage.items,
            ...remainder.flatMap((page) => page.items),
          ],
        };
      })
      .then((item) => {
        if (controller.signal.aborted) return;
        setStoredPage(item);
        setStoredPageError("");
        setPageLoadedKey(pageRequestKey);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setStoredPageError(t("orderScreen.florabaseCouldNotLoadOrders"));
        setPageErrorKey(pageRequestKey);
        setPageLoadedKey(pageRequestKey);
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    attempt,
    offset,
    pageSize,
    pageRequestKey,
    view.state.q,
    view.state.supplier_id,
    view.state.sort,
  ]);

  useEffect(() => {
    if (!initialId || !authorized) return;
    const controller = new AbortController();
    void getOrder(initialId, lotOffset, capability, controller.signal)
      .then((item) => {
        if (controller.signal.aborted) return;
        setStoredDetail(item);
        setStoredDetailError("");
        setDetailLoadedKey(detailRequestKey);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) {
          sessionExpired();
          return;
        }
        setStoredDetailError(
          error instanceof ApiError && error.status === 404
            ? t("orderScreen.orderNotFound")
            : t("orderScreen.florabaseCouldNotLoadThis"),
        );
        setDetailErrorKey(detailRequestKey);
        setDetailLoadedKey(detailRequestKey);
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    attempt,
    detailRequestKey,
    initialId,
    lotOffset,
  ]);

  useEffect(() => {
    if (startCreating === previousCreateRoute.current) return;
    previousCreateRoute.current = startCreating;
    const timeout = window.setTimeout(() => {
      if (startCreating) {
        setEditing(false);
        setTarget(null);
        setFormOpen(true);
        setFormDirty(false);
        setFormError("");
        return;
      }
      setFormOpen(false);
      setFormDirty(false);
      setFormError("");
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [startCreating]);

  useEffect(() => {
    if (initialTab !== "edit") {
      directEditHandled.current = false;
      return;
    }
    if (edit.modal) {
      directEditHandled.current = true;
      return;
    }
    if (directEditHandled.current) return;
    const source =
      detail && detail.id === initialId
        ? detail
        : (page?.items.find(({ id }) => id === initialId) ?? null);
    if (!source) return;
    directEditHandled.current = true;
    const timeout = window.setTimeout(() => {
      setTarget(source);
      setFormDirty(false);
      setFormError("");
      setEditing(true);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [detail, edit.modal, initialId, initialTab, page]);

  // Browser Back out of a direct edit URL closes the inline fallback instead of
  // leaving an editor mounted under a non-edit route.
  useEffect(() => {
    if (initialTab === "edit" || edit.modal || !editing) return;
    const timeout = window.setTimeout(() => {
      setEditing(false);
      setTarget(null);
      setFormDirty(false);
      setFormError("");
      if (initialId) restoreDetailHeading.current = true;
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [edit.modal, editing, initialId, initialTab]);

  useCollectionPageReturnFocus(!initialId && !formOpen && !editing);

  useEffect(() => {
    if (formError) formFeedback.current?.focus();
  }, [formError]);

  useEffect(() => {
    if (detailError) detailFeedback.current?.focus();
  }, [detailError]);

  useEffect(() => {
    if (deleteError) deleteFeedback.current?.focus();
  }, [deleteError]);

  const visible = useMemo(() => page?.items ?? [], [page]);
  const selected = useMemo(() => {
    const inPage = visible.find(({ id }) => id === selectedId);
    if (inPage) return inPage;
    if (detail?.id === selectedId) return detail;
    return null;
  }, [detail, selectedId, visible]);
  useLayoutEffect(() => {
    const trigger = directoryList.current?.querySelector<HTMLButtonElement>(
      `[data-preview-id="${selectedId ?? ""}"] button`,
    );
    if (trigger) selectedTrigger.current = trigger;
  }, [presentation.view, selectedId]);
  const supplierChoices = useMemo(() => {
    const choices = (suppliers ?? []).map((supplier) => ({
      id: supplier.id,
      label: supplier.name,
      retired: Boolean(supplier.retired_at),
      inactiveLabel: t("orderScreen.retired"),
    }));
    if (
      view.state.supplier_id &&
      !choices.some(({ id }) => id === view.state.supplier_id)
    )
      choices.push({
        id: view.state.supplier_id,
        label: t("orderScreen.unavailableSupplierSupplierId", {
          supplier_id: view.state.supplier_id,
        }),
        retired: true,
        inactiveLabel: t("orderScreen.unavailable"),
      });
    return choices;
  }, [suppliers, view.state.supplier_id]);
  const activeSupplierName =
    suppliers?.find(({ id }) => id === view.state.supplier_id)?.name ??
    t("orderScreen.unavailableSupplierSupplierId", {
      supplier_id: view.state.supplier_id,
    });

  // A saved edit refreshes the detail, so move focus to the record heading
  // instead of the detached Edit button from the replaced render.
  useEffect(() => {
    if (!restoreDetailHeading.current || !detail || editing || edit.modal)
      return;
    restoreDetailHeading.current = false;
    const frame = requestAnimationFrame(() => {
      detailHeading.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [detail, edit.modal, editing]);

  // A directory editor returns focus to its persistent direct Edit action.
  useEffect(() => {
    if (
      initialId ||
      editing ||
      edit.modal ||
      !restoreDirectoryEdit.current ||
      !selected
    )
      return;
    restoreDirectoryEdit.current = false;
    const frame = requestAnimationFrame(() => {
      const trigger = editTrigger.current;
      trigger?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [edit.modal, editing, initialId, selected]);

  useRecordDetailFocus({
    recordKey: initialId ?? null,
    detailReady: Boolean(detail),
    directoryReady: Boolean(page),
    paused: editing || edit.modal || formOpen,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: "order-search",
  });

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrf = activeCsrfToken(auth.state);

  async function save(payload: OrderCreate) {
    if (savePending || !csrf) return;
    const existing = target;
    setSavePending(true);
    setFormError("");
    try {
      const result = await saveOrder(existing?.id, payload, csrf, capability);
      setFormOpen(false);
      setEditing(false);
      setTarget(null);
      setFormDirty(false);
      setSelectedId(result.id);
      setSuccess(
        existing
          ? t("orderScreen.orderUpdated")
          : t("orderScreen.orderCreated"),
      );
      if (existing && initialId && !restoreDirectoryEdit.current)
        restoreDetailHeading.current = true;
      setAttempt((value) => value + 1);
      if (existing) {
        if (edit.modal) edit.close(true);
        else if (initialId) setRecordRoute(`#/orders/${initialId}`, true);
      } else {
        closeCollectionPage("#/orders");
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else setFormError(orderError(error));
    } finally {
      setSavePending(false);
    }
  }

  async function remove() {
    if (!initialId || deletePending || !csrf) return;
    setDeletePending(true);
    setDeleteError("");
    try {
      await deleteOrder(initialId, csrf, capability);
      setDeleting(false);
      setSelectedId(null);
      setSuccess(t("orderScreen.orderDeleted"));
      setAttempt((value) => value + 1);
      if (window.location.hash !== "#/orders")
        window.location.hash = "#/orders";
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else setDeleteError(orderError(error));
    } finally {
      setDeletePending(false);
    }
  }

  function startCreate() {
    setEditing(false);
    setTarget(null);
    setFormOpen(true);
    setFormDirty(false);
    setFormError("");
    setSuccess("");
    openCollectionPage("#/orders?action=create");
  }

  function startEdit(record: OrderRecord, trigger: HTMLButtonElement | null) {
    setSelectedId(record.id);
    editTrigger.current = trigger;
    directEditHandled.current = true;
    restoreDirectoryEdit.current = !initialId;
    setFormOpen(false);
    setTarget(record);
    setEditing(true);
    setFormDirty(false);
    setFormError("");
    setSuccess("");
    edit.open(`#/orders/${record.id}?tab=edit`);
  }

  function requestCreateClose() {
    if (savePending) return;
    if (
      formDirty &&
      !window.confirm(t("orderScreen.discardUnsavedOrderChanges"))
    )
      return;
    setFormOpen(false);
    setFormDirty(false);
    setFormError("");
    closeCollectionPage("#/orders");
  }

  function requestEditClose() {
    if (savePending) return;
    if (
      formDirty &&
      !window.confirm(t("orderScreen.discardUnsavedOrderChanges"))
    )
      return;
    if (edit.modal) {
      edit.close(true);
      return;
    }
    setEditing(false);
    setTarget(null);
    setFormDirty(false);
    setFormError("");
    if (initialId) {
      restoreDetailHeading.current = true;
      setRecordRoute(`#/orders/${initialId}`, true);
    }
  }

  const editor = (initial?: OrderRecord) => (
    <EditWorkspace
      returnFocusTo={initial ? editTrigger : createTrigger}
      modal={initial ? edit.modal : true}
      title={initial ? t("orderScreen.editOrder") : t("orderScreen.newOrder")}
      onClose={initial ? requestEditClose : requestCreateClose}
    >
      <OrderForm
        key={initial?.id ?? "new"}
        initial={initial}
        suppliers={suppliers ?? []}
        pending={savePending}
        error={formError}
        errorRef={formFeedback}
        onSave={(payload) => {
          void save(payload);
        }}
        onCancel={initial ? requestEditClose : requestCreateClose}
        onDirtyChange={setFormDirty}
      />
    </EditWorkspace>
  );

  if (initialId)
    return (
      <section
        aria-labelledby="orders-title"
        className="workspace orders-workspace"
      >
        <div
          className="collection-context-page"
          inert={edit.modal || formOpen}
          aria-hidden={edit.modal || formOpen || undefined}
        >
          <WorkspaceIntro contextOnly {...orderPage} />
          {suppliersError && (
            <div className="notice notice--error" role="alert">
              <p>{suppliersError}</p>
              <button
                type="button"
                onClick={() => {
                  setSuppliers(null);
                  setSuppliersError("");
                  setSupplierAttempt((value) => value + 1);
                }}
              >
                {t("orderScreen.retrySuppliers")}
              </button>
            </div>
          )}
          {detailError ? (
            <div
              className="notice notice--error"
              role="alert"
              ref={detailFeedback}
              tabIndex={-1}
            >
              <p>{detailError}</p>
              <button
                type="button"
                onClick={() => {
                  setAttempt((value) => value + 1);
                }}
              >
                {t("orderScreen.retryOrder")}
              </button>
              <a href="#/orders">{t("orderScreen.returnToOrders")}</a>
            </div>
          ) : detail ? (
            editing && !edit.modal ? (
              editor(detail)
            ) : (
              <OrderDetailView
                key={detail.id}
                order={detail}
                initialTab={initialTab}
                headingRef={detailHeading}
                onEdit={(event) => {
                  startEdit(detail, event.currentTarget);
                }}
                onLink={() => {
                  setLinking(true);
                }}
                onDelete={() => {
                  setDeleteError("");
                  setDeleting(true);
                }}
                onLotOffset={setLotOffset}
              />
            )
          ) : (
            <DetailLoading
              eyebrow={t("orderScreen.purchaseOrder")}
              label={t("orderScreen.loadingOrder")}
              parents={[
                { label: t("orderScreen.sourcing"), href: "#/dashboard" },
                { label: t("orderScreen.orders"), href: "#/orders" },
              ]}
              className="order-detail"
            />
          )}
          <div aria-live="polite">
            {success && (
              <p className="notice notice--success" role="status">
                {success}
              </p>
            )}
          </div>
        </div>
        {edit.modal && editing && target && editor(target)}
        {formOpen && suppliers && editor()}
        {linking && detail && (
          <LinkExistingSeedLot
            orderId={detail.id}
            csrf={csrf}
            onCancel={() => {
              setLinking(false);
            }}
            onApplied={() => {
              setLinking(false);
              setAttempt((value) => value + 1);
              setSuccess(t("orderScreen.seedlotPurchaseContextLinked"));
            }}
          />
        )}
        {deleting && (
          <TaskDialog
            title={t("orderScreen.deleteOrder")}
            dismissOnBackdrop
            onClose={() => {
              if (!deletePending) setDeleting(false);
            }}
          >
            <h3>{t("orderScreen.deleteThisOrder")}</h3>
            <p>{t("orderScreen.thisRemovesTheTransactionPermanently")}</p>
            {deleteError && (
              <div
                className="notice notice--error"
                ref={deleteFeedback}
                role="alert"
                tabIndex={-1}
              >
                {deleteError}
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                disabled={deletePending}
                onClick={() => void remove()}
              >
                {deletePending
                  ? t("orderScreen.deleting")
                  : t("orderScreen.confirmDelete")}
              </button>
              <button
                className="button--secondary"
                type="button"
                disabled={deletePending}
                onClick={() => {
                  setDeleting(false);
                }}
              >
                {t("orderScreen.cancel")}
              </button>
            </div>
          </TaskDialog>
        )}
      </section>
    );

  return (
    <div className="workspace orders-workspace">
      <div
        className="collection-context-page"
        inert={formOpen || edit.modal}
        aria-hidden={formOpen || edit.modal || undefined}
      >
        <DirectoryPage
          titleId="orders-title"
          className="sourcing-directory"
          header={
            <WorkspaceIntro
              {...orderPage}
              tools={
                <DirectoryTools
                  onReset={() => {
                    view.update("supplier_id", "");
                    setOffset(0);
                  }}
                  name={t("orderScreen.orders")}
                  presentation={
                    <DirectoryViewSwitcher
                      value={presentation.view}
                      onChange={presentation.select}
                    />
                  }
                  search={
                    <DirectorySearch
                      hideLabel
                      id="order-search"
                      label={t("orderScreen.searchOrders")}
                      placeholder={t("orderScreen.referenceSupplierOrNotes")}
                      value={view.state.q}
                      onChange={(value) => {
                        view.update("q", value);
                        setOffset(0);
                      }}
                    />
                  }
                  sort={
                    <DirectorySortSelect
                      value={view.state.sort}
                      dateLabel={t("orderScreen.orderDateLowercase")}
                      onChange={(value: DirectorySort) => {
                        view.update("sort", value);
                        setOffset(0);
                      }}
                    />
                  }
                  savedViews={
                    <SavedViews
                      presentation="dialog"
                      surface="orders"
                      state={view.savedState}
                    />
                  }
                  actions={
                    <ActionButton
                      icon="add"
                      type="button"
                      ref={createTrigger}
                      data-collection-return="create"
                      disabled={!suppliers}
                      onClick={startCreate}
                    >
                      {t("orderScreen.newOrder")}
                    </ActionButton>
                  }
                  filters={
                    <div className="order-supplier-filter">
                      <ReferencePicker
                        label={t("orderScreen.supplier")}
                        choices={supplierChoices}
                        value={view.state.supplier_id}
                        onChange={(supplierId) => {
                          view.update("supplier_id", supplierId);
                          setOffset(0);
                        }}
                        disabled={!suppliers}
                        placeholder={t("orderScreen.allSuppliers")}
                        help={t("orderScreen.optionalNarrowTheDirectoryTo")}
                        openOnFocus={false}
                      />
                    </div>
                  }
                  activeFilters={
                    view.state.supplier_id
                      ? [
                          {
                            label: t("orderScreen.supplier"),
                            value: activeSupplierName,
                            onRemove: () => {
                              view.update("supplier_id", "");
                              setOffset(0);
                            },
                          },
                        ]
                      : []
                  }
                />
              }
            />
          }
          content={
            <>
              {suppliersError && (
                <div className="notice notice--error" role="alert">
                  <p>{suppliersError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setSuppliers(null);
                      setSuppliersError("");
                      setSupplierAttempt((value) => value + 1);
                    }}
                  >
                    {t("orderScreen.retrySuppliers")}
                  </button>
                </div>
              )}
              <DirectoryWorkspace>
                {page && (
                  <DirectoryResults
                    count={page.total}
                    total={page.total}
                    pagination={{
                      page:
                        pageSize === "all"
                          ? 0
                          : Math.floor(offset / page.limit),
                      pages:
                        pageSize === "all"
                          ? 1
                          : Math.max(1, Math.ceil(page.total / page.limit)),
                      size: pageSize,
                      from: page.items.length > 0 ? offset + 1 : 0,
                      to: offset + page.items.length,
                      setPage: (nextPage) => {
                        setOffset(nextPage * page.limit);
                      },
                      setSize: (nextSize) => {
                        setOffset(0);
                        setPageSize(nextSize);
                      },
                    }}
                  />
                )}
                <section
                  className="seed-master order-master"
                  aria-labelledby="order-directory-title"
                >
                  <h3 className="sr-only" id="order-directory-title">
                    {t("orderScreen.orderDirectory")}
                  </h3>

                  {!page && !pageError && (
                    <p aria-live="polite" className="notice">
                      {t("orderScreen.loadingOrders")}
                    </p>
                  )}
                  {pageError && (
                    <div className="notice notice--error" role="alert">
                      <p>{pageError}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setAttempt((value) => value + 1);
                        }}
                      >
                        {t("orderScreen.retryOrders")}
                      </button>
                    </div>
                  )}
                  {page?.total === 0 && (
                    <div className="empty-state">
                      <h3>{t("orderScreen.noOrdersFound")}</h3>
                      <p>
                        {view.state.q || view.state.supplier_id
                          ? t("orderScreen.tryAnotherSearchOrSupplier")
                          : t("orderScreen.recordAPurchaseThenAdd")}
                      </p>
                    </div>
                  )}
                  {page && page.total > 0 && page.items.length === 0 && (
                    <p className="notice" role="status">
                      {t("orderScreen.noOrdersOnThisPage")}
                    </p>
                  )}
                  {visible.length > 0 && (
                    <DirectoryRecords
                      view={presentation.view}
                      label={t("orderScreen.orders")}
                      listRef={directoryList}
                    >
                      {visible.map((order) => (
                        <DirectoryItem
                          key={order.id}
                          previewId={order.id}

                          onClick={(event) => {
                            if (
                              event.defaultPrevented ||
                              event.ctrlKey ||
                              event.metaKey ||
                              event.shiftKey ||
                              event.altKey
                            )
                              return;
                            const target = event.target;
                            if (
                              !(target instanceof Element) ||
                              target.closest(
                                ".ui-directory-record-actions, input, select, textarea, label",
                              )
                            )
                              return;
                            const trigger =
                              event.currentTarget.querySelector<HTMLButtonElement>(
                                ".sourcing-record-trigger",
                              );
                            if (!trigger) return;
                            event.preventDefault();
                            selectedTrigger.current = trigger;
                            setRecordRoute(`#/orders/${order.id}`);
                          }}
                        >
                          <DirectoryTrigger
                            className="sourcing-record-trigger"
                            aria-label={orderTitle(order)}
                          >
                            <DirectoryRecordContent
                              visual={
                                <RecordVisual
                                  kind="order"
                                  label={orderTitle(order)}
                                  photo={null}
                                  compact
                                  showSource={presentation.view === "gallery"}
                                />
                              }
                              name={
                                <>
                                  <>{orderTitle(order)}</>
                                </>
                              }
                              secondary={
                                <>
                                  {orderDate(order.ordered_on)} ·{" "}
                                  {order.supplier?.name ??
                                    t("orderScreen.supplierUnknown")}
                                </>
                              }
                              summary={
                                <>
                                  <strong>{orderPrice(order)}</strong>
                                  <small>
                                    {t("orderScreen.seed", {
                                      seed_lot_count: String(
                                        order.seed_lot_count,
                                      ),
                                      value: t("orderScreen.lots", {
                                        count: order.seed_lot_count,
                                      }),
                                    })}
                                  </small>
                                </>
                              }
                            />
                          </DirectoryTrigger>
                          <DirectoryRecordActions
                            label={orderTitle(order)}
                            onDetails={() => {
                              setRecordRoute(`#/orders/${order.id}`);
                            }}
                            onEdit={(trigger) => {
                              startEdit(order, trigger);
                            }}
                          />
                        </DirectoryItem>
                      ))}
                    </DirectoryRecords>
                  )}
                </section>
              </DirectoryWorkspace>
              <div aria-live="polite">
                {success && (
                  <p className="notice notice--success" role="status">
                    {success}
                  </p>
                )}
              </div>
            </>
          }
        />
      </div>
      {edit.modal && editing && target && editor(target)}
      {formOpen && suppliers && editor()}
    </div>
  );
}
