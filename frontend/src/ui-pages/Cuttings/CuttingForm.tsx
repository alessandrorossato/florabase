import { PageFrame } from "../../components/PageFrame";
import { useId, useState, type ReactNode, type SyntheticEvent } from "react";
import type { components } from "../../api/schema";
import type { BotanicalIdentityResponse } from "../../botanical-identities/api";
import { botanicalIdentityChoice } from "../../botanical-identities/names";
import { Field, FieldGroup } from "../../components/form/Field";
import { FormLayout, FormSection } from "../../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
} from "../../components/form/formErrors";
import { ErrorState, LoadingState } from "../../components/WorkspaceUI";
import { useIdentityNames } from "../../components/recordPresentation";
import { useUnsavedChangesGuard } from "../../components/useUnsavedChangesGuard";
import {
  closeCollectionPage,
  setRecordRoute,
} from "../../components/recordNavigation";
import type { GeographicPlaceResponse } from "../../geographic-places/api";
import type { IdentificationQualifier } from "../../identifications/api";
import { ReadOnlyIdentityField } from "../../identifications/IdentificationCard";
import { formatQualifiedName } from "../../identifications/format";
import type { LocationResponse, LocationUsageScope } from "../../locations/api";
import { ProvenanceQuestion } from "../../acquisitions/ProvenanceQuestion";
import {
  acquisitionPayload,
  blankAccession,
  cuttingSource,
  revealedFields,
  type AccessionDraft,
  type ProvenanceAnswer,
} from "../../acquisitions/provenance";
import { OrderPicker } from "../../orders/OrderPicker";
import type { PlantGroupResponse, PlantResponse } from "../../plants/api";
import type { ProvenanceSiteResponse } from "../../provenance-sites/api";
import { PartialDateField } from "../../seed-lots/PartialDateField";
import { ReferencePicker } from "../../seed-lots/ReferencePicker";
import type { SupplierListResponse } from "../../suppliers/api";
import {
  attempts,
  cuttingErrorSpec,
  lots,
  oneLocation,
  materialLabels,
  useSaveCutting,
  sourceLabels,
  useCuttingData,
  withCodes,
  type CuttingQuantity,
  type LotWrite,
} from "./api";
import { setupErrors } from "./cuttingRules";
import { getT } from "../../i18n";
import { cuttingsCatalog } from "../../i18n/catalogs/cuttings";
const t = getT(cuttingsCatalog);

type Schema = components["schemas"];
type Setup = Schema["AttemptSetup"];
interface ChoiceItem {
  id: string;
  label: string;
}
type QtyMode = "unknown" | "exact" | "approximate";

export function Choice<T extends string>({
  name,
  label,
  value,
  items,
  onChange,
  disabled = false,
}: {
  name: string;
  label: string;
  value: T;
  items: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <Field name={name} label={label}>
      {(control) => (
        <select
          {...control}
          value={value}
          onChange={(event) => {
            onChange(event.currentTarget.value as T);
          }}
          disabled={disabled}
        >
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function TextField({
  name,
  label,
  value,
  onChange,
  maxLength = 255,
}: {
  name: string;
  label: string;
  value?: string | null;
  onChange: (value: string) => void;
  maxLength?: number;
}) {
  return (
    <Field name={name} label={label}>
      {(control) => (
        <input
          {...control}
          value={value ?? ""}
          maxLength={maxLength}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      )}
    </Field>
  );
}

export function NotesField({
  value,
  onChange,
}: {
  value?: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <Field name="notes" label={t("cuttingForm.notes")} className="field--full">
      {(control) => (
        <textarea
          {...control}
          maxLength={20_000}
          value={value ?? ""}
          onChange={(event) => {
            onChange(event.currentTarget.value);
          }}
        />
      )}
    </Field>
  );
}

export function CountField({
  name,
  label,
  value,
  onChange,
  minimum = 0,
}: {
  name: string;
  label: string;
  value?: number | null;
  onChange: (value: number | null) => void;
  minimum?: number;
}) {
  return (
    <Field name={name} label={label}>
      {(control) => (
        <input
          {...control}
          type="number"
          min={minimum}
          max={2_147_483_647}
          step={1}
          value={value ?? ""}
          onChange={(event) => {
            const next = event.currentTarget.valueAsNumber;
            onChange(Number.isFinite(next) ? next : null);
          }}
        />
      )}
    </Field>
  );
}

export function QuantityField({
  name,
  label,
  value,
  onChange,
  minimum = 1,
}: {
  name: string;
  label: string;
  value?: CuttingQuantity | null;
  onChange: (value: CuttingQuantity | null) => void;
  minimum?: number;
}) {
  const mode: QtyMode = value
    ? value.is_approximate
      ? "approximate"
      : "exact"
    : "unknown";
  return (
    <FieldGroup name={name} label={label} className="cutting-quantity">
      <Choice
        name={`${name}.is_approximate`}
        label={t("cuttingForm.precision", { label })}
        value={mode}
        items={[
          { id: "unknown", label: t("cuttingForm.unknown") },
          { id: "exact", label: t("cuttingForm.exactCount") },
          { id: "approximate", label: t("cuttingForm.approximateCount") },
        ]}
        onChange={(next: QtyMode) => {
          onChange(
            next === "unknown"
              ? null
              : {
                  value: value?.value ?? Math.max(1, minimum),
                  is_approximate: next === "approximate",
                },
          );
        }}
      />
      {value && (
        <CountField
          name={`${name}.value`}
          label={t("cuttingForm.count", { label })}
          minimum={minimum}
          value={value.value}
          onChange={(next) => {
            onChange({ ...value, value: next ?? 0 });
          }}
        />
      )}
    </FieldGroup>
  );
}

export function LocationField({
  name = "location_id",
  scope,
  value,
  onChange,
  disabled = false,
}: {
  name?: string;
  scope: LocationUsageScope;
  value?: string | null;
  onChange: (value: string | null) => void;
  disabled?: boolean;
}) {
  const [locations, retry] =
    useCuttingData<LocationResponse[]>("/api/v1/locations");
  if (locations.state === "error")
    return (
      <ErrorState onRetry={retry}>
        {t("cuttingForm.couldNotLoadLocations")}
      </ErrorState>
    );
  return (
    <ReferencePicker
      fieldName={name}
      label={t("cuttingForm.location")}
      value={value ?? ""}
      disabled={disabled || locations.state === "loading"}
      choices={
        locations.state === "ready"
          ? locations.value
              .filter((item) => item.usage_scopes.includes(scope))
              .map((item) => ({
                id: item.id,
                label: item.display_path,
                retired: item.retired_at != null,
              }))
          : []
      }
      onChange={(next) => {
        onChange(next || null);
      }}
      help={t("cuttingForm.chooseALocationWithThe")}
    />
  );
}

export function AttemptSetupFields({
  setup,
  onChange,
  disabled,
  sameDate = false,
  showQuantity = true,
  prefix = "",
}: {
  setup: Setup;
  onChange: (value: Setup) => void;
  disabled: boolean;
  sameDate?: boolean;
  showQuantity?: boolean;
  /** Where the setup sits in the request, such as "propagation_attempt.". */
  prefix?: string;
}) {
  const id = useId();
  return (
    <>
      <TextField
        name={`${prefix}label`}
        label={t("cuttingForm.attemptLabel")}
        value={setup.label}
        onChange={(label) => {
          onChange({ ...setup, label });
        }}
      />
      {!sameDate && (
        <PartialDateField
          fieldName={`${prefix}started_on`}
          id={`${id}-started`}
          label={t("cuttingForm.startedOn")}
          value={setup.started_on ?? null}
          disabled={disabled}
          onChange={(started_on) => {
            onChange({ ...setup, started_on });
          }}
        />
      )}
      {showQuantity && (
        <QuantityField
          name={`${prefix}quantity`}
          label={t("cuttingForm.startingQuantity")}
          value={setup.quantity}
          onChange={(quantity) => {
            onChange({ ...setup, quantity });
          }}
        />
      )}
      <LocationField
        name={`${prefix}location_id`}
        scope="propagation_attempts"
        value={setup.location_id}
        disabled={disabled}
        onChange={(location_id) => {
          onChange({ ...setup, location_id });
        }}
      />
      <TextField
        name={`${prefix}substrate`}
        label={t("cuttingForm.substrate")}
        maxLength={500}
        value={setup.substrate}
        onChange={(substrate) => {
          onChange({ ...setup, substrate });
        }}
      />
      <TextField
        name={`${prefix}hormone_treatment`}
        label={t("cuttingForm.hormoneTreatment")}
        maxLength={500}
        value={setup.hormone_treatment}
        onChange={(hormone_treatment) => {
          onChange({ ...setup, hormone_treatment });
        }}
      />
      <TextField
        name={`${prefix}container`}
        label={t("cuttingForm.container")}
        maxLength={500}
        value={setup.container}
        onChange={(container) => {
          onChange({ ...setup, container });
        }}
      />
      <TextField
        name={`${prefix}environment`}
        label={t("cuttingForm.environment")}
        maxLength={500}
        value={setup.environment}
        onChange={(environment) => {
          onChange({ ...setup, environment });
        }}
      />
      {(["temperature_min_c", "temperature_max_c"] as const).map((key) => (
        <Field
          key={key}
          name={`${prefix}${key}`}
          label={`${
            key === "temperature_min_c"
              ? t("cuttingForm.minimum")
              : t("cuttingForm.maximum")
          } ${t("cuttingForm.temperatureC")}`}
        >
          {(control) => (
            <input
              {...control}
              type="number"
              min={-50}
              max={70}
              step={0.01}
              value={setup[key] ?? ""}
              onChange={(event) => {
                onChange({
                  ...setup,
                  [key]: event.currentTarget.value || null,
                });
              }}
            />
          )}
        </Field>
      ))}
    </>
  );
}

const choices = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((id) => ({ id, label: labels[id] }));

function MotherPicker({
  lot,
  change,
  disabled,
  preserveIdentity = false,
}: {
  lot: LotWrite;
  change: (lot: LotWrite) => void;
  disabled: boolean;
  preserveIdentity?: boolean;
}) {
  const [kind, setKind] = useState<"plant" | "plant_group">(
    lot.mother_plant_group_id ? "plant_group" : "plant",
  );
  const identityNames = useIdentityNames();
  const [data, retry] = useCuttingData<(PlantResponse | PlantGroupResponse)[]>(
    kind === "plant" ? "/api/v1/plants" : "/api/v1/plant-groups",
  );
  return (
    <>
      <Choice
        name="mother_kind"
        label={t("cuttingForm.motherRecordType")}
        value={kind}
        items={[
          { id: "plant", label: t("cuttingForm.plant") },
          { id: "plant_group", label: t("cuttingForm.plantGroup") },
        ]}
        disabled={disabled}
        onChange={(next: "plant" | "plant_group") => {
          setKind(next);
          change({
            ...lot,
            mother_plant_id: null,
            mother_plant_group_id: null,
          });
        }}
      />
      {data.state === "error" && (
        <ErrorState onRetry={retry}>
          {t("cuttingForm.couldNotLoadMotherSpecimens")}
        </ErrorState>
      )}
      <ReferencePicker
        fieldName="mother"
        label={t("cuttingForm.motherSpecimen")}
        disabled={disabled || data.state !== "ready"}
        value={
          (kind === "plant"
            ? lot.mother_plant_id
            : lot.mother_plant_group_id) ?? ""
        }
        choices={
          data.state === "ready"
            ? data.value
                .filter(
                  (item) =>
                    !["reversed", "reintegrated"].includes(item.lifecycle),
                )
                .map((item) => ({
                  id: item.id,
                  label: item.label ?? item.botanical_identity.display_label,
                  ...identityNames(
                    item.botanical_identity_id,
                    item.label ?? item.botanical_identity.display_label,
                  ),
                }))
            : []
        }
        onChange={(id) => {
          const mother =
            data.state === "ready"
              ? data.value.find((item) => item.id === id)
              : undefined;
          change({
            ...lot,
            mother_plant_id: kind === "plant" ? id || null : null,
            mother_plant_group_id: kind === "plant_group" ? id || null : null,
            botanical_identity_id: preserveIdentity
              ? lot.botanical_identity_id
              : (mother?.botanical_identity_id ?? lot.botanical_identity_id),
          });
        }}
      />
    </>
  );
}

function ExternalOriginFields({
  lot,
  change,
  disabled,
  showSupplier = true,
  showPlace = true,
}: {
  lot: LotWrite;
  change: (lot: LotWrite) => void;
  disabled: boolean;
  /** ACQUISITION-001: the create question reveals only the fields its answer needs. */
  showSupplier?: boolean;
  showPlace?: boolean;
}) {
  const [suppliers, retrySuppliers] =
    useCuttingData<SupplierListResponse[]>("/api/v1/suppliers");
  const [places, retryPlaces] = useCuttingData<GeographicPlaceResponse[]>(
    "/api/v1/geographic-places",
  );
  const [sites, retrySites] = useCuttingData<ProvenanceSiteResponse[]>(
    "/api/v1/provenance-sites",
  );
  function picker(
    label: string,
    items: ChoiceItem[],
    key: "supplier_id" | "material_provenance_place_id" | "provenance_site_id",
  ) {
    return (
      <ReferencePicker
        fieldName={key}
        label={label}
        choices={items}
        value={lot[key] ?? ""}
        onChange={(value) => {
          change({ ...lot, [key]: value || null });
        }}
        disabled={disabled}
      />
    );
  }
  return (
    <>
      {showSupplier && suppliers.state === "error" && (
        <ErrorState onRetry={retrySuppliers}>
          {t("cuttingForm.couldNotLoadSuppliers")}
        </ErrorState>
      )}
      {showSupplier &&
        picker(
          t("cuttingForm.supplier"),
          suppliers.state === "ready"
            ? suppliers.value.map((item) => ({ id: item.id, label: item.name }))
            : [],
          "supplier_id",
        )}
      {showSupplier && lot.source_kind === "purchased" && (
        <OrderPicker
          value={lot.order_id ?? ""}
          disabled={disabled}
          supplierId={lot.supplier_id ?? ""}
          onChange={(orderId) => {
            change({ ...lot, order_id: orderId || null });
          }}
          independentFields={
            <p className="field-help">
              {t("cuttingForm.linkThePurchaseTransactionFor")}
            </p>
          }
        />
      )}
      {showPlace && places.state === "error" && (
        <ErrorState onRetry={retryPlaces}>
          {t("cuttingForm.couldNotLoadGeographicPlaces")}
        </ErrorState>
      )}
      {showPlace &&
        picker(
          t("cuttingForm.geographicPlace"),
          places.state === "ready"
            ? places.value.map((item) => ({
                id: item.id,
                label: item.display_path,
              }))
            : [],
          "material_provenance_place_id",
        )}
      {showPlace && sites.state === "error" && (
        <ErrorState onRetry={retrySites}>
          {t("cuttingForm.couldNotLoadProvenanceSites")}
        </ErrorState>
      )}
      {showPlace &&
        picker(
          t("cuttingForm.provenanceSite"),
          sites.state === "ready"
            ? sites.value.map((item) => ({ id: item.id, label: item.name }))
            : [],
          "provenance_site_id",
        )}
    </>
  );
}

/** ACQUISITION-001: the create form's answer to "Where did it come from?". */
export interface LotProvenance {
  answer: ProvenanceAnswer;
  accession: AccessionDraft;
  onChange: (answer: ProvenanceAnswer, accession: AccessionDraft) => void;
}

export function LotFields({
  lot,
  change,
  disabled,
  identityReadOnly,
  children,
  locationField,
  provenance,
  wild = false,
}: {
  lot: LotWrite;
  change: (lot: LotWrite) => void;
  disabled: boolean;
  /** Create only: replaces the Source choice with the provenance question. */
  provenance?: LotProvenance;
  /** Edit only: the lot has its own W acquisition, so "Self-collected" reads as wild. */
  wild?: boolean;
  /** Edit mode (MOVE-001): wraps the picker in the read-only Move… field. */
  locationField?: (picker: ReactNode) => ReactNode;
  identityReadOnly?: {
    qualifier?: IdentificationQualifier;
    onReidentify?: () => void;
  };
  children: ReactNode;
}) {
  const [identities, retryIdentities] = useCuttingData<
    BotanicalIdentityResponse[]
  >("/api/v1/botanical-identities");
  const knownMother = Boolean(lot.mother_plant_id ?? lot.mother_plant_group_id);
  const currentIdentity =
    identities.state === "ready"
      ? identities.value.find((item) => item.id === lot.botanical_identity_id)
      : undefined;

  return (
    <>
      {identities.state === "loading" && (
        <LoadingState>
          {t("cuttingForm.loadingBotanicalIdentities")}
        </LoadingState>
      )}
      {identities.state === "error" && (
        <ErrorState onRetry={retryIdentities}>
          {t("cuttingForm.couldNotLoadBotanicalIdentities")}
        </ErrorState>
      )}
      <FormSection id="source" title={t("cuttingForm.sourceAndMaterial")}>
        <Choice
          name="material_type"
          label={t("cuttingForm.materialType")}
          items={choices(materialLabels)}
          value={lot.material_type}
          onChange={(material_type) => {
            change({ ...lot, material_type });
          }}
        />
        {provenance ? (
          <ProvenanceQuestion
            answer={provenance.answer}
            onAnswer={(answer) => {
              const shown = revealedFields(answer);
              provenance.onChange(answer, provenance.accession);
              change({
                ...lot,
                source_kind: cuttingSource(answer),
                source_detail: answer === "other" ? lot.source_detail : null,
                mother_plant_id: null,
                mother_plant_group_id: null,
                supplier_id: shown.supplier ? lot.supplier_id : null,
                order_id: shown.order ? lot.order_id : null,
                material_provenance_place_id: shown.place
                  ? lot.material_provenance_place_id
                  : null,
                provenance_site_id: shown.place ? lot.provenance_site_id : null,
              });
            }}
            accession={provenance.accession}
            onAccession={(accession) => {
              provenance.onChange(provenance.answer, accession);
            }}
            inherits={knownMother}
            disabled={disabled}
            slots={{
              own: (
                <MotherPicker
                  lot={lot}
                  change={change}
                  disabled={disabled}
                  preserveIdentity={Boolean(identityReadOnly)}
                />
              ),
              detail: (
                <TextField
                  name="source_detail"
                  label={t("cuttingForm.sourceDetail")}
                  value={lot.source_detail}
                  onChange={(source_detail) => {
                    change({ ...lot, source_detail });
                  }}
                />
              ),
              supplier: (
                <ExternalOriginFields
                  lot={lot}
                  change={change}
                  disabled={disabled}
                  showSupplier
                  showPlace={revealedFields(provenance.answer).place}
                />
              ),
              place: revealedFields(provenance.answer).supplier ? undefined : (
                <ExternalOriginFields
                  lot={lot}
                  change={change}
                  disabled={disabled}
                  showSupplier={false}
                />
              ),
            }}
          />
        ) : (
          <>
            <Choice
              name="source_kind"
              label={t("cuttingForm.source")}
              items={choices(
                wild
                  ? {
                      ...sourceLabels,
                      self_collected: t("cuttingForm.collectedInTheWild"),
                    }
                  : sourceLabels,
              )}
              value={lot.source_kind}
              onChange={(source_kind) => {
                change({
                  ...lot,
                  source_kind,
                  source_detail: null,
                  mother_plant_id: null,
                  mother_plant_group_id: null,
                  supplier_id: null,
                  order_id: null,
                  material_provenance_place_id: null,
                  provenance_site_id: null,
                });
              }}
            />
            {lot.source_kind === "collection_produced" ? (
              <MotherPicker
                lot={lot}
                change={change}
                disabled={disabled}
                preserveIdentity={Boolean(identityReadOnly)}
              />
            ) : (
              <ExternalOriginFields
                lot={lot}
                change={change}
                disabled={disabled}
              />
            )}
            {lot.source_kind === "other" && (
              <TextField
                name="source_detail"
                label={t("cuttingForm.sourceDetail")}
                value={lot.source_detail}
                onChange={(source_detail) => {
                  change({ ...lot, source_detail });
                }}
              />
            )}
          </>
        )}
        {identityReadOnly ? (
          <ReadOnlyIdentityField
            displayLabel={
              currentIdentity
                ? formatQualifiedName(
                    currentIdentity.display_label,
                    identityReadOnly.qualifier,
                  )
                : t("cuttingForm.loadingBotanicalIdentity")
            }
            disabled={disabled}
            onReidentify={identityReadOnly.onReidentify}
          />
        ) : (
          <ReferencePicker
            fieldName="botanical_identity_id"
            label={t("cuttingForm.botanicalIdentity")}
            required={!knownMother}
            value={lot.botanical_identity_id ?? ""}
            disabled={disabled || identities.state !== "ready"}
            choices={
              identities.state === "ready"
                ? identities.value.map((item) => botanicalIdentityChoice(item))
                : []
            }
            onChange={(value) => {
              change({ ...lot, botanical_identity_id: value || null });
            }}
            help={
              knownMother && !lot.botanical_identity_id
                ? t("cuttingForm.defaultsToTheMotherSpecimen")
                : undefined
            }
          />
        )}
        <TextField
          name="label"
          label={t("cuttingForm.materialLotLabel")}
          value={lot.label}
          onChange={(label) => {
            change({ ...lot, label });
          }}
        />
        <PartialDateField
          fieldName="taken_on"
          id="cuttings-taken"
          label={t("cuttingForm.takenOrAcquiredOn")}
          value={lot.taken_on ?? null}
          disabled={disabled}
          onChange={(taken_on) => {
            change({ ...lot, taken_on });
          }}
        />
        {children}
        {(() => {
          const picker = (
            <LocationField
              scope="vegetative_lots"
              value={lot.location_id}
              disabled={disabled}
              onChange={(location_id) => {
                change({ ...lot, location_id });
              }}
            />
          );
          return locationField ? locationField(picker) : picker;
        })()}
        <NotesField
          value={lot.notes}
          onChange={(notes) => {
            change({ ...lot, notes });
          }}
        />
      </FormSection>
    </>
  );
}

export function CuttingForm({
  token,
  identityId,
  sourceId,
  sourceType,
}: {
  token: string;
  identityId?: string;
  sourceId?: string;
  sourceType?: "plant" | "plant_group";
}) {
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("cuttingForm.leaveThisFormAndDiscard"),
  });
  const [lot, setLot] = useState<LotWrite>({
    botanical_identity_id: identityId,
    material_type: "stem_cutting",
    source_kind: sourceId ? "collection_produced" : "unknown",
    mother_plant_id: sourceType === "plant" ? sourceId : undefined,
    mother_plant_group_id: sourceType === "plant_group" ? sourceId : undefined,
  });
  const [provenance, setProvenance] = useState<{
    answer: ProvenanceAnswer;
    accession: AccessionDraft;
  }>({ answer: sourceId ? "own" : "unknown", accession: blankAccession() });
  const [immediate, setImmediate] = useState(Boolean(sourceId));
  const [sameDate, setSameDate] = useState(true);
  const [useAll, setUseAll] = useState(true);
  const [setup, setSetup] = useState<Setup>({});
  const [remainder, setRemainder] = useState<CuttingQuantity | null>(null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<FormError[]>([]);
  const saveCutting = useSaveCutting(token);
  const knownMother = Boolean(lot.mother_plant_id ?? lot.mother_plant_group_id);
  const useExactLotCount =
    useAll && lot.initial_quantity?.is_approximate === false;

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    if (pending) return;
    const own = immediate ? setupErrors(setup, "propagation_attempt.") : [];
    if (!lot.botanical_identity_id && !knownMother)
      own.push({
        field: "botanical_identity_id",
        message: t("cuttingForm.selectABotanicalIdentityOr"),
      });
    const found = collectErrors(event.currentTarget, own);
    setErrors(found);
    if (found.length) return;
    setPending(true);
    // ACQUISITION-001: the inline acquisition, only when the answer records one.
    const acquisition = knownMother
      ? null
      : acquisitionPayload(provenance.answer, provenance.accession);
    const lotPayload: LotWrite = acquisition ? { ...lot, acquisition } : lot;
    try {
      if (immediate) {
        const result = await saveCutting<Schema["AttemptTransitionResponse"]>(
          `${attempts}/fast-create`,
          {
            vegetative_lot: lotPayload,
            source_adjustment: useAll
              ? { mode: "use_all" }
              : { mode: "partial", resulting_quantity: remainder },
            propagation_attempt: {
              ...setup,
              started_on: sameDate
                ? (lot.taken_on ?? null)
                : (setup.started_on ?? null),
              quantity: useExactLotCount
                ? lot.initial_quantity
                : (setup.quantity ?? null),
            },
          },
        );
        setRecordRoute(
          `#/cuttings/attempts/${result.propagation_attempt.id}`,
          true,
        );
      } else {
        const result = await saveCutting<Schema["VegetativeLotResponse"]>(
          lots,
          lotPayload,
        );
        setRecordRoute(`#/cuttings/lots/${result.id}`, true);
      }
    } catch (reason) {
      setErrors(
        formErrorsFrom(
          reason,
          // With an attempt there are two locations, and the code does not say which.
          immediate ? cuttingErrorSpec : withCodes(oneLocation),
        ),
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section
      aria-labelledby="cuttings-create-title"
      className="workspace ui-page"
    >
      <PageFrame
        titleId="cuttings-create-title"
        title={
          sourceId
            ? t("cuttingForm.takeCuttings")
            : t("cuttingForm.takeOrAddCuttings")
        }
        eyebrow={t("cuttingForm.cuttings")}
      />
      <FormLayout
        errors={errors}
        pending={pending}
        onSubmit={(event) => {
          void submit(event);
        }}
        cancel={
          <button
            className="button--secondary"
            type="button"
            disabled={pending}
            onClick={() => {
              unsavedGuard.confirm(true, () => {
                closeCollectionPage("#/cuttings");
              });
            }}
          >
            {t("cuttingForm.cancel")}
          </button>
        }
        submit={
          <button className="button--primary" type="submit" disabled={pending}>
            {pending ? t("cuttingForm.saving") : t("cuttingForm.saveCuttings")}
          </button>
        }
      >
        <fieldset disabled={pending} className="form-layout__fields">
          <LotFields
            lot={lot}
            change={setLot}
            disabled={pending}
            provenance={{
              ...provenance,
              onChange: (answer, accession) => {
                setProvenance({ answer, accession });
              },
            }}
          >
            <QuantityField
              name="initial_quantity"
              label={t("cuttingForm.initialLotQuantity")}
              value={lot.initial_quantity}
              onChange={(initial_quantity) => {
                setLot({ ...lot, initial_quantity });
              }}
            />
          </LotFields>
          <FormSection id="rooting" title={t("cuttingForm.rootingSetup")}>
            <label className="checkbox-label field--full">
              <input
                type="checkbox"
                checked={immediate}
                onChange={(event) => {
                  setImmediate(event.currentTarget.checked);
                }}
              />{" "}
              {t("cuttingForm.startRootingAttemptImmediately")}
            </label>
            {immediate && (
              <>
                <label className="checkbox-label field--full">
                  <input
                    type="checkbox"
                    checked={useAll}
                    onChange={(event) => {
                      setUseAll(event.currentTarget.checked);
                    }}
                  />{" "}
                  {t("cuttingForm.useAllCuttingsInThis")}
                </label>
                <label className="checkbox-label field--full">
                  <input
                    type="checkbox"
                    checked={sameDate}
                    onChange={(event) => {
                      setSameDate(event.currentTarget.checked);
                    }}
                  />{" "}
                  {t("cuttingForm.useTheTakenOrAcquired")}
                </label>
                {!useAll && lot.initial_quantity?.is_approximate && (
                  <QuantityField
                    name="source_adjustment.resulting_quantity"
                    label={t("cuttingForm.confirmedRemainingQuantity")}
                    value={remainder}
                    onChange={setRemainder}
                  />
                )}
                <AttemptSetupFields
                  prefix="propagation_attempt."
                  setup={setup}
                  showQuantity={!useExactLotCount}
                  onChange={setSetup}
                  disabled={pending}
                  sameDate={sameDate}
                />
              </>
            )}
          </FormSection>
        </fieldset>
      </FormLayout>
      {unsavedGuard.dialog}
    </section>
  );
}
