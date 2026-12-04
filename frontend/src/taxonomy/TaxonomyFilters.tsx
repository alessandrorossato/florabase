import { DirectoryFilterSelect } from "../components/DirectoryTools";
import { ActionButton } from "../components/Action";
import { recordCategories } from "../saved-views/state";
import { ancestry, graphIndex } from "./graph";
import type { Tree } from "./api";
import { scopes, recordLabels, type TaxonomyState } from "./state";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

export function TaxonomyFilters({
  data,
  state,
  update,
}: {
  data?: Tree;
  state: TaxonomyState;
  update: (s: TaxonomyState) => void;
}) {
  const index = graphIndex(data?.nodes ?? []),
    path = ancestry(index, state.branch ?? "");
  const at = (rank: string) =>
    path.find((id) => index.nodes.get(id)?.taxon.rank === rank) ?? "";
  return (
    <>
      <DirectoryFilterSelect
        label={t("taxonomyFilters.collectionRepresentation")}
        value={state.scope}
        options={scopes}
        onChange={(scope) => {
          update({ ...state, scope });
        }}
      />
      <p className="field-help">
        {t("taxonomyFilters.livingMeansActivePlantsOr")}
      </p>
      <fieldset className="taxonomy-filter-categories">
        <legend>{t("taxonomyFilters.collectionRecordTypes")}</legend>
        <p className="field-help">
          {t("taxonomyFilters.selectionsUseOrNoneSelected")}
        </p>
        {recordCategories.map((category) => (
          <label key={category}>
            <input
              type="checkbox"
              checked={state.record.includes(category)}
              onChange={(event) => {
                update({
                  ...state,
                  record: event.target.checked
                    ? [...state.record, category]
                    : state.record.filter((item) => item !== category),
                });
              }}
            />
            {recordLabels[category]}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t("taxonomyFilters.taxonomicHierarchy")}</legend>
        {(
          [
            ["family", t("taxonomyFilters.family")],
            ["genus", t("taxonomyFilters.genus")],
            ["species", t("taxonomyFilters.species")],
          ] as const
        ).map(([rank, label]) => {
          const parent =
            rank === "species"
              ? at("genus") || at("family")
              : rank === "genus"
                ? at("family")
                : "";
          const options = (data?.nodes ?? []).filter(
            (n) =>
              n.taxon.rank === rank &&
              (!parent ||
                ancestry(index, n.taxon.source_taxon_id).includes(parent)),
          );
          return (
            <DirectoryFilterSelect
              key={rank}
              label={label}
              value={at(rank)}
              options={[
                {
                  value: "",
                  label: t("taxonomyFilters.allRepresented", {
                    value:
                      rank === "family"
                        ? "families"
                        : rank === "genus"
                          ? "genera"
                          : "species",
                  }),
                },
                ...options.map((n) => ({
                  value: n.taxon.source_taxon_id,
                  label: n.taxon.scientific_name,
                })),
              ]}
              onChange={(id) => {
                update({
                  ...state,
                  branch: id || parent || undefined,
                  taxon: id || parent || state.taxon,
                  panel: undefined,
                  identity: undefined,
                });
              }}
            />
          );
        })}
        {state.branch && !index.nodes.has(state.branch) && (
          <p role="status">{t("taxonomyFilters.focusedBranchIsNoLonger")}</p>
        )}
        <p className="field-help">
          {t("taxonomyFilters.sourceBackedBranchFocusApplies")}
        </p>
        {state.branch && (
          <ActionButton
            variant="quiet"
            onClick={() => {
              update({ ...state, branch: undefined });
            }}
          >
            {t("taxonomyFilters.clearHierarchyFocus")}
          </ActionButton>
        )}
      </fieldset>
      <fieldset>
        <legend>{t("taxonomyFilters.taxonomicStatus")}</legend>
        <DirectoryFilterSelect
          label={t("taxonomyFilters.sourcePlacement")}
          value={state.status ?? "all"}
          options={[
            { value: "all", label: t("taxonomyFilters.allIdentities") },
            {
              value: "accepted",
              label: t("taxonomyFilters.acceptedPlacement"),
            },
            {
              value: "synonym",
              label: t("taxonomyFilters.linkedSynonymPlacement"),
            },
            {
              value: "unlinked",
              label: t("taxonomyFilters.needsReviewUnlinked"),
            },
          ]}
          onChange={(status) => {
            update({
              ...state,
              status: status === "all" ? undefined : status,
              panel: status === "unlinked" ? "unresolved" : undefined,
              identity: undefined,
            });
          }}
        />
        <p className="field-help">
          {t("taxonomyFilters.onlyConfirmedSourceEvidenceQualifies")}
        </p>
      </fieldset>
      <fieldset>
        <legend>{t("taxonomyFilters.mediaAvailability")}</legend>
        <DirectoryFilterSelect
          label={t("taxonomyFilters.storedCoverThumbnail")}
          value={state.media ?? "all"}
          options={[
            { value: "all", label: t("taxonomyFilters.allIdentities") },
            {
              value: "with",
              label: t("taxonomyFilters.withStoredCoverThumbnail"),
            },
            {
              value: "without",
              label: t("taxonomyFilters.withoutStoredCoverThumbnail"),
            },
          ]}
          onChange={(media) => {
            update({
              ...state,
              media: media === "all" ? undefined : media,
            });
          }}
        />
        <p className="field-help">
          {t("taxonomyFilters.filtersEligibleIdentitiesAndTheir")}
        </p>
      </fieldset>
      <fieldset className="taxonomy-filter-categories">
        <legend>{t("taxonomyFilters.displayPreferences")}</legend>
        {state.view === "tree" ? (
          <>
            <DirectoryFilterSelect
              label={t("taxonomyFilters.showRanksThrough")}
              value={state.through ?? "all"}
              options={[
                { value: "all", label: t("taxonomyFilters.everySourceRank") },
                { value: "family", label: t("taxonomyFilters.throughFamily") },
                { value: "genus", label: t("taxonomyFilters.throughGenus") },
                {
                  value: "species",
                  label: t("taxonomyFilters.throughSpecies"),
                },
              ]}
              onChange={(through) => {
                update({
                  ...state,
                  through: through === "all" ? undefined : through,
                });
              }}
            />
            <label>
              <input
                type="checkbox"
                checked={state.photos !== "hide"}
                onChange={(e) => {
                  update({
                    ...state,
                    photos: e.target.checked ? undefined : "hide",
                  });
                }}
              />
              {t("taxonomyFilters.showRepresentativeNodeThumbnails")}
            </label>
            <p className="field-help">
              {t("taxonomyFilters.treeDepthLimitsTheDisplay")}
            </p>
          </>
        ) : (
          <label>
            <input
              type="checkbox"
              checked={state.ranks === "all"}
              onChange={(e) => {
                update({
                  ...state,
                  ranks: e.target.checked ? "all" : undefined,
                });
              }}
            />
            {t("taxonomyFilters.showEverySourceRank")}
          </label>
        )}
        <label>
          <input type="checkbox" checked disabled />
          {t("taxonomyFilters.representedBranchesOnly")}
        </label>
        <p className="field-help">
          {t("taxonomyFilters.thisCollectionPrunedApiDoes")}
        </p>
      </fieldset>
    </>
  );
}
