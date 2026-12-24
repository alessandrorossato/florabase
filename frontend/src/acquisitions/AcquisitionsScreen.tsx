import { WriteOnly } from "../components/WriteOnly";
import { StaleNotice } from "../components/async/StaleNotice";
import { useFailingRefresh } from "../components/async/useFailingRefresh";
import { DetailLoading } from "../components/CollectionUI";
import { DirectorySkeleton } from "../components/async/Skeleton";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { useAsyncResource } from "../components/async/useAsyncResource";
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
import { useRef, useState } from "react";
import {
  ApiError,
  activeCsrfToken,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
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
import { EmptyState, ErrorState } from "../components/WorkspaceUI";
import { getApplicationSettings } from "../settings/api";
import {
  acquisitionHref,
  deleteAcquisition,
  getAcquisition,
  linkMaterial,
  listAcquisitions,
  materialHref,
  materialKindLabels,
  provenanceTypeLabels,
  provenanceTypes,
  unlinkMaterial,
  acquisitionErrorSpec,
  type AcquisitionDetail,
  type MaterialKind,
  type ProvenanceType,
} from "./api";
import { AcquisitionFormDialog } from "./AcquisitionFormDialog";
import { MaterialPicker, type PickedMaterial } from "./MaterialPicker";
import "./acquisitions.css";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });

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
  const [query, setQuery] = useState("");
  const [type, setType] = useState<ProvenanceType | "">("");
  const [creating, setCreating] = useState(startCreating);

  const { state, reload } = useAsyncResource({
    resourceKey: JSON.stringify([query, type]),
    load: async (owner, signal) => {
      // Typing in the search field asks once it pauses.
      await pause(200);
      signal.throwIfAborted();
      return listAcquisitions(
        { q: query, provenanceType: type },
        owner,
        signal,
      );
    },
  });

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
              <WriteOnly>
                <ActionButton
                  icon="add"
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  {t("acquisitionsScreen.newAcquisition")}
                </ActionButton>
              </WriteOnly>
            }
          />
        }
      />
      <NumberingLine />
      <AsyncBoundary
        state={state}
        onRetry={reload}
        loadingLabel={t("acquisitionsScreen.loadingAcquisitions")}
        skeleton={<DirectorySkeleton results="none" />}
        errorMessage={t("acquisitionsScreen.couldNotLoadAcquisitions")}
      >
        {(list) =>
          list.items.length === 0 ? (
            query || type ? (
              <EmptyState>
                {t("acquisitionsScreen.noAcquisitionMatchesTheseFilters")}
              </EmptyState>
            ) : (
              <div className="empty-state acquisitions-empty-state">
                <h2>{t("acquisitionsScreen.emptyHeading")}</h2>
                <p>{t("acquisitionsScreen.noAcquisitionsYetCreateOne")}</p>
                <WriteOnly>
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
                </WriteOnly>
              </div>
            )
          ) : (
            <ul
              className="acquisition-list"
              aria-label={t("acquisitionsScreen.acquisitions")}
            >
              {list.items.map((item) => (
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
          )
        }
      </AsyncBoundary>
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
    </section>
  );
}

/** How new acquisitions are numbered, with the way to change it (ORDER-002). */
function NumberingLine() {
  const { state: session } = useAuth();
  const { state } = useAsyncResource({
    resourceKey: "accession-template",
    load: getApplicationSettings,
  });
  const demoReadOnly =
    session.status === "authenticated" && session.session.demo_readonly;
  return (
    <p className="acquisitions-numbering">
      {state.status === "ready" && (
        <span>
          {state.value.accession_template
            ? t.rich("acquisitionsScreen.numbersFollow", {
                template: state.value.accession_template,
                code: (chunks) => <code>{chunks}</code>,
              })
            : t("acquisitionsScreen.numbersAreTyped")}
        </span>
      )}
      {!demoReadOnly && (
        <a href="#/recording-defaults">
          {t("acquisitionsScreen.changeInSettings")}
        </a>
      )}
    </p>
  );
}

function AcquisitionPage({ id }: { id: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const { state, reload, replace } = useAsyncResource({
    resourceKey: id,
    load: (owner, signal) => getAcquisition(id, owner, signal),
  });
  const staleRefresh = useFailingRefresh(state);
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

  if (state.status === "loading")
    return (
      <DetailLoading
        eyebrow={t("acquisitionsScreen.acquisition")}
        label={t("acquisitionsScreen.loadingAcquisition")}
        parents={[
          {
            label: t("acquisitionsScreen.acquisitions"),
            href: "#/acquisitions",
          },
        ]}
        visual={false}
      />
    );
  if (state.status === "error")
    return (
      <ErrorState onRetry={reload}>
        {t("acquisitionsScreen.couldNotLoadThisAcquisition")}
      </ErrorState>
    );
  const detail = state.value;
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
        reload();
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
      {staleRefresh && (
        <StaleNotice onRetry={reload} pending={state.refresh === "pending"} />
      )}
      <PageFrame
        title={detail.accession_number ?? t("acquisitionsScreen.acquisition")}
        titleId="acquisition-title"
        eyebrow={t("acquisitionsScreen.sourcing")}
        actions={
          <WriteOnly>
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
          </WriteOnly>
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
          <WriteOnly>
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
          </WriteOnly>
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
                    <WriteOnly>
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
                    </WriteOnly>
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
            replace(saved);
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
            replace(saved);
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
  const [record, setRecord] = useState<PickedMaterial | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);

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
          if (found.length || !record) return;
          setBusy(true);
          linkMaterial(acquisitionId, record.kind, record.id, token, capability)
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
          <button className="button--primary" type="submit" disabled={busy}>
            {busy
              ? t("acquisitionsScreen.linking")
              : t("acquisitionsScreen.link")}
          </button>
        }
      >
        <MaterialPicker
          value={record}
          onChange={(value) => {
            setErrors([]);
            setRecord(value);
          }}
          required
          disabled={busy}
        />
      </FormLayout>
    </TaskDialog>
  );
}
