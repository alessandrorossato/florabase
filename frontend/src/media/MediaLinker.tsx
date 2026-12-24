import { FieldLabel } from "../components/FieldLabel";
import { useEffect, useState, type SyntheticEvent } from "react";
import { useAuth } from "../auth/context";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { DirectorySearch } from "../components/ReferenceUI";
import { PhotoDialog } from "../photos/PhotosSection";
import type { PhotoTarget } from "../photos/api";
import {
  linkMedia,
  listTargets,
  type MediaAsset,
  type TargetPage,
} from "./api";
import { formText, mediaError } from "./helpers";
import { mediaTargets } from "./targets";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export function MediaLinker({
  asset,
  onClose,
  onLinked,
}: {
  asset: MediaAsset;
  onClose: () => void;
  onLinked: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [target, setTarget] = useState<PhotoTarget>("plant");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<TargetPage | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listTargets(target, query, offset, capability, controller.signal)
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
  }, [authorized, capability, target, query, offset, attempt, sessionExpired]);
  const token = activeCsrfToken(auth.state);
  const [detailsEdited, setDetailsEdited] = useState(false);
  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    isDirty: () => detailsEdited || selected !== "",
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
        selected,
        asset.id,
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
  function reset() {
    setSelected("");
    setOffset(0);
    setPage(null);
    setPage(null);
    setError(null);
  }
  return (
    <>
      <PhotoDialog
        title={t("mediaLinker.linkMediaToAnotherRecord")}
        dismissOnBackdrop
        onClose={dismiss}
      >
        <form onSubmit={(event) => void submit(event)}>
          <p>
            {t("mediaLinker.reuse")}{" "}
            {asset.title ??
              asset.original_filename ??
              t("mediaLinker.thisExternalReference")}{" "}
            {t("mediaLinker.withoutCopyingIt")}
          </p>
          <div className="field">
            <label htmlFor="media-target-type">
              {t("mediaLinker.recordType")}
            </label>
            <select
              id="media-target-type"
              value={target}
              disabled={pending}
              onChange={(event) => {
                setTarget(event.target.value as PhotoTarget);
                reset();
              }}
            >
              {mediaTargets.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>
          <DirectorySearch
            id="media-record-query"
            label={t("mediaLinker.searchRecords")}
            placeholder={t("mediaLinker.recordLabelBotanicalNameOr")}
            value={query}
            disabled={pending}
            onChange={(value) => {
              setQuery(value);
              reset();
            }}
          />
          {!page && !error && (
            <p role="status">{t("mediaLinker.loadingRecords")}</p>
          )}
          {page && (
            <>
              <div className="media-target-choices">
                {page.items.map((record) => (
                  <label key={record.id}>
                    <input
                      type="radio"
                      name="record"
                      value={record.id}
                      checked={selected === record.id}
                      disabled={pending}
                      onChange={() => {
                        setSelected(record.id);
                      }}
                    />
                    {record.label}
                  </label>
                ))}
              </div>
              {page.total === 0 && <p>{t("mediaLinker.noMatchingRecords")}</p>}
              <div className="actions media-pagination">
                <button
                  type="button"
                  disabled={pending || offset === 0}
                  onClick={() => {
                    setOffset(Math.max(0, offset - page.limit));
                    setPage(null);
                    setSelected("");
                  }}
                >
                  {t("mediaLinker.previousRecords")}
                </button>
                <span>{t("mediaLinker.records", { total: page.total })}</span>
                <button
                  type="button"
                  disabled={pending || offset + page.limit >= page.total}
                  onClick={() => {
                    setOffset(offset + page.limit);
                    setPage(null);
                    setSelected("");
                  }}
                >
                  {t("mediaLinker.nextRecords")}
                </button>
              </div>
            </>
          )}
          <div className="field">
            <label htmlFor="media-record-caption">
              {t("mediaLinker.captionForThisRecord")}
            </label>
            <textarea
              id="media-record-caption"
              name="caption"
              maxLength={2000}
              disabled={pending}
              onChange={() => {
                setDetailsEdited(true);
              }}
            />
          </div>
          <div className="field">
            <FieldLabel required htmlFor="media-record-order">
              {t("mediaLinker.displayOrderForThisRecord")}
            </FieldLabel>
            <input
              id="media-record-order"
              name="display_order"
              type="number"
              min={0}
              max={2147483647}
              defaultValue={0}
              required
              disabled={pending}
              onChange={() => {
                setDetailsEdited(true);
              }}
            />
          </div>
          {error && (
            <div className="notice notice--error" role="alert">
              <p>{error}</p>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setError(null);
                  setAttempt(attempt + 1);
                }}
              >
                {t("mediaLinker.retryLoadingRecords")}
              </button>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={!selected || pending}>
              {pending ? t("mediaLinker.linking") : t("mediaLinker.linkMedia")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={pending}
              onClick={dismiss}
            >
              {t("mediaLinker.cancel")}
            </button>
          </div>
        </form>
      </PhotoDialog>
      {discardDialog}
    </>
  );
}
