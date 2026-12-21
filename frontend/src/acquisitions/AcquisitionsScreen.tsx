import { Field, FieldGroup } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
import { PageFrame } from "../components/PageFrame";
/**
 * ACQUISITION-001: acquisitions list and detail. An acquisition groups the materials received
 * together (accession number, ITF2 provenance type, wild-collection data). Supplier, order and
 * provenance stay on each material.
 */
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  requestJson,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ActionButton } from "../components/Action";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { DeleteRefusalBlocker } from "../components/deleteRefusal";
import {
  DirectoryFilterSelect,
  DirectoryTools,
} from "../components/DirectoryTools";
import { DirectorySearch, OverflowMenu } from "../components/ReferenceUI";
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
  acquisitionErrorSpec,
  type AcquisitionCreate,
  type AcquisitionDetail,
  type AcquisitionList,
  type MaterialKind,
  type ProvenanceType,
} from "./api";
import "./acquisitions.css";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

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
  if (!date) return t("acquisitionsScreen.notRecorded");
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
    <section
      aria-labelledby="acquisitions-title"
      className="workspace ui-page acquisitions-page"
    >
      <PageFrame
        title={t("acquisitionsScreen.acquisitions")}
        titleId="acquisitions-title"
        eyebrow={t("acquisitionsScreen.sourcing")}
        description={t("acquisitionsScreen.accessionNumbersItf2ProvenanceAnd")}
        directory
        tools={
          <DirectoryTools
            name={t("acquisitionsScreen.acquisitions")}
            search={
              <DirectorySearch
                id="acquisition-search"
                label={t("acquisitionsScreen.searchAcquisitions")}
                placeholder={t("acquisitionsScreen.accessionCollectorOrNumber")}
                value={query}
                onChange={setQuery}
                maxLength={200}
              />
            }
            activeFilters={
              type
                ? [
                    {
                      label: t("acquisitionsScreen.itf2Provenance"),
                      value: provenanceTypeLabels[type],
                      onRemove: () => {
                        setType("");
                      },
                    },
                  ]
                : []
            }
            onReset={() => {
              setType("");
            }}
            filters={
              <DirectoryFilterSelect
                label={t("acquisitionsScreen.itf2Provenance")}
                value={type}
                options={[
                  { value: "" as const, label: t("acquisitionsScreen.any") },
                  ...provenanceTypes.map((value) => ({
                    value,
                    label: provenanceTypeLabels[value],
                  })),
                ]}
                onChange={setType}
              />
            }
            actions={
              <>
                <button
                  type="button"
                  className="button--secondary"
                  onClick={() => {
                    setNumbering(true);
                  }}
                >
                  {t("acquisitionsScreen.accessionNumbering")}
                </button>
                <ActionButton
                  icon="add"
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  {t("acquisitionsScreen.newAcquisition")}
                </ActionButton>
              </>
            }
          />
        }
      />
      {load.status === "loading" ? (
        <LoadingState>
          {t("acquisitionsScreen.loadingAcquisitions")}
        </LoadingState>
      ) : load.status === "error" ? (
        <ErrorState
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        >
          {t("acquisitionsScreen.couldNotLoadAcquisitions")}
        </ErrorState>
      ) : load.value.items.length === 0 ? (
        query || type ? (
          <EmptyState>
            {t("acquisitionsScreen.noAcquisitionMatchesTheseFilters")}
          </EmptyState>
        ) : (
          <div className="empty-state acquisitions-empty-state">
            <h2>{t("acquisitionsScreen.emptyHeading")}</h2>
            <p>{t("acquisitionsScreen.noAcquisitionsYetCreateOne")}</p>
            <div className="actions">
              <ActionButton
                icon="add"
                onClick={() => {
                  setCreating(true);
                }}
              >
                {t("acquisitionsScreen.newAcquisition")}
              </ActionButton>
            </div>
          </div>
        )
      ) : (
        <ul
          className="acquisition-list"
          aria-label={t("acquisitionsScreen.acquisitions")}
        >
          {load.value.items.map((item) => (
            <li key={item.id}>
              <a href={acquisitionHref(item.id)}>
                <strong>
                  {item.accession_number ??
                    t("acquisitionsScreen.noAccessionNumber")}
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
          title={t("acquisitionsScreen.newAcquisition")}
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
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBlockers, setDeleteBlockers] = useState<DeleteRefusalBlocker[]>(
    [],
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const moreTrigger = useRef<HTMLButtonElement>(null);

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
    return (
      <LoadingState>{t("acquisitionsScreen.loadingAcquisition")}</LoadingState>
    );
  if (load.status === "error")
    return (
      <ErrorState
        onRetry={() => {
          setAttempt((value) => value + 1);
        }}
      >
        {t("acquisitionsScreen.couldNotLoadThisAcquisition")}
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
        if (isExpectedAuthCancellation(failure) || isDemoReadOnlyError(failure))
          return;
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
      <PageFrame
        title={detail.accession_number ?? t("acquisitionsScreen.acquisition")}
        titleId="acquisition-title"
        eyebrow={t("acquisitionsScreen.sourcing")}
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
              {t("acquisitionsScreen.edit")}
            </button>
            <OverflowMenu
              ariaLabel={t("acquisitionsScreen.moreAcquisitionActions")}
              disabled={busy}
              triggerRef={moreTrigger}
            >
              <button
                type="button"
                className="button--danger"
                disabled={busy}
                onClick={() => {
                  setDeleteError("");
                  setDeleteBlockers([]);
                  setDeleting(true);
                }}
              >
                {t("acquisitionsScreen.delete")}
              </button>
            </OverflowMenu>
          </>
        }
      />
      <p>
        <a href="#/acquisitions">{t("acquisitionsScreen.allAcquisitions")}</a>
      </p>
      {error && <p role="alert">{error}</p>}
      <dl className="acquisition-facts">
        <dt>{t("acquisitionsScreen.itf2Provenance")}</dt>
        <dd>{provenanceTypeLabels[detail.provenance_type]}</dd>
        <dt>{t("acquisitionsScreen.received")}</dt>
        <dd>{receivedLabel(detail)}</dd>
        <dt>{t("acquisitionsScreen.collector")}</dt>
        <dd>
          {[detail.collector, detail.collector_number]
            .filter(Boolean)
            .join(" · ") || t("acquisitionsScreen.notRecorded")}
        </dd>
        <dt>{t("acquisitionsScreen.permitReference")}</dt>
        <dd>
          {detail.permit_reference ?? t("acquisitionsScreen.notRecorded")}
        </dd>
        {detail.notes && (
          <>
            <dt>{t("acquisitionsScreen.notes")}</dt>
            <dd className="acquisition-facts__notes">{detail.notes}</dd>
          </>
        )}
      </dl>
      <section aria-labelledby="acquisition-materials">
        <div className="acquisition-materials__header">
          <h3 id="acquisition-materials">
            {t("acquisitionsScreen.linkedMaterials")}
          </h3>
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={() => {
              setLinking(true);
            }}
          >
            {t("acquisitionsScreen.linkMaterial")}
          </button>
        </div>
        {grouped.length === 0 ? (
          <EmptyState>
            {t("acquisitionsScreen.noMaterialIsLinkedYet")}
          </EmptyState>
        ) : (
          grouped.map((group) => (
            <div key={group.kind} className="acquisition-material-group">
              <h4>{materialKindLabels[group.kind]}</h4>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    <a href={materialHref(item.kind, item.id)}>
                      {item.label ?? t("acquisitionsScreen.unlabelled")}
                    </a>{" "}
                    <span className="acquisition-list__meta">
                      {item.botanical_identity_label} · {item.lifecycle}
                    </span>{" "}
                    <button
                      type="button"
                      className="button--quiet"
                      disabled={busy}
                      aria-label={t("acquisitionsScreen.unlink", {
                        value: item.label ?? item.botanical_identity_label,
                      })}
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
                          t("acquisitionsScreen.couldNotUnlinkRetry"),
                        );
                      }}
                    >
                      {t("acquisitionsScreen.unlinkPlain")}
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
          title={t("acquisitionsScreen.editAcquisition")}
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
      {deleting && (
        <ConfirmDialog
          title={t("acquisitionsScreen.deleteAcquisition")}
          description={t(
            "acquisitionsScreen.deleteThisAcquisitionLinkedRecords",
          )}
          confirmLabel={t("acquisitionsScreen.delete")}
          pendingLabel={t("acquisitionsScreen.deleting")}
          cancelLabel={t("acquisitionsScreen.cancel")}
          pending={busy}
          error={deleteError}
          blockers={deleteBlockers}
          returnFocusTo={moreTrigger}
          onConfirm={() => {
            const token = activeCsrfToken(auth.state);
            if (!token || busy) return;
            setBusy(true);
            setDeleteError("");
            setDeleteBlockers([]);
            deleteAcquisition(detail.id, token, capability)
              .then(() => {
                setRecordRoute("#/acquisitions");
              })
              .catch((failure: unknown) => {
                if (
                  isExpectedAuthCancellation(failure) ||
                  isDemoReadOnlyError(failure)
                )
                  return;
                if (failure instanceof ApiError && failure.status === 401)
                  sessionExpired();
                else {
                  setDeleteError(
                    detailMessage(
                      failure,
                      t("acquisitionsScreen.couldNotDeleteRetry"),
                    ),
                  );
                  if (
                    failure instanceof ApiError &&
                    failure.status === 409 &&
                    detail.materials.length > 0
                  ) {
                    setDeleteBlockers([
                      {
                        label: t("acquisitionsScreen.linkedMaterialsCount", {
                          count: detail.materials.length,
                        }),
                      },
                    ]);
                  }
                }
              })
              .finally(() => {
                setBusy(false);
              });
          }}
          onClose={() => {
            setDeleting(false);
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
  const [errors, setErrors] = useState<FormError[]>([]);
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
    const found = collectErrors(
      event.currentTarget,
      year && !/^[0-9]{4}$/.test(year)
        ? [
            {
              field: "received_on.year",
              message: t("acquisitionsScreen.enterFourDigits"),
            },
          ]
        : [],
    );
    setErrors(found);
    if (found.length) return;
    setBusy(true);
    (initial
      ? updateAcquisition(initial.id, body, token, capability)
      : createAcquisition(body, token, capability)
    )
      .then(onSaved)
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setErrors(formErrorsFrom(failure, acquisitionErrorSpec));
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
      <FormLayout
        className="acquisition-form"
        onSubmit={submit}
        errors={errors}
        pending={busy}
        header={<h2>{title}</h2>}
        cancel={
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {t("acquisitionsScreen.cancel")}
          </button>
        }
        submit={
          <button className="button--primary" type="submit" disabled={busy}>
            {busy
              ? t("acquisitionsScreen.saving")
              : t("acquisitionsScreen.save")}
          </button>
        }
      >
        <Field
          name="accession_number"
          id={`${id}-number`}
          label={t("acquisitionsScreen.accessionNumber")}
        >
          {(control) => (
            <input
              {...control}
              name="accession_number"
              maxLength={64}
              defaultValue={initial?.accession_number ?? ""}
              placeholder={
                next
                  ? t("acquisitionsScreen.next", { next })
                  : t("acquisitionsScreen.notRecorded")
              }
              disabled={busy}
            />
          )}
        </Field>
        <Field
          name="provenance_type"
          id={`${id}-type`}
          label={t("acquisitionsScreen.itf2ProvenanceType")}
        >
          {(control) => (
            <select
              {...control}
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
          )}
        </Field>
        <Field
          name="received_on.year"
          id={`${id}-year`}
          label={t("acquisitionsScreen.yearReceived")}
        >
          {(control) => (
            <input
              {...control}
              name="year"
              inputMode="numeric"
              pattern="[0-9]{4}"
              defaultValue={initial?.received_on?.year ?? ""}
              disabled={busy}
            />
          )}
        </Field>
        <Field
          name="collector"
          id={`${id}-collector`}
          label={t("acquisitionsScreen.collector")}
        >
          {(control) => (
            <input
              {...control}
              name="collector"
              maxLength={200}
              defaultValue={initial?.collector ?? ""}
              disabled={busy}
            />
          )}
        </Field>
        <Field
          name="collector_number"
          id={`${id}-collector-number`}
          label={t("acquisitionsScreen.collectorNumber")}
        >
          {(control) => (
            <input
              {...control}
              name="collector_number"
              maxLength={64}
              defaultValue={initial?.collector_number ?? ""}
              disabled={busy}
            />
          )}
        </Field>
        <Field
          name="permit_reference"
          id={`${id}-permit`}
          label={t("acquisitionsScreen.permitReference")}
        >
          {(control) => (
            <input
              {...control}
              name="permit_reference"
              maxLength={255}
              defaultValue={initial?.permit_reference ?? ""}
              disabled={busy}
            />
          )}
        </Field>
        <Field
          name="notes"
          id={`${id}-notes`}
          label={t("acquisitionsScreen.notes")}
          className="field--full"
        >
          {(control) => (
            <textarea
              {...control}
              name="notes"
              maxLength={20000}
              defaultValue={initial?.notes ?? ""}
              disabled={busy}
            />
          )}
        </Field>
      </FormLayout>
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
  plant: t("acquisitionsScreen.plant"),
  plant_group: t("acquisitionsScreen.plantGroup"),
  seed_lot: t("acquisitionsScreen.seedLot"),
  vegetative_lot: t("acquisitionsScreen.cuttingsLot"),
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [choices, setChoices] = useState<ReferenceChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);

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
            label: `${row.label ?? t("acquisitionsScreen.unlabelledPlant")} · ${row.botanical_identity.display_label}`,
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
            label: `${row.label ?? t("acquisitionsScreen.unlabelledPlantGroup")} · ${row.botanical_identity.display_label}`,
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
            label: `${row.label ?? t("acquisitionsScreen.unlabelledSeedLot")} · ${row.botanical_identity.display_label}`,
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
          label: row.label ?? t("acquisitionsScreen.unlabelledCuttingsLot"),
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
        else setLoadFailed(true);
      });
    return () => {
      abort.abort();
    };
  }, [kind, loadChoices, sessionExpired]);

  return (
    <TaskDialog
      title={t("acquisitionsScreen.linkMaterialPlain")}
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <FormLayout
        onSubmit={(event) => {
          event.preventDefault();
          const token = activeCsrfToken(auth.state);
          if (!token) return;
          const found = collectErrors(event.currentTarget);
          setErrors(found);
          if (found.length) return;
          setBusy(true);
          linkMaterial(acquisitionId, kind, recordId, token, capability)
            .then(onLinked)
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else
                setErrors(
                  formErrorsFrom(failure, {
                    ...acquisitionErrorSpec,
                    fallback: t("acquisitionsScreen.couldNotLinkRetry"),
                  }),
                );
            })
            .finally(() => {
              setBusy(false);
            });
        }}
        errors={errors}
        pending={busy}
        header={<h2>{t("acquisitionsScreen.linkMaterialPlain")}</h2>}
        cancel={
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {t("acquisitionsScreen.cancel")}
          </button>
        }
        submit={
          <button
            className="button--primary"
            type="submit"
            disabled={busy || !choices}
          >
            {busy
              ? t("acquisitionsScreen.linking")
              : t("acquisitionsScreen.link")}
          </button>
        }
      >
        <FieldGroup
          name="kind"
          label={t("acquisitionsScreen.recordType")}
          className="acquisition-link-kinds"
        >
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
                  setLoadFailed(false);
                  setErrors([]);
                  setRecordId("");
                }}
              />
              {linkKindNames[value]}
            </label>
          ))}
        </FieldGroup>
        {choices ? (
          <ReferencePicker
            fieldName="record_id"
            label={linkKindNames[kind]}
            required
            disabled={busy}
            value={recordId}
            onChange={setRecordId}
            choices={choices}
            help={t("acquisitionsScreen.recordsRaisedFromAnotherRecord")}
          />
        ) : loadFailed ? (
          <p role="alert">{t("acquisitionsScreen.couldNotLoadRecords")}</p>
        ) : (
          <p role="status">{t("acquisitionsScreen.loadingRecords")}</p>
        )}
      </FormLayout>
    </TaskDialog>
  );
}

function NumberingDialog({ onClose }: { onClose: () => void }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [template, setTemplate] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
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
        else
          setErrors([
            {
              field: null,
              message: t("acquisitionsScreen.couldNotLoadTheNumbering"),
            },
          ]);
      });
    return () => {
      abort.abort();
    };
  }, [capability, sessionExpired]);

  return (
    <TaskDialog
      title={t("acquisitionsScreen.accessionNumberingPlain")}
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <FormLayout
        onSubmit={(event) => {
          event.preventDefault();
          const token = activeCsrfToken(auth.state);
          if (!token || template === null) return;
          setErrors([]);
          setBusy(true);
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
              setMessage(t("acquisitionsScreen.numberingSaved"));
            })
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else
                setErrors(
                  failure instanceof ApiError && failure.status === 422
                    ? [
                        {
                          field: "accession_template",
                          message: t("acquisitionsScreen.numberTemplateRules"),
                        },
                      ]
                    : formErrorsFrom(failure, acquisitionErrorSpec),
                );
            })
            .finally(() => {
              setBusy(false);
            });
        }}
        errors={errors}
        pending={busy}
        header={<h2>{t("acquisitionsScreen.accessionNumberingPlain")}</h2>}
        cancel={
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onClose}
          >
            {t("acquisitionsScreen.close")}
          </button>
        }
        submit={
          <button
            className="button--primary"
            type="submit"
            disabled={busy || template === null}
          >
            {busy
              ? t("acquisitionsScreen.saving")
              : t("acquisitionsScreen.saveNumbering")}
          </button>
        }
      >
        <Field
          name="accession_template"
          id="accession-template"
          label={t("acquisitionsScreen.accessionNumberTemplate")}
          help={t("acquisitionsScreen.numberTemplateHelp")}
        >
          {(control) => (
            <input
              {...control}
              maxLength={64}
              value={template ?? ""}
              disabled={busy || template === null}
              placeholder={t("acquisitionsScreen.numberTemplateExample")}
              onChange={(event) => {
                setTemplate(event.currentTarget.value);
              }}
            />
          )}
        </Field>
        <p role="status">
          {next
            ? t("acquisitionsScreen.nextNumber", { next })
            : t("acquisitionsScreen.noTemplateNumbersAreTyped")}
        </p>
        {message && <p role="status">{message}</p>}
      </FormLayout>
    </TaskDialog>
  );
}
