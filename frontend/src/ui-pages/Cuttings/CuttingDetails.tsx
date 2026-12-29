import { activitySortDate } from "../../components/detail/activitySortDate";
import { isLeavingPage } from "../../shell/shownPage";
import { DetailLoading } from "../../components/CollectionUI";
import { StaleNotice } from "../../components/async/StaleNotice";
import { FormLayout, FormSection } from "../../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../../components/form/formErrors";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/context";
import { MaterialDeleteDialog } from "../../components/MaterialDeleteDialog";

import {
  ActivityTimeline,
  CountSlot,
  FactsList,
  IdentificationFact,
  NotRecordedInline,
  RecordFrame,
  RecordTable,
  replaceTabInHash,
  resolveTabAlias,
  type ActivityEntry,
  type RecordActionItem,
} from "../../components/detail";
import {
  AcquisitionFact,
  LinkedAcquisition,
} from "../../acquisitions/LinkedAcquisition";
import { answerForSource } from "../../acquisitions/provenance";
import { setRecordRoute } from "../../components/recordNavigation";
import { FormActions } from "../../components/ReferenceUI";
import { TaskDialog } from "../../components/TaskDialog";
import { useEditRoute } from "../../components/useEditRoute";
import { useUnsavedChangesGuard } from "../../components/useUnsavedChangesGuard";
import {
  ErrorState,
  LifecycleStatus,
  LoadingState,
} from "../../components/WorkspaceUI";
import { IdentificationCard } from "../../identifications/IdentificationCard";
import { ReidentifyDialog } from "../../identifications/ReidentifyDialog";
import type { LocationResponse } from "../../locations/api";
import { ReadOnlyLocationField } from "../../move/LocationField";
import { MoveDialog } from "../../move/MoveDialog";
import {
  effectiveMoveLocation,
  useHasPlace,
  useMaterialActionSaver,
  useWaitingMoves,
} from "../../offline-actions/useActions";
import { RecordLocationLink } from "../../offline-actions/WaitingMovePlace";
import { MoveHistoryCard } from "../../move/MoveHistoryCard";
import type { IdentificationQualifier } from "../../identifications/api";
import { formatQualifiedName } from "../../identifications/format";
import { formatPartialDate } from "../../events/eventData";
import { LineagePanel } from "../../lineage/LineagePanel";
import { RecordVisual } from "../../photos/RecordVisual";
import { PhotosSection } from "../../photos/PhotosSection";
import { usePhotoCount } from "../../photos/usePhotoCount";
import type { PrimaryPhoto } from "../../photos/api";
import { PartialDateField } from "../../seed-lots/PartialDateField";
import {
  AttemptSetupFields,
  Choice,
  CountField,
  LocationField,
  LotFields,
  NotesField,
  QuantityField,
  TextField,
} from "./CuttingForm";
import {
  attempts,
  countLabel,
  cuttingError,
  cuttingErrorSpec,
  deleteVegetativeLot,
  lots,
  oneLocation,
  materialLabels,
  rootingLabel,
  useSaveCutting,
  sourceLabels,
  useCuttingData,
  withCodes,
  type Attempt,
  type AttemptDetail,
  type AttemptSummary,
  type AttemptWrite,
  type Lot,
  type LotDetail,
  type LotWrite,
  type ReceiptEligibility,
  type RootingObservation,
} from "./api";
import { outcomeErrors, setupErrors } from "./cuttingRules";
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
import { ApiError } from "../../auth/api";
import { RecordNotFound } from "../../components/RecordNotFound";
const t = getT(cuttingsCatalog);

/** The routed lot or attempt answered 404: deleted, or a stale link (UX-30). */
function isNotFound(error: unknown) {
  return error instanceof ApiError && error.status === 404;
}

type Schema = components["schemas"];
type DetailTarget = "vegetative_lot" | "propagation_attempt";
type DialogMode =
  | { type: "edit" | "establish" }
  | { type: "observe"; observation?: RootingObservation }
  | { type: "undo"; receipt: string };

/** The record's own primary photo, with the lot's and the mother's as inherited fallbacks. */
function useCuttingPhotos(target: DetailTarget, id: string, lot: Lot) {
  const [primary, reloadPhoto] = useCuttingData<PrimaryPhoto | null>(
    `/api/v1/collection-records/${target}/${id}/primary-photo`,
  );
  const [lotPhoto] = useCuttingData<PrimaryPhoto | null>(
    target === "propagation_attempt"
      ? `/api/v1/collection-records/vegetative_lot/${lot.id}/primary-photo`
      : "",
  );
  const motherId = lot.mother_plant_id ?? lot.mother_plant_group_id;
  const motherKind = lot.mother_plant_id ? "plant" : "plant_group";
  const [motherPhoto] = useCuttingData<PrimaryPhoto | null>(
    motherId
      ? `/api/v1/collection-records/${motherKind}/${motherId}/primary-photo`
      : "",
  );
  return {
    own: primary.state === "ready" ? primary.value : null,
    inherited: [
      lotPhoto.state === "ready" ? lotPhoto.value : null,
      motherPhoto.state === "ready" ? motherPhoto.value : null,
    ],
    reloadPhoto,
  };
}

const lifecycleLabels: Record<string, string> = {
  active: t("cuttingDetails.active"),
  exhausted: t("cuttingDetails.exhausted"),
  completed: t("cuttingDetails.completed"),
  failed: t("cuttingDetails.failed"),
  abandoned: t("cuttingDetails.abandoned"),
  reversed: t("cuttingDetails.reversed"),
};
function lifecycleLabel(state: string) {
  return (
    lifecycleLabels[state] ??
    state.charAt(0).toUpperCase() + state.slice(1).replaceAll("_", " ")
  );
}

/** Pages within a cutting record, kept in the route and synced on later route changes (R6). */
function readRouteTab<T extends string>(
  tabs: readonly T[],
  aliases: Readonly<Record<string, T>>,
  initialTab?: string,
): T {
  const param =
    new URLSearchParams(window.location.hash.split("?", 2)[1] ?? "").get(
      "tab",
    ) ?? initialTab;
  return resolveTabAlias(param ?? undefined, tabs, aliases, tabs[0]);
}

function useRecordTab<T extends string>(
  base: string,
  tabs: readonly T[],
  aliases: Readonly<Record<string, T>>,
  initialTab?: string,
) {
  const routeTab = readRouteTab(tabs, aliases, initialTab);
  const routeKey = `${base}:${routeTab}`;
  const [tab, setTab] = useState<T>(routeTab);
  const [lastRouteKey, setLastRouteKey] = useState(routeKey);
  if (lastRouteKey !== routeKey) {
    setLastRouteKey(routeKey);
    setTab(routeTab);
  }
  useEffect(() => {
    const sync = () => {
      if (isLeavingPage()) return;
      const next = readRouteTab(tabs, aliases, initialTab);
      setLastRouteKey(`${base}:${next}`);
      setTab(next);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [base, tabs, aliases, initialTab]);
  function select(next: T) {
    setTab(next);
    setLastRouteKey(`${base}:${next}`);
    replaceTabInHash(next, tabs[0]);
  }
  return [tab, select] as const;
}

function enteredAt(row: { created_at?: string; updated_at?: string }): string {
  return row.created_at ?? row.updated_at ?? "";
}

function displayAttempt(attempt: Attempt) {
  return (
    attempt.label ?? attempt.substrate ?? t("cuttingDetails.rootingAttempt")
  );
}

/** The name of the lot's botanical identity; a link text until it is loaded. */
function useIdentityName(id: string, qualifier?: IdentificationQualifier) {
  const [data] = useCuttingData<Schema["BotanicalIdentityResponse"]>(
    `/api/v1/botanical-identities/${id}`,
  );
  return data.state === "ready" && data.value.display_label
    ? formatQualifiedName(data.value.display_label, qualifier)
    : t("cuttingDetails.openBotanicalIdentity");
}

/** Drops ?action=edit or ?action=start-attempt so Back or reload never reopens the dialog. */
function clearActionRequest(expected: string) {
  const [path, query = ""] = window.location.hash.split("?", 2);
  const params = new URLSearchParams(query);
  if (params.get("action") !== expected) return;
  params.delete("action");
  const next = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}${path}${next ? `?${next}` : ""}`,
  );
}

function clearEditRequest() {
  clearActionRequest("edit");
}

function editRequested() {
  const [pathname, query = ""] = window.location.hash
    .replace(/^#/, "")
    .split("?", 2);
  const params = new URLSearchParams(query);
  return (
    params.get("action") === "edit" ||
    params.get("tab") === "edit" ||
    /^\/cuttings\/(lots|attempts)\/[^/]+\/edit$/.test(pathname)
  );
}

function startAttemptRequested() {
  return (
    new URLSearchParams(window.location.hash.split("?", 2)[1] ?? "").get(
      "action",
    ) === "start-attempt"
  );
}

export function LotPage({
  id,
  token,
  initialTab,
  initialEdit = false,
}: {
  id: string;
  token: string;
  initialTab?: string;
  initialEdit?: boolean;
}) {
  const { capability } = useAuth();
  const [data, retry] = useCuttingData<LotDetail>(`${lots}/${id}`, true);
  // Edit routes (?action=edit, ?tab=edit, /edit) open the edit dialog over the detail page;
  // ENTRY-FLOW-001 opens StartDialog via ?action=start-attempt.
  const [dialog, setDialog] = useState<
    "start" | "edit" | "reidentify" | "move" | "delete" | undefined
  >(() =>
    initialEdit || editRequested()
      ? "edit"
      : startAttemptRequested()
        ? "start"
        : undefined,
  );
  useEffect(() => {
    clearActionRequest("start-attempt");
  }, []);
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const editDirtyRef = useRef(false);
  const editBusyRef = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("cuttingDetails.discardUnsavedChanges"),
  });
  const waitingMoves = useWaitingMoves();
  const [identificationVersion, setIdentificationVersion] = useState(0);
  const lot = data.state === "ready" ? data.value : undefined;
  const editRoute = useEditRoute({
    canClose: () => !editBusyRef.current,
    isDirty: () => editDirtyRef.current,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      editDirtyRef.current = false;
      clearEditRequest();
      setDialog((current) => (current === "edit" ? undefined : current));
    },
    routeIsEdit: Boolean(
      lot && dialog === "edit" && lot.lifecycle !== "reversed",
    ),
    detailHash: `#/cuttings/lots/${id}`,
  });
  return (
    <section
      aria-labelledby="cutting-lot-title"
      className="workspace ui-page cuttings-record"
    >
      {data.state === "loading" && (
        <>
          <h1 id="cutting-lot-title" className="sr-only">
            {t("cuttingDetails.vegetativeLot")}
          </h1>
          <DetailLoading
            eyebrow={t("cuttingDetails.vegetativeLot")}
            label={t("cuttingDetails.loadingVegetativeLot")}
            parents={[
              { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
            ]}
          />
        </>
      )}
      {data.state === "error" &&
        (isNotFound(data.error) ? (
          <RecordNotFound
            kind="vegetative_lot"
            directoryHref="#/cuttings"
            directoryLabel={t("cuttingDetails.cuttings")}
            titleId="cutting-lot-title"
          />
        ) : (
          <>
            <h1 id="cutting-lot-title">{t("cuttingDetails.vegetativeLot")}</h1>
            <ErrorState onRetry={retry}>{cuttingError(data.error)}</ErrorState>
          </>
        ))}
      {data.state === "ready" && data.failures && (
        <StaleNotice failures={data.failures} onRetry={retry} />
      )}
      {lot && (
        <LotRecord
          lot={lot}
          id={id}
          initialTab={initialTab}
          identificationVersion={identificationVersion}
          onEdit={(trigger) => {
            editTriggerRef.current = trigger;
            editDirtyRef.current = false;
            setDialog("edit");
            editRoute.open(`#/cuttings/lots/${id}?action=edit`);
          }}
          onStart={() => {
            setDialog("start");
          }}
          onReidentify={() => {
            setDialog("reidentify");
          }}
          onMove={() => {
            setDialog("move");
          }}
          onDelete={
            token
              ? () => {
                  setDialog("delete");
                }
              : undefined
          }
          onIdentificationChanged={() => {
            setIdentificationVersion((v) => v + 1);
            retry();
          }}
        />
      )}
      {lot && dialog === "delete" && (
        <MaterialDeleteDialog
          recordLabel={lot.label ?? t("cuttingDetails.unlabelledVegetativeLot")}
          recordHref={`#/cuttings/lots/${id}`}
          apiPath={`/api/v1/vegetative-lots/${lot.id}`}
          onDelete={() => deleteVegetativeLot(lot.id, token, capability)}
          onDeleted={() => {
            setDialog(undefined);
            window.location.hash = "#/cuttings";
          }}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      )}
      {lot && dialog === "edit" && lot.lifecycle !== "reversed" && (
        <LotEditDialog
          lot={lot}
          requestDeparture={editRoute.requestDeparture}
          lifecycle={lot.lifecycle}
          token={token}
          returnFocusTo={editTriggerRef}
          onDirtyChange={(dirty) => {
            editDirtyRef.current = dirty;
          }}
          onBusyChange={(busy) => {
            editBusyRef.current = busy;
          }}
          onReidentify={() => {
            editRoute.close(true);
            setDialog("reidentify");
          }}
          onMove={() => {
            editRoute.close(true);
            setDialog("move");
          }}
          close={() => {
            editRoute.close();
          }}
          onSavedClose={() => {
            editRoute.close(true);
          }}
          refresh={retry}
        />
      )}
      {unsavedGuard.dialog}
      {lot && dialog === "reidentify" && lot.lifecycle !== "reversed" && (
        <ReidentifyDialog
          kind="vegetative_lot"
          recordId={lot.id}
          recordLabel={lot.label ?? t("cuttingDetails.unlabelledVegetativeLot")}
          currentIdentityId={lot.botanical_identity_id}
          onClose={() => {
            setDialog(undefined);
          }}
          onSaved={() => {
            setDialog(undefined);
            setIdentificationVersion((v) => v + 1);
            retry();
          }}
        />
      )}
      {lot &&
        dialog === "move" &&
        lot.lifecycle === "active" &&
        (() => {
          const effective = effectiveMoveLocation(
            waitingMoves,
            "vegetative_lot",
            lot.id,
            lot.location_id ?? null,
            null,
          );
          return (
            <MoveDialog
              targets={[
                {
                  kind: "vegetative_lot",
                  id: lot.id,
                  label:
                    lot.label ?? t("cuttingDetails.unlabelledVegetativeLot"),
                  locationId: effective.locationId,
                  locationLabel: effective.locationLabel,
                },
              ]}
              onDone={(result) => {
                setDialog(undefined);
                if (result) retry();
              }}
            />
          );
        })()}
      {lot && dialog === "start" && (
        <StartDialog
          lot={lot}
          token={token}
          close={() => {
            setDialog(undefined);
          }}
        />
      )}
    </section>
  );
}

const lotTabs = [
  "overview",
  "attempts",
  "activity",
  "photos",
  "lineage",
] as const;
const lotTabAliases = {
  journal: "activity",
  events: "activity",
  history: "activity",
} as const;

function LotRecord({
  lot,
  id,
  initialTab,
  identificationVersion,
  onEdit,
  onStart,
  onReidentify,
  onMove,
  onDelete,
  onIdentificationChanged,
}: {
  lot: LotDetail;
  id: string;
  initialTab?: string;
  identificationVersion: number;
  onEdit: (trigger: HTMLButtonElement | null) => void;
  onStart: () => void;
  onReidentify: () => void;
  onMove: () => void;
  onDelete?: () => void;
  onIdentificationChanged: () => void;
}) {
  const [tab, setTab] = useRecordTab(
    `#/cuttings/lots/${id}`,
    lotTabs,
    lotTabAliases,
    initialTab,
  );
  const [showIdHistory, setShowIdHistory] = useState(false);
  const label = lot.label ?? t("cuttingDetails.unlabelledVegetativeLot");
  const photos = useCuttingPhotos("vegetative_lot", id, lot);
  const identityName = useIdentityName(
    lot.botanical_identity_id,
    lot.identification_qualifier,
  );
  const photoCount = usePhotoCount("vegetative_lot", id, tab);
  const hasPhoto = Boolean(photos.own ?? photos.inherited.some(Boolean));

  const canQueueMaterial = useMaterialActionSaver() !== null;
  const hasPlace = useHasPlace(
    "vegetative_lot",
    lot.id,
    lot.location_id ?? null,
  );
  const menuActions: RecordActionItem[] = [
    ...(lot.lifecycle === "active"
      ? [
          {
            id: "move",
            label: t("cuttingDetails.move"),
            onSelect: onMove,
            offlineAvailable: canQueueMaterial,
          },
        ]
      : []),
    ...(lot.lifecycle !== "reversed"
      ? [
          {
            id: "reidentify",
            label: t("cuttingDetails.reIdentify"),
            onSelect: onReidentify,
          },
        ]
      : []),
    ...(lot.lifecycle === "active"
      ? [
          {
            id: "schedule",
            label: t("cuttingDetails.scheduleARootingCheck"),
            href: `#/schedule?target_kind=vegetative_lot&target_id=${id}&action=create`,
          },
        ]
      : []),
  ];

  const activityEntries: ActivityEntry[] = [
    ...lot.attempts.map((attempt) => ({
      id: `attempt-${attempt.id}`,
      sortDate: activitySortDate(attempt.started_on, enteredAt(attempt)),
      dateLabel: formatPartialDate(attempt.started_on ?? null),
      category: "cultivation" as const,
      typeLabel: t("cuttingDetails.rootingAttempt"),
      summary: `${displayAttempt(attempt)} · ${rootingLabel(attempt)}`,
      link: {
        label: displayAttempt(attempt),
        href: `#/cuttings/attempts/${attempt.id}`,
      },
    })),
    {
      id: `created-${lot.id}`,
      sortDate: activitySortDate(lot.taken_on, enteredAt(lot)),
      dateLabel: formatPartialDate(lot.taken_on ?? null),
      category: "status" as const,
      typeLabel: t("cuttingDetails.vegetativeLot"),
      summary: t("cuttingDetails.lotRecorded"),
    },
  ];

  const sourceText =
    answerForSource(lot.source_kind, lot.acquisition) === "wild"
      ? t("cuttingDetails.collectedInTheWild")
      : sourceLabels[lot.source_kind];

  return (
    <div className="collection-detail ui-detail-page cutting-detail record-detail-shell">
      <RecordFrame
        breadcrumbs={[
          { label: t("cuttingDetails.collection"), href: "#/dashboard" },
          { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
          { label },
        ]}
        kindLabel={t("cuttingDetails.vegetativeLot")}
        title={label}
        titleId="cutting-lot-title"
        thumbnail={
          hasPhoto ? (
            <RecordVisual
              photo={photos.own}
              fallbackPhotos={photos.inherited}
              showSource="hidden"
              compact
              kind="cutting"
              label={label}
              identity={{ id: lot.botanical_identity_id, display_label: label }}
            />
          ) : undefined
        }
        onAddPhoto={
          !hasPhoto
            ? () => {
                setTab("photos");
              }
            : undefined
        }
        scientificName={
          <a href={`#/identities/${lot.botanical_identity_id}`}>
            {identityName}
          </a>
        }
        status={
          <LifecycleStatus state={lot.lifecycle}>
            {lifecycleLabel(lot.lifecycle)}
          </LifecycleStatus>
        }
        location={
          hasPlace ? (
            <RecordLocationLink
              kind="vegetative_lot"
              id={lot.id}
              locationId={lot.location_id ?? null}
              locationLabel={null}
              fallbackLabel={t("cuttingDetails.openHoldingLocation")}
            />
          ) : undefined
        }
        primaryAction={
          lot.lifecycle === "active" ? (
            <button className="button--primary" type="button" onClick={onStart}>
              {t("cuttingDetails.newAttempt")}
            </button>
          ) : undefined
        }
        editLabel={t("cuttingDetails.editVegetativeLot")}
        onEdit={
          lot.lifecycle !== "reversed"
            ? (trigger) => {
                onEdit(trigger);
              }
            : undefined
        }
        actions={menuActions}
        deleteAction={
          onDelete
            ? {
                id: "delete",
                label: t("cuttingDetails.deletePermanently"),
                danger: true,
                onSelect: onDelete,
              }
            : null
        }
        stats={[
          {
            id: "remaining",
            label: t("cuttingDetails.remaining"),
            value: countLabel(lot.quantity),
          },
          {
            id: "taken",
            label: t("cuttingDetails.taken"),
            value: countLabel(lot.initial_quantity),
          },
          {
            id: "attempts",
            label: t("cuttingDetails.rootingAttemptsCount", {
              count: lot.attempts.length,
            }),
            value: String(lot.attempts.length),
            onClick: () => {
              setTab("attempts");
            },
          },
          {
            id: "material",
            label: t("cuttingDetails.material"),
            value: materialLabels[lot.material_type],
          },
        ]}

        tabs={[
          { id: "overview", label: t("cuttingDetails.overview") },
          {
            id: "attempts",
            label: t("cuttingDetails.rootingAttempts"),
            count: lot.attempts.length,
          },
          {
            id: "activity",
            label: t("cuttingDetails.activity"),
            count: activityEntries.length,
          },
          {
            id: "photos",
            label: t("cuttingDetails.photos"),
            count: photoCount,
          },
          { id: "lineage", label: t("cuttingDetails.lineage") },
        ]}
        activeTab={tab}
        onSelectTab={setTab}
        syncHash={false}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
          className="detail-tab-panel record-overview-grid"
        >
          <div>
            <FactsList
              headingId="cutting-lot-facts"
              showEmptySectionsHint={photoCount === 0}
              rows={[
                {
                  id: "identity",
                  label: t("cuttingDetails.botanicalIdentity"),
                  value: (
                    <IdentificationFact
                      name={identityName}
                      href={`#/identities/${lot.botanical_identity_id}`}
                      onReidentify={
                        lot.lifecycle !== "reversed" ? onReidentify : undefined
                      }
                      onOpenHistory={() => {
                        setShowIdHistory((v) => !v);
                      }}
                    />
                  ),
                },
                {
                  id: "material",
                  label: t("cuttingDetails.material"),
                  value: materialLabels[lot.material_type],
                },
                {
                  id: "remaining",
                  label: t("cuttingDetails.remainingCapitalized"),
                  value: countLabel(lot.quantity),
                },
                {
                  id: "initial",
                  label: t("cuttingDetails.initialQuantity"),
                  value: countLabel(lot.initial_quantity),
                },
                {
                  id: "taken-on",
                  label: t("cuttingDetails.takenOn"),
                  value: lot.taken_on ? (
                    formatPartialDate(lot.taken_on)
                  ) : (
                    <NotRecordedInline
                      onAction={
                        lot.lifecycle !== "reversed"
                          ? () => {
                              onEdit(null);
                            }
                          : undefined
                      }
                    />
                  ),
                },
                {
                  id: "source",
                  label: t("cuttingDetails.source"),
                  value: (
                    <>
                      <span>{sourceText}</span>
                      {lot.source_detail ? ` · ${lot.source_detail}` : ""}
                      {lot.acquisition && (
                        <>
                          {" · "}
                          <AcquisitionFact acquisition={lot.acquisition} />
                        </>
                      )}
                    </>
                  ),
                },
                {
                  id: "location",
                  label: t("cuttingDetails.location"),
                  value: hasPlace ? (
                    <RecordLocationLink
                      kind="vegetative_lot"
                      id={lot.id}
                      locationId={lot.location_id ?? null}
                      locationLabel={null}
                      fallbackLabel={t("cuttingDetails.openHoldingLocation")}
                    />
                  ) : (
                    <NotRecordedInline
                      onAction={lot.lifecycle === "active" ? onMove : undefined}
                    />
                  ),
                },
                {
                  id: "supplier",
                  label: t("cuttingDetails.supplier"),
                  hidden: !lot.supplier_id,
                  value: lot.supplier_id ? (
                    <a href={`#/suppliers/${lot.supplier_id}`}>
                      {t("cuttingDetails.openSupplier")}
                    </a>
                  ) : null,
                },
                {
                  id: "order",
                  label: t("cuttingDetails.purchaseOrder"),
                  hidden: !lot.order_id,
                  value: lot.order_id ? (
                    <a href={`#/orders/${lot.order_id}`}>
                      {t("cuttingDetails.openPurchaseOrder")}
                    </a>
                  ) : null,
                },
                {
                  id: "origin",
                  label: t("cuttingDetails.provenance"),
                  hidden:
                    !lot.material_provenance_place_id &&
                    !lot.provenance_site_id,
                  value: (
                    <>
                      {lot.provenance_site_id && (
                        <a href={`#/geography/${lot.provenance_site_id}`}>
                          {t("cuttingDetails.openCollectionSite")}
                        </a>
                      )}
                      {lot.provenance_site_id &&
                        lot.material_provenance_place_id &&
                        " · "}
                      {lot.material_provenance_place_id && (
                        <a
                          href={`#/geography?place=${lot.material_provenance_place_id}`}
                        >
                          {t("cuttingDetails.openGeographicPlace")}
                        </a>
                      )}
                    </>
                  ),
                },
                {
                  id: "notes",
                  label: t("cuttingDetails.notes"),
                  value: lot.notes ? (
                    <span className="preserve-lines">{lot.notes}</span>
                  ) : (
                    <NotRecordedInline />
                  ),
                },
              ]}
            />
            {showIdHistory && (
              <div>
                <IdentificationCard
                  kind="vegetative_lot"
                  recordId={id}
                  recordLabel={label}
                  currentIdentityId={lot.botanical_identity_id}
                  refreshKey={`${lot.updated_at}:${String(identificationVersion)}`}
                  onChanged={onIdentificationChanged}
                />
              </div>
            )}
          </div>
          <ActivityTimeline
            headingId="cutting-lot-overview-activity"
            entries={activityEntries}
            compact
            showFilters={false}
            planHref={`#/schedule?target_kind=vegetative_lot&target_id=${id}&action=create`}
            onViewAll={() => {
              setTab("activity");
            }}
          />
        </div>
      )}
      {tab === "attempts" && (
        <div
          id="panel-attempts"
          role="tabpanel"
          aria-labelledby="tab-attempts"
          className="detail-tab-panel"
        >
          <section aria-labelledby="cutting-lot-attempts">
            <h2 id="cutting-lot-attempts" className="sr-only">
              {t("cuttingDetails.rootingAttempts")}
            </h2>
            <RecordTable
              summary={t("cuttingDetails.countRootingAttemptsCount", {
                count: lot.attempts.length,
              })}
              emptyMessage={t("cuttingDetails.noAttemptsHaveBeenStarted")}
              rows={lot.attempts}
              getStatus={(attempt) => attempt.lifecycle}
              statusOptions={[
                { value: "active", label: t("cuttingDetails.active") },
                { value: "completed", label: t("cuttingDetails.completed") },
                { value: "failed", label: t("cuttingDetails.failed") },
                { value: "abandoned", label: t("cuttingDetails.abandoned") },
              ]}
              columns={[
                {
                  id: "name",
                  header: t("cuttingDetails.rootingAttempt"),
                  render: (attempt) => (
                    <a href={`#/cuttings/attempts/${attempt.id}`}>
                      {displayAttempt(attempt)}
                    </a>
                  ),
                },
                {
                  id: "status",
                  header: t("cuttingDetails.status"),
                  render: (attempt) => (
                    <LifecycleStatus state={attempt.lifecycle}>
                      {lifecycleLabel(attempt.lifecycle)}
                    </LifecycleStatus>
                  ),
                },
                {
                  id: "rooting",
                  header: t("cuttingDetails.rooting"),
                  render: (attempt) => rootingLabel(attempt),
                },
                {
                  id: "started",
                  header: t("cuttingDetails.startedOn"),
                  render: (attempt) =>
                    formatPartialDate(attempt.started_on ?? null),
                },
              ]}
            />
          </section>
        </div>
      )}
      {tab === "activity" && (
        <div
          id="panel-activity"
          role="tabpanel"
          aria-labelledby="tab-activity"
          className="detail-tab-panel"
        >
          <ActivityTimeline
            headingId="cutting-lot-activity"
            entries={activityEntries}
            planHref={`#/schedule?target_kind=vegetative_lot&target_id=${id}&action=create`}
          />
          <div style={{ marginTop: "var(--space-4)" }}>
            <MoveHistoryCard
              kind="vegetative_lot"
              recordId={id}
              refreshKey={lot.updated_at}
            />
          </div>
        </div>
      )}
      {tab === "photos" && (
        <div
          id="panel-photos"
          role="tabpanel"
          aria-labelledby="tab-photos"
          className="detail-tab-panel"
        >
          <PhotosSection
            target="vegetative_lot"
            targetId={id}
            targetLabel={label}
            primaryPhoto={photos.own}
            onPrimaryChanged={photos.reloadPhoto}
          />
        </div>
      )}
      {tab === "lineage" && (
        <div
          id="panel-lineage"
          role="tabpanel"
          aria-labelledby="tab-lineage"
          className="detail-tab-panel"
        >
          <LineagePanel kind="vegetative-lots" id={id} />
        </div>
      )}
    </div>
  );
}

function SaveDialog({
  title,
  label,
  check,
  errorSpec = cuttingErrorSpec,
  onSave,
  close,
  onSavedClose,
  onDirtyChange,
  onBusyChange,
  externalDiscardGuard = false,
  returnFocusTo,
  children,
}: {
  title: string;
  label: string;
  /** Rules the browser's own limits cannot express. */
  check?: () => FormError[];
  errorSpec?: FormErrorSpec;
  onSave: () => Promise<void>;
  close: () => void;
  onSavedClose?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  externalDiscardGuard?: boolean;
  returnFocusTo?: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("cuttingDetails.discardUnsavedChanges"),
  });
  const markDirty = () => {
    setDirty(true);
    onDirtyChange?.(true);
  };
  function dismiss() {
    if (busy) return;
    if (externalDiscardGuard) {
      close();
      return;
    }
    unsavedGuard.confirm(dirty, close);
  }
  return (
    <>
      <TaskDialog
        title={title}
        returnFocusTo={returnFocusTo}
        dismissOnBackdrop
        onClose={dismiss}
      >
        <FormLayout
          errors={errors}
          pending={busy}
          header={<h2>{title}</h2>}
          onChangeCapture={(event) => {
            if (
              event.target instanceof Node &&
              event.currentTarget.contains(event.target)
            )
              markDirty();
          }}
          onKeyDownCapture={(event) => {
            if (
              event.key === "Enter" &&
              event.target instanceof Element &&
              event.currentTarget.contains(event.target) &&
              event.target.matches(
                'input[role="combobox"][aria-expanded="true"]',
              )
            )
              markDirty();
          }}
          onClickCapture={(event) => {
            if (
              event.target instanceof Element &&
              event.currentTarget.contains(event.target) &&
              event.target.closest("[role='option']")
            )
              markDirty();
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            const found = collectErrors(event.currentTarget, check?.());
            setErrors(found);
            if (found.length) return;
            setBusy(true);
            onBusyChange?.(true);
            void onSave()
              .then(
                () => {
                  onDirtyChange?.(false);
                  (onSavedClose ?? close)();
                },
                (reason: unknown) => {
                  setErrors(formErrorsFrom(reason, errorSpec));
                },
              )
              .finally(() => {
                setBusy(false);
                onBusyChange?.(false);
              });
          }}
          cancel={
            <button
              type="button"
              className="button--secondary"
              onClick={dismiss}
              disabled={busy}
            >
              {t("cuttingDetails.cancel")}
            </button>
          }
          submit={
            <button className="button--primary" type="submit" disabled={busy}>
              {busy ? t("cuttingDetails.saving") : label}
            </button>
          }
        >
          <fieldset disabled={busy} className="form-layout__fields">
            {children}
          </fieldset>
        </FormLayout>
      </TaskDialog>
      {unsavedGuard.dialog}
    </>
  );
}

function LotEditDialog({
  lot,
  requestDeparture,
  lifecycle,
  token,
  returnFocusTo,
  onDirtyChange,
  onBusyChange,
  onReidentify,
  onMove,
  close,
  onSavedClose,
  refresh,
}: {
  lot: Lot;
  requestDeparture: (proceed: () => void) => void;
  lifecycle: Schema["VegetativeLotUpdate"]["lifecycle"];
  token: string;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onReidentify: () => void;
  onMove: () => void;
  close: () => void;
  onSavedClose?: () => void;
  refresh: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const [details, setDetails] = useState<LotWrite>({
    botanical_identity_id: lot.botanical_identity_id,
    label: lot.label,
    material_type: lot.material_type,
    source_kind: lot.source_kind,
    source_detail: lot.source_detail,
    mother_plant_id: lot.mother_plant_id,
    mother_plant_group_id: lot.mother_plant_group_id,
    supplier_id: lot.supplier_id,
    order_id: lot.order_id,
    material_provenance_place_id: lot.material_provenance_place_id,
    provenance_site_id: lot.provenance_site_id,
    location_id: lot.location_id,
    taken_on: lot.taken_on,
    notes: lot.notes,
  });
  const [status, setStatus] = useState(lifecycle);
  const [quantity, setQuantity] = useState(lot.quantity);
  const [correcting, setCorrecting] = useState(false);
  const [locations] = useCuttingData<LocationResponse[]>("/api/v1/locations");
  const currentLocation =
    locations.state === "ready"
      ? (locations.value.find((item) => item.id === lot.location_id)
          ?.display_path ?? null)
      : null;
  return (
    <SaveDialog
      title={t("cuttingDetails.editVegetativeLot")}
      label={t("cuttingDetails.saveLot")}
      errorSpec={withCodes(oneLocation)}
      returnFocusTo={returnFocusTo}
      onDirtyChange={onDirtyChange}
      onBusyChange={onBusyChange}
      externalDiscardGuard
      close={close}
      onSavedClose={onSavedClose}
      onSave={async () => {
        const payload: Schema["VegetativeLotUpdate"] = {
          ...details,
          expected_updated_at: lot.updated_at,
          lifecycle: status,
          quantity,
          location_correction: correcting,
        };
        await saveCutting(`${lots}/${lot.id}`, payload, "PUT");
        refresh();
      }}
    >
      <LotFields
        lot={details}
        change={setDetails}
        disabled={false}
        wild={answerForSource(lot.source_kind, lot.acquisition) === "wild"}
        identityReadOnly={{
          qualifier: lot.identification_qualifier,
          onReidentify,
        }}
        locationField={(picker) => (
          <ReadOnlyLocationField
            displayLabel={
              lot.location_id
                ? (currentLocation ??
                  (locations.state === "loading"
                    ? t("cuttingDetails.loading")
                    : null))
                : null
            }
            onMove={lot.lifecycle === "active" ? onMove : undefined}
            correcting={correcting}
            onCorrectingChange={(open) => {
              setCorrecting(open);
              if (!open)
                setDetails((current) => ({
                  ...current,
                  location_id: lot.location_id,
                }));
            }}
          >
            {picker}
          </ReadOnlyLocationField>
        )}
      >
        <LinkedAcquisition
          kind="vegetative_lot"
          recordId={lot.id}
          recordLabel={lot.label ?? undefined}
          acquisition={lot.acquisition}
          requestDeparture={requestDeparture}
          derived={
            lot.mother_plant_id != null || lot.mother_plant_group_id != null
          }
          onChanged={refresh}
        />
        <Choice
          name="lifecycle"
          label={t("cuttingDetails.lotStatus")}
          value={status}
          onChange={setStatus}
          items={[
            { id: "active", label: t("cuttingDetails.active") },
            { id: "exhausted", label: t("cuttingDetails.exhausted") },
            { id: "discarded", label: t("cuttingDetails.discarded") },
            { id: "lost", label: t("cuttingDetails.lost") },
          ]}
        />
        <QuantityField
          name="quantity"
          label={t("cuttingDetails.remainingQuantity")}
          value={quantity}
          onChange={setQuantity}
          minimum={status === "exhausted" ? 0 : 1}
        />
      </LotFields>
    </SaveDialog>
  );
}

function StartDialog({
  lot,
  token,
  close,
}: {
  lot: Lot;
  token: string;
  close: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const [setup, setSetup] = useState<AttemptWrite["propagation_attempt"]>({
    started_on: lot.taken_on,
  });
  const [mode, setMode] =
    useState<AttemptWrite["source_adjustment"]["mode"]>("use_all");
  const [remainder, setRemainder] = useState<Lot["quantity"]>(null);
  const useExactLotCount =
    mode === "use_all" && lot.quantity?.is_approximate === false;
  return (
    <SaveDialog
      title={t("cuttingDetails.startRootingAttempt")}
      label={t("cuttingDetails.startAttempt")}
      check={() => setupErrors(setup, "propagation_attempt.")}
      errorSpec={withCodes({
        location_not_found: "propagation_attempt.location_id",
        location_scope_not_supported: "propagation_attempt.location_id",
      })}
      close={close}
      onSave={async () => {
        const result = await saveCutting<Schema["AttemptTransitionResponse"]>(
          `${lots}/${lot.id}/propagation-attempts`,
          {
            source_adjustment: {
              mode,
              ...(mode === "partial" ? { resulting_quantity: remainder } : {}),
            },
            propagation_attempt: {
              ...setup,
              quantity: useExactLotCount
                ? lot.quantity
                : (setup.quantity ?? null),
            },
          },
        );
        setRecordRoute(`#/cuttings/attempts/${result.propagation_attempt.id}`);
      }}
    >
      <Choice
        name="source_adjustment.mode"
        label={t("cuttingDetails.materialUse")}
        value={mode}
        items={[
          { id: "use_all", label: t("cuttingDetails.useAllCuttings") },
          { id: "partial", label: t("cuttingDetails.usePartOfTheLot") },
          { id: "none", label: t("cuttingDetails.leaveStockUnchanged") },
        ]}
        onChange={setMode}
      />
      {mode === "partial" && lot.quantity?.is_approximate && (
        <QuantityField
          name="source_adjustment.resulting_quantity"
          label={t("cuttingDetails.confirmedRemainingQuantity")}
          value={remainder}
          onChange={setRemainder}
        />
      )}
      <FormSection id="setup" title={t("cuttingDetails.rootingSetup")}>
        <AttemptSetupFields
          prefix="propagation_attempt."
          setup={setup}
          onChange={setSetup}
          disabled={false}
          showQuantity={!useExactLotCount}
        />
      </FormSection>
    </SaveDialog>
  );
}

function ObservationDialog({
  attempt,
  observation,
  token,
  close,
  refresh,
}: {
  attempt: AttemptDetail;
  observation?: RootingObservation;
  token: string;
  close: () => void;
  refresh: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const [values, setValues] = useState<Schema["RootingObservationWrite"]>({
    stage: observation?.stage ?? "inspection",
    observed_on: observation?.observed_on,
    rooted_count: observation?.rooted_count,
    notes: observation?.notes,
  });
  return (
    <SaveDialog
      title={
        observation
          ? t("cuttingDetails.correctRootingObservation")
          : t("cuttingDetails.logRootingObservation")
      }
      label={t("cuttingDetails.saveObservation")}
      errorSpec={withCodes({ observed_count_exceeds_quantity: "rooted_count" })}
      close={close}
      onSave={async () => {
        const path = `${attempts}/${attempt.id}/observations`;
        await saveCutting(
          observation ? `${path}/${observation.id}` : path,
          values,
          observation ? "PUT" : "POST",
        );
        refresh();
      }}
    >
      <FormSection id="check" title={t("cuttingDetails.rootingCheck")}>
        <Choice
          name="stage"
          label={t("cuttingDetails.stage")}
          value={values.stage}
          items={[
            { id: "inspection", label: t("cuttingDetails.inspection") },
            { id: "callus", label: t("cuttingDetails.callus") },
            { id: "root_initials", label: t("cuttingDetails.rootInitials") },
            { id: "rooted", label: t("cuttingDetails.rooted") },
            { id: "loss", label: t("cuttingDetails.loss") },
          ]}
          onChange={(stage) => {
            setValues({ ...values, stage });
          }}
        />
        <PartialDateField
          id="rooting-observed"
          fieldName="observed_on"
          label={t("cuttingDetails.observedOn")}
          value={values.observed_on ?? null}
          disabled={false}
          onChange={(observed_on) => {
            setValues({ ...values, observed_on });
          }}
        />
        <CountField
          name="rooted_count"
          label={t("cuttingDetails.observedRootedCount")}
          value={values.rooted_count}
          onChange={(rooted_count) => {
            setValues({ ...values, rooted_count });
          }}
        />
        <NotesField
          value={values.notes}
          onChange={(notes) => {
            setValues({ ...values, notes });
          }}
        />
      </FormSection>
    </SaveDialog>
  );
}

function EstablishDialog({
  attempt,
  token,
  close,
  refresh,
}: {
  attempt: AttemptDetail;
  token: string;
  close: () => void;
  refresh: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const [kind, setKind] = useState<"plant" | "plant_group">("plant");
  const [values, setValues] = useState<Schema["EstablishPlantGroup"]>({
    resulting_attempt_lifecycle: "active",
  });
  return (
    <SaveDialog
      title={t("cuttingDetails.establishPlantOrPlantGroup")}
      label={t("cuttingDetails.establish")}
      errorSpec={withCodes(oneLocation)}
      close={close}
      onSave={async () => {
        const { quantity, ...plant } = values;
        await saveCutting(
          `${attempts}/${attempt.id}/${kind === "plant" ? "plants" : "plant-groups"}`,
          kind === "plant" ? plant : { ...plant, quantity },
        );
        refresh();
      }}
    >
      <FormSection
        id="specimen"
        title={t("cuttingDetails.establishedSpecimen")}
      >
        <Choice
          name="kind"
          label={t("cuttingDetails.result")}
          value={kind}
          items={[
            { id: "plant", label: t("cuttingDetails.individualPlant") },
            { id: "plant_group", label: t("cuttingDetails.plantGroup") },
          ]}
          onChange={setKind}
        />
        <TextField
          name="label"
          label={t("cuttingDetails.label")}
          value={values.label}
          onChange={(label) => {
            setValues({ ...values, label });
          }}
        />
        {kind === "plant_group" && (
          <QuantityField
            name="quantity"
            label={t("cuttingDetails.groupQuantity")}
            value={values.quantity}
            onChange={(quantity) => {
              setValues({ ...values, quantity });
            }}
          />
        )}
        <PartialDateField
          id="cutting-established"
          fieldName="collection_entry_date"
          label={t("cuttingDetails.collectionEntryDate")}
          value={values.collection_entry_date ?? null}
          disabled={false}
          onChange={(collection_entry_date) => {
            setValues({ ...values, collection_entry_date });
          }}
        />
        <LocationField
          scope="plants"
          value={values.location_id}
          onChange={(location_id) => {
            setValues({ ...values, location_id });
          }}
        />
        <Choice
          name="resulting_attempt_lifecycle"
          label={t("cuttingDetails.attemptAfterEstablishment")}
          value={values.resulting_attempt_lifecycle}
          items={[
            { id: "active", label: t("cuttingDetails.keepAttemptActive") },
            { id: "completed", label: t("cuttingDetails.markCompleted") },
            { id: "abandoned", label: t("cuttingDetails.markAbandoned") },
          ]}
          onChange={(resulting_attempt_lifecycle) => {
            setValues({ ...values, resulting_attempt_lifecycle });
          }}
        />
        <NotesField
          value={values.notes}
          onChange={(notes) => {
            setValues({ ...values, notes });
          }}
        />
      </FormSection>
    </SaveDialog>
  );
}

function AttemptEditDialog({
  attempt,
  token,
  returnFocusTo,
  onDirtyChange,
  onBusyChange,
  close,
  onSavedClose,
  refresh,
}: {
  attempt: AttemptDetail;
  token: string;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  close: () => void;
  onSavedClose?: () => void;
  refresh: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const [setup, setSetup] = useState<Schema["AttemptSetup"]>({
    label: attempt.label,
    quantity: attempt.quantity,
    started_on: attempt.started_on,
    location_id: attempt.location_id,
    substrate: attempt.substrate,
    hormone_treatment: attempt.hormone_treatment,
    container: attempt.container,
    environment: attempt.environment,
    notes: attempt.notes,
    temperature_min_c: attempt.temperature_min_c,
    temperature_max_c: attempt.temperature_max_c,
  });
  const [lifecycle, setLifecycle] = useState<
    Schema["PropagationAttemptUpdate"]["lifecycle"]
  >(attempt.lifecycle === "reversed" ? "active" : attempt.lifecycle);
  const [rooted, setRooted] = useState(attempt.rooted_count ?? null);
  const [ended, setEnded] = useState(attempt.ended_on ?? null);
  return (
    <SaveDialog
      title={t("cuttingDetails.editRootingAttempt")}
      label={t("cuttingDetails.saveAttempt")}
      check={() => [
        ...outcomeErrors({ ...setup, lifecycle, rooted, ended }),
        ...setupErrors(setup),
      ]}
      errorSpec={withCodes({
        ...oneLocation,
        observed_count_exceeds_quantity: "quantity",
      })}
      returnFocusTo={returnFocusTo}
      onDirtyChange={onDirtyChange}
      onBusyChange={onBusyChange}
      externalDiscardGuard
      close={close}
      onSavedClose={onSavedClose}
      onSave={async () => {
        await saveCutting(
          `${attempts}/${attempt.id}`,
          {
            ...setup,
            lifecycle,
            rooted_count: rooted,
            ended_on: ended,
            expected_updated_at: attempt.updated_at,
          },
          "PUT",
        );
        refresh();
      }}
    >
      <FormSection id="outcome" title={t("cuttingDetails.outcome")}>
        <Choice
          name="lifecycle"
          label={t("cuttingDetails.status")}
          value={lifecycle}
          items={[
            { id: "active", label: t("cuttingDetails.active") },
            { id: "completed", label: t("cuttingDetails.completed") },
            { id: "failed", label: t("cuttingDetails.failed") },
            { id: "abandoned", label: t("cuttingDetails.abandoned") },
          ]}
          onChange={setLifecycle}
        />
        <CountField
          name="rooted_count"
          label={t("cuttingDetails.rootedCount")}
          value={rooted}
          onChange={setRooted}
        />
        <PartialDateField
          id="cutting-ended"
          fieldName="ended_on"
          label={t("cuttingDetails.endedOn")}
          value={ended}
          disabled={false}
          onChange={setEnded}
        />
      </FormSection>
      <FormSection id="setup" title={t("cuttingDetails.rootingSetup")}>
        <AttemptSetupFields
          setup={setup}
          onChange={setSetup}
          disabled={false}
        />
        <NotesField
          value={setup.notes}
          onChange={(notes) => {
            setSetup({ ...setup, notes });
          }}
        />
      </FormSection>
    </SaveDialog>
  );
}

function UndoDialog({
  receipt,
  token,
  close,
  refresh,
}: {
  receipt: string;
  token: string;
  close: () => void;
  refresh: () => void;
}) {
  const saveCutting = useSaveCutting(token);
  const path = `/api/v1/cutting-operations/${receipt}/reversal`;
  const [eligibility, retry] = useCuttingData<ReceiptEligibility>(path);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const current = eligibility.state === "ready" ? eligibility.value : undefined;
  async function undo() {
    if (
      pending ||
      !current ||
      current.status === "blocked" ||
      (current.status === "confirmation_required" && !confirmed)
    )
      return;
    setError("");
    setPending(true);
    try {
      await saveCutting(path, { confirm_retained_observations: confirmed });
      refresh();
      close();
    } catch (reason) {
      setError(cuttingError(reason));
      setConfirmed(false);
      retry();
    } finally {
      setPending(false);
    }
  }
  return (
    <TaskDialog
      title={t("cuttingDetails.undoCuttingOperation")}
      onClose={() => {
        if (!pending) close();
      }}
    >
      <h3>{t("cuttingDetails.undoCuttingOperation")}</h3>
      <p>{t("cuttingDetails.thisRestoresTheSourceS")}</p>
      {eligibility.state === "loading" && (
        <LoadingState>{t("cuttingDetails.checkingEligibility")}</LoadingState>
      )}
      {eligibility.state === "error" && (
        <ErrorState onRetry={retry}>
          {t("cuttingDetails.couldNotCheckReversalEligibility")}
        </ErrorState>
      )}
      {error && (
        <p role="alert" className="notice notice--error">
          {error}
        </p>
      )}
      {current?.status === "blocked" && (
        <ul>
          {current.reasons.map((reason) => (
            <li key={`${reason.code}:${reason.entity_id ?? ""}`}>
              {reason.message}
            </li>
          ))}
        </ul>
      )}
      <FormActions>
        <button
          type="button"
          className="button--secondary"
          disabled={pending}
          onClick={close}
        >
          {t("cuttingDetails.cancel")}
        </button>
        {current && current.status !== "blocked" && (
          <button
            type="button"
            className="button--danger"
            disabled={
              pending ||
              (current.status === "confirmation_required" && !confirmed)
            }
            onClick={() => {
              void undo();
            }}
          >
            {pending
              ? t("cuttingDetails.reversing")
              : t("cuttingDetails.confirmUndo")}
          </button>
        )}
      </FormActions>
      {current?.status === "confirmation_required" && (
        <label>
          <input
            type="checkbox"
            checked={confirmed}
            disabled={pending}
            onChange={(event) => {
              setConfirmed(event.currentTarget.checked);
            }}
          />
          {t("cuttingDetails.keepRecordedObservationsOnThe")}
        </label>
      )}
    </TaskDialog>
  );
}

const attemptTabs = [
  "overview",
  "observations",
  "offspring",
  "photos",
  "lineage",
] as const;
type AttemptTab = (typeof attemptTabs)[number];
const attemptTabAliases: Readonly<Record<string, AttemptTab>> = {
  activity: "observations",
  journal: "observations",
};

function AttemptRecord({
  attempt,
  id,
  label,
  tab,
  setTab,
  primaryAction,
  onEdit,
  menuActions,
  offspringCount = null,
  children,
}: {
  attempt: AttemptDetail;
  id: string;
  label: string;
  tab: AttemptTab;
  setTab: (tab: AttemptTab) => void;
  primaryAction?: ReactNode;
  onEdit?: (trigger: HTMLButtonElement) => void;
  menuActions: RecordActionItem[];
  /** Established offspring, once the attempt summary has loaded. */
  offspringCount?: number | null;
  children: ReactNode;
}) {
  const lot = attempt.vegetative_lot;
  const photos = useCuttingPhotos("propagation_attempt", id, lot);
  const identityName = useIdentityName(
    lot.botanical_identity_id,
    lot.identification_qualifier,
  );
  const photoCount = usePhotoCount("propagation_attempt", id, tab);
  const hasPhoto = Boolean(photos.own ?? photos.inherited.some(Boolean));
  return (
    <div className="collection-detail ui-detail-page cutting-detail record-detail-shell">
      <RecordFrame
        breadcrumbs={[
          { label: t("cuttingDetails.collection"), href: "#/dashboard" },
          { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
          { label },
        ]}
        kindLabel={t("cuttingDetails.rootingAttempt")}
        title={label}
        titleId="cutting-attempt-title"
        thumbnail={
          hasPhoto ? (
            <RecordVisual
              photo={photos.own}
              fallbackPhotos={photos.inherited}
              showSource="hidden"
              compact
              kind="cutting"
              label={label}
              identity={{ id: lot.botanical_identity_id, display_label: label }}
            />
          ) : undefined
        }
        onAddPhoto={
          !hasPhoto
            ? () => {
                setTab("photos");
              }
            : undefined
        }
        scientificName={
          <a href={`#/identities/${lot.botanical_identity_id}`}>
            {identityName}
          </a>
        }
        status={
          <LifecycleStatus state={attempt.lifecycle}>
            {lifecycleLabel(attempt.lifecycle)}
          </LifecycleStatus>
        }
        location={
          attempt.location_id ? (
            <a href={`#/locations/${attempt.location_id}`}>
              {t("cuttingDetails.openRootingLocation")}
            </a>
          ) : undefined
        }
        primaryAction={primaryAction}
        editLabel={t("cuttingDetails.editAttempt")}
        onEdit={onEdit}
        actions={menuActions}
        stats={[
          {
            id: "struck",
            label: t("cuttingDetails.struck"),
            value: countLabel(attempt.quantity),
          },
          {
            id: "rooted",
            label: t("cuttingDetails.rootedLowercase"),
            value:
              attempt.rooted_count == null
                ? t("cuttingDetails.notRecorded")
                : String(attempt.rooted_count),
            muted: attempt.rooted_count == null,
            onClick: () => {
              setTab("observations");
            },
          },
          {
            id: "established",
            label: t("cuttingDetails.established"),
            value: <CountSlot value={offspringCount} />,
            onClick: () => {
              setTab("offspring");
            },
          },
          {
            id: "material-lot",
            label: t("cuttingDetails.materialLot"),
            value: lot.label ?? materialLabels[lot.material_type],
            href: `#/cuttings/lots/${attempt.vegetative_lot_id}`,
          },
        ]}

        tabs={[
          { id: "overview", label: t("cuttingDetails.overview") },
          {
            id: "observations",
            label: t("cuttingDetails.observations"),
            count: attempt.observations.length,
          },
          {
            id: "offspring",
            label: t("cuttingDetails.offspring"),
            count: offspringCount,
          },
          {
            id: "photos",
            label: t("cuttingDetails.photos"),
            count: photoCount,
          },
          { id: "lineage", label: t("cuttingDetails.lineage") },
        ]}
        activeTab={tab}
        onSelectTab={setTab}
        syncHash={false}
      />
      {children}
      {tab === "photos" && (
        <div
          id="panel-photos"
          role="tabpanel"
          aria-labelledby="tab-photos"
          className="detail-tab-panel"
        >
          <PhotosSection
            target="propagation_attempt"
            targetId={id}
            targetLabel={label}
            primaryPhoto={photos.own}
            onPrimaryChanged={photos.reloadPhoto}
          />
        </div>
      )}
      {tab === "lineage" && (
        <div
          id="panel-lineage"
          role="tabpanel"
          aria-labelledby="tab-lineage"
          className="detail-tab-panel"
        >
          <LineagePanel kind="propagation-attempts" id={id} />
        </div>
      )}
    </div>
  );
}

export function AttemptPage({
  id,
  token,
  initialTab,
  initialEdit = false,
}: {
  id: string;
  token: string;
  initialTab?: string;
  initialEdit?: boolean;
}) {
  const [data, retry] = useCuttingData<AttemptDetail>(
    `${attempts}/${id}`,
    true,
  );
  const [summary, retrySummary] = useCuttingData<AttemptSummary>(
    `${attempts}/${id}/propagation-summary`,
    true,
  );
  const [dialog, setDialog] = useState<DialogMode | undefined>(
    initialEdit || editRequested() ? { type: "edit" } : undefined,
  );
  const editTriggerRef = useRef<HTMLButtonElement | null>(null);
  const editDirtyRef = useRef(false);
  const editBusyRef = useRef(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("cuttingDetails.discardUnsavedChanges"),
  });
  const overview = useRef<HTMLHeadingElement>(null);
  const [tab, setTab] = useRecordTab(
    `#/cuttings/attempts/${id}`,
    attemptTabs,
    attemptTabAliases,
    initialTab,
  );
  const attempt = data.state === "ready" ? data.value : undefined;
  const editable = attempt && attempt.lifecycle !== "reversed";
  const active = attempt?.lifecycle === "active";
  const editRoute = useEditRoute({
    canClose: () => !editBusyRef.current,
    isDirty: () => editDirtyRef.current,
    requestDiscard: (proceed, cancel) => {
      unsavedGuard.confirm(true, proceed, { onCancel: cancel });
    },
    onDismiss: () => {
      editDirtyRef.current = false;
      clearEditRequest();
      setDialog((current) => (current?.type === "edit" ? undefined : current));
    },
    routeIsEdit: Boolean(attempt && editable && dialog?.type === "edit"),
    detailHash: `#/cuttings/attempts/${id}`,
  });
  function close() {
    clearEditRequest();
    setDialog(undefined);
  }
  function refresh() {
    retry();
    retrySummary();
  }
  function refreshAfterTransition() {
    refresh();
    setTab("overview");
    requestAnimationFrame(() => overview.current?.focus());
  }

  const label = attempt
    ? displayAttempt(attempt)
    : t("cuttingDetails.rootingAttempt");
  const canEstablish = active && attempt.rooted_count !== 0;

  const attemptMenuActions: RecordActionItem[] = attempt
    ? [
        ...(editable && canEstablish
          ? [
              {
                id: "observe",
                label: t("cuttingDetails.logRootingObservation"),
                onSelect: () => {
                  setDialog({ type: "observe" });
                },
              },
            ]
          : []),
        ...(active
          ? [
              {
                id: "schedule",
                label: t("cuttingDetails.scheduleARootingCheck"),
                href: `#/schedule?target_kind=propagation_attempt&target_id=${id}&action=create`,
              },
            ]
          : []),
        ...(editable && attempt.operation_receipt_id
          ? [
              {
                id: "undo",
                label: t("cuttingDetails.undoStartingAttempt"),
                onSelect: () => {
                  if (attempt.operation_receipt_id)
                    setDialog({
                      type: "undo",
                      receipt: attempt.operation_receipt_id,
                    });
                },
              },
            ]
          : []),
      ]
    : [];

  const attemptActivityEntries: ActivityEntry[] = attempt
    ? [
        ...attempt.observations.map((obs) => ({
          id: `obs-${obs.id}`,
          sortDate: activitySortDate(obs.observed_on, enteredAt(attempt)),
          dateLabel: formatPartialDate(obs.observed_on ?? null),
          category: "observations" as const,
          typeLabel: obs.stage.replaceAll("_", " "),
          summary: `${obs.stage.replaceAll("_", " ")}${
            obs.rooted_count != null
              ? t("cuttingDetails.rootedCountRooted", {
                  rooted_count: String(obs.rooted_count),
                })
              : ""
          }`,
          notes: obs.notes,
        })),
        {
          id: `created-${attempt.id}`,
          sortDate: activitySortDate(attempt.started_on, enteredAt(attempt)),
          dateLabel: formatPartialDate(attempt.started_on ?? null),
          category: "status" as const,
          typeLabel: t("cuttingDetails.rootingAttempt"),
          summary: t("cuttingDetails.attemptRecorded"),
        },
      ]
    : [];

  return (
    <section
      aria-labelledby="cutting-attempt-title"
      className="workspace ui-page cuttings-record"
    >
      {data.state === "loading" && (
        <>
          <h1 id="cutting-attempt-title" className="sr-only">
            {t("cuttingDetails.rootingAttempt")}
          </h1>
          <DetailLoading
            eyebrow={t("cuttingDetails.rootingAttempt")}
            label={t("cuttingDetails.loadingRootingAttempt")}
            parents={[
              { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
            ]}
          />
        </>
      )}
      {data.state === "error" &&
        (isNotFound(data.error) ? (
          <RecordNotFound
            kind="propagation_attempt"
            directoryHref="#/cuttings"
            directoryLabel={t("cuttingDetails.cuttings")}
            titleId="cutting-attempt-title"
          />
        ) : (
          <>
            <h1 id="cutting-attempt-title">
              {t("cuttingDetails.rootingAttempt")}
            </h1>
            <ErrorState onRetry={retry}>{cuttingError(data.error)}</ErrorState>
          </>
        ))}
      {data.state === "ready" && data.failures && (
        <StaleNotice failures={data.failures} onRetry={retry} />
      )}
      {attempt && (
        <AttemptRecord
          attempt={attempt}
          id={id}
          label={label}
          offspringCount={
            summary.state === "ready" ? summary.value.offspring.length : null
          }
          tab={tab}
          setTab={setTab}
          primaryAction={
            canEstablish ? (
              <button
                className="button--primary"
                type="button"
                onClick={() => {
                  setDialog({ type: "establish" });
                }}
              >
                {t("cuttingDetails.establishPlantOrGroup")}
              </button>
            ) : editable ? (
              <button
                type="button"
                onClick={() => {
                  setDialog({ type: "observe" });
                }}
              >
                {t("cuttingDetails.logRootingObservation")}
              </button>
            ) : undefined
          }
          onEdit={
            editable
              ? (trigger) => {
                  editTriggerRef.current = trigger;
                  editDirtyRef.current = false;
                  setDialog({ type: "edit" });
                  editRoute.open(`#/cuttings/attempts/${id}?action=edit`);
                }
              : undefined
          }
          menuActions={attemptMenuActions}
        >
          {tab === "overview" && (
            <div
              id="panel-overview"
              role="tabpanel"
              aria-labelledby="tab-overview"
              className="detail-tab-panel record-overview-grid"
            >
              <div>
                <h2
                  id="rooting-overview"
                  ref={overview}
                  tabIndex={-1}
                  className="sr-only"
                >
                  {t("cuttingDetails.rootingOverview")}
                </h2>
                <FactsList
                  headingId="rooting-overview-details"
                  rows={[
                    {
                      id: "material-lot",
                      label: t("cuttingDetails.materialLot"),
                      value: (
                        <a
                          href={`#/cuttings/lots/${attempt.vegetative_lot_id}`}
                        >
                          {attempt.vegetative_lot.label ??
                            materialLabels[
                              attempt.vegetative_lot.material_type
                            ]}
                        </a>
                      ),
                    },
                    {
                      id: "rooting",
                      label: t("cuttingDetails.rooting"),
                      value: rootingLabel(attempt),
                    },
                    {
                      id: "started",
                      label: t("cuttingDetails.startedOn"),
                      value: `${formatPartialDate(attempt.started_on ?? null)} · ${countLabel(attempt.quantity)}`,
                    },
                    {
                      id: "ended",
                      label: t("cuttingDetails.endedOn"),
                      hidden: !attempt.ended_on,
                      value: attempt.ended_on
                        ? formatPartialDate(attempt.ended_on)
                        : null,
                    },
                    {
                      id: "substrate",
                      label: t("cuttingDetails.substrate"),
                      hidden: !attempt.substrate,
                      value: attempt.substrate,
                    },
                    {
                      id: "hormone",
                      label: t("cuttingDetails.hormoneTreatment"),
                      hidden: !attempt.hormone_treatment,
                      value: attempt.hormone_treatment,
                    },
                    {
                      id: "container",
                      label: t("cuttingDetails.container"),
                      hidden: !attempt.container,
                      value: attempt.container,
                    },
                    {
                      id: "environment",
                      label: t("cuttingDetails.environment"),
                      hidden: !attempt.environment,
                      value: attempt.environment,
                    },
                    {
                      id: "location",
                      label: t("cuttingDetails.location"),
                      value: attempt.location_id ? (
                        <a href={`#/locations/${attempt.location_id}`}>
                          {t("cuttingDetails.openRootingLocation")}
                        </a>
                      ) : (
                        <NotRecordedInline />
                      ),
                    },
                    {
                      id: "offspring",
                      label: t("cuttingDetails.offspring"),
                      hidden:
                        summary.state !== "ready" ||
                        summary.value.offspring.length === 0,
                      value:
                        summary.state === "ready" ? (
                          <a
                            href={`#/cuttings/attempts/${id}?tab=offspring`}
                            onClick={(event) => {
                              event.preventDefault();
                              setTab("offspring");
                            }}
                          >
                            {t("cuttingDetails.establishedOffspring", {
                              length: String(summary.value.offspring.length),
                            })}
                          </a>
                        ) : null,
                    },
                    {
                      id: "notes",
                      label: t("cuttingDetails.notes"),
                      value: attempt.notes ? (
                        <span className="preserve-lines">{attempt.notes}</span>
                      ) : (
                        <NotRecordedInline />
                      ),
                    },
                  ]}
                />
              </div>
              <ActivityTimeline
                headingId="attempt-overview-activity"
                entries={attemptActivityEntries}
                compact
                showFilters={false}
                planHref={`#/schedule?target_kind=propagation_attempt&target_id=${id}&action=create`}
                onViewAll={() => {
                  setTab("observations");
                }}
              />
            </div>
          )}
          {tab === "observations" && (
            <div
              id="panel-observations"
              role="tabpanel"
              aria-labelledby="tab-observations"
              className="detail-tab-panel"
            >
              <section aria-labelledby="rooting-timeline">
                <h2 id="rooting-timeline" className="sr-only">
                  {t("cuttingDetails.rootingObservations")}
                </h2>
                <RecordTable
                  summary={t("cuttingDetails.rootingRecorded", {
                    length: attempt.observations.length,
                  })}
                  emptyMessage={t(
                    "cuttingDetails.noRootingObservationsRecorded",
                  )}
                  rows={attempt.observations}
                  columns={[
                    {
                      id: "date",
                      header: t("cuttingDetails.observedOn"),
                      render: (item) =>
                        formatPartialDate(item.observed_on ?? null),
                    },
                    {
                      id: "stage",
                      header: t("cuttingDetails.stage"),
                      render: (item) => (
                        <strong>{item.stage.replaceAll("_", " ")}</strong>
                      ),
                    },
                    {
                      id: "rooted",
                      header: t("cuttingDetails.rooted"),
                      render: (item) =>
                        item.rooted_count != null
                          ? String(item.rooted_count)
                          : "—",
                    },
                    {
                      id: "notes",
                      header: t("cuttingDetails.notes"),
                      render: (item) => item.notes ?? "—",
                    },
                  ]}
                  rowActions={
                    editable
                      ? [
                          {
                            id: "correct",
                            label: t("cuttingDetails.correctObservation"),
                            onSelect: (item) => {
                              setDialog({ type: "observe", observation: item });
                            },
                          },
                        ]
                      : undefined
                  }
                />
              </section>
            </div>
          )}
          {tab === "offspring" && (
            <div
              id="panel-offspring"
              role="tabpanel"
              aria-labelledby="tab-offspring"
              className="detail-tab-panel"
            >
              <section aria-labelledby="rooting-offspring">
                <h2 id="rooting-offspring" className="sr-only">
                  {t("cuttingDetails.establishedOffspringPlain")}
                </h2>
                {summary.state === "loading" && (
                  <LoadingState>
                    {t("cuttingDetails.loadingOffspring")}
                  </LoadingState>
                )}
                {summary.state === "error" && (
                  <ErrorState onRetry={retrySummary}>
                    {t("cuttingDetails.couldNotLoadOffspring")}
                  </ErrorState>
                )}
                {summary.state === "ready" && (
                  <RecordTable
                    summary={t("cuttingDetails.establishedOffspring", {
                      length: String(summary.value.offspring.length),
                    })}
                    emptyMessage={t("cuttingDetails.noEstablishedOffspring")}
                    rows={summary.value.offspring}
                    getStatus={(item) => item.lifecycle}
                    columns={[
                      {
                        id: "name",
                        header: t("cuttingDetails.establishedSpecimen"),
                        render: (item) => (
                          <a
                            href={`#/${item.kind === "plant" ? "plants" : "plant-groups"}/${item.id}`}
                          >
                            {item.label ??
                              (item.kind === "plant"
                                ? t("cuttingDetails.plant")
                                : t("cuttingDetails.plantGroup"))}
                          </a>
                        ),
                      },
                      {
                        id: "kind",
                        header: t("cuttingDetails.result"),
                        render: (item) =>
                          item.kind === "plant"
                            ? t("cuttingDetails.plant")
                            : t("cuttingDetails.plantGroup"),
                      },
                      {
                        id: "status",
                        header: t("cuttingDetails.status"),
                        render: (item) => (
                          <LifecycleStatus state={item.lifecycle}>
                            {lifecycleLabel(item.lifecycle)}
                          </LifecycleStatus>
                        ),
                      },
                    ]}
                    rowActions={[
                      {
                        id: "undo",
                        label: t("cuttingDetails.undoEstablishment"),
                        hidden: (item) =>
                          item.lifecycle === "reversed" ||
                          !item.operation_receipt_id,
                        onSelect: (item) => {
                          if (item.operation_receipt_id)
                            setDialog({
                              type: "undo",
                              receipt: item.operation_receipt_id,
                            });
                        },
                      },
                    ]}
                  />
                )}
              </section>
            </div>
          )}
        </AttemptRecord>
      )}
      {attempt && (
        <>
          {dialog?.type === "edit" && editable && (
            <AttemptEditDialog
              attempt={attempt}
              token={token}
              returnFocusTo={editTriggerRef}
              onDirtyChange={(dirty) => {
                editDirtyRef.current = dirty;
              }}
              onBusyChange={(busy) => {
                editBusyRef.current = busy;
              }}
              close={() => {
                editRoute.close();
              }}
              onSavedClose={() => {
                editRoute.close(true);
              }}
              refresh={refresh}
            />
          )}
          {unsavedGuard.dialog}
          {dialog?.type === "observe" && (
            <ObservationDialog
              attempt={attempt}
              observation={dialog.observation}
              token={token}
              close={close}
              refresh={refresh}
            />
          )}
          {dialog?.type === "establish" && (
            <EstablishDialog
              attempt={attempt}
              token={token}
              close={close}
              refresh={refreshAfterTransition}
            />
          )}
          {dialog?.type === "undo" && (
            <UndoDialog
              receipt={dialog.receipt}
              token={token}
              close={close}
              refresh={refreshAfterTransition}
            />
          )}
        </>
      )}
    </section>
  );
}
