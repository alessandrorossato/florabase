/**
 * ACQUISITION-001: acquisitions list and detail. An acquisition groups the materials received
 * together (accession number, ITF2 provenance type, wild-collection data). Supplier, order and
 * provenance stay on each material.
 */
import {
  useCallback,
  useEffect,
  useId,
  useState,
  type SyntheticEvent,
} from "react";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { FieldHelp } from "../components/ContextualHelp";
import { DirectorySearch, PageHeader } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { setRecordRoute } from "../components/recordNavigation";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../components/WorkspaceUI";
import { listPlantGroups, listPlants } from "../plants/api";
import { listSeedLots } from "../seed-lots/api";
import {
  ReferencePicker,
  type ReferenceChoice,
} from "../seed-lots/ReferencePicker";
import {
  getApplicationSettings,
  saveApplicationSettings,
} from "../settings/api";
import {
  acquisitionHref,
  createAcquisition,
  deleteAcquisition,
  getAcquisition,
  linkMaterial,
  listAcquisitions,
  materialHref,
  materialKindLabels,
  previewAccession,
  provenanceTypeLabels,
  provenanceTypes,
  unlinkMaterial,
  updateAcquisition,
  type AcquisitionCreate,
  type AcquisitionDetail,
  type AcquisitionList,
  type MaterialKind,
  type ProvenanceType,
} from "./api";
import "./acquisitions.css";

type Load<T> =
  { status: "loading" } | { status: "ready"; value: T } | { status: "error" };

function detailMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError) {
    const detail = (failure.body as { detail?: { message?: unknown } } | null)
      ?.detail;
    if (detail && typeof detail.message === "string") return detail.message;
  }
  return fallback;
}

function receivedLabel(detail: AcquisitionDetail): string {
  const date = detail.received_on;
  if (!date) return "Not recorded";
  if (date.precision === "year") return String(date.year);
  const month = String(date.month ?? 1).padStart(2, "0");
  if (date.precision === "month") return `${String(date.year)}-${month}`;
  return `${String(date.year)}-${month}-${String(date.day ?? 1).padStart(2, "0")}`;
}

export function AcquisitionsScreen({ initialId }: { initialId?: string }) {
  return initialId && initialId !== "new" ? (
    <AcquisitionPage id={initialId} />
  ) : (
    <AcquisitionDirectory startCreating={initialId === "new"} />
  );
}

function AcquisitionDirectory({ startCreating }: { startCreating: boolean }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [query, setQuery] = useState("");
  const [type, setType] = useState<ProvenanceType | "">("");
  const [load, setLoad] = useState<Load<AcquisitionList>>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [creating, setCreating] = useState(startCreating);
  const [numbering, setNumbering] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      setLoad({ status: "loading" });
      listAcquisitions(
        { q: query, provenanceType: type },
        capability,
        abort.signal,
      )
        .then((value) => {
          setLoad({ status: "ready", value });
        })
        .catch((failure: unknown) => {
          if (abort.signal.aborted || isExpectedAuthCancellation(failure))
            return;
          if (failure instanceof ApiError && failure.status === 401)
            sessionExpired();
          else setLoad({ status: "error" });
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [attempt, capability, query, sessionExpired, type]);

  return (
    <section className="acquisitions-page" aria-labelledby="acquisitions-title">
      <PageHeader
        title="Acquisitions"
        titleId="acquisitions-title"
        eyebrow="Sourcing"
        description="Accession numbers, ITF2 provenance and wild-collection data for material received together."
        directory
        actions={
          <>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setNumbering(true);
              }}
            >
              Accession numbering…
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(true);
              }}
            >
              New acquisition
            </button>
          </>
        }
        tools={
          <DirectoryTools
            name="Acquisitions"
            search={
              <DirectorySearch
                id="acquisition-search"
                label="Search acquisitions"
                placeholder="Accession, collector or number…"
                value={query}
                onChange={setQuery}
                maxLength={200}
              />
            }
            filters={
              <DirectoryFilterSelect
                label="ITF2 provenance"
                value={type}
                options={[
                  { value: "" as const, label: "Any" },
                  ...provenanceTypes.map((value) => ({
                    value,
                    label: provenanceTypeLabels[value],
                  })),
                ]}
                onChange={setType}
              />
            }
          />
        }
      />
      {load.status === "loading" ? (
        <LoadingState>Loading acquisitions…</LoadingState>
      ) : load.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        >
          Could not load acquisitions.
        </ErrorState>
      ) : load.value.items.length === 0 ? (
        <EmptyState>
          {query || type
            ? "No acquisition matches these filters."
            : "No acquisitions yet. Create one when you receive material you want to track by accession number, or choose “Collected in the wild” when adding a record."}
        </EmptyState>
      ) : (
        <ul className="acquisition-list" aria-label="Acquisitions">
          {load.value.items.map((item) => (
            <li key={item.id}>
              <a href={acquisitionHref(item.id)}>
                <strong>
                  {item.accession_number ?? "No accession number"}
                </strong>
                <span className="acquisition-list__type">
                  {provenanceTypeLabels[item.provenance_type]}
                </span>
                <span className="acquisition-list__meta">
                  {[
                    item.collector,
                    item.collector_number,
                    `${String(item.material_count)} linked`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <AcquisitionFormDialog
          title="New acquisition"
          onCancel={() => {
            setCreating(false);
          }}
          onSaved={(saved) => {
            setCreating(false);
            setRecordRoute(acquisitionHref(saved.id));
          }}
        />
      )}
      {numbering && (
        <NumberingDialog
          onClose={() => {
            setNumbering(false);
          }}
        />
      )}
    </section>
  );
}

function AcquisitionPage({ id }: { id: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [load, setLoad] = useState<Load<AcquisitionDetail>>({
    status: "loading",
  });
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    getAcquisition(id, capability, abort.signal)
      .then((value) => {
        setLoad({ status: "ready", value });
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoad({ status: "error" });
      });
    return () => {
      abort.abort();
    };
  }, [attempt, capability, id, sessionExpired]);

  if (load.status === "loading")
    return <LoadingState>Loading acquisition…</LoadingState>;
  if (load.status === "error")
    return (
      <ErrorState
        onRetry={() => {
          setAttempt((value) => value + 1);
        }}
      >
        Could not load this acquisition.
      </ErrorState>
    );
  const detail = load.value;
  const grouped = (Object.keys(materialKindLabels) as MaterialKind[])
    .map((kind) => ({
      kind,
      items: detail.materials.filter((item) => item.kind === kind),
    }))
    .filter((group) => group.items.length > 0);

  function mutate(run: (token: string) => Promise<unknown>, fallback: string) {
    const token = activeCsrfToken(auth.state);
    if (!token) return;
    setBusy(true);
    setError("");
    run(token)
      .then(() => {
        setAttempt((value) => value + 1);
      })
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(detailMessage(failure, fallback));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <section className="acquisitions-page" aria-labelledby="acquisition-title">
      <PageHeader
        title={detail.accession_number ?? "Acquisition"}
        titleId="acquisition-title"
        eyebrow="Sourcing"
        actions={
          <>
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={() => {
                setEditing(true);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={() => {
                const token = activeCsrfToken(auth.state);
                if (!token) return;
                if (
                  !window.confirm(
                    "Delete this acquisition? Linked records must be unlinked first.",
                  )
                )
                  return;
                setBusy(true);
                setError("");
                deleteAcquisition(detail.id, token, capability)
                  .then(() => {
                    setRecordRoute("#/acquisitions");
                  })
                  .catch((failure: unknown) => {
                    if (isExpectedAuthCancellation(failure)) return;
                    if (failure instanceof ApiError && failure.status === 401)
                      sessionExpired();
                    else
                      setError(
                        detailMessage(failure, "Could not delete. Retry."),
                      );
                  })
                  .finally(() => {
                    setBusy(false);
                  });
              }}
            >
              Delete
            </button>
          </>
        }
      />
      <p>
        <a href="#/acquisitions">All acquisitions</a>
      </p>
      {error && <p role="alert">{error}</p>}
      <dl className="acquisition-facts">
        <dt>ITF2 provenance</dt>
        <dd>{provenanceTypeLabels[detail.provenance_type]}</dd>
        <dt>Received</dt>
        <dd>{receivedLabel(detail)}</dd>
        <dt>Collector</dt>
        <dd>
          {[detail.collector, detail.collector_number]
            .filter(Boolean)
            .join(" · ") || "Not recorded"}
        </dd>
        <dt>Permit reference</dt>
        <dd>{detail.permit_reference ?? "Not recorded"}</dd>
        {detail.notes && (
          <>
            <dt>Notes</dt>
            <dd className="acquisition-facts__notes">{detail.notes}</dd>
          </>
        )}
      </dl>
      <section aria-labelledby="acquisition-materials">
        <div className="acquisition-materials__header">
          <h3 id="acquisition-materials">Linked materials</h3>
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={() => {
              setLinking(true);
            }}
          >
            Link material…
          </button>
        </div>
        {grouped.length === 0 ? (
          <EmptyState>
            No material is linked yet. Records raised from linked material show
            this accession automatically.
          </EmptyState>
        ) : (
          grouped.map((group) => (
            <div key={group.kind} className="acquisition-material-group">
              <h4>{materialKindLabels[group.kind]}</h4>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    <a href={materialHref(item.kind, item.id)}>
                      {item.label ?? "Unlabelled"}
                    </a>{" "}
                    <span className="acquisition-list__meta">
                      {item.botanical_identity_label} · {item.lifecycle}
                    </span>{" "}
                    <button
                      type="button"
                      className="button--link"
                      disabled={busy}
                      aria-label={`Unlink ${item.label ?? item.botanical_identity_label}`}
                      onClick={() => {
                        mutate(
                          (token) =>
                            unlinkMaterial(
                              detail.id,
                              item.kind,
                              item.id,
                              token,
                              capability,
                            ),
                          "Could not unlink. Retry.",
                        );
                      }}
                    >
                      Unlink
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      {editing && (
        <AcquisitionFormDialog
          title="Edit acquisition"
          initial={detail}
          onCancel={() => {
            setEditing(false);
          }}
          onSaved={(saved) => {
            setEditing(false);
            setLoad({ status: "ready", value: saved });
          }}
        />
      )}
      {linking && (
        <LinkMaterialDialog
          acquisitionId={detail.id}
          onCancel={() => {
            setLinking(false);
          }}
          onLinked={(saved) => {
            setLinking(false);
            setLoad({ status: "ready", value: saved });
          }}
        />
      )}
    </section>
  );
}

function AcquisitionFormDialog({
  title,
  initial,
  onSaved,
  onCancel,
}: {
  title: string;
  initial?: AcquisitionDetail;
  onSaved: (saved: AcquisitionDetail) => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const id = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    if (initial) return;
    const abort = new AbortController();
    previewAccession(capability, abort.signal)
      .then((preview) => {
        setNext(preview.next_accession_number);
      })
      .catch(() => {
        // Hint only.
      });
    return () => {
      abort.abort();
    };
  }, [capability, initial]);

  function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const token = activeCsrfToken(auth.state);
    if (!token) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" && value.trim() ? value.trim() : null;
    };
    const year = text("year");
    const body: AcquisitionCreate = {
      accession_number: text("accession_number"),
      provenance_type: (text("provenance_type") ?? "U") as ProvenanceType,
      received_on: year ? { precision: "year", year: Number(year) } : null,
      collector: text("collector"),
      collector_number: text("collector_number"),
      permit_reference: text("permit_reference"),
      notes: text("notes"),
    };
    if (initial?.received_on && year === String(initial.received_on.year))
      body.received_on = initial.received_on;
    setBusy(true);
    setError("");
    (initial
      ? updateAcquisition(initial.id, body, token, capability)
      : createAcquisition(body, token, capability)
    )
      .then(onSaved)
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(detailMessage(failure, "Could not save. Retry."));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <TaskDialog
      title={title}
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <h2>{title}</h2>
      <form className="acquisition-form" onSubmit={submit}>
        <div className="field">
          <label htmlFor={`${id}-number`}>Accession number</label>
          <input
            id={`${id}-number`}
            name="accession_number"
            maxLength={64}
            defaultValue={initial?.accession_number ?? ""}
            placeholder={next ? `Next: ${next}` : "Not recorded"}
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-type`}>ITF2 provenance type</label>
          <select
            id={`${id}-type`}
            name="provenance_type"
            defaultValue={initial?.provenance_type ?? "U"}
            disabled={busy}
          >
            {provenanceTypes.map((value) => (
              <option key={value} value={value}>
                {provenanceTypeLabels[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-year`}>Year received</label>
          <input
            id={`${id}-year`}
            name="year"
            inputMode="numeric"
            pattern="[0-9]{4}"
            defaultValue={initial?.received_on?.year ?? ""}
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-collector`}>Collector</label>
          <input
            id={`${id}-collector`}
            name="collector"
            maxLength={200}
            defaultValue={initial?.collector ?? ""}
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-collector-number`}>Collector number</label>
          <input
            id={`${id}-collector-number`}
            name="collector_number"
            maxLength={64}
            defaultValue={initial?.collector_number ?? ""}
            disabled={busy}
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-permit`}>Permit reference</label>
          <input
            id={`${id}-permit`}
            name="permit_reference"
            maxLength={255}
            defaultValue={initial?.permit_reference ?? ""}
            disabled={busy}
          />
        </div>
        <div className="field field--full">
          <label htmlFor={`${id}-notes`}>Notes</label>
          <textarea
            id={`${id}-notes`}
            name="notes"
            maxLength={20000}
            defaultValue={initial?.notes ?? ""}
            disabled={busy}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

const linkKinds: MaterialKind[] = [
  "plant",
  "plant_group",
  "seed_lot",
  "vegetative_lot",
];
const linkKindNames: Record<MaterialKind, string> = {
  plant: "Plant",
  plant_group: "Plant group",
  seed_lot: "Seed lot",
  vegetative_lot: "Cuttings lot",
};

interface LotRow {
  id: string;
  label: string | null;
  mother_plant_id?: string | null;
  mother_plant_group_id?: string | null;
}

function LinkMaterialDialog({
  acquisitionId,
  onLinked,
  onCancel,
}: {
  acquisitionId: string;
  onLinked: (saved: AcquisitionDetail) => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const id = useId();
  const [kind, setKind] = useState<MaterialKind>("plant");
  const [recordId, setRecordId] = useState("");
  const [choices, setChoices] = useState<ReferenceChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Only directly acquired records can hold an acquisition; derived ones inherit.
  const loadChoices = useCallback(
    async (
      value: MaterialKind,
      signal: AbortSignal,
    ): Promise<ReferenceChoice[]> => {
      if (value === "plant") {
        const rows = await listPlants(capability, signal);
        return rows
          .filter(
            (row) =>
              !row.originating_sowing_id &&
              !row.originating_propagation_attempt_id &&
              !row.originating_plant_group_id,
          )
          .map((row) => ({
            id: row.id,
            label: `${row.label ?? "Unlabelled plant"} · ${row.botanical_identity.display_label}`,
          }));
      }
      if (value === "plant_group") {
        const rows = await listPlantGroups(capability, signal);
        return rows
          .filter(
            (row) =>
              !row.originating_sowing_id &&
              !row.originating_propagation_attempt_id,
          )
          .map((row) => ({
            id: row.id,
            label: `${row.label ?? "Unlabelled plant group"} · ${row.botanical_identity.display_label}`,
          }));
      }
      if (value === "seed_lot") {
        const rows = await listSeedLots(capability, signal);
        return rows
          .filter(
            (row) => !row.producer_plant_id && !row.producer_plant_group_id,
          )
          .map((row) => ({
            id: row.id,
            label: `${row.label ?? "Unlabelled seed lot"} · ${row.botanical_identity.display_label}`,
          }));
      }
      const rows = await requestJson<LotRow[]>(
        "/api/v1/vegetative-lots?limit=200",
        { capability, signal },
      );
      return rows
        .filter((row) => !row.mother_plant_id && !row.mother_plant_group_id)
        .map((row) => ({
          id: row.id,
          label: row.label ?? "Unlabelled cuttings lot",
        }));
    },
    [capability],
  );

  useEffect(() => {
    const abort = new AbortController();
    loadChoices(kind, abort.signal)
      .then(setChoices)
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError("Could not load records.");
      });
    return () => {
      abort.abort();
    };
  }, [kind, loadChoices, sessionExpired]);

  return (
    <TaskDialog
      title="Link material"
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <h2>Link material</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const token = activeCsrfToken(auth.state);
          if (!token || !recordId) return;
          setBusy(true);
          setError("");
          linkMaterial(acquisitionId, kind, recordId, token, capability)
            .then(onLinked)
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else setError(detailMessage(failure, "Could not link. Retry."));
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <fieldset className="acquisition-link-kinds">
          <legend>Record type</legend>
          {linkKinds.map((value) => (
            <label className="checkbox-label" key={value}>
              <input
                type="radio"
                name={`${id}-kind`}
                checked={kind === value}
                disabled={busy}
                onChange={() => {
                  setKind(value);
                  setChoices(null);
                  setRecordId("");
                }}
              />
              {linkKindNames[value]}
            </label>
          ))}
        </fieldset>
        {choices ? (
          <ReferencePicker
            label={linkKindNames[kind]}
            required
            disabled={busy}
            value={recordId}
            onChange={setRecordId}
            choices={choices}
            help="Records raised from another record are not listed: they show their parent's acquisition."
          />
        ) : (
          !error && <p role="status">Loading records…</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || !recordId}>
            {busy ? "Linking…" : "Link"}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}

const templateHelpId = "accession-template-help";

function NumberingDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [template, setTemplate] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    Promise.all([
      getApplicationSettings(capability, abort.signal),
      previewAccession(capability, abort.signal),
    ])
      .then(([settings, preview]) => {
        setTemplate(settings.accession_template ?? "");
        setNext(preview.next_accession_number);
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError("Could not load the numbering settings.");
      });
    return () => {
      abort.abort();
    };
  }, [capability, sessionExpired]);

  return (
    <TaskDialog
      title="Accession numbering"
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <h2>Accession numbering</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const token = activeCsrfToken(auth.state);
          if (!token || template === null) return;
          setBusy(true);
          setError("");
          setMessage("");
          getApplicationSettings(capability)
            .then((latest) =>
              saveApplicationSettings(
                { ...latest, accession_template: template.trim() || null },
                token,
                capability,
              ),
            )
            .then(() => previewAccession(capability))
            .then((preview) => {
              setNext(preview.next_accession_number);
              setMessage("Numbering saved.");
            })
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else
                setError(
                  failure instanceof ApiError && failure.status === 422
                    ? "Use one {seq} or {seq:04}, at most one {year}, and no other braces."
                    : "Could not save. Retry.",
                );
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        <div className="field">
          <label htmlFor="accession-template">Accession number template</label>
          <input
            id="accession-template"
            maxLength={64}
            value={template ?? ""}
            disabled={busy || template === null}
            placeholder="e.g. {year}-{seq:04}"
            aria-describedby={templateHelpId}
            onChange={(event) => {
              setTemplate(event.currentTarget.value);
            }}
          />
          <FieldHelp id={templateHelpId}>
            {"{year}"} is the year received (or this year), {"{seq}"} counts up
            within each year; {"{seq:04}"} pads it to four digits. Leave empty
            to type numbers yourself. Changing it never renumbers existing
            acquisitions.
          </FieldHelp>
        </div>
        <p role="status">
          {next
            ? `Next number: ${next}`
            : "No template: numbers are typed by hand."}
        </p>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || template === null}>
            {busy ? "Saving…" : "Save numbering"}
          </button>
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </form>
    </TaskDialog>
  );
}
