import { useRef, type ReactNode } from "react";
import { ActionButton } from "../components/Action";
import { DirectoryResults } from "../components/DirectoryResults";
import { OverflowMenu, StatStrip } from "../components/ReferenceUI";
import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";
import type { ProvenanceSiteResponse } from "./api";
import { hasCoordinates, linkedItems } from "./model";
import "../maps/maps.css";
import "../provenance-map/origins.css";
import "./provenance-sites.css";
const t = getT(provenanceSitesCatalog);

/**
 * The panel beside the map of provenance sites: the list, or the chosen site in its place.
 * Presentation only: the manager owns the data, the selection and every change.
 */
export function SitePanel({
  sites,
  total,
  selected,
  canWrite,
  pending,
  detailsPage,
  onSelect,
  onClear,
  onEdit,
  onDelete,
  onPlaceSelect,
  children,
}: {
  sites: ProvenanceSiteResponse[];
  /** All sites before the search and the number cards narrow them. */
  total: number;
  selected: ProvenanceSiteResponse | null;
  canWrite: boolean;
  pending: boolean;
  /** The page of one site: it has no link to itself. */
  detailsPage: boolean;
  onSelect: (site: ProvenanceSiteResponse) => void;
  onClear: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onPlaceSelect?: (id: string) => void;
  /** Shown after the facts of the chosen site. */
  children?: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const focusLater = (find: (panel: HTMLElement) => HTMLElement | null) => {
    requestAnimationFrame(() => {
      if (root.current) find(root.current)?.focus();
    });
  };
  const clear = () => {
    const id = selected?.id;
    onClear();
    // Back to the row the person came from, which also scrolls it into view.
    focusLater(
      (panel) =>
        [...panel.querySelectorAll<HTMLElement>("[data-site-id]")].find(
          (row) => row.dataset.siteId === id,
        ) ?? null,
    );
  };
  if (selected) {
    const place =
      selected.geographic_place_path ??
      t("provenanceSiteManager.noNamedGeographicPlace");
    const placeId = selected.geographic_place_id;
    return (
      <aside
        ref={root}
        className="origins-inspector site-panel"
        aria-label={t("provenanceSiteManager.provenanceSite")}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          // Only from the panel itself: an open menu or dialog uses its own Escape.
          if ((event.target as HTMLElement).closest("dialog, details[open]"))
            return;
          event.preventDefault();
          clear();
        }}
      >
        <button type="button" className="button--quiet" onClick={clear}>
          {t("provenanceSiteManager.allSites")}
        </button>
        <section aria-labelledby="site-panel-title">
          <h3 tabIndex={-1} id="site-panel-title">
            {selected.name}
          </h3>
          <p className="origins-place">
            {placeId && onPlaceSelect ? (
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  onPlaceSelect(placeId);
                }}
              >
                {place}
              </button>
            ) : (
              place
            )}
          </p>
          <div className="site-panel__actions">
            {!detailsPage && (
              <a className="button-link" href={`#/geography/${selected.id}`}>
                {t("provenanceSiteManager.openDetails")}
              </a>
            )}
            {canWrite && (
              <ActionButton
                icon="edit"
                type="button"
                className="button--secondary"
                onClick={onEdit}
              >
                {t("provenanceSiteManager.edit")}
              </ActionButton>
            )}
            {canWrite && (
              <OverflowMenu
                ariaLabel={t("provenanceSiteManager.moreProvenanceSiteActions")}
              >
                <button
                  type="button"
                  className="button--danger"
                  disabled={pending}
                  onClick={onDelete}
                >
                  {t("provenanceSiteManager.deleteProvenanceSite")}
                </button>
              </OverflowMenu>
            )}
          </div>
          {!hasCoordinates(selected) && (
            <p className="notice">
              {canWrite
                ? t("provenanceSiteManager.notOnTheMapYetEdit")
                : t("provenanceSiteManager.notOnTheMapYet")}
            </p>
          )}
          <dl className="detail-list detail-list--compact">
            <div>
              <dt>{t("provenanceSiteManager.coordinates")}</dt>
              <dd>
                {hasCoordinates(selected)
                  ? `${selected.latitude}, ${selected.longitude}`
                  : t("provenanceSiteManager.notRecorded")}
              </dd>
            </div>
            <div>
              <dt>{t("provenanceSiteManager.accuracy")}</dt>
              <dd>
                {selected.coordinate_accuracy_m != null
                  ? t("provenanceSiteManager.m", {
                      coordinate_accuracy_m: selected.coordinate_accuracy_m,
                    })
                  : t("provenanceSiteManager.notRecorded")}
              </dd>
            </div>
            {selected.notes && (
              <div>
                <dt>{t("provenanceSiteManager.notes")}</dt>
                <dd className="preserve-lines">{selected.notes}</dd>
              </div>
            )}
          </dl>
          <StatStrip
            label={t("provenanceSiteManager.directCollectionLinks")}
            items={[
              {
                label: t("provenanceSiteManager.seedLots"),
                value: selected.usage.seed_lots,
              },
              {
                label: t("provenanceSiteManager.plants"),
                value: selected.usage.plants,
              },
              {
                label: t("provenanceSiteManager.plantGroups"),
                value: selected.usage.plant_groups,
              },
              {
                label: t("provenanceSiteManager.vegetativeLots"),
                value: selected.usage.vegetative_lots,
              },
            ]}
          />
          {children}
        </section>
      </aside>
    );
  }
  return (
    <aside
      ref={root}
      className="origins-inspector site-panel"
      aria-label={t("provenanceSiteManager.siteDirectory")}
    >
      <DirectoryResults count={sites.length} total={total} />
      {sites.length === 0 && (
        <p role="status">
          {t("provenanceSiteManager.noProvenanceSitesMatchThis")}
        </p>
      )}
      <ul
        className="map-panel-list"
        aria-label={t("provenanceSiteManager.provenanceSites")}
      >
        {sites.map((site) => {
          const links = linkedItems(site);
          return (
            <li key={site.id}>
              <button
                type="button"
                className="map-panel-row"
                data-site-id={site.id}
                onClick={() => {
                  onSelect(site);
                  focusLater((panel) =>
                    panel.querySelector<HTMLElement>("#site-panel-title"),
                  );
                }}
              >
                <span className="map-panel-row__name">{site.name}</span>
                {links > 0 && (
                  <span className="map-panel-row__meta">
                    {t("provenanceSiteManager.linkedItems", { count: links })}
                  </span>
                )}
                <span className="map-panel-row__detail">
                  {site.geographic_place_path ??
                    t("provenanceSiteManager.noNamedGeographicPlace")}
                </span>
                {!hasCoordinates(site) && (
                  <span className="site-panel__missing">
                    {t("provenanceSiteManager.noCoordinatesRecorded")}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
