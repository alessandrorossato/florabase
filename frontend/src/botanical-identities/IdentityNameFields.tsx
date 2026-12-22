import { useId } from "react";
import type { ProtectedRequestCapability } from "../auth/api";
import { Field } from "../components/form/Field";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import { CommonNamesField } from "./CommonNamesField";
import type { IdentityNameValues } from "./identityNameForm";
import { WfoNameInput } from "./WfoNameInput";
const t = getT(botanicalIdentitiesCatalog);

/** The names of a botanical identity, the same in every create and edit form. */
export function IdentityNameFields({
  values,
  onChange,
  disabled,
  suggestWith,
}: {
  values: IdentityNameValues;
  onChange: (patch: Partial<IdentityNameValues>) => void;
  disabled: boolean;
  /** Suggests names from the local WFO index while a new name is typed. */
  suggestWith?: ProtectedRequestCapability;
}) {
  const commonNamesId = useId();
  return (
    <>
      <Field
        name="scientific_name"
        className="field--full"
        label={t("botanicalIdentityScreen.scientificName")}
        help={t("botanicalIdentityScreen.thisStableCollectionLocalIdentity")}
        required
      >
        {(control) => {
          const input = {
            ...control,
            maxLength: 255,
            disabled,
            value: values.scientific_name,
            onChange: (event: { currentTarget: { value: string } }) => {
              onChange({ scientific_name: event.currentTarget.value });
            },
          };
          return suggestWith ? (
            <WfoNameInput {...input} capability={suggestWith} />
          ) : (
            <input {...input} />
          );
        }}
      </Field>
      <Field
        name="cultivar_name"
        label={t("botanicalIdentityScreen.cultivar")}
        help={t("botanicalIdentityScreen.enterTheCultivarWithoutQuotation")}
      >
        {(control) => (
          <input
            {...control}
            maxLength={120}
            disabled={disabled}
            value={values.cultivar_name}
            onChange={(event) => {
              onChange({ cultivar_name: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="cultivar_group" label={t("names.cultivarGroup")}>
        {(control) => (
          <input
            {...control}
            maxLength={120}
            placeholder={t("names.cultivarGroupPlaceholder")}
            disabled={disabled}
            value={values.cultivar_group}
            onChange={(event) => {
              onChange({ cultivar_group: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="trade_name" label={t("names.tradeName")}>
        {(control) => (
          <input
            {...control}
            maxLength={120}
            placeholder={t("names.tradeNamePlaceholder")}
            disabled={disabled}
            value={values.trade_name}
            onChange={(event) => {
              onChange({ trade_name: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <Field name="authorship" label={t("names.authorship")}>
        {(control) => (
          <input
            {...control}
            maxLength={255}
            placeholder={t("names.authorshipPlaceholder")}
            disabled={disabled}
            value={values.authorship}
            onChange={(event) => {
              onChange({ authorship: event.currentTarget.value });
            }}
          />
        )}
      </Field>
      <CommonNamesField
        idPrefix={commonNamesId}
        fieldName="common_names"
        value={values.common_names}
        onChange={(common_names) => {
          onChange({ common_names });
        }}
        disabled={disabled}
      />
    </>
  );
}
