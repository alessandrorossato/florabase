import { useCanWrite } from "../auth/useCanWrite";
import { IdentityCoverMetadata } from "../botanical-identities/IdentityCoverMetadata";
import { useEffect, useState, type SyntheticEvent } from "react";

import {
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useUnsavedChangesGuard } from "../components/useUnsavedChangesGuard";
import { Field } from "../components/form/Field";
import { FormLayout } from "../components/form/FormLayout";
import {
  collectErrors,
  formErrorsFrom,
  type FormError,
  type FormErrorSpec,
} from "../components/form/formErrors";
import { OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import {
  deleteBotanicalIdentityCover,
  getBotanicalIdentityCover,
  setExternalBotanicalIdentityCover,
  setLocalBotanicalIdentityCover,
  type BotanicalIdentityCover as Cover,
} from "../botanical-identities/api";
import { saveLocalCopy } from "../media/api";
import { useServerCapability } from "../mobile/capabilities";
import { useProtectedImage } from "./useProtectedImage";
import { getT } from "../i18n";
import { photosCatalog } from "../i18n/catalogs/photos";
const t = getT(photosCatalog);

type CoverState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; cover: Cover | null };

function displayAttribution(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:")
      return url.hostname.replace(/^www\./, "");
  } catch {
    // Attribution is ordinary text rather than a URL.
  }
  return value;
}

const coverChanged = t("botanicalIdentityCover.theCoverChangedOrIts");
const imageRules = t("botanicalIdentityCover.jpegPngOrWebpMaximum");
const coverErrorSpec: FormErrorSpec = {
  codes: {
    invalid_filename: "file",
    invalid_image: "file",
    unsafe_image_dimensions: "file",
    unsupported_media_type: "file",
    empty_attachment: "file",
    attachment_too_large: "file",
  },
  codeMessages: {
    unsupported_media_type: imageRules,
    attachment_too_large: imageRules,
    photo_deletion_pending: coverChanged,
    attachment_content_missing: coverChanged,
    cover_attachment_missing: coverChanged,
    cover_external_metadata_missing: coverChanged,
  },
  fallback: t("botanicalIdentityCover.florabaseCouldNotSaveThis"),
};
const badAddress = t("botanicalIdentityCover.addressIsNotAnImage");
const externalErrorSpec: FormErrorSpec = {
  ...coverErrorSpec,
  codes: {
    external_fetch_failed: "image_url",
    invalid_image: "image_url",
    unsafe_image_dimensions: "image_url",
    unsupported_media_type: "image_url",
    empty_attachment: "image_url",
    attachment_too_large: "image_url",
    media_type_mismatch: "image_url",
    animated_image_not_supported: "image_url",
  },
  codeMessages: {
    ...coverErrorSpec.codeMessages,
    invalid_image: badAddress,
    media_type_mismatch: t("botanicalIdentityCover.siteMislabelsImage"),
  },
};

export function BotanicalIdentityCover({
  identityId,
  identityLabel,
  csrfToken,
  integrated = false,
  showAssetMetadata = false,
  featured = false,
  onEditStateChange,
}: {
  integrated?: boolean;
  featured?: boolean;
  showAssetMetadata?: boolean;
  onEditStateChange?: (dirty: boolean, pending: boolean) => void;
  identityId: string;
  identityLabel: string;
  csrfToken: string;
}) {
  const auth = useAuth();
  const canWrite = useCanWrite();
  const savesWithCopy = useServerCapability("identity-cover-copy");
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<CoverState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<"local" | "external" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<FormError[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [coverDirty, setCoverDirty] = useState(false);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("botanicalIdentityCover.discardUnsavedCoverChanges"),
  });
  useEffect(() => {
    onEditStateChange?.(editor !== null && coverDirty, pending);
  }, [editor, coverDirty, pending, onEditStateChange]);
  function dismissEditor() {
    if (pending) return;
    unsavedGuard.confirm(coverDirty, () => {
      setCoverDirty(false);
      setErrors([]);
      setEditor(null);
    });
  }
  function chooseSource(kind: "local" | "external") {
    if (pending || editor === kind) return;
    unsavedGuard.confirm(coverDirty, () => {
      setCoverDirty(false);
      setEditor(kind);
      setErrors([]);
    });
  }

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void getBotanicalIdentityCover(identityId, capability, controller.signal)
      .then((cover) => {
        setState({ status: "ready", cover });
        setBroken(false);
      })
      .catch((loadFailure: unknown) => {
        if (
          controller.signal.aborted ||
          isExpectedAuthCancellation(loadFailure)
        )
          return;
        if (loadFailure instanceof ApiError && loadFailure.status === 401) {
          sessionExpired();
          return;
        }
        setState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, identityId, sessionExpired]);

  const cover = state.status === "ready" ? state.cover : null;
  const coverAttribution =
    cover?.kind === "external"
      ? displayAttribution(cover.attribution).trim()
      : "";
  // Only the stored copy is shown; a cover that is still a link stays a placeholder.
  const rawCoverUrl =
    cover && !(cover.kind === "local" && cover.deletion_pending)
      ? cover.content_url
      : null;
  const linkOnly = cover?.kind === "external" && !cover.content_url;
  const unsaved = linkOnly ? cover.media_asset_id : null;
  const [mediaTarget, media] = useProtectedImage({
    rawUrl: rawCoverUrl,
    onError: () => {
      setBroken(true);
    },
  });

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending) return;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value.trim() : "";
    };
    const chosen =
      event.currentTarget.querySelector<HTMLInputElement>("input[type='file']")
        ?.files?.[0] ?? null;
    const own: FormError[] = [];
    if (editor === "local" && !chosen)
      own.push({
        field: "file",
        message: t("botanicalIdentityCover.chooseAJpegPngOr"),
      });
    const found = collectErrors(event.currentTarget, own);
    setErrors(found);
    if (found.length) return;
    setPending(true);
    setError(null);
    try {
      const saved: Cover = chosen
        ? await setLocalBotanicalIdentityCover(
            identityId,
            chosen,
            csrfToken,
            capability,
          )
        : await setExternalBotanicalIdentityCover(
            identityId,
            {
              image_url: field("image_url"),
              // PROD-FIX-001: the page URL is optional; the image URL is its own source.
              source_url: field("source_url") || field("image_url"),
              // Required by the API; the browser no longer contacts the image host.
              privacy_acknowledged: true,
              // An image that cannot be downloaded saves nothing, so no dead photo is left.
              // Older servers refuse the field: there the copy is a second request.
              ...(savesWithCopy ? { save_local_copy: true } : {}),
            },
            csrfToken,
            capability,
          );
      setState({ status: "ready", cover: saved });
      setBroken(false);
      setEditor(null);
      setCoverDirty(false);
      setNotice(t("botanicalIdentityCover.coverImageWasSaved"));
      if (editor === "external" && !savesWithCopy && saved.media_asset_id)
        await copyCover(saved.media_asset_id);
    } catch (saveFailure: unknown) {
      if (isExpectedAuthCancellation(saveFailure)) return;
      if (saveFailure instanceof ApiError && saveFailure.status === 401) {
        sessionExpired();
        return;
      }
      setErrors(
        formErrorsFrom(saveFailure, {
          ...(editor === "external" ? externalErrorSpec : coverErrorSpec),
          // Without a page URL the image URL is sent twice; it is one mistake.
          aliases: field("source_url")
            ? undefined
            : { source_url: "image_url" },
        }),
      );
      if (saveFailure instanceof ApiError && saveFailure.status >= 409) {
        setAttempt((value) => value + 1);
      }
    } finally {
      setPending(false);
    }
  }

  /** Store the image of a cover that is saved as a link only. */
  async function copyCover(mediaAssetId: string) {
    setPending(true);
    setError(null);
    try {
      await saveLocalCopy(mediaAssetId, csrfToken, capability);
      setNotice(t("botanicalIdentityCover.coverImageWasSavedWith"));
      setAttempt((value) => value + 1);
    } catch (copyFailure: unknown) {
      if (isExpectedAuthCancellation(copyFailure)) return;
      if (copyFailure instanceof ApiError && copyFailure.status === 401) {
        sessionExpired();
        return;
      }
      setNotice(null);
      setError(t("botanicalIdentityCover.theCoverWasSavedAs"));
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await deleteBotanicalIdentityCover(identityId, csrfToken, capability);
      setState({ status: "ready", cover: null });
      setConfirmRemove(false);
      setBroken(false);
      setNotice(t("botanicalIdentityCover.coverReferenceRemovedMediaAsset"));
    } catch (removeFailure: unknown) {
      if (
        isExpectedAuthCancellation(removeFailure) ||
        isDemoReadOnlyError(removeFailure)
      ) {
        return;
      }
      setError(
        removeFailure instanceof ApiError && removeFailure.status === 409
          ? t("botanicalIdentityCover.theCoverReferenceChangedOr")
          : t("botanicalIdentityCover.florabaseCouldNotRemoveThis"),
      );
      setConfirmRemove(false);
      setAttempt((value) => value + 1);
    } finally {
      setPending(false);
    }
  }

  const dialogs = (
    <>
      {unsavedGuard.dialog}
      {editor && (
        <TaskDialog
          className="context-dialog identity-cover-dialog"
          title={
            cover
              ? t("botanicalIdentityCover.changeIdentityCover")
              : t("botanicalIdentityCover.setIdentityCover")
          }
          dismissOnBackdrop
          onClose={dismissEditor}
        >
          <FormLayout
            key={editor}
            errors={errors}
            pending={pending}
            onInput={() => {
              setCoverDirty(true);
            }}
            onSubmit={(event) => void submit(event)}
            header={
              <>
                <h2>
                  {cover
                    ? t("botanicalIdentityCover.changeIdentityCover")
                    : t("botanicalIdentityCover.setIdentityCover")}
                </h2>
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={t("botanicalIdentityCover.coverSource")}
                >
                  <button
                    aria-pressed={editor === "local"}
                    disabled={pending}
                    type="button"
                    onClick={() => {
                      chooseSource("local");
                    }}
                  >
                    {t("botanicalIdentityCover.uploadLocalImage")}
                  </button>
                  <button
                    aria-pressed={editor === "external"}
                    disabled={pending}
                    type="button"
                    onClick={() => {
                      chooseSource("external");
                    }}
                  >
                    {t("botanicalIdentityCover.useExternalImage")}
                  </button>
                </div>
              </>
            }
            cancel={
              <button
                className="button--secondary"
                disabled={pending}
                type="button"
                onClick={dismissEditor}
              >
                {t("botanicalIdentityCover.cancel")}
              </button>
            }
            submit={
              <button
                className="button--primary"
                disabled={pending}
                type="submit"
              >
                {pending
                  ? t("botanicalIdentityCover.saving")
                  : t("botanicalIdentityCover.saveCover")}
              </button>
            }
          >
            {editor === "local" ? (
              <Field
                name="file"
                label={t("botanicalIdentityCover.imageFile")}
                help={t("botanicalIdentityCover.jpegPngOrWebpMaximum")}
                required
              >
                {(control) => (
                  <input
                    {...control}
                    // Checked in submit, which has the better sentence.
                    required={undefined}
                    aria-required
                    accept="image/jpeg,image/png,image/webp"
                    disabled={pending}
                    type="file"
                  />
                )}
              </Field>
            ) : (
              <>
                <Field
                  name="image_url"
                  label={t("botanicalIdentityCover.imageUrl")}
                  required
                >
                  {(control) => (
                    <input
                      {...control}
                      defaultValue={
                        cover?.kind === "external" ? cover.image_url : ""
                      }
                      disabled={pending}
                      maxLength={2048}
                      type="url"
                    />
                  )}
                </Field>
                <Field
                  name="source_url"
                  label={t("botanicalIdentityCover.sourcePageUrl")}
                >
                  {(control) => (
                    <input
                      {...control}
                      defaultValue={
                        cover?.kind === "external" ? cover.source_url : ""
                      }
                      disabled={pending}
                      maxLength={2048}
                      type="url"
                    />
                  )}
                </Field>
                <p className="field-help">
                  {savesWithCopy
                    ? t("botanicalIdentityCover.externalSavedLocally")
                    : t("botanicalIdentityCover.externalSavedThenCopied")}
                </p>
              </>
            )}
          </FormLayout>
        </TaskDialog>
      )}

      {confirmRemove && cover && (
        <ConfirmDialog
          title={t("botanicalIdentityCover.removeIdentityCover")}
          description={
            <>
              {t("botanicalIdentityCover.thisRemovesOnlyTheBotanicalidentity")}
              {cover.kind === "external" &&
                t("botanicalIdentityCover.noRequestIsSentTo")}
            </>
          }
          confirmLabel={t("botanicalIdentityCover.removeCover")}
          pendingLabel={t("botanicalIdentityCover.removing")}
          cancelLabel={t("botanicalIdentityCover.cancel")}
          pending={pending}
          onConfirm={() => {
            void remove();
          }}
          onClose={() => {
            setConfirmRemove(false);
          }}
        />
      )}
    </>
  );

  if (featured) {
    return (
      <section
        className="identity-cover identity-cover-feature"
        aria-label={t("botanicalIdentityCover.representativeImage")}
      >
        <div ref={mediaTarget} className="identity-cover-feature__image">
          {state.status === "loading" && (
            <p role="status">
              {t("botanicalIdentityCover.loadingIdentityCover")}
            </p>
          )}
          {state.status === "ready" && !cover && (
            <p>{t("botanicalIdentityCover.noCoverImageYet")}</p>
          )}
          {linkOnly && <p>{t("botanicalIdentityCover.stillOnlyALink")}</p>}
          {cover?.kind === "local" && cover.deletion_pending ? (
            <p>{t("botanicalIdentityCover.localMediaDeletionIsPending")}</p>
          ) : cover && (broken || media.failed) ? (
            <p role="status">
              {t("botanicalIdentityCover.theCoverImageCouldNot")}
            </p>
          ) : cover && media.src ? (
            <img
              alt={t("botanicalIdentityCover.representativeImageFor", {
                identityLabel,
              })}
              decoding="async"
              loading="lazy"
              referrerPolicy={media.referrerPolicy}
              src={media.src}
              onError={() => {
                setBroken(true);
              }}
            />
          ) : null}
        </div>
        <div className="identity-cover-feature__aside">
          <p className="eyebrow">{t("botanicalIdentityCover.cover")}</p>
          {cover?.kind === "external" && (
            <p className="identity-cover-feature__caption">
              {coverAttribution}
              {cover.licence_label && (
                <>
                  {coverAttribution && " · "}
                  {cover.licence_url ? (
                    <a
                      href={cover.licence_url}
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {cover.licence_label}
                    </a>
                  ) : (
                    cover.licence_label
                  )}
                </>
              )}
              {(coverAttribution || cover.licence_label) && " · "}
              <a
                href={cover.source_url}
                rel="noopener noreferrer"
                target="_blank"
              >
                {t("botanicalIdentityCover.source")}
              </a>
            </p>
          )}
          {cover?.media_asset_id &&
            cover.kind === "local" &&
            showAssetMetadata && (
              <IdentityCoverMetadata
                key={cover.media_asset_id}
                id={cover.media_asset_id}
              />
            )}
          {unsaved && (
            <p className="identity-cover-feature__badge">
              {t("botanicalIdentityCover.notSavedLocally")}
            </p>
          )}
          {notice && (
            <p className="notice notice--success" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
          {state.status === "error" && (
            <div className="notice notice--error" role="alert">
              <p>{t("botanicalIdentityCover.florabaseCouldNotLoadThis")}</p>
              <button
                type="button"
                onClick={() => {
                  setAttempt((value) => value + 1);
                }}
              >
                {t("botanicalIdentityCover.retry")}
              </button>
            </div>
          )}
          {state.status === "ready" && (
            <div className="identity-cover-feature__actions">
              {canWrite && unsaved && (
                <button
                  disabled={pending}
                  type="button"
                  onClick={() => void copyCover(unsaved)}
                >
                  {pending
                    ? t("botanicalIdentityCover.savingLocalCopy")
                    : t("botanicalIdentityCover.saveLocalCopy")}
                </button>
              )}
              {canWrite && (
                <button
                  className={unsaved ? "button--secondary" : "button--primary"}
                  disabled={pending}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setCoverDirty(false);
                    setEditor(cover?.kind ?? "local");
                  }}
                >
                  {cover
                    ? t("botanicalIdentityCover.changeCover")
                    : t("botanicalIdentityCover.setCoverImage")}
                </button>
              )}
              {cover?.media_asset_id && (
                <a
                  className="button-link button--secondary"
                  href={`#/media/${cover.media_asset_id}`}
                >
                  {t("botanicalIdentityCover.openMediaRecord")}
                </a>
              )}
              {canWrite && cover && (
                <button
                  className="button--danger"
                  disabled={pending}
                  type="button"
                  onClick={() => {
                    setConfirmRemove(true);
                  }}
                >
                  {cover.kind === "local" && cover.deletion_pending
                    ? t("botanicalIdentityCover.retryRemoval")
                    : t("botanicalIdentityCover.removeCover")}
                </button>
              )}
            </div>
          )}
        </div>
        {dialogs}
      </section>
    );
  }

  const coverActions = (
    <>
      <button
        className="button--secondary"
        type="button"
        onClick={() => {
          setError(null);
          setCoverDirty(false);
          setEditor(cover?.kind ?? "local");
        }}
      >
        {cover
          ? t("botanicalIdentityCover.changeCover")
          : t("botanicalIdentityCover.setCoverImage")}
      </button>
      {cover && (
        <button
          className="button--danger"
          type="button"
          onClick={() => {
            setConfirmRemove(true);
          }}
        >
          {cover.kind === "local" && cover.deletion_pending
            ? t("botanicalIdentityCover.retryRemoval")
            : t("botanicalIdentityCover.removeCover")}
        </button>
      )}
    </>
  );

  return (
    <section
      className={
        integrated ? "identity-cover identity-cover--hero" : "identity-cover"
      }
      aria-label={t("botanicalIdentityCover.representativeImage")}
    >
      <div className="identity-cover__heading">
        {!integrated && (
          <div>
            <p className="eyebrow">
              {t("botanicalIdentityCover.representativeImage")}
            </p>
            <h3>{t("botanicalIdentityCover.identityCover")}</h3>
          </div>
        )}
        {state.status === "ready" &&
          (integrated ? (
            <div className="cover-actions">
              <OverflowMenu
                label={
                  cover
                    ? t("botanicalIdentityCover.manageCover")
                    : t("botanicalIdentityCover.addCover")
                }
                popoverClassName="cover-actions-popover"
              >
                <div className="overflow-actions">{coverActions}</div>
              </OverflowMenu>
            </div>
          ) : (
            <div className="cover-actions">
              <div className="actions">{coverActions}</div>
            </div>
          ))}
      </div>

      {notice && (
        <p className="notice notice--success" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="notice notice--error" role="alert">
          {error}
        </p>
      )}
      {state.status === "loading" && (
        <p role="status">{t("botanicalIdentityCover.loadingIdentityCover")}</p>
      )}
      {state.status === "error" && (
        <div className="notice notice--error">
          <p>{t("botanicalIdentityCover.florabaseCouldNotLoadThis")}</p>
          <button
            type="button"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("botanicalIdentityCover.retry")}
          </button>
        </div>
      )}
      {state.status === "ready" && !cover && (
        <div className="identity-cover__placeholder">
          <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
            <path
              d="M40 102C57 80 61 49 78 18M58 70C30 74 25 54 26 43C45 42 62 53 58 70ZM67 48C89 53 100 37 102 24C83 23 71 32 67 48Z"
              stroke="currentColor"
              strokeWidth="2"
            />
          </svg>
          <p className={integrated ? "sr-only" : undefined}>
            {t("botanicalIdentityCover.noRepresentativeCoverImageIs")}
          </p>
          <small>
            {t("botanicalIdentityCover.collectionPhotosRemainAttachedTo")}
          </small>
        </div>
      )}
      {state.status === "ready" && cover && (
        <div className="identity-cover__content">
          <div ref={mediaTarget} className="identity-cover__image-frame">
            {cover.kind === "local" && cover.deletion_pending ? (
              <div className="notice notice--error">
                {t("botanicalIdentityCover.localMediaDeletionIsPendingIts")}
              </div>
            ) : linkOnly ? (
              <div className="external-preview-disclosure">
                <span>{t("botanicalIdentityCover.stillOnlyALink")}</span>
                {unsaved && (
                  <button
                    className="button--secondary"
                    disabled={pending}
                    type="button"
                    onClick={() => void copyCover(unsaved)}
                  >
                    {pending
                      ? t("botanicalIdentityCover.savingLocalCopy")
                      : t("botanicalIdentityCover.saveLocalCopy")}
                  </button>
                )}
              </div>
            ) : broken || media.failed ? (
              <div className="notice notice--error" role="alert">
                {t("botanicalIdentityCover.theCoverImageIsUnavailable", {
                  value: cover.kind === "local" ? "uploaded" : "external",
                })}
              </div>
            ) : media.src ? (
              <img
                alt={t("botanicalIdentityCover.representativeImageFor", {
                  identityLabel,
                })}
                decoding="async"
                loading="lazy"
                referrerPolicy={media.referrerPolicy}
                src={media.src}
                onError={() => {
                  setBroken(true);
                }}
              />
            ) : null}
          </div>
          <div className="identity-cover__metadata">
            {cover.kind === "local" && (
              <strong>{t("botanicalIdentityCover.locallyManagedCover")}</strong>
            )}
            {cover.kind === "external" && (
              <>
                <p>
                  <strong>{t("botanicalIdentityCover.photo")}</strong>{" "}
                  {displayAttribution(cover.attribution)}
                </p>
                <a
                  href={cover.source_url}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  {t("botanicalIdentityCover.source")}
                </a>
                {cover.licence_label && !cover.licence_url && (
                  <p>
                    {t("botanicalIdentityCover.licence", {
                      licence_label: cover.licence_label,
                    })}
                  </p>
                )}
                {cover.licence_label && cover.licence_url && (
                  <a
                    href={cover.licence_url}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {t("botanicalIdentityCover.licence", {
                      licence_label: cover.licence_label,
                    })}
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {cover?.media_asset_id && cover.kind === "local" && showAssetMetadata && (
        <IdentityCoverMetadata
          key={cover.media_asset_id}
          id={cover.media_asset_id}
        />
      )}
      {cover?.media_asset_id && !integrated && (
        <a href={`#/media/${cover.media_asset_id}`}>
          {t("botanicalIdentityCover.openCoverMediaRecord")}
        </a>
      )}

      {dialogs}
    </section>
  );
}
