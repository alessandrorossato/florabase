import { WriteOnly } from "../components/WriteOnly";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { PageFrame } from "../components/PageFrame";
import { RecordNotFound } from "../components/RecordNotFound";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { ActionButton } from "../components/Action";
import {
  DirectoryCard,
  DirectoryPage,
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
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useAuth } from "../auth/context";
import { DetailLoading } from "../components/CollectionUI";
import {
  FactsList,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  replaceTabInHash,
  resolveTabAlias,
} from "../components/detail";
import { EmptyState, LifecycleStatus } from "../components/WorkspaceUI";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { EditWorkspace } from "../components/EditWorkspace";
import { Field } from "../components/form/Field";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { DirectorySearch } from "../components/ReferenceUI";
import {
  closeCollectionPage,
  isPlainLinkClick,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { componentsCatalog } from "../i18n/catalogs/components";
import { RecordVisual } from "../photos/RecordVisual";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { PartialDateField } from "../seed-lots/PartialDateField";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { PartialDate } from "../seed-lots/api";
import { listSuppliers, type SupplierListResponse } from "../suppliers/api";

import { LinkExistingSeedLot } from "./PurchaseContext";
import { useDefaultCurrency } from "./useDefaultCurrency";
import {
  deleteOrder,
  getOrder,
  listOrders,
  orderDate,
  orderError,
  orderErrorSpec,
  orderTitle,
  orderTotal,
  saveOrder,
  type Order,
  type OrderCreate,
  type OrderDetail,
  type OrderPage,
} from "./api";
import "./orders.css";
import { getT } from "../i18n";
import { formatMoney } from "../i18n/format";
import { ordersCatalog } from "../i18n/catalogs/orders";
const t = getT(ordersCatalog);
const tComponents = getT(componentsCatalog);

type OrderRecord = Order | OrderDetail;
type OrderTab = "overview" | "seed-lots" | "cuttings";

const orderPage = {
  eyebrow: t("orderScreen.collection"),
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
  shipping: string;
  currency: string;
  notes: string;
}

function orderFormValues(initial?: OrderRecord): OrderFormValues {
  return {
    supplier: initial?.supplier_id ?? "",
    orderedOn: initial?.ordered_on ?? null,
    reference: initial?.order_reference ?? "",
    price: initial?.total_price ?? "",
    shipping: initial?.shipping_cost ?? "",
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
    shipping_cost: values.shipping.trim() || null,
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

/** Previous and next page of the lots an Order links, only when they do not fit one page. */
function LotPager({
  offset,
  shown,
  limit,
  total,
  previousLabel,
  nextLabel,
  onOffset,
}: {
  offset: number;
  shown: number;
  limit: number;
  total: number;
  previousLabel: string;
  nextLabel: string;
  onOffset: (offset: number) => void;
}) {
  const more = offset + shown < total;
  if (offset === 0 && !more) return null;
  return (
    <div className="actions" style={{ marginTop: "var(--space-3)" }}>
      {offset > 0 && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            onOffset(Math.max(0, offset - limit));
          }}
        >
          {previousLabel}
        </button>
      )}
      {more && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            onOffset(offset + limit);
          }}
        >
          {nextLabel}
        </button>
      )}
    </div>
  );
}

function OrderForm({
  initial,
  suppliers,
  pending,
  errors,
  onErrors,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  initial?: OrderRecord;
  suppliers: SupplierListResponse[];
  pending: boolean;
  errors: FormError[];
  onErrors: (errors: FormError[]) => void;
  onSave: (payload: OrderCreate) => void;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [values, setValues] = useState<OrderFormValues>(() =>
    orderFormValues(initial),
  );
  const baseline = useRef(JSON.stringify(orderFormValues(initial)));
  const defaultCurrency = useDefaultCurrency(!initial);
  const [currencyChosen, setCurrencyChosen] = useState(Boolean(initial));
  const hasShipping = Boolean(values.shipping.trim());
  const hasAmount = Boolean(values.price.trim()) || hasShipping;
  // The default currency belongs to an amount: an Order without one is saved without currency.
  const currency =
    !currencyChosen && hasAmount ? defaultCurrency : values.currency;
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
    const own: FormError[] =
      currency && !/^[A-Z]{3}$/.test(currency)
        ? [{ field: "currency", message: t("orderScreen.currencyFormat") }]
        : [];
    const found = collectErrors(event.currentTarget, own);
    onErrors(found);
    if (!found.length) onSave(orderPayload({ ...values, currency }));
  }

  return (
    <FormLayout
      className="collection-form"
      errors={errors}
      pending={pending}
      onSubmit={submit}
      header={
        <>
          <p className="eyebrow">
            {initial
              ? t("orderScreen.purchaseTransaction")
              : t("orderScreen.newPurchaseTransaction")}
          </p>
          <h2>
            {initial ? t("orderScreen.editOrder") : t("orderScreen.newOrder")}
          </h2>
          <p>{t("orderScreen.recordTheTransactionFirstPhysical")}</p>
        </>
      }
      cancel={
        <button
          className="button--secondary"
          type="button"
          disabled={pending}
          onClick={onCancel}
        >
          {t("orderScreen.cancel")}
        </button>
      }
      submit={
        <button className="button--primary" type="submit" disabled={pending}>
          {pending
            ? t("orderScreen.saving")
            : initial
              ? t("orderScreen.saveChanges")
              : t("orderScreen.createOrder")}
        </button>
      }
    >
      <FormSection id="context" title={t("orderScreen.orderContext")}>
        <ReferencePicker
          fieldName="supplier_id"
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
        <Field name="order_reference" label={t("orderScreen.orderReference")}>
          {(control) => (
            <input
              {...control}
              maxLength={255}
              disabled={pending}
              value={values.reference}
              onChange={(event) => {
                change({ reference: event.currentTarget.value });
              }}
            />
          )}
        </Field>
        <PartialDateField
          id="order-date"
          fieldName="ordered_on"
          label={t("orderScreen.orderDate")}
          value={values.orderedOn}
          disabled={pending}
          showHelp={false}
          hidePrecisionLabel
          onChange={(orderedOn) => {
            change({ orderedOn });
          }}
        />
      </FormSection>
      <FormSection
        id="transaction"
        title={t("orderScreen.transactionAndNotes")}
        description={t("orderScreen.exactAmountAndThreeLetter")}
      >
        <Field
          name="total_price"
          label={t("orderScreen.goodsTotal")}
          help={t("orderScreen.goodsTotalHelp")}
          required={Boolean(currency) && !hasShipping}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              pattern="[0-9]{1,24}(\.[0-9]{1,24})?"
              disabled={pending}
              value={values.price}
              onChange={(event) => {
                change({ price: event.currentTarget.value });
              }}
            />
          )}
        </Field>
        <Field name="shipping_cost" label={t("orderScreen.shipping")}>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              pattern="[0-9]{1,24}(\.[0-9]{1,24})?"
              disabled={pending}
              value={values.shipping}
              onChange={(event) => {
                change({ shipping: event.currentTarget.value });
              }}
            />
          )}
        </Field>
        <Field
          name="currency"
          label={t("orderScreen.currency")}
          required={hasAmount}
        >
          {(control) => (
            <input
              {...control}
              maxLength={3}
              placeholder={defaultCurrency || "EUR"}
              disabled={pending}
              value={currency}
              onChange={(event) => {
                setCurrencyChosen(true);
                change({ currency: event.currentTarget.value });
              }}
            />
          )}
        </Field>
        <Field name="notes" label={t("orderScreen.notes")}>
          {(control) => (
            <textarea
              {...control}
              maxLength={20000}
              rows={3}
              disabled={pending}
              value={values.notes}
              onChange={(event) => {
                change({ notes: event.currentTarget.value });
              }}
            />
          )}
        </Field>
      </FormSection>
    </FormLayout>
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
  onCuttingsOffset,
}: {
  order: OrderDetail;
  initialTab?: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEdit: (trigger: HTMLButtonElement | null) => void;
  onLink: () => void;
  onDelete: () => void;
  onLotOffset: (offset: number) => void;
  onCuttingsOffset: (offset: number) => void;
}) {
  const orderTabs = ["overview", "seed-lots", "cuttings"] as const;
  const [tab, setTab] = useState<OrderTab>(() =>
    resolveTabAlias(initialTab, orderTabs, { lots: "seed-lots" }, "overview"),
  );
  const hasSeedLots = order.seed_lots_total > 0;
  const hasCuttings = order.vegetative_lots_total > 0;
  const hasLinkedLots = hasSeedLots || hasCuttings;
  const editMissing = (
    <NotRecordedInline
      onAction={() => {
        onEdit(null);
      }}
    />
  );

  const currency = order.currency ?? null;

  function selectTab(next: OrderTab) {
    setTab(next);
    replaceTabInHash(next, "overview");
  }

  return (
    <article
      aria-label={t("orderScreen.orderDetail")}
      className="collection-detail ui-detail-page order-detail record-detail-shell"
    >
      <RecordFrame
        breadcrumbs={[
          { label: t("orderScreen.collection"), href: "#/collection" },
          { label: t("orderScreen.orders"), href: "#/orders" },
          { label: orderTitle(order) },
        ]}
        kindLabel={t("orderScreen.purchaseOrder")}
        title={orderTitle(order)}
        headingRef={headingRef}
        subtitle={
          <span className="record-header__order-meta">
            {order.supplier ? (
              <a href={`#/suppliers/${order.supplier.id}`}>
                {order.supplier.name}
              </a>
            ) : (
              <span title={t("orderScreen.supplierIsOptionalTheOrder")}>
                {t("orderScreen.supplierUnknown")}
              </span>
            )}
            {" · "}
            <span>{orderDate(order.ordered_on)}</span>
            {" · "}
            <span title={t("orderScreen.theTotalTransactionPriceIs")}>
              {orderTotal(order)}
            </span>
          </span>
        }
        primaryAction={
          <a
            className="button-link button--primary"
            href={`#/seeds?action=create&order=${order.id}`}
          >
            {t("orderScreen.addSeedLot")}
          </a>
        }
        editLabel={t("orderScreen.editOrder")}
        onEdit={(trigger) => {
          onEdit(trigger);
        }}
        actions={[
          {
            id: "link",
            label: t("orderScreen.linkExistingSeedLot"),
            onSelect: onLink,
          },
        ]}
        deleteAction={{
          id: "delete",
          label: t("orderScreen.deleteOrder"),
          danger: true,
          disabled: hasLinkedLots,
          title: hasLinkedLots
            ? t("orderScreen.unlinkEveryPhysicalSeedLot")
            : t("orderScreen.onlyOrdersWithoutLinkedSeed"),
          onSelect: onDelete,
        }}

        tabs={[
          { id: "overview", label: t("orderScreen.overview") },
          {
            id: "seed-lots",
            label: t("orderScreen.seedLotsPlain"),
            count: order.seed_lots_total,
          },
          {
            id: "cuttings",
            label: t("orderScreen.cuttings"),
            count: order.vegetative_lots_total,
          },
        ]}
        activeTab={tab}
        onSelectTab={selectTab}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel order-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <FactsList
            headingId="order-transaction-title"
            rows={[
              {
                id: "reference",
                label: t("orderScreen.reference"),
                value: order.order_reference ?? editMissing,
              },
              {
                id: "goods",
                label: t("orderScreen.goods"),
                value:
                  order.total_price == null
                    ? editMissing
                    : formatMoney(order.total_price, currency),
              },
              {
                id: "shipping",
                label: t("orderScreen.shipping"),
                value:
                  order.shipping_cost == null
                    ? editMissing
                    : formatMoney(order.shipping_cost, currency),
              },
              {
                id: "total",
                label: t("orderScreen.orderTotal"),
                value:
                  order.total_price != null && order.shipping_cost != null
                    ? t("orderScreen.totalWithShipping", {
                        goods: formatMoney(order.total_price, currency),
                        shipping: formatMoney(order.shipping_cost, currency),
                        total: orderTotal(order),
                      })
                    : order.order_total == null
                      ? editMissing
                      : orderTotal(order),
              },
              {
                id: "lots",
                label: t("orderScreen.physicalSeedLots"),
                value: hasSeedLots ? (
                  <span title={t("orderScreen.unlinkInSeedlotEditThat")}>
                    {t("orderScreen.distinctLotsRemainIndependentEach", {
                      count: order.seed_lots_total,
                    })}{" "}
                    ·{" "}
                    <button
                      className="facts-list__inline-action"
                      type="button"
                      onClick={() => {
                        selectTab("seed-lots");
                      }}
                    >
                      {t("orderScreen.viewPhysicalSeedLots")}
                    </button>
                  </span>
                ) : (
                  <span>{t("orderScreen.noPhysicalSeedLotsAre")}</span>
                ),
              },
              ...(hasCuttings
                ? [
                    {
                      id: "cuttings",
                      label: t("orderScreen.cuttings"),
                      value: (
                        <span>
                          {t("orderScreen.cuttingsLotCount", {
                            count: order.vegetative_lots_total,
                          })}{" "}
                          ·{" "}
                          <button
                            className="facts-list__inline-action"
                            type="button"
                            onClick={() => {
                              selectTab("cuttings");
                            }}
                          >
                            {t("orderScreen.viewCuttings")}
                          </button>
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                id: "notes",
                label: t("orderScreen.notes"),
                value: order.notes ? (
                  <span className="preserve-lines">{order.notes}</span>
                ) : (
                  editMissing
                ),
              },
            ]}
          />
        </div>
      )}
      {tab === "seed-lots" && (
        <div
          id="panel-seed-lots"
          className="detail-tab-panel order-seed-lots"
          role="tabpanel"
          aria-labelledby="tab-seed-lots"
        >
          <section aria-labelledby="order-lots-title">
            <h2 id="order-lots-title" className="sr-only">
              {t("orderScreen.physicalSeedLotsSeedLotsTotal", {
                seed_lots_total: String(order.seed_lots_total),
              })}
            </h2>
            <RecordTable
              summary={t("orderScreen.physicalSeedLotsSeedLotsTotal", {
                seed_lots_total: String(order.seed_lots_total),
              })}
              emptyMessage={t("orderScreen.noSeedLotsLinkedYet")}
              rows={order.seed_lots}
              getStatus={(lot) => lot.lifecycle}
              columns={[
                {
                  id: "lot",
                  header: t("orderScreen.seedlot"),
                  render: (lot) => (
                    <a href={`#/seeds/${lot.id}`}>{seedLotTitle(lot)}</a>
                  ),
                },
                {
                  id: "identity",
                  header: t("orderScreen.botanicalIdentity"),
                  render: (lot) => (
                    <a href={`#/identities/${lot.botanical_identity.id}`}>
                      {seedLotTitle(lot) ===
                      lot.botanical_identity.display_label
                        ? t("orderScreen.viewBotanicalIdentity")
                        : lot.botanical_identity.display_label}
                    </a>
                  ),
                },
                {
                  id: "acquired",
                  header: t("orderScreen.acquired"),
                  render: (lot) =>
                    lot.acquisition_date
                      ? orderDate(lot.acquisition_date)
                      : t("orderScreen.acquisitionDateUnknown"),
                },
                {
                  id: "status",
                  header: t("orderScreen.status"),
                  render: (lot) => (
                    <LifecycleStatus state={lot.lifecycle}>
                      {lifecycleLabels[lot.lifecycle] ?? lot.lifecycle}
                    </LifecycleStatus>
                  ),
                },
              ]}
            />
            <LotPager
              offset={order.seed_lots_offset}
              shown={order.seed_lots.length}
              limit={order.seed_lots_limit}
              total={order.seed_lots_total}
              previousLabel={t("orderScreen.previousSeedLots")}
              nextLabel={t("orderScreen.nextSeedLots")}
              onOffset={onLotOffset}
            />
          </section>
        </div>
      )}
      {tab === "cuttings" && (
        <div
          id="panel-cuttings"
          className="detail-tab-panel order-cuttings"
          role="tabpanel"
          aria-labelledby="tab-cuttings"
        >
          <section aria-labelledby="order-cuttings-title">
            <h2 id="order-cuttings-title" className="sr-only">
              {t("orderScreen.cuttingsTotal", {
                total: String(order.vegetative_lots_total),
              })}
            </h2>
            <RecordTable
              summary={t("orderScreen.cuttingsTotal", {
                total: String(order.vegetative_lots_total),
              })}
              emptyMessage={t("orderScreen.noCuttingsLinkedYet")}
              rows={order.vegetative_lots}
              getStatus={(lot) => lot.lifecycle}
              columns={[
                {
                  id: "lot",
                  header: t("orderScreen.cuttingsLot"),
                  render: (lot) => (
                    <a href={`#/cuttings/lots/${lot.id}`}>
                      {seedLotTitle(lot)}
                    </a>
                  ),
                },
                {
                  id: "identity",
                  header: t("orderScreen.botanicalIdentity"),
                  render: (lot) => (
                    <a href={`#/identities/${lot.botanical_identity.id}`}>
                      {seedLotTitle(lot) ===
                      lot.botanical_identity.display_label
                        ? t("orderScreen.viewBotanicalIdentity")
                        : lot.botanical_identity.display_label}
                    </a>
                  ),
                },
                {
                  id: "taken",
                  header: t("orderScreen.taken"),
                  render: (lot) => orderDate(lot.taken_on),
                },
                {
                  id: "status",
                  header: t("orderScreen.status"),
                  render: (lot) => (
                    <LifecycleStatus state={lot.lifecycle}>
                      {lifecycleLabels[lot.lifecycle] ?? lot.lifecycle}
                    </LifecycleStatus>
                  ),
                },
              ]}
            />
            <LotPager
              offset={order.vegetative_lots_offset}
              shown={order.vegetative_lots.length}
              limit={order.vegetative_lots_limit}
              total={order.vegetative_lots_total}
              previousLabel={t("orderScreen.previousCuttings")}
              nextLabel={t("orderScreen.nextCuttings")}
              onOffset={onCuttingsOffset}
            />
          </section>
        </div>
      )}
    </article>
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
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const directoryList = useRef<HTMLUListElement | null>(null);
  const DirectoryItem =
    presentation.view === "gallery" ? DirectoryCard : DirectoryRow;

  const [offset, setOffset] = useState(0);
  const [pageSize, setPageSize] = useState("20");
  const [lotOffsetState, setLotOffsetState] = useState({
    id: initialId ?? "",
    offset: 0,
    cuttings: 0,
  });
  const [storedPage, setStoredPage] = useState<OrderPage | null>(null);
  const [storedDetail, setStoredDetail] = useState<OrderDetail | null>(null);
  const [pageLoadedKey, setPageLoadedKey] = useState("");
  const [detailLoadedKey, setDetailLoadedKey] = useState("");
  const [storedPageError, setStoredPageError] = useState("");
  const [pageErrorKey, setPageErrorKey] = useState("");
  const [storedDetailError, setStoredDetailError] = useState("");
  const [detailErrorKey, setDetailErrorKey] = useState("");
  // `attempt` is not part of the request keys: a re-read keeps the shown value while it runs.
  const [pageFailures, setPageFailures] = useState(0);
  const [detailFailures, setDetailFailures] = useState(0);
  /** The request key of a routed Order that answered 404 (deleted, or a stale link). */
  const [detailMissingKey, setDetailMissingKey] = useState("");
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
  const [formErrors, setFormErrors] = useState<FormError[]>([]);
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
  const cuttingsOffset =
    lotOffsetState.id === (initialId ?? "") ? lotOffsetState.cuttings : 0;
  const pageRequestKey = `${view.state.q}:${view.state.supplier_id}:${view.state.sort}:${String(
    offset,
  )}:${pageSize}`;
  const detailRequestKey = `${initialId ?? ""}:${String(lotOffset)}:${String(cuttingsOffset)}`;
  const page = pageLoadedKey === pageRequestKey ? storedPage : null;
  const detail =
    initialId && detailLoadedKey === detailRequestKey ? storedDetail : null;
  const pageError = pageErrorKey === pageRequestKey ? storedPageError : "";
  const detailError =
    initialId && detailErrorKey === detailRequestKey ? storedDetailError : "";
  const setLotOffset = (offset: number) => {
    setLotOffsetState({
      id: initialId ?? "",
      offset,
      cuttings: cuttingsOffset,
    });
  };
  const setCuttingsOffset = (cuttings: number) => {
    setLotOffsetState({ id: initialId ?? "", offset: lotOffset, cuttings });
  };
  const detailFeedback = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const directEditHandled = useRef(false);
  const restoreDirectoryEdit = useRef(false);
  const restoreDetailHeading = useRef(false);
  const previousCreateRoute = useRef(startCreating);

  const unsavedGuard = useUnsavedChangesGuard({
    title: t("orderScreen.discardUnsavedOrderChanges"),
  });
  const isEditOpen = editing && Boolean(target);
  const edit = useEditRoute({
    routeIsEdit: isEditOpen || initialTab === "edit",
    canClose: () => !savePending,
    isDirty: () => formDirty,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
      setTarget(null);
      setFormDirty(false);
      setFormErrors([]);
      // A contextual edit returns focus to its Edit trigger (TaskDialog); only a
      // direct edit URL, with no trigger, falls back to the detail heading.
      if (initialId && !editTrigger.current?.isConnected)
        restoreDetailHeading.current = true;
    },
    detailHash: initialId ? `#/orders/${initialId}` : undefined,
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
        setPageFailures((value) => value + 1);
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
    void getOrder(
      initialId,
      lotOffset,
      capability,
      controller.signal,
      cuttingsOffset,
    )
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
        if (error instanceof ApiError && error.status === 404) {
          setDetailMissingKey(detailRequestKey);
          setStoredDetailError("");
        } else setStoredDetailError(t("orderScreen.florabaseCouldNotLoadThis"));
        setDetailErrorKey(detailRequestKey);
        setDetailFailures((value) => value + 1);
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
    cuttingsOffset,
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
        setFormErrors([]);
        return;
      }
      setFormOpen(false);
      setFormDirty(false);
      setFormErrors([]);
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
      setFormErrors([]);
      setEditing(true);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [detail, initialId, initialTab, page]);

  // Browser Back out of a direct edit URL closes the dialog instead of
  // leaving an editor mounted under a non-edit route.
  useEffect(() => {
    if (initialTab === "edit" || !editing) return;
    const timeout = window.setTimeout(() => {
      setEditing(false);
      setTarget(null);
      setFormDirty(false);
      setFormErrors([]);
      if (initialId && !editTrigger.current?.isConnected)
        restoreDetailHeading.current = true;
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [editing, initialId, initialTab]);

  useCollectionPageReturnFocus(!initialId && !formOpen && !editing);

  useEffect(() => {
    if (detailError) detailFeedback.current?.focus();
  }, [detailError]);

  const visible = useMemo(() => page?.items ?? [], [page]);
  const selected = useMemo(() => {
    const inPage = visible.find(({ id }) => id === selectedId);
    if (inPage) return inPage;
    if (detail?.id === selectedId) return detail;
    return null;
  }, [detail, selectedId, visible]);
  useLayoutEffect(() => {
    const trigger = directoryList.current?.querySelector<HTMLElement>(
      `[data-preview-id="${selectedId ?? ""}"] .sourcing-record-trigger`,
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
    if (!restoreDetailHeading.current || !detail || editing) return;
    restoreDetailHeading.current = false;
    const frame = requestAnimationFrame(() => {
      detailHeading.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [detail, editing]);

  // A directory editor returns focus to its persistent direct Edit action.
  useEffect(() => {
    if (initialId || editing || !restoreDirectoryEdit.current || !selected)
      return;
    restoreDirectoryEdit.current = false;
    const frame = requestAnimationFrame(() => {
      const trigger = editTrigger.current;
      trigger?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [editing, initialId, selected]);

  useRecordDetailFocus({
    recordKey: initialId ?? null,
    detailReady: Boolean(detail),
    directoryReady: Boolean(page),
    paused: editing || formOpen,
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
    setFormErrors([]);
    try {
      const result = await saveOrder(existing?.id, payload, csrf, capability);
      setFormOpen(false);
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
        edit.close(true);
      } else {
        setEditing(false);
        setTarget(null);
        setFormDirty(false);
        closeCollectionPage("#/orders");
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else setFormErrors(formErrorsFrom(error, orderErrorSpec));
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
      if (isExpectedAuthCancellation(error) || isDemoReadOnlyError(error))
        return;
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
    setFormErrors([]);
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
    setFormErrors([]);
    setSuccess("");
    edit.open(`#/orders/${record.id}?tab=edit`);
  }

  function requestCreateClose() {
    if (savePending) return;
    unsavedGuard.confirm(formDirty, () => {
      setFormOpen(false);
      setFormDirty(false);
      setFormErrors([]);
      closeCollectionPage("#/orders");
    });
  }

  function requestEditClose() {
    edit.close();
  }

  const editor = (initial?: OrderRecord) => (
    <EditWorkspace
      returnFocusTo={initial ? editTrigger : createTrigger}
      title={initial ? t("orderScreen.editOrder") : t("orderScreen.newOrder")}
      onClose={initial ? requestEditClose : requestCreateClose}
    >
      <OrderForm
        key={initial?.id ?? "new"}
        initial={initial}
        suppliers={suppliers ?? []}
        pending={savePending}
        errors={formErrors}
        onErrors={setFormErrors}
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
          inert={isEditOpen || formOpen}
          aria-hidden={isEditOpen || formOpen || undefined}
        >
          <span className="sr-only" id={orderPage.titleId}>
            {orderPage.title}
          </span>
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
          {initialId && detailMissingKey === detailRequestKey ? (
            <RecordNotFound
              kind="order"
              directoryHref="#/orders"
              directoryLabel={t("orderScreen.orders")}
              headingRef={detailHeading}
            />
          ) : detailError && !detail ? (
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
            <>
              {detailError && (
                <StaleNotice
                  failures={detailFailures}
                  onRetry={() => {
                    setAttempt((value) => value + 1);
                  }}
                />
              )}
              <OrderDetailView
                key={detail.id}
                order={detail}
                initialTab={initialTab}
                headingRef={detailHeading}
                onEdit={(trigger) => {
                  startEdit(detail, trigger);
                }}
                onLink={() => {
                  setLinking(true);
                }}
                onDelete={() => {
                  setDeleteError("");
                  setDeleting(true);
                }}
                onLotOffset={setLotOffset}
                onCuttingsOffset={setCuttingsOffset}
              />
            </>
          ) : (
            <DetailLoading
              eyebrow={t("orderScreen.purchaseOrder")}
              label={t("orderScreen.loadingOrder")}
              parents={[
                { label: t("orderScreen.collection"), href: "#/collection" },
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
        {isEditOpen && target && editor(target)}
        {formOpen && suppliers && editor()}
        {unsavedGuard.dialog}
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
          <ConfirmDialog
            title={t("orderScreen.deleteOrder")}
            heading={t("orderScreen.deleteThisOrder")}
            description={t("orderScreen.thisRemovesTheTransactionPermanently")}
            confirmLabel={t("orderScreen.confirmDelete")}
            pendingLabel={t("orderScreen.deleting")}
            cancelLabel={t("orderScreen.cancel")}
            pending={deletePending}
            error={deleteError || null}
            onConfirm={() => {
              void remove();
            }}
            onClose={() => {
              setDeleting(false);
            }}
          />
        )}
      </section>
    );

  const hasQuery = Boolean(view.state.q.trim());
  const hasSupplier = Boolean(view.state.supplier_id);
  const isFiltered = hasQuery || hasSupplier;
  const clearSearch = () => {
    view.replace({
      ...view.state,
      q: "",
    });
    setOffset(0);
  };
  const clearAll = () => {
    view.replace({
      ...view.state,
      q: "",
      supplier_id: "",
    });
    setOffset(0);
  };

  return (
    <div className="workspace orders-workspace">
      <div
        className="collection-context-page"
        inert={formOpen || isEditOpen}
        aria-hidden={formOpen || isEditOpen || undefined}
      >
        <DirectoryPage
          titleId="orders-title"
          className="sourcing-directory"
          header={
            <PageFrame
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
                    <SavedViews surface="orders" state={view.savedState} />
                  }
                  actions={
                    <WriteOnly>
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
                    </WriteOnly>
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
                {page && pageError && (
                  <StaleNotice
                    failures={pageFailures}
                    onRetry={() => {
                      setAttempt((value) => value + 1);
                    }}
                  />
                )}
                {page && page.total > 0 && (
                  <DirectoryResults
                    count={page.total}
                    total={isFiltered ? undefined : page.total}
                    hideTotal={isFiltered}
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
                {page?.total === 0 && isFiltered && (
                  <p
                    className="directory-results"
                    role="status"
                    aria-label={t("orderScreen.zeroMatches")}
                  >
                    {t("orderScreen.zeroMatches")}
                  </p>
                )}
                <section
                  className="seed-master order-master"
                  aria-labelledby="order-directory-title"
                >
                  <h3 className="sr-only" id="order-directory-title">
                    {t("orderScreen.orderDirectory")}
                  </h3>

                  {!page && !pageError && (
                    <LoadingRegion label={t("orderScreen.loadingOrders")}>
                      <DirectorySkeleton view={presentation.view} />
                    </LoadingRegion>
                  )}
                  {pageError && !page && (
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
                  {page?.total === 0 &&
                    (hasQuery && hasSupplier ? (
                      <div className="ui-state ui-state--empty">
                        <h3>{t("orderScreen.noOrdersFound")}</h3>
                        <p>{t("orderScreen.tryAnotherSearchOrSupplier")}</p>
                        <div className="ui-state__actions">
                          <button
                            type="button"
                            className="button--secondary"
                            onClick={clearSearch}
                          >
                            {t("orderScreen.clearSearch")}
                          </button>
                          <button
                            type="button"
                            className="button--quiet"
                            onClick={clearAll}
                          >
                            {tComponents("workspaceUI.clearSearchAndFilters")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <EmptyState
                        action={
                          hasQuery
                            ? {
                                label: t("orderScreen.clearSearch"),
                                onClick: clearSearch,
                              }
                            : hasSupplier
                              ? {
                                  label: tComponents(
                                    "directoryTools.resetFilters",
                                  ),
                                  onClick: clearAll,
                                }
                              : {
                                  label: t("orderScreen.addFirstOrder"),
                                  writes: true,
                                  variant: "primary",
                                  onClick: () => {
                                    startCreate();
                                  },
                                }
                        }
                        title={
                          isFiltered
                            ? t("orderScreen.noOrdersFound")
                            : t("orderScreen.noOrdersYet")
                        }
                      >
                        {isFiltered
                          ? t("orderScreen.tryAnotherSearchOrSupplier")
                          : t("orderScreen.recordAPurchaseThenAdd")}
                      </EmptyState>
                    ))}
                  {page && page.total > 0 && page.items.length === 0 && (
                    <p className="notice" role="status">
                      {t("orderScreen.noOrdersOnThisPage")}
                    </p>
                  )}
                  {visible.length > 0 && (
                    <DirectoryRecords
                      view={presentation.view}
                      label={t("orderScreen.orders")}
                      noPhotos
                      listRef={directoryList}
                    >
                      {visible.map((order) => (
                        <DirectoryItem key={order.id} previewId={order.id}>
                          <DirectoryTrigger
                            href={`#/orders/${order.id}`}
                            aria-label={orderTitle(order)}
                            className="sourcing-record-trigger"
                            onClick={(event) => {
                              if (!isPlainLinkClick(event)) return;
                              event.preventDefault();
                              selectedTrigger.current = event.currentTarget;
                              setRecordRoute(`#/orders/${order.id}`);
                            }}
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
                                  <strong>{orderTotal(order)}</strong>
                                  <small>
                                    {[
                                      t("orderScreen.seed", {
                                        seed_lot_count: order.seed_lot_count,
                                      }),
                                      order.vegetative_lot_count > 0 &&
                                        t("orderScreen.cuttingsLotCount", {
                                          count: order.vegetative_lot_count,
                                        }),
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </small>
                                </>
                              }
                            />
                          </DirectoryTrigger>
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
      {isEditOpen && target && editor(target)}
      {formOpen && suppliers && editor()}
      {unsavedGuard.dialog}
    </div>
  );
}
