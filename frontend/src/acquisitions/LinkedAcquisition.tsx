import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../components/form/formErrors";
/**
 * ACQUISITION-001: the acquisition shown on a material record. A record created from a
 * parent shows its ancestor's acquisition read-only; a directly acquired record can link,
 * change or unlink its own.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import { AcquisitionFormDialog } from "./AcquisitionFormDialog";
import {
  accessionLabel,
  acquisitionHref,
  acquisitionSubtitle,
  acquisitionTitle,
  linkMaterial,
  listAcquisitions,
  materialHref,
  unlinkMaterial,
  acquisitionErrorSpec,
  type Acquisition,
  type MaterialAcquisition,
  type MaterialKind,
} from "./api";
import "./acquisitions.css";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

const sourceNames: Record<string, string> = {
  plant: t("linkedAcquisition.aPlant"),
  plant_group: t("linkedAcquisition.aPlantGroup"),
  seed_lot: t("linkedAcquisition.aSeedLot"),
  vegetative_lot: t("linkedAcquisition.aCuttingsLot"),
};

/** Read-only value for an Overview fact: the accession, linked to its acquisition. */
export function AcquisitionFact({
  acquisition,
}: {
  acquisition: MaterialAcquisition | null | undefined;
}) {
  if (!acquisition) return <>{t("linkedAcquisition.notRecorded")}</>;
  return (
    <>
      <a href={acquisitionHref(acquisition.id)}>
        {accessionLabel(acquisition)}
      </a>
      {acquisition.inherited &&
        acquisition.source_kind &&
        acquisition.source_id && (
          <>
            {" "}
            <small>
              {t("linkedAcquisition.inheritedFrom")}{" "}
              <a
                href={materialHref(
                  acquisition.source_kind,
                  acquisition.source_id,
                )}
              >
                {sourceNames[acquisition.source_kind] ??
                  t("linkedAcquisition.aParentRecord")}
              </a>
              )
            </small>
          </>
        )}
    </>
  );
}

function errorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError) {
    const detail = (failure.body as { detail?: { message?: unknown } } | null)
      ?.detail;
    if (detail && typeof detail.message === "string") return detail.message;
  }
  return fallback;
}

const defaultRecordLabels: Record<MaterialKind, string> = {
  plant: t("acquisitionsScreen.plant"),
  plant_group: t("acquisitionsScreen.plantGroup"),
  seed_lot: t("acquisitionsScreen.seedLot"),
  vegetative_lot: t("acquisitionsScreen.cuttingsLot"),
};

/** Edit-form row: the linked acquisition with "Change…" and "Unlink". */
export function LinkedAcquisition({
  kind,
  recordId,
  recordLabel,
  acquisition,
  derived = false,
  disabled = false,
  onChanged,
  requestDeparture,
}: {
  kind: MaterialKind;
  recordId: string;
  recordLabel?: string;
  acquisition: MaterialAcquisition | null | undefined;
  derived?: boolean;
  disabled?: boolean;
  onChanged: () => void;
  requestDeparture?: (proceed: () => void) => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (acquisition?.inherited || derived)
    return (
      <div className="field field--full linked-acquisition">
        <span className="linked-acquisition__label">
          {t("linkedAcquisition.acquisition")}
        </span>
        {acquisition && (
          <p>
            <AcquisitionFact acquisition={acquisition} />
          </p>
        )}
        <small className="field-help">
          {acquisition?.inherited
            ? t("linkedAcquisition.thisRecordComesFromAnother")
            : t("linkedAcquisition.derivedWithoutAcquisition")}
        </small>
      </div>
    );

  function unlink() {
    const token = activeCsrfToken(auth.state);
    if (!token || !acquisition) return;
    setBusy(true);
    setError("");
    unlinkMaterial(acquisition.id, kind, recordId, token, capability)
      .then(onChanged)
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else
          setError(
            errorMessage(failure, t("linkedAcquisition.couldNotUnlinkRetry")),
          );
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <div className="field field--full linked-acquisition">
      <span className="linked-acquisition__label">
        {t("linkedAcquisition.acquisition")}
      </span>
      <p>
        <AcquisitionFact acquisition={acquisition} />
      </p>
      <div className="linked-acquisition__actions">
        <button
          ref={triggerRef}
          type="button"
          className="button--secondary"
          disabled={disabled || busy}
          onClick={() => {
            setChoosing(true);
          }}
        >
          {acquisition
            ? t("linkedAcquisition.change")
            : t("linkedAcquisition.linkAcquisition")}
        </button>
        {acquisition && (
          <button
            type="button"
            className="button--secondary"
            disabled={disabled || busy}
            onClick={unlink}
          >
            {t("linkedAcquisition.unlink")}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {choosing &&
        createPortal(
          <ChooseAcquisitionDialog
            current={acquisition?.id ?? ""}
            returnFocusTo={triggerRef}
            onCreateNew={() => {
              setChoosing(false);
              setCreating(true);
            }}
            onCancel={() => {
              setChoosing(false);
            }}
            onChoose={(acquisitionId) => {
              const token = activeCsrfToken(auth.state);
              if (!token) return Promise.resolve();
              return linkMaterial(
                acquisitionId,
                kind,
                recordId,
                token,
                capability,
              ).then(() => {
                setChoosing(false);
                onChanged();
              });
            }}
          />,
          document.body,
        )}
      {creating &&
        createPortal(
          <AcquisitionFormDialog
            title={t("acquisitionsScreen.newAcquisition")}
            requestDeparture={requestDeparture}
            initialMaterial={{
              kind,
              id: recordId,
              label:
                recordLabel && recordLabel.trim().length > 0
                  ? recordLabel.trim()
                  : defaultRecordLabels[kind],
            }}
            returnFocusTo={triggerRef}
            onCancel={() => {
              setCreating(false);
            }}
            onSaved={() => {
              setCreating(false);
              onChanged();
            }}
          />,
          document.body,
        )}
    </div>
  );
}

export function ChooseAcquisitionDialog({
  current,
  onChoose,
  onCancel,
  onCreateNew,
  returnFocusTo,
}: {
  current: string;
  onChoose: (acquisitionId: string) => Promise<void>;
  onCancel: () => void;
  onCreateNew?: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [choices, setChoices] = useState<Acquisition[] | null>(null);
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    listAcquisitions({ limit: 100 }, capability, abort.signal)
      .then((list) => {
        setChoices(list.items);
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoadFailed(true);
      });
    return () => {
      abort.abort();
    };
  }, [capability, sessionExpired]);

  return (
    <TaskDialog
      title={t("linkedAcquisition.chooseAnAcquisition")}
      dismissOnBackdrop
      returnFocusTo={returnFocusTo}
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <FormLayout
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const found = collectErrors(event.currentTarget);
          setErrors(found);
          if (found.length) return;
          setBusy(true);
          onChoose(value)
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else
                setErrors(
                  formErrorsFrom(failure, {
                    ...acquisitionErrorSpec,
                    fallback: t("linkedAcquisition.couldNotLinkRetry"),
                  }),
                );
            })
            .finally(() => {
              setBusy(false);
            });
        }}
        errors={errors}
        pending={busy}
        header={<h2>{t("linkedAcquisition.chooseAnAcquisition")}</h2>}
        cancel={
          <button
            type="button"
            className="button--secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {t("linkedAcquisition.cancel")}
          </button>
        }
        submit={
          <button
            className="button--primary"
            type="submit"
            disabled={busy || !choices}
          >
            {busy
              ? t("linkedAcquisition.linking")
              : t("linkedAcquisition.link")}
          </button>
        }
      >
        {choices ? (
          <ReferencePicker
            fieldName="acquisition_id"
            label={t("linkedAcquisition.acquisition")}
            required
            disabled={busy}
            value={value}
            onChange={setValue}
            choices={choices.map((item) => ({
              id: item.id,
              label: acquisitionTitle(item),
              description: acquisitionSubtitle(item),
            }))}
          />
        ) : loadFailed ? (
          <p role="alert">{t("linkedAcquisition.couldNotLoadAcquisitions")}</p>
        ) : (
          <p role="status">{t("linkedAcquisition.loadingAcquisitions")}</p>
        )}
        {onCreateNew && (
          <div className="linked-acquisition__actions">
            <button
              type="button"
              className="button--secondary"
              disabled={busy}
              onClick={onCreateNew}
            >
              {t("linkedAcquisition.newAcquisition")}
            </button>
          </div>
        )}
      </FormLayout>
    </TaskDialog>
  );
}
