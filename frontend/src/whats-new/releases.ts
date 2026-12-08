import rawManifest from "./releases.json";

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
