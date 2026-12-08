/**
 * Pure state machine and version selection for WHATS-NEW-001.
 *
 * Rules:
 * - Android app uses installed APK version (`getAppVersion()`), never `server_version`.
 * - Web/PWA uses running bundle version (`__FLORABASE_APP_VERSION__`).
 * - Fresh install / first sign-in on a device: silently seed `lastSeenVersion`, show nothing.
 * - Upgrade over multiple versions: group newest-first, cap at 3 releases inline.
 * - No release entry for the upgraded range: advance `lastSeenVersion` silently.
 * - Demo read-only mode: suppressed (never show or write).
 * - Deferred when UpdateNotice / NativeUpdateBanner / onboarding / share / scan is active.
 */

import { isNativeShell } from "../mobile/runtime";
import { compareSemver, parseSemver } from "../mobile/semver";
import { getAppVersion } from "../mobile/systemInfo";
import type { WhatsNewRelease } from "./releases";

export const MAX_WHATS_NEW_RELEASES = 3;

/**
 * Baseline version assumed for devices that already used Florabase before
 * WHATS-NEW-001 shipped, so upgrading to v0.1.0-beta.14 shows highlights once.
 */
export const WHATS_NEW_BASELINE_VERSION = "0.1.0-beta.13";

export interface SelectedWhatsNewReleases {
  readonly releases: readonly WhatsNewRelease[];
  readonly extraCount: number;
}

export type WhatsNewDecision =
  | { readonly action: "suppress" }
  | { readonly action: "defer" }
  | { readonly action: "noop" }
  | { readonly action: "seed"; readonly version: string }
  | { readonly action: "advance_silently"; readonly version: string }
  | {
      readonly action: "show";
      readonly releases: readonly WhatsNewRelease[];
      readonly extraCount: number;
      readonly targetVersion: string;
    };

export interface EvaluateWhatsNewInput {
  readonly runningVersion: string;
  readonly lastSeenVersion: string | null;
  readonly hasPriorDeviceUse?: boolean;
  readonly enabled: boolean;
  readonly demoReadOnly: boolean;
  readonly deferred: boolean;
  readonly releases: readonly WhatsNewRelease[];
}

/**
 * Resolve the driving version for WHATS-NEW-001.
 * On Android native builds, always reads the installed APK version from
 * `getAppVersion()` (never `server_version`). On web/PWA, reads the running
 * frontend bundle version.
 */
export function resolveWhatsNewVersion(
  options: {
    isNative?: boolean;
    appVersion?: string;
    bundleVersion?: string;
  } = {},
): string {
  const native = options.isNative ?? isNativeShell();
  if (native) {
    return options.appVersion ?? getAppVersion();
  }
  if (options.bundleVersion !== undefined) {
    return options.bundleVersion;
  }
  return typeof __FLORABASE_APP_VERSION__ === "string"
    ? __FLORABASE_APP_VERSION__
    : "0.0.0";
}

function compareReleaseDesc(a: WhatsNewRelease, b: WhatsNewRelease): number {
  const cmp = compareSemver(b.version, a.version);
  return cmp ?? 0;
}

export function selectWhatsNewReleases(
  releases: readonly WhatsNewRelease[],
  lastSeenVersion: string,
  runningVersion: string,
): SelectedWhatsNewReleases {
  if (compareSemver(runningVersion, lastSeenVersion) !== 1) {
    return { releases: [], extraCount: 0 };
  }

  const matching = releases
    .filter((entry) => {
      if (entry.highlights.length === 0) return false;
      if (parseSemver(entry.version) === null) return false;
      const gtLast = compareSemver(entry.version, lastSeenVersion);
      const lteRunning = compareSemver(entry.version, runningVersion);
      return gtLast === 1 && lteRunning !== null && lteRunning <= 0;
    })
    .sort(compareReleaseDesc);

  return {
    releases: matching.slice(0, MAX_WHATS_NEW_RELEASES),
    extraCount: Math.max(0, matching.length - MAX_WHATS_NEW_RELEASES),
  };
}

/**
 * Select releases for the manual "View what's new" button in Settings → About.
 * Shows releases up to `runningVersion` (or all valid releases if running a dev
 * version older than the manifest), newest-first, capped at 3.
 */
export function selectLatestWhatsNewReleases(
  releases: readonly WhatsNewRelease[],
  runningVersion: string,
): SelectedWhatsNewReleases {
  const valid = releases
    .filter(
      (entry) =>
        entry.highlights.length > 0 && parseSemver(entry.version) !== null,
    )
    .sort(compareReleaseDesc);

  const runningParsed = parseSemver(runningVersion);
  const eligible =
    runningParsed === null
      ? valid
      : valid.filter((entry) => {
          const cmp = compareSemver(entry.version, runningVersion);
          return cmp !== null && cmp <= 0;
        });

  const chosen = eligible.length > 0 ? eligible : valid;
  return {
    releases: chosen.slice(0, MAX_WHATS_NEW_RELEASES),
    extraCount: Math.max(0, chosen.length - MAX_WHATS_NEW_RELEASES),
  };
}

export function evaluateWhatsNew(
  input: EvaluateWhatsNewInput,
): WhatsNewDecision {
  if (input.demoReadOnly) {
    return { action: "suppress" };
  }
  if (parseSemver(input.runningVersion) === null) {
    return { action: "suppress" };
  }
  if (input.deferred) {
    return { action: "defer" };
  }
  const effectiveLastSeen =
    input.lastSeenVersion ??
    (input.hasPriorDeviceUse === true ? WHATS_NEW_BASELINE_VERSION : null);

  if (effectiveLastSeen === null) {
    return { action: "seed", version: input.runningVersion };
  }

  const cmp = compareSemver(input.runningVersion, effectiveLastSeen);
  if (cmp !== 1) {
    return input.lastSeenVersion === null
      ? { action: "seed", version: input.runningVersion }
      : { action: "noop" };
  }

  if (!input.enabled) {
    return { action: "advance_silently", version: input.runningVersion };
  }

  const selected = selectWhatsNewReleases(
    input.releases,
    effectiveLastSeen,
    input.runningVersion,
  );
  if (selected.releases.length === 0) {
    return { action: "advance_silently", version: input.runningVersion };
  }

  return {
    action: "show",
    releases: selected.releases,
    extraCount: selected.extraCount,
    targetVersion: input.runningVersion,
  };
}
