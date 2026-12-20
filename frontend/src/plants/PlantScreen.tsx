import { PageFrame } from "../components/PageFrame";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type SyntheticEvent,
} from "react";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../bulk/BulkLocation";
import { useBulkSelection } from "../bulk/useBulkSelection";
import { ActionButton, ActionLink } from "../components/Action";
import "../components/collection-directory.css";
import "../components/collection-page.css";
import "../components/collection-visual.css";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { RecordNotFound } from "../components/RecordNotFound";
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
import { DirectoryResults } from "../components/DirectoryResults";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { EditWorkspace } from "../components/EditWorkspace";
import { FieldLabel } from "../components/FieldLabel";
import { FormSections } from "../components/FormSections";
import { firstValidationField } from "../components/formValidation";
import {
  usePublishRecordIdentities,
  useRecordName,
} from "../components/recordPresentation";
import { MaterialDeleteDialog } from "../components/MaterialDeleteDialog";
import { TaskDialog } from "../components/TaskDialog";
import { useRecordDetailFocus } from "../components/useRecordDetailFocus";
import { useCollectionPageReturnFocus } from "../components/useCollectionPageReturnFocus";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { sortDirectory } from "../components/directorySort";
import { useEditRoute } from "../components/useEditRoute";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import {
  EmptyState,
  LifecycleStatus,
  StatusBadge,
} from "../components/WorkspaceUI";
import { componentsCatalog } from "../i18n/catalogs/components";
import { BotanicalIdentityFilter } from "../harvests/BotanicalIdentityFilter";
import { labelComposerHref } from "../labels/labelData";
import { LabelQrDialog } from "../labels/LabelQrDialog";
import { labelsCatalog } from "../i18n/catalogs/labels";
import { CreationReversal } from "../propagation/CreationReversal";
import { PotOnDialog } from "../propagation/PotOnDialog";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { RecordAlmanac } from "../timeline/RecordAlmanac";
import { JournalScope } from "../events/JournalScope";
import { JournalEntryCount } from "../events/JournalEntryCount";
import { useJournalEntryCount } from "../events/useJournalEntryCount";
import { plantHarvestsCache } from "../cache/detailCountCaches";
import { usePhotoCount } from "../photos/usePhotoCount";
import { daysLabel, daysSince } from "../components/keyFactValues";
import {
  CountSlot,
  FactsList,
  IdentificationFact,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  RecordTabs,
  replaceTabInHash,
  resolveTabAlias,
  type RecordActionItem,
} from "../components/detail";
import {
  PlantEntryDateField,
  PlantEssentialsFields,
  PlantNotesField,
} from "./PlantFormFields";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { botanicalIdentityChoice } from "../botanical-identities/names";
import { IdentityCreateDialog } from "../botanical-identities/IdentityCreateDialog";
import {
  IdentificationCard,
  ReadOnlyIdentityField,
} from "../identifications/IdentificationCard";
import { formatQualifiedName } from "../identifications/format";
import { ReidentifyDialog } from "../identifications/ReidentifyDialog";
import { ReadOnlyLocationField } from "../move/LocationField";
import { locationEdit } from "../move/api";
import { MoveDialog } from "../move/MoveDialog";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
import {
  AcquisitionFact,
  LinkedAcquisition,
} from "../acquisitions/LinkedAcquisition";
import { ProvenanceQuestion } from "../acquisitions/ProvenanceQuestion";
import {
  acquisitionPayload,
  blankAccession,
  isWildOther,
  plantDirectOrigin,
  revealedFields,
  type AccessionDraft,
  type ProvenanceAnswer,
} from "../acquisitions/provenance";
import { CrossDialog } from "../crosses/CrossDialog";
import { CrossesCard } from "../crosses/CrossesCard";
import { PedigreePanel } from "../crosses/PedigreePanel";
import {
  Breadcrumbs,
  DetailContext,
  DetailLoading,
} from "../components/CollectionUI";
import {
  closeCollectionPage,
  collectionPageParent,
  isPlainLinkClick,
  isRecordTaskNavigation,
  openCollectionPage,
  setRecordRoute,
} from "../components/recordNavigation";
import { BotanicalName, DirectorySearch } from "../components/ReferenceUI";
import { useCreationDisclosure } from "../components/useCreationDisclosure";
import { EventJournal } from "../events/EventJournal";
import {
  listGeographicPlaces,
  type GeographicPlaceResponse,
} from "../geographic-places/api";
import { LineagePanel } from "../lineage/LineagePanel";
import { listLocations, type LocationResponse } from "../locations/api";
import type { PrimaryPhoto } from "../photos/api";
import { PhotosSection } from "../photos/PhotosSection";
import { RecordVisual } from "../photos/RecordVisual";
import {
  listProvenanceSites,
  type ProvenanceSiteResponse,
} from "../provenance-sites/api";
import { PartialDateField } from "../seed-lots/PartialDateField";
import {
  hasDateDraft,
  invalidDateControls,
  invalidDateErrorField,
} from "../seed-lots/dateControls";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { listSowings, type SowingResponse } from "../sowings/api";
import { listSuppliers, type SupplierResponse } from "../suppliers/api";
import {
  createPlant,
  createPlantGroup,
  deletePlant,
  deletePlantGroup,
  extractPlantFromGroup,
  getPlant,
  getPlantGroup,
  getPlantReintegrationEligibility,
  listPlantGroups,
  listPlants,
  plantValidationMessages,
  reintegratePlant,
  transferPlant,
  transferPlantGroup,
  updatePlant,
  updatePlantGroup,
  type DirectOriginKind,
  type PartialDate,
  type PlantCreate,
  type PlantGroupCreate,
  type PlantGroupLifecycle,
  type PlantGroupResponse,
  type PlantLifecycle,
  type PlantReintegrationEligibility,
  type PlantReintegrationResponse,
  type PlantResponse,
} from "./api";
import { getT } from "../i18n";
import { plantsCatalog } from "../i18n/catalogs/plants";
const t = getT(plantsCatalog);
const tLabels = getT(labelsCatalog);
const tComponents = getT(componentsCatalog);

type RecordKind = "plant" | "group";
type PlantRecord =
  | { kind: "plant"; value: PlantResponse }
  | { kind: "group"; value: PlantGroupResponse };
type CollectionState =
  | { status: "loading" }
  | { status: "ready"; records: PlantRecord[] }
  | { status: "error" };
type DetailState =
  | { status: "idle" }
  | { status: "loading"; key: string }
  | { status: "ready"; record: PlantRecord }
  | { status: "error"; key: string; notFound?: boolean };
type SaveState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "success"; message: string }
  | { status: "error"; messages: string[]; field?: string };
type QuantityKind = "unknown" | "exact" | "approximate";
type OriginMode = "direct" | "sowing";
type TransferState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "error"; message: string };
type ReintegrationState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; eligibility: PlantReintegrationEligibility }
  | { status: "error" };
type ReintegrationMutationState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "error"; message: string };

interface References {
  identities: BotanicalIdentityResponse[];
  sowings: SowingResponse[];
  suppliers: SupplierResponse[];
  places: GeographicPlaceResponse[];
  locations: LocationResponse[];
  sites: ProvenanceSiteResponse[];
}

interface FormState {
  botanicalIdentityId: string;
  label: string;
  originMode: OriginMode;
  sowingId: string;
  directOriginKind: DirectOriginKind;
  directOriginDetail: string;
  supplierId: string;
  provenanceId: string;
  provenanceSiteId: string;
  locationId: string;
  collectionEntryDate: PartialDate | null;
  lifecycle: PlantLifecycle | PlantGroupLifecycle;
  quantityKind: QuantityKind;
  quantityValue: string;
  notes: string;
  /** ACQUISITION-001: create forms only; edits keep the existing origin fields. */
  provenanceAnswer: ProvenanceAnswer;
  accession: AccessionDraft;
}

const plantLifecycleLabels: Record<PlantLifecycle, string> = {
  active: t("plantScreen.active"),
  reversed: t("plantScreen.reversed"),
  reintegrated: t("plantScreen.reintegrated"),
  transferred: t("plantScreen.transferred"),
  dead: t("plantScreen.dead"),
  lost: t("plantScreen.lost"),
  discarded: t("plantScreen.discarded"),
};
const groupLifecycleLabels: Record<PlantGroupLifecycle, string> = {
  active: t("plantScreen.active"),
  reversed: t("plantScreen.reversed"),
  transferred: t("plantScreen.transferred"),
  completed: t("plantScreen.completed"),
  dead: t("plantScreen.dead"),
  lost: t("plantScreen.lost"),
  discarded: t("plantScreen.discarded"),
};
const originLabels: Record<DirectOriginKind, string> = {
  purchased: t("plantScreen.purchased"),
  gift_exchange: t("plantScreen.giftExchange"),
  collection_produced: t("plantScreen.collectionProduced"),
  other: t("plantScreen.other"),
  unknown: t("plantScreen.unknown"),
};

function recordKey(record: PlantRecord): string {
  return `${record.kind}:${record.value.id}`;
}

function blankForm(): FormState {
  return {
    botanicalIdentityId: "",
    label: "",
    originMode: "direct",
    sowingId: "",
    directOriginKind: "unknown",
    directOriginDetail: "",
    supplierId: "",
    provenanceId: "",
    provenanceSiteId: "",
    locationId: "",
    collectionEntryDate: null,
    lifecycle: "active",
    quantityKind: "unknown",
    quantityValue: "",
    notes: "",
    provenanceAnswer: "unknown",
    accession: blankAccession(),
  };
}

function formFrom(record: PlantRecord): FormState {
  const value = record.value;
  const quantity = record.kind === "group" ? record.value.quantity : null;
  return {
    botanicalIdentityId: value.botanical_identity_id,
    label: value.label ?? "",
    originMode: value.originating_sowing_id ? "sowing" : "direct",
    sowingId: value.originating_sowing_id ?? "",
    directOriginKind: value.direct_origin_kind ?? "unknown",
    directOriginDetail: value.direct_origin_detail ?? "",
    supplierId: value.supplier_id ?? "",
    provenanceId: value.material_provenance_place_id ?? "",
    provenanceSiteId: value.provenance_site_id ?? "",
    locationId: value.location_id ?? "",
    collectionEntryDate: value.collection_entry_date,
    lifecycle: value.lifecycle,
    quantityKind: quantity
      ? quantity.is_approximate
        ? "approximate"
        : "exact"
      : "unknown",
    quantityValue: quantity ? String(quantity.value) : "",
    notes: value.notes ?? "",
    provenanceAnswer: "unknown",
    accession: blankAccession(),
  };
}

/** The create payload plus the inline acquisition, only when the answer records one. */
function withAcquisition<T extends object>(payload: T, form: FormState): T {
  if (form.originMode === "sowing") return payload;
  const acquisition = acquisitionPayload(form.provenanceAnswer, form.accession);
  return acquisition ? { ...payload, acquisition } : payload;
}

function commonPayload(form: FormState) {
  const direct = form.originMode === "direct";
  return {
    botanical_identity_id: form.botanicalIdentityId,
    label: form.label || null,
    originating_sowing_id: direct ? null : form.sowingId || null,
    direct_origin_kind: direct ? form.directOriginKind : null,
    direct_origin_detail:
      direct && form.directOriginKind === "other"
        ? form.directOriginDetail || null
        : null,
    supplier_id: direct ? form.supplierId || null : null,
    material_provenance_place_id: direct ? form.provenanceId || null : null,
    provenance_site_id: direct ? form.provenanceSiteId || null : null,
    location_id: form.locationId || null,
    collection_entry_date: form.collectionEntryDate,
    notes: form.notes || null,
  };
}

function plantPayload(form: FormState): PlantCreate {
  return {
    ...commonPayload(form),
    lifecycle: form.lifecycle as PlantLifecycle,
  };
}

function groupPayload(form: FormState): PlantGroupCreate {
  return {
    ...commonPayload(form),
    lifecycle: form.lifecycle as PlantGroupLifecycle,
    quantity:
      form.quantityKind === "unknown"
        ? null
        : {
            value: Number(form.quantityValue),
            is_approximate: form.quantityKind === "approximate",
          },
  };
}

function dateLabel(date: PartialDate | null): string {
  if (!date) return t("plantScreen.notRecorded");
  const year = String(date.year).padStart(4, "0");
  if (date.precision === "year") return year;
  const month = String(date.month).padStart(2, "0");
  if (date.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(date.day).padStart(2, "0")}`;
}

function quantityLabel(record: PlantRecord): string | null {
  if (record.kind === "plant") return null;
  const quantity = record.value.quantity;
  if (!quantity) return t("plantScreen.quantityUnknown");
  return `${quantity.is_approximate ? t("plantScreen.about") : ""}${String(quantity.value)} ${t("plantScreen.plantsCount", { count: quantity.value })}`;
}

function extractionQuantityExplanation(group: PlantGroupResponse): string {
  if (group.lifecycle !== "active") return t("plantScreen.thisGroupIsNoLonger");
  if (!group.quantity) return t("plantScreen.groupQuantityIsUnknownAnd");
  if (group.quantity.is_approximate)
    return t("plantScreen.approximateGroupQuantityWillRemain");
  if (group.quantity.value === 1) return t("plantScreen.thisIsTheLastExact");
  return t("plantScreen.groupCount", {
    value: String(group.quantity.value),
    value2: String(group.quantity.value - 1),
  });
}

function lifecycleLabel(record: PlantRecord): string {
  return record.kind === "plant"
    ? plantLifecycleLabels[record.value.lifecycle]
    : groupLifecycleLabels[record.value.lifecycle];
}

function sowingChoice(sowing: SowingResponse): string {
  const label = sowing.label ? ` · ${sowing.label}` : "";
  const lot = sowing.seed_lot.label
    ? t("plantScreen.lot", { label: sowing.seed_lot.label })
    : "";
  return `${sowing.seed_lot.botanical_identity_display_label}${label}${lot} · ${sowing.lifecycle}`;
}

const plantDetailTabs = [
  "overview",
  "activity",
  "harvests",
  "photos",
  "lineage",
] as const;
type PlantDetailTab = (typeof plantDetailTabs)[number];
const plantTabAliases: Readonly<Record<string, PlantDetailTab>> = {
  journal: "activity",
  events: "activity",
  history: "activity",
};

interface PlantHarvestItem {
  id: string;
  display_title?: string;
  occurred_on?: PartialDate | null;
}

/** Plant record tabs; inside JournalScope so the Activity count shares the Journal request. */
function PlantDetailTabs({
  target,
  id,
  harvestCount,
  photoCount,
  selected,
  onSelect,
}: {
  target: "plant" | "group";
  id: string;
  harvestCount: number | null;
  photoCount: number | null;
  selected: PlantDetailTab;
  onSelect: (next: PlantDetailTab) => void;
}) {
  const journalCount = useJournalEntryCount(target, id);
  return (
    <RecordTabs
      tabs={[
        { id: "overview", label: t("plantScreen.overview") },
        {
          id: "activity",
          label: t("plantScreen.activity"),
          count: journalCount,
        },
        {
          id: "harvests",
          label: t("plantScreen.harvestsCapitalized"),
          count: harvestCount,
        },
        { id: "photos", label: t("plantScreen.photos"), count: photoCount },
        { id: "lineage", label: t("plantScreen.lineage") },
      ]}
      activeTab={selected}
      onSelect={onSelect}
    />
  );
}

function Detail({
  record,
  locations,
  identities,
  headingRef,
  onEventTargetRefresh,
  onEdit,
  onReidentify,
  onIdentityCreated,
  onReturnToList,
  onPrimaryChanged,
  onExtract,
  extractedPlants,
  initialTab,
  onMove,
  onTransfer,
  onPotOn,
  onUndoCreation,
  onDelete,
  onDeleted,
}: {
  onMove?: () => void;
  onTransfer?: (trigger: HTMLButtonElement | null) => void;
  onPotOn?: () => void;
  onUndoCreation?: () => void;
  onDelete?: () => Promise<void>;
  onDeleted?: () => void;
  record: PlantRecord;
  locations: LocationResponse[];
  identities: BotanicalIdentityResponse[];
  headingRef: RefObject<HTMLHeadingElement | null>;
  onEventTargetRefresh: () => Promise<void>;
  onEdit: (trigger: HTMLButtonElement) => void;
  onReidentify: (trigger: HTMLButtonElement) => void;
  onIdentityCreated: (identity: BotanicalIdentityResponse) => void;
  onReturnToList?: () => void;
  onPrimaryChanged?: (photo: PrimaryPhoto | null) => void;
  onExtract?: (trigger: HTMLButtonElement | null) => void;
  extractedPlants: PlantResponse[];
  initialTab?: string;
}) {
  const recordName = useRecordName();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const canWrite = Boolean(activeCsrfToken(auth.state));

  const value = record.value;
  const currentRecordKey = recordKey(record);
  const [journalEntryRequest, setJournalEntryRequest] = useState(0);
  const harvestHref = `#/harvests?action=create&sourceType=${record.kind === "plant" ? "plant" : "plant_group"}&source=${value.id}`;
  const [harvestState, setHarvestState] = useState<{
    capability: ProtectedRequestCapability;
    key: string;
    items: PlantHarvestItem[] | null;
  } | null>(null);
  const offspringKey = `${record.kind}:${value.id}:${value.updated_at}`;
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const harvestParam =
      record.kind === "plant" ? "plant_id" : "plant_group_id";
    void requestJson<PlantHarvestItem[]>(
      `/api/v1/harvests?${harvestParam}=${encodeURIComponent(value.id)}`,
      { capability, signal: controller.signal },
    )
      .then((harvestsData) => {
        if (controller.signal.aborted) return;
        const harvestList = Array.isArray(harvestsData) ? harvestsData : [];
        const items = harvestList.filter((item) => typeof item.id === "string");
        plantHarvestsCache.set(capability, currentRecordKey, items);
        setHarvestState({
          capability,
          key: currentRecordKey,
          items,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        plantHarvestsCache.delete(capability, currentRecordKey);
        setHarvestState({
          capability,
          key: currentRecordKey,
          items: null,
        });
        if (error instanceof ApiError && error.status === 401) sessionExpired();
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    currentRecordKey,
    offspringKey,
    record.kind,
    sessionExpired,
    value.id,
  ]);
  const harvests =
    harvestState?.capability === capability &&
    harvestState.key === currentRecordKey
      ? harvestState.items
      : ((plantHarvestsCache.get(capability, currentRecordKey) as
          PlantHarvestItem[] | undefined) ?? null);
  const originatingGroup =
    record.kind === "plant" ? record.value.originating_plant_group : null;
  const tabOf = (val?: string): PlantDetailTab =>
    resolveTabAlias(val, plantDetailTabs, plantTabAliases, "overview");
  const [tab, setTab] = useState<PlantDetailTab>(() => tabOf(initialTab));
  const [showIdHistory, setShowIdHistory] = useState(false);
  const [crossing, setCrossing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const qrTrigger = useRef<HTMLButtonElement | null>(null);
  const [crossVersion, setCrossVersion] = useState(0);
  const crossable = canWrite && value.lifecycle === "active";
  const photoCount = usePhotoCount(
    record.kind === "plant" ? "plant" : "plant_group",
    value.id,
    tab,
  );
  const [lastRecordKey, setLastRecordKey] = useState(currentRecordKey);
  const [lastRouteTab, setLastRouteTab] = useState(initialTab);
  if (lastRecordKey !== currentRecordKey) {
    setLastRecordKey(currentRecordKey);
    setLastRouteTab(initialTab);
    setTab(tabOf(initialTab));
    setJournalEntryRequest(0);
    setShowIdHistory(false);
    setCrossing(false);
    setConfirmDelete(false);
    setShowQr(false);
    setCrossVersion(0);
  } else if (lastRouteTab !== initialTab) {
    setLastRouteTab(initialTab);
    if (initialTab !== "edit") setTab(tabOf(initialTab));
  }
  const selectTab = (next: PlantDetailTab) => {
    setTab(next);
    replaceTabInHash(next, "overview");
  };
  const route = record.kind === "plant" ? "plants" : "plant-groups";
  const title = recordName(
    value,
    record.kind === "plant"
      ? t("plantScreen.unlabelledPlant")
      : t("plantScreen.unlabelledPlantGroup"),
  );
  const matchedIdentity = identities.find(
    (item) => item.id === value.botanical_identity.id,
  );
  const hasThumbnail = Boolean(
    value.primary_photo ??
    (matchedIdentity?.compact_cover_kind === "local" ||
      matchedIdentity?.compact_external_cover_url?.startsWith(
        "/api/v1/media-assets/",
      )),
  );

  const menuActions: RecordActionItem[] = [
    ...(record.kind === "group" && value.lifecycle === "active" && onExtract
      ? [
          {
            id: "extract",
            label: t("plantScreen.extractPlant"),
            onSelect: (trigger: HTMLButtonElement | null) => {
              onExtract(trigger);
            },
          },
        ]
      : []),
    {
      id: "record-harvest",
      label: t("plantScreen.recordHarvest"),
      href: harvestHref,
    },
    ...(canWrite && onMove && value.lifecycle === "active"
      ? [
          {
            id: "move",
            label: t("plantScreen.move"),
            onSelect: onMove,
          },
        ]
      : []),
    ...(canWrite && value.lifecycle !== "reversed"
      ? [
          {
            id: "reidentify",
            label: t("plantScreen.reIdentify"),
            onSelect: (trigger: HTMLButtonElement | null) => {
              onReidentify(trigger ?? document.createElement("button"));
            },
          },
        ]
      : []),
    ...(crossable
      ? [
          {
            id: "cross",
            label: t("plantScreen.recordACross"),
            onSelect: () => {
              setCrossing(true);
            },
          },
        ]
      : []),
    ...(value.lifecycle === "active"
      ? [
          {
            id: "take-cuttings",
            label: t("plantScreen.takeCuttings"),
            href: `#/cuttings/new?sourceType=${record.kind === "plant" ? "plant" : "plant_group"}&source=${value.id}&identity=${value.botanical_identity_id}`,
          },
        ]
      : []),
    ...(record.kind === "group" && value.lifecycle === "active" && onPotOn
      ? [
          {
            id: "split-plants",
            label: t("plantScreen.splitIntoPlants"),
            onSelect: onPotOn,
          },
        ]
      : []),
    ...(value.lifecycle === "active" && onTransfer
      ? [
          {
            id: "transfer",
            label:
              record.kind === "plant"
                ? t("plantScreen.transfer")
                : t("plantScreen.transferGroup"),
            onSelect: onTransfer,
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
      label: t("plantScreen.printLabel"),
      icon: "print" as const,
      href: labelComposerHref(
        record.kind === "plant" ? "plant" : "plant-group",
        value.id,
      ),
    },
    ...(value.originating_sowing_id && onUndoCreation
      ? [
          {
            id: "undo-creation",
            label:
              value.lifecycle === "reversed"
                ? t("plantScreen.creationReversed")
                : t("plantScreen.undoCreation"),
            onSelect: onUndoCreation,
          },
        ]
      : []),
  ];

  const originContent = value.originating_propagation_attempt_id ? (
    <a href={`#/cuttings/attempts/${value.originating_propagation_attempt_id}`}>
      {t("plantScreen.rootedFromCuttings")}
    </a>
  ) : originatingGroup ? (
    <>
      <span>{t("plantScreen.extractedFromGroup")}</span>
      {" · "}
      <a href={`#/plant-groups/${originatingGroup.id}`}>
        {recordName(originatingGroup, t("plantScreen.unlabelledPlantGroup"))}
      </a>
    </>
  ) : value.originating_sowing ? (
    <>
      <span>{t("plantScreen.fromSowing")}</span>
      {" · "}
      <a href={`#/sowings/${value.originating_sowing.id}`}>
        {recordName(
          value.originating_sowing,
          t("plantScreen.unlabelledSowing"),
        )}
      </a>
    </>
  ) : isWildOther(
      value.direct_origin_kind,
      value.direct_origin_detail,
      value.acquisition,
    ) ? (
    <span>{t("plantScreen.collectedInTheWild")}</span>
  ) : (
    <span>{originLabels[value.direct_origin_kind ?? "unknown"]}</span>
  );

  return (
    <JournalScope version={value.updated_at}>
      <article className="collection-detail ui-detail-page plant-detail record-detail-shell">
        <RecordFrame
          resetKey={currentRecordKey}
          breadcrumbs={[
            { label: t("plantScreen.collection"), href: "#/dashboard" },
            {
              label: t("plantScreen.plants"),
              href: "#/plants",
              onClick: onReturnToList
                ? (event) => {
                    if (
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey &&
                      event.button === 0
                    ) {
                      event.preventDefault();
                      onReturnToList();
                    }
                  }
                : undefined,
            },
            { label: title },
          ]}
          kindLabel={
            record.kind === "plant"
              ? t("plantScreen.plantCapitalized")
              : t("plantScreen.plantGroupCapitalized")
          }
          title={title}
          headingRef={headingRef}
          showStats={!(tab !== "overview")}
          thumbnail={
            hasThumbnail ? (
              <RecordVisual
                photo={value.primary_photo}
                showSource
                compact
                label={
                  value.label ??
                  (record.kind === "plant"
                    ? t("plantScreen.plant")
                    : t("plantScreen.plantGroup"))
                }
                identity={matchedIdentity ?? value.botanical_identity}
                kind={record.kind}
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
            <a href={`#/identities/${value.botanical_identity.id}`}>
              {formatQualifiedName(
                value.botanical_identity.display_label,
                value.identification_qualifier,
              )}
            </a>
          }
          status={
            <LifecycleStatus state={value.lifecycle}>
              {lifecycleLabel(record)}
            </LifecycleStatus>
          }
          location={
            value.location ? (
              <a href={`#/locations/${value.location.id}`}>
                {value.location.display_path}
              </a>
            ) : undefined
          }
          primaryAction={
            <button
              className="button--primary"
              type="button"
              onClick={() => {
                selectTab("activity");
                setJournalEntryRequest((count) => count + 1);
              }}
            >
              {t("plantScreen.addJournalEntry")}
            </button>
          }
          editLabel={
            record.kind === "plant"
              ? t("plantScreen.editPlant")
              : t("plantScreen.editPlantGroup")
          }
          onEdit={(trigger) => {
            onEdit(trigger);
          }}
          actions={menuActions}
          deleteAction={
            canWrite && onDelete
              ? {
                  id: "delete",
                  label: t("plantScreen.deletePermanently"),
                  danger: true,
                  onSelect: () => {
                    setConfirmDelete(true);
                  },
                }
              : null
          }
          stats={
            record.kind === "plant"
              ? [
                  {
                    id: "in-collection",
                    label: t("plantScreen.inCollection"),
                    value: (() => {
                      const days = daysSince(value.collection_entry_date);
                      if (days !== null) return daysLabel(days);
                      return value.collection_entry_date
                        ? `since ${dateLabel(value.collection_entry_date)}`
                        : t("plantScreen.dateNotRecorded");
                    })(),
                  },
                  {
                    id: "activity",
                    label: t("plantScreen.activity"),
                    value: <JournalEntryCount target="plant" id={value.id} />,
                    onClick: () => {
                      selectTab("activity");
                    },
                  },
                  {
                    id: "harvests",
                    label: t("plantScreen.harvests"),
                    value: (
                      <CountSlot value={harvests ? harvests.length : null} />
                    ),
                    onClick: () => {
                      selectTab("harvests");
                    },
                  },
                ]
              : [
                  {
                    id: "plants",
                    label: t("plantScreen.plantsLowercase"),
                    value:
                      quantityLabel(record) ?? t("plantScreen.quantityUnknown"),
                  },
                  {
                    id: "extracted",
                    label: t("plantScreen.extracted"),
                    value: String(extractedPlants.length),
                    onClick: () => {
                      selectTab("lineage");
                    },
                  },
                  {
                    id: "activity",
                    label: t("plantScreen.activity"),
                    value: <JournalEntryCount target="group" id={value.id} />,
                    onClick: () => {
                      selectTab("activity");
                    },
                  },
                  {
                    id: "harvests",
                    label: t("plantScreen.harvests"),
                    value: (
                      <CountSlot value={harvests ? harvests.length : null} />
                    ),
                    onClick: () => {
                      selectTab("harvests");
                    },
                  },
                ]
          }
          tabsSlot={
            <PlantDetailTabs
              target={record.kind}
              id={value.id}
              harvestCount={harvests ? harvests.length : null}
              photoCount={photoCount}
              selected={tab}
              onSelect={setTab}
            />
          }
        />
        {showQr && (
          <LabelQrDialog
            kind={record.kind === "plant" ? "plant" : "plant-group"}
            id={value.id}
            name={title}
            returnFocusTo={qrTrigger}
            onClose={() => {
              setShowQr(false);
            }}
          />
        )}
        {confirmDelete && onDelete && onDeleted && (
          <MaterialDeleteDialog
            recordLabel={(() => {
              const identity = value.botanical_identity.display_label;
              return identity && !title.includes(identity)
                ? `${title} (${identity})`
                : title;
            })()}
            recordHref={`#/${route}/${value.id}`}
            apiPath={`/api/v1/${route}/${value.id}`}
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
        {crossing && (
          <CrossDialog
            seedParent={{
              kind: record.kind === "plant" ? "plant" : "plant_group",
              id: value.id,
              label: title,
            }}
            onDone={() => {
              setCrossing(false);
              setCrossVersion((current) => current + 1);
            }}
            onCancel={() => {
              setCrossing(false);
            }}
          />
        )}
        {tab === "overview" && (
          <div
            id="panel-overview"
            className="detail-tab-panel record-overview-grid"
            role="tabpanel"
            aria-labelledby="tab-overview"
          >
            <div>
              <FactsList
                headingId="plant-overview-details"
                showEmptySectionsHint={photoCount === 0}
                rows={[
                  {
                    id: "identity",
                    label: t("plantScreen.botanicalIdentity"),
                    value: (
                      <IdentificationFact
                        name={formatQualifiedName(
                          value.botanical_identity.display_label,
                          value.identification_qualifier,
                        )}
                        href={`#/identities/${value.botanical_identity.id}`}
                        onReidentify={
                          canWrite && value.lifecycle !== "reversed"
                            ? () => {
                                onReidentify(document.createElement("button"));
                              }
                            : undefined
                        }
                        onOpenHistory={() => {
                          setShowIdHistory((v) => !v);
                        }}
                      />
                    ),
                  },
                  {
                    id: "location",
                    label:
                      value.lifecycle === "active"
                        ? t("plantScreen.location")
                        : t("plantScreen.lastRecordedLocation"),
                    value: value.location ? (
                      <a href={`#/locations/${value.location.id}`}>
                        {value.location.display_path}
                      </a>
                    ) : (
                      <NotRecordedInline
                        onAction={
                          canWrite && value.lifecycle === "active"
                            ? onMove
                            : undefined
                        }
                      />
                    ),
                  },
                  ...(record.kind === "group"
                    ? [
                        {
                          id: "quantity",
                          label:
                            value.lifecycle === "active"
                              ? t("plantScreen.currentQuantity")
                              : t("plantScreen.recordedQuantity"),
                          value: quantityLabel(record),
                        },
                      ]
                    : []),
                  {
                    id: "origin",
                    label: t("plantScreen.origin"),
                    value: (
                      <>
                        {originContent}
                        {!originatingGroup &&
                          !value.originating_sowing &&
                          value.direct_origin_kind === "other" &&
                          value.direct_origin_detail && (
                            <> · {value.direct_origin_detail}</>
                          )}
                      </>
                    ),
                  },
                  {
                    id: "supplier",
                    label: t("plantScreen.supplier"),
                    hidden:
                      Boolean(originatingGroup) ||
                      Boolean(value.originating_sowing) ||
                      !value.supplier,
                    value: value.supplier ? (
                      <a href={`#/suppliers/${value.supplier.id}`}>
                        {value.supplier.name}
                      </a>
                    ) : null,
                  },
                  {
                    id: "provenance",
                    label: t("plantScreen.materialProvenance"),
                    hidden:
                      Boolean(originatingGroup) ||
                      Boolean(value.originating_sowing) ||
                      (!value.material_provenance && !value.provenance_site),
                    value: (
                      <>
                        {value.provenance_site && (
                          <a href={`#/geography/${value.provenance_site.id}`}>
                            {value.provenance_site.geographic_place_path
                              ? `${value.provenance_site.geographic_place_path} → `
                              : ""}
                            {value.provenance_site.name}
                          </a>
                        )}
                        {value.provenance_site &&
                          value.material_provenance &&
                          " · "}
                        {value.material_provenance?.display_path}
                      </>
                    ),
                  },
                  {
                    id: "acquisition",
                    label: t("plantScreen.acquisition"),
                    hidden: !value.acquisition,
                    value: <AcquisitionFact acquisition={value.acquisition} />,
                  },
                  {
                    id: "entry-date",
                    label: t("plantScreen.collectionEntry"),
                    value: value.collection_entry_date ? (
                      dateLabel(value.collection_entry_date)
                    ) : (
                      <NotRecordedInline
                        onAction={() => {
                          onEdit(document.createElement("button"));
                        }}
                      />
                    ),
                  },
                  {
                    id: "notes",
                    label: t("plantScreen.notes"),
                    value: value.notes ? (
                      <span className="preserve-lines">{value.notes}</span>
                    ) : (
                      <NotRecordedInline />
                    ),
                  },
                ]}
              />
              {showIdHistory && (
                <div style={{ marginTop: "var(--space-3)" }}>
                  <IdentificationCard
                    kind={record.kind === "plant" ? "plant" : "plant_group"}
                    recordId={value.id}
                    recordLabel={title}
                    currentIdentityId={value.botanical_identity_id}
                    identities={identities}
                    refreshKey={value.updated_at}
                    onChanged={() => {
                      void onEventTargetRefresh();
                    }}
                    onIdentityCreated={onIdentityCreated}
                  />
                </div>
              )}
            </div>
            <RecordAlmanac
              kind={record.kind === "plant" ? "plant" : "plant_group"}
              id={value.id}
              current={value.lifecycle === "active"}
              journal={{
                target: record.kind,
                href: `#/${route}/${value.id}?tab=activity`,
                onOpen: () => {
                  selectTab("activity");
                },
              }}
            />
          </div>
        )}
        {tab === "activity" && (
          <div
            id="panel-activity"
            className="detail-tab-panel"
            role="tabpanel"
            aria-labelledby="tab-activity"
          >
            <EventJournal
              key={`${record.kind}:${value.id}:${value.updated_at}`}
              targetKind={record.kind}
              targetId={value.id}
              targetLabel={title}
              locations={locations}
              onTargetRefresh={onEventTargetRefresh}
              openCreateRequest={journalEntryRequest}
              onCreateRequestHandled={() => {
                setJournalEntryRequest(0);
              }}
              onMove={
                canWrite && onMove && value.lifecycle === "active"
                  ? onMove
                  : undefined
              }
              onTransfer={
                value.lifecycle === "active" && onTransfer
                  ? onTransfer
                  : undefined
              }
              harvestHref={harvestHref}
            />
            <div style={{ marginTop: "var(--space-4)" }}>
              <MoveHistoryCard
                kind={record.kind === "plant" ? "plant" : "plant_group"}
                recordId={value.id}
                refreshKey={value.updated_at}
              />
            </div>
            <div style={{ marginTop: "var(--space-4)" }}>
              <CrossesCard
                kind={record.kind === "plant" ? "plant" : "plant_group"}
                recordId={value.id}
                refreshKey={`${value.updated_at}:${String(crossVersion)}`}
                canWrite={canWrite}
              />
            </div>
          </div>
        )}
        {tab === "harvests" && (
          <div
            id="panel-harvests"
            className="detail-tab-panel"
            role="tabpanel"
            aria-labelledby="tab-harvests"
          >
            <RecordTable
              summary={t("plantScreen.countHarvestsCount", {
                count: harvests?.length ?? 0,
              })}
              emptyMessage={t("plantScreen.noHarvestsRecordedYet")}
              rows={harvests ?? []}
              columns={[
                {
                  id: "title",
                  header: t("plantScreen.harvestsCapitalized"),
                  render: (item) => (
                    <a href={`#/harvests/${item.id}`}>
                      {item.display_title ?? t("plantScreen.harvestFallback")}
                    </a>
                  ),
                },
                {
                  id: "date",
                  header: t("plantScreen.date"),
                  render: (item) => dateLabel(item.occurred_on ?? null),
                },
              ]}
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
            <LineagePanel
              key={`${record.kind}:${value.id}:${value.updated_at}`}
              kind={record.kind === "plant" ? "plants" : "plant-groups"}
              id={value.id}
            />
            <PedigreePanel
              endpoint={record.kind === "plant" ? "plants" : "plant-groups"}
              id={value.id}
              refreshKey={`${value.updated_at}:${String(crossVersion)}`}
            />
            {record.kind === "group" && (
              <section aria-label={t("plantScreen.extractionHistory")}>
                <h3>{t("plantScreen.extractedPlants")}</h3>
                {extractedPlants.length ? (
                  <RecordTable
                    rows={extractedPlants}
                    columns={[
                      {
                        id: "name",
                        header: t("plantScreen.plantCapitalized"),
                        render: (plant) => (
                          <a href={`#/plants/${plant.id}?tab=lineage`}>
                            {recordName(
                              plant,
                              t("plantScreen.unlabelledPlant"),
                            )}
                          </a>
                        ),
                      },
                      {
                        id: "identity",
                        header: t("plantScreen.botanicalIdentity"),
                        render: (plant) =>
                          plant.botanical_identity.display_label,
                      },
                      {
                        id: "status",
                        header: t("plantScreen.status"),
                        render: (plant) => (
                          <LifecycleStatus state={plant.lifecycle}>
                            {plantLifecycleLabels[plant.lifecycle]}
                          </LifecycleStatus>
                        ),
                      },
                    ]}
                  />
                ) : (
                  <DetailEmptyState>
                    {t("plantScreen.noExtractedPlants")}
                  </DetailEmptyState>
                )}
              </section>
            )}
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
              presentation="compact"
              key={`${record.kind}:${value.id}`}
              target={record.kind === "plant" ? "plant" : "plant_group"}
              targetId={value.id}
              targetLabel={title}
              primaryPhoto={value.primary_photo}
              onPrimaryChanged={onPrimaryChanged}
            />
          </div>
        )}
      </article>
    </JournalScope>
  );
}

const plantPage = {
  eyebrow: t("plantScreen.collection"),
  title: t("plantScreen.plants"),
  directory: true,
  titleId: "plants-title",
  description: t("plantScreen.yourPlantsAndGrowingGroups"),
};

interface BrowserNavigation extends EventTarget {
  currentEntry?: { index: number };
}

interface BrowserNavigateEvent extends Event {
  destination: { url: string; sameDocument: boolean };
  hashChange: boolean;
  navigationType: string;
}

function browserNavigation(): BrowserNavigation | undefined {
  return (window as Window & { navigation?: BrowserNavigation }).navigation;
}

function browserHistoryIndex(): number | undefined {
  return browserNavigation()?.currentEntry?.index;
}

function plantCreationKey(hash: string): string | null {
  const [path, query] = hash.split("?", 2);
  const params = new URLSearchParams(query);
  if (path !== "#/plants" || params.get("action") !== "create") return null;
  const kind = params.get("kind");
  return `${kind === "plant" || kind === "group" ? kind : ""}:${params.get("identity") ?? ""}`;
}

function currentCreationParent(): string | undefined {
  const state = window.history.state as {
    collectionPageParent?: string;
  } | null;
  return state?.collectionPageParent;
}

export function PlantScreen({
  initialId,
  initialKind = "plant",
  initialTypeFilter = "all",
  initialTab,
  initialIdentityId,
  initialCreationKind,
  initialExtractionId,
  startCreating = false,
  registerFormDeparture,
}: {
  initialId?: string;
  initialKind?: RecordKind;
  initialTypeFilter?: "all" | RecordKind;
  initialTab?: string;
  initialIdentityId?: string;
  initialCreationKind?: RecordKind;
  initialExtractionId?: string;
  startCreating?: boolean;
  registerFormDeparture?: (guard: (proceed: () => void) => void) => () => void;
} = {}) {
  const recordName = useRecordName();

  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const presentation = useDirectoryPresentation("plants");
  const DirectoryItem =
    presentation.view === "list" ? DirectoryRow : DirectoryCard;
  const directoryList = useRef<HTMLUListElement | null>(null);

  const [collection, setCollection] = useState<CollectionState>({
    status: "loading",
  });
  const [references, setReferences] = useState<References | null>(null);
  const [identityDraft, setIdentityDraft] = useState<string | null>(null);
  const [reidentifying, setReidentifying] = useState<PlantRecord | null>(null);
  const reidentifyTrigger = useRef<HTMLElement | null>(null);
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
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [reversalRevision, setReversalRevision] = useState(0);
  const [detail, setDetail] = useState<DetailState>({ status: "idle" });
  const [selectedKey, setSelectedKey] = useState<string | null>(
    initialId ? `${initialKind}:${initialId}` : null,
  );
  const routedKey = initialId ? `${initialKind}:${initialId}` : null;
  const lastRoutedKey = useRef(routedKey);
  const [mobileDetail, setMobileDetail] = useState(Boolean(initialId));
  const {
    expanded: creationExpanded,
    triggerRef: creationTriggerRef,
    panelRef: creationPanelRef,
    open: openCreation,
    close: closeCreation,
    focusFirst: focusCreation,
  } = useCreationDisclosure();

  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState<PlantRecord | null>(null);
  const [potOnOpen, setPotOnOpen] = useState(false);
  const [reversalOpen, setReversalOpen] = useState(false);
  const [locationCorrection, setLocationCorrection] = useState(false);
  const [creationKind, setCreationKind] = useState<RecordKind | null>(null);
  const [form, setForm] = useState<FormState>(blankForm);
  const [formResetVersion, setFormResetVersion] = useState(0);
  const formElement = useRef<HTMLFormElement>(null);
  const addAnother = useRef(false);
  const [save, setSave] = useState<SaveState>({ status: "idle" });
  const [extractionSource, setExtractionSource] =
    useState<PlantGroupResponse | null>(null);
  const view = useDirectoryView(
    "plants",
    () => {
      setSelectedKey(null);
      setMobileDetail(false);
      setEditing(false);
      setExtractionSource(null);
      setCreationKind(null);
      setForm(blankForm());
      setFormResetVersion((value) => value + 1);
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    },
    { type: initialTypeFilter },
  );
  const lifecycleFilter = view.state.lifecycle;
  const setLifecycleFilter = (value: "active" | "history" | "all") => {
    view.update("lifecycle", value);
  };
  const typeFilter = view.state.type;
  const setTypeFilter = (value: "all" | RecordKind) => {
    view.update("type", value);
  };
  const identityFilter = view.state.identity_id;
  const search = view.state.q;
  const setSearch = (value: string) => {
    view.update("q", value);
  };
  const [transferTarget, setTransferTarget] = useState<PlantRecord | null>(
    null,
  );
  const [transferDate, setTransferDate] = useState<PartialDate | null>(null);
  const [transferRecipient, setTransferRecipient] = useState("");
  const [transferNotes, setTransferNotes] = useState("");
  const [transferState, setTransferState] = useState<TransferState>({
    status: "idle",
  });
  const [reintegration, setReintegration] = useState<ReintegrationState>({
    status: "idle",
  });
  const [reintegrationOpen, setReintegrationOpen] = useState(false);
  const [reintegrationMutation, setReintegrationMutation] =
    useState<ReintegrationMutationState>({ status: "idle" });
  const [lastSelectedKey, setLastSelectedKey] = useState(selectedKey);
  if (lastSelectedKey !== selectedKey) {
    setLastSelectedKey(selectedKey);
    setMoving(null);
    setReidentifying(null);
    setPotOnOpen(false);
    setReversalOpen(false);
    setTransferTarget(null);
    setReintegrationOpen(false);
    setLocationCorrection(false);
    setIdentityDraft(null);
  }
  const feedback = useRef<HTMLDivElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const extractionTrigger = useRef<HTMLButtonElement | null>(null);
  const recordMoreTrigger = useRef<HTMLButtonElement>(null);
  const transferTrigger = useRef<HTMLElement | null>(null);
  const reintegrationTrigger = useRef<HTMLButtonElement | null>(null);
  const transferDialog = useRef<HTMLDivElement | null>(null);
  const reintegrationDialog = useRef<HTMLDivElement | null>(null);
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const editBaseline = useRef("");
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const directEditHandled = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("plantScreen.discardUnsavedPlantChanges"),
  });
  const isEditModal = editing && Boolean(selectedKey) && !extractionSource;
  const isCreateOrExtractPage =
    editing && (!selectedKey || Boolean(extractionSource));
  const detailHash = selectedKey
    ? `#/${selectedKey.startsWith("group:") ? "plant-groups" : "plants"}/${selectedKey.split(":")[1]}`
    : undefined;
  const edit = useEditRoute({
    routeIsEdit: isEditModal || initialTab === "edit",
    canClose: () => save.status !== "saving",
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
    detailHash,
  });
  const requestEditDeparture = edit.requestDeparture;
  useEffect(() => {
    if (!editing || !selectedKey || extractionSource) return;
    return registerFormDeparture?.(requestEditDeparture);
  }, [
    editing,
    selectedKey,
    extractionSource,
    registerFormDeparture,
    requestEditDeparture,
  ]);
  const contextualCreationKey = useRef<string | null>(null);
  const creationBaseline = useRef("");
  const creationHash = useRef("");
  const creationHistoryIndex = useRef<number | undefined>(undefined);
  const creationParent = useRef<string | undefined>(undefined);
  const creationRestoring = useRef(false);
  const creationRouteKey = startCreating
    ? `${initialCreationKind ?? ""}:${initialIdentityId ?? ""}`
    : null;
  const previousCreateRoute = useRef(startCreating);
  useEffect(() => {
    if (previousCreateRoute.current && !startCreating && creationExpanded) {
      setEditing(false);
      setMobileDetail(false);
      setCreationKind(null);
      setSave({ status: "idle" });
      closeCreation();
    }
    previousCreateRoute.current = startCreating;
    if (!startCreating) {
      contextualCreationKey.current = null;
      creationBaseline.current = "";
      creationHash.current = "";
      creationRestoring.current = false;
    }
  }, [startCreating, creationExpanded, closeCreation]);
  useCollectionPageReturnFocus(
    Boolean(references) &&
      !editing &&
      (!initialId || detail.status === "ready"),
  );

  useEffect(() => {
    if (initialExtractionId) {
      lastRoutedKey.current = null;
      return;
    }
    if (isEditModal && lastRoutedKey.current === routedKey) {
      return;
    }
    if (!routedKey && lastRoutedKey.current) {
      lastRoutedKey.current = null;
      const timeout = window.setTimeout(() => {
        setMobileDetail(false);
      }, 0);
      return () => {
        window.clearTimeout(timeout);
      };
    }
    if (!routedKey || routedKey === lastRoutedKey.current) return;
    lastRoutedKey.current = routedKey;
    directEditHandled.current = false;
    if (routedKey === selectedKey) {
      // Browser Forward must reopen retained Details without resetting workflow feedback.
      const timeout = window.setTimeout(() => {
        setMobileDetail(true);
      }, 0);
      return () => {
        window.clearTimeout(timeout);
      };
    }
    const timeout = window.setTimeout(() => {
      setExtractionSource(null);
      setDetail({ status: "loading", key: routedKey });
      setSelectedKey(routedKey);
      setMobileDetail(true);
      setEditing(false);
      setCreationKind(null);
      setForm(blankForm());
      setFormResetVersion((value) => value + 1);
      setSave({ status: "idle" });
      closeCreation({ returnFocus: false });
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [routedKey, selectedKey, isEditModal, initialExtractionId, closeCreation]);

  const extractionRouteStarted = useRef<string | undefined>(undefined);
  const extractionRouteSource =
    collection.status === "ready"
      ? collection.records.find(
          (record) =>
            record.kind === "group" && record.value.id === initialExtractionId,
        )
      : undefined;
  const extractionRouteError =
    initialExtractionId && collection.status === "ready"
      ? extractionRouteSource?.kind !== "group"
        ? t("plantScreen.florabaseCouldNotFindThe")
        : extractionRouteSource.value.lifecycle !== "active"
          ? t("plantScreen.plantsCanOnlyBeExtracted")
          : ""
      : "";
  useEffect(() => {
    if (!initialExtractionId) {
      if (extractionRouteStarted.current) {
        setExtractionSource(null);
        setEditing(false);
        setCreationKind(null);
        closeCreation({ returnFocus: false });
      }
      extractionRouteStarted.current = undefined;
      return;
    }
    if (
      collection.status !== "ready" ||
      !references ||
      extractionRouteStarted.current === initialExtractionId
    )
      return;
    const source = collection.records.find(
      (record) =>
        record.kind === "group" && record.value.id === initialExtractionId,
    );
    if (source?.kind !== "group" || source.value.lifecycle !== "active") return;
    const timeout = window.setTimeout(() => {
      extractionRouteStarted.current = initialExtractionId;
      setExtractionSource(source.value);
      setSelectedKey(null);
      setDetail({ status: "idle" });
      setCreationKind("plant");
      setEditing(true);
      setMobileDetail(true);
      setForm({
        ...blankForm(),
        botanicalIdentityId: source.value.botanical_identity_id,
        locationId: source.value.location_id ?? "",
      });
      setFormResetVersion((value) => value + 1);
      setSave({ status: "idle" });
      openCreation();
    }, 0);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [
    initialExtractionId,
    collection,
    references,
    openCreation,
    closeCreation,
  ]);
  const isCreationActive = editing && !selectedKey && !extractionSource;

  const isCreationDirty = useCallback(
    () =>
      JSON.stringify(form) !== creationBaseline.current ||
      hasDateDraft(formElement.current),
    [form],
  );

  const requestDiscardCreation = useCallback(
    (proceed: () => void) => {
      if (save.status === "saving") return;
      unsavedGuard.confirm(isCreationDirty(), () => {
        creationBaseline.current = "";
        proceed();
      });
    },
    [isCreationDirty, save.status, unsavedGuard],
  );

  useEffect(() => {
    if (!isCreationActive || !creationBaseline.current) return;
    const unregister = registerFormDeparture?.(requestDiscardCreation);
    const navigation = browserNavigation();
    const guardNativeNavigation = (event: Event) => {
      const next = event as BrowserNavigateEvent;
      if (
        !creationBaseline.current ||
        creationRestoring.current ||
        !next.cancelable ||
        !next.destination.sameDocument ||
        (!next.hashChange && next.navigationType !== "traverse")
      )
        return;
      const hash = new URL(next.destination.url).hash;
      if (plantCreationKey(hash) === contextualCreationKey.current) return;
      if (save.status === "saving") {
        event.preventDefault();
        return;
      }
      if (!isCreationDirty()) {
        creationBaseline.current = "";
        return;
      }
      // A cancellation before traversal also prevents Chromium from
      // restoring persisted form values into the still-mounted editor.
      event.preventDefault();
      requestDiscardCreation(() => {
        window.location.hash = hash;
      });
    };
    const guardDeparture = (event: Event) => {
      if (isRecordTaskNavigation(event)) return;
      if (window.location.hash === creationHash.current) {
        creationRestoring.current = false;
        return;
      }
      if (creationRestoring.current) {
        event.stopImmediatePropagation();
        return;
      }
      if (
        plantCreationKey(window.location.hash) === contextualCreationKey.current
      ) {
        creationHash.current = window.location.hash;
        creationHistoryIndex.current = browserHistoryIndex();
        return;
      }
      if (!creationBaseline.current) return;
      if (save.status !== "saving" && !isCreationDirty()) {
        // A traversal can dispatch both popstate and hashchange before React
        // replaces this form. The second event needs no further approval.
        creationBaseline.current = "";
        return;
      }
      const targetHash = window.location.hash;
      event.stopImmediatePropagation();
      const currentIndex = browserHistoryIndex();
      const sourceIndex = creationHistoryIndex.current;
      if (
        sourceIndex !== undefined &&
        currentIndex !== undefined &&
        sourceIndex !== currentIndex
      ) {
        creationRestoring.current = true;
        window.history.go(sourceIndex - currentIndex);
      } else if (
        currentIndex === undefined &&
        event.type === "popstate" &&
        window.location.hash === creationParent.current &&
        (window.history.state as { collectionReturnFocus?: string } | null)
          ?.collectionReturnFocus === "create"
      ) {
        // Older browsers can identify the parent entry inserted by
        // openCollectionPage even without the Navigation API's indices.
        creationRestoring.current = true;
        window.history.forward();
      } else if (creationHash.current) {
        window.history.replaceState(
          window.history.state,
          "",
          creationHash.current,
        );
      }
      if (save.status !== "saving") {
        requestDiscardCreation(() => {
          if (targetHash === creationParent.current) window.history.back();
          else window.location.hash = targetHash;
        });
      }
    };
    navigation?.addEventListener("navigate", guardNativeNavigation);
    window.addEventListener("popstate", guardDeparture, true);
    window.addEventListener("hashchange", guardDeparture, true);
    return () => {
      unregister?.();
      navigation?.removeEventListener("navigate", guardNativeNavigation);
      window.removeEventListener("popstate", guardDeparture, true);
      window.removeEventListener("hashchange", guardDeparture, true);
    };
  }, [
    isCreationActive,
    isCreationDirty,
    registerFormDeparture,
    requestDiscardCreation,
    save.status,
  ]);

  useEffect(() => {
    if (
      !startCreating ||
      !references ||
      !creationRouteKey ||
      contextualCreationKey.current === creationRouteKey
    )
      return;
    contextualCreationKey.current = creationRouteKey;
    creationHash.current = window.location.hash;
    creationHistoryIndex.current = browserHistoryIndex();
    creationParent.current = currentCreationParent();
    creationRestoring.current = false;
    const nextForm: FormState = {
      ...blankForm(),
      botanicalIdentityId: initialIdentityId ?? "",
    };
    creationBaseline.current = JSON.stringify(nextForm);
    setExtractionSource(null);
    setSelectedKey(null);
    setDetail({ status: "idle" });
    setCreationKind(initialCreationKind ?? null);
    setEditing(true);
    setMobileDetail(true);
    setForm(nextForm);
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }, [
    creationRouteKey,
    initialCreationKind,
    initialIdentityId,
    openCreation,
    references,
    startCreating,
  ]);

  useEffect(() => {
    if (isCreateOrExtractPage) editorHeading.current?.focus();
  }, [isCreateOrExtractPage, extractionSource, creationKind]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    Promise.all([
      listPlants(capability, controller.signal),
      listPlantGroups(capability, controller.signal),
      listBotanicalIdentities(capability, controller.signal),
      listSowings(capability, controller.signal),
      listSuppliers(capability, controller.signal),
      listGeographicPlaces(capability, controller.signal),
      listLocations(capability, controller.signal),
      listProvenanceSites(capability, controller.signal),
    ])
      .then(
        ([
          plants,
          groups,
          identities,
          sowings,
          suppliers,
          places,
          locations,
          sites,
        ]) => {
          const records: PlantRecord[] = [
            ...plants.map((value): PlantRecord => ({ kind: "plant", value })),
            ...groups.map((value): PlantRecord => ({ kind: "group", value })),
          ];
          setCollection({ status: "ready", records });
          setReferences({
            identities,
            sowings,
            suppliers,
            places,
            locations,
            sites,
          });
          setSelectedKey((current) =>
            current && records.some((record) => recordKey(record) === current)
              ? current
              : null,
          );
        },
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setCollection({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, attempt]);

  useEffect(() => {
    if (!selectedKey || !authorized) return;
    if (detail.status === "ready" && recordKey(detail.record) === selectedKey)
      return;
    // A failed read stays failed until Retry: re-reading on every error would loop.
    if (detail.status === "error" && detail.key === selectedKey) return;
    const [kind, id] = selectedKey.split(":", 2) as [RecordKind, string];
    const controller = new AbortController();
    const request =
      kind === "plant"
        ? getPlant(id, capability, controller.signal)
        : getPlantGroup(id, capability, controller.signal);
    void request
      .then((value) => {
        const record = { kind, value } as PlantRecord;
        setReintegration(
          record.kind === "plant" && record.value.originating_plant_group_id
            ? { status: "loading" }
            : { status: "idle" },
        );
        setDetail({ status: "ready", record });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else
          setDetail({
            status: "error",
            key: selectedKey,
            notFound: error instanceof ApiError && error.status === 404,
          });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    sessionExpired,
    detail,
    detailAttempt,
    selectedKey,
  ]);

  useEffect(() => {
    if (
      !authorized ||
      !mobileDetail ||
      detail.status !== "ready" ||
      detail.record.kind !== "plant" ||
      !detail.record.value.originating_plant_group_id
    )
      return;
    const controller = new AbortController();
    void getPlantReintegrationEligibility(
      detail.record.value.id,
      capability,
      controller.signal,
    )
      .then((eligibility) => {
        setReintegration({ status: "ready", eligibility });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setReintegration({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, detail, mobileDetail]);

  useEffect(() => {
    if (!transferTarget && transferTrigger.current) {
      if (transferTrigger.current.isConnected) transferTrigger.current.focus();
      transferTrigger.current = null;
    }
  }, [transferTarget]);

  useEffect(() => {
    if (!reintegrationOpen && reintegrationTrigger.current) {
      if (reintegrationTrigger.current.isConnected)
        reintegrationTrigger.current.focus();
      reintegrationTrigger.current = null;
    }
  }, [reintegrationOpen]);

  useEffect(() => {
    if (save.status === "error") feedback.current?.focus();
  }, [save]);

  useRecordDetailFocus({
    recordKey: mobileDetail ? selectedKey : null,
    detailReady:
      detail.status === "ready" && recordKey(detail.record) === selectedKey,
    directoryReady: collection.status === "ready",
    paused: editing || creationExpanded,
    headingRef: detailHeading,
    directoryRef: directoryList,
    fallbackId: "plant-search",
  });

  const records = useMemo(
    () => (collection.status === "ready" ? collection.records : []),
    [collection],
  );
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return records.filter((record) => {
      if (
        identityFilter &&
        record.value.botanical_identity_id !== identityFilter
      )
        return false;
      const value = record.value;
      const lifecycleMatch =
        lifecycleFilter === "all" ||
        (lifecycleFilter === "active"
          ? value.lifecycle === "active"
          : value.lifecycle !== "active");
      const typeMatch = typeFilter === "all" || record.kind === typeFilter;
      const sowing = value.originating_sowing_id
        ? references?.sowings.find(
            ({ id }) => id === value.originating_sowing_id,
          )
        : undefined;
      const originatingGroup =
        record.kind === "plant" ? record.value.originating_plant_group : null;
      const textMatch =
        !query ||
        [
          value.botanical_identity.display_label,
          value.label,
          value.location?.display_path,
          value.supplier?.name,
          value.originating_sowing?.label,
          value.originating_sowing?.botanical_identity_display_label,
          originatingGroup?.label,
          originatingGroup?.botanical_identity.display_label,
          sowing?.seed_lot.label,
        ].some((item) => item?.toLocaleLowerCase().includes(query));
      return lifecycleMatch && typeMatch && textMatch;
    });
  }, [
    identityFilter,
    lifecycleFilter,
    records,
    references,
    search,
    typeFilter,
  ]);

  const ordered = sortDirectory(
    filtered,
    view.state.sort,
    (record) => recordName(record.value, ""),
    (record) => record.value.collection_entry_date,
  );
  const pagination = useDirectoryPagination(
    ordered,
    JSON.stringify(view.state) +
      ordered.map((record) => recordKey(record)).join(","),
  );
  const visible = pagination.visible;
  const bulkChoices = visible.map((record) => ({
    kind:
      record.kind === "plant" ? ("plant" as const) : ("plant_group" as const),
    id: record.value.id,
    label: `${record.kind === "plant" ? t("plantScreen.plantCapitalized") : t("plantScreen.plantGroupCapitalized")} · ${recordName(record.value, record.value.botanical_identity.display_label)}`,
    eligible: record.value.lifecycle === "active",
  }));
  const bulk = useBulkSelection(
    JSON.stringify(view.state) + String(initialId) + String(editing),
    bulkChoices,
    true,
  );
  const selected =
    detail.status === "ready" && recordKey(detail.record) === selectedKey
      ? detail.record
      : !mobileDetail && !editing
        ? (records.find((record) => recordKey(record) === selectedKey) ?? null)
        : null;
  useEffect(() => {
    if (initialTab !== "edit") {
      directEditHandled.current = false;
      return;
    }
    if (
      directEditHandled.current ||
      !selected ||
      recordKey(selected) !== routedKey
    )
      return;
    directEditHandled.current = true;
    const timer = window.setTimeout(() => {
      const values = formFrom(selected);
      editBaseline.current = JSON.stringify(values);
      setForm(values);
      setFormResetVersion((value) => value + 1);
      setEditing(true);
      setMobileDetail(true);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [initialTab, selected, routedKey]);

  if (!references && collection.status === "loading")
    return (
      <section
        className="workspace plants-workspace"
        aria-labelledby="plants-title"
      >
        {initialId ? (
          <span className="sr-only" id={plantPage.titleId}>
            {plantPage.title}
          </span>
        ) : (
          <PageFrame {...plantPage} />
        )}
        {initialId ? (
          <DetailLoading
            eyebrow={t("plantScreen.plants")}
            label={t("plantScreen.loadingPlants")}
            parents={[
              { label: t("plantScreen.collection"), href: "#/dashboard" },
              { label: t("plantScreen.plants"), href: "#/plants" },
            ]}
            className="plant-detail"
          />
        ) : (
          <p role="status">{t("plantScreen.loadingPlants")}</p>
        )}
      </section>
    );
  if (collection.status === "error" || !references)
    return (
      <section
        className="workspace plants-workspace"
        aria-labelledby="plants-title"
      >
        {initialId ? (
          <span className="sr-only" id={plantPage.titleId}>
            {plantPage.title}
          </span>
        ) : (
          <PageFrame {...plantPage} />
        )}
        <div className="notice notice--error" role="alert">
          <p>{t("plantScreen.florabaseCouldNotLoadThe")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("plantScreen.retry")}
          </button>
        </div>
      </section>
    );
  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);
  const pending = save.status === "saving";

  const formKind = extractionSource
    ? "plant"
    : (selected?.kind ?? creationKind);
  const extractedEdit =
    !extractionSource &&
    selected?.kind === "plant" &&
    Boolean(selected.value.originating_plant_group_id);
  const cuttingEdit = Boolean(
    selected?.value.originating_propagation_attempt_id,
  );

  function startCreate() {
    const nextForm = blankForm();
    contextualCreationKey.current = ":";
    creationHash.current = "#/plants?action=create";
    creationBaseline.current = JSON.stringify(nextForm);
    creationRestoring.current = false;
    openCollectionPage("#/plants?action=create");
    creationHistoryIndex.current = browserHistoryIndex();
    creationParent.current = currentCreationParent();
    setExtractionSource(null);
    setSelectedKey(null);
    setDetail({ status: "idle" });
    setCreationKind(null);
    setEditing(true);
    setMobileDetail(true);
    setForm(nextForm);
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
    openCreation();
  }

  function chooseCreationKind(kind: RecordKind) {
    const nextHash = `#/plants?action=create&kind=${kind}${initialIdentityId ? `&identity=${encodeURIComponent(initialIdentityId)}` : ""}`;
    const nextForm: FormState = {
      ...blankForm(),
      botanicalIdentityId: initialIdentityId ?? "",
    };
    contextualCreationKey.current = `${kind}:${initialIdentityId ?? ""}`;
    creationHash.current = nextHash;
    creationBaseline.current = JSON.stringify(nextForm);
    creationRestoring.current = false;
    setRecordRoute(nextHash, true, window.history.state);
    creationHistoryIndex.current = browserHistoryIndex();
    setCreationKind(kind);
    setForm(nextForm);
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
  }

  function startEdit(record: PlantRecord, trigger: HTMLButtonElement) {
    editTrigger.current = trigger;
    directEditHandled.current = true;
    setSelectedKey(recordKey(record));
    setDetail({ status: "ready", record });
    setExtractionSource(null);
    if (creationExpanded) closeCreation({ returnFocus: false });
    setCreationKind(null);
    const values = formFrom(record);
    editBaseline.current = JSON.stringify(values);
    setForm(values);
    setFormResetVersion((value) => value + 1);
    setLocationCorrection(false);
    setEditing(true);

    edit.open(
      `#/${record.kind === "plant" ? "plants" : "plant-groups"}/${record.value.id}?tab=edit`,
    );
    setSave({ status: "idle" });
  }

  function cancelEditor() {
    if (selected && !extractionSource) {
      edit.close();
      return;
    }
    const finishCancel = () => {
      creationBaseline.current = "";
      const wasExtraction = extractionSource !== null;
      setEditing(false);
      setExtractionSource(null);
      setSave({ status: "idle" });
      if (!selected) {
        setCreationKind(null);
        setMobileDetail(false);
        closeCreation();
        closeCollectionPage(
          extractionSource
            ? `#/plant-groups/${extractionSource.id}`
            : "#/plants",
        );
      } else if (wasExtraction) {
        window.setTimeout(() => extractionTrigger.current?.focus(), 0);
      } else {
        window.setTimeout(() => detailHeading.current?.focus(), 0);
      }
    };
    if (!selected && !extractionSource && creationBaseline.current !== "") {
      requestDiscardCreation(finishCancel);
      return;
    }
    finishCancel();
  }

  function selectRecord(record: PlantRecord, trigger: HTMLElement) {
    setExtractionSource(null);
    if (creationExpanded) closeCreation({ returnFocus: false });
    const key = recordKey(record);
    selectedTrigger.current = trigger;
    if (key !== selectedKey) {
      setDetail({ status: "loading", key });
    } else if (detail.status === "error") {
      setDetail({ status: "loading", key });
      setDetailAttempt((value) => value + 1);
    }
    setSelectedKey(key);
    setMobileDetail(true);
    setRecordRoute(
      `#/${record.kind === "plant" ? "plants" : "plant-groups"}/${record.value.id}`,
    );
    setEditing(false);
    setCreationKind(null);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setSave({ status: "idle" });
  }

  function returnToList() {
    const trigger = selectedTrigger.current;
    if (creationExpanded) closeCreation({ returnFocus: false });
    setSelectedKey(null);
    setDetail({ status: "idle" });
    setMobileDetail(false);
    setEditing(false);
    setForm(blankForm());
    setFormResetVersion((value) => value + 1);
    setRecordRoute("#/plants", true);
    window.setTimeout(() => {
      (trigger?.isConnected ? trigger : directoryList.current)?.focus();
    }, 0);
  }

  function startExtraction(group: PlantGroupResponse) {
    const parent = window.location.hash.startsWith(`#/plant-groups/${group.id}`)
      ? window.location.hash
      : `#/plant-groups/${group.id}`;
    openCollectionPage(`#/plants?action=extract&source=${group.id}`, parent);
  }

  function startTransfer(record: PlantRecord) {
    transferTrigger.current = recordMoreTrigger.current;
    setTransferTarget(record);
    setTransferDate(null);
    setTransferRecipient("");
    setTransferNotes("");
    setTransferState({ status: "idle" });
  }

  async function submitTransfer(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transferTarget || transferState.status === "saving" || !csrfToken)
      return;
    setTransferState({ status: "saving" });
    try {
      const payload = {
        occurred_on: transferDate,
        recipient: transferRecipient.trim() || null,
        notes: transferNotes.trim() || null,
      };
      let authoritative: PlantRecord;
      if (transferTarget.kind === "plant") {
        const result = await transferPlant(
          transferTarget.value.id,
          payload,
          csrfToken,
          capability,
        );
        authoritative = { kind: "plant", value: result.plant };
      } else {
        const result = await transferPlantGroup(
          transferTarget.value.id,
          payload,
          csrfToken,
          capability,
        );
        authoritative = { kind: "group", value: result.plant_group };
      }
      const [plants, groups] = await Promise.all([
        listPlants(capability),
        listPlantGroups(capability),
      ]);
      setCollection({
        status: "ready",
        records: [
          ...plants.map((value): PlantRecord => ({ kind: "plant", value })),
          ...groups.map((value): PlantRecord => ({ kind: "group", value })),
        ],
      });
      setDetail({ status: "ready", record: authoritative });
      setSelectedKey(recordKey(authoritative));
      setTransferTarget(null);
      setSave({
        status: "success",
        message:
          authoritative.kind === "plant"
            ? t("plantScreen.plantWasTransferredAndRemains")
            : t("plantScreen.theEntirePlantGroupWas"),
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setTransferState({ status: "idle" });
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setTransferState({ status: "idle" });
        sessionExpired();
        return;
      }
      setTransferState({
        status: "error",
        message:
          error instanceof ApiError && error.status === 409
            ? t("plantScreen.thisRecordIsNoLonger")
            : t("plantScreen.florabaseCouldNotTransferThis"),
      });
    }
  }

  async function applyReintegrationResult(result: PlantReintegrationResponse) {
    const [plants, groups] = await Promise.all([
      listPlants(capability),
      listPlantGroups(capability),
    ]);
    const authoritative: PlantRecord = { kind: "plant", value: result.plant };
    setCollection({
      status: "ready",
      records: [
        ...plants.map((value): PlantRecord => ({ kind: "plant", value })),
        ...groups.map((value): PlantRecord => ({ kind: "group", value })),
      ],
    });
    setDetail({ status: "ready", record: authoritative });
    setSelectedKey(recordKey(authoritative));
    setSave({
      status: "success",
      message: t("plantScreen.plantWasReintegratedItsRecord"),
    });
    window.location.hash = `/plants/${result.plant.id}`;
  }

  async function submitReintegration() {
    if (
      selected?.kind !== "plant" ||
      reintegration.status !== "ready" ||
      reintegrationMutation.status === "saving" ||
      !csrfToken
    )
      return;
    setReintegrationMutation({ status: "saving" });
    try {
      const result = await reintegratePlant(
        selected.value.id,
        reintegration.eligibility.status === "confirmation_required",
        csrfToken,
        capability,
      );
      await applyReintegrationResult(result);
      setReintegrationOpen(false);
      setReintegrationMutation({ status: "idle" });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setReintegrationMutation({ status: "idle" });
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setReintegrationMutation({ status: "idle" });
        sessionExpired();
        return;
      }
      setReintegrationMutation({
        status: "error",
        message:
          error instanceof ApiError && error.status === 409
            ? t("plantScreen.reintegrationIsNoLongerSafe")
            : t("plantScreen.florabaseCouldNotReintegrateThis"),
      });
    }
  }

  function updateForm<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function refreshEventTarget(kind: RecordKind, id: string) {
    const [target, plants, groups] = await Promise.all([
      kind === "plant"
        ? getPlant(id, capability)
        : getPlantGroup(id, capability),
      listPlants(capability),
      listPlantGroups(capability),
    ]);
    const authoritative = {
      kind,
      value: target,
    } as PlantRecord;
    setDetail({ status: "ready", record: authoritative });
    setCollection({
      status: "ready",
      records: [
        ...plants.map((value): PlantRecord => ({ kind: "plant", value })),
        ...groups.map((value): PlantRecord => ({ kind: "group", value })),
      ],
    });
  }

  // "Collected in the wild" maps to Other with no detail; it needs no detail text.
  const wildOrigin = selected
    ? isWildOther(
        selected.value.direct_origin_kind,
        selected.value.direct_origin_detail,
        selected.value.acquisition,
      )
    : form.provenanceAnswer === "wild";

  function validate(): string[] {
    const errors: string[] = [];
    if (!form.botanicalIdentityId)
      errors.push(t("plantScreen.chooseABotanicalIdentity"));
    if (form.originMode === "sowing" && !form.sowingId)
      errors.push(t("plantScreen.chooseAnOriginatingSowing"));
    if (
      form.directOriginKind === "other" &&
      form.originMode === "direct" &&
      !form.directOriginDetail.trim() &&
      !wildOrigin
    )
      errors.push(t("plantScreen.describeTheOtherDirectOrigin"));
    if (formKind === "group" && form.quantityKind !== "unknown") {
      const quantity = Number(form.quantityValue);
      if (
        form.quantityValue === "" ||
        !Number.isInteger(quantity) ||
        quantity < 0
      )
        errors.push(t("plantScreen.groupCountMustBeZero"));
      else if (form.quantityKind === "approximate" && quantity === 0)
        errors.push(t("plantScreen.approximateGroupCountMustBe"));
      else if (
        quantity === 0 &&
        !["completed", "dead", "discarded"].includes(form.lifecycle)
      )
        errors.push(t("plantScreen.exactZeroIsOnlyValid"));
    }
    return errors;
  }

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const another = addAnother.current;
    addAnother.current = false;
    if (pending || !formKind || !csrfToken) return;
    const errors = [
      ...validate(),
      ...invalidDateControls(event.currentTarget).map(
        (control) => control.validationMessage,
      ),
    ];
    if (errors.length) {
      setSave({ status: "error", messages: errors });
      return;
    }
    const wasCreating = !selected;
    setSave({ status: "saving" });
    try {
      let authoritative: PlantRecord;
      if (extractionSource) {
        const result = await extractPlantFromGroup(
          extractionSource.id,
          {
            botanical_identity_id: form.botanicalIdentityId,
            location_id: form.locationId || null,
            label: form.label || null,
            collection_entry_date: form.collectionEntryDate,
            notes: form.notes || null,
          },
          csrfToken,
          capability,
        );
        authoritative = { kind: "plant", value: result.plant };
        setCollection((current) => ({
          status: "ready",
          records:
            current.status === "ready"
              ? [
                  authoritative,
                  ...current.records
                    .filter(
                      (record) =>
                        recordKey(record) !== recordKey(authoritative),
                    )
                    .map((record) =>
                      record.kind === "group" &&
                      record.value.id === result.plant_group.id
                        ? ({
                            kind: "group",
                            value: result.plant_group,
                          } satisfies PlantRecord)
                        : record,
                    ),
                ]
              : [
                  authoritative,
                  {
                    kind: "group",
                    value: result.plant_group,
                  } satisfies PlantRecord,
                ],
        }));
        setSelectedKey(recordKey(authoritative));
        setDetail({ status: "ready", record: authoritative });
        setEditing(false);
        setExtractionSource(null);
        setSave({
          status: "success",
          message: t("plantScreen.plantWasExtractedFromThe"),
        });
        setRecordRoute(`#/plants/${authoritative.value.id}`, true);
        return;
      } else if (formKind === "plant") {
        const value = selected
          ? await updatePlant(
              selected.value.id,
              locationEdit(
                extractedEdit || cuttingEdit
                  ? {
                      botanical_identity_id: form.botanicalIdentityId,
                      label: form.label || null,
                      collection_entry_date: form.collectionEntryDate,
                      location_id: form.locationId || null,
                      lifecycle: form.lifecycle as PlantLifecycle,
                      notes: form.notes || null,
                    }
                  : plantPayload(form),
                locationCorrection,
              ),
              csrfToken,
              capability,
            )
          : await createPlant(
              withAcquisition(plantPayload(form), form),
              csrfToken,
              capability,
            );
        authoritative = { kind: "plant", value };
      } else {
        const value = selected
          ? await updatePlantGroup(
              selected.value.id,
              locationEdit(
                cuttingEdit
                  ? { ...groupPayload(form), direct_origin_kind: null }
                  : groupPayload(form),
                locationCorrection,
              ),
              csrfToken,
              capability,
            )
          : await createPlantGroup(
              withAcquisition(groupPayload(form), form),
              csrfToken,
              capability,
            );
        authoritative = { kind: "group", value };
      }
      const [plants, groups] = await Promise.all([
        listPlants(capability),
        listPlantGroups(capability),
      ]);
      setCollection({
        status: "ready",
        records: [
          ...plants.map((value): PlantRecord => ({ kind: "plant", value })),
          ...groups.map((value): PlantRecord => ({ kind: "group", value })),
        ],
      });
      if (wasCreating && another) {
        // Stay in the same create form; keep only the botanical identity.
        const nextForm: FormState = {
          ...blankForm(),
          botanicalIdentityId: form.botanicalIdentityId,
        };
        creationBaseline.current = JSON.stringify(nextForm);
        setForm(nextForm);
        setFormResetVersion((value) => value + 1);
        setSave({
          status: "success",
          message: t("plantScreen.wasAddedToTheCollection", {
            value:
              formKind === "plant"
                ? t("plantScreen.plantCapitalized")
                : t("plantScreen.plantGroupCapitalized"),
          }),
        });
        window.setTimeout(focusCreation, 0);
        return;
      }
      setSelectedKey(recordKey(authoritative));
      setDetail({ status: "ready", record: authoritative });
      if (wasCreating) {
        setEditing(false);
        setCreationKind(null);
        closeCreation();
        setRecordRoute(
          authoritative.kind === "plant"
            ? `#/plants/${authoritative.value.id}`
            : `#/plant-groups/${authoritative.value.id}`,
          true,
        );
      } else {
        edit.close(true);
        setCreationKind(null);
      }
      setSave({
        status: "success",
        message: wasCreating
          ? t("plantScreen.valueWasAddedToTheCollection", {
              value:
                formKind === "plant"
                  ? t("plantScreen.plantCapitalized")
                  : t("plantScreen.plantGroupCapitalized"),
            })
          : t("plantScreen.changesWereSaved", {
              value:
                formKind === "plant"
                  ? t("plantScreen.plantCapitalized")
                  : t("plantScreen.plantGroupCapitalized"),
            }),
      });
    } catch (error: unknown) {
      if (isExpectedAuthCancellation(error)) {
        setSave({ status: "idle" });
      } else if (error instanceof ApiError && error.status === 401) {
        setSave({ status: "idle" });
        sessionExpired();
      } else if (error instanceof ApiError && error.status === 422) {
        setSave({
          status: "error",
          messages: plantValidationMessages(error),
          field: firstValidationField(error),
        });
      } else if (
        extractionSource &&
        error instanceof ApiError &&
        error.status === 409
      ) {
        try {
          const refreshed = await getPlantGroup(
            extractionSource.id,
            capability,
          );
          setExtractionSource(refreshed);
          setCollection((current) => ({
            status: "ready",
            records:
              current.status === "ready"
                ? current.records.map((record) =>
                    record.kind === "group" && record.value.id === refreshed.id
                      ? { kind: "group", value: refreshed }
                      : record,
                  )
                : [{ kind: "group", value: refreshed }],
          }));
        } finally {
          setSave({
            status: "error",
            messages: [t("plantScreen.thePlantGroupChangedBefore")],
          });
        }
      } else if (error instanceof ApiError && error.status === 403)
        setSave({
          status: "error",
          messages: [t("plantScreen.florabaseCouldNotAuthorizeThis")],
        });
      else
        setSave({
          status: "error",
          messages: [t("plantScreen.florabaseCouldNotSaveOr")],
        });
    }
  }

  // ACQUISITION-001: create forms open with "Where did it come from?" and reveal only the
  // origin fields the answer needs; the payload keeps the same origin columns as before.
  function answerProvenance(answer: ProvenanceAnswer) {
    const shown = revealedFields(answer);
    setForm((current) => ({
      ...current,
      provenanceAnswer: answer,
      originMode: "direct",
      sowingId: "",
      directOriginKind: plantDirectOrigin(answer),
      directOriginDetail: answer === "other" ? current.directOriginDetail : "",
      supplierId: shown.supplier ? current.supplierId : "",
      provenanceId: shown.place ? current.provenanceId : "",
      provenanceSiteId: shown.place ? current.provenanceSiteId : "",
    }));
  }

  const createOrigin = (
    <ProvenanceQuestion
      answer={form.provenanceAnswer}
      onAnswer={answerProvenance}
      accession={form.accession}
      onAccession={(accession) => {
        updateForm("accession", accession);
      }}
      inherits={form.originMode === "sowing"}
      disabled={pending}
      slots={{
        own: (
          <div className="field--full">
            <ReferencePicker
              key={`new-${formKind ?? ""}-sowing`}
              label={t("plantScreen.originatingSowing")}
              placeholder={t("plantScreen.notRecorded")}
              help={t("plantScreen.optionalChooseTheSowingThis")}
              disabled={pending}
              value={form.sowingId}
              onChange={(value) => {
                setForm((current) => ({
                  ...current,
                  sowingId: value,
                  originMode: value ? "sowing" : "direct",
                }));
              }}
              choices={references.sowings
                .filter(
                  (sowing) =>
                    sowing.lifecycle !== "reversed" ||
                    sowing.id === form.sowingId,
                )
                .map((sowing) => ({
                  id: sowing.id,
                  label: sowingChoice(sowing),
                }))}
            />
          </div>
        ),
        detail: (
          <div className="field">
            <FieldLabel htmlFor="plant-origin-detail" required>
              {t("plantScreen.otherOriginDetail")}
            </FieldLabel>
            <input
              id="plant-origin-detail"
              aria-required="true"
              value={form.directOriginDetail}
              disabled={pending}
              onChange={(event) => {
                updateForm("directOriginDetail", event.currentTarget.value);
              }}
            />
          </div>
        ),
        supplier: (
          <ReferencePicker
            id="plant-supplier"
            label={t("plantScreen.supplier")}
            help={t("plantScreen.supplierDoesNotEstablishBiological")}
            placeholder={t("plantScreen.notRecorded")}
            disabled={pending}
            choices={references.suppliers.map((supplier) => ({
              id: supplier.id,
              label: supplier.name,
              retired: Boolean(supplier.retired_at),
            }))}
            value={form.supplierId}
            onChange={(id) => {
              updateForm("supplierId", id);
            }}
          />
        ),
        place: (
          <>
            <ReferencePicker
              id="plant-provenance"
              label={t("plantScreen.materialProvenance")}
              help={t("plantScreen.whereTheMaterialOriginatedOr")}
              placeholder={t("plantScreen.notRecorded")}
              disabled={pending}
              choices={references.places.map((place) => ({
                id: place.id,
                label: place.display_path,
                retired: Boolean(place.retired_at),
              }))}
              value={form.provenanceId}
              onChange={(id) => {
                updateForm("provenanceId", id);
              }}
            />
            <ReferencePicker
              id="plant-provenance-site"
              label={t("plantScreen.preciseProvenanceSite")}
              placeholder={t("plantScreen.notRecorded")}
              disabled={pending}
              choices={references.sites.map((site) => ({
                id: site.id,
                label: `${site.geographic_place_path ? `${site.geographic_place_path} → ` : ""}${site.name}`,
              }))}
              value={form.provenanceSiteId}
              onChange={(id) => {
                updateForm("provenanceSiteId", id);
              }}
            />
          </>
        ),
      }}
    />
  );

  const formNode = editing ? (
    creationExpanded && !creationKind ? (
      <div className="plant-kind-choice">
        <div className="seed-form-heading">
          <div>
            <p className="eyebrow">{t("plantScreen.newCollectionRecord")}</p>
            <h3>{t("plantScreen.whatAreYouTracking")}</h3>
          </div>
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setEditing(false);
              setMobileDetail(false);
              closeCreation();
              closeCollectionPage("#/plants");
            }}
          >
            {t("plantScreen.cancel")}
          </button>
        </div>
        <p>{t("plantScreen.chooseIndividualTrackingForOne")}</p>
        <div className="plant-kind-actions">
          <button
            type="button"
            data-creation-focus
            onClick={() => {
              chooseCreationKind("plant");
            }}
          >
            <strong>{t("plantScreen.plantCapitalized")}</strong>
            <span>{t("plantScreen.oneIndividuallyTrackedSpecimen")}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              chooseCreationKind("group");
            }}
          >
            <strong>{t("plantScreen.plantGroupCapitalized")}</strong>
            <span>{t("plantScreen.multipleIndividualsManagedAsOne")}</span>
          </button>
        </div>
      </div>
    ) : formKind ? (
      <form
        ref={formElement}
        className="seed-form plant-form collection-form"
        onClickCapture={(event) => {
          if (!selected || !(event.target instanceof Element)) return;
          const link = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
          if (
            link &&
            link.target !== "_blank" &&
            link.hash !== window.location.hash &&
            // Collection task links are approved once by the App handler.
            !(registerFormDeparture && collectionPageParent(link.hash))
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
            { label: t("plantScreen.plants"), href: "#/plants" },
            ...(extractionSource
              ? [
                  {
                    label: recordName(
                      extractionSource,
                      t("plantScreen.sourcePlantGroup"),
                    ),
                    href: `#/plant-groups/${extractionSource.id}`,
                  },
                ]
              : []),
            {
              label: extractionSource
                ? t("plantScreen.extractPlant")
                : selected
                  ? t("plantScreen.editRecord")
                  : t("plantScreen.newRecord"),
            },
          ]}
        />
        <PageFrame
          headerOnly
          keepMobileTitle
          eyebrow={
            formKind === "plant"
              ? t("plantScreen.plantCapitalized")
              : t("plantScreen.plantGroupCapitalized")
          }
          headingLevel={isEditModal ? 2 : 1}
          title={
            extractionSource
              ? t("plantScreen.extractPlant")
              : selected
                ? formKind === "plant"
                  ? t("plantScreen.editPlant")
                  : t("plantScreen.editPlantGroup")
                : formKind === "plant"
                  ? t("plantScreen.recordPlant")
                  : t("plantScreen.recordPlantGroup")
          }
          headingRef={editorHeading}
          description={
            selected && (
              <DetailContext
                items={[
                  {
                    label: t("plantScreen.record"),
                    value: recordName(
                      selected.value,
                      t("plantScreen.unlabelledRecord"),
                    ),
                  },
                  {
                    label: t("plantScreen.botanicalIdentity"),
                    value: formatQualifiedName(
                      selected.value.botanical_identity.display_label,
                      selected.value.identification_qualifier,
                    ),
                  },
                ]}
              />
            )
          }
        />
        {extractionSource && (
          <dl
            className="extraction-source-summary"
            aria-label={t("plantScreen.extractionSummary")}
          >
            <div>
              <dt>{t("plantScreen.from")}</dt>
              <dd>
                <a href={`#/plant-groups/${extractionSource.id}`}>
                  {recordName(
                    extractionSource,
                    t("plantScreen.unlabelledPlantGroupCapitalized"),
                  )}
                </a>
              </dd>
            </div>
            <div>
              <dt>{t("plantScreen.result")}</dt>
              <dd>{t("plantScreen.individualPlant")}</dd>
            </div>
            <div>
              <dt>{t("plantScreen.groupQuantity")}</dt>
              <dd>{extractionQuantityExplanation(extractionSource)}</dd>
            </div>
          </dl>
        )}
        <p className="field-help plant-task-hint">
          {formKind === "plant"
            ? t("plantScreen.oneIndividuallyTrackedSpecimenNo")
            : t("plantScreen.multipleIndividualsOfOneBotanical")}
        </p>
        <FormSections
          resetKey={`${
            selectedKey ??
            extractionSource?.id ??
            `new:${creationRouteKey ?? formKind}`
          }:${String(formResetVersion)}`}
          mode={selected && !extractionSource ? "edit" : "page"}
          disabled={pending}
          error={save.status === "error" ? save : undefined}
          errorFields={[
            invalidDateErrorField,
            { match: /supplier/i, selector: "#plant-supplier" },
            { match: /location/i, selector: "#plant-location" },
            {
              match: /provenance site/i,
              selector: "#plant-provenance-site",
            },
            { match: /provenance/i, selector: "#plant-provenance" },
            { match: /identity/i, selector: '[role="combobox"]' },
            {
              match: /sowing/i,
              selector: '[data-form-panel="origin"] [role="combobox"]',
            },
            {
              match: /origin detail|other direct origin/i,
              selector: "#plant-origin-detail",
            },
            {
              match: /count|quantity|exact zero/i,
              selector: "#plant-quantity-value",
            },
            { match: /notes/i, selector: "#plant-notes" },
            {
              match: /collection entry/i,
              selector: "#plant-entry-date-year",
            },
            { match: /label/i, selector: "#plant-label" },
            { match: /lifecycle/i, selector: "#plant-lifecycle" },
          ]}
          panels={[
            {
              id: "essentials",
              label: t("plantScreen.essentials"),
              content: (
                <>
                  {selected && !extractionSource ? (
                    <ReadOnlyIdentityField
                      displayLabel={formatQualifiedName(
                        selected.value.botanical_identity.display_label,
                        selected.value.identification_qualifier,
                      )}
                      disabled={
                        pending || selected.value.lifecycle === "reversed"
                      }
                      onReidentify={() => {
                        const target = selected;
                        cancelEditor();
                        setReidentifying(target);
                      }}
                    />
                  ) : (
                    <>
                      <ReferencePicker
                        label={t("plantScreen.botanicalIdentity")}
                        help={t("plantScreen.aSharedBotanicalIdentityKeeps")}
                        required
                        disabled={pending}
                        value={form.botanicalIdentityId}
                        onChange={(value) => {
                          updateForm("botanicalIdentityId", value);
                        }}
                        choices={references.identities.map((identity) =>
                          botanicalIdentityChoice(identity),
                        )}
                        onCreate={(query) => {
                          setIdentityDraft(query);
                        }}
                        createLabel={t("plantScreen.createIdentity")}
                      />
                      {identityDraft !== null && (
                        <IdentityCreateDialog
                          initialName={identityDraft}
                          onClose={() => {
                            setIdentityDraft(null);
                          }}
                          onCreated={(identity) => {
                            setReferences(
                              (current) =>
                                current && {
                                  ...current,
                                  identities: [
                                    ...current.identities.filter(
                                      (item) => item.id !== identity.id,
                                    ),
                                    identity,
                                  ],
                                },
                            );
                            updateForm("botanicalIdentityId", identity.id);
                            setIdentityDraft(null);
                          }}
                        />
                      )}
                    </>
                  )}
                  <PlantEssentialsFields
                    form={form}
                    updateForm={(key, value) => {
                      setForm((current) => ({
                        ...current,
                        [key]: value,
                      }));
                    }}
                    pending={pending}
                    locations={references.locations}
                    kind={formKind}
                    locationField={
                      selected && !extractionSource
                        ? (picker) => (
                            <ReadOnlyLocationField
                              label={t("plantScreen.currentLocation")}
                              displayLabel={
                                selected.value.location?.display_path ?? null
                              }
                              disabled={pending}
                              onMove={
                                selected.value.lifecycle === "active"
                                  ? () => {
                                      setMoving(selected);
                                    }
                                  : undefined
                              }
                              correcting={locationCorrection}
                              onCorrectingChange={(open) => {
                                setLocationCorrection(open);
                                if (!open)
                                  setForm((current) => ({
                                    ...current,
                                    locationId:
                                      selected.value.location_id ?? "",
                                  }));
                              }}
                            >
                              {picker}
                            </ReadOnlyLocationField>
                          )
                        : undefined
                    }
                  />
                </>
              ),
            },
            {
              id: "origin",
              label: t("plantScreen.origin"),
              content: (
                <>
                  {!selected && !extractionSource ? (
                    createOrigin
                  ) : !cuttingEdit && !extractionSource && !extractedEdit ? (
                    <>
                      <fieldset className="origin-mode-field field--full">
                        <legend className="sr-only">
                          {t("plantScreen.origin")}
                        </legend>
                        <label className="checkbox-label">
                          <input
                            type="radio"
                            name="origin-mode"
                            checked={form.originMode === "direct"}
                            disabled={pending}
                            onChange={() => {
                              setForm((current) => ({
                                ...current,
                                originMode: "direct",
                                sowingId: "",
                              }));
                            }}
                          />
                          {t("plantScreen.directOriginNotTrackedThrough")}
                        </label>
                        <label className="checkbox-label">
                          <input
                            type="radio"
                            name="origin-mode"
                            checked={form.originMode === "sowing"}
                            disabled={pending}
                            onChange={() => {
                              setForm((current) => ({
                                ...current,
                                originMode: "sowing",
                                directOriginKind: "unknown",
                                directOriginDetail: "",
                                supplierId: "",
                                provenanceId: "",
                              }));
                            }}
                          />
                          {t("plantScreen.knownSowing")}
                        </label>
                      </fieldset>
                      {form.originMode === "sowing" ? (
                        <div className="field--full">
                          <ReferencePicker
                            label={t("plantScreen.originatingSowing")}
                            required
                            disabled={pending}
                            value={form.sowingId}
                            onChange={(value) => {
                              updateForm("sowingId", value);
                            }}
                            choices={references.sowings
                              .filter(
                                (sowing) =>
                                  sowing.lifecycle !== "reversed" ||
                                  sowing.id === form.sowingId,
                              )
                              .map((sowing) => ({
                                id: sowing.id,
                                label: sowingChoice(sowing),
                              }))}
                          />
                          <small>
                            {t("plantScreen.activeAndHistoricalSowingsAre")}
                          </small>
                        </div>
                      ) : (
                        <>
                          <div className="field">
                            <label htmlFor="plant-direct-origin">
                              {t("plantScreen.directOrigin")}
                            </label>
                            <select
                              id="plant-direct-origin"
                              value={form.directOriginKind}
                              disabled={pending}
                              onChange={(event) => {
                                const directOriginKind = event.currentTarget
                                  .value as DirectOriginKind;
                                setForm((current) => ({
                                  ...current,
                                  directOriginKind,
                                  directOriginDetail:
                                    directOriginKind === "other"
                                      ? current.directOriginDetail
                                      : "",
                                }));
                              }}
                            >
                              {(
                                Object.keys(originLabels) as DirectOriginKind[]
                              ).map((kind) => (
                                <option key={kind} value={kind}>
                                  {kind === "other" && wildOrigin
                                    ? t("plantScreen.collectedInTheWild")
                                    : originLabels[kind]}
                                </option>
                              ))}
                            </select>
                          </div>
                          {form.directOriginKind === "other" && !wildOrigin && (
                            <div className="field">
                              <FieldLabel
                                htmlFor="plant-origin-detail"
                                required
                              >
                                {t("plantScreen.otherOriginDetail")}
                              </FieldLabel>
                              <input
                                id="plant-origin-detail"
                                aria-required="true"
                                value={form.directOriginDetail}
                                disabled={pending}
                                onChange={(event) => {
                                  updateForm(
                                    "directOriginDetail",
                                    event.currentTarget.value,
                                  );
                                }}
                              />
                            </div>
                          )}
                          <ReferencePicker
                            id="plant-supplier"
                            label={t("plantScreen.supplier")}
                            help={t(
                              "plantScreen.supplierDoesNotEstablishBiological",
                            )}
                            placeholder={t("plantScreen.notRecorded")}
                            disabled={pending}
                            choices={references.suppliers.map((supplier) => ({
                              id: supplier.id,
                              label: supplier.name,
                              retired: Boolean(supplier.retired_at),
                            }))}
                            value={form.supplierId}
                            onChange={(id) => {
                              updateForm("supplierId", id);
                            }}
                          />
                          <ReferencePicker
                            id="plant-provenance"
                            label={t("plantScreen.materialProvenance")}
                            help={t("plantScreen.whereTheMaterialOriginatedOr")}
                            placeholder={t("plantScreen.notRecorded")}
                            disabled={pending}
                            choices={references.places.map((place) => ({
                              id: place.id,
                              label: place.display_path,
                              retired: Boolean(place.retired_at),
                            }))}
                            value={form.provenanceId}
                            onChange={(id) => {
                              updateForm("provenanceId", id);
                            }}
                          />
                          <ReferencePicker
                            id="plant-provenance-site"
                            label={t("plantScreen.preciseProvenanceSite")}
                            placeholder={t("plantScreen.notRecorded")}
                            disabled={pending}
                            choices={references.sites.map((site) => ({
                              id: site.id,
                              label: `${site.geographic_place_path ? `${site.geographic_place_path} → ` : ""}${site.name}`,
                            }))}
                            value={form.provenanceSiteId}
                            onChange={(id) => {
                              updateForm("provenanceSiteId", id);
                            }}
                          />
                        </>
                      )}
                    </>
                  ) : (
                    <div className="field--full inherited-origin">
                      <strong>{t("plantScreen.originIsReadOnly")}</strong>{" "}
                      {cuttingEdit
                        ? t("plantScreen.thisSpecimenWasEstablishedFrom")
                        : extractionSource
                          ? t("plantScreen.inheritedFrom", {
                              name: recordName(
                                extractionSource,
                                t("plantScreen.unlabelledPlantGroup"),
                              ),
                            })
                          : t("plantScreen.extractedFrom", {
                              name:
                                selected?.kind === "plant"
                                  ? recordName(
                                      selected.value.originating_plant_group,
                                      t("plantScreen.unlabelledPlantGroup"),
                                    )
                                  : t("plantScreen.itsPlantGroup"),
                            })}
                    </div>
                  )}
                  {selected && !extractionSource && (
                    <LinkedAcquisition
                      kind={selected.kind === "plant" ? "plant" : "plant_group"}
                      recordId={selected.value.id}
                      acquisition={selected.value.acquisition}
                      disabled={pending}
                      onChanged={() => {
                        void refreshEventTarget(
                          selected.kind,
                          selected.value.id,
                        ).catch(() => undefined);
                      }}
                    />
                  )}
                  <PlantEntryDateField
                    form={form}
                    updateForm={(key, value) => {
                      setForm((current) => ({
                        ...current,
                        [key]: value,
                      }));
                    }}
                    pending={pending}
                  />
                </>
              ),
            },
            {
              id: "lifecycle",
              label: t("plantScreen.lifecycleNotes"),
              content: (
                <>
                  {!extractionSource && (
                    <div className="field">
                      <label htmlFor="plant-lifecycle">
                        {t("plantScreen.lifecycle")}
                      </label>
                      <select
                        id="plant-lifecycle"
                        value={form.lifecycle}
                        disabled={pending}
                        onChange={(event) => {
                          updateForm(
                            "lifecycle",
                            event.currentTarget.value as FormState["lifecycle"],
                          );
                        }}
                      >
                        {Object.entries(
                          formKind === "plant"
                            ? plantLifecycleLabels
                            : groupLifecycleLabels,
                        )
                          .filter(
                            ([value]) =>
                              (value !== "reversed" ||
                                selected?.value.lifecycle === "reversed") &&
                              (value !== "reintegrated" ||
                                (selected?.kind === "plant" &&
                                  selected.value.lifecycle === "reintegrated")),
                          )
                          .map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                  <PlantNotesField
                    form={form}
                    updateForm={(key, value) => {
                      setForm((current) => ({
                        ...current,
                        [key]: value,
                      }));
                    }}
                    pending={pending}
                  />
                </>
              ),
            },
          ]}
          submit={
            <>
              <button
                type="submit"
                disabled={
                  pending ||
                  (extractionSource !== null &&
                    extractionSource.lifecycle !== "active")
                }
              >
                {pending
                  ? t("plantScreen.saving")
                  : extractionSource
                    ? t("plantScreen.extractPlant")
                    : selected
                      ? t("plantScreen.saveChanges")
                      : formKind === "plant"
                        ? t("plantScreen.recordPlant")
                        : t("plantScreen.recordPlantGroup")}
              </button>
              {!selected && !extractionSource && (
                <button
                  type="submit"
                  className="button--secondary"
                  disabled={pending}
                  onClick={() => {
                    addAnother.current = true;
                  }}
                >
                  {t("plantScreen.saveAndAddAnother")}
                </button>
              )}
            </>
          }
          cancel={
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={cancelEditor}
            >
              {t("plantScreen.cancel")}
            </button>
          }
        />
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
      </form>
    ) : null
  ) : null;

  const editor =
    isEditModal && formNode ? (
      <EditWorkspace
        title={
          formKind === "group"
            ? t("plantScreen.editPlantGroup")
            : t("plantScreen.editPlant")
        }
        returnFocusTo={editTrigger}
        onClose={() => {
          edit.close();
        }}
      >
        {formNode}
      </EditWorkspace>
    ) : null;

  return (
    <DirectoryPage
      titleId="plants-title"
      className="plants-workspace"
      header={null}
      content={
        <>
          <div
            className="collection-context-page"
            inert={isEditModal}
            aria-hidden={isEditModal || undefined}
          >
            {mobileDetail || isCreateOrExtractPage ? (
              <span className="sr-only" id={plantPage.titleId}>
                {plantPage.title}
              </span>
            ) : (
              <PageFrame
                {...plantPage}
                tools={
                  <DirectoryTools
                    stableFilterSummary
                    context={
                      identityFilter ? (
                        <a href={`#/identities/${identityFilter}?tab=overview`}>
                          {t("plantScreen.returnToBotanicalIdentity")}
                        </a>
                      ) : undefined
                    }
                    onReset={() => {
                      view.replace({
                        ...view.state,
                        identity_id: "",
                        lifecycle: "all",
                        type: "all",
                      });
                    }}
                    name={t("plantScreen.plants")}
                    search={
                      <DirectorySearch
                        hideLabel
                        id="plant-search"
                        label={t("plantScreen.searchPlants")}
                        placeholder={t(
                          "plantScreen.searchRecordsIdentityOrLocation",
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
                        dateLabel={t("plantScreen.collectionEntryDate")}
                        onChange={(value: DirectorySort) => {
                          view.update("sort", value);
                        }}
                      />
                    }
                    savedViews={
                      <SavedViews
                        presentation="dialog"
                        surface="plants"
                        state={view.savedState}
                      />
                    }
                    filters={
                      <>
                        <BotanicalIdentityFilter
                          choices={Array.from(
                            new Map(
                              records.map((record) => [
                                record.value.botanical_identity_id,
                                {
                                  id: record.value.botanical_identity_id,
                                  label:
                                    record.value.botanical_identity
                                      .display_label,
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
                          label={t("plantScreen.lifecycle")}
                          value={lifecycleFilter}
                          onChange={setLifecycleFilter}
                          options={[
                            { value: "active", label: t("plantScreen.active") },
                            {
                              value: "history",
                              label: t("plantScreen.history"),
                            },
                            { value: "all", label: t("plantScreen.all") },
                          ]}
                        />
                        <DirectoryFilterSelect
                          label={t("plantScreen.recordType")}
                          value={typeFilter}
                          onChange={setTypeFilter}
                          options={[
                            { value: "all", label: t("plantScreen.all") },
                            { value: "plant", label: t("plantScreen.plants") },
                            { value: "group", label: t("plantScreen.groups") },
                          ]}
                        />
                      </>
                    }
                    activeFilters={[
                      ...(identityFilter
                        ? [
                            {
                              label: t("plantScreen.botanicalIdentity"),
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
                      ...(lifecycleFilter !== "all"
                        ? [
                            {
                              label: t("plantScreen.lifecycle"),
                              value:
                                lifecycleFilter === "active"
                                  ? t("plantScreen.active")
                                  : t("plantScreen.history"),
                              onRemove: () => {
                                setLifecycleFilter("all");
                              },
                            },
                          ]
                        : []),
                      ...(typeFilter !== "all"
                        ? [
                            {
                              label: t("plantScreen.recordType"),
                              value:
                                typeFilter === "plant"
                                  ? t("plantScreen.plants")
                                  : t("plantScreen.groups"),
                              onRemove: () => {
                                setTypeFilter("all");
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
                          aria-controls="new-plant-panel"
                          disabled={references.identities.length === 0}
                          onClick={() => {
                            if (creationExpanded) focusCreation();
                            else startCreate();
                          }}
                        >
                          {t("plantScreen.newPlantOrGroup")}
                        </ActionButton>
                      </>
                    }
                  />
                }
              />
            )}
            {extractionRouteError && !extractionSource && (
              <div role="alert">
                <p>{extractionRouteError}</p>
                <ActionLink icon="back" href="#/plants">
                  {t("plantScreen.backToPlantsPlain")}
                </ActionLink>
              </div>
            )}
            {references.identities.length === 0 && (
              <div className="notice" role="status">
                <p>
                  {t.rich("plantScreen.aBotanicalIdentityIsRequired", {
                    a: (chunks) => <a href="#/identities">{chunks}</a>,
                  })}
                </p>
              </div>
            )}

            <DirectoryWorkspace
              className={
                mobileDetail || isCreateOrExtractPage
                  ? "is-detail-view"
                  : undefined
              }
            >
              {!(mobileDetail || isCreateOrExtractPage) &&
                collection.status === "ready" && (
                  <DirectoryResults
                    count={filtered.length}
                    total={records.length}
                    pagination={pagination}
                    actions={
                      <BulkSelect
                        selection={bulk}
                        visible={bulkChoices}
                        onStart={() => {
                          setSelectedKey(null);
                          setMobileDetail(false);
                          setDetail({ status: "idle" });
                        }}
                      />
                    }
                  />
                )}
              {!(mobileDetail || isCreateOrExtractPage) && (
                <section
                  className="seed-master plant-master"
                  aria-labelledby="plant-list-title"
                >
                  <div className="plant-directory-heading">
                    <h3 className="sr-only" id="plant-list-title">
                      {t("plantScreen.plantsCollection")}
                    </h3>
                  </div>
                  <BulkToolbar
                    selection={bulk}
                    visible={bulkChoices}
                    onSuccess={() => {
                      setSelectedKey(null);
                      setMobileDetail(false);
                      setDetail({ status: "idle" });
                      setAttempt((value) => value + 1);
                    }}
                  />
                  {records.length === 0 ? (
                    <EmptyState
                      action={
                        references.identities.length > 0
                          ? {
                              label: t("plantScreen.addFirstPlant"),
                              variant: "primary",
                              onClick: () => {
                                startCreate();
                              },
                            }
                          : {
                              label: t("plantScreen.createIdentity"),
                              href: "#/identities",
                            }
                      }
                      title={t("plantScreen.noPlantsRecordedYet")}
                    >
                      {references.identities.length > 0 &&
                        t("plantScreen.useNewPlantOrGroup")}
                    </EmptyState>
                  ) : visible.length === 0 ? (
                    <EmptyState
                      action={{
                        label: tComponents("workspaceUI.clearSearchAndFilters"),
                        onClick: () => {
                          view.replace({
                            ...view.state,
                            q: "",
                            identity_id: "",
                            lifecycle: "all",
                            type: "all",
                          });
                        },
                      }}
                    >
                      {t("plantScreen.noPlantsMatchThisSearch")}
                    </EmptyState>
                  ) : (
                    <DirectoryRecords
                      view={presentation.view}
                      label={t("plantScreen.plantsCollection")}
                      photoTitles={presentation.view === "gallery"}
                      listRef={directoryList}
                    >
                      {visible.map((record, bulkIndex) => {
                        const value = record.value;
                        const recordHref = `#/${record.kind === "plant" ? "plants" : "plant-groups"}/${value.id}`;
                        const rowContent = (
                          <DirectoryRecordContent
                            visual={
                              <RecordVisual
                                showSource={presentation.view === "gallery"}
                                photo={value.primary_photo ?? null}
                                label={
                                  value.label ??
                                  (record.kind === "plant"
                                    ? t("plantScreen.plant")
                                    : t("plantScreen.plantGroup"))
                                }
                                compact
                                identity={value.botanical_identity}
                                kind={record.kind}
                              />
                            }
                            name={
                              <>
                                {recordName(
                                  value,
                                  value.botanical_identity.display_label,
                                )}
                              </>
                            }
                            secondary={
                              <>
                                <BotanicalName
                                  label={formatQualifiedName(
                                    value.botanical_identity.display_label,
                                    value.identification_qualifier,
                                  )}
                                  scientificName={scientificNames.get(
                                    value.botanical_identity_id,
                                  )}
                                />
                              </>
                            }
                            summary={
                              <>
                                {record.kind === "plant"
                                  ? t("plantScreen.plantCapitalized")
                                  : t("plantScreen.group")}
                                {record.kind === "group" && (
                                  <strong
                                    className={
                                      record.value.quantity
                                        ? undefined
                                        : "ui-record-unknown"
                                    }
                                  >
                                    {quantityLabel(record)}
                                  </strong>
                                )}
                              </>
                            }
                            status={
                              value.lifecycle === "active" ? (
                                <StatusBadge compactState="active">
                                  {t("plantScreen.active")}
                                </StatusBadge>
                              ) : (
                                <>
                                  <LifecycleStatus state={value.lifecycle}>
                                    {lifecycleLabel(record)}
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
                            key={recordKey(record)}
                            previewId={recordKey(record)}
                            selected={
                              bulk.active
                                ? bulk.checked({
                                    kind:
                                      record.kind === "plant"
                                        ? "plant"
                                        : "plant_group",
                                    id: value.id,
                                  })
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
                                  kind:
                                    record.kind === "plant"
                                      ? "plant"
                                      : "plant_group",
                                  id: value.id,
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
                                href={recordHref}
                                onClick={(event) => {
                                  if (!isPlainLinkClick(event)) return;
                                  event.preventDefault();
                                  selectRecord(record, event.currentTarget);
                                }}
                              >
                                {rowContent}
                              </DirectoryTrigger>
                            )}
                            <DirectoryRecordActions
                              label={recordName(
                                value,
                                value.botanical_identity.display_label,
                              )}
                              extraActions={
                                <ActionLink
                                  className="ui-directory-quick-action"
                                  icon="harvest"
                                  aria-label={t(
                                    "plantScreen.recordHarvestFrom",
                                    {
                                      recordName: recordName(
                                        value,
                                        value.botanical_identity.display_label,
                                      ),
                                    },
                                  )}
                                  title={t("plantScreen.recordHarvest")}
                                  href={`#/harvests?action=create&sourceType=${record.kind === "plant" ? "plant" : "plant_group"}&source=${value.id}`}
                                >
                                  <span className="sr-only">
                                    {t("plantScreen.recordHarvest")}
                                  </span>
                                </ActionLink>
                              }
                            />
                          </DirectoryItem>
                        );
                      })}
                    </DirectoryRecords>
                  )}
                </section>
              )}
              {(creationExpanded || isCreateOrExtractPage || mobileDetail) && (
                <section
                  id={creationExpanded ? "new-plant-panel" : undefined}
                  className={`seed-detail-pane plant-detail-pane${creationExpanded ? " seed-creation-panel" : ""}`}
                  ref={creationExpanded ? creationPanelRef : undefined}
                  aria-label={t("plantScreen.plantDetailAndEditor")}
                >
                  {save.status === "success" && (
                    <div className="notice notice--success" role="status">
                      {save.message}
                    </div>
                  )}
                  {isCreateOrExtractPage ? (
                    formNode
                  ) : detail.status === "loading" &&
                    (mobileDetail || !selected) ? (
                    <DetailLoading
                      eyebrow={t("plantScreen.plants")}
                      label={t("plantScreen.loadingPlantDetail")}
                      parents={[
                        {
                          label: t("plantScreen.collection"),
                          href: "#/dashboard",
                        },
                        { label: t("plantScreen.plants"), href: "#/plants" },
                      ]}
                      className="plant-detail"
                    />
                  ) : detail.status === "error" &&
                    detail.notFound &&
                    (mobileDetail || !selected) ? (
                    <RecordNotFound
                      kind={
                        detail.key.startsWith("group:")
                          ? "plant_group"
                          : "plant"
                      }
                      directoryHref="#/plants"
                      directoryLabel={t("plantScreen.plants")}
                      headingRef={detailHeading}
                    />
                  ) : detail.status === "error" &&
                    (mobileDetail || !selected) ? (
                    <div className="notice notice--error" role="alert">
                      <p>
                        {t("plantScreen.florabaseCouldNotLoadThis", {
                          kind: detail.key.split(":", 1)[0],
                        })}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedKey)
                            setDetail({ status: "loading", key: selectedKey });
                          setDetailAttempt((value) => value + 1);
                        }}
                      >
                        {t("plantScreen.retryDetail")}
                      </button>
                    </div>
                  ) : selected ? (
                    mobileDetail ? (
                      <div className="selected-seed selected-plant">
                        <Detail
                          record={selected}
                          onDelete={() => {
                            const token = activeCsrfToken(auth.state);
                            if (!token) return Promise.resolve();
                            return selected.kind === "plant"
                              ? deletePlant(
                                  selected.value.id,
                                  token,
                                  capability,
                                )
                              : deletePlantGroup(
                                  selected.value.id,
                                  token,
                                  capability,
                                );
                          }}
                          onDeleted={() => {
                            const removedKey = recordKey(selected);
                            const label = recordName(
                              selected.value,
                              selected.kind === "plant"
                                ? t("plantScreen.unlabelledPlant")
                                : t("plantScreen.unlabelledPlantGroup"),
                            );
                            setCollection((current) =>
                              current.status === "ready"
                                ? {
                                    status: "ready",
                                    records: current.records.filter(
                                      (item) => recordKey(item) !== removedKey,
                                    ),
                                  }
                                : current,
                            );
                            setSelectedKey(null);
                            setDetail({ status: "idle" });
                            setAttempt((v) => v + 1);
                            closeCollectionPage(
                              selected.kind === "plant"
                                ? "#/plants"
                                : "#/plant-groups",
                            );
                            setSave({
                              status: "success",
                              message: t("plantScreen.deleted", { label }),
                            });
                          }}
                          extractedPlants={records.flatMap((record) =>
                            record.kind === "plant" &&
                            record.value.originating_plant_group_id ===
                              selected.value.id
                              ? [record.value]
                              : [],
                          )}
                          onPrimaryChanged={(photo) => {
                            setDetail((current) =>
                              current.status === "ready" &&
                              recordKey(current.record) === recordKey(selected)
                                ? {
                                    status: "ready",
                                    record: {
                                      ...current.record,
                                      value: {
                                        ...current.record.value,
                                        primary_photo: photo,
                                      },
                                    } as PlantRecord,
                                  }
                                : current,
                            );
                            setCollection((current) =>
                              current.status === "ready"
                                ? {
                                    status: "ready",
                                    records: current.records.map((record) =>
                                      recordKey(record) === recordKey(selected)
                                        ? ({
                                            ...record,
                                            value: {
                                              ...record.value,
                                              primary_photo: photo,
                                            },
                                          } as PlantRecord)
                                        : record,
                                    ),
                                  }
                                : current,
                            );
                          }}
                          locations={references.locations}
                          identities={references.identities}
                          headingRef={detailHeading}
                          onEventTargetRefresh={async () => {
                            try {
                              await refreshEventTarget(
                                selected.kind,
                                selected.value.id,
                              );
                            } finally {
                              setReversalRevision((value) => value + 1);
                            }
                          }}
                          onEdit={(trigger) => {
                            startEdit(selected, trigger);
                          }}
                          onMove={() => {
                            setMoving(selected);
                          }}
                          onReidentify={(trigger) => {
                            reidentifyTrigger.current = trigger;
                            setReidentifying(selected);
                          }}
                          onIdentityCreated={(identity) => {
                            setReferences(
                              (current) =>
                                current && {
                                  ...current,
                                  identities: [
                                    ...current.identities.filter(
                                      (item) => item.id !== identity.id,
                                    ),
                                    identity,
                                  ],
                                },
                            );
                          }}
                          onReturnToList={returnToList}
                          onExtract={
                            selected.kind === "group" &&
                            selected.value.lifecycle === "active"
                              ? (trigger) => {
                                  extractionTrigger.current = trigger;
                                  startExtraction(selected.value);
                                }
                              : undefined
                          }
                          onTransfer={(trigger) => {
                            recordMoreTrigger.current = trigger;
                            startTransfer(selected);
                          }}
                          onPotOn={
                            selected.kind === "group"
                              ? () => {
                                  setPotOnOpen(true);
                                }
                              : undefined
                          }
                          onUndoCreation={
                            selected.value.originating_sowing_id
                              ? () => {
                                  setReversalOpen(true);
                                }
                              : undefined
                          }
                          initialTab={initialTab}
                        />
                        {selected.value.originating_sowing_id && (
                          <CreationReversal
                            hideTrigger
                            open={reversalOpen}
                            onOpenChange={setReversalOpen}
                            triggerRef={recordMoreTrigger}
                            kind={
                              selected.kind === "plant"
                                ? "plant"
                                : "plant_group"
                            }
                            id={selected.value.id}
                            lifecycle={selected.value.lifecycle}
                            revision={`${selected.value.updated_at}:${String(reversalRevision)}`}
                            onReversed={(result) => {
                              if ("seed_lot" in result) return;
                              const authoritative: PlantRecord =
                                "plant" in result
                                  ? {
                                      kind: "plant",
                                      value: result.plant,
                                    }
                                  : {
                                      kind: "group",
                                      value: result.plant_group,
                                    };
                              setDetail({
                                status: "ready",
                                record: authoritative,
                              });
                              setCollection((current) =>
                                current.status === "ready"
                                  ? {
                                      ...current,
                                      records: current.records.map((record) =>
                                        recordKey(record) ===
                                        recordKey(authoritative)
                                          ? authoritative
                                          : record,
                                      ),
                                    }
                                  : current,
                              );
                              setReferences((current) =>
                                current
                                  ? {
                                      ...current,
                                      sowings: current.sowings.map((sowing) =>
                                        sowing.id === result.sowing.id
                                          ? result.sowing
                                          : sowing,
                                      ),
                                    }
                                  : current,
                              );
                            }}
                          />
                        )}
                        {potOnOpen && selected.kind === "group" && (
                          <PotOnDialog
                            source={{
                              kind: "group",
                              group: selected.value,
                            }}
                            identities={references.identities}
                            locations={references.locations}
                            fallbackFocusTo={detailHeading}
                            onClose={() => {
                              setPotOnOpen(false);
                            }}
                            onGroupUpdated={(updatedGroup, created) => {
                              const authoritative: PlantRecord = {
                                kind: "group",
                                value: updatedGroup,
                              };
                              setDetail({
                                status: "ready",
                                record: authoritative,
                              });
                              setCollection((current) =>
                                current.status === "ready"
                                  ? {
                                      ...current,
                                      records: [
                                        ...created.map(
                                          (plant): PlantRecord => ({
                                            kind: "plant",
                                            value: plant,
                                          }),
                                        ),
                                        ...current.records.map((record) =>
                                          recordKey(record) ===
                                          recordKey(authoritative)
                                            ? authoritative
                                            : record,
                                        ),
                                      ],
                                    }
                                  : current,
                              );
                              setReversalRevision((value) => value + 1);
                            }}
                          />
                        )}
                        {selected.kind === "group" &&
                          selected.value.lifecycle !== "active" && (
                            <p className="field-help">
                              {t("plantScreen.plantsCanOnlyBeExtracted")}
                            </p>
                          )}
                        {selected.kind === "plant" &&
                          selected.value.originating_plant_group && (
                            <section
                              className="notice reintegration-panel"
                              aria-labelledby="reintegration-action-title"
                            >
                              <h4 id="reintegration-action-title">
                                {t("plantScreen.originalPlantGroup")}
                              </h4>
                              <p>
                                <a
                                  href={`#/plant-groups/${selected.value.originating_plant_group.id}`}
                                >
                                  {recordName(
                                    selected.value.originating_plant_group,
                                    t("plantScreen.unlabelledPlantGroup"),
                                  )}
                                </a>
                              </p>
                              {selected.value.lifecycle === "reintegrated" ? (
                                <p>
                                  {t(
                                    "plantScreen.thisPlantHasBeenReintegrated",
                                  )}
                                </p>
                              ) : reintegration.status === "loading" ? (
                                <p role="status">
                                  {t(
                                    "plantScreen.checkingReintegrationEligibility",
                                  )}
                                </p>
                              ) : reintegration.status === "error" ? (
                                <p role="alert">
                                  {t(
                                    "plantScreen.florabaseCouldNotCheckReintegration",
                                  )}
                                </p>
                              ) : reintegration.status === "ready" ? (
                                <>
                                  {reintegration.eligibility.status ===
                                    "blocked" && (
                                    <ul>
                                      {reintegration.eligibility.reasons.map(
                                        (reason) => (
                                          <li key={reason.code}>
                                            {reason.message}
                                          </li>
                                        ),
                                      )}
                                    </ul>
                                  )}
                                  {reintegration.eligibility.status ===
                                    "confirmation_required" && (
                                    <p>
                                      {t(
                                        "plantScreen.observationSWillRemainOn",
                                        {
                                          length:
                                            reintegration.eligibility
                                              .retained_observations.length,
                                        },
                                      )}
                                    </p>
                                  )}
                                  <button
                                    type="button"
                                    className="button--secondary"
                                    disabled={
                                      reintegration.eligibility.status ===
                                      "blocked"
                                    }
                                    onClick={(event) => {
                                      reintegrationTrigger.current =
                                        event.currentTarget;
                                      setReintegrationMutation({
                                        status: "idle",
                                      });
                                      setReintegrationOpen(true);
                                    }}
                                  >
                                    {t("plantScreen.reintegrateIntoGroup")}
                                  </button>
                                </>
                              ) : null}
                            </section>
                          )}
                      </div>
                    ) : null
                  ) : null}
                </section>
              )}
            </DirectoryWorkspace>
            {reintegrationOpen &&
              selected?.kind === "plant" &&
              selected.value.originating_plant_group &&
              reintegration.status === "ready" && (
                <TaskDialog
                  title={t("plantScreen.reintegrateIntoOriginalGroup")}
                  className="context-dialog event-dialog"
                  onClose={() => {
                    if (reintegrationMutation.status !== "saving")
                      setReintegrationOpen(false);
                  }}
                >
                  <div ref={reintegrationDialog}>
                    <h3 id="reintegration-title">
                      {t("plantScreen.reintegrateIntoOriginalGroup")}
                    </h3>
                    <p>{t("plantScreen.thisPlantWillStopBeing")}</p>
                    <p>
                      {t("plantScreen.florabaseWillRestoreTheRecorded")}{" "}
                      <strong>
                        {recordName(
                          selected.value.originating_plant_group,
                          t("plantScreen.unlabelledPlantGroup"),
                        )}
                      </strong>{" "}
                      {t("plantScreen.andAddOneReintegrationRecord")}
                    </p>
                    {reintegration.eligibility.status ===
                      "confirmation_required" && (
                      <div className="notice">
                        <p>
                          {t("plantScreen.confirmThatTheseObservationsShould")}
                        </p>
                        <ul>
                          {reintegration.eligibility.retained_observations.map(
                            (observation) => (
                              <li key={observation.id}>
                                {observation.kind}
                                {observation.notes
                                  ? ` — ${observation.notes}`
                                  : ""}
                              </li>
                            ),
                          )}
                        </ul>
                      </div>
                    )}
                    {reintegrationMutation.status === "error" && (
                      <div className="notice notice--error" role="alert">
                        {reintegrationMutation.message}
                      </div>
                    )}
                    <div className="actions">
                      <button
                        className="button--primary"
                        type="button"
                        autoFocus
                        disabled={reintegrationMutation.status === "saving"}
                        onClick={() => void submitReintegration()}
                      >
                        {reintegrationMutation.status === "saving"
                          ? t("plantScreen.reintegrating")
                          : reintegration.eligibility.status ===
                              "confirmation_required"
                            ? t("plantScreen.confirmAndReintegrate")
                            : t("plantScreen.reintegratePlant")}
                      </button>
                      <button
                        type="button"
                        className="button--secondary"
                        disabled={reintegrationMutation.status === "saving"}
                        onClick={() => {
                          setReintegrationOpen(false);
                        }}
                      >
                        {t("plantScreen.cancel")}
                      </button>
                    </div>
                  </div>
                </TaskDialog>
              )}
            {transferTarget && (
              <TaskDialog
                title={
                  transferTarget.kind === "plant"
                    ? t("plantScreen.transfer")
                    : t("plantScreen.transferGroup")
                }
                className="context-dialog event-dialog"
                onClose={() => {
                  if (transferState.status !== "saving")
                    setTransferTarget(null);
                }}
              >
                <div ref={transferDialog}>
                  <h3 id="transfer-title">
                    {transferTarget.kind === "plant"
                      ? t("plantScreen.transfer")
                      : t("plantScreen.transferGroup")}
                  </h3>
                  <p>
                    {transferTarget.kind === "plant"
                      ? t("plantScreen.thisPlantWillLeaveThe")
                      : t("plantScreen.theEntirePlantGroupWill")}
                  </p>
                  {transferTarget.kind === "group" && (
                    <p className="notice">
                      {t("plantScreen.thereIsNoPartialGroup")}
                    </p>
                  )}
                  <form
                    className="event-form"
                    onSubmit={(event) => void submitTransfer(event)}
                  >
                    <PartialDateField
                      id="transfer-date"
                      label={t("plantScreen.transferDate")}
                      value={transferDate}
                      disabled={transferState.status === "saving"}
                      onChange={setTransferDate}
                    />
                    <div className="field">
                      <label htmlFor="transfer-recipient">
                        {t("plantScreen.recipient")}
                      </label>
                      <input
                        id="transfer-recipient"
                        autoFocus
                        data-autofocus=""
                        maxLength={255}
                        value={transferRecipient}
                        disabled={transferState.status === "saving"}
                        onChange={(event) => {
                          setTransferRecipient(event.currentTarget.value);
                        }}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="transfer-notes">
                        {t("plantScreen.notes")}
                      </label>
                      <textarea
                        id="transfer-notes"
                        value={transferNotes}
                        disabled={transferState.status === "saving"}
                        onChange={(event) => {
                          setTransferNotes(event.currentTarget.value);
                        }}
                      />
                    </div>
                    {transferState.status === "error" && (
                      <div className="notice notice--error" role="alert">
                        {transferState.message}
                      </div>
                    )}
                    <div className="actions">
                      <button
                        type="submit"
                        disabled={transferState.status === "saving"}
                      >
                        {transferState.status === "saving"
                          ? t("plantScreen.transferring")
                          : transferTarget.kind === "plant"
                            ? t("plantScreen.transferPlant")
                            : t("plantScreen.transferEntireGroup")}
                      </button>
                      <button
                        type="button"
                        className="button--secondary"
                        disabled={transferState.status === "saving"}
                        onClick={() => {
                          setTransferTarget(null);
                        }}
                      >
                        {t("plantScreen.cancel")}
                      </button>
                    </div>
                  </form>
                </div>
              </TaskDialog>
            )}
          </div>
          {editor}
          {unsavedGuard.dialog}
          {moving && (
            <MoveDialog
              targets={[
                {
                  kind: moving.kind === "plant" ? "plant" : "plant_group",
                  id: moving.value.id,
                },
              ]}
              onDone={(result) => {
                const target = moving;
                setMoving(null);
                if (!result) return;
                void refreshEventTarget(target.kind, target.value.id)
                  .then(() => {
                    const moved = result.results[0];
                    setForm((current) => ({
                      ...current,
                      locationId: moved.to_location.id,
                    }));
                  })
                  .finally(() => {
                    setReversalRevision((value) => value + 1);
                  });
              }}
            />
          )}
          {reidentifying && (
            <ReidentifyDialog
              kind={reidentifying.kind === "plant" ? "plant" : "plant_group"}
              recordId={reidentifying.value.id}
              recordLabel={recordName(
                reidentifying.value,
                reidentifying.kind === "plant"
                  ? t("plantScreen.unlabelledPlant")
                  : t("plantScreen.unlabelledPlantGroup"),
              )}
              currentIdentityId={reidentifying.value.botanical_identity_id}
              identities={references.identities}
              returnFocusTo={reidentifyTrigger}
              onClose={() => {
                setReidentifying(null);
              }}
              onSaved={() => {
                const target = reidentifying;
                setReidentifying(null);
                void refreshEventTarget(target.kind, target.value.id).finally(
                  () => {
                    setReversalRevision((value) => value + 1);
                  },
                );
              }}
              onIdentityCreated={(identity) => {
                setReferences(
                  (current) =>
                    current && {
                      ...current,
                      identities: [
                        ...current.identities.filter(
                          (item) => item.id !== identity.id,
                        ),
                        identity,
                      ],
                    },
                );
              }}
            />
          )}
        </>
      }
    />
  );
}
