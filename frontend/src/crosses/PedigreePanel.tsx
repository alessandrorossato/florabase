/**
 * CROSS-001 pedigree: both parents of each sexual generation, read from the recorded seed
 * line and the crosses that produced each seed lot. A nested list on phones, a bracket tree on
 * wide screens.
 */
import { useEffect, useId, useState, type ReactNode } from "react";
import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { formatPartialDate } from "../events/eventData";
import {
  lineageFallbackLabels,
  lineageHref,
  lineageKindLabels,
} from "../lineage/useRecordedLineage";
import {
  crossStatusLabels,
  getPedigree,
  type Pedigree,
  type PedigreeEndpoint,
  type PedigreeLink,
} from "./api";
import "./crosses.css";
import { getT } from "../i18n";
import { crossesCatalog } from "../i18n/catalogs/crosses";
const t = getT(crossesCatalog);

const GENERATIONS = [2, 3, 4, 5, 6];
const DEFAULT_GENERATIONS = 4;

const roleLabels: Record<PedigreeLink["role"], string> = {
  seed: t("pedigreePanel.seedParent"),
  pollen: t("pedigreePanel.pollenParent"),
  clone: t("pedigreePanel.cuttingFrom"),
  group: t("pedigreePanel.extractedFrom"),
  origin: t("pedigreePanel.origin"),
};

function via(link: PedigreeLink): string | null {
  const parts: string[] = [];
  if (link.via_cross)
    parts.push(
      t("pedigreePanel.cross", {
        value:
          link.via_cross.code ?? formatPartialDate(link.via_cross.occurred_on),
        value2: crossStatusLabels[link.via_cross.status],
      }),
    );
  if (link.via_seed_lot)
    parts.push(
      `via ${link.via_seed_lot.label ?? lineageFallbackLabels.seed_lot}`,
    );
  if (link.via_vegetative_lot)
    parts.push(
      `via ${link.via_vegetative_lot.label ?? lineageFallbackLabels.vegetative_lot}`,
    );
  return parts.length ? parts.join(" · ") : null;
}

export function PedigreePanel({
  endpoint,
  id,
  refreshKey,
}: {
  endpoint: PedigreeEndpoint;
  id: string;
  refreshKey?: string | number;
}) {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const headingId = useId();
  const selectId = useId();
  const [generations, setGenerations] = useState(DEFAULT_GENERATIONS);
  const [attempt, setAttempt] = useState(0);
  const fetchKey = `${endpoint}:${id}:${String(generations)}:${String(refreshKey ?? "")}:${String(attempt)}`;
  const [answer, setAnswer] = useState<{
    key: string;
    pedigree: Pedigree | null;
  } | null>(null);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    getPedigree(endpoint, id, generations, capability, controller.signal)
      .then((pedigree) => {
        if (!controller.signal.aborted) setAnswer({ key: fetchKey, pedigree });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(failure))
          return;
        if (failure instanceof ApiError && failure.status === 401)
          sessionExpired();
        else setAnswer({ key: fetchKey, pedigree: null });
      });
    return () => {
      controller.abort();
    };
  }, [
    authorized,
    capability,
    endpoint,
    fetchKey,
    generations,
    id,
    sessionExpired,
  ]);

  const current = answer?.key === fetchKey ? answer : null;

  return (
    <section className="pedigree" aria-labelledby={headingId}>
      <div className="pedigree__header">
        <h4 id={headingId}>{t("pedigreePanel.pedigree")}</h4>
        <label htmlFor={selectId} className="crosses-card__status">
          {t("pedigreePanel.generations")}
          <select
            id={selectId}
            value={generations}
            onChange={(event) => {
              setGenerations(Number(event.currentTarget.value));
            }}
          >
            {GENERATIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="field-help">{t("pedigreePanel.seedAndPollenParentsOf")}</p>
      {!current ? (
        <p className="field-help" role="status">
          {t("pedigreePanel.loadingPedigree")}
        </p>
      ) : !current.pedigree ? (
        <p role="alert">
          {t("pedigreePanel.couldNotLoadThePedigree")}{" "}
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setAttempt((value) => value + 1);
            }}
          >
            {t("pedigreePanel.retry")}
          </button>
        </p>
      ) : (
        <PedigreeTree pedigree={current.pedigree} />
      )}
    </section>
  );
}

export function PedigreeTree({ pedigree }: { pedigree: Pedigree }) {
  const members = new Map(
    pedigree.members.map((member) => [member.key, member.record]),
  );
  const parentsOf = new Map<string, PedigreeLink[]>();
  for (const link of pedigree.links) {
    const list = parentsOf.get(link.child) ?? [];
    list.push(link);
    parentsOf.set(link.child, list);
  }
  const shown = new Set<string>();

  function node(key: string, role: ReactNode, link: PedigreeLink | null) {
    const record = members.get(key);
    const repeat = shown.has(key);
    shown.add(key);
    const parents = repeat ? [] : (parentsOf.get(key) ?? []);
    const detail = link ? via(link) : null;
    return (
      <div className="pedigree__branch">
        <div className="pedigree__node">
          <span className="pedigree__role">{role}</span>
          {record ? (
            <>
              <a href={lineageHref(record.kind, record.id)}>
                {record.label ?? lineageFallbackLabels[record.kind]}
              </a>
              <span>
                {lineageKindLabels[record.kind]}
                {"botanical_identity" in record &&
                  ` · ${record.botanical_identity.display_label}`}
              </span>
            </>
          ) : (
            <span>{key}</span>
          )}
          {detail && <span className="pedigree__via">{detail}</span>}
          {repeat && (
            <span className="pedigree__via">
              {t("pedigreePanel.shownAboveSeeItsParents")}
            </span>
          )}
        </div>
        {parents.length > 0 && (
          <ul className="pedigree__parents">
            {parents.map((parent, index) => (
              <li key={`${parent.role}-${String(index)}`}>
                {parent.parent ? (
                  node(parent.parent, roleLabels[parent.role], parent)
                ) : (
                  <div className="pedigree__branch">
                    <div className="pedigree__node pedigree__node--leaf">
                      <span className="pedigree__role">
                        {roleLabels[parent.role]}
                      </span>
                      <span>
                        {parent.leaf?.label ?? t("pedigreePanel.notRecorded")}
                      </span>
                      {via(parent) && (
                        <span className="pedigree__via">{via(parent)}</span>
                      )}
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <>
      <ul
        className="pedigree__tree"
        aria-label={t("pedigreePanel.pedigreeTree")}
      >
        <li>{node(pedigree.subject, t("pedigreePanel.thisRecord"), null)}</li>
      </ul>
      {pedigree.truncated && (
        <p className="field-help">
          {t("pedigreePanel.olderGenerationsAreRecordedChoose")}
        </p>
      )}
    </>
  );
}
