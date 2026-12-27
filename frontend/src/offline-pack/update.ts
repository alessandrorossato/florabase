import { useSyncExternalStore } from "react";

import { marks } from "../cache/epoch";
import { requestPersistentStorageBestEffort } from "../field-capture/outbox/db";
import { hasServerCapability } from "../mobile/capabilities";
import { localDay } from "../schedule/state";
import { readCollection } from "./contents";
import { updatePhotos } from "./photos";
import {
  keptPhotos,
  newGeneration,
  noteContact,
  packReader,
  removeEveryPack,
  savedPack,
  StorageFullError,
  type Pack,
} from "./store";

/**
 * When and how the phone's copy is renewed (OFFLINE-PACK-001). One update at a time: the records
 * first, as a new generation, then the missing pictures. A stopped update changes nothing; the
 * next one starts the records again and goes on with the pictures.
 */
export const UPDATE_AFTER_MS = 6 * 3_600_000;
/** After changes made on this phone the copy is renewed sooner, but not after every one. */
export const UPDATE_AFTER_CHANGES_MS = 15 * 60_000;
const ENABLED_KEY = "florabase.offlinePack.enabled";
const MOBILE_PHOTOS_KEY = "florabase.offlinePack.mobilePhotos";

export interface PackHost {
  scope: string;
  /** Reads from the server only, never a saved copy; waits while something is being saved. */
  read: (path: string, signal: AbortSignal) => Promise<unknown>;
  readPhoto: (url: string, signal: AbortSignal) => Promise<Blob>;
  /** The request ended because the sign-in did: nothing to report. */
  isEnd: (error: unknown) => boolean;
}

export interface PackStatus {
  phase: "idle" | "records" | "photos";
  /** What stopped the last update. */
  problem: "storage" | "connection" | "server" | null;
  readAt: number | null;
  photos: number;
  photosWanted: number | null;
  photoBytes: number;
  /** Pictures are missing and the phone is not on Wi-Fi. */
  photosWaitForWifi: boolean;
}

const nothing: PackStatus = {
  phase: "idle",
  problem: null,
  readAt: null,
  photos: 0,
  photosWanted: null,
  photoBytes: 0,
  photosWaitForWifi: false,
};
let status = nothing;
const listeners = new Set<() => void>();

function show(next: Partial<PackStatus>): void {
  status = { ...status, ...next };
  for (const listener of [...listeners]) listener();
}

export function usePackStatus(): PackStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => status,
  );
}

function setting(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function saveSetting(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Without storage there is no copy either.
  }
}

export function isPackEnabled(): boolean {
  return setting(ENABLED_KEY) !== "off";
}

export function arePhotosAllowedOnMobileData(): boolean {
  return setting(MOBILE_PHOTOS_KEY) === "on";
}

function isOnWifi(): boolean {
  const { connection } = navigator as Navigator & {
    connection?: { type?: string };
  };
  return connection?.type === "wifi" || connection?.type === "ethernet";
}

function mayReadPhotos(): boolean {
  return arePhotosAllowedOnMobileData() || isOnWifi();
}

let host: PackHost | null = null;
let running: AbortController | null = null;

/** The connected session that updates the copy; null stops the update under way. */
export function setPackHost(next: PackHost | null): void {
  running?.abort();
  running = null;
  host = next;
  show({ phase: "idle", photosWaitForWifi: false });
  if (next) void noteContact(next.scope);
}

let shown: string | null = null;

/** Whose copy Settings describes, connected or not; null when nobody is signed in. */
export async function showPackOf(scope: string | null): Promise<void> {
  if (shown !== scope) {
    status = nothing;
    show({});
  }
  shown = scope;
  if (scope === null) return;
  const [pack, photos] = await Promise.all([
    savedPack(scope),
    keptPhotos(scope).catch(() => null),
  ]);
  // Nothing that has ended meanwhile, and nothing older than what an update has just shown.
  if (shown !== scope || !pack || pack.readAt < (status.readAt ?? 0)) return;
  show({
    readAt: pack.readAt,
    photos: Math.max(status.photos, photos?.sizes.size ?? 0),
    photoBytes: Math.max(status.photoBytes, photos?.bytes ?? 0),
  });
}

function isDue(pack: Pack | null): boolean {
  if (!pack) return true;
  const age = Date.now() - pack.readAt;
  return (
    // Read in the future: the clock was set back.
    age < 0 ||
    age >= UPDATE_AFTER_MS ||
    (age >= UPDATE_AFTER_CHANGES_MS && pack.writes !== marks()?.writes)
  );
}

/** Called when the app opens, returns to the front, reconnects, or has sent what was waiting. */
export async function updateIfDue(changesSent = false): Promise<void> {
  const current = host;
  if (!current || running || !isPackEnabled()) return;
  const pack = await savedPack(current.scope);
  if (changesSent || isDue(pack)) await updateNow();
  else if (pack) await updateNow("photos");
}

function problemOf(error: unknown): PackStatus["problem"] {
  if (error instanceof StorageFullError) return "storage";
  return error instanceof TypeError ? "connection" : "server";
}

export async function updateNow(
  only: "photos" | "everything" = "everything",
): Promise<void> {
  const current = host;
  if (!current || running || !isPackEnabled()) return;
  const controller = new AbortController();
  const { signal } = controller;
  running = controller;
  // A sign-out or the switch may come at any moment: from then on nothing is shown or kept.
  const showMine = (next: Partial<PackStatus>) => {
    if (!signal.aborted) show(next);
  };
  try {
    if (only === "everything") {
      requestPersistentStorageBestEffort();
      showMine({ phase: "records", problem: null });
      if (!(await updateRecords(current, signal))) return;
    }
    const pack = await savedPack(current.scope);
    if (!pack || signal.aborted) return;
    showMine({ readAt: pack.readAt });
    await updateMissingPhotos(current, pack, signal, showMine);
  } catch (error: unknown) {
    if (!current.isEnd(error)) showMine({ problem: problemOf(error) });
  } finally {
    if (running === controller) running = null;
    showMine({ phase: "idle" });
  }
}

async function updateRecords(
  { scope, read }: PackHost,
  signal: AbortSignal,
): Promise<boolean> {
  const generation = await newGeneration(scope);
  if (!generation) return false;
  try {
    await readCollection(
      (path) => {
        signal.throwIfAborted();
        return read(path, signal);
      },
      generation.keep,
      localDay(),
      hasServerCapability("schedule-routines"),
    );
    signal.throwIfAborted();
    return await generation.finish();
  } catch (error: unknown) {
    await generation.abandon().catch(() => undefined);
    throw error;
  }
}

async function updateMissingPhotos(
  { scope, readPhoto }: PackHost,
  pack: Pack,
  signal: AbortSignal,
  showMine: (next: Partial<PackStatus>) => void,
): Promise<void> {
  await updatePhotos({
    scope,
    pack: packReader(pack),
    load: (url) => readPhoto(url, signal),
    mayContinue: () => !signal.aborted && mayReadPhotos(),
    progress: (photos, photosWanted) => {
      showMine({
        phase: photos < photosWanted && mayReadPhotos() ? "photos" : "idle",
        photos,
        photosWanted,
        photosWaitForWifi: photos < photosWanted && !mayReadPhotos(),
      });
    },
  });
  if (!signal.aborted)
    showMine({ photoBytes: (await keptPhotos(scope)).bytes });
}

/** Off deletes the copy at once; on reads it again. */
export async function setPackEnabled(enabled: boolean): Promise<void> {
  saveSetting(ENABLED_KEY, enabled ? "on" : "off");
  if (enabled) {
    await updateNow();
    return;
  }
  running?.abort();
  running = null;
  await removeEveryPack();
  status = nothing;
  show({});
}

export function setPhotosOnMobileData(allowed: boolean): void {
  saveSetting(MOBILE_PHOTOS_KEY, allowed ? "on" : "off");
  show({});
  if (allowed) void updateNow("photos");
}
