/**
 * A one-time request to open a record's own entry form ("?entry=new"), used by the Record
 * sheet and palette. The record's form is reused; nothing here creates data. The request is
 * read purely during render and removed from the address once the form has opened, so Back,
 * reload and later remounts do not reopen it.
 */
import type { EventKind } from "./api";

const param = "entry";
const kindParam = "kind";

const requestableKinds = new Set<EventKind>([
  "observation",
  "watering",
  "feeding",
  "repotting",
  "pruning",
  "treatment",
  "measurement",
  "other",
]);

function split(hash: string): [string, URLSearchParams] {
  const index = hash.indexOf("?");
  return index < 0
    ? [hash, new URLSearchParams()]
    : [hash.slice(0, index), new URLSearchParams(hash.slice(index + 1))];
}

export function parseRequestKind(value: string | null): EventKind | null {
  if (!value) return null;
  return requestableKinds.has(value as EventKind) ? (value as EventKind) : null;
}

export function entryHref(href: string, kind?: EventKind | null): string {
  const [path, params] = split(href);
  params.set(param, "new");
  if (kind && requestableKinds.has(kind)) params.set(kindParam, kind);
  return `${path}?${params.toString()}`;
}

export function hasEntryRequest(hash = window.location.hash): boolean {
  return split(hash)[1].get(param) === "new";
}

export function entryRequestKind(
  hash = window.location.hash,
): EventKind | null {
  const params = split(hash)[1];
  return parseRequestKind(params.get(kindParam));
}

export function clearEntryRequest(): void {
  const [path, params] = split(window.location.hash);
  if (params.get(param) !== "new" && !params.has(kindParam)) return;
  params.delete(param);
  params.delete(kindParam);
  const query = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}${path}${query ? `?${query}` : ""}`,
  );
}
