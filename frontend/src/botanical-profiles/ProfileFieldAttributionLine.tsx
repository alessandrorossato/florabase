import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";

const t = getT(botanicalProfilesCatalog);

function isSafeHttpsUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export interface ProfileSourceLineProps {
  provider: string;
  sourceVersion: string;
  licenceLabel: string;
  licenceUrl: string;
  sourceUrl?: string | null;
  modified?: boolean;
  attributionText?: string;
}

export function ProfileFieldAttributionLine({
  provider,
  sourceVersion,
  licenceLabel,
  licenceUrl,
  sourceUrl,
  modified = false,
  attributionText,
}: ProfileSourceLineProps) {
  const providerLabel =
    provider === "wcvp"
      ? t("botanicalProfilePanel.providerWcvpLabel", {
          version: sourceVersion,
        })
      : provider === "wikipedia"
        ? t("botanicalProfilePanel.providerWikipediaLabel", {
            version: sourceVersion,
          })
        : `${provider} ${sourceVersion}`;

  return (
    <p className="profile-attribution" title={attributionText}>
      {t("botanicalProfilePanel.attributionFromProvider", {
        source: "",
      }).trim()}{" "}
      {isSafeHttpsUrl(sourceUrl) ? (
        <a href={sourceUrl} target="_blank" rel="noopener noreferrer">
          {providerLabel}
        </a>
      ) : (
        <span>{providerLabel}</span>
      )}
      {" · "}
      {isSafeHttpsUrl(licenceUrl) ? (
        <a href={licenceUrl} target="_blank" rel="noopener noreferrer">
          {licenceLabel}
        </a>
      ) : (
        <span>{licenceLabel}</span>
      )}
      {modified && (
        <>
          {" · "}
          <span>{t("botanicalProfilePanel.attributionModified")}</span>
        </>
      )}
    </p>
  );
}
