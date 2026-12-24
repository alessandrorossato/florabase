import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useState, type SyntheticEvent } from "react";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { PhotoDialog } from "../photos/PhotosSection";
import { DirectorySearch } from "../components/ReferenceUI";
import { useAuth } from "../auth/context";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import type { PhotoTarget } from "../photos/api";
import { linkMedia, listMedia, type MediaAsset, type MediaPage } from "./api";
import { MediaPreview } from "./MediaPreview";
import { formText, mediaError } from "./helpers";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export function MediaPicker({
  target,
  targetId,
  targetLabel,
  onClose,
  onLinked,
}: {
  target: PhotoTarget;
  targetId: string;
  targetLabel: string;
  onClose: () => void;
  onLinked: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<MediaPage | null>(null);
  const [selected, setSelected] = useState<MediaAsset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listMedia({ query, offset }, capability, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPage(value);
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
  }, [authorized, capability, query, offset, attempt, sessionExpired]);
  const token = activeCsrfToken(auth.state);
  const [edited, setEdited] = useState(false);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    isDirty: () => edited || selected !== null,
    onClose,
  });
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await linkMedia(
        target,
        targetId,
        selected.id,
        {
          caption: formText(form, "caption") || null,
          display_order: Number(form.get("display_order")),
        },
        token,
        capability,
      );
      onLinked();
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setError(mediaError(failure));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <PhotoDialog
        title={t("mediaPicker.linkExistingMedia")}
        className="media-picker-dialog"
        dismissOnBackdrop
        onClose={dismiss}
      >
        <p>{t("mediaPicker.reuseALibraryAssetFor", { targetLabel })}</p>
        <DirectorySearch
          id="media-picker-search"
          label={t("mediaPicker.searchMedia")}
          placeholder={t("mediaPicker.titleFilenameOrAttribution")}
          value={query}
          onChange={(value) => {
            setQuery(value);
            setOffset(0);
            setPage(null);
            setSelected(null);
            setError(null);
          }}
          disabled={pending}
        />
        {!page && !error && (
          <p role="status">{t("mediaPicker.loadingMedia")}</p>
        )}
        {page && (
          <>
            <div
              className="media-picker-grid"
              aria-label={t("mediaPicker.availableMedia")}
            >
              {page.items.map((asset) => (
                <button
                  key={asset.id}
                  type="button"
                  className="media-choice button--secondary"
                  aria-pressed={selected?.id === asset.id}
                  disabled={pending || asset.deletion_pending}
                  onClick={() => {
                    setSelected(asset);
                  }}
                >
                  <MediaPreview key={asset.id} asset={asset} />
                  <strong>
                    {asset.title ??
                      asset.original_filename ??
                      t("mediaPicker.externalImageReference")}
                  </strong>
                  <span>
                    {asset.kind === "local"
                      ? t("mediaPicker.localImage")
                      : t("mediaPicker.externalReference")}{" "}
                    {t("mediaPicker.collectionLinks", {
                      collection_link_count: asset.collection_link_count,
                    })}
                  </span>
                </button>
              ))}
            </div>
            {page.total === 0 && (
              <p>{t("mediaPicker.noMatchingMediaAddNew")}</p>
            )}
            <div className="actions media-pagination">
              <button
                type="button"
                disabled={pending || offset === 0}
                onClick={() => {
                  setOffset(Math.max(0, offset - page.limit));
                  setPage(null);
                  setSelected(null);
                }}
              >
                {t("mediaPicker.previous")}
              </button>
              <span>{t("mediaPicker.mediaAssets", { total: page.total })}</span>
              <button
                type="button"
                disabled={pending || offset + page.limit >= page.total}
                onClick={() => {
                  setOffset(offset + page.limit);
                  setPage(null);
                  setSelected(null);
                }}
              >
                {t("mediaPicker.next")}
              </button>
            </div>
          </>
        )}
        <form
          onSubmit={(event) => void submit(event)}
          onChange={() => {
            setEdited(true);
          }}
        >
          <p>
            {selected
              ? t("mediaPicker.selected", {
                  title:
                    selected.title ??
                    selected.original_filename ??
                    t("mediaPicker.externalReference"),
                })
              : t("mediaPicker.chooseAnAssetAbove")}
          </p>
          <div className="field">
            <label htmlFor="media-link-caption">
              {t("mediaPicker.captionForThisRecord")}
            </label>
            <textarea
              id="media-link-caption"
              name="caption"
              maxLength={2000}
              disabled={pending}
            />
          </div>
          <div className="field">
            <FieldLabel required htmlFor="media-link-order">
              {t("mediaPicker.displayOrderForThisRecord")}
            </FieldLabel>
            <input
              id="media-link-order"
              name="display_order"
              type="number"
              min={0}
              max={2147483647}
              defaultValue={0}
              required
              disabled={pending}
            />
          </div>
          <p>{t("mediaPicker.primarySelectionIsASeparate")}</p>
          {error && (
            <div className="notice notice--error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setAttempt(attempt + 1);
                }}
                disabled={pending}
              >
                {t("mediaPicker.retryLoadingMedia")}
              </button>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={!selected || pending}>
              {pending
                ? t("mediaPicker.linking")
                : t("mediaPicker.linkToThisRecord")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
            >
              {t("mediaPicker.cancel")}
            </button>
          </div>
        </form>
      </PhotoDialog>
      {discardDialog}
    </>
  );
}
