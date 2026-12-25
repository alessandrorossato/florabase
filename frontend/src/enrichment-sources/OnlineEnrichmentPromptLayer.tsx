import { useState } from "react";

import { activeCsrfToken, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import {
  ONLINE_ENRICHMENT_PROMPT_BLOCKER,
  useWhatsNewBlocker,
} from "../whats-new/deferral";
import { answerOnlineEnrichmentPrompt } from "./api";
import { OnlineEnrichmentPromptDialog } from "./OnlineEnrichmentPromptDialog";

const t = getT(enrichmentSourcesCatalog);

/**
 * Mounts inside the authenticated shell. Shows the one-time online enrichment prompt
 * to the installation owner only, never to read-only visitors or non-owner members.
 */
export function OnlineEnrichmentPromptLayer({
  deferred = false,
}: {
  deferred?: boolean;
}) {
  const auth = useAuth();
  const [answered, setAnswered] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const csrfToken = activeCsrfToken(auth.state);
  const visible =
    !deferred &&
    !answered &&
    auth.state.status === "authenticated" &&
    auth.state.session.owner &&
    !auth.state.session.demo_readonly &&
    Boolean(auth.state.session.online_enrichment_prompt_needed) &&
    Boolean(csrfToken);

  useWhatsNewBlocker(ONLINE_ENRICHMENT_PROMPT_BLOCKER, visible);

  if (!visible || !csrfToken) {
    return null;
  }

  async function submit(enabled: boolean) {
    if (!csrfToken || saving) return;
    setSaving(true);
    setError(null);
    try {
      await answerOnlineEnrichmentPrompt(enabled, csrfToken, auth.capability);
      setAnswered(true);
    } catch (caught: unknown) {
      if (!isExpectedAuthCancellation(caught)) {
        setError(t("prompt.saveFailed"));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <OnlineEnrichmentPromptDialog
      saving={saving}
      error={error}
      onTurnOn={() => {
        void submit(true);
      }}
      onNotNow={() => {
        void submit(false);
      }}
    />
  );
}
