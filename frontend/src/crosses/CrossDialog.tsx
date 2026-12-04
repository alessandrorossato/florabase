/**
 * CROSS-001 "Record a cross…": the seed parent is the record the dialog opens from; the pollen
 * parent is a collection Plant or Plant group, an external parent, or open / unknown / self.
 */
import { useEffect, useId, useRef, useState } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldLabel } from "../components/FieldLabel";
import { TaskDialog } from "../components/TaskDialog";
import { OccurrenceDateChoice } from "../events/OccurrenceDateChoice";
import { listPlantGroups, listPlants } from "../plants/api";
import { localDay } from "../schedule/calendar";
import { hasDateDraft, invalidDateControls } from "../seed-lots/dateControls";
import type { PartialDate } from "../seed-lots/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import {
  createCross,
  crossError,
  listExternalParents,
  pollenKindLabels,
  type Cross,
  type CrossCreate,
  type ExternalParent,
  type ParentKind,
  type PollenKind,
} from "./api";
import "./crosses.css";

const POLLEN_KINDS: PollenKind[] = [
  "plant",
  "plant_group",
  "external",
  "open",
  "unknown",
  "self",
];

const HISTORICAL = new Set(["reversed", "reintegrated"]);

function todayDate(): PartialDate {
  const [year, month, day] = localDay().split("-").map(Number);
  return { precision: "day", year, month, day };
}

interface Choice {
  id: string;
  label: string;
}

export function CrossDialog({
  seedParent,
  onDone,
  onCancel,
}: {
  seedParent: { kind: ParentKind; id: string; label: string };
  onDone: (cross: Cross) => void;
  onCancel: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const id = useId();
  const dateForm = useRef<HTMLFormElement>(null);
  const [kind, setKind] = useState<PollenKind>("plant");
  const [pollenId, setPollenId] = useState("");
  const [external, setExternal] = useState("");
  const [externals, setExternals] = useState<ExternalParent[]>([]);
  const [occurredOn, setOccurredOn] = useState<PartialDate | null>(todayDate);
  const [code, setCode] = useState("");
  const [notes, setNotes] = useState("");
  const [choices, setChoices] = useState<{
    plant: Choice[];
    plant_group: Choice[];
  } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!authorized) return;
    const abort = new AbortController();
    void Promise.all([
      listPlants(capability, abort.signal),
      listPlantGroups(capability, abort.signal),
    ])
      .then(([plants, groups]) => {
        const usable = <T extends { id: string; lifecycle: string }>(
          rows: T[],
          parentKind: ParentKind,
        ) =>
          rows.filter(
            (row) =>
              !HISTORICAL.has(row.lifecycle) &&
              !(parentKind === seedParent.kind && row.id === seedParent.id),
          );
        setChoices({
          plant: usable(plants, "plant").map((row) => ({
            id: row.id,
            label: `${row.label ?? "Unlabelled plant"} · ${row.botanical_identity.display_label}`,
          })),
          plant_group: usable(groups, "plant_group").map((row) => ({
            id: row.id,
            label: `${row.label ?? "Unlabelled plant group"} · ${row.botanical_identity.display_label}`,
          })),
        });
        setLoadError(false);
      })
      .catch((failure: unknown) => {
        if (abort.signal.aborted || isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setLoadError(true);
      });
    return () => {
      abort.abort();
    };
  }, [
    attempt,
    authorized,
    capability,
    seedParent.id,
    seedParent.kind,
    sessionExpired,
  ]);

  useEffect(() => {
    if (!authorized || kind !== "external") return;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void listExternalParents(external, capability, abort.signal)
        .then(setExternals)
        .catch(() => {
          // Suggestions only; typing a new name still works.
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [authorized, capability, external, kind]);

  const pollenReady =
    kind === "plant" || kind === "plant_group"
      ? Boolean(pollenId)
      : kind === "external"
        ? Boolean(external.trim())
        : true;

  function pollenPayload(): CrossCreate["pollen"] {
    if (kind === "plant" || kind === "plant_group")
      return { kind, id: pollenId };
    if (kind === "external") {
      const name = external.trim();
      const known = externals.find(
        (row) => row.name.toLowerCase() === name.toLowerCase(),
      );
      return known
        ? { kind, external_parent_id: known.id }
        : { kind, external_parent: { name } };
    }
    return { kind };
  }

  function submit() {
    if (dateForm.current) {
      const invalid = invalidDateControls(dateForm.current);
      if (invalid.length > 0 || hasDateDraft(dateForm.current) || !occurredOn) {
        setError("Choose when the pollination happened.");
        invalid[0]?.focus();
        return;
      }
    }
    if (!occurredOn || !pollenReady) return;
    setBusy(true);
    setError("");
    void createCross(
      {
        seed_parent: { kind: seedParent.kind, id: seedParent.id },
        pollen: pollenPayload(),
        occurred_on: occurredOn,
        code: code.trim() || null,
        notes: notes.trim() || null,
        status: "pollinated",
      },
      activeCsrfToken(auth.state),
      capability,
    )
      .then(onDone)
      .catch((failure: unknown) => {
        if (isExpectedAuthCancellation(failure)) return;
        if (failure instanceof ApiError && failure.status === 401) {
          sessionExpired();
          return;
        }
        setError(crossError(failure, "Could not record the cross. Retry."));
      })
      .finally(() => {
        setBusy(false);
      });
  }

  return (
    <TaskDialog
      title="Record a cross"
      className="cross-dialog"
      dismissOnBackdrop
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <h2>Record a cross</h2>
      <p>
        Seed parent: <strong>{seedParent.label}</strong>. Seed harvested from it
        later can be linked to this cross, so its offspring show both parents.
      </p>
      <form
        ref={dateForm}
        className="cross-form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className="cross-pollen-kinds">
          <legend>Pollen parent</legend>
          {POLLEN_KINDS.map((value) => (
            <label key={value}>
              <input
                type="radio"
                name={`${id}-pollen`}
                value={value}
                checked={kind === value}
                disabled={busy}
                onChange={() => {
                  setKind(value);
                  setPollenId("");
                  setError("");
                }}
              />
              {pollenKindLabels[value]}
            </label>
          ))}
        </fieldset>
        {(kind === "plant" || kind === "plant_group") &&
          (choices ? (
            <ReferencePicker
              label={kind === "plant" ? "Pollen Plant" : "Pollen Plant group"}
              value={pollenId}
              choices={choices[kind]}
              disabled={busy}
              required
              onChange={setPollenId}
            />
          ) : loadError ? (
            <p role="alert">
              Could not load plants.{" "}
              <button
                type="button"
                onClick={() => {
                  setAttempt((value) => value + 1);
                }}
              >
                Retry
              </button>
            </p>
          ) : (
            <p role="status">Loading plants…</p>
          ))}
        {kind === "external" && (
          <div className="field">
            <FieldLabel htmlFor={`${id}-external`}>
              Clone or cultivar name
            </FieldLabel>
            <input
              id={`${id}-external`}
              list={`${id}-external-list`}
              maxLength={255}
              value={external}
              disabled={busy}
              placeholder="e.g. Hoya 'Splash'"
              onChange={(event) => {
                setExternal(event.currentTarget.value);
              }}
            />
            <datalist id={`${id}-external-list`}>
              {externals.map((row) => (
                <option key={row.id} value={row.name} />
              ))}
            </datalist>
            <p className="field-help">
              A parent outside the collection. An existing name is reused.
            </p>
          </div>
        )}
        {kind === "self" && (
          <p className="field-help">
            Pollen from the seed parent itself; no second parent is added.
          </p>
        )}
        <OccurrenceDateChoice
          id={`${id}-date`}
          value={occurredOn}
          disabled={busy}
          initialChoice="today"
          unknownUnavailable="A cross is always dated; choose an approximate month or year if unsure."
          onChange={setOccurredOn}
        />
        <div className="field">
          <FieldLabel htmlFor={`${id}-code`}>Cross code</FieldLabel>
          <input
            id={`${id}-code`}
            maxLength={64}
            value={code}
            disabled={busy}
            placeholder="Optional, e.g. 2026-07"
            onChange={(event) => {
              setCode(event.currentTarget.value);
            }}
          />
        </div>
        <div className="field">
          <FieldLabel htmlFor={`${id}-notes`}>Method notes</FieldLabel>
          <textarea
            id={`${id}-notes`}
            maxLength={20000}
            value={notes}
            disabled={busy}
            onChange={(event) => {
              setNotes(event.currentTarget.value);
            }}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || !pollenReady}>
            {busy ? "Recording…" : "Record cross"}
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
