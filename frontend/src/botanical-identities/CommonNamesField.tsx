import { FieldError } from "../components/form/Field";
import { useFieldError } from "../components/form/formContext";
import { useState } from "react";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import {
  COMMON_NAME_LANGUAGE_CODES,
  type CommonNameDraft,
  nextCommonNameDraftId,
} from "./names";
import "./common-names-field.css";

const t = getT(botanicalIdentitiesCatalog);

interface CommonNamesFieldProps {
  idPrefix: string;
  value: CommonNameDraft[];
  onChange: (next: CommonNameDraft[]) => void;
  disabled?: boolean;
  /** Form key for errors in a FormLayout. */
  fieldName?: string;
}

export function CommonNamesField({
  idPrefix,
  value,
  onChange,
  disabled = false,
  fieldName,
}: CommonNamesFieldProps) {
  const error = useFieldError(fieldName, t("commonNames.label"));
  const [emptyRowId] = useState(() => nextCommonNameDraftId());
  const rows: CommonNameDraft[] =
    value.length > 0
      ? value
      : [{ id: emptyRowId, name: "", language: "", is_preferred: true }];

  function addRow() {
    const base =
      value.length > 0
        ? value
        : [
            {
              id: emptyRowId,
              name: "",
              language: "",
              is_preferred: true,
            },
          ];
    const hasPreferredForBlank = base.some(
      (row) => row.language === "" && row.is_preferred,
    );
    onChange([
      ...base,
      {
        id: nextCommonNameDraftId(),
        name: "",
        language: "",
        is_preferred: !hasPreferredForBlank,
      },
    ]);
  }

  function updateRow(id: string, patch: Partial<CommonNameDraft>) {
    if (value.length === 0 && id === emptyRowId) {
      onChange([
        {
          id: emptyRowId,
          name: "",
          language: "",
          is_preferred: true,
          ...patch,
        },
      ]);
      return;
    }
    onChange(
      value.map((row) => {
        if (row.id === id) {
          return { ...row, ...patch };
        }
        return row;
      }),
    );
  }

  function togglePreferred(id: string) {
    if (value.length === 0 && id === emptyRowId) return;
    const target = value.find((row) => row.id === id);
    if (!target) return;
    const nextPreferred = !target.is_preferred;
    onChange(
      value.map((row) => {
        if (row.id === id) {
          return { ...row, is_preferred: nextPreferred };
        }
        if (
          nextPreferred &&
          row.language === target.language &&
          row.is_preferred
        ) {
          return { ...row, is_preferred: false };
        }
        return row;
      }),
    );
  }

  function removeRow(id: string) {
    if (value.length === 0 && id === emptyRowId) return;
    onChange(value.filter((row) => row.id !== id));
  }

  return (
    <div className="field common-names-field" data-field={fieldName}>
      <div className="common-names-field__header">
        <span className="common-names-field__label">
          {t("commonNames.label")}
        </span>
        <p className="field-help common-names-field__help">
          {t("commonNames.emptyHint")}
        </p>
      </div>
      <ul className="common-names-list">
        {rows.map((row, index) => (
          <li key={row.id} className="common-names-row">
            <input
              id={`${idPrefix}-common-name-${String(index)}`}
              type="text"
              maxLength={160}
              value={row.name}
              aria-invalid={error.describedBy !== undefined || undefined}
              aria-describedby={error.describedBy}
              disabled={disabled}
              placeholder={t("commonNames.namePlaceholder")}
              aria-label={
                index === 0
                  ? t("commonNames.namePlaceholder")
                  : t("commonNames.nameAriaLabel", {
                      index: index + 1,
                    })
              }
              onChange={(event) => {
                updateRow(row.id, { name: event.target.value });
              }}
            />
            <select
              id={`${idPrefix}-common-lang-${String(index)}`}
              value={row.language}
              disabled={disabled}
              aria-label={t("commonNames.languageAriaLabel", {
                index: index + 1,
              })}
              onChange={(event) => {
                const nextLang = event.target.value;
                const alreadyPreferredInTarget = value.some(
                  (other) =>
                    other.id !== row.id &&
                    other.language === nextLang &&
                    other.is_preferred,
                );
                updateRow(row.id, {
                  language: nextLang,
                  is_preferred: alreadyPreferredInTarget
                    ? false
                    : row.is_preferred,
                });
              }}
            >
              <option value="">{t("commonNames.languageUnlabelled")}</option>
              {COMMON_NAME_LANGUAGE_CODES.map((code) => (
                <option key={code} value={code}>
                  {code.toUpperCase()}
                </option>
              ))}
              {row.language &&
                !COMMON_NAME_LANGUAGE_CODES.includes(
                  row.language as (typeof COMMON_NAME_LANGUAGE_CODES)[number],
                ) && (
                  <option value={row.language}>
                    {row.language.toUpperCase()}
                  </option>
                )}
            </select>
            <button
              type="button"
              className={`button--secondary common-names-row__preferred${row.is_preferred ? " is-preferred" : ""}`}
              aria-pressed={row.is_preferred}
              aria-label={t("commonNames.preferredAriaLabel", {
                index: index + 1,
              })}
              title={t("commonNames.preferredTitle")}
              disabled={disabled}
              onClick={() => {
                togglePreferred(row.id);
              }}
            >
              {t("commonNames.preferred")}
            </button>
            {value.length > 0 && (
              <button
                type="button"
                className="button--quiet common-names-row__remove"
                aria-label={t("commonNames.removeAriaLabel", {
                  index: index + 1,
                })}
                disabled={disabled}
                onClick={() => {
                  removeRow(row.id);
                }}
              >
                {t("commonNames.remove")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <FieldError id={error.errorId} messages={error.messages} />
      <div className="common-names-field__actions">
        <button
          type="button"
          className="button--secondary common-names-field__add"
          onClick={addRow}
          disabled={disabled}
        >
          {t("commonNames.add")}
        </button>
      </div>
    </div>
  );
}
