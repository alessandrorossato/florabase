import { useServerCapability } from "../mobile/capabilities";
import { useEffect, useRef, useState } from "react";
import { PhotoDialog } from "../photos/PhotosSection";
import {
  activeCsrfToken,
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { useCanWrite } from "../auth/useCanWrite";
import {
  getMedia,
  saveLocalCopy,
  setMediaHidden,
  type MediaAsset,
  type MediaDetail,
} from "./api";
import { MediaPreview } from "./MediaPreview";
import { mediaError } from "./helpers";
import { mediaDetailHash, navigateMedia } from "./navigation";
import { mediaTargets } from "./targets";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

/** An explicit inspection loads one original and its real relationship graph. */
export function MediaQuickPreview({
  asset,
  onClose,
  onSaved,
  onVisibility,
}: {
  asset: MediaAsset;
  onClose: () => void;
  onSaved: () => void;
  onVisibility: (hidden: boolean) => void;
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const canHide = useServerCapability("media-hide");
  const [visibilityError, setVisibilityError] = useState<string | null>(null);
  const [savedLocally, setSavedLocally] = useState(false);
  const saveInFlight = useRef(false);
  const saveStatus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getMedia(asset.id, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setDetail(value);
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setError(mediaError(failure));
      });
    return () => {
      controller.abort();
    };
  }, [asset.id, attempt, authorized, capability, sessionExpired]);
  useEffect(() => {
    if (savedLocally) saveStatus.current?.focus();
  }, [savedLocally]);
  async function saveCopy() {
    if (!detail || saveInFlight.current) return;
    saveInFlight.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const token = activeCsrfToken(auth.state);
      const saved = await saveLocalCopy(detail.id, token, capability);
      setDetail((current) => (current ? { ...current, ...saved } : current));
      setSavedLocally(true);
      onSaved();
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setSaveError(mediaError(failure));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }
  async function changeVisibility(hidden: boolean) {
    if (changing) return;
    setChanging(true);
    setVisibilityError(null);
    try {
      await setMediaHidden(
        asset.id,
        hidden,
        activeCsrfToken(auth.state),
        capability,
      );
      onVisibility(hidden);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure) || isDemoReadOnlyError(failure))
        return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setVisibilityError(mediaError(failure));
    } finally {
      setChanging(false);
    }
  }
  return (
    <PhotoDialog
      title={t("mediaQuickPreview.quickPreview")}
      className="media-preview-dialog"
      dismissOnBackdrop
      onClose={onClose}
    >
      <div className="media-preview-actions actions">
        <button type="button" className="button--secondary" onClick={onClose}>
          {t("mediaQuickPreview.closePreview")}
        </button>
        <a
          className="button-link"
          href={mediaDetailHash(asset.id)}
          onClick={(event) => {
            if (
              event.button ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            onClose();
            navigateMedia(mediaDetailHash(asset.id));
          }}
        >
          {t("mediaQuickPreview.openMediaDetails")}
        </a>
        {canWrite && canHide && detail && !detail.deletion_pending && (
          <button
            type="button"
            className="button--secondary"
            disabled={changing}
            onClick={() => {
              void changeVisibility(!detail.hidden_from_gallery);
            }}
          >
            {detail.hidden_from_gallery
              ? t("mediaScreen.showInGallery")
              : t("mediaScreen.hideFromGallery")}
          </button>
        )}
      </div>
      {visibilityError && (
        <p className="notice notice--error" role="alert">
          {visibilityError}
        </p>
      )}
      <h4>
        {asset.title ??
          asset.original_filename ??
          t("mediaQuickPreview.externalImageReference")}
      </h4>
      {error ? (
        <div role="alert" className="notice notice--error">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setAttempt((value) => value + 1);
            }}
          >
            {t("mediaQuickPreview.retryPreview")}
          </button>
        </div>
      ) : !detail ? (
        <p role="status">{t("mediaQuickPreview.loadingPreview")}</p>
      ) : (
        <div className="media-preview-layout">
          <MediaPreview asset={detail} full />
          <div>
            <p>
              {detail.kind === "local"
                ? t("mediaQuickPreview.localImage")
                : detail.content_url
                  ? t("mediaQuickPreview.externalReferenceLocalCopySaved")
                  : t("mediaQuickPreview.externalReferenceNotStoredLocally")}
            </p>
            {detail.kind === "external" && !detail.content_url && (
              <section
                aria-label={t("mediaQuickPreview.saveAProtectedLocalCopy")}
              >
                <p>{t("mediaQuickPreview.savingContactsTheExternalSource")}</p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    void saveCopy();
                  }}
                >
                  {saving
                    ? t("mediaQuickPreview.savingLocalCopy")
                    : t("mediaQuickPreview.saveLocalCopy")}
                </button>
                {saveError && <p role="alert">{saveError}</p>}
              </section>
            )}
            {savedLocally &&
              detail.kind === "external" &&
              detail.content_url && (
                <p ref={saveStatus} role="status" tabIndex={-1}>
                  {t("mediaQuickPreview.protectedLocalCopySaved")}
                </p>
              )}
            {detail.width && detail.height && (
              <p>
                {t("mediaQuickPreview.px", {
                  width: String(detail.width),
                  height: String(detail.height),
                })}
              </p>
            )}
            {detail.attribution && (
              <p className="media-preview-credit">{detail.attribution}</p>
            )}
            {detail.licence_label && (
              <p>
                {detail.licence_url ? (
                  <a href={detail.licence_url} target="_blank" rel="noreferrer">
                    {detail.licence_label}
                  </a>
                ) : (
                  detail.licence_label
                )}
              </p>
            )}
            <h4>
              {t("mediaQuickPreview.linkedRecords", {
                length: String(detail.links.length),
              })}
            </h4>
            {detail.links.length ? (
              <ul className="media-preview-links">
                {detail.links.map((link) => {
                  const targetLabel = mediaTargets.find(
                    (type) => type.id === link.target_type,
                  )?.label;
                  return (
                    <li key={link.id}>
                      <a href={link.target_url}>{link.target_label}</a>
                      <p>
                        {targetLabel}
                        {link.is_primary && (
                          <>
                            {targetLabel && " · "}
                            {t("mediaQuickPreview.primaryImageForThisRecord")}
                          </>
                        )}
                      </p>
                      {link.caption && <p>{link.caption}</p>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p>{t("mediaQuickPreview.noRecordLinksTheAsset")}</p>
            )}
            <h4>
              {t("mediaQuickPreview.botanicalIdentityCovers", {
                length: String(detail.covers.length),
              })}
            </h4>
            {detail.covers.length ? (
              <ul>
                {detail.covers.map((cover) => (
                  <li key={cover.id}>
                    {t.rich("mediaQuickPreview.currentCover", {
                      label: cover.label,
                      a: (chunks) => <a href={cover.url}>{chunks}</a>,
                    })}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("mediaQuickPreview.noCoverReferences")}</p>
            )}
          </div>
        </div>
      )}
    </PhotoDialog>
  );
}
