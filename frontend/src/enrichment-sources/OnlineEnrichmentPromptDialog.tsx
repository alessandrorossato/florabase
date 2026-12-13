import { ActionButton } from "../components/Action";
import { TaskDialog } from "../components/TaskDialog";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import "./enrichment-sources.css";

const t = getT(enrichmentSourcesCatalog);

export interface OnlineEnrichmentPromptDialogProps {
  saving: boolean;
  error: string | null;
  onTurnOn: () => void;
  onNotNow: () => void;
}

/** One-time owner prompt introducing online enrichment sources (ENRICHMENT-006). */
export function OnlineEnrichmentPromptDialog({
  saving,
  error,
  onTurnOn,
  onNotNow,
}: OnlineEnrichmentPromptDialogProps) {
  return (
    <TaskDialog
      id="online-enrichment-prompt-dialog"
      title={t("prompt.title")}
      dismissOnBackdrop={false}
      onClose={onNotNow}
    >
      <div className="online-enrichment-dialog__body">
        <h2>{t("prompt.title")}</h2>
        <p>{t("prompt.intro")}</p>
        <p>{t("prompt.whatItDoes")}</p>
        <dl className="online-enrichment-dialog__details">
          <div>
            <dt>{t("prompt.servicesLabel")}</dt>
            <dd>{t("prompt.services")}</dd>
          </div>
          <div>
            <dt>{t("prompt.privacyLabel")}</dt>
            <dd>{t("prompt.privacy")}</dd>
          </div>
        </dl>
        <p className="field-help">{t("prompt.changeLater")}</p>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className="online-enrichment-dialog__footer">
        <ActionButton
          type="button"
          variant="secondary"
          disabled={saving}
          onClick={onNotNow}
        >
          {t("prompt.notNow")}
        </ActionButton>
        <ActionButton type="button" disabled={saving} onClick={onTurnOn}>
          {saving ? t("prompt.saving") : t("prompt.turnOn")}
        </ActionButton>
      </footer>
    </TaskDialog>
  );
}
