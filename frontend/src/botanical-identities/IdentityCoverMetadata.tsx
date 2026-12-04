import { useEffect, useState } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getMedia, type MediaDetail } from "../media/api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

/** Read the actual cover asset's rights, never infer them from the identity name. */
export function IdentityCoverMetadata({ id }: { id: string }) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    asset?: MediaDetail;
    failed?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getMedia(id, capability, controller.signal)
      .then((asset) => {
        if (!controller.signal.aborted) setResult({ asset });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else setResult({ failed: true });
      });
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id, attempt, sessionExpired]);
  if (result?.failed)
    return (
      <div role="alert">
        <p>{t("identityCoverMetadata.coverAttributionCouldNotLoad")}</p>
        <button
          className="button--secondary"
          type="button"
          onClick={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t("identityCoverMetadata.retryCoverAttribution")}
        </button>
      </div>
    );
  if (!result?.asset)
    return (
      <p role="status">{t("identityCoverMetadata.loadingCoverAttribution")}</p>
    );
  const asset = result.asset;
  return (
    <div
      className="identity-cover__metadata"
      aria-label={t("identityCoverMetadata.coverAttribution")}
    >
      {asset.title && <p>{asset.title}</p>}
      <p>
        {asset.attribution ?? t("identityCoverMetadata.attributionNotRecorded")}
      </p>
      {asset.licence_label && (
        <p>
          {asset.licence_url ? (
            <a href={asset.licence_url} target="_blank" rel="noreferrer">
              {asset.licence_label}
            </a>
          ) : (
            asset.licence_label
          )}
        </p>
      )}
      {asset.source_url && (
        <a href={asset.source_url} target="_blank" rel="noreferrer">
          {t("identityCoverMetadata.originalImageSource")}
        </a>
      )}
    </div>
  );
}
