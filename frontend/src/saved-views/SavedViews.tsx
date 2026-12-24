import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import {
  activeCsrfToken,
  ApiError,
  isExpectedAuthCancellation,
} from "../auth/api";
import { useAuth } from "../auth/context";
import { savedViewsCache } from "../cache/detailCountCaches";
import { ActionButton } from "../components/Action";
import { useAnnounce } from "../components/announcer/context";
import { AsyncBoundary } from "../components/async/AsyncBoundary";
import { SkeletonText } from "../components/async/Skeleton";
import { useAsyncResource } from "../components/async/useAsyncResource";
import {
  isPlainLinkClick,
  openDirectoryRoute,
} from "../components/recordNavigation";
import { Icon } from "../components/Icon";
import { OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { useFormDismissal } from "../components/useUnsavedChangesGuard";
import { listAllSavedViews } from "./allViews";
import {
  createSavedView,
  deleteSavedView,
  updateSavedView,
  type SavedView,
} from "./api";
import { savedViewsChanged } from "./events";
import {
  defaultViewHash,
  defaultViewLabels,
  savedViewHash,
  surfaceLabels,
  type SavedState,
  type Surface,
} from "./state";
import { getT } from "../i18n";
import { savedViewsCatalog } from "../i18n/catalogs/savedViews";
import "./saved-views.css";
const t = getT(savedViewsCatalog);

type Action =
  | { kind: "create" }
  | { kind: "rename" | "update" | "delete"; view: SavedView };

const actionTitles: Record<Action["kind"], string> = {
  create: t("savedViews.saveAsView"),
  rename: t("savedViews.renameSavedView"),
  update: t("savedViews.updateSavedView"),
  delete: t("savedViews.deleteSavedView"),
};
const notices: Record<Action["kind"], string> = {
  create: t("savedViews.viewSaved"),
  rename: t("savedViews.savedViewRenamed"),
  update: t("savedViews.savedViewUpdatedWithThe"),
  delete: t("savedViews.savedViewDeletedYourRecords"),
};

/** The ordinary URL a view opens, or null when this version cannot open it. */
const viewHref = (view: SavedView) =>
  view.compatibility === "supported"
    ? savedViewHash(view.surface, view.state_version, view.state)
    : null;

/**
 * The saved views of one directory as a row above its results (SAVED-VIEWS-001): the default
 * list, each view, Save as view once filters differ from both, and the actions of the view in
 * use. The entries are links to the ordinary filtered URL, so they are not ARIA tabs. Without
 * views and without filters there is no row.
 */
export function SavedViews({
  surface,
  state,
}: {
  surface: Surface;
  state: SavedState | null;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const announce = useAnnounce();
  const id = useId();
  const token = activeCsrfToken(auth.state);
  const canEdit =
    auth.state.status === "authenticated" && !auth.state.session.demo_readonly;
  const list = useAsyncResource({
    resourceKey: surface,
    load: async (owner, signal) => {
      const views = await listAllSavedViews(surface, owner, signal);
      savedViewsCache.set(owner, surface, views);
      return views;
    },
    initial: (owner) => savedViewsCache.get(owner, surface),
  });
  const { reload } = list;
  useEffect(() => {
    window.addEventListener(savedViewsChanged, reload);
    return () => {
      window.removeEventListener(savedViewsChanged, reload);
    };
  }, [reload]);

  const views = list.state.status === "ready" ? list.state.value : [];
  const tabs = views.flatMap((view) => {
    const href = viewHref(view);
    return href ? [{ view, href }] : [];
  });
  const filtered = Boolean(state && Object.keys(state).length);
  const here = filtered && state ? savedViewHash(surface, 1, state) : null;
  // The view last opened or matched stays the subject of the menu while its filters are being
  // changed, so "update with current filters" has something to update.
  const [usedId, setUsedId] = useState<string | null>(null);
  const matches = tabs.filter(({ href }) => href === here);
  const current =
    matches.find(({ view }) => view.id === usedId)?.view ?? matches.at(0)?.view;
  if (current ? current.id !== usedId : !filtered && usedId !== null)
    setUsedId(current?.id ?? null);
  const used = views.find((view) => view.id === usedId);

  const [managing, setManaging] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const row = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLUListElement>(null);
  const currentKey = current?.id ?? (filtered ? null : "default");
  useEffect(() => {
    // Bring the entry in use into a long row without moving the page.
    const box = scroller.current;
    const link = box?.querySelector<HTMLElement>("[aria-current]");
    if (!box || !link) return;
    const outer = box.getBoundingClientRect();
    const inner = link.getBoundingClientRect();
    if (inner.left < outer.left) box.scrollLeft -= outer.left - inner.left;
    else if (inner.right > outer.right)
      box.scrollLeft += inner.right - outer.right;
  }, [currentKey, views.length]);
  const [saves, setSaves] = useState(0);
  useEffect(() => {
    // The control that opened the dialog can be gone after a save (Save as view, the last view).
    if (saves === 0 || document.activeElement !== document.body) return;
    const target =
      row.current?.querySelector<HTMLElement>("[aria-current]") ??
      row.current?.querySelector<HTMLElement>("button, a[href]") ??
      document.querySelector<HTMLElement>("main h1");
    if (target?.matches("h1")) target.tabIndex = -1;
    target?.focus({ preventScroll: true });
  }, [saves]);

  const { dismiss, discardDialog } = useFormDismissal({
    busy: pending,
    onClose: () => {
      setAction(null);
    },
    isDirty: () => name !== (action?.kind === "rename" ? action.view.name : ""),
  });
  function begin(next: Action) {
    setError(null);
    setNotice(null);
    setName(next.kind === "rename" ? next.view.name : "");
    setAction(next);
  }
  function open(view: SavedView) {
    const href = viewHref(view);
    if (!href) {
      setNotice(
        t("savedViews.hasUnsupportedOrIncompatibleSaved", { name: view.name }),
      );
      return;
    }
    setManaging(false);
    setUsedId(view.id);
    openDirectoryRoute(href);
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
    setPending(true);
    setError(null);
    try {
      let next = views;
      if (action.kind === "delete") {
        await deleteSavedView(action.view.id, token, capability);
        next = views.filter((view) => view.id !== action.view.id);
      } else if (action.kind === "create") {
        const saved = await createSavedView(
          { name, surface, state_version: 1, state: state ?? {} },
          token,
          capability,
        );
        setUsedId(saved.id);
        next = [...views, saved];
      } else {
        const saved = await updateSavedView(
          action.view.id,
          action.kind === "rename"
            ? { name }
            : { state_version: 1, state: state ?? {} },
          token,
          capability,
        );
        next = views.map((view) => (view.id === saved.id ? saved : view));
      }
      list.replace(next);
      // This row and the command palette read the list again, in the server's order.
      window.dispatchEvent(new Event(savedViewsChanged));
      setNotice(notices[action.kind]);
      announce(notices[action.kind]);
      setAction(null);
      setSaves((value) => value + 1);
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

  const failed = list.state.status === "error";
  const canSave = canEdit && filtered && !current;
  const defaultLabel = defaultViewLabels[surface];
  const defaultHref = defaultViewHash(surface);
  const showRow = views.length > 0 || canSave || failed;
  return (
    <>
      {showRow && (
        <nav
          ref={row}
          className="view-tabs"
          aria-label={t("savedViews.viewsOf", {
            value: surfaceLabels[surface],
          })}
        >
          <ul ref={scroller} className="view-tabs__list">
            {defaultLabel && (
              <li>
                <a
                  href={defaultHref}
                  className="view-tabs__link"
                  aria-current={filtered ? undefined : "true"}
                  onClick={(event) => {
                    if (!isPlainLinkClick(event)) return;
                    event.preventDefault();
                    openDirectoryRoute(defaultHref);
                  }}
                >
                  {defaultLabel}
                </a>
              </li>
            )}
            {tabs.map(({ view, href }) => (
              <li key={view.id}>
                <a
                  href={href}
                  className="view-tabs__link"
                  title={view.name}
                  aria-current={view.id === current?.id ? "true" : undefined}
                  onClick={(event) => {
                    if (!isPlainLinkClick(event)) return;
                    event.preventDefault();
                    open(view);
                  }}
                >
                  {view.name}
                </a>
              </li>
            ))}
          </ul>
          {failed && (
            <p className="view-tabs__failed">
              {t("savedViews.couldNotLoadSavedViews")}{" "}
              <button type="button" className="button--quiet" onClick={reload}>
                {t("savedViews.retrySavedViews")}
              </button>
            </p>
          )}
          {canSave && (
            <ActionButton
              icon="add"
              type="button"
              className="button--quiet view-tabs__save"
              onClick={() => {
                begin({ kind: "create" });
              }}
            >
              {t("savedViews.saveAsView")}
            </ActionButton>
          )}
          {canEdit && views.length > 0 && (
            <OverflowMenu
              ariaLabel={t("savedViews.viewActions")}
              label={t("savedViews.viewActions")}
              triggerContent={<Icon name="more" />}
            >
              <div className="view-tabs__menu">
                {used && (
                  <>
                    <button
                      type="button"
                      className="button--quiet"
                      onClick={() => {
                        begin({ kind: "rename", view: used });
                      }}
                    >
                      {t("savedViews.renameNamed", { name: used.name })}
                    </button>
                    {filtered && !current && (
                      <button
                        type="button"
                        className="button--quiet"
                        onClick={() => {
                          begin({ kind: "update", view: used });
                        }}
                      >
                        {t("savedViews.updateNamed", { name: used.name })}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button--quiet view-tabs__delete"
                      onClick={() => {
                        begin({ kind: "delete", view: used });
                      }}
                    >
                      {t("savedViews.deleteNamed", { name: used.name })}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="button--quiet"
                  onClick={() => {
                    setNotice(null);
                    setManaging(true);
                  }}
                >
                  {t("savedViews.manageViews")}
                </button>
              </div>
            </OverflowMenu>
          )}
        </nav>
      )}
      {managing && (
        <TaskDialog
          title={t("savedViews.manageViews")}
          className="saved-views-dialog"
          dismissOnBackdrop
          onClose={() => {
            if (!action) setManaging(false);
          }}
        >
          <div className="section-heading">
            <h3>
              {t("savedViews.savedViews", { value: surfaceLabels[surface] })}
            </h3>
            <ActionButton
              icon="close"
              type="button"
              className="button--quiet"
              onClick={() => {
                setManaging(false);
              }}
            >
              {t("savedViews.close")}
            </ActionButton>
          </div>
          {notice && (
            <p role="status" className="field-help">
              {notice}
            </p>
          )}
          <AsyncBoundary
            state={list.state}
            onRetry={reload}
            loadingLabel={t("savedViews.loadingSavedViews")}
            skeleton={<SkeletonText />}
            errorMessage={t("savedViews.couldNotLoadSavedViews")}
          >
            {(rows) =>
              rows.length === 0 ? (
                <p className="field-help">
                  {t("savedViews.noSavedViewsYetApply")}
                </p>
              ) : (
                <ul className="saved-views__list">
                  {rows.map((view) => (
                    <li key={view.id}>
                      <div className="saved-views__name">
                        <strong>{view.name}</strong>
                        {!viewHref(view) && (
                          <span className="field-help">
                            {t(
                              "savedViews.unsupportedOrIncompatibleSavedState",
                            )}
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
                          aria-label={t("savedViews.rename", {
                            name: view.name,
                          })}
                          onClick={() => {
                            begin({ kind: "rename", view });
                          }}
                        >
                          {t("savedViews.renamePlain")}
                        </button>
                        {filtered && (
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
                          aria-label={t("savedViews.delete", {
                            name: view.name,
                          })}
                          onClick={() => {
                            begin({ kind: "delete", view });
                          }}
                        >
                          {t("savedViews.deletePlain")}
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </AsyncBoundary>
        </TaskDialog>
      )}
      {action && (
        <TaskDialog
          title={actionTitles[action.kind]}
          dismissOnBackdrop={
            action.kind === "create" || action.kind === "rename"
          }
          onClose={dismiss}
        >
          <form
            onSubmit={(event) => {
              void submit(event);
            }}
          >
            <h3>{actionTitles[action.kind]}</h3>
            <p>{surfaceLabels[surface]}</p>
            {action.kind === "create" || action.kind === "rename" ? (
              <div className="field">
                <label htmlFor={`${id}-name`}>{t("savedViews.viewName")}</label>
                <input
                  id={`${id}-name`}
                  value={name}
                  maxLength={120}
                  disabled={pending}
                  aria-describedby={error ? `${id}-error` : undefined}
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
                id={`${id}-error`}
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
                {pending ? t("savedViews.saving") : actionTitles[action.kind]}
              </ActionButton>
              <button
                type="button"
                className="button--secondary"
                disabled={pending}
                onClick={dismiss}
              >
                {t("savedViews.cancel")}
              </button>
            </div>
          </form>
        </TaskDialog>
      )}
      {discardDialog}
    </>
  );
}
