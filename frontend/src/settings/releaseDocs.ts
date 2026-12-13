import { useEffect, useState } from "react";

import { fetchReleaseInfo, type ReleaseInfo } from "../pwa/releaseWatcher";

export const PROJECT_URL = "https://github.com/alessandrorossato/florabase";

/** Canonical GitHub blob URL for a file at the running release tag. */
export function releaseDocsInfo(release: ReleaseInfo | null | undefined): {
  version: string;
  tag: string;
  project: string;
  blobBase: string;
} {
  const version = release?.version ?? __FLORABASE_APP_VERSION__;
  // Only an https source from the image metadata replaces the canonical project URL.
  const project = release?.source.startsWith("https://")
    ? release.source.replace(/\/+$/, "")
    : PROJECT_URL;
  const tag = `v${version}`;
  return {
    version,
    tag,
    project,
    blobBase: `${project}/blob/${tag}`,
  };
}

/** Resolves /release.json (falling back to build-time version) for tag-pinned doc links. */
export function useReleaseDocs() {
  const [release, setRelease] = useState<ReleaseInfo | null | undefined>();

  useEffect(() => {
    let active = true;
    void fetchReleaseInfo().then((info) => {
      if (active) setRelease(info);
    });
    return () => {
      active = false;
    };
  }, []);

  return { release, ...releaseDocsInfo(release) };
}
