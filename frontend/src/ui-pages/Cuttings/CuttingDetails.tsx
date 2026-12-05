import { useEffect, useRef, useState, type ReactNode } from "react";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/context";
import { MaterialDeleteDialog } from "../../components/MaterialDeleteDialog";
import {
  Breadcrumbs,
  DetailHeader,
  DetailPage,
  DetailTabs,
  RecordChildCard,
  RecordDescendants,
  RecordOverview,
  SpecimenLabel,
  SpecimenPlate,
} from "../../components/CollectionUI";
import { RecordAlmanac } from "../../timeline/RecordAlmanac";
import {
  AcquisitionFact,
  LinkedAcquisition,
} from "../../acquisitions/LinkedAcquisition";
import { answerForSource } from "../../acquisitions/provenance";
import { setRecordRoute } from "../../components/recordNavigation";
import {
  FormActions,
  FormSection,
  OverflowMenu,
} from "../../components/ReferenceUI";
import { TaskDialog } from "../../components/TaskDialog";
import {
  EmptyState,
  ErrorState,
  LifecycleStatus,
  LoadingState,
  Page,
} from "../../components/WorkspaceUI";
import { LineageStrip } from "../../lineage/LineageStrip";
import { IdentificationCard } from "../../identifications/IdentificationCard";
import { ReidentifyDialog } from "../../identifications/ReidentifyDialog";
import type { LocationResponse } from "../../locations/api";
import { ReadOnlyLocationField } from "../../move/LocationField";
import { MoveDialog } from "../../move/MoveDialog";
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
  deleteVegetativeLot,
  lots,
  materialLabels,
  rootingLabel,
  useSaveCutting,
  sourceLabels,
  useCuttingData,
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
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
const t = getT(cuttingsCatalog);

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

function CuttingPlate({
  photos,
  label,
  lot,
  photosHref,
  onAddPhoto,
}: {
  photos: ReturnType<typeof useCuttingPhotos>;
  label: string;
  lot: Lot;
  photosHref: string;
  onAddPhoto: () => void;
}) {
  return (
    <SpecimenPlate addPhoto={{ href: photosHref, onSelect: onAddPhoto }}>
      <RecordVisual
        photo={photos.own}
        fallbackPhotos={photos.inherited}
        showSource
        kind="cutting"
        label={label}
        identity={{ id: lot.botanical_identity_id, display_label: label }}
      />
    </SpecimenPlate>
  );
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

/** Pages within a cutting record, kept in the route and synced on later route changes. */
function readRouteTab<T extends string>(tabs: readonly T[]): T {
  const param = new URLSearchParams(
    window.location.hash.split("?", 2)[1] ?? "",
  ).get("tab");
  return tabs.find((item) => item === param) ?? tabs[0];
}

function useRecordTab<T extends string>(base: string, tabs: readonly T[]) {
  const routeTab = readRouteTab(tabs);
  const routeKey = `${base}:${routeTab}`;
  const [tab, setTab] = useState<T>(routeTab);
  const [lastRouteKey, setLastRouteKey] = useState(routeKey);
  if (lastRouteKey !== routeKey) {
    setLastRouteKey(routeKey);
    setTab(routeTab);
  }
  useEffect(() => {
    const sync = () => {
      const next = readRouteTab(tabs);
      setLastRouteKey(`${base}:${next}`);
      setTab(next);
    };
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [base, tabs]);
  function select(next: T) {
    setTab(next);
    setLastRouteKey(`${base}:${next}`);
    window.history.replaceState(
      window.history.state,
      "",
      `${base}${next === tabs[0] ? "" : `?tab=${next}`}`,
    );
  }
  return [tab, select] as const;
}

function PlanLink({ kind, id }: { kind: DetailTarget; id: string }) {
  return (
    <a
      className="button-link button--secondary"
      href={`#/schedule?target_kind=${kind}&target_id=${id}&action=create`}
    >
      {t("cuttingDetails.scheduleARootingCheck")}
    </a>
  );
}

function displayAttempt(attempt: Attempt) {
  return (
    attempt.label ?? attempt.substrate ?? t("cuttingDetails.rootingAttempt")
  );
}

function LotFacts({ lot }: { lot: Lot }) {
  return (
    <dl className="record-facts">
      <div>
        <dt>{t("cuttingDetails.source")}</dt>
        <dd>
          {answerForSource(lot.source_kind, lot.acquisition) === "wild"
            ? t("cuttingDetails.collectedInTheWild")
            : sourceLabels[lot.source_kind]}
          {lot.source_detail ? ` · ${lot.source_detail}` : ""}
        </dd>
      </div>
      <div>
        <dt>{t("cuttingDetails.initialQuantity")}</dt>
        <dd>{countLabel(lot.initial_quantity)}</dd>
      </div>
      <div>
        <dt>{t("cuttingDetails.acquisition")}</dt>
        <dd>
          <AcquisitionFact acquisition={lot.acquisition} />
        </dd>
      </div>
      {lot.supplier_id && (
        <div>
          <dt>{t("cuttingDetails.supplier")}</dt>
          <dd>
            <a href={`#/suppliers/${lot.supplier_id}`}>
              {t("cuttingDetails.openSupplier")}
            </a>
          </dd>
        </div>
      )}
      {lot.order_id && (
        <div>
          <dt>{t("cuttingDetails.purchaseOrder")}</dt>
          <dd>
            <a href={`#/orders/${lot.order_id}`}>
              {t("cuttingDetails.openPurchaseOrder")}
            </a>
          </dd>
        </div>
      )}
      {lot.material_provenance_place_id && (
        <div>
          <dt>{t("cuttingDetails.geographicPlace")}</dt>
          <dd>
            <a href={`#/geography?place=${lot.material_provenance_place_id}`}>
              {t("cuttingDetails.openGeographicPlace")}
            </a>
          </dd>
        </div>
      )}
      {lot.provenance_site_id && (
        <div>
          <dt>{t("cuttingDetails.provenance")}</dt>
          <dd>
            <a href={`#/geography/${lot.provenance_site_id}`}>
              {t("cuttingDetails.openCollectionSite")}
            </a>
          </dd>
        </div>
      )}
      {lot.notes && (
        <div>
          <dt>{t("cuttingDetails.notes")}</dt>
          <dd>{lot.notes}</dd>
        </div>
      )}
    </dl>
  );
}

function IdentityLink({
  id,
  qualifier,
}: {
  id: string;
  qualifier?: IdentificationQualifier;
}) {
  const [data] = useCuttingData<Schema["BotanicalIdentityResponse"]>(
    `/api/v1/botanical-identities/${id}`,
  );
  return (
    <a href={`#/identities/${id}`}>
      {data.state === "ready" && data.value.display_label
        ? formatQualifiedName(data.value.display_label, qualifier)
        : t("cuttingDetails.openBotanicalIdentity")}
    </a>
  );
}

/** Drops ?action=edit once the dialog closes, so a reload does not reopen it. */
function clearEditRequest() {
  if (!editRequested()) return;
  const [path, query = ""] = window.location.hash.split("?", 2);
  const params = new URLSearchParams(query);
  params.delete("action");
  const next = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}${path}${next ? `?${next}` : ""}`,
  );
}

function editRequested() {
  return (
    new URLSearchParams(window.location.hash.split("?", 2)[1] ?? "").get(
      "action",
    ) === "edit"
  );
}

export function LotPage({ id, token }: { id: string; token: string }) {
  const { capability } = useAuth();
  const [data, retry] = useCuttingData<LotDetail>(`${lots}/${id}`, true);
  // Directory rows open Edit through ?action=edit, like the other collection directories.
  const [dialog, setDialog] = useState<
    "start" | "edit" | "reidentify" | "move" | "delete" | undefined
  >(editRequested() ? "edit" : undefined);
  const [identificationVersion, setIdentificationVersion] = useState(0);
  const lot = data.state === "ready" ? data.value : undefined;
  return (
    <Page titleId="cutting-lot-title" className="cuttings-record">
      {data.state === "loading" && (
        <>
          <h2 id="cutting-lot-title" className="sr-only">
            {t("cuttingDetails.vegetativeLot")}
          </h2>
          <LoadingState>
            {t("cuttingDetails.loadingVegetativeLot")}
          </LoadingState>
        </>
      )}
      {data.state === "error" && (
        <>
          <h2 id="cutting-lot-title">{t("cuttingDetails.vegetativeLot")}</h2>
          <ErrorState onRetry={retry}>{cuttingError(data.error)}</ErrorState>
        </>
      )}
      {lot && (
        <LotRecord
          lot={lot}
          id={id}
          identificationVersion={identificationVersion}
          onEdit={() => {
            setDialog("edit");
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
          lifecycle={lot.lifecycle}
          token={token}
          onReidentify={() => {
            clearEditRequest();
            setDialog("reidentify");
          }}
          onMove={() => {
            clearEditRequest();
            setDialog("move");
          }}
          close={() => {
            clearEditRequest();
            setDialog(undefined);
          }}
          refresh={retry}
        />
      )}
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
      {lot && dialog === "move" && lot.lifecycle === "active" && (
        <MoveDialog
          targets={[{ kind: "vegetative_lot", id: lot.id }]}
          onDone={(result) => {
            setDialog(undefined);
            if (result) retry();
          }}
        />
      )}
      {lot && dialog === "start" && (
        <StartDialog
          lot={lot}
          token={token}
          close={() => {
            setDialog(undefined);
          }}
        />
      )}
    </Page>
  );
}

const lotTabs = ["overview", "attempts", "photos", "lineage"] as const;

function LotRecord({
  lot,
  id,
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
  identificationVersion: number;
  onEdit: () => void;
  onStart: () => void;
  onReidentify: () => void;
  onMove: () => void;
  onDelete?: () => void;
  onIdentificationChanged: () => void;
}) {
  const [tab, setTab] = useRecordTab(`#/cuttings/lots/${id}`, lotTabs);
  const label = lot.label ?? t("cuttingDetails.unlabelledVegetativeLot");
  const photos = useCuttingPhotos("vegetative_lot", id, lot);
  const photoCount = usePhotoCount("vegetative_lot", id, tab);
  return (
    <DetailPage as="div" className="cutting-detail">
      <Breadcrumbs
        items={[
          { label: t("cuttingDetails.collection"), href: "#/dashboard" },
          { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
          { label },
        ]}
      />
      <DetailHeader
        headingLevel={2}
        titleId="cutting-lot-title"
        eyebrow={t("cuttingDetails.vegetativeLot")}
        title={label}
        keyFacts={[
          {
            label: t("cuttingDetails.taken"),
            value: countLabel(lot.initial_quantity),
          },
          {
            label: t("cuttingDetails.remaining"),
            value: countLabel(lot.quantity),
          },
          {
            label: t("cuttingDetails.rootingAttemptsCount", {
              count: lot.attempts.length,
            }),
            value: String(lot.attempts.length),
          },
        ]}
        plate={
          <CuttingPlate
            photos={photos}
            label={label}
            lot={lot}
            photosHref={`#/cuttings/lots/${id}?tab=photos`}
            onAddPhoto={() => {
              setTab("photos");
            }}
          />
        }
        label={
          <SpecimenLabel
            kind={t("cuttingDetails.cuttings")}
            name={t("cuttingDetails.currentMaterial")}
            rows={[
              {
                label: t("cuttingDetails.remainingCapitalized"),
                value: countLabel(lot.quantity),
                emphasis: true,
              },
              {
                label: t("cuttingDetails.material"),
                value: materialLabels[lot.material_type],
              },
              {
                label: t("cuttingDetails.takenOn"),
                value: formatPartialDate(lot.taken_on ?? null),
              },
              {
                label: t("cuttingDetails.location"),
                wide: true,
                value: lot.location_id ? (
                  <a href={`#/locations/${lot.location_id}`}>
                    {t("cuttingDetails.openHoldingLocation")}
                  </a>
                ) : (
                  t("cuttingDetails.notRecorded")
                ),
              },
            ]}
          />
        }
        secondary={
          <IdentityLink
            id={lot.botanical_identity_id}
            qualifier={lot.identification_qualifier}
          />
        }
        status={
          <LifecycleStatus state={lot.lifecycle}>
            {lifecycleLabel(lot.lifecycle)}
          </LifecycleStatus>
        }
        lineage={
          <LineageStrip
            key={lot.updated_at}
            kind="vegetative-lots"
            id={id}
            current={t("cuttingDetails.thisVegetativeLot")}
            currentKind="vegetative_lot"
            fullHref={`#/cuttings/lots/${id}?tab=lineage`}
            onLineageTab={tab === "lineage"}
            onFull={(event) => {
              event.preventDefault();
              setTab("lineage");
            }}
          />
        }
        primaryActions={
          lot.lifecycle === "active" ? (
            <button type="button" onClick={onStart}>
              {t("cuttingDetails.startRootingAttempt")}
            </button>
          ) : undefined
        }
        secondaryActions={
          lot.lifecycle !== "reversed" ? (
            <>
              {lot.lifecycle === "active" && (
                <button
                  type="button"
                  className="button--secondary"
                  onClick={onMove}
                >
                  {t("cuttingDetails.move")}
                </button>
              )}
              <button
                type="button"
                className="button--secondary"
                onClick={onReidentify}
              >
                {t("cuttingDetails.reIdentify")}
              </button>
            </>
          ) : undefined
        }
        editLabel={t("cuttingDetails.editVegetativeLot")}
        onEdit={lot.lifecycle !== "reversed" ? onEdit : undefined}
        overflow={
          lot.lifecycle === "active" || onDelete ? (
            <OverflowMenu
              ariaLabel={t("cuttingDetails.moreVegetativeLotActions")}
            >
              {lot.lifecycle === "active" && (
                <PlanLink kind="vegetative_lot" id={id} />
              )}
              {onDelete && (
                <>
                  {lot.lifecycle === "active" && (
                    <hr className="overflow-separator" />
                  )}
                  <button
                    type="button"
                    className="button--danger"
                    onClick={onDelete}
                  >
                    {t("cuttingDetails.deletePermanently")}
                  </button>
                </>
              )}
            </OverflowMenu>
          ) : undefined
        }
      />
      <DetailTabs
        tabs={[
          { id: "overview", label: t("cuttingDetails.overview") },
          {
            id: "attempts",
            label: t("cuttingDetails.rootingAttempts"),
            count: lot.attempts.length,
          },
          {
            id: "photos",
            label: t("cuttingDetails.photos"),
            count: photoCount,
          },
          { id: "lineage", label: t("cuttingDetails.lineage") },
        ]}
        selected={tab}
        onSelect={setTab}
      />
      {tab === "overview" && (
        <div
          id="panel-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
          className="detail-tab-panel"
        >
          <RecordOverview
            facts={
              <>
                <IdentificationCard
                  kind="vegetative_lot"
                  recordId={id}
                  recordLabel={label}
                  currentIdentityId={lot.botanical_identity_id}
                  refreshKey={`${lot.updated_at}:${String(identificationVersion)}`}
                  onRequestReidentify={
                    lot.lifecycle !== "reversed" ? onReidentify : undefined
                  }
                  onChanged={onIdentificationChanged}
                />
                <MoveHistoryCard
                  kind="vegetative_lot"
                  recordId={id}
                  refreshKey={lot.updated_at}
                  onRequestMove={
                    lot.lifecycle === "active" ? onMove : undefined
                  }
                />
                <section aria-labelledby="cutting-lot-facts">
                  <h3 id="cutting-lot-facts">
                    {t("cuttingDetails.materialAndSource")}
                  </h3>
                  <LotFacts lot={lot} />
                </section>
                <RecordDescendants
                  headingId="cutting-lot-descendants"
                  items={[
                    {
                      label: t("cuttingDetails.countRootingAttemptsCount", {
                        count: lot.attempts.length,
                      }),
                      href: `#/cuttings/lots/${id}?tab=attempts`,
                      onClick: (event) => {
                        event.preventDefault();
                        setTab("attempts");
                      },
                    },
                  ]}
                  lineageHref={`#/cuttings/lots/${id}?tab=lineage`}
                  onOpenLineage={(event) => {
                    event.preventDefault();
                    setTab("lineage");
                  }}
                />
              </>
            }
            almanac={
              <RecordAlmanac
                kind="vegetative_lot"
                id={id}
                current={lot.lifecycle === "active"}
                recordedElsewhere={
                  <>
                    {lot.attempts.length > 0
                      ? t("cuttingDetails.rootingAttemptsRecorded", {
                          count: lot.attempts.length,
                        })
                      : t("cuttingDetails.noRootingAttemptsRecordedYet")}
                    <a
                      href={`#/cuttings/lots/${id}?tab=attempts`}
                      onClick={(event) => {
                        event.preventDefault();
                        setTab("attempts");
                      }}
                    >
                      {t("cuttingDetails.openRootingAttempts")}
                    </a>
                  </>
                }
              />
            }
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
            <h3 id="cutting-lot-attempts">
              {t("cuttingDetails.rootingAttempts")}
            </h3>
            {lot.attempts.length ? (
              <div className="record-child-grid">
                {lot.attempts.map((attempt) => (
                  <RecordChildCard
                    key={attempt.id}
                    kind="Rooting attempt"
                    href={`#/cuttings/attempts/${attempt.id}`}
                    title={displayAttempt(attempt)}
                    status={attempt.lifecycle}
                    statusLabel={lifecycleLabel(attempt.lifecycle)}
                    meta={<p>{rootingLabel(attempt)}</p>}
                  />
                ))}
              </div>
            ) : (
              <EmptyState>
                {t("cuttingDetails.noAttemptsHaveBeenStarted")}
              </EmptyState>
            )}
          </section>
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
    </DetailPage>
  );
}

function SaveDialog({
  title,
  label,
  onSave,
  close,
  children,
}: {
  title: string;
  label: string;
  onSave: () => Promise<void>;
  close: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  function dismiss() {
    if (
      !busy &&
      (!dirty || window.confirm(t("cuttingDetails.discardUnsavedChanges")))
    )
      close();
  }
  return (
    <TaskDialog title={title} onClose={dismiss}>
      <h3>{title}</h3>
      <form
        onChange={() => {
          setDirty(true);
        }}
        onKeyDownCapture={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof Element &&
            event.target.matches('input[role="combobox"][aria-expanded="true"]')
          )
            setDirty(true);
        }}
        onClickCapture={(event) => {
          if (
            event.target instanceof Element &&
            event.target.closest("[role='option']")
          )
            setDirty(true);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          void onSave()
            .then(close, (reason: unknown) => {
              setError(cuttingError(reason));
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <FormActions>
          <button
            type="button"
            className="button--secondary"
            onClick={dismiss}
            disabled={busy}
          >
            {t("cuttingDetails.cancel")}
          </button>
          <button type="submit" disabled={busy}>
            {busy ? t("cuttingDetails.saving") : label}
          </button>
        </FormActions>
        <fieldset disabled={busy} className="form-section">
          {children}
        </fieldset>
        {error && (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        )}
      </form>
    </TaskDialog>
  );
}

function LotEditDialog({
  lot,
  lifecycle,
  token,
  onReidentify,
  onMove,
  close,
  refresh,
}: {
  lot: Lot;
  lifecycle: Schema["VegetativeLotUpdate"]["lifecycle"];
  token: string;
  onReidentify: () => void;
  onMove: () => void;
  close: () => void;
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
      close={close}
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
          acquisition={lot.acquisition}
          onChanged={refresh}
        />
        <Choice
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
          label={t("cuttingDetails.confirmedRemainingQuantity")}
          value={remainder}
          onChange={setRemainder}
        />
      )}
      <FormSection title={t("cuttingDetails.rootingSetup")}>
        <AttemptSetupFields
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
      <FormSection title={t("cuttingDetails.rootingCheck")}>
        <Choice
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
          label={t("cuttingDetails.observedOn")}
          value={values.observed_on ?? null}
          disabled={false}
          onChange={(observed_on) => {
            setValues({ ...values, observed_on });
          }}
        />
        <CountField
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
      <FormSection title={t("cuttingDetails.establishedSpecimen")}>
        <Choice
          label={t("cuttingDetails.result")}
          value={kind}
          items={[
            { id: "plant", label: t("cuttingDetails.individualPlant") },
            { id: "plant_group", label: t("cuttingDetails.plantGroup") },
          ]}
          onChange={setKind}
        />
        <TextField
          label={t("cuttingDetails.label")}
          value={values.label}
          onChange={(label) => {
            setValues({ ...values, label });
          }}
        />
        {kind === "plant_group" && (
          <QuantityField
            label={t("cuttingDetails.groupQuantity")}
            value={values.quantity}
            onChange={(quantity) => {
              setValues({ ...values, quantity });
            }}
          />
        )}
        <PartialDateField
          id="cutting-established"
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
  close,
  refresh,
}: {
  attempt: AttemptDetail;
  token: string;
  close: () => void;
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
      close={close}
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
      <FormSection title={t("cuttingDetails.outcome")}>
        <Choice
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
          label={t("cuttingDetails.rootedCount")}
          value={rooted}
          onChange={setRooted}
        />
        <PartialDateField
          id="cutting-ended"
          label={t("cuttingDetails.endedOn")}
          value={ended}
          disabled={false}
          onChange={setEnded}
        />
      </FormSection>
      <FormSection title={t("cuttingDetails.rootingSetup")}>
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

function AttemptRecord({
  attempt,
  id,
  label,
  tab,
  setTab,
  primaryActions,
  secondaryActions,
  onEdit,
  overflow,
  offspringCount = null,
  children,
}: {
  attempt: AttemptDetail;
  id: string;
  label: string;
  tab: AttemptTab;
  setTab: (tab: AttemptTab) => void;
  primaryActions?: ReactNode;
  secondaryActions?: ReactNode;
  onEdit?: () => void;
  overflow?: ReactNode;
  /** Established offspring, once the attempt summary has loaded. */
  offspringCount?: number | null;
  children: ReactNode;
}) {
  const lot = attempt.vegetative_lot;
  const photos = useCuttingPhotos("propagation_attempt", id, lot);
  const photoCount = usePhotoCount("propagation_attempt", id, tab);
  return (
    <DetailPage as="div" className="cutting-detail">
      <Breadcrumbs
        items={[
          { label: t("cuttingDetails.collection"), href: "#/dashboard" },
          { label: t("cuttingDetails.cuttings"), href: "#/cuttings" },
          { label },
        ]}
      />
      <DetailHeader
        headingLevel={2}
        titleId="cutting-attempt-title"
        eyebrow={t("cuttingDetails.rootingAttempt")}
        title={label}
        keyFacts={[
          {
            label: t("cuttingDetails.struck"),
            value: countLabel(attempt.quantity),
          },
          {
            label: t("cuttingDetails.rootedLowercase"),
            value:
              attempt.rooted_count == null
                ? t("cuttingDetails.notRecorded")
                : String(attempt.rooted_count),
          },
          {
            label: t("cuttingDetails.established"),
            value: offspringCount === null ? "…" : String(offspringCount),
          },
        ]}
        plate={
          <CuttingPlate
            photos={photos}
            label={label}
            lot={lot}
            photosHref={`#/cuttings/attempts/${id}?tab=photos`}
            onAddPhoto={() => {
              setTab("photos");
            }}
          />
        }
        label={
          <SpecimenLabel
            kind={t("cuttingDetails.rootingAttempt")}
            name={t("cuttingDetails.currentRootingState")}
            rows={[
              {
                label: t("cuttingDetails.rooting"),
                value: rootingLabel(attempt),
                emphasis: true,
              },
              {
                label: t("cuttingDetails.startedWith"),
                value: countLabel(attempt.quantity),
              },
              {
                label: t("cuttingDetails.startedOn"),
                value: formatPartialDate(attempt.started_on ?? null),
              },
              {
                label: t("cuttingDetails.materialLot"),
                wide: true,
                value: (
                  <a href={`#/cuttings/lots/${attempt.vegetative_lot_id}`}>
                    {lot.label ?? materialLabels[lot.material_type]}
                  </a>
                ),
              },
            ]}
          />
        }
        secondary={
          <IdentityLink
            id={lot.botanical_identity_id}
            qualifier={lot.identification_qualifier}
          />
        }
        status={
          <LifecycleStatus state={attempt.lifecycle}>
            {lifecycleLabel(attempt.lifecycle)}
          </LifecycleStatus>
        }
        lineage={
          <LineageStrip
            key={attempt.updated_at}
            kind="propagation-attempts"
            id={id}
            current={t("cuttingDetails.thisRootingAttempt")}
            currentKind="propagation_attempt"
            fullHref={`#/cuttings/attempts/${id}?tab=lineage`}
            onLineageTab={tab === "lineage"}
            onFull={(event) => {
              event.preventDefault();
              setTab("lineage");
            }}
          />
        }
        primaryActions={primaryActions}
        secondaryActions={secondaryActions}
        editLabel={t("cuttingDetails.editAttempt")}
        onEdit={onEdit}
        overflow={overflow}
      />
      <DetailTabs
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
        selected={tab}
        onSelect={setTab}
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
    </DetailPage>
  );
}

export function AttemptPage({ id, token }: { id: string; token: string }) {
  const [data, retry] = useCuttingData<AttemptDetail>(
    `${attempts}/${id}`,
    true,
  );
  const [summary, retrySummary] = useCuttingData<AttemptSummary>(
    `${attempts}/${id}/propagation-summary`,
  );
  const [dialog, setDialog] = useState<DialogMode | undefined>(
    editRequested() ? { type: "edit" } : undefined,
  );
  const overview = useRef<HTMLHeadingElement>(null);
  const [tab, setTab] = useRecordTab(`#/cuttings/attempts/${id}`, attemptTabs);
  const attempt = data.state === "ready" ? data.value : undefined;
  const editable = attempt && attempt.lifecycle !== "reversed";
  const active = attempt?.lifecycle === "active";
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
  return (
    <Page titleId="cutting-attempt-title" className="cuttings-record">
      {data.state === "loading" && (
        <>
          <h2 id="cutting-attempt-title" className="sr-only">
            {t("cuttingDetails.rootingAttempt")}
          </h2>
          <LoadingState>
            {t("cuttingDetails.loadingRootingAttempt")}
          </LoadingState>
        </>
      )}
      {data.state === "error" && (
        <>
          <h2 id="cutting-attempt-title">
            {t("cuttingDetails.rootingAttempt")}
          </h2>
          <ErrorState onRetry={retry}>{cuttingError(data.error)}</ErrorState>
        </>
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
          primaryActions={
            active && attempt.rooted_count !== 0 ? (
              <button
                type="button"
                onClick={() => {
                  setDialog({ type: "establish" });
                }}
              >
                {t("cuttingDetails.establishPlantOrGroup")}
              </button>
            ) : undefined
          }
          secondaryActions={
            editable ? (
              <button
                type="button"
                className="button--secondary"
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
              ? () => {
                  setDialog({ type: "edit" });
                }
              : undefined
          }
          overflow={
            active ? (
              <OverflowMenu
                ariaLabel={t("cuttingDetails.moreRootingAttemptActions")}
              >
                <PlanLink kind="propagation_attempt" id={id} />
              </OverflowMenu>
            ) : undefined
          }
        >
          {tab === "overview" && (
            <div
              id="panel-overview"
              role="tabpanel"
              aria-labelledby="tab-overview"
              className="detail-tab-panel"
            >
              <RecordOverview
                facts={
                  <>
                    <section aria-labelledby="rooting-overview">
                      <h3 id="rooting-overview" ref={overview} tabIndex={-1}>
                        {t("cuttingDetails.rootingOverview")}
                      </h3>
                      <dl className="record-facts">
                        {attempt.ended_on && (
                          <div>
                            <dt>{t("cuttingDetails.endedOn")}</dt>
                            <dd>{formatPartialDate(attempt.ended_on)}</dd>
                          </div>
                        )}
                        {attempt.substrate && (
                          <div>
                            <dt>{t("cuttingDetails.substrate")}</dt>
                            <dd>{attempt.substrate}</dd>
                          </div>
                        )}
                        {attempt.hormone_treatment && (
                          <div>
                            <dt>{t("cuttingDetails.hormoneTreatment")}</dt>
                            <dd>{attempt.hormone_treatment}</dd>
                          </div>
                        )}
                        {attempt.container && (
                          <div>
                            <dt>{t("cuttingDetails.container")}</dt>
                            <dd>{attempt.container}</dd>
                          </div>
                        )}
                        {attempt.environment && (
                          <div>
                            <dt>{t("cuttingDetails.environment")}</dt>
                            <dd>{attempt.environment}</dd>
                          </div>
                        )}
                        {attempt.location_id && (
                          <div>
                            <dt>{t("cuttingDetails.location")}</dt>
                            <dd>
                              <a href={`#/locations/${attempt.location_id}`}>
                                {t("cuttingDetails.openRootingLocation")}
                              </a>
                            </dd>
                          </div>
                        )}
                        {attempt.notes && (
                          <div>
                            <dt>{t("cuttingDetails.notes")}</dt>
                            <dd>{attempt.notes}</dd>
                          </div>
                        )}
                      </dl>
                      {editable && attempt.operation_receipt_id && (
                        <p>
                          <button
                            type="button"
                            className="button--secondary"
                            onClick={() => {
                              if (attempt.operation_receipt_id)
                                setDialog({
                                  type: "undo",
                                  receipt: attempt.operation_receipt_id,
                                });
                            }}
                          >
                            {t("cuttingDetails.undoStartingAttempt")}
                          </button>
                        </p>
                      )}
                    </section>
                    <RecordDescendants
                      headingId="rooting-descendants"
                      loading={summary.state === "loading"}
                      error={summary.state === "error"}
                      items={
                        summary.state === "ready"
                          ? [
                              {
                                label: t(
                                  "cuttingDetails.establishedOffspring",
                                  {
                                    length: String(
                                      summary.value.offspring.length,
                                    ),
                                  },
                                ),
                                href: `#/cuttings/attempts/${id}?tab=offspring`,
                                onClick: (event) => {
                                  event.preventDefault();
                                  setTab("offspring");
                                },
                              },
                            ]
                          : []
                      }
                      lineageHref={`#/cuttings/attempts/${id}?tab=lineage`}
                      onOpenLineage={(event) => {
                        event.preventDefault();
                        setTab("lineage");
                      }}
                    />
                  </>
                }
                almanac={
                  <RecordAlmanac
                    kind="propagation_attempt"
                    id={id}
                    current={active}
                    recordedElsewhere={
                      <>
                        {attempt.observations.length > 0
                          ? t("cuttingDetails.rootingRecorded", {
                              length: String(attempt.observations.length),
                              value: t("cuttingDetails.observationsCount", {
                                count: attempt.observations.length,
                              }),
                            })
                          : t(
                              "cuttingDetails.noRootingObservationsRecordedYet",
                            )}
                        <a
                          href={`#/cuttings/attempts/${id}?tab=observations`}
                          onClick={(event) => {
                            event.preventDefault();
                            setTab("observations");
                          }}
                        >
                          {t("cuttingDetails.openObservations")}
                        </a>
                      </>
                    }
                  />
                }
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
                <h3 id="rooting-timeline">
                  {t("cuttingDetails.rootingObservations")}
                </h3>
                {attempt.observations.length ? (
                  <ol className="lineage-list">
                    {attempt.observations.map((item) => (
                      <li key={item.id}>
                        <strong>{item.stage.replaceAll("_", " ")}</strong>
                        {" · "}
                        {formatPartialDate(item.observed_on ?? null)}
                        {item.rooted_count != null &&
                          t("cuttingDetails.rootedCountRooted", {
                            rooted_count: String(item.rooted_count),
                          })}
                        {item.notes && <p>{item.notes}</p>}
                        {editable && (
                          <button
                            type="button"
                            className="button--quiet"
                            onClick={() => {
                              setDialog({ type: "observe", observation: item });
                            }}
                          >
                            {t("cuttingDetails.correctObservation")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <EmptyState>
                    {t("cuttingDetails.noRootingObservationsRecorded")}
                  </EmptyState>
                )}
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
                <h3 id="rooting-offspring">
                  {t("cuttingDetails.establishedOffspringPlain")}
                </h3>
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
                {summary.state === "ready" &&
                  (summary.value.offspring.length ? (
                    <div className="record-child-grid">
                      {summary.value.offspring.map((item) => (
                        <RecordChildCard
                          key={item.id}
                          kind={
                            item.kind === "plant"
                              ? t("cuttingDetails.plant")
                              : t("cuttingDetails.plantGroup")
                          }
                          href={`#/${item.kind === "plant" ? "plants" : "plant-groups"}/${item.id}`}
                          title={
                            item.label ??
                            (item.kind === "plant"
                              ? t("cuttingDetails.plant")
                              : t("cuttingDetails.plantGroup"))
                          }
                          status={item.lifecycle}
                          statusLabel={lifecycleLabel(item.lifecycle)}
                          actions={
                            item.lifecycle !== "reversed" &&
                            item.operation_receipt_id ? (
                              <button
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  if (item.operation_receipt_id)
                                    setDialog({
                                      type: "undo",
                                      receipt: item.operation_receipt_id,
                                    });
                                }}
                              >
                                {t("cuttingDetails.undoEstablishment")}
                              </button>
                            ) : undefined
                          }
                        />
                      ))}
                    </div>
                  ) : (
                    <EmptyState>
                      {t("cuttingDetails.noEstablishedOffspring")}
                    </EmptyState>
                  ))}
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
              close={close}
              refresh={refresh}
            />
          )}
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
    </Page>
  );
}
