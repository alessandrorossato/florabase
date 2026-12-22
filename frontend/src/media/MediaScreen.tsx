import { DetailLoading } from "../components/CollectionUI";
import { DirectorySkeleton, LoadingRegion } from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { RecordFrame } from "../components/detail";
import { PageFrame } from "../components/PageFrame";
import "./media.css";
import { ActionButton } from "../components/Action";
import { FieldLabel } from "../components/FieldLabel";
import { DirectoryTools } from "../components/DirectoryTools";
import { DirectorySortSelect } from "../components/DirectorySort";
import type { DirectorySort } from "../components/directorySort";
import { DirectoryResults } from "../components/DirectoryResults";
import { SavedViews } from "../saved-views/SavedViews";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type SyntheticEvent,
} from "react";
import { useAuth } from "../auth/context";
import {
  activeCsrfToken,
  ApiError,
  isDemoReadOnlyError,
  isExpectedAuthCancellation,
  NativeFileActionUnavailableError,
  openProtectedTab,
  ProtectedTabBlockedError,
} from "../auth/api";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/WorkspaceUI";
import { RecordNotFound } from "../components/RecordNotFound";
import { isPlainLinkClick } from "../components/recordNavigation";
import { useEditRoute } from "../components/useEditRoute";
import { componentsCatalog } from "../i18n/catalogs/components";
import { DirectorySearch } from "../components/ReferenceUI";
import { PhotoDialog } from "../photos/PhotosSection";
import { clearPrimaryPhoto, setPrimaryPhoto } from "../photos/api";
import {
  deleteMedia,
  editMediaLink,
  getMedia,
  listMedia,
  saveLocalCopy,
  refreshLocalCopy,
  removeLocalCopy,
  unlinkMedia,
  type MediaAsset,
  type MediaTargetFilter,
  type MediaDetail,
  type MediaLink,
  type MediaPage,
} from "./api";
import { MediaEditor } from "./MediaEditor";
import { formText, mediaError } from "./helpers";
import { MediaPreview } from "./MediaPreview";
import { MediaQuickPreview } from "./MediaQuickPreview";
import { readDirectoryState } from "../saved-views/state";
import {
  mediaDirectoryHash,
  mediaDetailHash,
  mediaOffset,
  mediaFocusId,
  navigateMedia,
  rememberMediaCard,
  subscribeMediaRoute,
} from "./navigation";
import { MediaLinker } from "./MediaLinker";
import { mediaTargets } from "./targets";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);
const tComponents = getT(componentsCatalog);

function title(asset: MediaAsset): string {
  return (
    asset.title ??
    asset.original_filename ??
    asset.attribution ??
    t("mediaScreen.externalImage")
  );
}
function hostname(url: string | null): string | null {
  try {
    return url ? new URL(url).hostname : null;
  } catch {
    return null;
  }
}
function Metadata({ asset }: { asset: MediaAsset }) {
  return (
    <dl className="media-facts">
      <div>
        <dt>{t("mediaScreen.source")}</dt>
        <dd>
          {asset.kind === "local"
            ? t("mediaScreen.localImage")
            : asset.content_url
              ? t("mediaScreen.externalReferenceLocalCopySaved")
              : t("mediaScreen.externalReferenceNotStoredLocally")}
        </dd>
      </div>
      {asset.fetched_at && (
        <div>
          <dt>{t("mediaScreen.saved")}</dt>
          <dd>{asset.fetched_at.slice(0, 10)}</dd>
        </div>
      )}
      {asset.media_type && (
        <div>
          <dt>{t("mediaScreen.fileType")}</dt>
          <dd>{asset.media_type}</dd>
        </div>
      )}
      {asset.width && asset.height && (
        <div>
          <dt>{t("mediaScreen.dimensions")}</dt>
          <dd>
            {t("mediaScreen.px", {
              width: String(asset.width),
              height: String(asset.height),
            })}
          </dd>
        </div>
      )}
      {asset.byte_size !== null && (
        <div>
          <dt>{t("mediaScreen.originalSize")}</dt>
          <dd>
            {t("mediaScreen.kib", {
              fixed: (asset.byte_size / 1024).toFixed(1),
            })}
          </dd>
        </div>
      )}
      <div>
        <dt>{t("mediaScreen.recordLinks")}</dt>
        <dd>
          {asset.collection_link_count === 0
            ? t("mediaScreen.unlinkedAsset")
            : asset.collection_link_count}
        </dd>
      </div>
      <div>
        <dt>{t("mediaScreen.botanicalidentityCovers")}</dt>
        <dd>{asset.cover_reference_count}</dd>
      </div>
      {asset.attribution && (
        <div>
          <dt>{t("mediaScreen.attribution")}</dt>
          <dd>{asset.attribution}</dd>
        </div>
      )}
      {asset.source_url && (
        <div>
          <dt>{t("mediaScreen.sourcePage")}</dt>
          <dd>
            <a href={asset.source_url} target="_blank" rel="noreferrer">
              {t("mediaScreen.openSourcePage")}
            </a>
          </dd>
        </div>
      )}
      {asset.licence_label && (
        <div>
          <dt>{t("mediaScreen.licence")}</dt>
          <dd>{asset.licence_label}</dd>
        </div>
      )}
      {asset.licence_url && (
        <div>
          <dt>{t("mediaScreen.licenceSource")}</dt>
          <dd>
            <a href={asset.licence_url} target="_blank" rel="noreferrer">
              {t("mediaScreen.readLicence")}
            </a>
          </dd>
        </div>
      )}
    </dl>
  );
}

function isMediaEditHash(hash: string) {
  const [pathname, query = ""] = hash.replace(/^#/, "").split("?", 2);
  const params = new URLSearchParams(query);
  return (
    params.get("tab") === "edit" ||
    params.get("action") === "edit" ||
    /^\/media\/[^/]+\/edit$/.test(pathname)
  );
}

export function MediaScreen({
  initialId,
  initialEdit = false,
}: {
  initialId?: string;
  initialEdit?: boolean;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const hash = useSyncExternalStore(
    subscribeMediaRoute,
    () => window.location.hash,
  );
  const offset = mediaOffset(hash);
  const directoryHash = mediaDirectoryHash(hash);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const focusedRoute = useRef<string | null>(null);
  const [pageResult, setPage] = useState<{
    value: MediaPage;
    key: string;
  } | null>(null);
  const [selected, setSelected] = useState<MediaAsset | null>(null);
  const view = useDirectoryView(
    "media",
    undefined,
    initialId ? readDirectoryState("media", directoryHash) : undefined,
  );
  const query = view.state.q;
  const setQuery = (value: string) => {
    view.update("q", value);
  };
  const kind = view.state.kind;
  const setKind = (value: string) => {
    view.update("kind", value);
  };
  const association = view.state.association;
  const setAssociation = (value: string) => {
    view.update("association", value);
  };
  const target = view.state.target;
  const setTarget = (value: MediaTargetFilter | "") => {
    view.update("target", value);
  };

  const sort = view.state.sort;
  const pageKey = JSON.stringify([
    query,
    kind,
    association,
    target,
    sort,
    offset,
  ]);
  const page =
    !initialId && pageResult?.key === pageKey ? pageResult.value : null;

  const [loadedDetail, setDetail] = useState<MediaDetail | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [requestError, setError] = useState<string | null>(null);
  const [missingId, setMissingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<"new" | MediaAsset | null>(null);
  const directEditHandled = useRef(false);
  const [linking, setLinking] = useState(false);
  const [removing, setRemoving] = useState<MediaLink | "asset" | "copy" | null>(
    null,
  );
  const [editingLink, setEditingLink] = useState<MediaLink | null>(null);
  const [pending, setPending] = useState(false);
  const [openingOriginal, setOpeningOriginal] = useState(false);
  const [originalError, setOriginalError] = useState<string | null>(null);
  const validId =
    !initialId ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      initialId,
    );
  const detail =
    loadedDetail?.id.toLowerCase() === initialId?.toLowerCase()
      ? loadedDetail
      : null;
  const routeWantsEdit =
    Boolean(initialId) && (initialEdit || isMediaEditHash(hash));
  const edit = useEditRoute({
    isDirty: () => false,
    requestDiscard: (proceed) => {
      proceed();
    },
    onDismiss: () => {
      setEditor(null);
    },
    routeIsEdit: Boolean(detail && editor && editor !== "new"),
    detailHash: detail ? mediaDetailHash(detail.id) : undefined,
  });
  useEffect(() => {
    if (!routeWantsEdit || !detail || directEditHandled.current) return;
    directEditHandled.current = true;
    setEditor(detail);
  }, [routeWantsEdit, detail]);
  const missing = Boolean(initialId) && missingId === initialId;
  // A failed read belongs to the record or page it was for; a value already on screen stays.
  const [readFailure, setReadFailure] = useState<{
    key: string;
    message: string;
    count: number;
  } | null>(null);
  const readKey = initialId ?? pageKey;
  const failedRead = readFailure?.key === readKey ? readFailure : null;
  const hasValue = Boolean(initialId ? detail : page);
  const error = validId
    ? (requestError ?? (hasValue ? null : (failedRead?.message ?? null)))
    : t("mediaScreen.thisMediaLinkHasAn");
  useEffect(() => {
    if (!validId || !authorized) return;
    const controller = new AbortController();
    if (initialId) {
      void getMedia(initialId, capability, controller.signal)
        .then((value) => {
          if (controller.signal.aborted) return;
          setDetail(value);
          setReadFailure(null);
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) failureHandler(failure);
        });
    } else {
      void listMedia(
        { query, kind, association, target, sort, offset },
        capability,
        controller.signal,
      )
        .then((value) => {
          if (controller.signal.aborted) return;
          if (offset > 0 && offset >= value.total) {
            const params = new URLSearchParams(
              mediaDirectoryHash().split("?", 2)[1],
            );
            const last =
              Math.floor(Math.max(0, value.total - 1) / value.limit) *
              value.limit;
            if (last) params.set("offset", String(last));
            else params.delete("offset");
            const focusId = mediaFocusId();
            navigateMedia(
              `#/media${params.size ? `?${params}` : ""}`,
              typeof focusId === "string" ? focusId : undefined,
              true,
            );
          } else {
            setPage({ value, key: pageKey });
            setReadFailure(null);
          }
        })
        .catch((failure: unknown) => {
          if (!controller.signal.aborted) failureHandler(failure);
        });
    }
    return () => {
      controller.abort();
    };
    function failureHandler(failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else if (
        failure instanceof ApiError &&
        failure.status === 404 &&
        initialId
      )
        setMissingId(initialId);
      else
        setReadFailure((previous) => ({
          key: readKey,
          message: mediaError(failure),
          count: previous?.key === readKey ? previous.count + 1 : 1,
        }));
    }
  }, [
    authorized,
    capability,
    initialId,
    validId,
    query,
    kind,
    association,
    target,
    sort,
    offset,
    attempt,
    pageKey,
    readKey,
    sessionExpired,
  ]);
  useEffect(() => {
    if (initialId) {
      if (detail && focusedRoute.current !== `${initialId}:${hash}`) {
        detailHeading.current?.focus();
        focusedRoute.current = `${initialId}:${hash}`;
      }
      return;
    }
    if (!page || focusedRoute.current === hash) return;
    const focusId = mediaFocusId();
    if (typeof focusId === "string") {
      const card = document.getElementById(`media-asset-${focusId}`);
      const target = card ?? document.getElementById(headingId);
      if (target) {
        if (!card) target.tabIndex = -1;
        target.focus();
      }
    }
    focusedRoute.current = hash;
  }, [initialId, detail, page, hash, headingId]);
  useEffect(() => {
    function clearRouteOverlays() {
      setSelected(null);
      setError(null);
      setOriginalError(null);
    }
    return subscribeMediaRoute(clearRouteOverlays);
  }, []);
  const token = activeCsrfToken(auth.state);
  function refresh(message: string) {
    setError(null);
    setOriginalError(null);
    setNotice(message);
    setAttempt((value) => value + 1);
  }
  async function handleOpenOriginal(url: string) {
    if (openingOriginal || !authorized) return;
    setOpeningOriginal(true);
    setOriginalError(null);
    try {
      await openProtectedTab({ path: url, capability });
    } catch (caught: unknown) {
      if (isExpectedAuthCancellation(caught)) return;
      if (caught instanceof ApiError && caught.status === 401) {
        sessionExpired();
        return;
      }
      if (
        caught instanceof ProtectedTabBlockedError ||
        caught instanceof NativeFileActionUnavailableError
      ) {
        setOriginalError(caught.message);
        return;
      }
      setOriginalError(t("mediaScreen.couldNotOpenTheOriginal"));
    } finally {
      setOpeningOriginal(false);
    }
  }
  function changeFilters() {
    setPage(null);
    setSelected(null);
    setOriginalError(null);
    const params = new URLSearchParams(window.location.hash.split("?", 2)[1]);
    params.delete("offset");
    window.history.replaceState(
      null,
      "",
      `#/media${params.size ? `?${params}` : ""}`,
    );
    setError(null);
  }
  async function action(run: () => Promise<void>, message: string) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await run();
      setRemoving(null);
      setEditingLink(null);
      refresh(message);
    } catch (failure) {
      if (isExpectedAuthCancellation(failure) || isDemoReadOnlyError(failure))
        return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else setError(mediaError(failure));
    } finally {
      setPending(false);
    }
  }
  function choose(asset: MediaAsset) {
    rememberMediaCard(asset.id);
    if (window.matchMedia("(max-width: 48rem)").matches)
      navigateMedia(mediaDetailHash(asset.id));
    else setSelected(asset);
  }
  async function saveLink(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingLink) return;
    const form = new FormData(event.currentTarget);
    await action(async () => {
      await editMediaLink(
        editingLink.id,
        {
          caption: formText(form, "caption") || null,
          display_order: Number(form.get("display_order")),
        },
        token,
        capability,
      );
    }, t("mediaScreen.recordLinkDetailsSaved"));
  }
  const localCopy = (d: MediaDetail) => (
    <section
      aria-label={t("mediaScreen.localCopy")}
      className="media-links-section"
    >
      <h3>{t("mediaScreen.localCopy")}</h3>
      {!d.content_url && (
        <p>
          {t("mediaScreen.onlyALinkIsStored")}{" "}
          {hostname(d.image_url) ?? t("mediaScreen.itsSource")}.
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          disabled={pending || d.deletion_pending}
          onClick={() => {
            void action(
              async () => {
                await (d.content_url ? refreshLocalCopy : saveLocalCopy)(
                  d.id,
                  token,
                  capability,
                );
              },
              d.content_url
                ? t("mediaScreen.localCopyRefreshed")
                : t("mediaScreen.localCopySaved"),
            );
          }}
        >
          {pending
            ? t("mediaScreen.savingLocalCopy")
            : d.content_url
              ? t("mediaScreen.refreshLocalCopy")
              : t("mediaScreen.saveLocalCopy")}
        </button>
        {(d.content_url !== null || d.local_copy_cleanup_pending) && (
          <button
            type="button"
            className="button--secondary"
            disabled={pending || d.deletion_pending}
            onClick={() => {
              setRemoving("copy");
            }}
          >
            {t("mediaScreen.removeLocalCopy")}
          </button>
        )}
      </div>
      {d.local_copy_cleanup_pending && (
        <p role="status">{t("mediaScreen.previousLocalCopyCleanupIs")}</p>
      )}
    </section>
  );

  return (
    <section
      className="media-workspace"
      aria-labelledby={headingId}
      onClick={(event) => {
        const anchor =
          event.target instanceof Element ? event.target.closest("a") : null;
        if (
          !initialId ||
          anchor?.getAttribute("href") !== directoryHash ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        navigateMedia(directoryHash, initialId);
      }}
    >
      {initialId ? (
        !detail &&
        !missing && (
          <h1 id={headingId} className="sr-only">
            {t("mediaScreen.mediaDetail")}
          </h1>
        )
      ) : (
        <PageFrame
          eyebrow={t("mediaScreen.explore")}
          title={t("mediaScreen.media")}
          titleId={headingId}
          description={t("mediaScreen.photographsAndImageReferencesFrom")}
          directory
          tools={
            <DirectoryTools
              onReset={() => {
                view.replace({
                  ...view.state,
                  kind: "",
                  association: "all",
                  target: "",
                });
                changeFilters();
              }}
              name={t("mediaScreen.media")}
              search={
                <DirectorySearch
                  hideLabel
                  id="media-search"
                  label={t("mediaScreen.searchMedia")}
                  placeholder={t("mediaScreen.titleFilenameOrAttribution")}
                  value={query}
                  onChange={(value) => {
                    setQuery(value);
                    changeFilters();
                  }}
                />
              }
              sort={
                <DirectorySortSelect
                  value={sort}
                  dateLabel={t("mediaScreen.added")}
                  onChange={(value: DirectorySort) => {
                    view.update("sort", value);
                    changeFilters();
                  }}
                />
              }
              savedViews={
                <SavedViews
                  presentation="dialog"
                  surface="media"
                  state={view.savedState}
                />
              }
              actions={
                <button
                  className="button--primary"
                  type="button"
                  onClick={() => {
                    setEditor("new");
                  }}
                >
                  {t("mediaScreen.addNewMedia")}
                </button>
              }
              filters={
                <>
                  <div className="field">
                    <label htmlFor="media-kind">
                      {t("mediaScreen.source")}
                    </label>
                    <select
                      id="media-kind"
                      value={kind}
                      onChange={(event) => {
                        setKind(event.target.value);
                        changeFilters();
                      }}
                    >
                      <option value="">{t("mediaScreen.allSources")}</option>
                      <option value="local">
                        {t("mediaScreen.localImages")}
                      </option>
                      <option value="external">
                        {t("mediaScreen.externalReferences")}
                      </option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="media-association">
                      {t("mediaScreen.recordLinks")}
                    </label>
                    <select
                      id="media-association"
                      value={association}
                      onChange={(event) => {
                        setAssociation(event.target.value);
                        changeFilters();
                      }}
                    >
                      <option value="all">{t("mediaScreen.allMedia")}</option>
                      <option value="linked">
                        {t("mediaScreen.linkedMedia")}
                      </option>
                      <option value="unlinked">
                        {t("mediaScreen.unlinkedMedia")}
                      </option>
                    </select>
                    <p className="field-help">
                      {t("mediaScreen.unlinkedMeansNoRecordLinks")}
                    </p>
                  </div>
                  <div className="field">
                    <label htmlFor="media-target-filter">
                      {t("mediaScreen.target")}
                    </label>
                    <select
                      id="media-target-filter"
                      value={target}
                      onChange={(event) => {
                        setTarget(event.target.value as MediaTargetFilter | "");
                        changeFilters();
                      }}
                    >
                      <option value="">{t("mediaScreen.allMedia")}</option>
                      <option value="collection">
                        {t("mediaScreen.collectionMedia")}
                      </option>
                      {mediaTargets.map((type) => (
                        <option key={type.id} value={type.id}>
                          {type.id === "plant_group"
                            ? t("mediaScreen.plantGroups")
                            : type.id === "seed_lot"
                              ? t("mediaScreen.seedLots")
                              : `${type.label}s`}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              }
              activeFilters={[
                ...(kind
                  ? [
                      {
                        label: t("mediaScreen.source"),
                        value:
                          kind === "local"
                            ? t("mediaScreen.localImages")
                            : t("mediaScreen.externalReferences"),
                        onRemove: () => {
                          setKind("");
                          changeFilters();
                        },
                      },
                    ]
                  : []),
                ...(association !== "all"
                  ? [
                      {
                        label: t("mediaScreen.recordLinks"),
                        value:
                          association === "linked"
                            ? t("mediaScreen.linked")
                            : t("mediaScreen.unlinked"),
                        onRemove: () => {
                          setAssociation("all");
                          changeFilters();
                        },
                      },
                    ]
                  : []),
                ...(target
                  ? [
                      {
                        label: t("mediaScreen.target"),
                        value: target.replaceAll("_", " "),
                        onRemove: () => {
                          setTarget("");
                          changeFilters();
                        },
                      },
                    ]
                  : []),
              ]}
            />
          }
        />
      )}
      {notice && (
        <p className="notice notice--success" role="status">
          {notice}
        </p>
      )}
      {error && !removing && !editingLink && (
        <div className="notice notice--error" role="alert">
          <p>{error}</p>
          <button
            type="button"
            onClick={() => {
              refresh("");
            }}
          >
            {t("mediaScreen.retry")}
          </button>
        </div>
      )}
      {failedRead && hasValue && (
        <StaleNotice
          failures={failedRead.count}
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        />
      )}
      {initialId ? (
        !detail ? (
          missing ? (
            <RecordNotFound
              kind="media_asset"
              directoryHref={directoryHash}
              directoryLabel={t("mediaScreen.media")}
              titleId={headingId}
            />
          ) : (
            !error && (
              <DetailLoading
                eyebrow={t("mediaScreen.mediaAsset")}
                label={t("mediaScreen.loadingMediaDetail")}
                parents={[
                  { label: t("mediaScreen.media"), href: directoryHash },
                ]}
              />
            )
          )
        ) : (
          <article className="media-detail record-detail-shell" key={detail.id}>
            <RecordFrame
              breadcrumbs={[
                { label: t("mediaScreen.media"), href: directoryHash },
                { label: title(detail) },
              ]}
              headingRef={detailHeading}
              titleId={headingId}
              kindLabel={t("mediaScreen.mediaAsset")}
              title={title(detail)}
              subtitle={
                <span className="media-status-badge">
                  {detail.kind === "local"
                    ? t("mediaScreen.localImage")
                    : detail.content_url
                      ? t("mediaScreen.externalReferenceSavedLocally")
                      : t("mediaScreen.externalReferenceNotSavedLocally")}
                </span>
              }
              onEdit={() => {
                setEditor(detail);
                edit.open(`${mediaDetailHash(detail.id)}?tab=edit`);
              }}
              editLabel={t("mediaScreen.editMediaDetails")}
              primaryAction={
                <button
                  type="button"
                  className={
                    detail.kind === "external" && !detail.content_url
                      ? "button--secondary"
                      : "button--primary"
                  }
                  disabled={detail.deletion_pending}
                  onClick={() => {
                    setLinking(true);
                  }}
                >
                  {t("mediaScreen.linkToAnotherRecord")}
                </button>
              }
            />
            <div
              className={`media-detail-overview${detail.kind === "external" && !detail.content_url ? " media-detail-overview--reference" : ""}`}
            >
              <MediaPreview
                key={`${detail.id}:${detail.content_url ?? "remote"}`}
                asset={detail}
                full
                allowExternal
              />
              <section aria-label={t("mediaScreen.sharedAssetMetadata")}>
                {detail.kind === "external" &&
                  !detail.content_url &&
                  localCopy(detail)}
                <h3>{t("mediaScreen.details")}</h3>
                <Metadata asset={detail} />
                {detail.content_url && !detail.deletion_pending && (
                  <div className="actions">
                    <button
                      type="button"
                      className="button--secondary"
                      disabled={openingOriginal || !authorized}
                      onClick={() => {
                        if (detail.content_url) {
                          void handleOpenOriginal(detail.content_url);
                        }
                      }}
                    >
                      {openingOriginal
                        ? t("mediaScreen.openingOriginal")
                        : t("mediaScreen.openOriginalImage")}
                    </button>
                  </div>
                )}
                {originalError && (
                  <p className="notice notice--error" role="alert">
                    {originalError}
                  </p>
                )}
              </section>
            </div>
            <div className="media-detail-references">
              <section className="media-links-section">
                <h3>{t("mediaScreen.linkedRecords")}</h3>
                {detail.links.length === 0 ? (
                  <p>{t("mediaScreen.noRecordLinksThisAsset")}</p>
                ) : (
                  <ul className="media-link-list">
                    {detail.links.map((link) => {
                      const targetLabel = mediaTargets.find(
                        (type) => type.id === link.target_type,
                      )?.label;
                      return (
                        <li key={link.id}>
                          <div>
                            <a href={link.target_url}>{link.target_label}</a>
                            <span className="record-preview__type">
                              {targetLabel}
                              {link.is_primary && (
                                <>
                                  {targetLabel && " · "}
                                  {t("mediaScreen.primaryImage")}
                                </>
                              )}
                            </span>
                            {link.caption && <p>{link.caption}</p>}
                            <p>
                              {t("mediaScreen.displayOrder", {
                                display_order: String(link.display_order),
                              })}
                            </p>
                          </div>
                          <div className="actions">
                            <ActionButton
                              icon="edit"
                              type="button"
                              className="button--secondary"
                              disabled={pending || detail.deletion_pending}
                              onClick={() => {
                                setEditingLink(link);
                              }}
                            >
                              {t("mediaScreen.editLinkDetails")}
                            </ActionButton>
                            {(link.target_type === "seed_lot" ||
                              link.target_type === "plant" ||
                              link.target_type === "plant_group" ||
                              link.target_type === "harvest" ||
                              link.target_type === "supplier") && (
                              <button
                                type="button"
                                className="button--secondary"
                                disabled={pending || detail.deletion_pending}
                                onClick={() => {
                                  const type = link.target_type;
                                  if (
                                    type !== "seed_lot" &&
                                    type !== "plant" &&
                                    type !== "plant_group" &&
                                    type !== "harvest" &&
                                    type !== "supplier"
                                  )
                                    return;
                                  void action(
                                    async () => {
                                      if (link.is_primary)
                                        await clearPrimaryPhoto(
                                          type,
                                          link.target_id,
                                          token,
                                          capability,
                                        );
                                      else
                                        await setPrimaryPhoto(
                                          type,
                                          link.target_id,
                                          {
                                            kind: detail.kind,
                                            photo_id: link.id,
                                          },
                                          token,
                                          capability,
                                        );
                                    },
                                    link.is_primary
                                      ? t(
                                          "mediaScreen.primaryDesignationCleared",
                                        )
                                      : t(
                                          "mediaScreen.primaryImageSelectedForThis",
                                        ),
                                  );
                                }}
                              >
                                {link.is_primary
                                  ? t("mediaScreen.clearPrimary")
                                  : t("mediaScreen.setAsPrimary")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="button--danger"
                              disabled={pending}
                              onClick={() => {
                                setError(null);
                                setRemoving(link);
                              }}
                            >
                              {t("mediaScreen.unlinkFromThisRecord")}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              <section className="media-links-section">
                <h3>{t("mediaScreen.covers")}</h3>
                {detail.covers.length === 0 ? (
                  <p>{t("mediaScreen.noCoverReferences")}</p>
                ) : (
                  <ul>
                    {detail.covers.map((cover) => (
                      <li key={cover.id}>
                        <a href={cover.url}>{cover.label}</a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {detail.kind === "external" &&
                detail.content_url &&
                localCopy(detail)}
            </div>
            <section className="media-delete-section">
              <h3>{t("mediaScreen.deleteMediaAsset")}</h3>
              <p>
                {detail.can_delete
                  ? t("mediaScreen.thisAssetIsFullyUnreferenced")
                  : t("mediaScreen.deletionBlockedRecordLinkS", {
                      collection_link_count: detail.collection_link_count,
                      cover_reference_count: detail.cover_reference_count,
                    })}
              </p>
              <button
                className="button--danger"
                type="button"
                disabled={pending || !detail.can_delete}
                onClick={() => {
                  setError(null);
                  setRemoving("asset");
                }}
              >
                {detail.deletion_pending
                  ? t("mediaScreen.retryAssetDeletion")
                  : t("mediaScreen.deleteMediaAsset")}
              </button>
            </section>
          </article>
        )
      ) : (
        <>
          {!page && !error && (
            <LoadingRegion label={t("mediaScreen.loadingMedia")}>
              <DirectorySkeleton view="tiles" results="line" rows={12} />
            </LoadingRegion>
          )}
          {page && (
            <div className="media-directory-layout">
              <div className="media-directory-results">
                <DirectoryResults
                  count={page.items.length}
                  total={page.total}
                />
                <div
                  className="media-grid"
                  aria-label={t("mediaScreen.mediaAssets")}
                >
                  {page.items.map((asset) => (
                    <a
                      className="media-choice button--secondary"
                      href={mediaDetailHash(asset.id)}
                      key={asset.id}
                      id={`media-asset-${asset.id}`}
                      onClick={(event) => {
                        if (!isPlainLinkClick(event)) return;
                        event.preventDefault();
                        choose(asset);
                      }}
                    >
                      <MediaPreview asset={asset} />
                      <strong title={title(asset)}>{title(asset)}</strong>
                      <span>
                        {asset.kind === "local"
                          ? t("mediaScreen.localImage")
                          : asset.content_url
                            ? t("mediaScreen.externalReferenceLocalCopySaved")
                            : t(
                                "mediaScreen.externalReferenceNotStoredLocally",
                              )}
                      </span>
                      <span>
                        {asset.collection_link_count === 0
                          ? t("mediaScreen.unlinked")
                          : t("mediaScreen.collectionLinkCountRecordLinks", {
                              collection_link_count:
                                asset.collection_link_count,
                            })}
                        {asset.cover_reference_count > 0 &&
                          t("mediaScreen.coverReferenceS", {
                            cover_reference_count: asset.cover_reference_count,
                          })}
                      </span>
                    </a>
                  ))}
                </div>
                {page.total === 0 && (
                  <EmptyState
                    action={
                      query || kind || association !== "all" || target
                        ? {
                            label: tComponents(
                              "workspaceUI.clearSearchAndFilters",
                            ),
                            onClick: () => {
                              view.replace({
                                ...view.state,
                                q: "",
                                kind: "",
                                association: "all",
                                target: "",
                              });
                              changeFilters();
                            },
                          }
                        : {
                            label: t("mediaScreen.addFirstMedia"),
                            variant: "primary",
                            onClick: () => {
                              setEditor("new");
                            },
                          }
                    }
                  >
                    {t("mediaScreen.noMatchingMediaAddA")}
                  </EmptyState>
                )}
                <div className="actions media-pagination">
                  <button
                    type="button"
                    disabled={offset === 0}
                    onClick={() => {
                      const params = new URLSearchParams(
                        directoryHash.split("?", 2)[1],
                      );
                      const next = Math.max(0, offset - page.limit);
                      if (next) params.set("offset", String(next));
                      else params.delete("offset");
                      navigateMedia(
                        `#/media${params.size ? `?${params}` : ""}`,
                      );
                      setPage(null);
                      setSelected(null);
                    }}
                  >
                    {t("mediaScreen.previousMedia")}
                  </button>
                  <span>
                    {page.total === 0
                      ? t("mediaScreen.n0Assets")
                      : t("mediaScreen.of", {
                          value: String(offset + 1),
                          min: String(
                            Math.min(offset + page.limit, page.total),
                          ),
                          total: String(page.total),
                        })}
                  </span>
                  <button
                    type="button"
                    disabled={offset + page.limit >= page.total}
                    onClick={() => {
                      const params = new URLSearchParams(
                        directoryHash.split("?", 2)[1],
                      );
                      params.set("offset", String(offset + page.limit));
                      navigateMedia(`#/media?${params}`);
                      setPage(null);
                      setSelected(null);
                    }}
                  >
                    {t("mediaScreen.nextMedia")}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      {selected && !initialId && (
        <MediaQuickPreview
          key={selected.id}
          asset={selected}
          onSaved={() => {
            refresh(t("mediaScreen.localCopySaved"));
          }}
          onClose={() => {
            setSelected(null);
          }}
        />
      )}
      {editor && (
        <MediaEditor
          asset={editor === "new" ? undefined : editor}
          onClose={() => {
            if (editor !== "new") edit.close();
            else setEditor(null);
          }}
          onSaved={() => {
            if (editor !== "new") edit.close(true);
            else setEditor(null);
            if (initialId) refresh(t("mediaScreen.mediaDetailsSaved"));
            else {
              changeFilters();
              refresh(t("mediaScreen.mediaAssetAddedToThe"));
            }
          }}
        />
      )}
      {linking && detail && (
        <MediaLinker
          asset={detail}
          onClose={() => {
            setLinking(false);
          }}
          onLinked={() => {
            setLinking(false);
            refresh(t("mediaScreen.mediaLinkedToTheRecord"));
          }}
        />
      )}
      {editingLink && (
        <PhotoDialog
          title={t("mediaScreen.editRecordLinkDetails")}
          onClose={() => {
            if (!pending) {
              setEditingLink(null);
              setError(null);
            }
          }}
        >
          <form onSubmit={(event) => void saveLink(event)}>
            <p>{editingLink.target_label}</p>
            <div className="field">
              <label htmlFor="media-edit-caption">
                {t("mediaScreen.captionForThisRecord")}
              </label>
              <textarea
                id="media-edit-caption"
                name="caption"
                maxLength={2000}
                defaultValue={editingLink.caption ?? ""}
                disabled={pending}
              />
            </div>
            <div className="field">
              <FieldLabel required htmlFor="media-edit-order">
                {t("mediaScreen.displayOrderForThisRecord")}
              </FieldLabel>
              <input
                id="media-edit-order"
                name="display_order"
                type="number"
                min={0}
                max={2147483647}
                required
                defaultValue={editingLink.display_order}
                disabled={pending}
              />
            </div>
            {error && (
              <p className="notice notice--error" role="alert">
                {error}
              </p>
            )}
            <div className="actions">
              <button type="submit" disabled={pending}>
                {t("mediaScreen.saveLinkDetails")}
              </button>
              <button
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={() => {
                  setEditingLink(null);
                  setError(null);
                }}
              >
                {t("mediaScreen.cancel")}
              </button>
            </div>
          </form>
        </PhotoDialog>
      )}
      {removing && detail && (
        <ConfirmDialog
          title={
            removing === "asset"
              ? t("mediaScreen.deleteMediaAssetPermanently")
              : removing === "copy"
                ? t("mediaScreen.removeLocalCopyQuestion")
                : t("mediaScreen.unlinkFromThisRecordQuestion")
          }
          description={
            removing === "asset"
              ? t("mediaScreen.thisRemovesTheFullyUnreferenced")
              : removing === "copy"
                ? t("mediaScreen.removeTheSavedImageFrom")
                : t("mediaScreen.removeThisLinkFromIts", {
                    target_label: removing.target_label,
                  })
          }
          confirmLabel={
            removing === "asset"
              ? t("mediaScreen.deleteMediaAsset")
              : removing === "copy"
                ? t("mediaScreen.removeLocalCopy")
                : t("mediaScreen.unlinkFromThisRecord")
          }
          pendingLabel={t("mediaScreen.working")}
          cancelLabel={t("mediaScreen.cancel")}
          pending={pending}
          error={error}
          onConfirm={() => {
            if (removing === "asset")
              void action(async () => {
                await deleteMedia(detail.id, token, capability);
                navigateMedia(directoryHash, detail.id);
                setDetail(null);
                setPage(null);
              }, t("mediaScreen.mediaAssetDeleted"));
            else if (removing === "copy")
              void action(async () => {
                await removeLocalCopy(detail.id, token, capability);
              }, t("mediaScreen.localCopyRemovedExternalReference"));
            else
              void action(async () => {
                await unlinkMedia(removing.id, token, capability);
              }, t("mediaScreen.recordLinkRemovedMediaRetained"));
          }}
          onClose={() => {
            setRemoving(null);
            setError(null);
          }}
        />
      )}
    </section>
  );
}
