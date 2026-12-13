import { useEffect, useId, useMemo, useState } from "react";

import { useAuth } from "../auth/context";
import {
  isPresentationRetainedState,
  isReauthenticationState,
} from "../auth/api";
import { PageHeader } from "../components/ReferenceUI";
import { EmptyState, Page } from "../components/WorkspaceUI";
import { useServerCapability } from "../mobile/capabilities";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";
import { AcquireFlow } from "./AcquireFlow";
import { AddSpeciesFlow } from "./AddSpeciesFlow";
import {
  getRecordChoices,
  isAcquireFlowId,
  isRecordChoiceId,
  matchesRecordChoice,
  type RecordChoice,
  type RecordChoiceId,
} from "./choices";
import { LabelScanFlow } from "./LabelScanFlow";
import { ParentPickerFlow, type PickerFlowId } from "./ParentPickerFlow";
import { RecordChoiceGrid } from "./RecordChoiceGrid";
import {
  recordChoiceUsage,
  recordScopeKey,
  topRecentChoiceIds,
} from "./storage";
import { SupplierOrderFlow } from "./SupplierOrderFlow";
import "./record.css";

const t = getT(recordCatalog);

function isPickerFlowId(id: RecordChoiceId): id is PickerFlowId {
  return (
    id === "sowed" ||
    id === "took-cuttings" ||
    id === "harvested" ||
    id === "cross" ||
    id === "journal" ||
    id === "moved"
  );
}

export function RecordScreen({
  initialFlow,
  onNavigate,
}: {
  initialFlow?: string;
  onNavigate?: (href: string) => void;
}) {
  const auth = useAuth();
  const hasFieldCapture = useServerCapability("field-capture");
  const titleId = useId();
  const searchId = useId();

  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const userId = isPresentationRetainedState(auth.state)
    ? isReauthenticationState(auth.state)
      ? auth.state.retainedIdentity.user_id
      : auth.state.session.user_id
    : "anonymous";
  const scope = recordScopeKey(userId);

  const resolvedFlow: RecordChoiceId | null = isRecordChoiceId(initialFlow)
    ? initialFlow
    : null;
  const [query, setQuery] = useState("");
  const [recentVersion, setRecentVersion] = useState(0);

  const navigate = (href: string) => {
    if (onNavigate) onNavigate(href);
    else window.location.hash = href;
  };

  // Phase 3 / MOBILE-UX-001 slice d: Android Back closes an open step flow back to #/record
  // before navigating away (backButton.ts dispatches Escape on document when no dialog is open).
  useEffect(() => {
    if (!resolvedFlow) return;
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        (event.target !== document && event.target !== document.body)
      )
        return;
      event.preventDefault();
      navigate("#/record");
    };
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("keydown", onEscape);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedFlow]);

  const allChoices = useMemo(
    () =>
      getRecordChoices().filter(
        (choice) => hasFieldCapture || !choice.requiresFieldCapture,
      ),
    [hasFieldCapture],
  );
  const allowedSet = useMemo(
    () => new Set(allChoices.map((c) => c.id)),
    [allChoices],
  );
  const recentChoices = useMemo(() => {
    const ids =
      recentVersion >= 0 ? topRecentChoiceIds(scope, allowedSet, 3) : [];
    return ids
      .map((id) => allChoices.find((c) => c.id === id))
      .filter((c): c is RecordChoice => Boolean(c));
  }, [scope, allowedSet, allChoices, recentVersion]);

  const filteredChoices = useMemo(
    () => allChoices.filter((choice) => matchesRecordChoice(choice, query)),
    [allChoices, query],
  );

  function markUsed(choiceId: RecordChoiceId) {
    if (demoReadOnly) return;
    recordChoiceUsage(scope, choiceId);
    setRecentVersion((n) => n + 1);
  }

  function handleSelectChoice(choice: RecordChoice) {
    markUsed(choice.id);
  }

  const activeChoice = resolvedFlow
    ? (allChoices.find((c) => c.id === resolvedFlow) ?? null)
    : null;

  return (
    <Page titleId={titleId} className="workspace--record">
      <PageHeader
        title={activeChoice ? activeChoice.label : t("page.title")}
        titleId={titleId}
        eyebrow={t("page.eyebrow")}
        description={
          activeChoice ? activeChoice.description : t("page.description")
        }
        actions={
          activeChoice ? (
            <a
              href="#/record"
              className="button-link button--secondary record-back-link"
              onClick={(event) => {
                event.preventDefault();
                navigate("#/record");
              }}
            >
              {t("page.backToChoices")}
            </a>
          ) : undefined
        }
      />

      {demoReadOnly && (
        <p className="notice notice--warning" role="status">
          {t("page.demoReadOnly")}
        </p>
      )}

      {!activeChoice || demoReadOnly ? (
        <div className="record-hub">
          <div className="field record-search">
            <label htmlFor={searchId}>{t("page.searchLabel")}</label>
            <input
              id={searchId}
              type="search"
              value={query}
              placeholder={t("page.searchPlaceholder")}
              onChange={(event) => {
                setQuery(event.currentTarget.value);
              }}
            />
          </div>

          {!query.trim() && recentChoices.length > 0 && (
            <section
              className="record-section"
              aria-labelledby="record-recent-heading"
            >
              <h2 id="record-recent-heading" className="record-section__title">
                {t("page.recentlyUsed")}
              </h2>
              <RecordChoiceGrid
                choices={recentChoices}
                disabled={demoReadOnly}
                ariaLabel={t("page.recentlyUsed")}
                onSelect={(choice) => {
                  handleSelectChoice(choice);
                }}
              />
            </section>
          )}

          <section
            className="record-section"
            aria-labelledby="record-all-heading"
          >
            <h2 id="record-all-heading" className="record-section__title">
              {t("page.allChoices")}
            </h2>
            {filteredChoices.length === 0 ? (
              <EmptyState>
                {t("page.noMatchingChoices", { query: query.trim() })}
              </EmptyState>
            ) : (
              <RecordChoiceGrid
                choices={filteredChoices}
                disabled={demoReadOnly}
                ariaLabel={t("page.allChoices")}
                onSelect={(choice) => {
                  handleSelectChoice(choice);
                }}
              />
            )}
          </section>
        </div>
      ) : isAcquireFlowId(activeChoice.id) ? (
        <AcquireFlow
          key={activeChoice.id}
          flow={activeChoice.id}
          scope={scope}
          onNavigate={navigate}
          onRecorded={() => {
            markUsed(activeChoice.id);
          }}
        />
      ) : isPickerFlowId(activeChoice.id) ? (
        <ParentPickerFlow
          key={activeChoice.id}
          flow={activeChoice.id}
          onNavigate={navigate}
          onRecorded={() => {
            markUsed(activeChoice.id);
          }}
        />
      ) : activeChoice.id === "add-species" ? (
        <AddSpeciesFlow
          onSaved={() => {
            markUsed("add-species");
          }}
        />
      ) : activeChoice.id === "supplier-order" ? (
        <SupplierOrderFlow />
      ) : activeChoice.id === "scan-label" ? (
        <LabelScanFlow
          onOpenRoute={(route) => {
            markUsed("scan-label");
            navigate(route);
          }}
        />
      ) : null}
    </Page>
  );
}
