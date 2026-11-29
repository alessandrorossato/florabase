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
import { MoveDialog } from "../move/MoveDialog";
import { MoveHistoryCard } from "../move/MoveHistoryCard";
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
import { LifecycleStatus, StatusBadge } from "../components/WorkspaceUI";
import { RecordIdentities } from "../components/recordPresentation";
import { useDirectoryPagination } from "../components/useDirectoryPagination";
import { DirectorySortSelect } from "../components/DirectorySort";
import { sortDirectory } from "../components/directorySort";
import { formatPartialDate } from "../events/eventData";
import { labelComposerHref } from "../labels/labelData";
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
        {open ? "Hide" : "Show"} disposition history
      </button>
      {open &&
        (error ? (
          <p role="alert">
            Could not load history.{" "}
            <button
              type="button"
              onClick={() => {
                setAttempt((v) => v + 1);
              }}
            >
              Retry history
            </button>
          </p>
        ) : !rows ? (
          <p role="status">Loading disposition history…</p>
        ) : (
          <ol aria-label="Disposition history">
            {rows.map((row) => (
              <li key={row.id}>
                <strong>
                  {dispositionKinds.find((k) => k.id === row.kind)?.label}
                </strong>
                <span>
                  {formatPartialDate(row.occurred_on)} ·{" "}
                  {row.mode === "use_all"
                    ? "All remaining"
                    : remainingLabel({
                        state: "active",
                        quantity: row.quantity,
                      })}
                </span>
                <span>Before: {remainingLabel(row.before)}</span>
                <span>After: {remainingLabel(row.after)}</span>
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
        else
          setError(
            "Could not load stored material. Retry before managing inventory.",
          );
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
      setNotice(
        "Inventory tracking removed. Collected material stays recorded.",
      );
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
  const trackedWithDispositions = rows
    ? harvest.items.flatMap((item) => {
        const inventory = rows.find((row) => row.harvest_item_id === item.id);
        return inventory?.has_dispositions ? [{ item, inventory }] : [];
      })
    : [];
  return (
    <section
      className="stored-material-section record-section"
      aria-label="Materials and stored inventory"
    >
      <h4>Materials collected</h4>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((v) => v + 1);
            }}
          >
            Retry stored material
          </button>
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {created && (
        <p role="status">
          Seed lot created.{" "}
          <a href={`#/seeds/${created.seed_lot_id}`}>Open Seed lot</a>
        </p>
      )}
      {!rows && !error && <p role="status">Loading stored material…</p>}
      {rows && (
        <>
          <div className="harvest-materials-table-wrap">
            <table className="harvest-materials-table">
              <thead>
                <tr>
                  <th scope="col">Material</th>
                  <th scope="col">Quantity</th>
                  <th scope="col">Remaining</th>
                  <th scope="col">State</th>
                  <th scope="col">Storage</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {harvest.items.map((item) => {
                  const inventory = rows.find(
                    (row) => row.harvest_item_id === item.id,
                  );
                  const materialLabel =
                    materials.find((m) => m.id === item.material_kind)?.label ??
                    "stored material";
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
                            Not tracked as stored material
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
                              ? "Active"
                              : "Depleted"}
                          </LifecycleStatus>
                        ) : (
                          <span className="field-help">Not tracked</span>
                        )}
                      </td>
                      <td>
                        {inventory ? (
                          inventory.location ? (
                            <a href={`#/locations/${inventory.location.id}`}>
                              {inventory.location.display_path}
                            </a>
                          ) : (
                            "Not recorded"
                          )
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
                          <button
                            type="button"
                            className="button--secondary"
                            onClick={() => {
                              setEditor({ item });
                            }}
                          >
                            Track stored material
                          </button>
                        ) : (
                          <OverflowMenu
                            ariaLabel={`More ${materialLabel} actions`}
                          >
                            {inventory.state === "active" && (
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
                                Record disposition
                              </button>
                            )}
                            {inventory.state === "active" && (
                              <button
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  setMoving(inventory);
                                }}
                              >
                                Move…
                              </button>
                            )}
                            <button
                              type="button"
                              className="button--secondary"
                              onClick={() => {
                                setMovesOf(inventory);
                              }}
                            >
                              Moves history
                            </button>
                            {inventory.state === "active" &&
                              item.material_kind === "seed" && (
                                <button
                                  type="button"
                                  className="button--secondary"
                                  onClick={() => {
                                    setConverting(inventory);
                                  }}
                                >
                                  Create Seed lot
                                </button>
                              )}
                            <ActionLink
                              icon="print"
                              className="button-link button--secondary"
                              href={labelComposerHref(
                                "stored-material",
                                inventory.id,
                              )}
                            >
                              Print label
                            </ActionLink>
                            <ActionButton
                              icon="edit"
                              type="button"
                              className="button--secondary"
                              onClick={() => {
                                setEditor({ item, inventory });
                              }}
                            >
                              Edit stored material
                            </ActionButton>
                            {!inventory.has_dispositions && (
                              <button
                                type="button"
                                className="button--secondary"
                                onClick={() => {
                                  setError(null);
                                  setRemoving(inventory);
                                }}
                              >
                                Remove tracking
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
                        ?.label ?? "Stored material"}{" "}
                      · Tracking is retained because this material has
                      disposition history.
                    </p>
                  )}
                </div>
              ))}
              {trackedWithDispositions.length === 1 && (
                <p className="field-help">
                  Tracking is retained because this material has disposition
                  history.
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
      {moving && (
        <MoveDialog
          targets={[{ kind: "harvest_inventory", id: moving.id }]}
          onDone={(result) => {
            setMoving(null);
            if (!result) return;
            setNotice("Stored material moved.");
            setAttempt((v) => v + 1);
          }}
        />
      )}
      {movesOf && (
        <TaskDialog
          title="Moves history"
          returnFocusTo={operationReturn}
          dismissOnBackdrop
          onClose={() => {
            setMovesOf(null);
          }}
        >
          <h3>Moves history</h3>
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
              Close
            </button>
          </div>
        </TaskDialog>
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
            setNotice("Stored material saved.");
            setAttempt((v) => v + 1);
          }}
        />
      )}
      {removing && (
        <TaskDialog
          title="Remove inventory tracking"
          returnFocusTo={operationReturn}
          onClose={() => {
            if (!pending) setRemoving(null);
          }}
        >
          <h3>Remove inventory tracking?</h3>
          <p>
            This material has no disposition history. Its collected quantity
            remains in the Harvest.
          </p>
          <div className="actions">
            <button
              type="button"
              disabled={pending}
              className="button--secondary"
              onClick={() => {
                setRemoving(null);
              }}
            >
              Cancel
            </button>

            <button
              type="button"
              className="button--danger"
              disabled={pending}
              onClick={() => {
                void remove();
              }}
            >
              Remove tracking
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
  const bulkChoices = ordered.map((row) => ({
    kind: "harvest_inventory" as const,
    id: row.id,
    label: `Stored ${row.material_kind} · ${row.harvest_title} · ${row.source.botanical_identity.display_label}`,
    eligible: row.state === "active",
  }));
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
          Seed lot created.{" "}
          <a href={`#/seeds/${created.seed_lot_id}`}>Open Seed lot</a>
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
        name="Stored material"
        actions={actions}
        stableFilterSummary
        search={
          <DirectorySearch
            hideLabel
            id={`${id}-search`}
            label="Search stored material"
            placeholder="Harvest, source or botanical identity"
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
          <SavedViews
            presentation="dialog"
            surface="stored_material"
            state={view.savedState}
          />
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
                  label: "Botanical identity",
                  value:
                    identityChoices(rows?.map((row) => row.source) ?? []).find(
                      (i) => i.id === identity,
                    )?.label ?? "Selected identity",
                  onRemove: () => {
                    setIdentity("");
                  },
                },
              ]
            : []),
          ...(state
            ? [
                {
                  label: "State",
                  value: state === "active" ? "Active" : "Depleted",
                  onRemove: () => {
                    setState("");
                  },
                },
              ]
            : []),
          ...(location
            ? [
                {
                  label: "Storage Location",
                  value:
                    locations.find((l) => l.id === location)?.display_path ??
                    "Unavailable Location",
                  onRemove: () => {
                    setLocation("");
                  },
                },
              ]
            : []),
          ...(material
            ? [
                {
                  label: "Material",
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
              <label htmlFor={`${id}-state`}>State</label>
              <select
                id={`${id}-state`}
                value={state}
                onChange={(event) => {
                  setState(event.currentTarget.value);
                }}
              >
                <option value="active">Active material</option>
                <option value="depleted">Depleted material</option>
                <option value="">All states</option>
              </select>
            </div>
            <div className="stored-material-location-filter">
              <ReferencePicker
                id={`${id}-location`}
                label="Storage Location"
                placeholder="All Locations"
                choices={[
                  ...(location &&
                  !locations.some((item) => item.id === location)
                    ? [
                        {
                          id: location,
                          label: `Unavailable Location · ${location}`,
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
              <label htmlFor={`${id}-material`}>Material</label>
              <select
                id={`${id}-material`}
                value={material}
                onChange={(event) => {
                  setMaterial(event.currentTarget.value);
                }}
              >
                <option value="">All materials</option>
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
          Could not load stored material.{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt((v) => v + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {!rows && !error && <p role="status">Loading stored material…</p>}
      {filtered && (
        <>
          {!matching.length && directoryResults}
          {!matching.length ? (
            <p className="empty-state">
              {rows?.length
                ? "No stored material matches these filters."
                : "No stored material tracked yet. Open a Harvest and choose Track stored material."}
            </p>
          ) : (
            <DirectoryWorkspace>
              {directoryResults}
              <div className="harvest-directory-results">
                <ul
                  className="harvest-directory ui-directory-records ui-directory-records--list"
                  aria-label="Stored material directory"
                  ref={directoryList}
                >
                  {pageRows.map((row, bulkIndex) => (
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
                      <DirectoryTrigger
                        aria-label={
                          "Open details " +
                          row.harvest_title +
                          " stored material"
                        }
                        description={
                          row.state === "active"
                            ? "Active · Open details"
                            : "Depleted · Open details"
                        }
                        onClick={() => {
                          if (bulk.active) {
                            bulk.toggle(pageBulkChoices[bulkIndex]);
                            return;
                          }
                          window.location.hash = `#/harvests/${row.harvest_id}?inventory=${row.id}`;
                        }}
                      >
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
                              {
                                materials.find(
                                  (m) => m.id === row.material_kind,
                                )?.label
                              }{" "}
                              · {row.harvest_title}
                            </>
                          }
                          secondary={
                            <BotanicalName
                              label={
                                row.source.botanical_identity.display_label
                              }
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
                                Active
                              </StatusBadge>
                            ) : (
                              <LifecycleStatus state="depleted">
                                Depleted
                              </LifecycleStatus>
                            )
                          }
                          summary={
                            <>
                              <strong>{remainingLabel(row)}</strong>
                              <small title={row.location?.display_path}>
                                {row.location?.display_path ??
                                  "Storage Location not recorded"}
                              </small>
                            </>
                          }
                        />
                      </DirectoryTrigger>
                      <div className="ui-directory-record-actions">
                        {!bulk.active &&
                          (row.material_kind === "seed" &&
                          row.state === "active" ? (
                            <OverflowMenu
                              ariaLabel={`Create or record for ${row.harvest_title}`}
                              keepMounted
                              closeOnAction={false}
                              popoverClassName="ui-directory-action-menu"
                            >
                              <IconButton
                                icon="seed"
                                label="Create Seed lot"
                                tooltip="Create Seed lot"
                                className="ui-directory-quick-action"
                                onClick={() => {
                                  setConverting(row);
                                }}
                              />
                            </OverflowMenu>
                          ) : (
                            // Keeps Details and Edit aligned with rows that have a menu.
                            <span
                              className="ui-directory-action-placeholder"
                              aria-hidden="true"
                            />
                          ))}
                        {!bulk.active && (
                          <ActionLink
                            className="ui-directory-quick-action"
                            icon="document"
                            aria-label={
                              "Open details " +
                              row.harvest_title +
                              " stored material"
                            }
                            title="Open details"
                            href={`#/harvests/${row.harvest_id}?inventory=${row.id}`}
                          >
                            <span className="sr-only">Open details</span>
                          </ActionLink>
                        )}
                        {!bulk.active && (
                          <ActionLink
                            className="ui-directory-quick-action"
                            icon="edit"
                            aria-label={`Edit ${row.harvest_title} stored material`}
                            title="Edit"
                            href={`#/harvests/${row.harvest_id}?inventory=${row.id}&inventoryAction=edit`}
                          >
                            <span className="sr-only">Edit</span>
                          </ActionLink>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </DirectoryWorkspace>
          )}
        </>
      )}
    </div>
  );
}
