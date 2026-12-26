import { WriteOnly } from "../components/WriteOnly";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { keepAfterFailedRead } from "../components/async/asyncState";
import { RecordFrame } from "../components/detail";
import { PageFrame } from "../components/PageFrame";
import { RecordNotFound } from "../components/RecordNotFound";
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
import "../components/collection-directory.css";
import "../components/collection-page.css";
import "../components/collection-visual.css";
import { DetailEmptyState } from "../components/DetailEmptyState";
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
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import { EditWorkspace } from "../components/EditWorkspace";
import { Field } from "../components/form/Field";
import { FormLayout, FormSection } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import {
  EmptyState,
  LifecycleStatus,
  StatusBadge,
} from "../components/WorkspaceUI";
import { componentsCatalog } from "../i18n/catalogs/components";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import "./supplier-refinement.css";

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
  DetailContext,
  DetailLoading,
} from "../components/CollectionUI";
import {
  closeCollectionPage,
  isPlainLinkClick,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { DirectorySearch } from "../components/ReferenceUI";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { PhotosSection } from "../photos/PhotosSection";
import { RecordVisual } from "../photos/RecordVisual";
import {
  listGeographicPlaces,
  type GeographicPlaceResponse,
} from "../geographic-places/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  setSupplierRetired,
  supplierErrorSpec,
  updateSupplier,
  type SupplierCreate,
  type SupplierDetailResponse,
  type SupplierListResponse,
  type SupplierResponse,
  type SupplierUpdate,
} from "./api";
import { getT } from "../i18n";
import { suppliersCatalog } from "../i18n/catalogs/suppliers";
const t = getT(suppliersCatalog);
const tComponents = getT(componentsCatalog);

type DirectoryState =
  | { status: "loading" }
  | { status: "ready"; suppliers: SupplierListResponse[]; failures?: number }
  | { status: "error" };
type DetailState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; supplier: SupplierDetailResponse; failures?: number }
  | { status: "error"; id: string; notFound?: boolean };
const detailLoading: DetailState = { status: "loading" };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; errors: FormError[] };

interface SupplierFormState {
  name: string;
  kind: SupplierCreate["kind"];
  website: string;
  email: string;
  phone: string;
  geographic_place_id: string;
  notes: string;
}

type SupplierRecord = SupplierResponse | SupplierDetailResponse;

const supplierPage = {
  eyebrow: t("supplierScreen.collection"),
  title: t("supplierScreen.suppliers"),
  directory: true,
  titleId: "suppliers-title",
  description: t("supplierScreen.manageTheSourcesFromWhich"),
};

const kindLabels: Record<SupplierResponse["kind"], string> = {
  seller: t("supplierScreen.seller"),
  nursery: t("supplierScreen.nursery"),
  supermarket: t("supplierScreen.supermarket"),
  person: t("supplierScreen.person"),
  exchange: t("supplierScreen.exchange"),
  other: t("supplierScreen.other"),
};

const lifecycleLabels: Record<string, string> = {
  active: t("supplierScreen.active"),
  exhausted: t("supplierScreen.exhausted"),
  discarded: t("supplierScreen.discarded"),
  lost: t("supplierScreen.lost"),
  transferred: t("supplierScreen.transferred"),
  completed: t("supplierScreen.completed"),
  dead: t("supplierScreen.dead"),
  reversed: t("supplierScreen.reversed"),
  reintegrated: t("supplierScreen.reintegrated"),
};

function dateLabel(
  date: {
    precision: string;
    year: number;
    month?: number | null;
    day?: number | null;
  } | null,
): string {
  if (!date) return t("supplierScreen.dateNotRecorded");
  const year = String(date.year).padStart(4, "0");
  if (date.precision === "year") return year;
  const month = String(date.month).padStart(2, "0");
  if (date.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(date.day).padStart(2, "0")}`;
}

function recordTitle(record: {
  label: string | null;
  botanical_identity: { display_label: string };
}): string {
  return record.label ?? record.botanical_identity.display_label;
}

function blankSupplierForm(): SupplierFormState {
  return {
    name: "",
    kind: "seller",
    website: "",
    email: "",
    phone: "",
    geographic_place_id: "",
    notes: "",
  };
}

function supplierFormFrom(supplier: SupplierRecord): SupplierFormState {
  return {
    name: supplier.name,
    kind: supplier.kind,
    website: supplier.website ?? "",
    email: supplier.email ?? "",
    phone: supplier.phone ?? "",
    geographic_place_id: supplier.geographic_place_id ?? "",
    notes: supplier.notes ?? "",
  };
}

function supplierPayloadFrom(
  form: SupplierFormState,
  includeEmptyPlace = false,
): SupplierCreate {
  return {
    name: form.name,
    kind: form.kind,
    ...(form.website ? { website: form.website } : {}),
    ...(form.email ? { email: form.email } : {}),
    ...(form.phone ? { phone: form.phone } : {}),
    ...(form.geographic_place_id
      ? { geographic_place_id: form.geographic_place_id }
      : includeEmptyPlace
        ? { geographic_place_id: null }
        : {}),
    ...(form.notes ? { notes: form.notes } : {}),
  };
}

function SupplierEssentialsFields({
  form,
  disabled,
  onChange,
}: {
  form: SupplierFormState;
  disabled: boolean;
  onChange: (patch: Partial<SupplierFormState>) => void;
}) {
  return (
    <>
      <Field
        name="name"
        id="supplier-name"
        label={t("supplierScreen.name")}
        required
      >
        {(control) => (
          <input
            {...control}
            maxLength={255}
            disabled={disabled}
            value={form.name}
            onChange={(event) => {
              onChange({ name: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field
        name="kind"
        id="supplier-kind"
        label={t("supplierScreen.kind")}
        required
      >
        {(control) => (
          <select
            {...control}
            disabled={disabled}
            value={form.kind}
            onChange={(event) => {
              onChange({
                kind: event.currentTarget.value as SupplierFormState["kind"],
              });
            }}
          >
            {Object.entries(kindLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
    </>
  );
}

function SupplierContactFields({
  form,
  places,
  disabled,
  onChange,
}: {
  form: SupplierFormState;
  places: GeographicPlaceResponse[];
  disabled: boolean;
  onChange: (patch: Partial<SupplierFormState>) => void;
}) {
  return (
    <>
      <ReferencePicker
        fieldName="geographic_place_id"
        id="supplier-geographic-place"
        label={t("supplierScreen.geographicPlace")}
        placeholder={t("supplierScreen.geographicPlacePlaceholder")}
        value={form.geographic_place_id}
        disabled={disabled}
        choices={places.map((place) => ({
          id: place.id,
          label: place.display_path,
          retired: Boolean(place.retired_at),
        }))}
        onChange={(id) => {
          onChange({ geographic_place_id: id });
        }}
      />
      <Field
        name="website"
        id="supplier-website"
        label={t("supplierScreen.website")}
      >
        {(control) => (
          <input
            {...control}
            type="url"
            maxLength={2048}
            disabled={disabled}
            value={form.website}
            onChange={(event) => {
              onChange({ website: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="email" id="supplier-email" label={t("supplierScreen.email")}>
        {(control) => (
          <input
            {...control}
            type="email"
            maxLength={320}
            disabled={disabled}
            value={form.email}
            onChange={(event) => {
              onChange({ email: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="phone" id="supplier-phone" label={t("supplierScreen.phone")}>
        {(control) => (
          <input
            {...control}
            type="tel"
            maxLength={120}
            disabled={disabled}
            value={form.phone}
            onChange={(event) => {
              onChange({ phone: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="notes" id="supplier-notes" label={t("supplierScreen.notes")}>
        {(control) => (
          <textarea
            {...control}
            maxLength={20000}
            rows={4}
            disabled={disabled}
            value={form.notes}
            onChange={(event) => {
              onChange({ notes: event.currentTarget.value });
            }}
          />
        )}
      </Field>
    </>
  );
}

function SupplierDetail({
  supplier,
  csrfToken,
  initialTab,
  headingRef,
  onEdit,
  onLifecycle,
}: {
  supplier: SupplierDetailResponse;
  csrfToken: string;
  initialTab?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onEdit: MouseEventHandler<HTMLButtonElement>;
  onLifecycle: (
    action: () => Promise<SupplierResponse>,
    success: (value: SupplierResponse) => string,
  ) => void;
}) {
  const { capability } = useAuth();
  const tabOf = (value?: string) =>
    value && ["overview", "photos", "material"].includes(value)
      ? value
      : "overview";
  const [tab, setTab] = useState(() => tabOf(initialTab));
  // Follow later route changes on the same mounted record (a link or Record sheet action to
  // ?tab=lineage while this record is open); useState only reads the first value. Edit
  // routes are handled by the edit workspace and leave the selected section alone.
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab !== "edit") setTab(tabOf(initialTab));
  }
  const [primaryPhoto, setPrimaryPhoto] = useState(supplier.primary_photo);
  const counts = supplier.usage_counts;
  const linkedTotal = counts.direct_records_total;
  const hasContact = Boolean(
    supplier.website ?? supplier.email ?? supplier.phone,
  );
  return (
    <article
      aria-label={t("supplierScreen.supplierDetail")}
      className="collection-detail ui-detail-page supplier-detail record-detail-shell"
    >
      <RecordFrame
        breadcrumbs={[
          { label: t("supplierScreen.collection"), href: "#/collection" },
          { label: t("supplierScreen.suppliers"), href: "#/suppliers" },
          { label: supplier.name },
        ]}
        headingRef={headingRef}
        kindLabel={t("supplierScreen.supplier")}
        title={supplier.name}
        subtitle={<span>{kindLabels[supplier.kind]}</span>}
        thumbnail={
          <RecordVisual
            kind="supplier"
            label={supplier.name}
            photo={primaryPhoto ?? null}
          />
        }
        status={
          <LifecycleStatus state={supplier.retired_at ? "retired" : "active"}>
            {supplier.retired_at
              ? t("supplierScreen.retired")
              : t("supplierScreen.active")}
          </LifecycleStatus>
        }
        editLabel={t("supplierScreen.editSupplier")}
        onEdit={(trigger) => {
          onEdit({
            currentTarget: trigger,
          } as React.MouseEvent<HTMLButtonElement>);
        }}
        actions={[
          {
            id: "lifecycle",
            label: supplier.retired_at
              ? t("supplierScreen.reactivateSupplier")
              : t("supplierScreen.retireSupplier"),
            onSelect: () => {
              onLifecycle(
                () =>
                  setSupplierRetired(
                    supplier.id,
                    !supplier.retired_at,
                    csrfToken,
                    capability,
                  ),
                (value) =>
                  value.retired_at
                    ? t("supplierScreen.wasRetiredHistoricalLinksAre", {
                        name: value.name,
                      })
                    : t("supplierScreen.wasReactivated", {
                        name: value.name,
                      }),
              );
            },
          },
        ]}
        stats={[
          {
            id: "direct-records",
            label: t("supplierScreen.directRecords"),
            value: String(counts.direct_records_total),
            onClick: () => {
              setTab("material");
              window.history.replaceState(
                null,
                "",
                `#/suppliers/${supplier.id}?tab=material`,
              );
            },
          },
        ]}
        tabs={[
          { id: "overview", label: t("supplierScreen.overview") },
          { id: "photos", label: t("supplierScreen.photos") },
          {
            id: "material",
            label: t("supplierScreen.linkedMaterial", {
              linkedTotal: String(linkedTotal),
            }),
          },
        ]}
        activeTab={tab}
        syncHash={false}
        onSelectTab={(next) => {
          setTab(next);
          window.history.replaceState(
            null,
            "",
            `#/suppliers/${supplier.id}?tab=${next}`,
          );
        }}
      />
      {supplier.retired_at && (
        <p className="record-empty">
          {t("supplierScreen.thisSupplierIsRetiredExisting")}
        </p>
      )}
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel overview-grid supplier-overview collection-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <section
            className="supplier-fact-group"
            aria-labelledby="supplier-about-title"
          >
            <h4 id="supplier-about-title">
              {t("supplierScreen.aboutThisSupplier")}
            </h4>
            <dl>
              <div>
                <dt>{t("supplierScreen.kind")}</dt>
                <dd>{kindLabels[supplier.kind]}</dd>
              </div>
              {supplier.website && (
                <div>
                  <dt>{t("supplierScreen.website")}</dt>
                  <dd>
                    <a href={supplier.website} target="_blank" rel="noreferrer">
                      {t("supplierScreen.visitSupplierWebsite")}
                    </a>
                  </dd>
                </div>
              )}
              {supplier.email && (
                <div>
                  <dt>{t("supplierScreen.email")}</dt>
                  <dd>
                    <a href={`mailto:${supplier.email}`}>{supplier.email}</a>
                  </dd>
                </div>
              )}
              {supplier.phone && (
                <div>
                  <dt>{t("supplierScreen.phone")}</dt>
                  <dd>{supplier.phone}</dd>
                </div>
              )}
              {supplier.geographic_place_path && (
                <div>
                  <dt>{t("supplierScreen.geographicPlace")}</dt>
                  <dd>{supplier.geographic_place_path}</dd>
                </div>
              )}
              {supplier.notes && (
                <div>
                  <dt>{t("supplierScreen.notes")}</dt>
                  <dd className="preserve-lines">{supplier.notes}</dd>
                </div>
              )}
            </dl>
            {!hasContact && !supplier.notes && (
              <p className="record-empty">
                {t("supplierScreen.noContactDetailsRecorded")}
              </p>
            )}
          </section>
          <section
            className="supplier-fact-group"
            aria-labelledby="supplier-orders-title"
          >
            <h4 id="supplier-orders-title">{t("supplierScreen.orders")}</h4>
            <p>{t("supplierScreen.purchaseTransactionsRecordedForThis")}</p>
            <p>
              <a href={`#/orders?supplier_id=${supplier.id}`}>
                {t("supplierScreen.viewOrdersForThisSupplier")}
              </a>
            </p>
          </section>
          <section
            className="supplier-fact-group supplier-overview-wide"
            aria-labelledby="recent-acquisitions-title"
          >
            <h4 id="recent-acquisitions-title">
              {t("supplierScreen.recentAcquisitions")}
            </h4>
            {supplier.recent_acquisitions.length === 0 ? (
              <DetailEmptyState>
                {t("supplierScreen.noDirectlyLinkedAcquisitionsHave")}
              </DetailEmptyState>
            ) : (
              <div className="card-grid">
                {supplier.recent_acquisitions.map((record) => {
                  const route =
                    record.record_type === "seed_lot"
                      ? "seeds"
                      : record.record_type === "plant"
                        ? "plants"
                        : "plant-groups";
                  return (
                    <CollectionCard
                      key={`${record.record_type}:${record.id}`}
                      eyebrow={
                        record.record_type === "seed_lot"
                          ? t("supplierScreen.seedlot")
                          : record.record_type === "plant"
                            ? t("supplierScreen.plant")
                            : t("supplierScreen.plantGroup")
                      }
                      title={recordTitle(record)}
                      href={`#/${route}/${record.id}`}
                    >
                      <p>
                        <a
                          href={`#/identities/${record.botanical_identity.id}`}
                        >
                          {recordTitle(record) ===
                          record.botanical_identity.display_label
                            ? t("supplierScreen.viewBotanicalIdentity")
                            : record.botanical_identity.display_label}
                        </a>
                      </p>
                      <p>
                        {t("supplierScreen.acquired", {
                          dateLabel: dateLabel(record.acquired_on),
                          value:
                            lifecycleLabels[record.lifecycle] ??
                            record.lifecycle,
                        })}
                      </p>
                    </CollectionCard>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
      {tab === "photos" && (
        <div
          id="panel-photos"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-photos"
        >
          <PhotosSection
            key={supplier.id}
            presentation="compact"
            target="supplier"
            targetId={supplier.id}
            targetLabel={supplier.name}
            primaryPhoto={primaryPhoto ?? null}
            onPrimaryChanged={setPrimaryPhoto}
          />
        </div>
      )}
      {tab === "material" && (
        <div
          id="panel-material"
          className="detail-tab-panel supplier-material"
          role="tabpanel"
          aria-labelledby="tab-material"
        >
          <section
            className="supplier-fact-group"
            aria-labelledby="supplier-seed-lots-title"
          >
            <h4 id="supplier-seed-lots-title">
              {t("supplierScreen.seedLots", {
                length: String(supplier.seed_lots.length),
              })}
            </h4>
            {supplier.seed_lots.length === 0 ? (
              <DetailEmptyState>
                {t("supplierScreen.noSeedLotsDirectlyReference")}
              </DetailEmptyState>
            ) : (
              <div className="card-grid">
                {supplier.seed_lots.map((record) => (
                  <CollectionCard
                    key={record.id}
                    eyebrow={t("supplierScreen.seedlot")}
                    title={recordTitle(record)}
                    href={`#/seeds/${record.id}`}
                  >
                    <p>
                      <a href={`#/identities/${record.botanical_identity.id}`}>
                        {recordTitle(record) ===
                        record.botanical_identity.display_label
                          ? t("supplierScreen.viewBotanicalIdentity")
                          : record.botanical_identity.display_label}
                      </a>
                    </p>
                    <p>
                      {t("supplierScreen.acquired", {
                        dateLabel: dateLabel(record.acquisition_date),
                        value: lifecycleLabels[record.lifecycle],
                      })}
                    </p>
                  </CollectionCard>
                ))}
              </div>
            )}
          </section>
          <section
            className="supplier-fact-group"
            aria-labelledby="supplier-plants-title"
          >
            <h4 id="supplier-plants-title">
              {t("supplierScreen.plants", {
                value: String(
                  supplier.plants.length + supplier.plant_groups.length,
                ),
              })}
            </h4>
            {supplier.plants.length + supplier.plant_groups.length === 0 ? (
              <DetailEmptyState>
                {t("supplierScreen.noDirectlyAcquiredPlantsOr")}
              </DetailEmptyState>
            ) : (
              <div className="card-grid">
                {[
                  ...supplier.plants.map((record) => ({
                    ...record,
                    recordType: "plant" as const,
                  })),
                  ...supplier.plant_groups.map((record) => ({
                    ...record,
                    recordType: "plant_group" as const,
                  })),
                ].map((record) => (
                  <CollectionCard
                    key={`${record.recordType}:${record.id}`}
                    eyebrow={
                      record.recordType === "plant"
                        ? t("supplierScreen.plant")
                        : t("supplierScreen.plantGroup")
                    }
                    title={recordTitle(record)}
                    href={`#/${record.recordType === "plant" ? "plants" : "plant-groups"}/${record.id}`}
                  >
                    <p>
                      <a href={`#/identities/${record.botanical_identity.id}`}>
                        {recordTitle(record) ===
                        record.botanical_identity.display_label
                          ? t("supplierScreen.viewBotanicalIdentity")
                          : record.botanical_identity.display_label}
                      </a>
                    </p>
                    <p>
                      {t("supplierScreen.collectionEntry", {
                        dateLabel: dateLabel(record.collection_entry_date),
                        value: lifecycleLabels[record.lifecycle],
                      })}
                    </p>
                  </CollectionCard>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </article>
  );
}

export function SupplierScreen({
  initialId,
  initialTab,
  startCreating = false,
}: { initialId?: string; initialTab?: string; startCreating?: boolean } = {}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const presentation = useDirectoryPresentation("suppliers");
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const directoryList = useRef<HTMLUListElement | null>(null);
  const DirectoryItem =
    presentation.view === "gallery" ? DirectoryCard : DirectoryRow;

  const [directory, setDirectory] = useState<DirectoryState>({
    status: "loading",
  });
  const [storedDetail, setDetail] = useState<DetailState>(
    initialId ? { status: "loading" } : { status: "idle" },
  );
  // The route changes one render before the state follows: never show the previous supplier.
  const detail: DetailState =
    initialId &&
    ((storedDetail.status === "ready" &&
      storedDetail.supplier.id !== initialId) ||
      (storedDetail.status === "error" && storedDetail.id !== initialId))
      ? detailLoading
      : storedDetail;
  const [detailRefresh, setDetailRefresh] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialId ?? null,
  );
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState<SupplierRecord | null>(null);
  const [form, setForm] = useState<SupplierFormState>(blankSupplierForm);
  const [places, setPlaces] = useState<GeographicPlaceResponse[]>([]);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const view = useDirectoryView("suppliers", () => {
    setSelectedId(null);
    setEditing(false);
    setTarget(null);
  });
  useLayoutEffect(() => {
    const trigger = directoryList.current?.querySelector<HTMLElement>(
      `[data-preview-id="${selectedId ?? ""}"] .sourcing-record-trigger`,
    );
    if (trigger) selectedTrigger.current = trigger;
  }, [presentation.view, selectedId]);
  const filter = view.state.q;
  const setFilter = (value: string) => {
    view.update("q", value);
  };
  const feedback = useRef<HTMLParagraphElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const editBaseline = useRef(JSON.stringify(blankSupplierForm()));
  const directEditHandled = useRef(false);
  const restoreDirectoryEdit = useRef(false);
  const restoreDetailHeading = useRef(false);
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
  } = useCreationDisclosure();
  const pending = save.status === "saving";
  const errors = save.status === "error" ? save.errors : undefined;
  useEffect(() => {
    if (!authorized || (!editing && !creationExpanded)) return;
    const controller = new AbortController();
    void listGeographicPlaces(capability, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted && Array.isArray(loaded)) {
          setPlaces(loaded);
        }
      })
      .catch(() => {
        // Optional picker: keep form usable even if places could not load.
      });
    return () => {
      controller.abort();
    };
  }, [authorized, editing, creationExpanded, capability]);
  const refreshDirectory = () => {
    setAttempt((value) => value + 1);
  };

  const unsavedGuard = useUnsavedChangesGuard({
    title: t("supplierScreen.discardUnsavedSupplierChanges"),
  });
  const isEditModal = editing && Boolean(target);
  const edit = useEditRoute({
    routeIsEdit: isEditModal || initialTab === "edit",
    canClose: () => !pending,
    isDirty: () => JSON.stringify(form) !== editBaseline.current,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
      setTarget(null);
      setSave((current) =>
        current.status === "success" ? current : { status: "idle" },
      );
      // A contextual edit returns focus to its Edit trigger (TaskDialog); only a
      // direct edit URL, with no trigger, falls back to the detail heading.
      if (
        initialId &&
        !restoreDirectoryEdit.current &&
        !editTrigger.current?.isConnected
      ) {
        restoreDetailHeading.current = true;
      }
    },
    detailHash: initialId ? `#/suppliers/${initialId}` : undefined,
  });

  const lastRouteId = useRef(initialId);
  useEffect(() => {
    if (lastRouteId.current === initialId) return;
    lastRouteId.current = initialId;
    directEditHandled.current = false;
    const timeout = window.setTimeout(() => {
      setDetail((current) =>
        initialId
          ? current.status === "ready" && current.supplier.id === initialId
            ? current
            : { status: "loading" }
          : { status: "idle" },
      );
      if (initialId) setSelectedId(initialId);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [initialId, isEditModal]);

  const previousCreateRoute = useRef(startCreating);
  const contextualCreationStarted = useRef(false);
  useEffect(() => {
    if (previousCreateRoute.current && !startCreating && creationExpanded) {
      setEditing(false);
      setTarget(null);
      setSave({ status: "idle" });
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) contextualCreationStarted.current = false;
  }, [startCreating, creationExpanded, closeCreation]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listSuppliers(capability, controller.signal)
      .then((suppliers) => {
        setDirectory({ status: "ready", suppliers });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setDirectory(keepAfterFailedRead);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (!initialId || !authorized) return;
    const controller = new AbortController();
    void getSupplier(initialId, capability, controller.signal)
      .then((supplier) => {
        setDetail({ status: "ready", supplier });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else
          setDetail((current) => {
            const notFound = error instanceof ApiError && error.status === 404;
            return !notFound &&
              current.status === "ready" &&
              current.supplier.id === initialId
              ? { ...current, failures: (current.failures ?? 0) + 1 }
              : { status: "error", id: initialId, notFound };
          });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, detailRefresh, initialId]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
  }, [save]);

  useEffect(() => {
    if (save.status === "success") detailHeading.current?.focus();
  }, [save]);

  const suppliers = useMemo(
    () => (directory.status === "ready" ? directory.suppliers : []),
    [directory],
  );
  const selected = useMemo(
    () =>
      suppliers.find(({ id }) => id === selectedId) ??
      (detail.status === "ready" && detail.supplier.id === selectedId
        ? detail.supplier
        : null),
    [detail, selectedId, suppliers],
  );
  const visible = useMemo(() => {
    const query = filter.trim().toLocaleLowerCase();
    if (!query) return suppliers;
    return suppliers.filter((supplier) =>
      [supplier.name, supplier.website, supplier.email, supplier.phone].some(
        (value) => value?.toLocaleLowerCase().includes(query),
      ),
    );
  }, [filter, suppliers]);

  const ordered = sortDirectory(
    visible,
    view.state.sort,
    (supplier) => supplier.name,
  );
  const pagination = useDirectoryPagination(
    ordered,
    JSON.stringify([filter, view.state.sort]),
  );
  const { visible: pageVisible } = pagination;

  useEffect(() => {
    if (
      !startCreating ||
      directory.status !== "ready" ||
      contextualCreationStarted.current
    )
      return;
    contextualCreationStarted.current = true;
    setSelectedId(null);
    setTarget(null);
    setEditing(true);
    setForm(blankSupplierForm());
    editBaseline.current = JSON.stringify(blankSupplierForm());
    setSave({ status: "idle" });
    openCreation();
  }, [directory.status, openCreation, startCreating]);

  useEffect(() => {
    if (initialTab !== "edit") {
      directEditHandled.current = false;
      return;
    }
    if (directEditHandled.current) return;
    const source =
      detail.status === "ready" && detail.supplier.id === initialId
        ? detail.supplier
        : (suppliers.find(({ id }) => id === initialId) ?? null);
    if (!source) return;
    directEditHandled.current = true;
    const timeout = window.setTimeout(() => {
      const values = supplierFormFrom(source);
      editBaseline.current = JSON.stringify(values);
      setTarget(source);
      setForm(values);
      setEditing(true);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [detail, initialId, initialTab, suppliers]);

  // Browser Back out of a direct edit URL closes the dialog instead of
  // leaving an editor mounted under a non-edit route.
  useEffect(() => {
    if (initialTab === "edit" || !editing || !target) return;
    const timeout = window.setTimeout(() => {
      setEditing(false);
      setTarget(null);
      if (initialId && !editTrigger.current?.isConnected)
        restoreDetailHeading.current = true;
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [editing, initialId, initialTab, target]);

  // A directory editor returns focus to its persistent direct trigger.
  useEffect(() => {
    if (initialId || editing || !restoreDirectoryEdit.current || !selected)
      return;
    const frame = requestAnimationFrame(() => {
      const trigger = editTrigger.current;
      if (trigger?.isConnected) {
        trigger.focus();
        restoreDirectoryEdit.current = false;
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [editing, initialId, selected]);

  // A route change can mount the detail after save success; wait for its heading.
  useEffect(() => {
    if (!restoreDetailHeading.current || editing) return;
    if (detail.status !== "ready") return;
    restoreDetailHeading.current = false;
    const frame = requestAnimationFrame(() => {
      detailHeading.current?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [detail, editing]);

  useCollectionPageReturnFocus(directory.status === "ready" && !editing);

  useRecordDetailFocus({
    recordKey: initialId ?? null,
    detailReady: detail.status === "ready" && detail.supplier.id === initialId,
    directoryReady: directory.status === "ready",
    paused: editing || creationExpanded,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: "supplier-filter",
  });

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  function patchForm(patch: Partial<SupplierFormState>) {
    setForm((current) => ({ ...current, ...patch }));
  }

  async function apply(
    action: () => Promise<SupplierResponse>,
    success: (value: SupplierResponse) => string,
  ) {
    if (pending || !csrfToken) return;
    setSave({ status: "saving" });
    try {
      const supplier = await action();
      const refreshed = await listSuppliers(capability);
      setDirectory({ status: "ready", suppliers: refreshed });
      setSelectedId(supplier.id);
      setDetail((current) =>
        current.status === "ready" && current.supplier.id === supplier.id
          ? {
              status: "ready",
              supplier: { ...current.supplier, ...supplier },
            }
          : current,
      );
      if (initialId === supplier.id) setDetailRefresh((value) => value + 1);
      setSave({ status: "success", message: success(supplier) });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else
        setSave({
          status: "error",
          errors: formErrorsFrom(error, supplierErrorSpec),
        });
    }
  }

  function startCreate() {
    openCollectionPage("#/suppliers?action=create");
    setSelectedId(null);
    setTarget(null);
    setEditing(true);
    setForm(blankSupplierForm());
    editBaseline.current = JSON.stringify(blankSupplierForm());
    setSave({ status: "idle" });
    openCreation();
  }

  function startEdit(
    supplier: SupplierRecord,
    trigger: HTMLButtonElement | null,
  ) {
    editTrigger.current = trigger;
    directEditHandled.current = true;
    restoreDirectoryEdit.current = !initialId;
    if (creationExpanded) closeCreation({ returnFocus: false });
    const values = supplierFormFrom(supplier);
    editBaseline.current = JSON.stringify(values);
    setSelectedId(supplier.id);
    setTarget(supplier);
    setForm(values);
    setEditing(true);
    edit.open(`#/suppliers/${supplier.id}?tab=edit`);
    setSave({ status: "idle" });
  }

  function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (pending || !csrfToken) return;
    const found = collectErrors(event.currentTarget);
    if (found.length) {
      setSave({ status: "error", errors: found });
      return;
    }
    const wasCreating = !target;
    const values = form;
    setSave({ status: "saving" });
    void (async () => {
      try {
        const payload: SupplierUpdate = supplierPayloadFrom(
          values,
          Boolean(target),
        );
        const supplier = target
          ? await updateSupplier(target.id, payload, csrfToken, capability)
          : await createSupplier(payload, csrfToken, capability);
        const refreshed = await listSuppliers(capability);
        setDirectory({ status: "ready", suppliers: refreshed });
        setSelectedId(supplier.id);
        if (wasCreating) {
          selectedTrigger.current = creationTriggerRef.current;
          setEditing(false);
          setTarget(null);
        } else {
          if (initialId && !restoreDirectoryEdit.current)
            restoreDetailHeading.current = true;
          edit.close(true);
        }
        if (wasCreating) {
          restoreDetailHeading.current = true;
          setFilter("");
          closeCreation({ returnFocus: false });
        }
        setSave({
          status: "success",
          message: wasCreating
            ? t("supplierScreen.wasCreatedAndSelected", { name: supplier.name })
            : t("supplierScreen.wasUpdated", { name: supplier.name }),
        });
        if (
          wasCreating ||
          (initialTab === "edit" && !restoreDirectoryEdit.current)
        )
          setRecordRoute(`#/suppliers/${supplier.id}`, true);
        if (!wasCreating && initialId === supplier.id)
          setDetailRefresh((value) => value + 1);
      } catch (error: unknown) {
        if (isExpectedAuthCancellation(error)) {
          setSave({ status: "idle" });
        } else if (error instanceof ApiError && error.status === 401) {
          setSave({ status: "idle" });
          auth.sessionExpired();
        } else
          setSave({
            status: "error",
            errors: formErrorsFrom(error, supplierErrorSpec),
          });
      }
    })();
  }

  const formNode = editing ? (
    <FormLayout
      className="supplier-form collection-form"
      onSubmit={submit}
      errors={errors}
      pending={pending}
      submit={
        <button type="submit" disabled={pending}>
          {pending
            ? t("supplierScreen.savingSupplier")
            : target
              ? t("supplierScreen.saveSupplier")
              : t("supplierScreen.addSupplier")}
        </button>
      }
      cancel={
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={() => {
            if (target) {
              edit.close();
              return;
            }
            setEditing(false);
            setTarget(null);
            setSave({ status: "idle" });
            setForm(blankSupplierForm());
            closeCreation();
            closeCollectionPage("#/suppliers");
          }}
        >
          {t("supplierScreen.cancel")}
        </button>
      }
      header={
        <>
          <Breadcrumbs
            items={[
              { label: t("supplierScreen.suppliers"), href: "#/suppliers" },
              {
                label: target
                  ? t("supplierScreen.editSupplier")
                  : t("supplierScreen.newSupplier"),
              },
            ]}
          />
          <PageFrame
            headerOnly
            keepMobileTitle
            eyebrow={t("supplierScreen.supplier")}
            headingLevel={2}
            title={
              target
                ? t("supplierScreen.edit", { name: target.name })
                : t("supplierScreen.addSupplier")
            }
            description={
              target && (
                <DetailContext
                  items={[
                    {
                      label: t("supplierScreen.kind"),
                      value: kindLabels[target.kind],
                    },
                  ]}
                />
              )
            }
          />
        </>
      }
    >
      <FormSection id="essentials" title={t("supplierScreen.essentials")}>
        <SupplierEssentialsFields
          form={form}
          disabled={pending}
          onChange={patchForm}
        />
      </FormSection>
      <FormSection id="contact" title={t("supplierScreen.contactAndNotes")}>
        <SupplierContactFields
          form={form}
          places={places}
          disabled={pending}
          onChange={patchForm}
        />
      </FormSection>
    </FormLayout>
  ) : null;

  const editor =
    isEditModal && target ? (
      <EditWorkspace
        returnFocusTo={editTrigger}
        title={t("supplierScreen.edit", { name: target.name })}
        onClose={() => {
          edit.close();
        }}
      >
        {formNode}
      </EditWorkspace>
    ) : null;

  if (initialId)
    return (
      <section
        aria-labelledby="suppliers-title"
        className="workspace suppliers-workspace"
      >
        <div
          className="collection-context-page"
          inert={isEditModal}
          aria-hidden={isEditModal || undefined}
        >
          <span className="sr-only" id={supplierPage.titleId}>
            {supplierPage.title}
          </span>
          {detail.status === "loading" && (
            <DetailLoading
              eyebrow={t("supplierScreen.supplier")}
              label={t("supplierScreen.loadingSupplier")}
              parents={[
                { label: t("supplierScreen.collection"), href: "#/collection" },
                { label: t("supplierScreen.suppliers"), href: "#/suppliers" },
              ]}
              className="supplier-detail"
            />
          )}
          {detail.status === "error" && detail.notFound && (
            <RecordNotFound
              kind="supplier"
              directoryHref="#/suppliers"
              directoryLabel={t("supplierScreen.suppliers")}
              headingRef={detailHeading}
            />
          )}
          {detail.status === "error" && !detail.notFound && (
            <div className="notice notice--error" role="alert">
              <p>{t("supplierScreen.florabaseCouldNotLoadThis")}</p>
              <button
                type="button"
                onClick={() => {
                  setDetail({ status: "loading" });
                  setDetailRefresh((value) => value + 1);
                }}
              >
                {t("supplierScreen.retrySupplier")}
              </button>
            </div>
          )}
          {detail.status === "ready" && detail.failures && (
            <StaleNotice
              failures={detail.failures}
              onRetry={() => {
                setDetailRefresh((value) => value + 1);
              }}
            />
          )}
          {detail.status === "ready" && (
            <SupplierDetail
              key={detail.supplier.id}
              supplier={detail.supplier}
              csrfToken={csrfToken}
              headingRef={detailHeading}
              initialTab={initialTab}
              onEdit={(event) => {
                startEdit(detail.supplier, event.currentTarget);
              }}
              onLifecycle={(action, success) => void apply(action, success)}
            />
          )}
          <div aria-live="polite">
            {save.status === "saving" && (
              <p className="notice">{t("supplierScreen.savingTheSupplier")}</p>
            )}
            {save.status === "success" && (
              <p className="notice notice--success" role="status">
                {save.message}
              </p>
            )}
            {save.status === "error" && !editing && (
              <p
                className="notice notice--error"
                role="alert"
                ref={feedback}
                tabIndex={-1}
              >
                {save.errors.map(({ message }) => message).join(" ")}
              </p>
            )}
          </div>
        </div>
        {editor}
        {unsavedGuard.dialog}
      </section>
    );

  return (
    <div className="workspace suppliers-workspace">
      <div
        className="collection-context-page"
        inert={isEditModal}
        aria-hidden={isEditModal || undefined}
      >
        <DirectoryPage
          titleId="suppliers-title"
          className="sourcing-directory"
          header={
            creationExpanded ? (
              <span className="sr-only" id={supplierPage.titleId}>
                {supplierPage.title}
              </span>
            ) : (
              <PageFrame
                {...supplierPage}
                tools={
                  <DirectoryTools
                    name={t("supplierScreen.suppliers")}
                    presentation={
                      <DirectoryViewSwitcher
                        value={presentation.view}
                        onChange={presentation.select}
                      />
                    }
                    search={
                      <DirectorySearch
                        hideLabel
                        id="supplier-filter"
                        label={t("supplierScreen.filterSuppliers")}
                        placeholder={t("supplierScreen.searchSupplierNames")}
                        value={filter}
                        onChange={setFilter}
                        disabled={directory.status !== "ready"}
                      />
                    }
                    sort={
                      <DirectorySortSelect
                        value={view.state.sort}
                        onChange={(value) => {
                          view.update("sort", value);
                        }}
                      />
                    }
                    savedViews={
                      <SavedViews surface="suppliers" state={view.savedState} />
                    }
                    actions={
                      <WriteOnly>
                        <ActionButton
                          icon="add"
                          type="button"
                          ref={creationTriggerRef}
                          data-collection-return="create"
                          aria-expanded={creationExpanded}
                          aria-controls="new-supplier-panel"
                          onClick={() => {
                            if (editing) {
                              setEditing(false);
                              setTarget(null);
                              setSave({ status: "idle" });
                            }
                            startCreate();
                          }}
                        >
                          {t("supplierScreen.newSupplier")}
                        </ActionButton>
                      </WriteOnly>
                    }
                  />
                }
              />
            )
          }
          content={
            <>
              <DirectoryWorkspace
                className={
                  creationExpanded
                    ? "supplier-master-detail operational-layout is-detail-view"
                    : undefined
                }
              >
                {!creationExpanded &&
                  directory.status === "ready" &&
                  directory.failures && (
                    <StaleNotice
                      failures={directory.failures}
                      onRetry={refreshDirectory}
                    />
                  )}
                {directory.status === "ready" && !creationExpanded && (
                  <DirectoryResults
                    count={visible.length}
                    total={suppliers.length}
                    pagination={visible.length > 0 ? pagination : undefined}
                  />
                )}
                {/* PROD-FIX-001: creating a supplier shows only the form, like Seed lots. */}
                <section
                  className="seed-master supplier-master"
                  aria-labelledby="supplier-directory-title"
                  hidden={creationExpanded}
                >
                  <h3 className="sr-only" id="supplier-directory-title">
                    {t("supplierScreen.supplierDirectory")}
                  </h3>

                  {directory.status === "loading" && (
                    <LoadingRegion label={t("supplierScreen.loadingSuppliers")}>
                      <DirectorySkeleton view={presentation.view} />
                    </LoadingRegion>
                  )}
                  {directory.status === "error" && (
                    <div className="notice notice--error" role="alert">
                      <p>{t("supplierScreen.florabaseCouldNotLoadThe")}</p>
                      <button
                        type="button"
                        onClick={() => {
                          setDirectory({ status: "loading" });
                          refreshDirectory();
                        }}
                      >
                        {t("supplierScreen.retryDirectory")}
                      </button>
                    </div>
                  )}
                  {directory.status === "ready" && suppliers.length === 0 && (
                    <EmptyState
                      action={{
                        label: t("supplierScreen.addFirstSupplier"),
                        writes: true,
                        variant: "primary",
                        onClick: () => {
                          startCreate();
                        },
                      }}
                      title={t("supplierScreen.noSuppliersYet")}
                    >
                      {t("supplierScreen.addASupplierToRecord")}
                    </EmptyState>
                  )}
                  {directory.status === "ready" &&
                    suppliers.length > 0 &&
                    visible.length === 0 && (
                      <EmptyState
                        role="status"
                        action={{
                          label: tComponents(
                            "workspaceUI.clearSearchAndFilters",
                          ),
                          onClick: () => {
                            setFilter("");
                          },
                        }}
                      >
                        {t("supplierScreen.noSuppliersMatchThisSearch")}
                      </EmptyState>
                    )}
                  {visible.length > 0 && (
                    <DirectoryRecords
                      view={presentation.view}
                      label={t("supplierScreen.suppliers")}
                      listRef={directoryList}
                    >
                      {pageVisible.map((supplier) => (
                        <DirectoryItem
                          key={supplier.id}
                          previewId={supplier.id}
                        >
                          <DirectoryTrigger
                            href={`#/suppliers/${supplier.id}`}
                            aria-label={supplier.name}
                            className="sourcing-record-trigger"
                            onClick={(event) => {
                              if (!isPlainLinkClick(event)) return;
                              event.preventDefault();
                              selectedTrigger.current = event.currentTarget;
                              setRecordRoute(`#/suppliers/${supplier.id}`);
                            }}
                          >
                            <DirectoryRecordContent
                              visual={
                                <RecordVisual
                                  kind="supplier"
                                  label={supplier.name}
                                  photo={supplier.primary_photo ?? null}
                                  compact
                                  showSource={presentation.view === "gallery"}
                                />
                              }
                              name={
                                <>
                                  <>
                                    <span>{supplier.name}</span>
                                  </>
                                </>
                              }
                              secondary={<>{kindLabels[supplier.kind]}</>}
                              summary={
                                <>
                                  <strong>
                                    {supplier.usage_counts.direct_records_total}
                                  </strong>
                                  <small>
                                    {t("supplierScreen.directRecordsLowercase")}
                                  </small>
                                  {supplier.retired_at && (
                                    <LifecycleStatus
                                      state={
                                        supplier.retired_at
                                          ? "retired"
                                          : "active"
                                      }
                                    >
                                      {supplier.retired_at
                                        ? t("supplierScreen.retired")
                                        : t("supplierScreen.active")}
                                    </LifecycleStatus>
                                  )}
                                </>
                              }
                              status={
                                !supplier.retired_at ? (
                                  <StatusBadge compactState="active">
                                    {t("supplierScreen.active")}
                                  </StatusBadge>
                                ) : undefined
                              }
                            />
                          </DirectoryTrigger>
                        </DirectoryItem>
                      ))}
                    </DirectoryRecords>
                  )}
                </section>
                {editing && !target && (
                  <section
                    id={creationExpanded ? "new-supplier-panel" : undefined}
                    className="seed-detail-pane supplier-detail-pane seed-creation-panel"
                    ref={creationExpanded ? creationPanelRef : undefined}
                    aria-label={t("supplierScreen.supplierDetailAndEditor")}
                  >
                    {formNode}
                  </section>
                )}
              </DirectoryWorkspace>
              <div aria-live="polite">
                {save.status === "saving" && (
                  <p className="notice">
                    {t("supplierScreen.savingTheSupplier")}
                  </p>
                )}
                {save.status === "success" && (
                  <p className="notice notice--success" role="status">
                    {save.message}
                  </p>
                )}
                {save.status === "error" && !creationExpanded && (
                  <p
                    className="notice notice--error"
                    role="alert"
                    ref={feedback}
                    tabIndex={-1}
                  >
                    {save.errors.map(({ message }) => message).join(" ")}
                  </p>
                )}
              </div>
            </>
          }
        />
      </div>
      {editor}
      {unsavedGuard.dialog}
    </div>
  );
}
