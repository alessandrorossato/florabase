import { ActionLink } from "../components/Action";
import { useRef, useState } from "react";
import type { ProvenanceMapRecord, ProvenanceMapSite } from "./api";
import {
  identityGroups,
  recordHref,
  recordKey,
  recordTypeLabel,
} from "./model";
import { getT } from "../i18n";
import { provenanceMapCatalog } from "../i18n/catalogs/provenanceMap";
const t = getT(provenanceMapCatalog);

const PAGE_SIZE = 25;

export function OriginRecords({ records }: { records: ProvenanceMapRecord[] }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  return (
    <>
      <ul className="origins-records">
        {records.slice(0, limit).map((record) => (
          <li key={recordKey(record)}>
            <a href={recordHref(record)}>
              {record.label ?? record.botanical_identity.display_label}
            </a>
            <span>
              {recordTypeLabel(record)} ·{" "}
              <span
                className={`lifecycle-badge lifecycle-badge--${record.is_active ? "active" : "historical"}`}
              >
                {record.lifecycle.charAt(0).toUpperCase() +
                  record.lifecycle.slice(1)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {records.length > limit && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setLimit(limit + PAGE_SIZE);
          }}
        >
          {t("originInspector.showMoreRecordsRemaining", {
            value: String(records.length - limit),
          })}
        </button>
      )}
    </>
  );
}

function OriginIdentities({ records }: { records: ProvenanceMapRecord[] }) {
  const [identityQuery, setIdentityQuery] = useState("");
  const [identityLimit, setIdentityLimit] = useState(PAGE_SIZE);
  const groups = identityGroups(records);
  const matches = groups.filter(({ identity }) =>
    identity.display_label
      .toLocaleLowerCase()
      .includes(identityQuery.trim().toLocaleLowerCase()),
  );
  return (
    <>
      {groups.length > 5 && (
        <label className="field">
          {t("originInspector.findALinkedIdentity")}
          <input
            type="search"
            value={identityQuery}
            onChange={(event) => {
              setIdentityQuery(event.currentTarget.value);
              setIdentityLimit(PAGE_SIZE);
            }}
          />
        </label>
      )}
      <div className="origins-identities">
        {matches.slice(0, identityLimit).map(({ identity, records: items }) => (
          <details key={identity.id} open={groups.length === 1 || undefined}>
            <summary>
              {identity.display_label}
              <small>
                {t("originInspector.records", { count: items.length })}
              </small>
            </summary>
            <a
              className="origins-identity-link"
              href={`#/identities/${identity.id}`}
            >
              {t("originInspector.botanicalIdentity", {
                display_label: identity.display_label,
              })}
            </a>
            <OriginRecords records={items} />
          </details>
        ))}
      </div>
      {matches.length === 0 && (
        <p>{t("originInspector.noLinkedIdentitiesMatchThis")}</p>
      )}
      {matches.length > identityLimit && (
        <button
          type="button"
          className="button--secondary"
          onClick={() => {
            setIdentityLimit(identityLimit + PAGE_SIZE);
          }}
        >
          {t("originInspector.showMoreIdentities")}
        </button>
      )}
    </>
  );
}

export function OriginInspector({
  sites,
  selected,
  onSelect,
  onClear,
}: {
  sites: ProvenanceMapSite[];
  selected: ProvenanceMapSite | null;
  onSelect: (id: string) => void;
  onClear: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  const clear = () => {
    const id = selected?.id ?? "";
    onClear();
    requestAnimationFrame(() => {
      const destination =
        root.current?.querySelector<HTMLElement>(`[data-site-id="${id}"]`) ??
        root.current?.querySelector<HTMLElement>("input");
      destination?.focus();
    });
  };
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const matches = sites.filter((site) =>
    `${site.name} ${site.geographic_place_path ?? ""}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  const groups = identityGroups(selected?.records ?? []);
  return (
    <aside
      ref={root}
      className="origins-inspector"
      aria-label={t("originInspector.provenanceSiteInspector")}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          selected &&
          !(event.target instanceof HTMLInputElement)
        ) {
          event.preventDefault();
          clear();
        }
      }}
    >
      {selected ? (
        <>
          <button type="button" className="button--quiet" onClick={clear}>
            {t("originInspector.allVisibleSites")}
          </button>
          <section key={selected.id} aria-labelledby="origin-site-title">
            <p className="eyebrow">
              {t("originInspector.selectedProvenanceSite")}
            </p>
            <h3 tabIndex={-1} id="origin-site-title">
              {selected.name}
            </h3>
            <p className="origins-place">
              {selected.geographic_place_path ??
                t("originInspector.noNamedGeographicPlace")}
            </p>
            <dl className="detail-list detail-list--compact">
              <div>
                <dt>{t("originInspector.coordinatesWgs84")}</dt>
                <dd>
                  {selected.latitude}, {selected.longitude}
                </dd>
              </div>
              <div>
                <dt>{t("originInspector.recordedAccuracy")}</dt>
                <dd>
                  {selected.coordinate_accuracy_m === null
                    ? t("originInspector.notRecorded")
                    : t("originInspector.m", {
                        coordinate_accuracy_m: selected.coordinate_accuracy_m,
                      })}
                </dd>
              </div>
            </dl>
            <p className="origins-site-counts">
              {t.rich("originInspector.directlyLinkedBotanical", {
                total: String(selected.usage.total),
                value: t("originInspector.recordsCount", {
                  count: selected.usage.total,
                }),
                length: String(groups.length),
                value2: t("originInspector.identities", {
                  count: groups.length,
                }),
                strong: (chunks) => <strong>{chunks}</strong>,
                strong2: (chunks) => <strong>{chunks}</strong>,
              })}
            </p>
            <p className="field-help">
              {t("originInspector.seedlotsPlantsPlantgroups", {
                seed_lots: String(selected.usage.seed_lots),
                plants: String(selected.usage.plants),
                plant_groups: String(selected.usage.plant_groups),
              })}
              {selected.usage.vegetative_lots > 0 &&
                t("originInspector.vegetativeLots", {
                  vegetative_lots: String(selected.usage.vegetative_lots),
                })}
            </p>
            <ActionLink icon="edit" href={`#/geography/${selected.id}`}>
              {t("originInspector.manageProvenanceSite")}
            </ActionLink>
            {selected.records.length === 0 && (
              <p className="notice">
                {t("originInspector.noDirectlyLinkedEligibleCollection")}
              </p>
            )}
            <OriginIdentities key={selected.id} records={selected.records} />
          </section>
        </>
      ) : (
        <>
          <h3>{t("originInspector.recordedOriginSites")}</h3>
          <p>{t("originInspector.selectAMarkerOrA")}</p>
          <label className="field">
            {t("originInspector.findAVisibleSite")}
            <input
              type="search"
              value={query}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setPage(0);
              }}
            />
          </label>
          <p className="field-help">
            {t("originInspector.ofVisibleSites", {
              length: String(matches.length),
              length2: String(sites.length),
            })}
          </p>
          <ul className="origins-sites">
            {matches
              .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
              .map((site) => (
                <li key={site.id}>
                  <button
                    type="button"
                    className="button--quiet"
                    data-site-id={site.id}
                    onClick={() => {
                      onSelect(site.id);
                      requestAnimationFrame(() => {
                        root.current
                          ?.querySelector<HTMLElement>("#origin-site-title")
                          ?.focus();
                      });
                    }}
                  >
                    <strong>{site.name}</strong>
                    <span>
                      {site.geographic_place_path ??
                        t("originInspector.noNamedGeographicPlace")}
                    </span>
                    <small>
                      {t("originInspector.linkedIdentities", {
                        total: String(site.usage.total),
                        value: t("originInspector.recordsCount", {
                          count: site.usage.total,
                        }),
                        length: String(identityGroups(site.records).length),
                      })}
                    </small>
                  </button>
                </li>
              ))}
          </ul>
          {matches.length === 0 && (
            <p>{t("originInspector.noVisibleSitesMatchThis")}</p>
          )}
          {matches.length > PAGE_SIZE && (
            <div className="actions">
              <button
                type="button"
                className="button--secondary"
                disabled={page === 0}
                onClick={() => {
                  setPage(page - 1);
                }}
              >
                {t("originInspector.previousSites")}
              </button>
              <button
                type="button"
                className="button--secondary"
                disabled={(page + 1) * PAGE_SIZE >= matches.length}
                onClick={() => {
                  setPage(page + 1);
                }}
              >
                {t("originInspector.nextSites")}
              </button>
            </div>
          )}
        </>
      )}
    </aside>
  );
}
