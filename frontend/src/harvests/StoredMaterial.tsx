import { useCanWrite } from "../auth/useCanWrite";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { BulkCheckbox, BulkSelect, BulkToolbar } from "../bulk/BulkLocation";
import { useLookOnly } from "../components/lookOnly";
import { MoveDialog } from "../move/MoveDialog";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
import {
  effectiveMoveLocation,
  useMaterialActionSaver,
  useWaitingMoves,
} from "../offline-actions/useActions";
import {
  RecordLocationLink,
  WaitingMoveBadge,
} from "../offline-actions/WaitingMovePlace";
import { useBulkSelection } from "../bulk/useBulkSelection";
import { ActionButton, ActionLink, IconButton } from "../components/Action";
import {
  DirectoryRecordContent,
  DirectoryTrigger,
  DirectoryWorkspace,
} from "../components/DirectoryPage";
import { DirectoryResults } from "../components/DirectoryResults";
import { DirectoryTools } from "../components/DirectoryTools";
import {
  BotanicalName,
  DirectorySearch,
  OverflowMenu,
} from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import {
  EmptyState,
  LifecycleStatus,
  StatusBadge,
} from "../components/WorkspaceUI";
import { componentsCatalog } from "../i18n/catalogs/components";
import { RecordIdentities } from "../components/recordPresentation";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { formatPartialDate } from "../events/eventData";
import { labelComposerHref } from "../labels/labelData";
import { LabelQrDialog } from "../labels/LabelQrDialog";
import { labelsCatalog } from "../i18n/catalogs/labels";
import { RecordVisual } from "../photos/RecordVisual";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { BotanicalIdentityFilter } from "./BotanicalIdentityFilter";
import { ConversionDialog } from "./ConversionDialog";
import { ConversionHistory } from "./ConversionHistory";
import { InventoryDialog } from "./InventoryDialog";
import {
  identityChoices,
  materials,
  quantityLabel,
  type Harvest,
  type HarvestItem,
} from "./api";
import type { Conversion } from "./conversionApi";
import {
  dispositionHistory,
  dispositionKinds,
  inventoryError,
  inventoryList,
  remainingLabel,
  removeInventory,
  type Disposition,
  type Inventory,
} from "./inventoryApi";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);
const tLabels = getT(labelsCatalog);
const tComponents = getT(componentsCatalog);

function History({ inventory }: { inventory: Inventory }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Disposition[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized || !open) return;
    const controller = new AbortController();
    void dispositionHistory(inventory.id, capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data);
          setError(false);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(true);
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    open,
    inventory.id,
    inventory.updated_at,
    attempt,
    sessionExpired,
  ]);
  return (
    <div className="inventory-history">
      <button
        type="button"
        className="harvest-materials-link"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        {open ? t("storedMaterial.hide") : t("storedMaterial.show")}{" "}
        {t("storedMaterial.dispositionHistory")}
      </button>
      {open &&
        (error ? (
          <p role="alert">
            {t("storedMaterial.couldNotLoadHistory")}{" "}
            <button
              type="button"
              onClick={() => {
                setAttempt((v) => v + 1);
              }}
            >
              {t("storedMaterial.retryHistory")}
            </button>
          </p>
        ) : !rows ? (
          <p role="status">{t("storedMaterial.loadingDispositionHistory")}</p>
        ) : (
          <ol aria-label={t("storedMaterial.dispositionHistoryCapitalized")}>
            {rows.map((row) => (
              <li key={row.id}>
                <strong>
                  {dispositionKinds.find((k) => k.id === row.kind)?.label}
                </strong>
                <span>
                  {formatPartialDate(row.occurred_on)} ·{" "}
                  {row.mode === "use_all"
                    ? t("storedMaterial.allRemaining")
                    : remainingLabel({
                        state: "active",
                        quantity: row.quantity,
                      })}
                </span>
                <span>
                  {t("storedMaterial.before", {
                    remainingLabel: remainingLabel(row.before),
                  })}
                </span>
                <span>
                  {t("storedMaterial.after", {
                    remainingLabel: remainingLabel(row.after),
                  })}
                </span>
                {row.notes && <p className="preserve-lines">{row.notes}</p>}
              </li>
            ))}
          </ol>
        ))}
    </div>
  );
}
export function StoredMaterialSection({
  harvest,
  onInventoriesLoaded,
  dispositionRequest,
}: {
  harvest: Harvest;
  onInventoriesLoaded?: (rows: Inventory[]) => void;
  dispositionRequest?: { seq: number; inventoryId: string } | null;
}) {
  const operationReturn = useRef<HTMLElement | null>(null);
  const canWrite = useCanWrite();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [rows, setRows] = useState<Inventory[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [moving, setMoving] = useState<Inventory | null>(null);
  const [movesOf, setMovesOf] = useState<Inventory | null>(null);
  const [editor, setEditor] = useState<{
    item: HarvestItem;
    inventory?: Inventory;
    disposition?: boolean;
  } | null>(null);
  const [qr, setQr] = useState<{ inventory: Inventory; name: string } | null>(
    null,
  );
  const [converting, setConverting] = useState<Inventory | null>(null);
  const [created, setCreated] = useState<Conversion | null>(null);
  const [removing, setRemoving] = useState<Inventory | null>(null);
  const [pending, setPending] = useState(false);
  const handledInventoryEdit = useRef<string | null>(null);
  const [handledDispositionSeq, setHandledDispositionSeq] = useState(0);
  const onInventoriesLoadedRef = useRef(onInventoriesLoaded);
  useEffect(() => {
    onInventoriesLoadedRef.current = onInventoriesLoaded;
  }, [onInventoriesLoaded]);
  if (
    dispositionRequest &&
    dispositionRequest.seq !== handledDispositionSeq &&
    rows
  ) {
    setHandledDispositionSeq(dispositionRequest.seq);
    const inventory = rows.find(
      (row) =>
        row.id === dispositionRequest.inventoryId && row.state === "active",
    );
    const harvestedItem = inventory
      ? harvest.items.find(
          (candidate) => candidate.id === inventory.harvest_item_id,
        )
      : undefined;
    if (inventory && harvestedItem) {
      setEditor({ item: harvestedItem, inventory, disposition: true });
    }
  }
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void inventoryList(capability, controller.signal, harvest.id)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data);
          setError(null);
          onInventoriesLoadedRef.current?.(data);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(t("storedMaterial.couldNotLoadStoredMaterial"));
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    harvest.id,
    harvest.updated_at,
    attempt,
    sessionExpired,
  ]);
  useEffect(() => {
    if (!rows) return;
    const focusInventory = () => {
      const inventoryId = new URLSearchParams(
        window.location.hash.split("?", 2)[1] ?? "",
      ).get("inventory");
      if (!inventoryId || !rows.some((row) => row.id === inventoryId)) return;
      const item = document.getElementById(`inventory-${inventoryId}`);
      // Details open at the top like every other record; the stored item keeps focus.
      item?.focus({ preventScroll: true });
      const params = new URLSearchParams(
        window.location.hash.split("?", 2)[1] ?? "",
      );
      if (
        params.get("inventoryAction") === "edit" &&
        handledInventoryEdit.current !== inventoryId
      ) {
        const inventory = rows.find((row) => row.id === inventoryId);
        const harvestedItem = harvest.items.find(
          (candidate) => candidate.id === inventory?.harvest_item_id,
        );
        if (inventory && harvestedItem) {
          handledInventoryEdit.current = inventoryId;
          operationReturn.current = item;
          setEditor({ item: harvestedItem, inventory });
        }
      }
    };
    focusInventory();
    window.addEventListener("hashchange", focusInventory);
    return () => {
      window.removeEventListener("hashchange", focusInventory);
    };
  }, [rows, harvest.items]);
  async function remove() {
    if (!removing || pending) return;
    setPending(true);
    try {
      await removeInventory(
        removing.id,
        activeCsrfToken(auth.state),
        capability,
      );
      setRemoving(null);
      setNotice(t("storedMaterial.inventoryTrackingRemovedCollectedMaterial"));
      setAttempt((v) => v + 1);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setError(inventoryError(failure));
    } finally {
      setPending(false);
    }
  }
  const lookOnly = useLookOnly();
  const canQueueMaterial = useMaterialActionSaver() !== null;
  const waitingMoves = useWaitingMoves();
  const trackedWithDispositions = rows
    ? harvest.items.flatMap((item) => {
        const inventory = rows.find((row) => row.harvest_item_id === item.id);
        return inventory?.has_dispositions ? [{ item, inventory }] : [];
      })
    : [];
  return (
    <section
      className="stored-material-section record-section"
      aria-label={t("storedMaterial.materialsAndStoredInventory")}
    >
      <h4>{t("storedMaterial.materialsCollected")}</h4>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((v) => v + 1);
            }}
          >
            {t("storedMaterial.retryStoredMaterial")}
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {created && (
        <p role="status">
          {t.rich("storedMaterial.seedLotCreatedOpenSeed", {
            a: (chunks) => (
              <a href={`#/seeds/${created.seed_lot_id}`}>{chunks}</a>
            ),
          })}
        </p>
      )}
      {!rows && !error && (
        <p role="status">{t("storedMaterial.loadingStoredMaterial")}</p>
      )}
      {rows && (
        <>
          <div className="harvest-materials-table-wrap">
            <table className="harvest-materials-table">
              <thead>
                <tr>
                  <th scope="col">{t("storedMaterial.material")}</th>
                  <th scope="col">{t("storedMaterial.quantity")}</th>
                  <th scope="col">{t("storedMaterial.remaining")}</th>
                  <th scope="col">{t("storedMaterial.state")}</th>
                  <th scope="col">{t("storedMaterial.storage")}</th>
                  <th scope="col">{t("storedMaterial.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {harvest.items.map((item) => {
                  const inventory = rows.find(
                    (row) => row.harvest_item_id === item.id,
                  );
                  const materialLabel =
                    materials.find((m) => m.id === item.material_kind)?.label ??
                    t("storedMaterial.storedMaterial");
                  return (
                    <tr
                      key={item.id}
                      id={inventory ? `inventory-${inventory.id}` : undefined}
                      tabIndex={-1}
                    >
                      <td>
                        <strong>{materialLabel}</strong>
                        {item.description && (
                          <p className="preserve-lines">{item.description}</p>
                        )}
                      </td>
                      <td className="harvest-materials-table__data">
                        {quantityLabel(item)}
                      </td>
                      <td>
                        {inventory ? (
                          remainingLabel(inventory)
                        ) : (
                          <span className="field-help">
                            {t("storedMaterial.notTrackedAsStoredMaterial")}
                          </span>
                        )}
                      </td>
                      <td>
                        {inventory ? (
                          <LifecycleStatus
                            state={
                              inventory.state === "active"
                                ? "active"
                                : "depleted"
                            }
                          >
                            {inventory.state === "active"
                              ? t("storedMaterial.active")
                              : t("storedMaterial.depleted")}
                          </LifecycleStatus>
                        ) : (
                          <span className="field-help">
                            {t("storedMaterial.notTracked")}
                          </span>
                        )}
                      </td>
                      <td>
                        {inventory ? (
                          <RecordLocationLink
                            kind="harvest_inventory"
                            id={inventory.id}
                            locationId={inventory.location?.id ?? null}
                            locationLabel={
                              inventory.location?.display_path ?? null
                            }
                            emptyLabel={t("storedMaterial.notRecorded")}
                          />
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        onClickCapture={(event) => {
                          if (event.target instanceof Element)
                            operationReturn.current = event.target.closest(
                              ".overflow-popover",
                            )
                              ? event.currentTarget.querySelector(
                                  ".overflow-trigger",
                                )
                              : event.target.closest("button,a");
                        }}
                      >
                        {!inventory ? (
                          canWrite && (
                            <button
                              type="button"
                              className="button--secondary"
                              onClick={() => {
                                setEditor({ item });
                              }}
                            >
                              {t("storedMaterial.trackStoredMaterial")}
                            </button>
                          )
                        ) : (
                          <OverflowMenu
                            ariaLabel={t("storedMaterial.moreActions", {
                              materialLabel,
                            })}
                          >
                            {canWrite && inventory.state === "active" && (
                              <button
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  setEditor({
                                    item,
                                    inventory,
                                    disposition: true,
                                  });
                                }}
                              >
                                {t("storedMaterial.recordDisposition")}
                              </button>
                            )}
                            {(canWrite || (lookOnly && canQueueMaterial)) &&
                              inventory.state === "active" && (
                                <button
                                  type="button"
                                  className="button--secondary"
                                  onClick={() => {
                                    setMoving(inventory);
                                  }}
                                >
                                  {t("storedMaterial.move")}
                                </button>
                              )}
                            <button
                              type="button"
                              className="button--secondary"
                              onClick={() => {
                                setMovesOf(inventory);
                              }}
                            >
                              {t("storedMaterial.movesHistory")}
                            </button>
                            {canWrite &&
                              inventory.state === "active" &&
                              item.material_kind === "seed" && (
                                <button
                                  type="button"
                                  className="button--secondary"
                                  onClick={() => {
                                    setConverting(inventory);
                                  }}
                                >
                                  {t("storedMaterial.createSeedLot")}
                                </button>
                              )}
                            <ActionButton
                              icon="qr"
                              className="button--secondary"
                              onClick={() => {
                                setQr({
                                  inventory,
                                  name: `${materialLabel} · ${inventory.harvest_title}`,
                                });
                              }}
                            >
                              {tLabels("labelQrDialog.showQrCode")}
                            </ActionButton>
                            <ActionLink
                              icon="print"
                              className="button-link button--secondary"
                              href={labelComposerHref(
                                "stored-material",
                                inventory.id,
                              )}
                            >
                              {t("storedMaterial.printLabel")}
                            </ActionLink>
                            {canWrite && (
                              <ActionButton
                                icon="edit"
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  setEditor({ item, inventory });
                                }}
                              >
                                {t("storedMaterial.editStoredMaterial")}
                              </ActionButton>
                            )}
                            {canWrite && !inventory.has_dispositions && (
                              <button
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  setError(null);
                                  setRemoving(inventory);
                                }}
                              >
                                {t("storedMaterial.removeTracking")}
                              </button>
                            )}
                          </OverflowMenu>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {trackedWithDispositions.length > 0 && (
            <div className="harvest-materials-panels">
              {trackedWithDispositions.map(({ item, inventory }) => (
                <div key={inventory.id} className="harvest-materials-history">
                  <div className="harvest-materials-links">
                    <ConversionHistory
                      kind="inventory_id"
                      id={inventory.id}
                      refreshKey={inventory.updated_at}
                      triggerClassName="harvest-materials-link"
                      onChanged={() => {
                        setAttempt((v) => v + 1);
                      }}
                    />
                    <History inventory={inventory} />
                  </div>
                  {trackedWithDispositions.length > 1 && (
                    <p className="field-help">
                      {materials.find((m) => m.id === item.material_kind)
                        ?.label ??
                        t("storedMaterial.storedMaterialCapitalized")}{" "}
                      {t("storedMaterial.trackingIsRetainedBecauseThis")}
                    </p>
                  )}
                </div>
              ))}
              {trackedWithDispositions.length === 1 && (
                <p className="field-help">
                  {t("storedMaterial.trackingIsRetainedBecauseThisMaterial")}
                </p>
              )}
            </div>
          )}
        </>
      )}
      {converting && (
        <ConversionDialog
          inventory={converting}
          harvest={harvest}
          onClose={() => {
            setConverting(null);
          }}
          onSaved={(result) => {
            setConverting(null);
            setCreated(result);
            setAttempt((v) => v + 1);
          }}
        />
      )}
      {moving &&
        (() => {
          const effective = effectiveMoveLocation(
            waitingMoves,
            "harvest_inventory",
            moving.id,
            moving.location?.id ?? null,
            moving.location?.display_path ?? null,
          );
          return (
            <MoveDialog
              targets={[
                {
                  kind: "harvest_inventory",
                  id: moving.id,
                  label: t("storedMaterial.stored", {
                    material_kind: moving.material_kind,
                    harvest_title: moving.harvest_title,
                    display_label:
                      moving.source.botanical_identity.display_label,
                  }),
                  locationId: effective.locationId,
                  locationLabel: effective.locationLabel,
                },
              ]}
              onDone={(result) => {
                setMoving(null);
                if (!result) return;
                setNotice(t("storedMaterial.storedMaterialMoved"));
                setAttempt((v) => v + 1);
              }}
            />
          );
        })()}
      {movesOf && (
        <TaskDialog
          title={t("storedMaterial.movesHistory")}
          returnFocusTo={operationReturn}
          dismissOnBackdrop
          onClose={() => {
            setMovesOf(null);
          }}
        >
          <h3>{t("storedMaterial.movesHistory")}</h3>
          <MoveHistoryCard
            kind="harvest_inventory"
            recordId={movesOf.id}
            refreshKey={movesOf.updated_at}
          />
          <div className="actions">
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setMovesOf(null);
              }}
            >
              {t("storedMaterial.close")}
            </button>
          </div>
        </TaskDialog>
      )}
      {qr && (
        <LabelQrDialog
          kind="stored-material"
          id={qr.inventory.id}
          harvestId={harvest.id}
          name={qr.name}
          returnFocusTo={operationReturn}
          onClose={() => {
            setQr(null);
          }}
        />
      )}
      {editor && (
        <InventoryDialog
          returnFocusTo={operationReturn}
          {...editor}
          onMove={
            editor.inventory?.state === "active"
              ? () => {
                  const target = editor.inventory;
                  setEditor(null);
                  if (target) setMoving(target);
                }
              : undefined
          }
          onClose={() => {
            setEditor(null);
          }}
          onSaved={() => {
            setEditor(null);
            setNotice(t("storedMaterial.storedMaterialSaved"));
            setAttempt((v) => v + 1);
          }}
        />
      )}
      {removing && (
        <TaskDialog
          title={t("storedMaterial.removeInventoryTracking")}
          returnFocusTo={operationReturn}
          onClose={() => {
            if (!pending) setRemoving(null);
          }}
        >
          <h3>{t("storedMaterial.removeInventoryTrackingQuestion")}</h3>
          <p>{t("storedMaterial.thisMaterialHasNoDisposition")}</p>
          <div className="actions">
            <button
              type="button"
              disabled={pending}
              className="button--secondary"
              onClick={() => {
                setRemoving(null);
              }}
            >
              {t("storedMaterial.cancel")}
            </button>

            <button
              type="button"
              className="button--danger"
              disabled={pending}
              onClick={() => {
                void remove();
              }}
            >
              {t("storedMaterial.removeTracking")}
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </TaskDialog>
      )}
    </section>
  );
}

export function StoredMaterialDirectory({
  actions,
  surfaces,
}: { actions?: ReactNode; surfaces?: ReactNode } = {}) {
  const recordIdentities = useContext(RecordIdentities);
  const canWrite = useCanWrite();
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [converting, setConverting] = useState<Inventory | null>(null);
  const [created, setCreated] = useState<Conversion | null>(null);
  const id = useId();
  const [rows, setRows] = useState<Inventory[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const directoryList = useRef<HTMLUListElement | null>(null);
  const view = useDirectoryView("stored_material");
  const query = view.state.q;
  const setQuery = (value: string) => {
    view.update("q", value);
  };
  const material = view.state.material;
  const setMaterial = (value: string) => {
    view.update("material", value);
  };
  const location = view.state.location_id;
  const setLocation = (value: string) => {
    view.update("location_id", value);
  };
  const identity = view.state.identity_id;
  const setIdentity = (value: string) => {
    view.update("identity_id", value);
  };
  const state = view.state.state === "all" ? "" : view.state.state;
  const setState = (value: string) => {
    view.update("state", value || "all");
  };
  const pageFilterKey = JSON.stringify([
    query,
    material,
    location,
    identity,
    state,
    view.state.sort,
  ]);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void inventoryList(capability, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setRows(data);
          setError(false);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(true);
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, attempt, sessionExpired]);
  const filtered = rows?.filter(
    (row) =>
      (!identity || row.source.botanical_identity.id === identity) &&
      (!state || row.state === state) &&
      (!material || row.material_kind === material) &&
      (!location || row.location?.id === location) &&
      `${row.harvest_title} ${row.source.display_name} ${row.source.botanical_identity.display_label} ${row.description ?? ""}`
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
  );
  const matching = filtered ?? [];
  const ordered = sortDirectory(
    matching,
    view.state.sort,
    (row) =>
      `${materials.find((m) => m.id === row.material_kind)?.label ?? row.material_kind} · ${row.harvest_title}`,
  );
  const pagination = useDirectoryPagination(ordered, pageFilterKey);
  const { visible: pageRows } = pagination;
  const waitingMoves = useWaitingMoves();
  const bulkChoices = ordered.map((row) => {
    const effective = effectiveMoveLocation(
      waitingMoves,
      "harvest_inventory",
      row.id,
      row.location?.id ?? null,
      row.location?.display_path ?? null,
    );
    return {
      kind: "harvest_inventory" as const,
      id: row.id,
      label: t("storedMaterial.stored", {
        material_kind: row.material_kind,
        harvest_title: row.harvest_title,
        display_label: row.source.botanical_identity.display_label,
      }),
      eligible: row.state === "active",
      locationId: effective.locationId,
      locationLabel: effective.locationLabel,
    };
  });
  const pageIds = new Set(pageRows.map((row) => row.id));
  const pageBulkChoices = bulkChoices.filter((choice) =>
    pageIds.has(choice.id),
  );
  const bulk = useBulkSelection(JSON.stringify(view.state), bulkChoices);
  const locations = [
    ...new Map(
      rows?.flatMap((row) =>
        row.location ? [[row.location.id, row.location] as const] : [],
      ) ?? [],
    ).values(),
  ];
  const directoryResults = (
    <DirectoryResults
      count={matching.length}
      total={rows?.length ?? matching.length}
      pagination={matching.length > 0 ? pagination : undefined}
      actions={<BulkSelect selection={bulk} visible={pageBulkChoices} />}
    />
  );
  return (
    <div className="stored-material-directory">
      {created && (
        <p role="status">
          {t.rich("storedMaterial.seedLotCreatedOpenSeed", {
            a: (chunks) => (
              <a href={`#/seeds/${created.seed_lot_id}`}>{chunks}</a>
            ),
          })}
        </p>
      )}
      {converting && (
        <ConversionDialog
          inventory={converting}
          onClose={() => {
            setConverting(null);
          }}
          onSaved={(result) => {
            setConverting(null);
            setCreated(result);
            setAttempt((v) => v + 1);
          }}
        />
      )}
      <DirectoryTools
        surfaces={surfaces}
        name={t("storedMaterial.storedMaterialCapitalized")}
        actions={actions}
        stableFilterSummary
        search={
          <DirectorySearch
            hideLabel
            id={`${id}-search`}
            label={t("storedMaterial.searchStoredMaterial")}
            placeholder={t("storedMaterial.harvestSourceOrBotanicalIdentity")}
            value={query}
            onChange={setQuery}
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
          <SavedViews surface="stored_material" state={view.savedState} />
        }
        onReset={() => {
          view.replace({
            ...view.state,
            identity_id: "",
            state: "all",
            location_id: "",
            material: "",
          });
        }}
        activeFilters={[
          ...(identity
            ? [
                {
                  label: t("storedMaterial.botanicalIdentity"),
                  value:
                    identityChoices(rows?.map((row) => row.source) ?? []).find(
                      (i) => i.id === identity,
                    )?.label ?? t("storedMaterial.selectedIdentity"),
                  onRemove: () => {
                    setIdentity("");
                  },
                },
              ]
            : []),
          ...(state
            ? [
                {
                  label: t("storedMaterial.state"),
                  value:
                    state === "active"
                      ? t("storedMaterial.active")
                      : t("storedMaterial.depleted"),
                  onRemove: () => {
                    setState("");
                  },
                },
              ]
            : []),
          ...(location
            ? [
                {
                  label: t("storedMaterial.storageLocation"),
                  value:
                    locations.find((l) => l.id === location)?.display_path ??
                    t("storedMaterial.unavailableLocationPlain"),
                  onRemove: () => {
                    setLocation("");
                  },
                },
              ]
            : []),
          ...(material
            ? [
                {
                  label: t("storedMaterial.material"),
                  value:
                    materials.find((m) => m.id === material)?.label ?? material,
                  onRemove: () => {
                    setMaterial("");
                  },
                },
              ]
            : []),
        ]}
        filters={
          <>
            <BotanicalIdentityFilter
              choices={identityChoices(rows?.map((row) => row.source) ?? [])}
              value={identity}
              onChange={setIdentity}
            />
            <div className="field">
              <label htmlFor={`${id}-state`}>{t("storedMaterial.state")}</label>
              <select
                id={`${id}-state`}
                value={state}
                onChange={(event) => {
                  setState(event.currentTarget.value);
                }}
              >
                <option value="active">
                  {t("storedMaterial.activeMaterial")}
                </option>
                <option value="depleted">
                  {t("storedMaterial.depletedMaterial")}
                </option>
                <option value="">{t("storedMaterial.allStates")}</option>
              </select>
            </div>
            <div className="stored-material-location-filter">
              <ReferencePicker
                id={`${id}-location`}
                label={t("storedMaterial.storageLocation")}
                placeholder={t("storedMaterial.allLocations")}
                choices={[
                  ...(location &&
                  !locations.some((item) => item.id === location)
                    ? [
                        {
                          id: location,
                          label: t("storedMaterial.unavailableLocation", {
                            location,
                          }),
                        },
                      ]
                    : []),
                  ...locations.map((item) => ({
                    id: item.id,
                    label: item.display_path,
                  })),
                ]}
                value={location}
                onChange={setLocation}
              />
            </div>
            <div className="field">
              <label htmlFor={`${id}-material`}>
                {t("storedMaterial.material")}
              </label>
              <select
                id={`${id}-material`}
                value={material}
                onChange={(event) => {
                  setMaterial(event.currentTarget.value);
                }}
              >
                <option value="">{t("storedMaterial.allMaterials")}</option>
                {materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </>
        }
      />
      <BulkToolbar
        selection={bulk}
        visible={bulkChoices}
        onSuccess={() => {
          setConverting(null);
          setAttempt((value) => value + 1);
        }}
      />
      {error && (
        <p role="alert">
          {t("storedMaterial.couldNotLoadStoredMaterialSentence")}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((v) => v + 1);
            }}
          >
            {t("storedMaterial.retry")}
          </button>
        </p>
      )}
      {!rows && !error && (
        <LoadingRegion label={t("storedMaterial.loadingStoredMaterial")}>
          <DirectorySkeleton />
        </LoadingRegion>
      )}
      {filtered && (
        <>
          {!matching.length && directoryResults}
          {!matching.length ? (
            <EmptyState
              action={
                rows?.length
                  ? {
                      label: tComponents("workspaceUI.clearSearchAndFilters"),
                      onClick: () => {
                        view.replace({
                          ...view.state,
                          q: "",
                          identity_id: "",
                          state: "all",
                          location_id: "",
                          material: "",
                        });
                      },
                    }
                  : {
                      label: t("harvestScreen.recordHarvest"),
                      writes: true,
                      variant: "primary",
                      href: "#/harvests?action=create",
                    }
              }
            >
              {rows?.length
                ? t("storedMaterial.noStoredMaterialMatchesThese")
                : t("storedMaterial.noStoredMaterialTrackedYet")}
            </EmptyState>
          ) : (
            <DirectoryWorkspace>
              {directoryResults}
              <div className="harvest-directory-results">
                <ul
                  className="harvest-directory ui-directory-records ui-directory-records--list"
                  aria-label={t("storedMaterial.storedMaterialDirectory")}
                  ref={directoryList}
                >
                  {pageRows.map((row, bulkIndex) => {
                    const rowContent = (
                      <DirectoryRecordContent
                        visual={
                          <RecordVisual
                            kind="harvest"
                            identity={row.source.botanical_identity}
                            showSource
                            label={row.harvest_title}
                          />
                        }
                        name={
                          <>
                            {materials.find((m) => m.id === row.material_kind)
                              ?.label ?? row.material_kind}{" "}
                            · {row.harvest_title}
                          </>
                        }
                        secondary={
                          <BotanicalName
                            label={row.source.botanical_identity.display_label}
                            scientificName={
                              recordIdentities.get(
                                row.source.botanical_identity.id,
                              )?.scientific_name
                            }
                          />
                        }
                        status={
                          row.state === "active" ? (
                            <StatusBadge compactState="active">
                              {t("storedMaterial.active")}
                            </StatusBadge>
                          ) : (
                            <LifecycleStatus state="depleted">
                              {t("storedMaterial.depleted")}
                            </LifecycleStatus>
                          )
                        }
                        summary={
                          <>
                            <strong>{remainingLabel(row)}</strong>
                            <small title={row.location?.display_path}>
                              {row.location?.display_path ??
                                t("storedMaterial.storageLocationNotRecorded")}
                            </small>
                            <WaitingMoveBadge
                              kind="harvest_inventory"
                              id={row.id}
                            />
                          </>
                        }
                      />
                    );
                    return (
                      <li
                        key={row.id}
                        className={`ui-directory-row ui-directory-row--composed${bulk.active ? " bulk-selection-row" : ""}`}
                        data-selected={
                          bulk.checked(pageBulkChoices[bulkIndex]) || undefined
                        }
                      >
                        <BulkCheckbox
                          selection={bulk}
                          choice={pageBulkChoices[bulkIndex]}
                        />
                        {bulk.active ? (
                          <DirectoryTrigger
                            aria-pressed={bulk.checked(
                              pageBulkChoices[bulkIndex],
                            )}
                            onClick={() => {
                              bulk.toggle(pageBulkChoices[bulkIndex]);
                            }}
                          >
                            {rowContent}
                          </DirectoryTrigger>
                        ) : (
                          <DirectoryTrigger
                            href={`#/harvests/${row.harvest_id}?inventory=${row.id}`}
                          >
                            {rowContent}
                          </DirectoryTrigger>
                        )}
                        {canWrite &&
                          !bulk.active &&
                          row.material_kind === "seed" &&
                          row.state === "active" && (
                            <div className="ui-directory-record-actions">
                              <OverflowMenu
                                ariaLabel={t(
                                  "storedMaterial.createOrRecordFor",
                                  {
                                    harvest_title: row.harvest_title,
                                  },
                                )}
                                keepMounted
                                closeOnAction={false}
                                popoverClassName="ui-directory-action-menu"
                              >
                                <IconButton
                                  icon="seed"
                                  label={t("storedMaterial.createSeedLot")}
                                  tooltip={t("storedMaterial.createSeedLot")}
                                  className="ui-directory-quick-action"
                                  onClick={() => {
                                    setConverting(row);
                                  }}
                                />
                              </OverflowMenu>
                            </div>
                          )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </DirectoryWorkspace>
          )}
        </>
      )}
    </div>
  );
}
