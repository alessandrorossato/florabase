/**
 * ACQUISITION-001: the acquisition shown on a material record. A record created from a
 * parent shows its ancestor's acquisition read-only; a directly acquired record can link,
 * change or unlink its own.
 */
import { useEffect, useState } from "react";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  accessionLabel,
  acquisitionHref,
  linkMaterial,
  listAcquisitions,
  materialHref,
  unlinkMaterial,
  type Acquisition,
  type MaterialAcquisition,
  type MaterialKind,
} from "./api";
import "./acquisitions.css";

const sourceNames: Record<string, string> = {
  plant: "a plant",
  plant_group: "a plant group",
  seed_lot: "a seed lot",
  vegetative_lot: "a cuttings lot",
};

/** Read-only value for an Overview fact: the accession, linked to its acquisition. */
export function AcquisitionFact({
  acquisition,
}: {
  acquisition: MaterialAcquisition | null | undefined;
}) {
  if (!acquisition) return <>Not recorded</>;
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
              (inherited from{" "}
              <a
                href={materialHref(
                  acquisition.source_kind,
                  acquisition.source_id,
                )}
              >
                {sourceNames[acquisition.source_kind] ?? "a parent record"}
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

/** Edit-form row: the linked acquisition with "Change…" and "Unlink". */
export function LinkedAcquisition({
  kind,
  recordId,
  acquisition,
  disabled = false,
  onChanged,
}: {
  kind: MaterialKind;
  recordId: string;
  acquisition: MaterialAcquisition | null | undefined;
  disabled?: boolean;
  onChanged: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (acquisition?.inherited)
    return (
      <div className="field field--full linked-acquisition">
        <span className="linked-acquisition__label">Acquisition</span>
        <p>
          <AcquisitionFact acquisition={acquisition} />
        </p>
        <small className="field-help">
          This record comes from another record in your collection and shows
          that record's acquisition.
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
        else setError(errorMessage(failure, "Could not unlink. Retry."));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <div className="field field--full linked-acquisition">
      <span className="linked-acquisition__label">Acquisition</span>
      <p>
        <AcquisitionFact acquisition={acquisition} />
      </p>
      <div className="linked-acquisition__actions">
        <button
          type="button"
          className="button--secondary"
          disabled={disabled || busy}
          onClick={() => {
            setChoosing(true);
          }}
        >
          {acquisition ? "Change…" : "Link acquisition…"}
        </button>
        {acquisition && (
          <button
            type="button"
            className="button--secondary"
            disabled={disabled || busy}
            onClick={unlink}
          >
            Unlink
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {choosing && (
        <ChooseAcquisitionDialog
          current={acquisition?.id ?? ""}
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
        />
      )}
    </div>
  );
}

export function ChooseAcquisitionDialog({
  current,
  onChoose,
  onCancel,
}: {
  current: string;
  onChoose: (acquisitionId: string) => Promise<void>;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const [choices, setChoices] = useState<Acquisition[] | null>(null);
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
        else setError("Could not load acquisitions.");
      });
    return () => {
      abort.abort();
    };
  }, [capability, sessionExpired]);

  return (
    <TaskDialog
      title="Choose an acquisition"
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <h2>Choose an acquisition</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!value) return;
          setBusy(true);
          setError("");
          onChoose(value)
            .catch((failure: unknown) => {
              if (isExpectedAuthCancellation(failure)) return;
              if (failure instanceof ApiError && failure.status === 401)
                sessionExpired();
              else setError(errorMessage(failure, "Could not link. Retry."));
            })
            .finally(() => {
              setBusy(false);
            });
        }}
      >
        {choices ? (
          <ReferencePicker
            label="Acquisition"
            required
            disabled={busy}
            value={value}
            onChange={setValue}
            choices={choices.map((item) => ({
              id: item.id,
              label: accessionLabel(item),
              description: item.collector ?? undefined,
            }))}
            help={
              <>
                Create acquisitions on the{" "}
                <a href="#/acquisitions">Acquisitions</a> page.
              </>
            }
          />
        ) : (
          !error && <p role="status">Loading acquisitions…</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || !value}>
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
