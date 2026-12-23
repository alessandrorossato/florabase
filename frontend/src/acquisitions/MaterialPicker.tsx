/**
 * Chooses one directly acquired record: its type, then the record. Linking a chosen record and
 * listing several of them belong to the forms that use it.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { ApiError, isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { FieldGroup } from "../components/form/Field";
import { useIdentityNames } from "../components/recordPresentation";
import { listPlantGroups, listPlants } from "../plants/api";
import { listSeedLots } from "../seed-lots/api";
import { ReferencePicker } from "../seed-lots/ReferencePicker";
import type { components } from "../api/schema";
import type { MaterialKind } from "./api";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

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

type Linked = components["schemas"]["MaterialAcquisition"] | null;

/** A record has one acquisition, so choosing one that has it already moves it: say so. */
function withAcquisition(label: string, linked?: Linked) {
  if (!linked) return label;
  return `${label} · ${
    linked.accession_number
      ? t("acquisitionForm.alreadyIn", { number: linked.accession_number })
      : t("acquisitionForm.alreadyInAnother")
  }`;
}

interface LotRow {
  id: string;
  botanical_identity_id: string;
  label: string | null;
  mother_plant_id?: string | null;
  mother_plant_group_id?: string | null;
  acquisition?: Linked;
}

interface MaterialChoice {
  id: string;
  label: string;
  identityId: string;
}

export interface PickedMaterial {
  kind: MaterialKind;
  id: string;
  label: string;
}

export function MaterialPicker({
  value,
  onChange,
  required = false,
  disabled,
  exclude = [],
}: {
  value: PickedMaterial | null;
  onChange: (value: PickedMaterial | null) => void;
  required?: boolean;
  disabled: boolean;
  /** Records already chosen by the form. */
  exclude?: PickedMaterial[];
}) {
  const { capability, sessionExpired } = useAuth();
  const id = useId();
  const [kind, setKind] = useState<MaterialKind>("plant");
  const [loadFailed, setLoadFailed] = useState(false);
  const [choices, setChoices] = useState<MaterialChoice[] | null>(null);
  const identityNames = useIdentityNames();

  // Only directly acquired records can hold an acquisition; derived ones inherit.
  const loadChoices = useCallback(
    async (
      value: MaterialKind,
      signal: AbortSignal,
    ): Promise<MaterialChoice[]> => {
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
            label: withAcquisition(
              `${row.label ?? t("acquisitionsScreen.unlabelledPlant")} · ${row.botanical_identity.display_label}`,
              row.acquisition,
            ),
            identityId: row.botanical_identity_id,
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
            label: withAcquisition(
              `${row.label ?? t("acquisitionsScreen.unlabelledPlantGroup")} · ${row.botanical_identity.display_label}`,
              row.acquisition,
            ),
            identityId: row.botanical_identity_id,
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
            label: withAcquisition(
              `${row.label ?? t("acquisitionsScreen.unlabelledSeedLot")} · ${row.botanical_identity.display_label}`,
              row.acquisition,
            ),
            identityId: row.botanical_identity_id,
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
          label: withAcquisition(
            row.label ?? t("acquisitionsScreen.unlabelledCuttingsLot"),
            row.acquisition,
          ),
          identityId: row.botanical_identity_id,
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
    <>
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
              disabled={disabled}
              onChange={() => {
                setKind(value);
                setChoices(null);
                setLoadFailed(false);
                onChange(null);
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
          required={required}
          disabled={disabled}
          value={value?.id ?? ""}
          onChange={(chosen) => {
            const choice = choices.find((item) => item.id === chosen);
            onChange(choice ? { kind, id: chosen, label: choice.label } : null);
          }}
          choices={choices
            .filter(
              (choice) =>
                !exclude.some(
                  (item) => item.kind === kind && item.id === choice.id,
                ),
            )
            .map(({ identityId, ...choice }) => ({
              ...choice,
              ...identityNames(identityId, choice.label),
            }))}
          help={t("acquisitionsScreen.recordsRaisedFromAnotherRecord")}
        />
      ) : loadFailed ? (
        <p role="alert">{t("acquisitionsScreen.couldNotLoadRecords")}</p>
      ) : (
        <p role="status">{t("acquisitionsScreen.loadingRecords")}</p>
      )}
    </>
  );
}
