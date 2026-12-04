import { ActionButton } from "../components/Action";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { TaskDialog } from "../components/TaskDialog";
import { openDirectoryRoute } from "../components/recordNavigation";
import {
  createSavedView,
  deleteSavedView,
  listSavedViews,
  updateSavedView,
  type SavedView,
} from "./api";
import { savedViewsChanged } from "./events";
import {
  savedViewHash,
  surfaceLabels,
  type SavedState,
  type Surface,
} from "./state";
import { getT } from "../i18n";
import { savedViewsCatalog } from "../i18n/catalogs/savedViews";
const t = getT(savedViewsCatalog);

type Action =
  | { kind: "create" }
  | { kind: "rename" | "update" | "delete"; view: SavedView };

export function SavedViews({
  surface,
  state,
  allSurfaces = false,
  utilityActions,
  presentation = "inline",
}: {
  surface: Surface;
  state: SavedState | null;
  allSurfaces?: boolean;
  utilityActions?: ReactNode;
  presentation?: "inline" | "dialog";
}) {
  const auth = useAuth();
  const panelId = useId();
  const listTrigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const meaningful = Boolean(state && Object.keys(state).length);
  const token = activeCsrfToken(auth.state);

  useEffect(() => {
    if (!authorized || !expanded) return;
    const controller = new AbortController();
    void listSavedViews(
      allSurfaces ? undefined : surface,
      capability,
      controller.signal,
      offset,
    )
      .then((rows) => {
        if (!controller.signal.aborted) {
          setViews((previous) =>
            offset === 0 ? rows : [...(previous ?? []), ...rows],
          );
          setHasMore(rows.length === 100);
          setLoadingMore(false);
          setLoadError(false);
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else {
          setLoadError(true);
          setLoadingMore(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    expanded,
    surface,
    allSurfaces,
    offset,
    attempt,
    sessionExpired,
  ]);

  function begin(next: Action) {
    setError(null);
    setNotice(null);
    setName(next.kind === "rename" ? next.view.name : "");
    setAction(next);
  }
  function open(view: SavedView) {
    const hash =
      view.compatibility === "supported"
        ? savedViewHash(view.surface, view.state_version, view.state)
        : null;
    if (!hash) {
      setNotice(
        t("savedViews.hasUnsupportedOrIncompatibleSaved", { name: view.name }),
      );
      return;
    }
    setExpanded(false);
    openDirectoryRoute(hash);
  }
  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action || !token || pending) return;
    if (
      (action.kind === "create" || action.kind === "rename") &&
      !name.trim()
    ) {
      setError(t("savedViews.enterANameForThis"));
      return;
    }
    if ((action.kind === "create" || action.kind === "update") && !meaningful) {
      setError(t("savedViews.chooseASearchFilterOr"));
      return;
    }
    setPending(true);
    setError(null);
    try {
      if (action.kind === "delete")
        await deleteSavedView(action.view.id, token, capability);
      else if (action.kind === "rename")
        await updateSavedView(action.view.id, { name }, token, capability);
      else if (action.kind === "update")
        await updateSavedView(
          action.view.id,
          { state_version: 1, state: state ?? {} },
          token,
          capability,
        );
      else
        await createSavedView(
          { name, surface, state_version: 1, state: state ?? {} },
          token,
          capability,
        );
      // The Workbench panel and palette list Saved Views; tell them to refresh.
      window.dispatchEvent(new Event(savedViewsChanged));
      setNotice(
        action.kind === "delete"
          ? t("savedViews.savedViewDeletedYourRecords")
          : action.kind === "rename"
            ? t("savedViews.savedViewRenamed")
            : action.kind === "update"
              ? t("savedViews.savedViewUpdatedWithThe")
              : t("savedViews.viewSaved"),
      );
      setAction(null);
      setExpanded(true);
      setViews(null);
      setOffset(0);
      setAttempt((value) => value + 1);
      window.setTimeout(() => listTrigger.current?.focus(), 0);
    } catch (failure: unknown) {
      if (isExpectedAuthCancellation(failure)) return;
      if (failure instanceof ApiError && failure.status === 401)
        sessionExpired();
      else
        setError(
          failure instanceof ApiError && failure.status === 409
            ? t("savedViews.aSavedViewWithThis")
            : t("savedViews.couldNotSaveThisChange"),
        );
    } finally {
      setPending(false);
    }
  }

  const listPanel = (
    <section
      id={panelId}
      aria-label={
        allSurfaces
          ? t("savedViews.allSavedViews")
          : t("savedViews.savedViews", { value: surfaceLabels[surface] })
      }
      className="saved-views__panel"
    >
      <h3>
        {t("savedViews.savedViewsPlain")}
        {allSurfaces
          ? t("savedViews.acrossFlorabase")
          : ` · ${surfaceLabels[surface]}`}
      </h3>
      {notice && presentation === "dialog" && (
        <p role="status" className="field-help">
          {notice}
        </p>
      )}
      {presentation === "dialog" && (
        <div className="saved-views__controls">
          {meaningful && (
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                begin({ kind: "create" });
              }}
            >
              {t("savedViews.saveView")}
            </button>
          )}
          <ActionButton
            icon="close"
            type="button"
            className="button--quiet"
            onClick={() => {
              setExpanded(false);
            }}
          >
            {t("savedViews.close")}
          </ActionButton>
        </div>
      )}
      {loadError ? (
        <p role="alert">
          {t("savedViews.couldNotLoadSavedViews")}{" "}
          <button
            type="button"
            onClick={() => {
              setLoadError(false);
              setAttempt((value) => value + 1);
            }}
          >
            {t("savedViews.retrySavedViews")}
          </button>
        </p>
      ) : !views ? (
        <p role="status">{t("savedViews.loadingSavedViews")}</p>
      ) : !views.length ? (
        <p className="field-help">{t("savedViews.noSavedViewsYetApply")}</p>
      ) : (
        <ul className="saved-views__list">
          {views.map((view) => {
            const compatible =
              view.compatibility === "supported" &&
              Boolean(
                savedViewHash(view.surface, view.state_version, view.state),
              );
            return (
              <li key={view.id}>
                <div className="saved-views__name">
                  <strong>{view.name}</strong>
                  <span className="field-help">
                    {surfaceLabels[view.surface]}
                  </span>
                  {!compatible && (
                    <span className="field-help">
                      {t("savedViews.unsupportedOrIncompatibleSavedState")}
                    </span>
                  )}
                </div>
                <div className="saved-views__actions">
                  <button
                    type="button"
                    className="button--secondary"
                    aria-label={t("savedViews.open", { name: view.name })}
                    onClick={() => {
                      open(view);
                    }}
                  >
                    {t("savedViews.openPlain")}
                  </button>
                  <button
                    type="button"
                    className="button--secondary"
                    aria-label={t("savedViews.rename", { name: view.name })}
                    onClick={() => {
                      begin({ kind: "rename", view });
                    }}
                  >
                    {t("savedViews.renamePlain")}
                  </button>
                  {view.surface === surface && meaningful && (
                    <button
                      type="button"
                      className="button--secondary"
                      aria-label={t("savedViews.updateWithCurrentView", {
                        name: view.name,
                      })}
                      onClick={() => {
                        begin({ kind: "update", view });
                      }}
                    >
                      {t("savedViews.updateWithCurrentViewPlain")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="button--secondary"
                    aria-label={t("savedViews.delete", { name: view.name })}
                    onClick={() => {
                      begin({ kind: "delete", view });
                    }}
                  >
                    {t("savedViews.deletePlain")}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {hasMore && views && (
        <button
          type="button"
          className="button--secondary"
          disabled={loadingMore || loadError}
          onClick={() => {
            setLoadingMore(true);
            setOffset((value) => value + 100);
          }}
        >
          {" "}
          {loadingMore
            ? t("savedViews.loadingMoreSavedViews")
            : t("savedViews.showMoreSavedViews")}
        </button>
      )}
    </section>
  );

  return (
    <div
      className={`saved-views${presentation === "dialog" ? " saved-views--toolbar" : ""}`}
    >
      <div className="saved-views__controls">
        {meaningful && presentation === "inline" && (
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              begin({ kind: "create" });
            }}
          >
            {t("savedViews.saveView")}
          </button>
        )}
        <ActionButton
          icon="saved-views"
          type="button"
          className="button--secondary"
          aria-expanded={expanded}
          aria-haspopup={presentation === "dialog" ? "dialog" : undefined}
          ref={listTrigger}
          aria-controls={panelId}
          onClick={() => {
            if (!expanded) {
              setOffset(0);
              setViews(null);
              setHasMore(false);
              setLoadError(false);
            }
            setExpanded((value) => !value);
          }}
        >
          {t("savedViews.savedViewsPlain")}
          {allSurfaces && presentation === "inline"
            ? t("savedViews.allSurfaces")
            : ""}
        </ActionButton>
        {utilityActions}
      </div>
      {notice && presentation === "inline" && (
        <p role="status" className="field-help">
          {notice}
        </p>
      )}
      {expanded &&
        (presentation === "dialog" ? (
          <TaskDialog
            title={t("savedViews.savedViewsPlain")}
            className="saved-views-dialog"
            dismissOnBackdrop
            onClose={() => {
              if (!action) setExpanded(false);
            }}
          >
            {listPanel}
          </TaskDialog>
        ) : (
          listPanel
        ))}
      {action && (
        <TaskDialog
          title={
            action.kind === "create"
              ? t("savedViews.saveView")
              : action.kind === "rename"
                ? t("savedViews.renameSavedView")
                : action.kind === "update"
                  ? t("savedViews.updateWithCurrentViewPlain")
                  : t("savedViews.deleteSavedView")
          }
          onClose={() => {
            if (!pending) setAction(null);
          }}
        >
          <form
            onSubmit={(event) => {
              void submit(event);
            }}
          >
            <h3>
              {action.kind === "create"
                ? t("savedViews.saveView")
                : action.kind === "rename"
                  ? t("savedViews.renameSavedView")
                  : action.kind === "update"
                    ? t("savedViews.updateWithCurrentViewPlain")
                    : t("savedViews.deleteSavedView")}
            </h3>
            <p>
              {
                surfaceLabels[
                  action.kind === "create" ? surface : action.view.surface
                ]
              }
            </p>
            {action.kind === "create" || action.kind === "rename" ? (
              <div className="field">
                <label htmlFor={`${panelId}-name`}>
                  {t("savedViews.viewName")}
                </label>
                <input
                  id={`${panelId}-name`}
                  value={name}
                  maxLength={120}
                  disabled={pending}
                  aria-describedby={error ? `${panelId}-error` : undefined}
                  onChange={(event) => {
                    setName(event.currentTarget.value);
                  }}
                />
                <p className="field-help">
                  {t("savedViews.aUniqueNameOnThis")}
                </p>
              </div>
            ) : (
              <p>
                {action.kind === "delete"
                  ? t("savedViews.deleteCollectionAndReferenceRecords", {
                      name: action.view.name,
                    })
                  : t("savedViews.replaceTheSavedFiltersIn", {
                      name: action.view.name,
                    })}
              </p>
            )}
            {error && (
              <p
                id={`${panelId}-error`}
                role="alert"
                className="notice notice--error"
              >
                {error}
              </p>
            )}
            <div className="actions">
              <ActionButton
                type="submit"
                variant={action.kind === "delete" ? "danger" : "primary"}
                disabled={pending}
              >
                {pending
                  ? t("savedViews.saving")
                  : action.kind === "delete"
                    ? t("savedViews.deleteSavedView")
                    : action.kind === "update"
                      ? t("savedViews.updateSavedView")
                      : action.kind === "rename"
                        ? t("savedViews.renameSavedView")
                        : t("savedViews.saveView")}
              </ActionButton>
              <button
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={() => {
                  setAction(null);
                }}
              >
                {t("savedViews.cancel")}
              </button>
            </div>
          </form>
        </TaskDialog>
      )}
    </div>
  );
}
