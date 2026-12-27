import { useEffect, useId, useMemo, useState } from "react";
import { RecordTabs } from "../components/detail";

import { ApiError, isExpectedAuthCancellation, requestJson } from "../auth/api";
import { useAuth } from "../auth/context";
import { BulkCareDialog, BulkCareSuccessNotice } from "../bulk/BulkCare";
import {
  bulkCareKindLabels,
  type BulkCareEventKind,
  type CareResult,
  type BulkCareRecordReference,
} from "../bulk/careApi";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../components/WorkspaceUI";
import { useIdentityNames } from "../components/recordPresentation";
import { foldSearchText } from "../botanical-identities/names";
import { CrossDialog } from "../crosses/CrossDialog";
import { entryHref, entryRequestKind } from "../events/entryRequest";
import { MoveDialog } from "../move/MoveDialog";
import type { MoveTarget } from "../move/api";
import { listPlantGroups, listPlants } from "../plants/api";
import { listSeedLots } from "../seed-lots/api";
import { listSowings } from "../sowings/api";
import {
  lots as cuttingsLotsPath,
  materialLabels,
  type Lot,
} from "../ui-pages/Cuttings/api";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";

const t = getT(recordCatalog);

function formatSubtitleWithKind(
  species: string | null | undefined,
  kindLabel: string,
): string {
  return species
    ? t("picker.subtitleWithKind", { species, kind: kindLabel })
    : kindLabel;
}

function cuttingMaterialLabel(materialType: Lot["material_type"]): string {
  return materialLabels[materialType];
}

export type PickerFlowId =
  "sowed" | "took-cuttings" | "harvested" | "cross" | "journal" | "moved";

interface PickableItem {
  key: string;
  id: string;
  kind: MoveTarget["kind"];
  title: string;
  subtitle: string;
  identityId?: string;
}

export function ParentPickerFlow({
  flow,
  onNavigate,
  onRecorded,
}: {
  flow: PickerFlowId;
  onNavigate: (href: string) => void;
  onRecorded?: () => void;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const id = useId();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [cuttingsSourceTab, setCuttingsSourceTab] = useState<"plants" | "lots">(
    "plants",
  );
  const [items, setItems] = useState<PickableItem[]>([]);
  const [lotItems, setLotItems] = useState<PickableItem[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  // Inline dialogs reusing existing workflows without duplicating forms
  const [crossParent, setCrossParent] = useState<{
    kind: "plant" | "plant_group";
    id: string;
    label: string;
  } | null>(null);
  const [crossSaved, setCrossSaved] = useState<{
    href: string;
    label: string;
  } | null>(null);
  const [bulkCareOpen, setBulkCareOpen] = useState(false);
  const [bulkCareResult, setBulkCareResult] = useState<CareResult | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveDone, setMoveDone] = useState(false);

  const multiSelect = flow === "journal" || flow === "moved";

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(false);
      try {
        if (flow === "sowed") {
          const seeds = await listSeedLots(capability, controller.signal);
          if (cancelled) return;
          setItems(
            seeds
              .filter((lot) => lot.lifecycle === "active")
              .map((lot) => ({
                key: `seed_lot:${lot.id}`,
                id: lot.id,
                kind: "seed_lot",
                title: lot.label ?? lot.botanical_identity.display_label,
                subtitle: lot.label
                  ? lot.botanical_identity.display_label
                  : (lot.location?.display_path ?? ""),
                identityId: lot.botanical_identity_id,
              })),
          );
          setLotItems([]);
        } else if (flow === "took-cuttings") {
          const [plants, groups, lots] = await Promise.all([
            listPlants(capability, controller.signal),
            listPlantGroups(capability, controller.signal),
            requestJson<Lot[]>(cuttingsLotsPath, {
              capability,
              signal: controller.signal,
            }).catch(() => [] as Lot[]),
          ]);
          if (cancelled) return;
          const plantKind = t("picker.kindPlant");
          const groupKind = t("picker.kindPlantGroup");
          const plantList: PickableItem[] = [
            ...plants
              .filter((p) => p.lifecycle === "active")
              .map((p) => ({
                key: `plant:${p.id}`,
                id: p.id,
                kind: "plant" as const,
                title: p.label ?? p.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  p.label ? p.botanical_identity.display_label : null,
                  plantKind,
                ),
                identityId: p.botanical_identity_id,
              })),
            ...groups
              .filter((g) => g.lifecycle === "active")
              .map((g) => ({
                key: `plant_group:${g.id}`,
                id: g.id,
                kind: "plant_group" as const,
                title: g.label ?? g.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  g.label ? g.botanical_identity.display_label : null,
                  groupKind,
                ),
                identityId: g.botanical_identity_id,
              })),
          ];
          const cuttingLots: PickableItem[] = lots
            .filter((lot) => lot.lifecycle === "active")
            .map((lot) => {
              const materialLabel = cuttingMaterialLabel(lot.material_type);
              return {
                key: `vegetative_lot:${lot.id}`,
                id: lot.id,
                kind: "vegetative_lot" as const,
                title: lot.label ?? materialLabel,
                subtitle: materialLabel,
                identityId: lot.botanical_identity_id,
              };
            });
          setItems(plantList);
          setLotItems(cuttingLots);
        } else if (
          flow === "harvested" ||
          flow === "cross" ||
          flow === "journal"
        ) {
          const [plants, groups] = await Promise.all([
            listPlants(capability, controller.signal),
            listPlantGroups(capability, controller.signal),
          ]);
          if (cancelled) return;
          const filterActive = flow !== "journal";
          const plantKind = t("picker.kindPlant");
          const groupKind = t("picker.kindPlantGroup");
          setItems([
            ...plants
              .filter((p) => !filterActive || p.lifecycle === "active")
              .map((p) => ({
                key: `plant:${p.id}`,
                id: p.id,
                kind: "plant" as const,
                title: p.label ?? p.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  p.label ? p.botanical_identity.display_label : null,
                  plantKind,
                ),
                identityId: p.botanical_identity_id,
              })),
            ...groups
              .filter((g) => !filterActive || g.lifecycle === "active")
              .map((g) => ({
                key: `plant_group:${g.id}`,
                id: g.id,
                kind: "plant_group" as const,
                title: g.label ?? g.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  g.label ? g.botanical_identity.display_label : null,
                  groupKind,
                ),
                identityId: g.botanical_identity_id,
              })),
          ]);
          setLotItems([]);
        } else {
          // moved: plants, plant_groups, seed_lots, sowings, vegetative_lots
          const [plants, groups, seeds, sowings, lots] = await Promise.all([
            listPlants(capability, controller.signal),
            listPlantGroups(capability, controller.signal),
            listSeedLots(capability, controller.signal),
            listSowings(capability, controller.signal),
            requestJson<Lot[]>(cuttingsLotsPath, {
              capability,
              signal: controller.signal,
            }).catch(() => [] as Lot[]),
          ]);
          if (cancelled) return;
          const plantKind = t("picker.kindPlant");
          const groupKind = t("picker.kindPlantGroup");
          const seedKind = t("picker.kindSeedLot");
          const sowingKind = t("picker.kindSowing");
          const lotKind = t("picker.kindVegetativeLot");
          setItems([
            ...plants
              .filter((p) => p.lifecycle === "active")
              .map((p) => ({
                key: `plant:${p.id}`,
                id: p.id,
                kind: "plant" as const,
                title: p.label ?? p.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  p.botanical_identity.display_label,
                  plantKind,
                ),
                identityId: p.botanical_identity_id,
              })),
            ...groups
              .filter((g) => g.lifecycle === "active")
              .map((g) => ({
                key: `plant_group:${g.id}`,
                id: g.id,
                kind: "plant_group" as const,
                title: g.label ?? g.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  g.botanical_identity.display_label,
                  groupKind,
                ),
                identityId: g.botanical_identity_id,
              })),
            ...seeds
              .filter((s) => s.lifecycle === "active")
              .map((s) => ({
                key: `seed_lot:${s.id}`,
                id: s.id,
                kind: "seed_lot" as const,
                title: s.label ?? s.botanical_identity.display_label,
                subtitle: formatSubtitleWithKind(
                  s.botanical_identity.display_label,
                  seedKind,
                ),
                identityId: s.botanical_identity_id,
              })),
            ...sowings
              .filter((s) => s.lifecycle === "active")
              .map((s) => ({
                key: `sowing:${s.id}`,
                id: s.id,
                kind: "sowing" as const,
                title: s.label ?? s.seed_lot.botanical_identity_display_label,
                subtitle: formatSubtitleWithKind(
                  s.seed_lot.botanical_identity_display_label,
                  sowingKind,
                ),
                identityId: s.seed_lot.botanical_identity_id,
              })),
            ...lots
              .filter((l) => l.lifecycle === "active")
              .map((l) => ({
                key: `vegetative_lot:${l.id}`,
                id: l.id,
                kind: "vegetative_lot" as const,
                title: l.label ?? cuttingMaterialLabel(l.material_type),
                subtitle: lotKind,
                identityId: l.botanical_identity_id,
              })),
          ]);
          setLotItems([]);
        }
      } catch (failure: unknown) {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else if (!cancelled) setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [authorized, capability, sessionExpired, flow, attempt]);

  const activeList =
    flow === "took-cuttings" && cuttingsSourceTab === "lots" ? lotItems : items;
  const identityNames = useIdentityNames();

  const filtered = useMemo(() => {
    const q = foldSearchText(query);
    return activeList.flatMap((item) => {
      const names = identityNames(
        item.identityId,
        `${item.title} ${item.subtitle}`,
      );
      if (
        q &&
        ![item.title, item.subtitle, ...names.searchTerms].some((text) =>
          foldSearchText(text).includes(q),
        )
      )
        return [];
      return [
        {
          ...item,
          // Common names last: a long one is cut, never the species or the kind.
          subtitle: [item.subtitle, names.description]
            .filter(Boolean)
            .join(" · "),
        },
      ];
    });
  }, [activeList, identityNames, query]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedKeys.has(item.key)),
    [items, selectedKeys],
  );

  function toggleSelection(key: string) {
    setSelectedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSinglePick(item: PickableItem) {
    onRecorded?.();
    if (flow === "sowed") {
      onNavigate(
        `#/sowings?action=start&seedLot=${encodeURIComponent(item.id)}`,
      );
      return;
    }
    if (flow === "took-cuttings") {
      if (item.kind === "vegetative_lot") {
        onNavigate(
          `#/cuttings/lots/${encodeURIComponent(item.id)}?action=start-attempt`,
        );
      } else {
        const params = new URLSearchParams({
          sourceType: item.kind === "plant_group" ? "plant_group" : "plant",
          source: item.id,
        });
        if (item.identityId) params.set("identity", item.identityId);
        onNavigate(`#/cuttings/new?${params.toString()}`);
      }
      return;
    }
    if (flow === "harvested") {
      onNavigate(
        `#/harvests?action=create&sourceType=${item.kind === "plant_group" ? "plant_group" : "plant"}&source=${encodeURIComponent(item.id)}`,
      );
      return;
    }
    if (flow === "cross") {
      setCrossParent({
        kind: item.kind === "plant_group" ? "plant_group" : "plant",
        id: item.id,
        label: item.title,
      });
    }
  }

  const requestedKind = flow === "journal" ? entryRequestKind() : null;
  const bulkInitialKind: BulkCareEventKind | undefined =
    requestedKind && requestedKind in bulkCareKindLabels
      ? (requestedKind as BulkCareEventKind)
      : undefined;

  function handleJournalContinue() {
    if (selectedItems.length === 0) return;
    onRecorded?.();
    if (selectedItems.length === 1) {
      const only = selectedItems[0];
      const base =
        only.kind === "plant_group"
          ? `#/plant-groups/${only.id}`
          : `#/plants/${only.id}`;
      onNavigate(entryHref(`${base}?tab=activity`, requestedKind));
      return;
    }
    setBulkCareOpen(true);
  }

  const title =
    flow === "sowed"
      ? t("picker.sowTitle")
      : flow === "took-cuttings"
        ? t("picker.cuttingsTitle")
        : flow === "harvested"
          ? t("picker.harvestTitle")
          : flow === "cross"
            ? t("picker.crossTitle")
            : flow === "journal"
              ? t("picker.journalTitle")
              : t("picker.moveTitle");

  const bulkCareTargets: BulkCareRecordReference[] = selectedItems
    .filter((item) => item.kind === "plant" || item.kind === "plant_group")
    .map((item) => ({
      kind: item.kind as "plant" | "plant_group",
      id: item.id,
    }));

  const moveTargets: MoveTarget[] = selectedItems.map((item) => ({
    kind: item.kind,
    id: item.id,
  }));

  return (
    <section className="card record-flow-card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {flow === "journal" && (
        <p className="field-help">{t("picker.journalHint")}</p>
      )}
      {flow === "moved" && <p className="field-help">{t("picker.moveHint")}</p>}

      {crossSaved && (
        <p className="notice notice--success" role="status">
          {t.rich("picker.crossSaved", {
            label: crossSaved.label,
            a: (chunks) => <a href={crossSaved.href}>{chunks}</a>,
          })}
        </p>
      )}
      {bulkCareResult && (
        <BulkCareSuccessNotice
          result={bulkCareResult}
          onDismiss={() => {
            setBulkCareResult(null);
          }}
        />
      )}
      {moveDone && (
        <p className="notice notice--success" role="status">
          {t("picker.moveDone")}
        </p>
      )}

      {flow === "took-cuttings" && (
        <RecordTabs
          tabs={[
            { id: "plants", label: t("picker.cuttingsPlantsTab") },
            { id: "lots", label: t("picker.cuttingsLotsTab") },
          ]}
          activeTab={cuttingsSourceTab}
          onSelect={setCuttingsSourceTab}
          syncHash={false}
          ariaLabel={title}
        />
      )}

      <div className="field">
        <label htmlFor={`${id}-search`} className="sr-only">
          {t("picker.searchPlaceholder")}
        </label>
        <input
          id={`${id}-search`}
          type="search"
          value={query}
          placeholder={t("picker.searchPlaceholder")}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
          }}
        />
      </div>

      {loading ? (
        <LoadingState>{t("picker.loading")}</LoadingState>
      ) : error ? (
        <ErrorState
          onRetry={() => {
            setAttempt((n) => n + 1);
          }}
        >
          {t("picker.error")}
        </ErrorState>
      ) : filtered.length === 0 ? (
        <EmptyState>{t("picker.empty")}</EmptyState>
      ) : (
        <ul className="record-picker-list">
          {filtered.map((item) => {
            const checked = selectedKeys.has(item.key);
            return (
              <li key={item.key} className="record-picker-list__item">
                {multiSelect ? (
                  <label className="record-picker-row">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        toggleSelection(item.key);
                      }}
                    />
                    <span className="record-picker-row__text">
                      <strong>{item.title}</strong>
                      {item.subtitle && (
                        <span className="record-picker-row__sub">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                  </label>
                ) : (
                  <button
                    type="button"
                    className="record-picker-row record-picker-row--button"
                    onClick={() => {
                      handleSinglePick(item);
                    }}
                  >
                    <span className="record-picker-row__text">
                      <strong>{item.title}</strong>
                      {item.subtitle && (
                        <span className="record-picker-row__sub">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {flow === "sowed" && (
        <div className="form-actions">
          <a
            className="button-link button--secondary"
            href="#/sowings?action=create"
          >
            {t("picker.sowWithoutLot")}
          </a>
        </div>
      )}

      {multiSelect && (
        <div className="record-step-footer" data-phone-action-bar="true">
          <span className="record-picker-count">
            {t("picker.selectedCount", { count: selectedItems.length })}
          </span>
          {flow === "journal" ? (
            <button
              className="button--primary"
              type="button"
              disabled={selectedItems.length === 0}
              onClick={handleJournalContinue}
            >
              {selectedItems.length <= 1
                ? t("picker.journalOpenOne")
                : t("picker.journalOpenBulk", { count: selectedItems.length })}
            </button>
          ) : (
            <button
              className="button--primary"
              type="button"
              disabled={selectedItems.length === 0}
              onClick={() => {
                onRecorded?.();
                setMoveOpen(true);
              }}
            >
              {t("picker.moveContinue", { count: selectedItems.length })}
            </button>
          )}
        </div>
      )}

      {crossParent && (
        <CrossDialog
          seedParent={crossParent}
          onCancel={() => {
            setCrossParent(null);
          }}
          onDone={() => {
            const href =
              crossParent.kind === "plant_group"
                ? `#/plant-groups/${crossParent.id}?tab=lineage`
                : `#/plants/${crossParent.id}?tab=lineage`;
            setCrossSaved({ href, label: crossParent.label });
            setCrossParent(null);
          }}
        />
      )}

      {bulkCareOpen && bulkCareTargets.length > 0 && (
        <BulkCareDialog
          targets={{ mode: "records", records: bulkCareTargets }}
          initialKind={bulkInitialKind}
          onClose={() => {
            setBulkCareOpen(false);
          }}
          onSuccess={(result) => {
            setBulkCareOpen(false);
            setBulkCareResult(result);
            setSelectedKeys(new Set());
          }}
        />
      )}

      {moveOpen && moveTargets.length > 0 && (
        <MoveDialog
          targets={moveTargets}
          onCancel={() => {
            setMoveOpen(false);
          }}
          onDone={(result) => {
            setMoveOpen(false);
            if (result) {
              setMoveDone(true);
              setSelectedKeys(new Set());
            }
          }}
        />
      )}
    </section>
  );
}
