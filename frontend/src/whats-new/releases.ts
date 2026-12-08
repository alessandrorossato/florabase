import { compareSemver } from "../mobile/semver";
import rawManifest from "./releases.json";

export const MIN_HIGHLIGHTS_PER_RELEASE = 3;
export const MAX_HIGHLIGHTS_PER_RELEASE = 6;

export interface WhatsNewHighlight {
  readonly title: string;
  readonly body: string;
}

export interface WhatsNewRelease {
  readonly version: string;
  readonly date: string;
  readonly highlights: readonly WhatsNewHighlight[];
}

export interface WhatsNewManifest {
  readonly releases: readonly WhatsNewRelease[];
}

export const WHATS_NEW_MANIFEST: WhatsNewManifest = rawManifest;

export const WHATS_NEW_RELEASES: readonly WhatsNewRelease[] =
  WHATS_NEW_MANIFEST.releases;

const TODO_RE = /\bTODO\b/i;

/**
 * Validate every release entry whose version is `<= packageVersion`.
 * Returns a list of human-readable violations (empty when valid).
 * Future entries (`entry.version > packageVersion`) may keep TODO placeholders
 * until release prep bumps `frontend/package.json`.
 */
export function validateShippedReleases(
  releases: readonly WhatsNewRelease[],
  packageVersion: string,
): string[] {
  const problems: string[] = [];
  for (const entry of releases) {
    const cmp = compareSemver(entry.version, packageVersion);
    if (cmp === null) {
      problems.push(`Invalid SemVer version "${entry.version}"`);
      continue;
    }
    if (cmp > 0) {
      continue;
    }
    if (
      entry.highlights.length < MIN_HIGHLIGHTS_PER_RELEASE ||
      entry.highlights.length > MAX_HIGHLIGHTS_PER_RELEASE
    ) {
      problems.push(
        `Release ${entry.version} has ${String(entry.highlights.length)} highlights (expected ${String(MIN_HIGHLIGHTS_PER_RELEASE)}-${String(MAX_HIGHLIGHTS_PER_RELEASE)})`,
      );
    }
    entry.highlights.forEach((highlight, index) => {
      if (TODO_RE.test(highlight.title) || TODO_RE.test(highlight.body)) {
        problems.push(
          `Release ${entry.version} highlight #${String(index + 1)} still contains TODO placeholder`,
        );
      }
    });
  }
  return problems;
}
