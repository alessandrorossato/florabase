import { useId, useState, type ReactNode, type SyntheticEvent } from "react";

import { previewAccession } from "../acquisitions/api";
import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { useServerCapability } from "../mobile/capabilities";
import { DEFAULT_GROWING_SEASON_MONTHS } from "../schedule/recurrence";
import { formatDate } from "../i18n/format";
import {
  getApplicationSettings,
  updateApplicationSettings,
  type ApplicationSettings,
} from "./api";
import {
  SettingRow,
  SettingRowsSkeleton,
  SettingsGroup,
  SettingsPage,
} from "./SettingsPage";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

const COMMON_CURRENCIES = ["EUR", "USD", "GBP", "CHF"];
const OTHER = "other";

interface RecordingDefaults {
  settings: ApplicationSettings;
  /** The number the server gives next with the saved template. */
  next: string | null;
}

/** The first number of this year with a template that is not saved yet, or null if it is wrong. */
function templateExample(template: string): string | null {
  const sequences = template.match(/\{seq(?::0[1-9])?\}/g) ?? [];
  const years = template.match(/\{year\}/g) ?? [];
  const rest = template.replace(/\{seq(?::0[1-9])?\}|\{year\}/g, "");
  if (sequences.length !== 1 || years.length > 1 || /[{}]/.test(rest))
    return null;
  return template
    .replace("{year}", String(new Date().getFullYear()))
    .replace(/\{seq(?::0([1-9]))?\}/, (_, width?: string) =>
      "1".padStart(Number(width ?? 1), "0"),
    );
}

/** Saves one setting of the server and tells its row how it went. */
function useSettingSave(onSaved: (value: RecordingDefaults) => void) {
  const { state, capability, sessionExpired } = useAuth();
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  /** Resolves to true once the server has the new value. */
  async function save(
    changes: Partial<ApplicationSettings>,
    refused: string,
  ): Promise<boolean> {
    if (pending || !capability.isAuthorized()) return false;
    setPending(true);
    setSaved(false);
    setError("");
    try {
      const settings = await updateApplicationSettings(
        changes,
        activeCsrfToken(state),
        capability,
      );
      // The value is saved by now: without its next number the row shows an example.
      const next = await previewAccession(capability).then(
        (preview) => preview.next_accession_number,
        () => null,
      );
      onSaved({ settings, next });
      setSaved(true);
      return true;
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return false;
      const status = failure instanceof ApiError ? failure.status : null;
      if (status === 401) sessionExpired();
      else
        setError(
          status === 422
            ? refused
            : status === 403
              ? t("recordingDefaultsScreen.notAllowed")
              : t("recordingDefaultsScreen.couldNotSave"),
        );
      return false;
    } finally {
      setPending(false);
    }
  }
  return {
    pending,
    saved,
    error,
    save,
    refuse: (message: string) => {
      setSaved(false);
      setError(message);
    },
    edited: () => {
      setSaved(false);
      setError("");
    },
  };
}

function RowForm({
  pending,
  readOnly,
  saveLabel,
  onSubmit,
  children,
}: {
  pending: boolean;
  readOnly: boolean;
  /** Names the setting, because the page has one Save per row. */
  saveLabel: string;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="setting-row__form"
      noValidate
      onSubmit={(event: SyntheticEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {!readOnly && (
        <button
          className="button--secondary"
          type="submit"
          disabled={pending}
          aria-label={saveLabel}
        >
          {pending
            ? t("recordingDefaultsScreen.saving")
            : t("recordingDefaultsScreen.save")}
        </button>
      )}
    </form>
  );
}

function CurrencyRow({
  value,
  readOnly,
  onSaved,
}: {
  value: string | null;
  readOnly: boolean;
  onSaved: (value: RecordingDefaults) => void;
}) {
  const codeId = useId();
  const [choice, setChoice] = useState(value ?? "");
  const [code, setCode] = useState("");
  const { pending, saved, error, save, refuse, edited } =
    useSettingSave(onSaved);
  // A saved code outside the common ones is offered by its own name.
  const codes =
    value && !COMMON_CURRENCIES.includes(value)
      ? [...COMMON_CURRENCIES, value]
      : COMMON_CURRENCIES;
  return (
    <SettingRow
      label={t("recordingDefaultsScreen.defaultCurrency")}
      description={t("recordingDefaultsScreen.defaultCurrencyHelp")}
      scope="server"
      error={error}
      status={saved && t("recordingDefaultsScreen.currencySaved")}
    >
      {(control) => (
        <RowForm
          pending={pending}
          readOnly={readOnly}
          saveLabel={t("recordingDefaultsScreen.saveCurrency")}
          onSubmit={() => {
            const currency =
              choice === OTHER ? code.trim().toUpperCase() : choice;
            if (choice === OTHER && !/^[A-Z]{3}$/.test(currency)) {
              refuse(t("recordingDefaultsScreen.currencyFormat"));
              document.getElementById(codeId)?.focus();
              return;
            }
            void save(
              { default_currency: currency || null },
              t("recordingDefaultsScreen.currencyFormat"),
            ).then((done) => {
              if (done) setChoice(currency);
            });
          }}
        >
          <span className="setting-row__fields">
            <select
              {...control}
              value={choice}
              disabled={pending || readOnly}
              onChange={(event) => {
                setChoice(event.currentTarget.value);
                edited();
              }}
            >
              <option value="">{t("recordingDefaultsScreen.none")}</option>
              {codes.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
              <option value={OTHER}>
                {t("recordingDefaultsScreen.otherCurrency")}
              </option>
            </select>
            {choice === OTHER && (
              <input
                id={codeId}
                aria-label={t("recordingDefaultsScreen.currencyCode")}
                aria-describedby={control["aria-describedby"]}
                aria-invalid={Boolean(error) || undefined}
                maxLength={3}
                value={code}
                disabled={pending}
                onChange={(event) => {
                  setCode(event.currentTarget.value);
                  edited();
                }}
              />
            )}
          </span>
        </RowForm>
      )}
    </SettingRow>
  );
}

function TemplateRow({
  value,
  next,
  readOnly,
  onSaved,
}: {
  value: string | null;
  next: string | null;
  readOnly: boolean;
  onSaved: (value: RecordingDefaults) => void;
}) {
  const [template, setTemplate] = useState(value ?? "");
  const { pending, saved, error, save, edited } = useSettingSave(onSaved);
  const draft = template.trim();
  const example = draft ? templateExample(draft) : null;
  const preview = !draft
    ? t("recordingDefaultsScreen.typedByHand")
    : draft === value && next
      ? t("recordingDefaultsScreen.nextNumber", { next })
      : example
        ? t("recordingDefaultsScreen.example", { example })
        : t("recordingDefaultsScreen.templateRules");
  return (
    <SettingRow
      label={t("recordingDefaultsScreen.accessionTemplate")}
      description={t("recordingDefaultsScreen.templateHelp")}
      scope="server"
      error={error}
      status={
        saved
          ? `${t("recordingDefaultsScreen.templateSaved")} ${preview}`
          : error
            ? null
            : preview
      }
    >
      {(control) => (
        <RowForm
          pending={pending}
          readOnly={readOnly}
          saveLabel={t("recordingDefaultsScreen.saveTemplate")}
          onSubmit={() => {
            void save(
              { accession_template: draft || null },
              t("recordingDefaultsScreen.templateRules"),
            );
          }}
        >
          <input
            {...control}
            aria-invalid={Boolean(error) || undefined}
            maxLength={64}
            value={template}
            disabled={pending || readOnly}
            placeholder={t("recordingDefaultsScreen.templateExample")}
            onChange={(event) => {
              setTemplate(event.currentTarget.value);
              edited();
            }}
          />
        </RowForm>
      )}
    </SettingRow>
  );
}

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

function DoneRecordsJournalRow({
  value,
  readOnly,
  onSaved,
}: {
  value: boolean;
  readOnly: boolean;
  onSaved: (value: RecordingDefaults) => void;
}) {
  const { pending, saved, error, save } = useSettingSave(onSaved);
  return (
    <SettingRow
      label={t("recordingDefaultsScreen.doneRecordsJournal")}
      description={t("recordingDefaultsScreen.doneRecordsJournalHelp")}
      scope="server"
      error={error}
      status={saved && t("recordingDefaultsScreen.doneRecordsJournalSaved")}
    >
      {(control) => (
        <label className="setting-row__toggle">
          <input
            {...control}
            type="checkbox"
            checked={value}
            disabled={pending || readOnly}
            onChange={(event) => {
              void save(
                { schedule_done_records_journal: event.currentTarget.checked },
                t("recordingDefaultsScreen.couldNotSave"),
              );
            }}
          />
          <span>{t("recordingDefaultsScreen.doneRecordsJournalToggle")}</span>
        </label>
      )}
    </SettingRow>
  );
}

function GrowingSeasonRow({
  value,
  readOnly,
  onSaved,
}: {
  value: readonly number[];
  readOnly: boolean;
  onSaved: (value: RecordingDefaults) => void;
}) {
  const [selected, setSelected] = useState<number[]>(() => [...value]);
  const { pending, saved, error, save, refuse, edited } =
    useSettingSave(onSaved);
  const toggleMonth = (month: number) => {
    edited();
    setSelected((current) =>
      current.includes(month)
        ? current.filter((m) => m !== month)
        : [...current, month].sort((a, b) => a - b),
    );
  };
  return (
    <SettingRow
      label={t("recordingDefaultsScreen.growingSeason")}
      description={t("recordingDefaultsScreen.growingSeasonHelp")}
      scope="server"
      error={error}
      status={saved && t("recordingDefaultsScreen.growingSeasonSaved")}
    >
      {() => (
        <RowForm
          pending={pending}
          readOnly={readOnly}
          saveLabel={t("recordingDefaultsScreen.saveGrowingSeason")}
          onSubmit={() => {
            if (selected.length === 0) {
              refuse(t("recordingDefaultsScreen.growingSeasonNeedOne"));
              return;
            }
            void save(
              { growing_season_months: selected },
              t("recordingDefaultsScreen.growingSeasonNeedOne"),
            );
          }}
        >
          <div
            className="setting-month-chips"
            role="group"
            aria-label={t("recordingDefaultsScreen.growingSeason")}
          >
            {ALL_MONTHS.map((month) => {
              const active = selected.includes(month);
              const label = formatDate(new Date(2026, month - 1, 1), {
                month: "short",
              });
              return (
                <button
                  key={month}
                  type="button"
                  className={`setting-month-chip${active ? " setting-month-chip--active" : ""}`}
                  aria-pressed={active}
                  disabled={pending || readOnly}
                  onClick={() => {
                    toggleMonth(month);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </RowForm>
      )}
    </SettingRow>
  );
}

/** Settings → Recording defaults: what the server fills in on new records (ORDER-002). */
export function RecordingDefaultsScreen() {
  const auth = useAuth();
  const supportsRoutines = useServerCapability("schedule-routines");
  const readOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const { state, reload, replace } = useAsyncResource<RecordingDefaults>({
    resourceKey: "recording-defaults",
    load: async (capability, signal) => {
      const [settings, preview] = await Promise.all([
        getApplicationSettings(capability, signal),
        previewAccession(capability, signal),
      ]);
      return { settings, next: preview.next_accession_number };
    },
  });
  return (
    <SettingsPage
      title={t("recordingDefaultsScreen.title")}
      titleId="recording-defaults-heading"
      description={t("recordingDefaultsScreen.description")}
    >
      <AsyncBoundary
        state={state}
        onRetry={reload}
        loadingLabel={t("recordingDefaultsScreen.loading")}
        skeleton={
          <SettingsGroup title={t("recordingDefaultsScreen.title")} hideTitle>
            <SettingRowsSkeleton rows={2} />
          </SettingsGroup>
        }
        errorMessage={t("recordingDefaultsScreen.couldNotLoad")}
      >
        {({ settings, next }) => (
          <>
            <SettingsGroup
              title={t("recordingDefaultsScreen.title")}
              hideTitle
            >
              <CurrencyRow
                value={settings.default_currency ?? null}
                readOnly={readOnly}
                onSaved={replace}
              />
              <TemplateRow
                value={settings.accession_template ?? null}
                next={next}
                readOnly={readOnly}
                onSaved={replace}
              />
            </SettingsGroup>
            {supportsRoutines && (
              <SettingsGroup title={t("recordingDefaultsScreen.activityGroup")}>
                <DoneRecordsJournalRow
                  value={settings.schedule_done_records_journal ?? true}
                  readOnly={readOnly}
                  onSaved={replace}
                />
                <GrowingSeasonRow
                  value={
                    settings.growing_season_months ??
                    DEFAULT_GROWING_SEASON_MONTHS
                  }
                  readOnly={readOnly}
                  onSaved={replace}
                />
              </SettingsGroup>
            )}
          </>
        )}
      </AsyncBoundary>
    </SettingsPage>
  );
}
