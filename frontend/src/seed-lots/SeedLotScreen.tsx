import { PageFrame } from "../components/PageFrame";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../bulk/BulkLocation";
import { useBulkSelection } from "../bulk/useBulkSelection";
import { ActionButton, ActionLink } from "../components/Action";
import { RecordNotFound } from "../components/RecordNotFound";
import { DetailEmptyState } from "../components/DetailEmptyState";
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
import { DirectoryResults } from "../components/DirectoryResults";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { EditWorkspace } from "../components/EditWorkspace";
import { FieldLabel } from "../components/FieldLabel";
import { FormSections } from "../components/FormSections";
import { MaterialDeleteDialog } from "../components/MaterialDeleteDialog";
import { TaskDialog } from "../components/TaskDialog";
import {
  EmptyState,
  LifecycleStatus,
  StatusBadge,
} from "../components/WorkspaceUI";
import "../components/collection-directory.css";
import "../components/collection-page.css";
import { useDirectoryPresentation } from "../components/directoryPresentation";
import { firstValidationField } from "../components/formValidation";
import {
  usePublishRecordIdentities,
  useRecordName,
} from "../components/recordPresentation";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { componentsCatalog } from "../i18n/catalogs/components";
import { BotanicalIdentityFilter } from "../harvests/BotanicalIdentityFilter";
import { ConversionHistory } from "../harvests/ConversionHistory";
import {
  IdentificationCard,
  ReadOnlyIdentityField,
} from "../identifications/IdentificationCard";
import { ReidentifyDialog } from "../identifications/ReidentifyDialog";
import { ReadOnlyLocationField } from "../move/LocationField";
import { MoveDialog } from "../move/MoveDialog";
import { locationEdit } from "../move/api";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
import { formatQualifiedName } from "../identifications/format";
import { OrderPicker } from "../orders/OrderPicker";
import { PurchaseContextDialog } from "../orders/PurchaseContext";
import { getOrder, type OrderDetail } from "../orders/api";
import {
  applyPurchase,
  createPurchaseLot,
  previewPurchase,
  type AcquisitionContext,
  type PurchaseApply,
} from "../orders/purchaseApi";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { seedLotSowingsCache } from "../cache/detailCountCaches";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import "./seed-refinement.css";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  conflictExistingId,
  createBotanicalIdentity,
  getBotanicalIdentity,
  listBotanicalIdentities,
  validationMessages,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { botanicalIdentityChoice } from "../botanical-identities/names";
import {
  Breadcrumbs,
  DetailContext,
  DetailLoading,
} from "../components/CollectionUI";
import {
  ActivityTimeline,
  CountSlot,
  FactsList,
  IdentificationFact,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  RecordTabs,
  replaceTabInHash,
  resolveTabAlias,
  type ActivityEntry,
  type RecordActionItem,
} from "../components/detail";
import { FieldHelp } from "../components/ContextualHelp";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import {
  closeCollectionPage,
  isPlainLinkClick,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import {
  createGeographicPlace,
  geographyValidationMessages,
  listGeographicPlaces,
  type GeographicPlaceResponse,
} from "../geographic-places/api";
import { labelComposerHref } from "../labels/labelData";
import { LabelQrDialog } from "../labels/LabelQrDialog";
import { labelsCatalog } from "../i18n/catalogs/labels";
import { LineagePanel } from "../lineage/LineagePanel";
import { recordHref } from "../lineage/useRecordedLineage";
import { PedigreePanel } from "../crosses/PedigreePanel";
import { formatPartialDate } from "../events/eventData";
import { crossStatusLabels, pollenKindLabels } from "../crosses/api";
import {
  createLocation,
  listLocations,
  locationsForScope,
  locationValidationMessages,
  type LocationResponse,
} from "../locations/api";
import { PhotosSection } from "../photos/PhotosSection";
import { RecordVisual } from "../photos/RecordVisual";
import { usePhotoCount } from "../photos/usePhotoCount";
import type { PrimaryPhoto } from "../photos/api";
import {
  listProvenanceSites,
  type ProvenanceSiteResponse,
} from "../provenance-sites/api";
import { listSowings, type SowingResponse } from "../sowings/api";
import {
  createSupplier,
  listSuppliers,
  supplierValidationMessages,
  type SupplierResponse,
} from "../suppliers/api";
import {
  AcquisitionFact,
  LinkedAcquisition,
} from "../acquisitions/LinkedAcquisition";
import { ProvenanceQuestion } from "../acquisitions/ProvenanceQuestion";
import {
  acquisitionPayload,
  answerForSource,
  blankAccession,
  revealedFields,
  seedLotSource,
  type AccessionDraft,
  type ProvenanceAnswer,
} from "../acquisitions/provenance";
import { PartialDateField } from "./PartialDateField";
import {
  hasDateDraft,
  invalidDateControls,
  invalidDateErrorField,
} from "./dateControls";
import { ReferencePicker } from "./ReferencePicker";
import {
  createSeedLot,
  deleteSeedLot,
  listSeedLots,
  seedLotOrderError,
  seedLotValidationMessages,
  updateSeedLot,
  type PartialDate,
  type SeedLotCreate,
  type SeedLotLifecycle,
  type SeedLotResponse,
  type SeedLotSourceKind,
} from "./api";
import { getT } from "../i18n";
import { seedLotsCatalog } from "../i18n/catalogs/seedLots";
import { formatPartialDate as formatIsoPartialDate } from "../i18n/format";
const t = getT(seedLotsCatalog);
const tLabels = getT(labelsCatalog);
const tComponents = getT(componentsCatalog);

type InventoryState =
  | { status: "loading" }
  | { status: "ready"; lots: SeedLotResponse[] }
  | { status: "error" };
interface References {
  identities: BotanicalIdentityResponse[];
  suppliers: SupplierResponse[];
  locations: LocationResponse[];
  places: GeographicPlaceResponse[];
  sites: ProvenanceSiteResponse[];
}
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; messages: string[]; field?: string };
type ContextKind = "identity" | "supplier" | "location" | "place";

interface FormState {
  botanicalIdentityId: string;
  label: string;
  quantityValue: string;
  quantityUnit: "seeds" | "g" | "mg";
  quantityApproximate: boolean;
  sourceKind: SeedLotSourceKind;
  sourceDetail: string;
  supplierId: string;
  orderId: string;
  locationId: string;
  materialProvenancePlaceId: string;
  provenanceSiteId: string;
  acquisitionDate: PartialDate | null;
  harvestDate: PartialDate | null;
  expectedViabilityUntil: PartialDate | null;
  lifecycle: SeedLotLifecycle;
  notes: string;
  /** ACQUISITION-001: create forms only; edits keep the Source select. */
  provenanceAnswer: ProvenanceAnswer;
  accession: AccessionDraft;
}

const WILD_LABEL = t("seedLotScreen.collectedInTheWild");

const sourceLabels: Record<SeedLotSourceKind, string> = {
  purchased: t("seedLotScreen.purchased"),
  purchased_fruit: t("seedLotScreen.fromPurchasedFruit"),
  self_collected: t("seedLotScreen.selfCollected"),
  collection_produced: t("seedLotScreen.producedFromMyCollection"),
  gift_exchange: t("seedLotScreen.giftExchange"),
  other: t("seedLotScreen.other"),
  unknown: t("seedLotScreen.unknown"),
};
const lifecycleLabels: Record<SeedLotLifecycle, string> = {
  active: t("seedLotScreen.active"),
  exhausted: t("seedLotScreen.exhausted"),
  discarded: t("seedLotScreen.discarded"),
  lost: t("seedLotScreen.lost"),
  reversed: t("seedLotScreen.reversed"),
};

function blankForm(): FormState {
  return {
    botanicalIdentityId: "",
    label: "",
    quantityValue: "",
    quantityUnit: "seeds",
    quantityApproximate: false,
    sourceKind: "unknown",
    sourceDetail: "",
    supplierId: "",
    orderId: "",
    locationId: "",
    materialProvenancePlaceId: "",
    provenanceSiteId: "",
    acquisitionDate: null,
    harvestDate: null,
    expectedViabilityUntil: null,
    lifecycle: "active",
    notes: "",
    provenanceAnswer: "unknown",
    accession: blankAccession(),
  };
}

function formFrom(lot: SeedLotResponse): FormState {
  return {
    botanicalIdentityId: lot.botanical_identity_id,
    label: lot.label ?? "",
    quantityValue: lot.quantity?.value ?? "",
    quantityUnit:
      lot.quantity?.kind === "weight" ? (lot.quantity.unit ?? "g") : "seeds",
    quantityApproximate: lot.quantity?.is_approximate ?? false,
    sourceKind: lot.source_kind,
    sourceDetail: lot.source_detail ?? "",
    supplierId: lot.supplier_id ?? "",
    orderId: lot.order_id ?? "",
    locationId: lot.location_id ?? "",
    materialProvenancePlaceId: lot.material_provenance_place_id ?? "",
    provenanceSiteId: lot.provenance_site_id ?? "",
    acquisitionDate: lot.acquisition_date,
    harvestDate: lot.harvest_date,
    expectedViabilityUntil: lot.expected_viability_until,
    lifecycle: lot.lifecycle,
    notes: lot.notes ?? "",
    provenanceAnswer: answerForSource(lot.source_kind, lot.acquisition),
    accession: blankAccession(),
  };
}

function payloadFrom(form: FormState): SeedLotCreate {
  return {
    botanical_identity_id: form.botanicalIdentityId,
    lifecycle: form.lifecycle,
    source_kind: form.sourceKind,
    label: form.label || null,
    quantity: form.quantityValue
      ? {
          value: form.quantityValue,
          kind: form.quantityUnit === "seeds" ? "seed_count" : "weight",
          unit: form.quantityUnit === "seeds" ? null : form.quantityUnit,
          is_approximate: form.quantityApproximate,
        }
      : null,
    source_detail:
      form.sourceKind === "other" ? form.sourceDetail || null : null,
    supplier_id: form.supplierId || null,
    order_id: form.orderId || null,
    location_id: form.locationId || null,
    material_provenance_place_id: form.materialProvenancePlaceId || null,
    provenance_site_id: form.provenanceSiteId || null,
    acquisition_date: form.acquisitionDate,
    harvest_date: form.harvestDate,
    expected_viability_until: form.expectedViabilityUntil,
    notes: form.notes || null,
  };
}

/** The create payload plus the inline acquisition, only when the answer records one. */
function withAcquisition<T extends object>(payload: T, form: FormState): T {
  const acquisition = acquisitionPayload(form.provenanceAnswer, form.accession);
  return acquisition ? { ...payload, acquisition } : payload;
}

function quantityLabel(lot: SeedLotResponse): string {
  if (!lot.quantity) return t("seedLotScreen.quantityUnknown");
  const unit = (
    lot.quantity.kind === "seed_count" ? "seeds" : (lot.quantity.unit ?? "")
  ).trim();
  const value = lot.quantity.value.trim();
  const prefix = lot.quantity.is_approximate ? t("seedLotScreen.about") : "";
  return unit ? `${prefix}${value} ${unit}` : `${prefix}${value}`;
}

function inventoryLabel(lot: SeedLotResponse): string {
  return lot.lifecycle === "active"
    ? t("seedLotScreen.remaining")
    : t("seedLotScreen.recordedQuantity");
}

function dateLabel(date: PartialDate | null): string {
  if (!date) return t("seedLotScreen.unknown");
  return formatIsoPartialDate(date, { padYear: true });
}

function ContextDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <TaskDialog title={title} onClose={onClose} className="seed-context-dialog">
      <h3>{title}</h3>
      {children}
    </TaskDialog>
  );
}

const sowingLifecycleLabels: Record<string, string> = {
  active: t("seedLotScreen.active"),
  completed: t("seedLotScreen.completed"),
  abandoned: t("seedLotScreen.abandoned"),
  failed: t("seedLotScreen.failed"),
  reversed: t("seedLotScreen.reversed"),
};

function RelatedSowings({ sowings }: { sowings: SowingResponse[] | null }) {
  const recordName = useRecordName();
  if (sowings === null)
    return <p role="status">{t("seedLotScreen.loadingSowings")}</p>;
  if (!sowings.length)
    return (
      <DetailEmptyState>{t("seedLotScreen.noSowingsYet")}</DetailEmptyState>
    );
  const totalSeedsUsed = sowings.reduce((acc, s) => {
    if (s.quantity?.kind === "seed_count") {
      const n = Number(s.quantity.value);
      if (Number.isFinite(n)) return acc + n;
    }
    return acc;
  }, 0);
  const summary =
    totalSeedsUsed > 0
      ? t("seedLotScreen.sowingsTableSummary", {
          count: sowings.length,
          used: String(totalSeedsUsed),
        })
      : t("seedLotScreen.sowingsTableSummaryNoSeeds", {
          count: sowings.length,
        });
  const statuses = Array.from(new Set(sowings.map((s) => s.lifecycle)));
  return (
    <RecordTable
      summary={summary}
      rows={sowings}
      getStatus={(row) => row.lifecycle}
      statusOptions={
        statuses.length > 1
          ? statuses.map((value) => ({
              value,
              label: sowingLifecycleLabels[value] ?? value,
            }))
          : undefined
      }
      columns={[
        {
          id: "sowing",
          header: t("seedLotScreen.columnSowing"),
          render: (sowing) => (
            <a href={`#/sowings/${sowing.id}`}>
              {recordName(sowing, t("seedLotScreen.unlabelledSowing"))}
            </a>
          ),
        },
        {
          id: "date",
          header: t("seedLotScreen.columnDate"),
          render: (sowing) => dateLabel(sowing.sowing_date),
        },
        {
          id: "used",
          header: t("seedLotScreen.columnUsed"),
          render: (sowing) =>
            sowing.quantity
              ? `${sowing.quantity.is_approximate ? "~" : ""}${sowing.quantity.value} ${sowing.quantity.kind === "seed_count" ? t("seedLotScreen.seedsUsed") : t("seedLotScreen.used", { value: sowing.quantity.unit ?? "weight" })}`
              : t("seedLotScreen.quantityUsedNotRecorded"),
        },
        {
          id: "germinated",
          header: t("seedLotScreen.columnGerminated"),
          render: (sowing) =>
            sowing.germinated_count === null ? (
              <NotRecordedInline
                variant="record"
                href={`#/sowings/${sowing.id}?tab=germination`}
              />
            ) : (
              t("seedLotScreen.germinated", {
                count: String(sowing.germinated_count),
              })
            ),
        },
        {
          id: "location",
          header: t("seedLotScreen.columnLocation"),
          render: (sowing) =>
            sowing.location?.display_path ??
            t("seedLotScreen.locationNotRecorded"),
        },
        {
          id: "status",
          header: t("seedLotScreen.columnStatus"),
          render: (sowing) => (
            <LifecycleStatus state={sowing.lifecycle}>
              {sowingLifecycleLabels[sowing.lifecycle] ?? sowing.lifecycle}
            </LifecycleStatus>
          ),
        },
      ]}
    />
  );
}

function Detail({
  lot,
  onEdit,
  onPrimaryChanged,
  onConversionChanged,
  onReidentify,
  onMove,
  onIdentificationChanged,
  identificationVersion,
  identities,
  onIdentityCreated,
  initialTab,
  headingRef,
  scientificName,
  onDelete,
  onDeleted,
}: {
  lot: SeedLotResponse;
  onEdit: MouseEventHandler<HTMLButtonElement>;
  onMove?: () => void;
  onDelete?: () => Promise<void>;
  onDeleted?: () => void;
  onPrimaryChanged?: (photo: PrimaryPhoto | null) => void;
  onConversionChanged?: () => void;
  onReidentify?: () => void;
  onIdentificationChanged?: () => void;
  identificationVersion?: number;
  identities?: BotanicalIdentityResponse[];
  onIdentityCreated?: (identity: BotanicalIdentityResponse) => void;
  initialTab?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  scientificName?: string;
}) {
  const recordName = useRecordName();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [transaction, setTransaction] = useState<OrderDetail | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const qrTrigger = useRef<HTMLButtonElement | null>(null);
  const canWrite = Boolean(activeCsrfToken(auth.state));
  const [relatedSowings, setRelatedSowings] = useState<{
    capability: ProtectedRequestCapability;
    lotId: string;
    items: SowingResponse[];
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listSowings(capability, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) {
          const filtered = Array.isArray(items)
            ? items.filter(({ seed_lot_id }) => seed_lot_id === lot.id)
            : [];
          seedLotSowingsCache.set(capability, lot.id, filtered);
          setRelatedSowings({
            capability,
            lotId: lot.id,
            items: filtered,
          });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        seedLotSowingsCache.delete(capability, lot.id);
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setRelatedSowings({ capability, lotId: lot.id, items: [] });
      });
    return () => {
      controller.abort();
    };
  }, [lot.id, lot.updated_at, authorized, capability, sessionExpired]);
  const sowingsForLot =
    relatedSowings?.capability === capability && relatedSowings.lotId === lot.id
      ? relatedSowings.items
      : ((seedLotSowingsCache.get(capability, lot.id) as
          SowingResponse[] | undefined) ?? null);
  useEffect(() => {
    if (!lot.order_id || !authorized) return;
    const controller = new AbortController();
    getOrder(lot.order_id, 0, capability, controller.signal)
      .then((order) => {
        if (!controller.signal.aborted) setTransaction(order);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [lot.order_id, lot.updated_at, authorized, capability, sessionExpired]);
  const linkedTransaction =
    transaction?.id === lot.order_id ? transaction : null;
  const summarySupplier = linkedTransaction?.supplier ?? lot.supplier;

  const seedTabs = [
    "overview",
    "sowings",
    "activity",
    "photos",
    "lineage",
  ] as const;
  type SeedTab = (typeof seedTabs)[number];
  const tabOf = (value?: string): SeedTab =>
    resolveTabAlias(
      value,
      seedTabs,
      { journal: "activity", events: "activity", history: "activity" },
      "overview",
    );
  const [tab, setTab] = useState<SeedTab>(() => tabOf(initialTab));
  const [showIdHistory, setShowIdHistory] = useState(false);
  const photoCount = usePhotoCount("seed_lot", lot.id, tab);
  const [lastLotId, setLastLotId] = useState(lot.id);
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  if (lastLotId !== lot.id) {
    setLastLotId(lot.id);
    setLastRouteTab(initialTab);
    setTab(tabOf(initialTab));
    setShowIdHistory(false);
    setConfirmDelete(false);
    setShowQr(false);
  } else if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab !== "edit") setTab(tabOf(initialTab));
  }

  const selectTab = (next: SeedTab) => {
    setTab(next);
    replaceTabInHash(next, "overview");
  };

  const lotTitle = recordName(lot, t("seedLotScreen.unlabelledSeedLot"));
  const menuActions: RecordActionItem[] = [
    ...(onMove && lot.lifecycle === "active"
      ? [
          {
            id: "move",
            label: t("seedLotScreen.move"),
            onSelect: onMove,
          },
        ]
      : []),
    ...(onReidentify
      ? [
          {
            id: "reidentify",
            label: t("seedLotScreen.reIdentify"),
            onSelect: onReidentify,
          },
        ]
      : []),
    {
      id: "qr",
      label: tLabels("labelQrDialog.showQrCode"),
      icon: "qr" as const,
      quick: true,
      onSelect: (trigger) => {
        qrTrigger.current = trigger;
        setShowQr(true);
      },
    },
    {
      id: "print",
      label: t("seedLotScreen.printLabel"),
      icon: "print" as const,
      href: labelComposerHref("seed-lot", lot.id),
    },
  ];

  const provenanceValue =
    lot.provenance_site?.name ?? lot.material_provenance?.display_path ?? null;

  const activityEntries: ActivityEntry[] = [
    ...(sowingsForLot ?? []).map((sowing) => {
      const sortDate = sowing.sowing_date?.year
        ? `${String(sowing.sowing_date.year)}-${String(sowing.sowing_date.month ?? 1).padStart(2, "0")}-${String(sowing.sowing_date.day ?? 1).padStart(2, "0")}`
        : sowing.created_at.slice(0, 10);
      const qty = sowing.quantity
        ? `${sowing.quantity.is_approximate ? "~" : ""}${sowing.quantity.value}`
        : t("seedLotScreen.unknown");
      return {
        id: `sowing-${sowing.id}`,
        sortDate,
        dateLabel: dateLabel(sowing.sowing_date),
        category: "cultivation" as const,
        typeLabel: t("seedLotScreen.sowings"),
        summary: t("seedLotScreen.activitySowed", {
          qty,
          name: recordName(sowing, t("seedLotScreen.unlabelledSowing")),
        }),
        link: {
          label: recordName(sowing, t("seedLotScreen.unlabelledSowing")),
          href: `#/sowings/${sowing.id}`,
        },
      };
    }),
    {
      id: `created-${lot.id}`,
      sortDate: lot.created_at.slice(0, 10),
      dateLabel: lot.created_at.slice(0, 10),
      category: "status" as const,
      typeLabel: t("seedLotScreen.seedLot"),
      summary: t("seedLotScreen.activityCreated"),
    },
  ];

  const matchedIdentity = identities?.find(
    (item) => item.id === lot.botanical_identity.id,
  );
  const hasThumbnail = Boolean(
    lot.primary_photo ??
    (matchedIdentity?.compact_cover_kind === "local" ||
      matchedIdentity?.compact_external_cover_url?.startsWith(
        "/api/v1/media-assets/",
      )),
  );
  const hasOrigin = Boolean(lot.provenance_site ?? lot.material_provenance);
  return (
    <section
      className="collection-detail ui-detail-page seed-detail record-detail-shell"
      aria-label={t("seedLotScreen.seedLotDetail")}
    >
      <RecordFrame
        resetKey={lot.id}
        breadcrumbs={[
          { label: t("seedLotScreen.collection"), href: "#/dashboard" },
          { label: t("seedLotScreen.seeds"), href: "#/seeds" },
          { label: recordName(lot, t("seedLotScreen.seedLot")) },
        ]}
        kindLabel={t("seedLotScreen.seedLot")}
        title={lotTitle}
        headingRef={headingRef}
        showStats={!(tab !== "overview")}
        thumbnail={
          hasThumbnail ? (
            <RecordVisual
              photo={lot.primary_photo}
              label={recordName(lot, t("seedLotScreen.seedLot"))}
              identity={matchedIdentity ?? lot.botanical_identity}
              kind="seed"
              compact
            />
          ) : undefined
        }
        onAddPhoto={
          !hasThumbnail
            ? () => {
                selectTab("photos");
              }
            : undefined
        }
        scientificName={
          <a href={`#/identities/${lot.botanical_identity.id}`}>
            <BotanicalName
              label={formatQualifiedName(
                lot.botanical_identity.display_label,
                lot.identification_qualifier,
              )}
              scientificName={scientificName}
            />
          </a>
        }
        status={
          <LifecycleStatus state={lot.lifecycle}>
            {lifecycleLabels[lot.lifecycle]}
          </LifecycleStatus>
        }
        location={
          lot.location ? (
            <a href={`#/locations/${lot.location.id}`}>
              {lot.location.display_path}
            </a>
          ) : undefined
        }
        primaryAction={
          lot.lifecycle === "active" ? (
            <a
              className="button-link button--primary"
              href={`#/sowings?action=start&seedLot=${lot.id}`}
            >
              {t("seedLotScreen.startSowing")}
            </a>
          ) : undefined
        }
        editLabel={t("seedLotScreen.editSeedLot")}
        onEdit={(trigger) => {
          onEdit({ currentTarget: trigger } as never);
        }}
        actions={menuActions}
        deleteAction={
          canWrite && onDelete
            ? {
                id: "delete",
                label: t("seedLotScreen.deletePermanently"),
                danger: true,
                onSelect: () => {
                  setConfirmDelete(true);
                },
              }
            : null
        }
        stats={[
          {
            id: "quantity",
            label: inventoryLabel(lot).toLowerCase(),
            value: quantityLabel(lot),
          },
          {
            id: "sowings",
            label: t("seedLotScreen.sowingCountNoun", {
              count: sowingsForLot?.length ?? 0,
            }),
            value: (
              <CountSlot value={sowingsForLot ? sowingsForLot.length : null} />
            ),
            onClick: () => {
              selectTab("sowings");
            },
          },
          {
            id: "viable",
            label: t("seedLotScreen.viableUntil"),
            value: lot.expected_viability_until
              ? dateLabel(lot.expected_viability_until)
              : t("seedLotScreen.notRecorded"),
            muted: !lot.expected_viability_until,
          },
          {
            id: "provenance",
            label: t("seedLotScreen.provenance"),
            value: provenanceValue ?? t("seedLotScreen.notRecorded"),
            muted: !provenanceValue,
          },
        ]}
        tabsSlot={
          <RecordTabs
            tabs={[
              { id: "overview", label: t("seedLotScreen.overview") },
              {
                id: "sowings",
                label: t("seedLotScreen.sowings"),
                count: sowingsForLot?.length ?? null,
              },
              {
                id: "activity",
                label: t("seedLotScreen.activity"),
                count: activityEntries.length,
              },
              {
                id: "photos",
                label: t("seedLotScreen.photos"),
                count: photoCount,
              },
              { id: "lineage", label: t("seedLotScreen.lineage") },
            ]}
            activeTab={tab}
            onSelect={setTab}
          />
        }
      />
      {showQr && (
        <LabelQrDialog
          kind="seed-lot"
          id={lot.id}
          name={lotTitle}
          returnFocusTo={qrTrigger}
          onClose={() => {
            setShowQr(false);
          }}
        />
      )}
      {confirmDelete && onDelete && onDeleted && (
        <MaterialDeleteDialog
          recordLabel={(() => {
            const name = recordName(lot, t("seedLotScreen.unlabelledSeedLot"));
            const identity = lot.botanical_identity.display_label;
            return identity && !name.includes(identity)
              ? `${name} (${identity})`
              : name;
          })()}
          recordHref={`#/seeds/${lot.id}`}
          apiPath={`/api/v1/seed-lots/${lot.id}`}
          onDelete={onDelete}
          onDeleted={() => {
            setConfirmDelete(false);
            onDeleted();
          }}
          onClose={() => {
            setConfirmDelete(false);
          }}
        />
      )}
      {lot.lifecycle !== "active" && (
        <div className="contextual-actions">
          <p className="field-help">
            {t("seedLotScreen.thisHistoricalSeedlotRemainsAvailable")}
          </p>
        </div>
      )}
      {tab === "overview" && (
        <div
          id="panel-overview"
          className="detail-tab-panel seed-overview record-overview-grid"
          role="tabpanel"
          aria-labelledby="tab-overview"
        >
          <div>
            <FactsList
              headingId="seed-overview-details"
              showEmptySectionsHint={!lot.cross && photoCount === 0}
              rows={[
                {
                  id: "identity",
                  label: t("seedLotScreen.botanicalIdentity"),
                  value: (
                    <IdentificationFact
                      name={formatQualifiedName(
                        lot.botanical_identity.display_label,
                        lot.identification_qualifier,
                      )}
                      href={`#/identities/${lot.botanical_identity.id}`}
                      onReidentify={onReidentify}
                      onOpenHistory={() => {
                        setShowIdHistory((v) => !v);
                      }}
                    />
                  ),
                },
                {
                  id: "quantity",
                  label: inventoryLabel(lot),
                  value: quantityLabel(lot),
                },
                {
                  id: "supplier",
                  label: t("seedLotScreen.supplier"),
                  value: (
                    <>
                      {summarySupplier ? (
                        <a href={`#/suppliers/${summarySupplier.id}`}>
                          {summarySupplier.name}
                        </a>
                      ) : (
                        t("seedLotScreen.supplierNotRecorded")
                      )}
                      {" · "}
                      {lot.order ? (
                        <a href={`#/orders/${lot.order.id}`}>
                          {lot.order.order_reference ??
                            t("seedLotScreen.purchaseOrder")}
                        </a>
                      ) : (
                        <span className="facts-list__muted">
                          {t("seedLotScreen.notLinked")}
                        </span>
                      )}
                    </>
                  ),
                },
                {
                  id: "harvested",
                  label: t("seedLotScreen.harvested"),
                  value: lot.harvest_date ? (
                    dateLabel(lot.harvest_date)
                  ) : (
                    <NotRecordedInline
                      onAction={() => {
                        onEdit({
                          currentTarget: document.activeElement,
                        } as never);
                      }}
                    />
                  ),
                },
                {
                  id: "storage",
                  label: t("seedLotScreen.storage"),
                  value: lot.location ? (
                    <a href={`#/locations/${lot.location.id}`}>
                      {lot.location.display_path}
                    </a>
                  ) : (
                    <NotRecordedInline onAction={onMove} />
                  ),
                },
                {
                  id: "acquisition",
                  label: t("seedLotScreen.acquisition"),
                  value:
                    lot.acquisition ||
                    lot.acquisition_date ||
                    lot.source_kind !== "unknown" ? (
                      <>
                        <span>
                          {answerForSource(lot.source_kind, lot.acquisition) ===
                          "wild"
                            ? WILD_LABEL
                            : sourceLabels[lot.source_kind]}
                        </span>
                        {lot.acquisition_date && (
                          <>
                            {" · "}
                            <span>{dateLabel(lot.acquisition_date)}</span>
                          </>
                        )}
                        {lot.acquisition && (
                          <>
                            {" · "}
                            <AcquisitionFact acquisition={lot.acquisition} />
                          </>
                        )}
                      </>
                    ) : (
                      <NotRecordedInline
                        onAction={() => {
                          onEdit({
                            currentTarget: document.activeElement,
                          } as never);
                        }}
                      />
                    ),
                },
                {
                  id: "origin",
                  label: t("seedLotScreen.origin"),
                  hidden: !hasOrigin,
                  value: (
                    <>
                      {lot.provenance_site && (
                        <a href={`#/geography/${lot.provenance_site.id}`}>
                          {lot.provenance_site.geographic_place_path
                            ? `${lot.provenance_site.geographic_place_path} → `
                            : ""}
                          {lot.provenance_site.name}
                        </a>
                      )}
                      {lot.provenance_site && lot.material_provenance && " · "}
                      {lot.material_provenance && (
                        <a
                          href={`#/geography?place=${lot.material_provenance.id}`}
                        >
                          {lot.material_provenance.display_path}
                        </a>
                      )}
                    </>
                  ),
                },
                {
                  id: "cross",
                  label: t("seedLotScreen.cross"),
                  hidden: !lot.cross,
                  value: lot.cross ? (
                    <>
                      {lot.cross.code ? `${lot.cross.code} · ` : ""}
                      {formatPartialDate(lot.cross.occurred_on)} ·{" "}
                      {crossStatusLabels[lot.cross.status]} ·{" "}
                      {t("seedLotScreen.pollenParent")}{" "}
                      {lot.cross.pollen_parent_kind &&
                      lot.cross.pollen_parent_id ? (
                        <a
                          href={recordHref(
                            lot.cross.pollen_parent_kind,
                            lot.cross.pollen_parent_id,
                          )}
                        >
                          {lot.cross.pollen_label ??
                            pollenKindLabels[lot.cross.pollen_parent_kind]}
                        </a>
                      ) : (
                        (lot.cross.pollen_label ??
                        pollenKindLabels[lot.cross.pollen_kind])
                      )}
                    </>
                  ) : null,
                },
                {
                  id: "notes",
                  label: t("seedLotScreen.notes"),
                  value: lot.notes ? (
                    <span className="preserve-lines">{lot.notes}</span>
                  ) : (
                    <NotRecordedInline
                      onAction={() => {
                        onEdit({
                          currentTarget: document.activeElement,
                        } as never);
                      }}
                    />
                  ),
                },
              ]}
            />
            {showIdHistory && (
              <IdentificationCard
                kind="seed_lot"
                recordId={lot.id}
                recordLabel={lotTitle}
                currentIdentityId={lot.botanical_identity_id}
                identities={identities}
                refreshKey={`${lot.updated_at}:${String(identificationVersion ?? 0)}`}
                onRequestReidentify={onReidentify}
                onChanged={onIdentificationChanged}
                onIdentityCreated={onIdentityCreated}
              />
            )}
            {lot.harvest_conversion_id && (
              <div className="seed-overview-conversion">
                <ConversionHistory
                  kind="seed_lot_id"
                  id={lot.id}
                  onChanged={onConversionChanged}
                />
              </div>
            )}
          </div>
          <ActivityTimeline
            compact
            entries={activityEntries}
            planHref="#/schedule"
            onViewAll={() => {
              selectTab("activity");
            }}
          />
        </div>
      )}
      {tab === "sowings" && (
        <div
          id="panel-sowings"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-sowings"
        >
          <RelatedSowings sowings={sowingsForLot} />
        </div>
      )}
      {tab === "activity" && (
        <div
          id="panel-activity"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-activity"
        >
          <ActivityTimeline entries={activityEntries} planHref="#/schedule" />
          <MoveHistoryCard
            kind="seed_lot"
            recordId={lot.id}
            refreshKey={lot.updated_at}
          />
          <RecordAlmanac
            kind="seed_lot"
            id={lot.id}
            current={lot.lifecycle === "active"}
          />
        </div>
      )}
      {tab === "lineage" && (
        <div
          id="panel-lineage"
          className="detail-tab-panel"
          role="tabpanel"
          aria-labelledby="tab-lineage"
        >
          <LineagePanel kind="seed-lots" id={lot.id} />
          <PedigreePanel
            endpoint="seed-lots"
            id={lot.id}
            refreshKey={lot.updated_at}
          />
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
            key={lot.id}
            presentation="compact"
            target="seed_lot"
            targetId={lot.id}
            targetLabel={lotTitle}
            primaryPhoto={lot.primary_photo}
            onPrimaryChanged={onPrimaryChanged}
          />
        </div>
      )}
    </section>
  );
}

const seedPage = {
  eyebrow: t("seedLotScreen.collection"),
  title: t("seedLotScreen.seeds"),
  directory: true,
  titleId: "seeds-title",
  description: t("seedLotScreen.yourSeedsStockAndStorage"),
};

export function SeedLotScreen({
  initialId,
  initialTab,
  initialIdentityId,
  initialOrderId,
  startCreating = false,
}: {
  initialId?: string;
  initialTab?: string;
  initialIdentityId?: string;
  initialOrderId?: string;
  startCreating?: boolean;
} = {}) {
  const recordName = useRecordName();

  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const presentation = useDirectoryPresentation("seed_lots");
  const DirectoryItem =
    presentation.view === "list" ? DirectoryRow : DirectoryCard;
  const directoryList = useRef<HTMLUListElement | null>(null);

  const [inventory, setInventory] = useState<InventoryState>({
    status: "loading",
  });
  const [references, setReferences] = useState<References | null>(null);
  const scientificNames = useMemo(
    () =>
      new Map<string, string>(
        references?.identities.map((identity) => [
          identity.id,
          identity.scientific_name,
        ]) ?? [],
      ),
    [references],
  );
  usePublishRecordIdentities(references?.identities);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialId ?? null,
  );
  const [detailOpen, setDetailOpen] = useState(Boolean(initialId));
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
    focusFirst: focusCreation,
  } = useCreationDisclosure();

  const [editing, setEditing] = useState(false);
  const [reidentifyOpen, setReidentifyOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [locationCorrection, setLocationCorrection] = useState(false);
  const [identificationVersion, setIdentificationVersion] = useState(0);
  const [form, setForm] = useState<FormState>(blankForm);
  const [formResetVersion, setFormResetVersion] = useState(0);
  const formElement = useRef<HTMLFormElement>(null);
  const addAnother = useRef(false);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const view = useDirectoryView("seed_lots", () => {
    setSelectedId(null);
    setDetailOpen(false);
    setEditing(false);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    closeCreation({ returnFocus: false });
  });
  const filter = view.state.lifecycle;
  const setFilter = (value: "active" | "history" | "all") => {
    view.update("lifecycle", value);
  };
  const identityFilter = view.state.identity_id;
  const search = view.state.q;
  const setSearch = (value: string) => {
    view.update("q", value);
  };
  const [context, setContext] = useState<{
    kind: ContextKind;
    query: string;
  } | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextSaving, setContextSaving] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const contextTrigger = useRef<HTMLElement | null>(null);
  const contextualCreationKey = useRef<string | null>(null);
  const [candidateOrderId, setCandidateOrderId] = useState("");
  const [purchaseConfirmation, setPurchaseConfirmation] =
    useState<PurchaseApply | null>(null);
  const [creationPurchaseContext, setCreationPurchaseContext] =
    useState<AcquisitionContext | null>(null);
  const creationCsrf = activeCsrfToken(auth.state);
  const [orderContext, setOrderContext] = useState<OrderDetail | null>(null);
  const [orderContextError, setOrderContextError] = useState(false);
  const [lastSelectedId, setLastSelectedId] = useState(selectedId);
  if (lastSelectedId !== selectedId) {
    setLastSelectedId(selectedId);
    setReidentifyOpen(false);
    setMoveOpen(false);
    setLocationCorrection(false);
    setContext(null);
    setContextError(null);
    setCandidateOrderId("");
    setPurchaseConfirmation(null);
  }
  const editBaseline = useRef("");
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const directEditHandled = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("seedLotScreen.discardUnsavedSeedLotChanges"),
  });
  const isEditModal = editing && Boolean(selectedId);
  const isCreatePage = editing && !selectedId;
  const edit = useEditRoute({
    routeIsEdit: isEditModal || initialTab === "edit",
    canClose: () =>
      !(
        save.status === "saving" ||
        contextSaving ||
        Boolean(context) ||
        Boolean(candidateOrderId) ||
        reidentifyOpen
      ),
    isDirty: () =>
      JSON.stringify(form) !== editBaseline.current ||
      hasDateDraft(formElement.current),
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      setEditing(false);
      setSave((current) =>
        current.status === "success" ? current : { status: "idle" },
      );
    },
    detailHash: selectedId ? `#/seeds/${selectedId}` : undefined,
  });
  const lastRouteId = useRef(initialId);
  useEffect(() => {
    if (lastRouteId.current === initialId) return;
    lastRouteId.current = initialId;
    directEditHandled.current = false;
    if (initialId && initialId === selectedId) {
      const timeout = window.setTimeout(() => {
        setDetailOpen(true);
      }, 0);
      return () => {
        window.clearTimeout(timeout);
      };
    }
    const timeout = window.setTimeout(() => {
      if (initialId) setSelectedId(initialId);
      setDetailOpen(Boolean(initialId));
      setEditing(false);
      setForm(blankForm());
      setFormResetVersion((value) => value + 1);
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [initialId, selectedId, isEditModal, closeCreation]);

  useEffect(() => {
    if (!initialOrderId || !startCreating || !creationCsrf || !authorized)
      return;
    const controller = new AbortController();
    getOrder(initialOrderId, 0, capability, controller.signal)
      .then(async (order) => {
        const review = await previewPurchase(
          initialOrderId,
          {},
          capability,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const result = await applyPurchase(
          initialOrderId,
          {
            context: review.current,
            expected_order_updated_at: review.order.updated_at,
            use_order_supplier: true,
            use_order_date: false,
          },
          creationCsrf,
          capability,
          controller.signal,
        );
        // applyPurchase carries the same AbortSignal through the draft-only request.
        controller.signal.throwIfAborted();
        setOrderContext(order);
        setCreationPurchaseContext(result.context);
        setPurchaseConfirmation(result.confirmation);
        setOrderContextError(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setOrderContextError(true);
      });
    return () => {
      controller.abort();
    };
  }, [
    initialOrderId,
    startCreating,
    attempt,
    creationCsrf,
    authorized,
    capability,
    sessionExpired,
  ]);
  const previousCreateRoute = useRef(startCreating);
  useEffect(() => {
    if (previousCreateRoute.current && !startCreating && creationExpanded) {
      setEditing(false);
      setDetailOpen(false);
      setSave({ status: "idle" });
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) contextualCreationKey.current = null;
  }, [startCreating, creationExpanded, closeCreation]);
  useCollectionPageReturnFocus(Boolean(references) && !editing);

  const createKey = `${initialIdentityId ?? ""}:${initialOrderId ?? ""}`;
  useEffect(() => {
    if (
      !startCreating ||
      !references ||
      (initialOrderId && (!orderContext || !creationPurchaseContext)) ||
      contextualCreationKey.current === createKey
    )
      return;
    contextualCreationKey.current = createKey;
    setSelectedId(null);
    setEditing(true);
    setDetailOpen(true);
    setForm({
      ...blankForm(),
      botanicalIdentityId: initialIdentityId ?? "",
      ...(creationPurchaseContext
        ? {
            orderId: creationPurchaseContext.order_id ?? "",
            supplierId: creationPurchaseContext.supplier_id ?? "",
            sourceKind: creationPurchaseContext.source_kind,
            provenanceAnswer: answerForSource(
              creationPurchaseContext.source_kind,
            ),
            acquisitionDate: creationPurchaseContext.acquisition_date ?? null,
          }
        : {}),
    });
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }, [
    createKey,
    initialIdentityId,
    initialOrderId,
    orderContext,
    creationPurchaseContext,
    openCreation,
    references,
    startCreating,
  ]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    Promise.all([
      listSeedLots(capability, controller.signal),
      listBotanicalIdentities(capability, controller.signal),
      listSuppliers(capability, controller.signal),
      listLocations(capability, controller.signal),
      listGeographicPlaces(capability, controller.signal),
      listProvenanceSites(capability, controller.signal),
    ])
      .then(([lots, identities, suppliers, locations, places, sites]) => {
        setInventory({ status: "ready", lots });
        setReferences({ identities, suppliers, locations, places, sites });
        setSelectedId((current) =>
          current && lots.some(({ id }) => id === current) ? current : null,
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setInventory({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
  }, [save]);

  const lots = useMemo(
    () => (inventory.status === "ready" ? inventory.lots : []),
    [inventory],
  );
  const selected = lots.find(({ id }) => id === selectedId) ?? null;
  const unavailable = Boolean(
    initialId && !lots.some(({ id }) => id === initialId),
  );
  useRecordDetailFocus({
    recordKey: detailOpen ? (selectedId ?? initialId ?? null) : null,
    detailReady:
      inventory.status === "ready" && (selected !== null || unavailable),
    directoryReady: inventory.status === "ready",
    paused: editing || creationExpanded,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: "seed-search",
  });
  useEffect(() => {
    if (initialTab !== "edit") {
      directEditHandled.current = false;
      return;
    }
    if (directEditHandled.current || !selected) return;
    directEditHandled.current = true;
    const timeout = window.setTimeout(() => {
      const values = formFrom(selected);
      editBaseline.current = JSON.stringify(values);
      setForm(values);
      setFormResetVersion((value) => value + 1);
      setEditing(true);
      setDetailOpen(true);
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [initialTab, selected]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return lots.filter((lot) => {
      if (identityFilter && lot.botanical_identity_id !== identityFilter)
        return false;
      const lifecycleMatch =
        filter === "all" ||
        (filter === "active"
          ? lot.lifecycle === "active"
          : lot.lifecycle !== "active");
      const textMatch =
        !query ||
        [
          lot.botanical_identity.display_label,
          lot.label,
          lot.supplier?.name,
          lot.location?.display_path,
          lot.material_provenance?.display_path,
        ].some((value) => value?.toLocaleLowerCase().includes(query));
      return lifecycleMatch && textMatch;
    });
  }, [identityFilter, filter, lots, search]);

  const ordered = sortDirectory(
    filtered,
    view.state.sort,
    (lot) => recordName(lot, ""),
    (lot) => lot.acquisition_date ?? lot.harvest_date,
  );
  const pagination = useDirectoryPagination(
    ordered,
    JSON.stringify(view.state) + ordered.map((record) => record.id).join(","),
  );
  const visible = pagination.visible;
  const bulkChoices = visible.map((lot) => ({
    kind: "seed_lot" as const,
    id: lot.id,
    label: t("seedLotScreen.seedLotRecordName", {
      recordName: recordName(lot, t("seedLotScreen.unlabelledSeedLot")),
    }),
    eligible: lot.lifecycle === "active",
  }));
  const bulk = useBulkSelection(
    JSON.stringify(view.state) + String(initialId) + String(editing),
    bulkChoices,
    true,
  );
  if (!references && inventory.status === "loading") {
    return (
      <section
        className="workspace seeds-workspace"
        aria-labelledby="seeds-title"
      >
        {initialId ? (
          <span className="sr-only" id={seedPage.titleId}>
            {seedPage.title}
          </span>
        ) : (
          <PageFrame {...seedPage} />
        )}
        {initialId ? (
          <DetailLoading
            eyebrow={t("seedLotScreen.seedLot")}
            label={t("seedLotScreen.loadingSeedInventory")}
            parents={[
              { label: t("seedLotScreen.collection"), href: "#/dashboard" },
              { label: t("seedLotScreen.seeds"), href: "#/seeds" },
            ]}
            className="seed-detail"
          />
        ) : (
          <p role="status">{t("seedLotScreen.loadingSeedInventory")}</p>
        )}
      </section>
    );
  }
  if (inventory.status === "error" || !references) {
    return (
      <section
        className="workspace seeds-workspace"
        aria-labelledby="seeds-title"
      >
        {initialId ? (
          <span className="sr-only" id={seedPage.titleId}>
            {seedPage.title}
          </span>
        ) : (
          <PageFrame {...seedPage} />
        )}
        <div className="notice notice--error" role="alert">
          <p>{t("seedLotScreen.florabaseCouldNotLoadThe")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("seedLotScreen.retry")}
          </button>
        </div>
      </section>
    );
  }
  if (unavailable && !editing) {
    return (
      <section
        className="workspace seeds-workspace"
        aria-labelledby="seeds-title"
      >
        <span className="sr-only" id={seedPage.titleId}>
          {seedPage.title}
        </span>
        <RecordNotFound
          kind="seed_lot"
          directoryHref="#/seeds"
          directoryLabel={t("seedLotScreen.seeds")}
          headingRef={detailHeading}
        />
      </section>
    );
  }
  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = save.status === "saving";

  function startCreate() {
    openCollectionPage("#/seeds?action=create");
    setPurchaseConfirmation(null);
    setCandidateOrderId("");
    setSelectedId(null);
    setEditing(true);
    setDetailOpen(true);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }
  function startEdit(lot: SeedLotResponse, trigger: HTMLButtonElement) {
    editTrigger.current = trigger;
    directEditHandled.current = true;
    setPurchaseConfirmation(null);
    setCandidateOrderId("");
    if (creationExpanded) closeCreation({ returnFocus: false });
    setSelectedId(lot.id);
    setEditing(true);
    const values = formFrom(lot);
    editBaseline.current = JSON.stringify(values);
    setForm(values);
    setFormResetVersion((value) => value + 1);
    setLocationCorrection(false);
    edit.open(`#/seeds/${lot.id}?tab=edit`);
    setSave({ status: "idle" });
  }
  function openContext(kind: ContextKind, query: string) {
    contextTrigger.current = document.activeElement as HTMLElement | null;
    setContext({ kind, query });
    setContextError(null);
  }
  function closeContext() {
    setContext(null);
    setContextError(null);
    window.setTimeout(() => contextTrigger.current?.focus(), 0);
  }

  async function refreshLots(authoritative: SeedLotResponse) {
    setInventory((current) => {
      if (current.status !== "ready") return current;
      const exists = current.lots.some(({ id }) => id === authoritative.id);
      return {
        status: "ready",
        lots: exists
          ? current.lots.map((lot) =>
              lot.id === authoritative.id ? authoritative : lot,
            )
          : [...current.lots, authoritative],
      };
    });
    const refreshed = await listSeedLots(capability);
    setInventory({ status: "ready", lots: refreshed });
    setSelectedId(authoritative.id);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const another = addAnother.current;
    addAnother.current = false;
    if (pending) return;
    const quantity = Number(form.quantityValue);
    const errors: string[] = [];
    if (!form.botanicalIdentityId)
      errors.push(t("seedLotScreen.chooseABotanicalIdentity"));
    if (form.quantityValue && (!Number.isFinite(quantity) || quantity < 0))
      errors.push(t("seedLotScreen.enterANonNegativeQuantity"));
    if (
      form.quantityValue &&
      quantity === 0 &&
      (form.lifecycle !== "exhausted" || form.quantityApproximate)
    )
      errors.push(t("seedLotScreen.aKnownZeroQuantityIs"));
    if (
      form.quantityUnit === "seeds" &&
      form.quantityValue &&
      !Number.isInteger(quantity)
    )
      errors.push(t("seedLotScreen.seedCountMustBeA"));
    errors.push(
      ...invalidDateControls(event.currentTarget).map(
        (control) => control.validationMessage,
      ),
    );
    if (errors.length) {
      setSave({ status: "error", messages: errors });
      return;
    }
    if (!selected && form.orderId && !purchaseConfirmation) {
      setCandidateOrderId(form.orderId);
      setSave({
        status: "error",
        field: "order_id",
        messages: [t("seedLotScreen.reviewPurchaseContextBeforeCreating")],
      });
      return;
    }
    if (!csrfToken) return;
    const wasCreating = !selected;
    setSave({ status: "saving" });
    try {
      const payload = payloadFrom(form);
      if (selected?.harvest_conversion_id) {
        payload.producer_plant_id = selected.producer_plant_id;
        payload.producer_plant_group_id = selected.producer_plant_group_id;
      }
      const lot = selected
        ? await updateSeedLot(
            selected.id,
            locationEdit(payload, locationCorrection),
            csrfToken,
            capability,
          )
        : form.orderId && purchaseConfirmation
          ? await createPurchaseLot(
              form.orderId,
              withAcquisition(payload, form),
              purchaseConfirmation,
              csrfToken,
              capability,
            )
          : await createSeedLot(
              withAcquisition(payload, form),
              csrfToken,
              capability,
            );
      await refreshLots(lot);
      if (wasCreating && another) {
        // Stay in the create form; keep only the botanical identity for the next lot.
        setSelectedId(null);
        setPurchaseConfirmation(null);
        setCandidateOrderId("");
        setForm({
          ...blankForm(),
          botanicalIdentityId: form.botanicalIdentityId,
        });
        setFormResetVersion((value) => value + 1);
        setSave({
          status: "success",
          message: t("seedLotScreen.seedLotWasAddedTo"),
        });
        window.setTimeout(focusCreation, 0);
        return;
      }
      if (wasCreating) {
        setEditing(false);
        setDetailOpen(true);
        closeCreation({ returnFocus: false });
      } else {
        edit.close(true);
      }
      setSave({
        status: "success",
        message: selected
          ? t("seedLotScreen.seedLotChangesWereSaved")
          : t("seedLotScreen.seedLotWasAddedToThe"),
      });
      if (wasCreating) {
        setRecordRoute(`#/seeds/${lot.id}`, true);
        window.setTimeout(() => detailHeading.current?.focus(), 0);
      }
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
        return;
      }
      const orderError =
        error instanceof ApiError ? seedLotOrderError(error) : undefined;
      if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 422) {
        setSave({
          status: "error",
          messages: seedLotValidationMessages(error),
          field: firstValidationField(error),
        });
      } else if (orderError)
        setSave({ status: "error", messages: [orderError], field: "order_id" });
      else if (error instanceof ApiError && error.status === 403)
        setSave({
          status: "error",
          messages: [t("seedLotScreen.florabaseCouldNotAuthorizeThis")],
        });
      else
        setSave({
          status: "error",
          messages: [t("seedLotScreen.florabaseCouldNotSaveOr")],
        });
    }
  }

  async function submitContext(
    event: SyntheticEvent<HTMLFormElement, SubmitEvent>,
  ) {
    event.preventDefault();
    if (!context || contextSaving || !csrfToken) return;
    const data = new FormData(event.currentTarget);
    const value = (name: string) => {
      const item = data.get(name);
      return typeof item === "string" ? item : "";
    };
    setContextSaving(true);
    setContextError(null);
    try {
      if (context.kind === "identity") {
        const identity = await createBotanicalIdentity(
          {
            scientific_name: value("scientific_name"),
            cultivar_name: value("cultivar_name") || null,
            common_name: value("common_name") || null,
          },
          csrfToken,
          capability,
        );
        const identities = await listBotanicalIdentities(capability);
        setReferences((current) => current && { ...current, identities });
        setForm((current) => ({
          ...current,
          botanicalIdentityId: identity.id,
        }));
      } else if (context.kind === "supplier") {
        const supplier = await createSupplier(
          {
            name: value("name"),
            kind: value("kind") as
              | "seller"
              | "nursery"
              | "supermarket"
              | "person"
              | "exchange"
              | "other",
          },
          csrfToken,
          capability,
        );
        const suppliers = await listSuppliers(capability);
        setReferences((current) => current && { ...current, suppliers });
        setForm((current) => ({ ...current, supplierId: supplier.id }));
      } else if (context.kind === "location") {
        const location = await createLocation(
          { name: value("name"), parent_id: value("parent_id") || null },
          csrfToken,
          capability,
        );
        const locations = await listLocations(capability);
        setReferences((current) => current && { ...current, locations });
        setForm((current) => ({ ...current, locationId: location.id }));
      } else {
        const place = await createGeographicPlace(
          {
            name: value("name"),
            parent_id: value("parent_id"),
            place_type: "other_named_area",
          },
          csrfToken,
          capability,
        );
        const places = await listGeographicPlaces(capability);
        setReferences((current) => current && { ...current, places });
        setForm((current) => ({
          ...current,
          materialProvenancePlaceId: place.id,
        }));
      }
      closeContext();
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) return;
      if (error instanceof ApiError && error.status === 401)
        auth.sessionExpired();
      else if (
        context.kind === "identity" &&
        error instanceof ApiError &&
        error.status === 409
      ) {
        const id = conflictExistingId(error);
        if (id) {
          try {
            const identity = await getBotanicalIdentity(id, capability);
            setReferences(
              (current) =>
                current && {
                  ...current,
                  identities: [
                    ...current.identities.filter((item) => item.id !== id),
                    identity,
                  ],
                },
            );
            setForm((current) => ({ ...current, botanicalIdentityId: id }));
            closeContext();
          } catch {
            setContextError(
              t("seedLotScreen.thatBotanicalIdentityAlreadyExists"),
            );
          }
        } else
          setContextError(
            t("seedLotScreen.thatBotanicalIdentityAlreadyExistsSearch"),
          );
      } else if (error instanceof ApiError && error.status === 422) {
        const messages =
          context.kind === "identity"
            ? validationMessages(error)
            : context.kind === "supplier"
              ? supplierValidationMessages(error)
              : context.kind === "location"
                ? locationValidationMessages(error)
                : geographyValidationMessages(error);
        setContextError(messages.join(" "));
      } else if (error instanceof ApiError && error.status === 403)
        setContextError(
          t("seedLotScreen.florabaseCouldNotAuthorizeThisReference"),
        );
      else setContextError(t("seedLotScreen.florabaseCouldNotCreateThis"));
    } finally {
      setContextSaving(false);
    }
  }

  const lifecycleField = (
    <div className="field">
      <label htmlFor="lifecycle">{t("seedLotScreen.lifecycle")}</label>
      <select
        id="lifecycle"
        value={form.lifecycle}
        disabled={pending || selected?.lifecycle === "reversed"}
        onChange={(event) => {
          const lifecycle = event.currentTarget.value as SeedLotLifecycle;
          setForm((current) => ({
            ...current,
            lifecycle,
          }));
        }}
      >
        {Object.entries(lifecycleLabels)
          .filter(
            ([value]) =>
              value !== "reversed" || selected?.lifecycle === "reversed",
          )
          .map(([value, label]) => (
            <option value={value} key={value}>
              {label}
            </option>
          ))}
      </select>
      <small>{t("seedLotScreen.useExhaustedForAnExact")}</small>
    </div>
  );

  // ACQUISITION-001: the create form opens with "Where did it come from?"; edits keep the
  // Source select. Both send the same source and purchase columns as before.
  function answerProvenance(answer: ProvenanceAnswer) {
    const shown = revealedFields(answer);
    setPurchaseConfirmation(null);
    setForm((current) => ({
      ...current,
      provenanceAnswer: answer,
      sourceKind: seedLotSource(answer),
      sourceDetail: answer === "other" ? current.sourceDetail : "",
      supplierId: shown.supplier ? current.supplierId : "",
      orderId: shown.order ? current.orderId : "",
    }));
  }

  const sourceDetailField = (
    <div className="field">
      <label htmlFor="source-detail">{t("seedLotScreen.sourceDetail")} </label>
      <input
        id="source-detail"
        value={form.sourceDetail}
        disabled={pending}
        onChange={(event) => {
          const value = event.currentTarget.value;
          setForm((current) => ({
            ...current,
            sourceDetail: value,
          }));
        }}
      />
    </div>
  );

  const supplierPicker = (
    <ReferencePicker
      label={t("seedLotScreen.supplier")}
      help={t("seedLotScreen.supplierDoesNotEstablishIts")}
      disabled={pending}
      choices={references.suppliers.map((item) => ({
        id: item.id,
        label: item.name,
        retired: Boolean(item.retired_at),
      }))}
      value={form.supplierId}
      onChange={(id) => {
        setForm((current) => ({
          ...current,
          supplierId: id,
        }));
        setPurchaseConfirmation(null);
      }}
      onCreate={(query) => {
        openContext("supplier", query);
      }}
      createLabel={t("seedLotScreen.createSupplier")}
    />
  );

  const acquisitionDateField = (
    <div className="acquisition-date-slot">
      <PartialDateField
        id="acquisition"
        label={t("seedLotScreen.acquisitionDate")}
        helpText={t("seedLotScreen.doNotInventAMissing")}
        value={form.acquisitionDate}
        onChange={(value) => {
          setForm((current) => ({
            ...current,
            acquisitionDate: value,
          }));
          setPurchaseConfirmation(null);
        }}
        disabled={pending}
      />
    </div>
  );

  const orderPicker = (
    <OrderPicker
      independentFields={
        <>
          {supplierPicker}
          {acquisitionDateField}
        </>
      }
      retainedKnowledge={
        <div
          className="acquisition-retained"
          aria-label={t("seedLotScreen.recordedSeedLotKnowledge")}
        >
          <strong>{t("seedLotScreen.recordedOnThisSeedLot")}</strong>
          <p>
            {t("seedLotScreen.supplierColon")}{" "}
            {references.suppliers.find((item) => item.id === form.supplierId)
              ?.name ??
              (form.supplierId
                ? ((selected?.supplier_id === form.supplierId
                    ? selected.supplier?.name
                    : null) ?? t("seedLotScreen.recordedSupplier"))
                : t("seedLotScreen.notRecorded"))}{" "}
            {t("seedLotScreen.acquisitionDateDateLabel", {
              dateLabel: dateLabel(form.acquisitionDate),
            })}
          </p>
        </div>
      }
      reviewAction={
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={() => {
            setCandidateOrderId(form.orderId);
          }}
        >
          {t("seedLotScreen.reviewPurchaseContextUseOrder")}
        </button>
      }
      value={form.orderId}
      supplierId={form.supplierId}
      refreshKey={purchaseConfirmation?.expected_order_updated_at}
      disabled={pending}
      onChange={(id) => {
        if (id) setCandidateOrderId(id);
        else {
          setForm((current) => ({
            ...current,
            orderId: "",
          }));
          setPurchaseConfirmation(null);
        }
      }}
    />
  );

  const formNode = editing ? (
    <form
      ref={formElement}
      className="seed-form collection-form"
      onClickCapture={(event) => {
        if (!selected || !(event.target instanceof Element)) return;
        const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
        if (
          link &&
          link.target !== "_blank" &&
          link.hash !== window.location.hash
        ) {
          event.preventDefault();
          const targetHash = link.hash;
          edit.requestDeparture(() => {
            window.location.hash = targetHash;
          });
        }
      }}
      onSubmit={(event) => void submit(event)}
      noValidate
    >
      <Breadcrumbs
        items={[
          ...(!selected
            ? [{ label: t("seedLotScreen.collection"), href: "#/dashboard" }]
            : []),
          { label: t("seedLotScreen.seeds"), href: "#/seeds" },
          {
            label: selected
              ? t("seedLotScreen.editSeedLot")
              : t("seedLotScreen.new"),
          },
        ]}
      />
      <PageFrame
        headerOnly
        keepMobileTitle
        eyebrow={t("seedLotScreen.seedLot")}
        headingLevel={selected ? 2 : 1}
        title={
          selected
            ? t("seedLotScreen.editName", {
                name: recordName(selected, t("seedLotScreen.seedLotLower")),
              })
            : t("seedLotScreen.addSeedLot")
        }
        description={
          selected && (
            <DetailContext
              items={[
                {
                  label: t("seedLotScreen.botanicalIdentity"),
                  value: formatQualifiedName(
                    selected.botanical_identity.display_label,
                    selected.identification_qualifier,
                  ),
                },
              ]}
            />
          )
        }
      />
      {!selected && (
        <p className="seed-create-description">
          {t("seedLotScreen.recordAPhysicalSeedLot")}
        </p>
      )}
      {save.status === "error" && (
        <div
          className="notice notice--error"
          role="alert"
          tabIndex={-1}
          ref={feedback}
        >
          <ul>
            {save.messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        </div>
      )}
      <FormSections
        resetKey={`${selectedId ?? "new"}:${String(formResetVersion)}`}
        mode={selected ? "edit" : "page"}
        disabled={pending}
        error={save.status === "error" ? save : undefined}
        errorFields={[
          invalidDateErrorField,
          { match: /order/i, selector: "#seed-order" },
          {
            match: /location|storage/i,
            selector: '[data-form-panel="inventory"] [role="combobox"]',
          },
          {
            match: /supplier/i,
            selector: '[data-form-panel="acquisition"] [role="combobox"]',
          },
          {
            match: /provenance site/i,
            selector:
              '[data-form-panel="origin"] .field:last-child [role="combobox"]',
          },
          {
            match: /provenance/i,
            selector: '[data-form-panel="origin"] [role="combobox"]',
          },
          { match: /identity/i, selector: '[role="combobox"]' },
          {
            match: /quantity|seed count/i,
            selector: '[aria-label="Quantity value"]',
          },
          { match: /label/i, selector: "#lot-label" },
          { match: /source detail/i, selector: "#source-detail" },
          { match: /source/i, selector: "#source-kind" },
          { match: /acquisition/i, selector: "#acquisition-year" },
          { match: /harvest/i, selector: "#harvest-year" },
          { match: /viability/i, selector: "#viability-year" },
          { match: /notes/i, selector: "#seed-notes" },
          { match: /lifecycle/i, selector: "#lifecycle" },
        ]}
        panels={[
          {
            id: "essentials",
            label: selected
              ? t("seedLotScreen.essentials")
              : t("seedLotScreen.identity"),
            content: (
              <>
                {selected ? (
                  <ReadOnlyIdentityField
                    displayLabel={formatQualifiedName(
                      selected.botanical_identity.display_label,
                      selected.identification_qualifier,
                    )}
                    disabled={pending}
                    onReidentify={() => {
                      setReidentifyOpen(true);
                    }}
                  />
                ) : (
                  <ReferencePicker
                    label={t("seedLotScreen.botanicalIdentity")}
                    help={t("seedLotScreen.aSharedBotanicalIdentityKeeps")}
                    required
                    disabled={pending}
                    choices={references.identities.map((item) =>
                      botanicalIdentityChoice(item),
                    )}
                    value={form.botanicalIdentityId}
                    onChange={(id) => {
                      setForm((current) => ({
                        ...current,
                        botanicalIdentityId: id,
                      }));
                    }}
                    onCreate={(query) => {
                      openContext("identity", query);
                    }}
                    createLabel={t("seedLotScreen.createIdentity")}
                  />
                )}
                {!selected && (
                  <p className="field-help seed-task-hint">
                    {t("seedLotScreen.oneSeedLotRepresentsOne")}
                  </p>
                )}

                <div className="field">
                  <label htmlFor="lot-label">
                    {t("seedLotScreen.lotLabel")}
                  </label>
                  <input
                    id="lot-label"
                    value={form.label}
                    disabled={pending}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setForm((current) => ({
                        ...current,
                        label: value,
                      }));
                    }}
                  />
                </div>
                {selected && lifecycleField}
              </>
            ),
          },
          {
            id: "inventory",
            label: t("seedLotScreen.inventory"),
            content: (
              <>
                <fieldset
                  aria-describedby="seed-quantity-help"
                  className="quantity-field"
                >
                  <legend>{t("seedLotScreen.quantity")}</legend>
                  <div className="quantity-controls">
                    <input
                      aria-label={t("seedLotScreen.quantityValue")}
                      inputMode="decimal"
                      value={form.quantityValue}
                      disabled={pending}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setForm((current) => ({
                          ...current,
                          quantityValue: value,
                        }));
                      }}
                    />
                    <select
                      aria-label={t("seedLotScreen.quantityUnit")}
                      value={form.quantityUnit}
                      disabled={pending}
                      onChange={(event) => {
                        const value = event.currentTarget
                          .value as FormState["quantityUnit"];
                        setForm((current) => ({
                          ...current,
                          quantityUnit: value,
                        }));
                      }}
                    >
                      <option value="seeds">
                        {t("seedLotScreen.seedsLowercase")}
                      </option>
                      <option value="g">g</option>
                      <option value="mg">mg</option>
                    </select>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={form.quantityApproximate}
                        disabled={pending || !form.quantityValue}
                        onChange={(event) => {
                          const checked = event.currentTarget.checked;
                          setForm((current) => ({
                            ...current,
                            quantityApproximate: checked,
                          }));
                        }}
                      />
                      {t("seedLotScreen.approximately")}
                    </label>
                  </div>
                  <FieldHelp id="seed-quantity-help">
                    {t("seedLotScreen.enterAValueOnlyWhen")}
                  </FieldHelp>
                </fieldset>

                {!selected && lifecycleField}
                {(() => {
                  const picker = (
                    <ReferencePicker
                      label={t("seedLotScreen.storageLocation")}
                      help={t("seedLotScreen.whereThisSeedlotIsCurrently")}
                      disabled={pending}
                      choices={locationsForScope(
                        references.locations,
                        "seed_lots",
                      ).map((item) => ({
                        id: item.id,
                        label: item.display_path,
                        retired: Boolean(item.retired_at),
                      }))}
                      value={form.locationId}
                      onChange={(id) => {
                        setForm((current) => ({
                          ...current,
                          locationId: id,
                        }));
                      }}
                      onCreate={(query) => {
                        openContext("location", query);
                      }}
                      createLabel={t("seedLotScreen.createLocation")}
                    />
                  );
                  return selected ? (
                    <ReadOnlyLocationField
                      label={t("seedLotScreen.storageLocation")}
                      displayLabel={selected.location?.display_path ?? null}
                      disabled={pending}
                      onMove={
                        selected.lifecycle === "active"
                          ? () => {
                              setMoveOpen(true);
                            }
                          : undefined
                      }
                      correcting={locationCorrection}
                      onCorrectingChange={(open) => {
                        setLocationCorrection(open);
                        if (!open)
                          setForm((current) => ({
                            ...current,
                            locationId: selected.location_id ?? "",
                          }));
                      }}
                    >
                      {picker}
                    </ReadOnlyLocationField>
                  ) : (
                    picker
                  );
                })()}
              </>
            ),
          },
          {
            id: "acquisition",
            label: t("seedLotScreen.acquisition"),
            content: (
              <>
                {selected && (
                  <>
                    <div className="field">
                      <label htmlFor="source-kind">
                        {t("seedLotScreen.source")}
                      </label>
                      <select
                        id="source-kind"
                        value={form.sourceKind}
                        disabled={
                          pending || Boolean(selected.harvest_conversion_id)
                        }
                        onChange={(event) => {
                          setPurchaseConfirmation(null);
                          const value = event.currentTarget
                            .value as SeedLotSourceKind;
                          setForm((current) => ({
                            ...current,
                            sourceKind: value,
                            sourceDetail:
                              value === "other" ? current.sourceDetail : "",
                          }));
                        }}
                      >
                        {Object.entries(sourceLabels).map(([value, label]) => (
                          <option value={value} key={value}>
                            {value === "self_collected" &&
                            form.provenanceAnswer === "wild"
                              ? WILD_LABEL
                              : label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {form.sourceKind === "other" && sourceDetailField}
                  </>
                )}
                {selected && (
                  <LinkedAcquisition
                    kind="seed_lot"
                    recordId={selected.id}
                    acquisition={selected.acquisition}
                    disabled={pending}
                    onChanged={() => {
                      void listSeedLots(capability)
                        .then((lots) => {
                          setInventory({ status: "ready", lots });
                        })
                        .catch(() => undefined);
                    }}
                  />
                )}
                {selected ? (
                  orderPicker
                ) : (
                  <ProvenanceQuestion
                    answer={form.provenanceAnswer}
                    onAnswer={answerProvenance}
                    accession={form.accession}
                    onAccession={(accession) => {
                      setForm((current) => ({ ...current, accession }));
                    }}
                    disabled={pending}
                    slots={{
                      detail: sourceDetailField,
                      supplier:
                        form.provenanceAnswer === "bought"
                          ? undefined
                          : supplierPicker,
                      order: (
                        <>
                          {orderPicker}
                          <label className="checkbox-label">
                            <input
                              type="checkbox"
                              checked={form.sourceKind === "purchased_fruit"}
                              disabled={pending}
                              onChange={(event) => {
                                const fruit = event.currentTarget.checked;
                                setPurchaseConfirmation(null);
                                setForm((current) => ({
                                  ...current,
                                  sourceKind: seedLotSource("bought", {
                                    fruit,
                                  }),
                                }));
                              }}
                            />
                            {t("seedLotScreen.seedsFromPurchasedFruit")}
                          </label>
                        </>
                      ),
                      own: (
                        <label className="checkbox-label field--full">
                          <input
                            type="checkbox"
                            checked={form.sourceKind === "self_collected"}
                            disabled={pending}
                            onChange={(event) => {
                              const collectedElsewhere =
                                event.currentTarget.checked;
                              setForm((current) => ({
                                ...current,
                                sourceKind: seedLotSource("own", {
                                  collectedElsewhere,
                                }),
                              }));
                            }}
                          />
                          {t("seedLotScreen.iCollectedThemOutsideMy")}
                        </label>
                      ),
                      common:
                        form.provenanceAnswer === "bought"
                          ? undefined
                          : acquisitionDateField,
                    }}
                  />
                )}
              </>
            ),
          },
          {
            id: "origin",
            label: t("seedLotScreen.origin"),
            content: (
              <>
                <ReferencePicker
                  label={t("seedLotScreen.materialProvenance")}
                  help={t("seedLotScreen.whereTheBiologicalMaterialOriginated")}
                  disabled={pending}
                  choices={references.places.map((item) => ({
                    id: item.id,
                    label: item.display_path,
                    retired: Boolean(item.retired_at),
                  }))}
                  value={form.materialProvenancePlaceId}
                  onChange={(id) => {
                    setForm((current) => ({
                      ...current,
                      materialProvenancePlaceId: id,
                    }));
                  }}
                  onCreate={(query) => {
                    openContext("place", query);
                  }}
                  createLabel={t("seedLotScreen.createLocalPlace")}
                />
                <ReferencePicker
                  label={t("seedLotScreen.preciseProvenanceSite")}
                  disabled={pending}
                  choices={references.sites.map((site) => ({
                    id: site.id,
                    label: `${site.geographic_place_path ? `${site.geographic_place_path} → ` : ""}${site.name}`,
                  }))}
                  value={form.provenanceSiteId}
                  onChange={(id) => {
                    setForm((current) => ({
                      ...current,
                      provenanceSiteId: id,
                    }));
                  }}
                />
              </>
            ),
          },
          {
            id: "details",
            label: t("seedLotScreen.seedDetails"),
            content: (
              <>
                <div className="partial-date-grid">
                  <PartialDateField
                    id="harvest"
                    label={t("seedLotScreen.harvestDate")}
                    showHelp={false}
                    value={form.harvestDate}
                    onChange={(value) => {
                      setForm((current) => ({
                        ...current,
                        harvestDate: value,
                      }));
                    }}
                    disabled={pending}
                  />
                  <PartialDateField
                    id="viability"
                    label={t("seedLotScreen.expectedViabilityUntil")}
                    showHelp={false}
                    value={form.expectedViabilityUntil}
                    onChange={(value) => {
                      setForm((current) => ({
                        ...current,
                        expectedViabilityUntil: value,
                      }));
                    }}
                    disabled={pending}
                  />
                </div>

                <div className="field">
                  <label htmlFor="seed-notes">{t("seedLotScreen.notes")}</label>
                  <textarea
                    id="seed-notes"
                    rows={4}
                    value={form.notes}
                    disabled={pending}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      setForm((current) => ({
                        ...current,
                        notes: value,
                      }));
                    }}
                  />
                </div>
              </>
            ),
          },
        ]}
        submit={
          <>
            <button type="submit" disabled={pending}>
              {pending
                ? t("seedLotScreen.saving")
                : selected
                  ? t("seedLotScreen.saveChanges")
                  : t("seedLotScreen.addSeedLot")}
            </button>
            {!selected && (
              <button
                type="submit"
                className="button--secondary"
                disabled={pending}
                onClick={() => {
                  addAnother.current = true;
                }}
              >
                {t("seedLotScreen.saveAndAddAnother")}
              </button>
            )}
          </>
        }
        cancel={
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              if (selected) {
                edit.close();
                return;
              }
              setEditing(false);
              setSave({ status: "idle" });
              setForm(blankForm());
              closeCreation();
              setDetailOpen(false);
              closeCollectionPage("#/seeds");
            }}
          >
            {t("seedLotScreen.cancel")}
          </button>
        }
      />
    </form>
  ) : null;

  const editor =
    isEditModal && selected && formNode ? (
      <EditWorkspace
        returnFocusTo={editTrigger}
        title={t("seedLotScreen.editName", {
          name: recordName(selected, t("seedLotScreen.seedLotLower")),
        })}
        onClose={() => {
          edit.close();
        }}
      >
        {formNode}
      </EditWorkspace>
    ) : null;

  return (
    <DirectoryPage
      titleId="seeds-title"
      className="seeds-workspace"
      header={null}
      content={
        <>
          <div
            className="seed-context-page"
            inert={isEditModal}
            aria-hidden={isEditModal || undefined}
          >
            {detailOpen || isCreatePage ? (
              <span className="sr-only" id={seedPage.titleId}>
                {seedPage.title}
              </span>
            ) : (
              <PageFrame
                {...seedPage}
                tools={
                  <DirectoryTools
                    stableFilterSummary
                    context={
                      identityFilter ? (
                        <a href={`#/identities/${identityFilter}?tab=overview`}>
                          {t("seedLotScreen.returnToBotanicalIdentity")}
                        </a>
                      ) : undefined
                    }
                    onReset={() => {
                      view.replace({
                        ...view.state,
                        lifecycle: "all",
                        identity_id: "",
                      });
                    }}
                    name={t("seedLotScreen.seeds")}
                    search={
                      <DirectorySearch
                        hideLabel
                        id="seed-search"
                        label={t("seedLotScreen.searchSeedInventory")}
                        placeholder={t(
                          "seedLotScreen.searchLotsIdentityOrLocation",
                        )}
                        value={search}
                        onChange={setSearch}
                      />
                    }
                    presentation={
                      <DirectoryViewSwitcher
                        value={presentation.view}
                        onChange={presentation.select}
                      />
                    }
                    sort={
                      <DirectorySortSelect
                        value={view.state.sort}
                        dateLabel={t("seedLotScreen.acquisitionOrHarvestDate")}
                        onChange={(value: DirectorySort) => {
                          view.update("sort", value);
                        }}
                      />
                    }
                    savedViews={
                      <SavedViews
                        presentation="dialog"
                        surface="seed_lots"
                        state={view.savedState}
                      />
                    }
                    filters={
                      <>
                        <BotanicalIdentityFilter
                          choices={Array.from(
                            new Map(
                              lots.map((lot) => [
                                lot.botanical_identity_id,
                                {
                                  id: lot.botanical_identity_id,
                                  label: lot.botanical_identity.display_label,
                                },
                              ]),
                            ).values(),
                          )}
                          value={identityFilter}
                          onChange={(id) => {
                            view.update("identity_id", id);
                          }}
                        />
                        <DirectoryFilterSelect
                          label={t("seedLotScreen.lifecycle")}
                          value={filter}
                          onChange={setFilter}
                          options={[
                            {
                              value: "active",
                              label: t("seedLotScreen.active"),
                            },
                            {
                              value: "history",
                              label: t("seedLotScreen.history"),
                            },
                            { value: "all", label: t("seedLotScreen.all") },
                          ]}
                        />
                      </>
                    }
                    activeFilters={[
                      ...(identityFilter
                        ? [
                            {
                              label: t("seedLotScreen.botanicalIdentity"),
                              value:
                                references.identities.find(
                                  ({ id }) => id === identityFilter,
                                )?.display_label ?? identityFilter,
                              onRemove: () => {
                                view.update("identity_id", "");
                              },
                            },
                          ]
                        : []),
                      ...(filter !== "all"
                        ? [
                            {
                              label: t("seedLotScreen.lifecycle"),
                              value:
                                filter === "active"
                                  ? t("seedLotScreen.active")
                                  : t("seedLotScreen.history"),
                              onRemove: () => {
                                setFilter("all");
                              },
                            },
                          ]
                        : []),
                    ]}
                    actions={
                      <>
                        <ActionButton
                          icon="add"
                          type="button"
                          ref={creationTriggerRef}
                          data-collection-return="create"
                          aria-expanded={creationExpanded}
                          aria-controls="new-seed-lot-panel"
                          onClick={() => {
                            if (creationExpanded) focusCreation();
                            else startCreate();
                          }}
                        >
                          {t("seedLotScreen.newSeedLot")}
                        </ActionButton>
                      </>
                    }
                  />
                }
              />
            )}
            {orderContextError && (
              <div role="alert" className="notice notice--error">
                <p>{t("seedLotScreen.couldNotLoadTheOrder")}</p>
                <button
                  type="button"
                  onClick={() => {
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("seedLotScreen.retryOrderContext")}
                </button>
              </div>
            )}
            {initialOrderId &&
              startCreating &&
              !orderContext &&
              !orderContextError && (
                <p role="status">{t("seedLotScreen.loadingOrderContext")}</p>
              )}
            <DirectoryWorkspace
              className={
                detailOpen || isCreatePage ? "is-detail-view" : undefined
              }
            >
              {!(detailOpen || isCreatePage) &&
                inventory.status === "ready" && (
                  <DirectoryResults
                    count={filtered.length}
                    total={lots.length}
                    pagination={pagination}
                    actions={
                      <BulkSelect
                        selection={bulk}
                        visible={bulkChoices}
                        onStart={() => {
                          setSelectedId(null);
                          setDetailOpen(false);
                        }}
                      />
                    }
                  />
                )}
              {!(detailOpen || isCreatePage) && (
                <section
                  className="seed-master"
                  aria-labelledby="seed-inventory-title"
                >
                  <h3 className="sr-only" id="seed-inventory-title">
                    {t("seedLotScreen.seedLotInventory")}
                  </h3>
                  <BulkToolbar
                    selection={bulk}
                    visible={bulkChoices}
                    onSuccess={() => {
                      setSelectedId(null);
                      setDetailOpen(false);
                      setAttempt((value) => value + 1);
                    }}
                  />
                  {lots.length === 0 ? (
                    <EmptyState
                      action={{
                        label: t("seedLotScreen.addFirstSeedLot"),
                        variant: "primary",
                        onClick: () => {
                          startCreate();
                        },
                      }}
                      title={t("seedLotScreen.noSeedsRecordedYet")}
                    >
                      {t("seedLotScreen.addASeedLotWith")}
                    </EmptyState>
                  ) : visible.length === 0 ? (
                    <EmptyState
                      action={{
                        label: tComponents("workspaceUI.clearSearchAndFilters"),
                        onClick: () => {
                          view.replace({
                            ...view.state,
                            q: "",
                            lifecycle: "all",
                            identity_id: "",
                          });
                        },
                      }}
                      title={t("seedLotScreen.noMatchingSeedLots")}
                    >
                      {t("seedLotScreen.tryAnotherSearchOrLifecycle")}
                    </EmptyState>
                  ) : (
                    <DirectoryRecords
                      view={presentation.view}
                      label={t("seedLotScreen.seedInventory")}
                      listRef={directoryList}
                    >
                      {visible.map((lot, bulkIndex) => {
                        const rowContent = (
                          <DirectoryRecordContent
                            visual={
                              <RecordVisual
                                showSource={presentation.view === "gallery"}
                                photo={lot.primary_photo ?? null}
                                label={recordName(
                                  lot,
                                  t("seedLotScreen.seedLot"),
                                )}
                                compact
                                identity={lot.botanical_identity}
                                kind={"seed"}
                              />
                            }
                            name={
                              <>
                                {recordName(
                                  lot,
                                  t("seedLotScreen.unlabelledSeedLot"),
                                )}
                              </>
                            }
                            secondary={
                              <>
                                <BotanicalName
                                  label={formatQualifiedName(
                                    lot.botanical_identity.display_label,
                                    lot.identification_qualifier,
                                  )}
                                  scientificName={scientificNames.get(
                                    lot.botanical_identity_id,
                                  )}
                                />
                              </>
                            }
                            summary={
                              <>
                                <strong
                                  className={
                                    lot.quantity
                                      ? undefined
                                      : "ui-record-unknown"
                                  }
                                >
                                  {quantityLabel(lot)}
                                  {lot.quantity && lot.lifecycle === "active"
                                    ? t("seedLotScreen.remainingSuffix")
                                    : ""}
                                </strong>
                                {lot.lifecycle !== "active" && (
                                  <small>
                                    {t("seedLotScreen.recordedQuantity")}
                                  </small>
                                )}
                              </>
                            }
                            status={
                              lot.lifecycle === "active" ? (
                                <StatusBadge compactState="active">
                                  {t("seedLotScreen.active")}
                                </StatusBadge>
                              ) : (
                                <>
                                  <LifecycleStatus state={lot.lifecycle}>
                                    {lifecycleLabels[lot.lifecycle]}
                                  </LifecycleStatus>
                                </>
                              )
                            }
                          />
                        );
                        return (
                          <DirectoryItem
                            onClick={(event) => {
                              bulk.recordClick(event, bulkChoices[bulkIndex]);
                            }}
                            key={lot.id}
                            previewId={lot.id}
                            selected={
                              bulk.active
                                ? bulk.checked({ kind: "seed_lot", id: lot.id })
                                : undefined
                            }
                          >
                            <BulkCheckbox
                              selection={bulk}
                              choice={bulkChoices[bulkIndex]}
                            />
                            {bulk.active ? (
                              <DirectoryTrigger
                                aria-pressed={bulk.checked({
                                  kind: "seed_lot",
                                  id: lot.id,
                                })}
                                onClick={(event) => {
                                  bulk.recordClick(
                                    event,
                                    bulkChoices[bulkIndex],
                                  );
                                }}
                              >
                                {rowContent}
                              </DirectoryTrigger>
                            ) : (
                              <DirectoryTrigger
                                href={`#/seeds/${lot.id}`}
                                onClick={(event) => {
                                  if (!isPlainLinkClick(event)) return;
                                  event.preventDefault();
                                  if (creationExpanded)
                                    closeCreation({ returnFocus: false });
                                  selectedTrigger.current = event.currentTarget;
                                  setSelectedId(lot.id);
                                  setDetailOpen(true);
                                  setRecordRoute(`#/seeds/${lot.id}`);
                                  setEditing(false);
                                  setForm(blankForm());
                                  setFormResetVersion((value) => value + 1);
                                  setSave({ status: "idle" });
                                }}
                              >
                                {rowContent}
                              </DirectoryTrigger>
                            )}
                            <DirectoryRecordActions
                              label={recordName(
                                lot,
                                t("seedLotScreen.unlabelledSeedLot"),
                              )}
                              extraActions={
                                lot.lifecycle === "active" ? (
                                  <ActionLink
                                    className="ui-directory-quick-action"
                                    icon="sprout"
                                    aria-label={t(
                                      "seedLotScreen.startSowingFrom",
                                      {
                                        name: recordName(
                                          lot,
                                          t("seedLotScreen.unlabelledSeedLot"),
                                        ),
                                      },
                                    )}
                                    title={t("seedLotScreen.startSowing")}
                                    href={`#/sowings?action=start&seedLot=${lot.id}`}
                                  >
                                    <span className="sr-only">
                                      {t("seedLotScreen.startSowing")}
                                    </span>
                                  </ActionLink>
                                ) : undefined
                              }
                            />
                          </DirectoryItem>
                        );
                      })}
                    </DirectoryRecords>
                  )}
                </section>
              )}
              {(creationExpanded || isCreatePage || detailOpen) && (
                <section
                  id={creationExpanded ? "new-seed-lot-panel" : undefined}
                  className={
                    creationExpanded
                      ? "seed-detail-pane seed-creation-panel"
                      : "seed-detail-pane"
                  }
                  ref={creationExpanded ? creationPanelRef : undefined}
                  aria-label={t("seedLotScreen.seedLotDetailAndEditor")}
                >
                  {save.status === "success" && (
                    <div className="notice notice--success" role="status">
                      {save.message}
                    </div>
                  )}
                  {isCreatePage ? (
                    formNode
                  ) : selected ? (
                    detailOpen ? (
                      <div className="selected-seed">
                        <Detail
                          lot={selected}
                          onDelete={() => {
                            const token = activeCsrfToken(auth.state);
                            if (!token) return Promise.resolve();
                            return deleteSeedLot(
                              selected.id,
                              token,
                              capability,
                            );
                          }}
                          onDeleted={() => {
                            const label = recordName(
                              selected,
                              t("seedLotScreen.unlabelledSeedLot"),
                            );
                            setSelectedId(null);
                            setAttempt((v) => v + 1);
                            closeCollectionPage("#/seeds");
                            setSave({
                              status: "success",
                              message: t("seedLotScreen.deleted", { label }),
                            });
                          }}
                          headingRef={detailHeading}
                          scientificName={scientificNames.get(
                            selected.botanical_identity_id,
                          )}
                          identities={references.identities}
                          identificationVersion={identificationVersion}
                          onReidentify={() => {
                            setReidentifyOpen(true);
                          }}
                          onIdentityCreated={(created) => {
                            setReferences((current) =>
                              current
                                ? {
                                    ...current,
                                    identities: [
                                      ...current.identities,
                                      created,
                                    ],
                                  }
                                : current,
                            );
                          }}
                          onIdentificationChanged={() => {
                            setIdentificationVersion((value) => value + 1);
                            void listSeedLots(capability)
                              .then((lots) => {
                                setInventory({ status: "ready", lots });
                                const refreshed = lots.find(
                                  (item) => item.id === selected.id,
                                );
                                if (refreshed) {
                                  setForm((current) => ({
                                    ...current,
                                    botanicalIdentityId:
                                      refreshed.botanical_identity_id,
                                  }));
                                }
                              })
                              .catch((failure: unknown) => {
                                if (isExpectedAuthCancellation(failure)) return;
                                if (
                                  failure instanceof ApiError &&
                                  failure.status === 401
                                )
                                  auth.sessionExpired();
                                else setInventory({ status: "error" });
                              });
                          }}
                          onConversionChanged={() => {
                            void listSeedLots(capability)
                              .then((lots) => {
                                setInventory({ status: "ready", lots });
                              })
                              .catch((failure: unknown) => {
                                if (isExpectedAuthCancellation(failure)) return;
                                if (
                                  failure instanceof ApiError &&
                                  failure.status === 401
                                )
                                  auth.sessionExpired();
                                else setInventory({ status: "error" });
                              });
                          }}
                          initialTab={initialTab}
                          onPrimaryChanged={(photo) => {
                            setInventory((current) =>
                              current.status === "ready"
                                ? {
                                    status: "ready",
                                    lots: current.lots.map((lot) =>
                                      lot.id === selected.id
                                        ? { ...lot, primary_photo: photo }
                                        : lot,
                                    ),
                                  }
                                : current,
                            );
                          }}
                          onEdit={(event) => {
                            startEdit(selected, event.currentTarget);
                          }}
                          onMove={() => {
                            setMoveOpen(true);
                          }}
                        />
                      </div>
                    ) : null
                  ) : null}
                </section>
              )}
            </DirectoryWorkspace>
          </div>
          {editor}
          {unsavedGuard.dialog}
          {moveOpen && selected && (
            <MoveDialog
              targets={[{ kind: "seed_lot", id: selected.id }]}
              onDone={(result) => {
                setMoveOpen(false);
                if (!result) return;
                void listSeedLots(capability)
                  .then((lots) => {
                    setInventory({ status: "ready", lots });
                    const refreshed = lots.find(
                      (item) => item.id === selected.id,
                    );
                    if (refreshed) {
                      setForm((current) => ({
                        ...current,
                        locationId: refreshed.location_id ?? "",
                      }));
                    }
                  })
                  .catch((failure: unknown) => {
                    if (isExpectedAuthCancellation(failure)) return;
                    if (failure instanceof ApiError && failure.status === 401)
                      auth.sessionExpired();
                    else setInventory({ status: "error" });
                  });
              }}
            />
          )}
          {reidentifyOpen && selected && (
            <ReidentifyDialog
              kind="seed_lot"
              recordId={selected.id}
              recordLabel={recordName(
                selected,
                t("seedLotScreen.unlabelledSeedLot"),
              )}
              currentIdentityId={selected.botanical_identity_id}
              identities={references.identities}
              onIdentityCreated={(created) => {
                setReferences((current) =>
                  current
                    ? {
                        ...current,
                        identities: [...current.identities, created],
                      }
                    : current,
                );
              }}
              onClose={() => {
                setReidentifyOpen(false);
              }}
              onSaved={(saved) => {
                setReidentifyOpen(false);
                setIdentificationVersion((value) => value + 1);
                setForm((current) => ({
                  ...current,
                  botanicalIdentityId: saved.botanical_identity_id,
                }));
                void listSeedLots(capability)
                  .then((lots) => {
                    setInventory({ status: "ready", lots });
                  })
                  .catch((failure: unknown) => {
                    if (isExpectedAuthCancellation(failure)) return;
                    if (failure instanceof ApiError && failure.status === 401)
                      auth.sessionExpired();
                    else setInventory({ status: "error" });
                  });
              }}
            />
          )}
          {candidateOrderId && (
            <PurchaseContextDialog
              orderId={candidateOrderId}
              seedLotId={selected?.id}
              seedLotLabel={
                selected?.label ?? selected?.botanical_identity.display_label
              }
              expectedSeedVersion={selected?.updated_at}
              context={{
                source_kind: form.sourceKind,
                supplier_id: form.supplierId || null,
                acquisition_date: form.acquisitionDate,
                order_id: form.orderId || null,
              }}
              csrf={csrfToken}
              onCancel={() => {
                setCandidateOrderId("");
              }}
              onApplied={(result) => {
                setForm((current) => ({
                  ...current,
                  orderId: result.context.order_id ?? "",
                  sourceKind: result.context.source_kind,
                  provenanceAnswer: answerForSource(result.context.source_kind),
                  supplierId: result.context.supplier_id ?? "",
                  acquisitionDate: result.context.acquisition_date ?? null,
                }));
                setPurchaseConfirmation(result.confirmation);
                if (result.seed_lot) {
                  const authoritative = result.seed_lot;
                  editBaseline.current = JSON.stringify(
                    formFrom(authoritative),
                  );
                  setInventory((current) =>
                    current.status === "ready"
                      ? {
                          ...current,
                          lots: current.lots.map((lot) =>
                            lot.id === authoritative.id ? authoritative : lot,
                          ),
                        }
                      : current,
                  );
                }
                setSave({
                  status: "success",
                  message: result.seed_lot
                    ? t("seedLotScreen.reviewedAcquisitionFieldsWereSaved")
                    : t("seedLotScreen.purchaseContextAppliedToThis"),
                });
                setCandidateOrderId("");
              }}
            />
          )}
          {context && (
            <ContextDialog
              title={
                context.kind === "identity"
                  ? t("seedLotScreen.createBotanicalIdentity")
                  : context.kind === "supplier"
                    ? t("seedLotScreen.createSupplier")
                    : context.kind === "location"
                      ? t("seedLotScreen.createStorageLocation")
                      : t("seedLotScreen.createLocalGeographicPlace")
              }
              onClose={closeContext}
            >
              <form onSubmit={(event) => void submitContext(event)}>
                {context.kind === "identity" ? (
                  <>
                    <div className="field">
                      <FieldLabel required htmlFor="context-scientific-name">
                        {t("seedLotScreen.scientificName")}
                      </FieldLabel>
                      <input
                        id="context-scientific-name"
                        name="scientific_name"
                        required
                        defaultValue={context.query}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="context-cultivar">
                        {t("seedLotScreen.cultivar")}
                      </label>
                      <input id="context-cultivar" name="cultivar_name" />
                    </div>
                    <div className="field">
                      <label htmlFor="context-common">
                        {t("seedLotScreen.commonName")}
                      </label>
                      <input id="context-common" name="common_name" />
                    </div>
                  </>
                ) : context.kind === "supplier" ? (
                  <>
                    <div className="field">
                      <FieldLabel required htmlFor="context-name">
                        {t("seedLotScreen.name")}
                      </FieldLabel>
                      <input
                        id="context-name"
                        name="name"
                        required
                        defaultValue={context.query}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="context-kind">
                        {t("seedLotScreen.kind")}
                      </label>
                      <select
                        id="context-kind"
                        name="kind"
                        defaultValue="seller"
                      >
                        <option value="seller">
                          {t("seedLotScreen.seller")}
                        </option>
                        <option value="nursery">
                          {t("seedLotScreen.nursery")}
                        </option>
                        <option value="supermarket">
                          {t("seedLotScreen.supermarket")}
                        </option>
                        <option value="person">
                          {t("seedLotScreen.person")}
                        </option>
                        <option value="exchange">
                          {t("seedLotScreen.exchange")}
                        </option>
                        <option value="other">
                          {t("seedLotScreen.other")}
                        </option>
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="field">
                      <label htmlFor="context-name">
                        {t("seedLotScreen.name")}
                      </label>
                      <input
                        id="context-name"
                        name="name"
                        required
                        defaultValue={context.query}
                      />
                    </div>
                    <ReferencePicker
                      label={t("seedLotScreen.parent")}
                      required={context.kind === "place"}
                      choices={
                        context.kind === "location"
                          ? locationsForScope(
                              references.locations,
                              "seed_lots",
                            ).map((item) => ({
                              id: item.id,
                              label: item.display_path,
                              retired: Boolean(item.retired_at),
                            }))
                          : references.places.map((item) => ({
                              id: item.id,
                              label: item.display_path,
                              retired: Boolean(item.retired_at),
                            }))
                      }
                      value=""
                      onChange={(id) => {
                        const hidden =
                          document.querySelector<HTMLInputElement>(
                            "#context-parent-id",
                          );
                        if (hidden) hidden.value = id;
                      }}
                    />
                    <input
                      type="hidden"
                      id="context-parent-id"
                      name="parent_id"
                    />
                  </>
                )}
                {contextError && (
                  <div className="notice notice--error" role="alert">
                    {contextError}
                  </div>
                )}
                <div className="actions">
                  <button type="submit" disabled={contextSaving}>
                    {contextSaving
                      ? t("seedLotScreen.creating")
                      : t("seedLotScreen.createAndSelect")}
                  </button>
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={closeContext}
                  >
                    {t("seedLotScreen.cancel")}
                  </button>
                </div>
              </form>
            </ContextDialog>
          )}
        </>
      }
    />
  );
}
