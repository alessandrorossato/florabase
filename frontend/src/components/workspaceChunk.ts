import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";

const t = getT(componentsCatalog);
export class WorkspaceChunkLoadError extends Error {
  constructor(cause: unknown) {
    super(t("workspaceChunk.aWorkspaceModuleFailedTo"), { cause });
    this.name = "WorkspaceChunkLoadError";
  }
}

function isWorkspaceChunkFetchFailure(cause: unknown): boolean {
  // Vite's own error for a page's style sheet is a plain Error.
  if (cause instanceof Error && /^unable to preload css/i.test(cause.message))
    return true;
  if (!(cause instanceof TypeError)) return false;
  return /(?:failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|failed to load module script|module script.*(?:mime|content type))/i.test(
    cause.message,
  );
}

export async function loadWorkspaceChunk<T>(
  loader: () => Promise<T>,
): Promise<T> {
  try {
    return await loader();
  } catch (cause) {
    if (!isWorkspaceChunkFetchFailure(cause)) throw cause;
    throw new WorkspaceChunkLoadError(cause);
  }
}
