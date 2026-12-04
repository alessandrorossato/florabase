import { ActionButton } from "../components/Action";
import "./compact-gallery.css";
import { DetailEmptyState } from "../components/DetailEmptyState";
import { FieldLabel } from "../components/FieldLabel";
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";

import {
  ApiError,
  activeCsrfToken,
  isExpectedAuthCancellation,
  isPresentationRetainedState,
} from "../auth/api";
import { OverflowMenu } from "../components/ReferenceUI";
import { saveLocalCopy } from "../media/api";
import { ExternalCopyChoice } from "../media/ExternalCopyChoice";
import { useMediaDefaults } from "../media/useMediaDefaults";
import { MediaPicker } from "../media/MediaPicker";
import { useAuth } from "../auth/context";
import { useProtectedImage } from "./useProtectedImage";
import {
  cleanupCapturedPhotoIfNative,
  validateImageFile,
  type ImageValidationError,
} from "./imageValidation";
import {
  clearPrimaryPhoto,
  createExternalImage,
  getPrimaryPhoto,
  listPhotos,
  removePhoto,
  setPrimaryPhoto,
  updateExternalImage,
  updateLocalPhoto,
  uploadPhoto,
  type CollectionPhoto,
  type ExternalImage,
  type PhotoTarget,
  type PrimaryPhoto,
} from "./api";
import { getT } from "../i18n";
import { photosCatalog } from "../i18n/catalogs/photos";
const t = getT(photosCatalog);

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; photos: CollectionPhoto[] };
type Editor = "local" | "external" | CollectionPhoto | null;

export function PhotoDialog({
  title,
  className = "",
  onClose,
  children,
}: {
  title: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog.current
      ?.querySelector<HTMLElement>(
        "input:not([type=hidden]), textarea, select, button, a[href]",
      )
      ?.focus();
    return () => {
      previousFocus?.focus();
    };
  }, []);
  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className={`context-dialog ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={dialog}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            onClose();
            return;
          }
          if (event.key !== "Tab" || !dialog.current) return;
          const focusable = Array.from(
            dialog.current.querySelectorAll<HTMLElement>(
              "button:not([disabled]), input:not([disabled]):not([type=hidden]), textarea:not([disabled]), select:not([disabled]), a[href]",
            ),
          );
          const first = focusable.at(0);
          const last = focusable.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <h3 id={titleId}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.status === 422)
    return t("photosSection.checkThePhotoDetailsExternal");
  if (error instanceof ApiError && error.status === 409)
    return t("photosSection.thePhotoChangedOrIs");
  return t("photosSection.florabaseCouldNotSaveThis");
}

function validationMessage(reason: ImageValidationError): string {
  if (reason === "too_large") return t("photosSection.photoTooLarge");
  if (reason === "unsupported_type")
    return t("photosSection.photoUnsupportedType");
  return t("photosSection.chooseAJpegPngOr");
}

function ProtectedSectionImage({
  rawUrl,
  alt,
  className,
  onLoad,
  onBroken,
  wrapper = false,
  detailsHref,
}: {
  rawUrl: string;
  alt: string;
  className?: string;
  onLoad?: () => void;
  onBroken: () => void;
  wrapper?: boolean;
  detailsHref?: string;
}) {
  const [mediaTarget, media] = useProtectedImage({
    rawUrl,
    onError: () => {
      onBroken();
    },
  });
  const imageNode = media.src ? (
    <img
      alt={alt}
      className={className}
      decoding="async"
      loading="lazy"
      referrerPolicy={media.referrerPolicy}
      src={media.src}
      onLoad={onLoad}
      onError={onBroken}
    />
  ) : null;
  if (detailsHref) {
    return (
      <a
        ref={mediaTarget}
        href={detailsHref}
        aria-label={t("photosSection.openMediaDetailsFor", { alt })}
        className="gallery-image-link"
      >
        {imageNode}
        <span className="gallery-open-label" aria-hidden="true">
          {t("photosSection.open")}
        </span>
      </a>
    );
  }
  if (wrapper) {
    return <div ref={mediaTarget}>{imageNode}</div>;
  }
  return <span ref={mediaTarget}>{imageNode}</span>;
}

function ExternalPreview({
  photo,
  alt,
  compact = false,
  detailsHref,
}: {
  photo: ExternalImage;
  alt: string;
  compact?: boolean;
  detailsHref?: string;
}) {
  const [state, setState] = useState<"hidden" | "loading" | "loaded" | "error">(
    "hidden",
  );
  if (photo.thumbnail_url && state === "error")
    return <p role="status">{t("photosSection.theSavedLocalImageIs")}</p>;
  if (photo.thumbnail_url)
    return (
      <ProtectedSectionImage
        rawUrl={photo.thumbnail_url}
        alt={alt}
        className="collection-photo-image"
        detailsHref={detailsHref}
        onBroken={() => {
          setState("error");
        }}
      />
    );
  if (state === "hidden")
    return (
      <div className="external-preview-disclosure">
        {compact ? (
          <>
            <strong>{t("photosSection.externalImage")}</strong>
            <span>{new URL(photo.image_url).hostname}</span>
            <p className="field-help">
              {t("photosSection.previewContactsThisHostAnd")}
            </p>
          </>
        ) : (
          <p>
            {t("photosSection.loadingThisImageContactsAnd", {
              hostname: new URL(photo.image_url).hostname,
            })}
          </p>
        )}
        <button
          type="button"
          onClick={() => {
            setState("loading");
          }}
        >
          {t("photosSection.previewOnce")}
        </button>
      </div>
    );
  if (state === "error")
    return (
      <div className="notice notice--error" role="alert">
        <p>{t("photosSection.theExternalImageIsUnavailable")}</p>
        <button
          type="button"
          onClick={() => {
            setState("hidden");
          }}
        >
          {t("photosSection.dismiss")}
        </button>
      </div>
    );
  return (
    <div>
      {state === "loading" && (
        <p role="status" className={compact ? "gallery-loading" : undefined}>
          {t("photosSection.loadingExternalImage")}
        </p>
      )}
      <ProtectedSectionImage
        rawUrl={photo.image_url}
        alt={alt}
        className="collection-photo-image"
        detailsHref={detailsHref}
        onLoad={() => {
          setState("loaded");
        }}
        onBroken={() => {
          setState("error");
        }}
      />
    </div>
  );
}

export function PhotosSection({
  target,
  targetId,
  targetLabel,
  primaryPhoto = null,
  onPrimaryChanged,
  presentation = "standard",
}: {
  target: PhotoTarget;
  targetId: string;
  targetLabel: string;
  primaryPhoto?: PrimaryPhoto | null;
  onPrimaryChanged?: (photo: PrimaryPhoto | null) => void;
  presentation?: "standard" | "compact";
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>(null);
  // Only an open upload form needs the Settings → Media defaults.
  const mediaDefaults = useMediaDefaults(editor === "local");
  const [removing, setRemoving] = useState<CollectionPhoto | null>(null);
  const [pending, setPending] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [brokenLocal, setBrokenLocal] = useState<Set<string>>(new Set());
  const [primaryOverride, setPrimaryOverride] = useState<
    PrimaryPhoto | null | undefined
  >(undefined);
  const currentPrimary =
    primaryOverride === undefined ? primaryPhoto : primaryOverride;
  const supportsPrimary =
    target === "seed_lot" ||
    target === "plant" ||
    target === "plant_group" ||
    target === "harvest" ||
    target === "supplier" ||
    target === "vegetative_lot" ||
    target === "propagation_attempt";

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void listPhotos(target, targetId, capability, controller.signal)
      .then((photos) => {
        setState({ status: "ready", photos });
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(loadError))
          return;
        if (loadError instanceof ApiError && loadError.status === 401)
          sessionExpired();
        else setState({ status: "error" });
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, sessionExpired, target, targetId]);

  if (!isPresentationRetainedState(auth.state)) return null;
  const csrfToken = activeCsrfToken(auth.state);

  async function refresh(success: string, refreshPrimary = false) {
    const photos = await listPhotos(target, targetId, capability);
    setState({ status: "ready", photos });
    if (supportsPrimary && refreshPrimary) {
      const primary = await getPrimaryPhoto(target, targetId, capability);
      setPrimaryOverride(primary);
      onPrimaryChanged?.(primary);
    }
    setNotice(success);
  }

  async function choosePrimary(photo: CollectionPhoto | null) {
    if (!supportsPrimary || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    try {
      const next = photo
        ? await setPrimaryPhoto(
            target,
            targetId,
            { kind: photo.kind, photo_id: photo.id },
            csrfToken,
            capability,
          )
        : (await clearPrimaryPhoto(target, targetId, csrfToken, capability),
          null);
      setPrimaryOverride(next);
      onPrimaryChanged?.(next);
      setNotice(
        photo
          ? t("photosSection.primaryPhotoWasChanged")
          : t("photosSection.primaryDesignationWasRemovedThe"),
      );
    } catch (primaryError: unknown) {
      if (isExpectedAuthCancellation(primaryError)) return;
      if (primaryError instanceof ApiError && primaryError.status === 401) {
        auth.sessionExpired();
        return;
      }
      setError(t("photosSection.florabaseCouldNotChangeThe"));
    } finally {
      setPending(false);
    }
  }

  function closeEditor() {
    cleanupCapturedPhotoIfNative(capturedFile);
    setCapturedFile(null);
    setEditor(null);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || pending || !csrfToken) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string): string => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };
    const caption = field("caption");
    const attribution = field("attribution");
    setPending(true);
    setError(null);
    try {
      if (editor === "local") {
        const file = capturedFile ?? fileInput.current?.files?.[0];
        if (!file) {
          setError(t("photosSection.chooseAJpegPngOr"));
          return;
        }
        const check = validateImageFile(file);
        if (!check.ok) {
          setError(validationMessage(check.reason));
          return;
        }
        await uploadPhoto(
          target,
          targetId,
          file,
          {
            caption,
            attribution,
            licence_label: field("licence_label"),
            licence_url: field("licence_url"),
          },
          csrfToken,
          capability,
        );
        cleanupCapturedPhotoIfNative(capturedFile);
        setCapturedFile(null);
      } else if (editor === "external") {
        const reference = await createExternalImage(
          target,
          targetId,
          {
            image_url: field("image_url"),
            source_url: field("source_url"),
            attribution,
            caption: caption || null,
          },
          csrfToken,
          capability,
        );
        if (data.get("save_local_copy") === "on" && reference.media_asset_id) {
          try {
            await saveLocalCopy(
              reference.media_asset_id,
              csrfToken,
              capability,
            );
          } catch (failure) {
            setFailedCopy(reference.media_asset_id);
            setEditor(null);
            await refresh(t("photosSection.externalReferenceSaved"));
            if (failure instanceof ApiError && failure.status === 401)
              auth.sessionExpired();
            return;
          }
        }
      } else if (editor.kind === "local") {
        await updateLocalPhoto(
          editor.id,
          {
            caption: caption || null,
            attribution: attribution || null,
            display_order: Number(field("display_order")),
          },
          csrfToken,
          capability,
        );
      } else {
        await updateExternalImage(
          editor.id,
          {
            image_url: field("image_url"),
            source_url: field("source_url"),
            attribution,
            caption: caption || null,
            display_order: Number(field("display_order")),
          },
          csrfToken,
          capability,
        );
      }
      setEditor(null);
      try {
        await refresh(
          editor === "local" || editor === "external"
            ? t("photosSection.photoWasAdded")
            : t("photosSection.photoDetailsWereSaved"),
        );
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401)
          auth.sessionExpired();
        else setError(t("photosSection.photoWasSavedButPhotos"));
      }
    } catch (saveError: unknown) {
      if (saveError instanceof ApiError && saveError.status === 401) {
        auth.sessionExpired();
        return;
      }
      setError(messageFor(saveError));
    } finally {
      setPending(false);
    }
  }

  async function retryCopy() {
    if (!failedCopy || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    let saved = false;
    try {
      await saveLocalCopy(failedCopy, csrfToken, capability);
      saved = true;
      setFailedCopy(null);
      await refresh(t("photosSection.localCopySaved"), true);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        auth.sessionExpired();
      else
        setError(
          saved
            ? t("photosSection.localCopySavedButPhotos")
            : t("photosSection.localCopyCouldNotBe"),
        );
    } finally {
      setPending(false);
    }
  }

  async function confirmRemove() {
    if (!removing || pending || !csrfToken) return;
    setPending(true);
    setError(null);
    let removed = false;
    try {
      await removePhoto(removing.kind, removing.id, csrfToken, capability);
      removed = true;
      if (
        currentPrimary?.kind === removing.kind &&
        currentPrimary.photo_id === removing.id
      ) {
        setPrimaryOverride(null);
        onPrimaryChanged?.(null);
      }
      setRemoving(null);
      await refresh(t("photosSection.mediaUnlinkedFromThisRecord"), true);
    } catch (removeError: unknown) {
      if (isExpectedAuthCancellation(removeError)) return;
      if (removeError instanceof ApiError && removeError.status === 401) {
        auth.sessionExpired();
        return;
      }
      if (removed) {
        setError(t("photosSection.mediaWasUnlinkedButPhotos"));
        return;
      }
      setError(
        removing.kind === "local"
          ? t("photosSection.florabaseCouldNotUnlinkThis")
          : t("photosSection.florabaseCouldNotRemoveThis"),
      );
      if (supportsPrimary) {
        try {
          const primary = await getPrimaryPhoto(target, targetId, capability);
          setPrimaryOverride(primary);
          onPrimaryChanged?.(primary);
          setState({
            status: "ready",
            photos: await listPhotos(target, targetId, capability),
          });
        } catch {
          // The removal error remains visible; retry refreshes the authoritative state.
        }
      }
    } finally {
      setPending(false);
    }
  }

  const MediaContainer = presentation === "compact" ? "div" : Fragment;
  const editing =
    editor && editor !== "local" && editor !== "external" ? editor : null;
  const externalEditor = editor === "external" || editing?.kind === "external";

  return (
    <section
      className={`photos-section${presentation === "compact" ? " photos-section--compact" : ""}`}
      aria-labelledby={headingId}
    >
      <div className="photos-heading">
        <div>
          {presentation !== "compact" && (
            <p className="eyebrow">
              {target === "supplier"
                ? t("photosSection.supplierImagery")
                : t("photosSection.collectionEvidence")}
            </p>
          )}
          <h4
            id={headingId}
            className={presentation === "compact" ? "sr-only" : undefined}
          >
            {t("photosSection.photos")}
          </h4>
        </div>
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              setEditor("local");
              setError(null);
            }}
          >
            {presentation === "compact"
              ? t("photosSection.addMedia")
              : t("photosSection.addNewMedia")}
          </button>
          <button
            className="button--secondary"
            type="button"
            onClick={() => {
              setLinking(true);
            }}
          >
            {presentation === "compact"
              ? t("photosSection.linkExisting")
              : t("photosSection.linkExistingMedia")}
          </button>
          <button
            className="button--secondary"
            type="button"
            onClick={() => {
              setEditor("external");
              setError(null);
            }}
          >
            {presentation === "compact"
              ? t("photosSection.external")
              : t("photosSection.addExternalImage")}
          </button>
        </div>
      </div>
      {presentation !== "compact" && (
        <p className="field-help">
          {t("photosSection.uploadedPhotosAndSavedLocal")}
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
      {state.status === "loading" ? (
        <p role="status">{t("photosSection.loadingPhotos")}</p>
      ) : state.status === "error" ? (
        <div className="notice notice--error" role="alert">
          <p>{t("photosSection.florabaseCouldNotLoadPhotos")}</p>
          <button
            type="button"
            onClick={() => {
              setState({ status: "loading" });
              setAttempt((value) => value + 1);
            }}
          >
            {t("photosSection.retryPhotos")}
          </button>
        </div>
      ) : state.photos.length === 0 ? (
        <DetailEmptyState>{t("photosSection.noPhotosYet")}</DetailEmptyState>
      ) : (
        <div className="photo-gallery">
          {state.photos.map((photo) => {
            const alt =
              photo.caption ?? t("photosSection.photoFor", { targetLabel });
            return (
              <article className="photo-card" key={`${photo.kind}:${photo.id}`}>
                {presentation !== "compact" && (
                  <>
                    <p className="card-type">
                      {photo.kind === "local"
                        ? t("photosSection.uploadedPhoto")
                        : photo.content_url
                          ? t("photosSection.externalReferenceLocalCopySaved")
                          : t(
                              "photosSection.externalReferenceNotStoredLocally",
                            )}
                      {currentPrimary?.kind === photo.kind &&
                        currentPrimary.photo_id === photo.id && (
                          <span className="primary-photo-badge">
                            {t("photosSection.primary")}
                          </span>
                        )}
                    </p>
                  </>
                )}
                <MediaContainer
                  {...(presentation === "compact"
                    ? { className: "attached-media-preview" }
                    : {})}
                >
                  {photo.kind === "local" ? (
                    photo.deletion_pending ? (
                      <div className="notice notice--error">
                        <p>
                          {t("photosSection.deletionIsPendingTheProtected")}
                        </p>
                      </div>
                    ) : brokenLocal.has(photo.id) ? (
                      <div className="notice notice--error" role="alert">
                        {t("photosSection.theUploadedImageContentIs")}
                      </div>
                    ) : presentation === "compact" && photo.media_asset_id ? (
                      <ProtectedSectionImage
                        rawUrl={`/api/v1/media-assets/${photo.media_asset_id}/thumbnail`}
                        alt={alt}
                        className="collection-photo-image"
                        detailsHref={`#/media/${photo.media_asset_id}`}
                        onBroken={() => {
                          setBrokenLocal((ids) => new Set(ids).add(photo.id));
                        }}
                      />
                    ) : (
                      <ProtectedSectionImage
                        rawUrl={
                          photo.media_asset_id
                            ? `/api/v1/media-assets/${photo.media_asset_id}/thumbnail`
                            : `/api/v1/collection-photos/local/${photo.id}/thumbnail`
                        }
                        alt={alt}
                        className="collection-photo-image"
                        onBroken={() => {
                          setBrokenLocal((ids) => new Set(ids).add(photo.id));
                        }}
                      />
                    )
                  ) : (
                    <ExternalPreview
                      key={photo.thumbnail_url ?? photo.image_url}
                      photo={photo}
                      alt={alt}
                      compact={presentation === "compact"}
                      detailsHref={
                        presentation === "compact" && photo.media_asset_id
                          ? `#/media/${photo.media_asset_id}`
                          : undefined
                      }
                    />
                  )}
                </MediaContainer>
                <MediaContainer
                  {...(presentation === "compact"
                    ? { className: "attached-media-body" }
                    : {})}
                >
                  {presentation === "compact" && (
                    <>
                      <p className="card-type">
                        {photo.kind === "local"
                          ? t("photosSection.uploaded")
                          : t("photosSection.external")}
                        {photo.kind === "external" && photo.content_url && (
                          <span> {t("photosSection.localCopy")}</span>
                        )}
                        {currentPrimary?.kind === photo.kind &&
                          currentPrimary.photo_id === photo.id && (
                            <span className="primary-photo-badge">
                              {t("photosSection.primary")}
                            </span>
                          )}
                      </p>
                    </>
                  )}
                  {photo.caption && (
                    <p className="photo-caption">{photo.caption}</p>
                  )}
                  {presentation !== "compact" && photo.attribution && (
                    <p>
                      <strong>{t("photosSection.attribution")}</strong>{" "}
                      {photo.attribution}
                    </p>
                  )}
                  {presentation !== "compact" && photo.kind === "external" && (
                    <p>
                      <a
                        href={photo.source_url}
                        rel="noopener noreferrer"
                        target="_blank"
                      >
                        {t("photosSection.source", {
                          hostname: new URL(photo.source_url).hostname,
                        })}
                      </a>
                    </p>
                  )}
                  <div className="actions">
                    {presentation !== "compact" && photo.media_asset_id && (
                      <a href={`#/media/${photo.media_asset_id}`}>
                        {t("photosSection.openMediaDetails")}
                      </a>
                    )}
                    {presentation === "compact" ? (
                      <OverflowMenu
                        label="⋯"
                        ariaLabel={t("photosSection.actionsFor", { alt })}
                        disabled={pending}
                      >
                        {photo.media_asset_id && (
                          <a href={`#/media/${photo.media_asset_id}`}>
                            {t("photosSection.openMediaDetails")}
                          </a>
                        )}
                        {supportsPrimary &&
                          (currentPrimary?.kind === photo.kind &&
                          currentPrimary.photo_id === photo.id ? (
                            <button
                              className="button--secondary"
                              type="button"
                              disabled={pending}
                              aria-label={t(
                                "photosSection.removePrimaryDesignationFrom",
                                {
                                  name:
                                    photo.caption ??
                                    t("photosSection.kindPhoto", {
                                      kind: photo.kind,
                                    }),
                                },
                              )}
                              onClick={() => void choosePrimary(null)}
                            >
                              {t("photosSection.removePrimary")}
                            </button>
                          ) : (
                            (photo.kind === "external" ||
                              !photo.deletion_pending) && (
                              <button
                                className="button--secondary"
                                type="button"
                                disabled={pending}
                                aria-label={t(
                                  "photosSection.setNameAsPrimary",
                                  {
                                    name:
                                      photo.caption ??
                                      t("photosSection.kindPhoto", {
                                        kind: photo.kind,
                                      }),
                                  },
                                )}
                                onClick={() => void choosePrimary(photo)}
                              >
                                {t("photosSection.setAsPrimary")}
                              </button>
                            )
                          ))}
                        {(photo.kind === "external" ||
                          !photo.deletion_pending) && (
                          <ActionButton
                            icon="edit"
                            className="button--secondary"
                            type="button"
                            onClick={() => {
                              setEditor(photo);
                              setError(null);
                            }}
                          >
                            {t("photosSection.editDetails")}
                          </ActionButton>
                        )}
                        <button
                          className="button--danger"
                          type="button"
                          onClick={() => {
                            setRemoving(photo);
                            setError(null);
                          }}
                        >
                          {photo.kind === "local" && photo.deletion_pending
                            ? t("photosSection.unlinkUnavailableMedia")
                            : t("photosSection.unlinkFromThisRecord")}
                        </button>
                      </OverflowMenu>
                    ) : (
                      <>
                        {supportsPrimary &&
                          (currentPrimary?.kind === photo.kind &&
                          currentPrimary.photo_id === photo.id ? (
                            <button
                              className="button--secondary"
                              type="button"
                              disabled={pending}
                              aria-label={t(
                                "photosSection.removePrimaryDesignationFrom",
                                {
                                  name:
                                    photo.caption ??
                                    t("photosSection.kindPhoto", {
                                      kind: photo.kind,
                                    }),
                                },
                              )}
                              onClick={() => void choosePrimary(null)}
                            >
                              {t("photosSection.removePrimary")}
                            </button>
                          ) : (
                            (photo.kind === "external" ||
                              !photo.deletion_pending) && (
                              <button
                                className="button--secondary"
                                type="button"
                                disabled={pending}
                                aria-label={t(
                                  "photosSection.setNameAsPrimary",
                                  {
                                    name:
                                      photo.caption ??
                                      t("photosSection.kindPhoto", {
                                        kind: photo.kind,
                                      }),
                                  },
                                )}
                                onClick={() => void choosePrimary(photo)}
                              >
                                {t("photosSection.setAsPrimary")}
                              </button>
                            )
                          ))}
                        {(photo.kind === "external" ||
                          !photo.deletion_pending) && (
                          <ActionButton
                            icon="edit"
                            className="button--secondary"
                            type="button"
                            onClick={() => {
                              setEditor(photo);
                              setError(null);
                            }}
                          >
                            {t("photosSection.editDetails")}
                          </ActionButton>
                        )}
                        <button
                          className="button--danger"
                          type="button"
                          onClick={() => {
                            setRemoving(photo);
                            setError(null);
                          }}
                        >
                          {photo.kind === "local" && photo.deletion_pending
                            ? t("photosSection.unlinkUnavailableMedia")
                            : t("photosSection.unlinkFromThisRecord")}
                        </button>
                      </>
                    )}
                  </div>
                </MediaContainer>
              </article>
            );
          })}
        </div>
      )}
      {linking && (
        <MediaPicker
          target={target}
          targetId={targetId}
          targetLabel={targetLabel}
          onClose={() => {
            setLinking(false);
          }}
          onLinked={() => {
            setLinking(false);
            void refresh(
              t("photosSection.mediaLinkedToThisRecord"),
              true,
            ).catch(() => {
              setError(t("photosSection.mediaWasLinkedButPhotos"));
            });
          }}
        />
      )}
      {failedCopy && (
        <div className="notice notice--error" role="alert">
          <p>{t("photosSection.externalReferenceSavedLocalCopy")}</p>
          <button
            type="button"
            className="button--secondary"
            disabled={pending}
            onClick={() => void retryCopy()}
          >
            {t("photosSection.retrySave")}
          </button>
        </div>
      )}
      {editor && (
        <PhotoDialog
          className="photo-dialog"
          title={
            editor === "local"
              ? t("photosSection.addNewMedia")
              : editor === "external"
                ? t("photosSection.addExternalImage")
                : t("photosSection.editPhotoDetails")
          }
          onClose={() => {
            if (!pending) closeEditor();
          }}
        >
          <form onSubmit={(event) => void submit(event)}>
            {editor === "local" && (
              <>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.imageFile")}
                  </FieldLabel>
                  <input
                    ref={fileInput}
                    name="file"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required={!capturedFile}
                    disabled={pending}
                    onChange={(event) => {
                      const picked = event.currentTarget.files?.[0];
                      if (capturedFile) {
                        cleanupCapturedPhotoIfNative(capturedFile);
                        setCapturedFile(null);
                      }
                      if (!picked) return;
                      const check = validateImageFile(picked);
                      if (!check.ok) {
                        setError(validationMessage(check.reason));
                        event.currentTarget.value = "";
                      } else {
                        setError(null);
                      }
                    }}
                  />
                </label>
                <div className="actions">
                  <button
                    type="button"
                    className="button--secondary"
                    disabled={pending}
                    onClick={() => {
                      cameraInput.current?.click();
                    }}
                  >
                    {t("photosSection.takePhoto")}
                  </button>
                  <input
                    ref={cameraInput}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t("photosSection.takePhoto")}
                    disabled={pending}
                    onChange={(event) => {
                      const captured = event.currentTarget.files?.[0];
                      if (!captured) return;
                      const check = validateImageFile(captured);
                      if (!check.ok) {
                        cleanupCapturedPhotoIfNative(captured);
                        setCapturedFile(null);
                        setError(validationMessage(check.reason));
                        event.currentTarget.value = "";
                        return;
                      }
                      if (capturedFile) {
                        cleanupCapturedPhotoIfNative(capturedFile);
                      }
                      if (fileInput.current) {
                        fileInput.current.value = "";
                      }
                      setCapturedFile(captured);
                      setError(null);
                    }}
                  />
                </div>
                {capturedFile && (
                  <p className="field-help">
                    {t("photosSection.photoSelected", {
                      filename: capturedFile.name,
                    })}
                  </p>
                )}
              </>
            )}
            {externalEditor && (
              <>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.httpsImageUrl")}
                  </FieldLabel>
                  <input
                    name="image_url"
                    type="url"
                    maxLength={2048}
                    defaultValue={
                      editing?.kind === "external" ? editing.image_url : ""
                    }
                    required
                  />
                </label>
                <label>
                  <FieldLabel as="span" required>
                    {t("photosSection.httpsSourcePageUrl")}
                  </FieldLabel>
                  <input
                    name="source_url"
                    type="url"
                    maxLength={2048}
                    defaultValue={
                      editing?.kind === "external" ? editing.source_url : ""
                    }
                    required
                  />
                </label>
              </>
            )}
            <label>
              {t("photosSection.caption")}
              <textarea
                name="caption"
                maxLength={2000}
                defaultValue={editing?.caption ?? ""}
              />
            </label>
            <label>
              <FieldLabel as="span" required={externalEditor}>
                {t("photosSection.attributionSharedMedia")}
              </FieldLabel>
              <textarea
                key={`${externalEditor ? "external" : "local"}:${mediaDefaults ? "configured" : "built-in"}`}
                name="attribution"
                maxLength={2000}
                defaultValue={
                  editing?.attribution ??
                  (editor === "local"
                    ? mediaDefaults?.media_default_attribution
                    : null) ??
                  ""
                }
                required={externalEditor}
              />
            </label>
            {editor === "local" && (
              <>
                <label>
                  {t("photosSection.licenceLabel")}
                  <input
                    key={mediaDefaults ? "configured" : "built-in"}
                    name="licence_label"
                    maxLength={2000}
                    defaultValue={
                      mediaDefaults?.media_default_licence_label ?? ""
                    }
                  />
                </label>
                <label>
                  {t("photosSection.licenceUrl")}
                  <input
                    key={mediaDefaults ? "configured" : "built-in"}
                    name="licence_url"
                    type="url"
                    maxLength={2048}
                    defaultValue={
                      mediaDefaults?.media_default_licence_url ?? ""
                    }
                  />
                </label>
              </>
            )}
            {editor === "external" && <ExternalCopyChoice disabled={pending} />}
            {editing && (
              <label>
                <FieldLabel as="span" required>
                  {t("photosSection.displayOrderForThisRecord")}
                </FieldLabel>
                <input
                  name="display_order"
                  type="number"
                  min={0}
                  max={2147483647}
                  required
                  defaultValue={editing.display_order}
                />
              </label>
            )}
            {editing && <p>{t("photosSection.captionAndOrderApplyOnly")}</p>}
            {error && (
              <p className="notice notice--error" role="alert">
                {error}
              </p>
            )}
            <div className="actions">
              <button disabled={pending} type="submit">
                {pending
                  ? t("photosSection.saving")
                  : editor === "external"
                    ? t("photosSection.addImage")
                    : t("photosSection.save")}
              </button>
              <button
                className="button--secondary"
                disabled={pending}
                type="button"
                onClick={() => {
                  closeEditor();
                }}
              >
                {t("photosSection.cancel")}
              </button>
            </div>
          </form>
        </PhotoDialog>
      )}
      {removing && (
        <PhotoDialog
          title={
            removing.kind === "local"
              ? t("photosSection.unlinkUploadedPhoto")
              : t("photosSection.unlinkExternalImageReference")
          }
          onClose={() => {
            if (!pending) setRemoving(null);
          }}
        >
          <p>{t("photosSection.removeThisRecordSLink")}</p>
          {error && (
            <p className="notice notice--error" role="alert">
              {error}
            </p>
          )}
          <div className="actions">
            <button
              className="button--danger"
              disabled={pending}
              type="button"
              onClick={() => void confirmRemove()}
            >
              {pending
                ? t("photosSection.unlinking")
                : t("photosSection.unlinkFromThisRecord")}
            </button>
            <button
              className="button--secondary"
              disabled={pending}
              type="button"
              onClick={() => {
                setRemoving(null);
              }}
            >
              {t("photosSection.cancel")}
            </button>
          </div>
        </PhotoDialog>
      )}
    </section>
  );
}
