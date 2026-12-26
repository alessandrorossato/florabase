import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ProtectedRequestCapability } from "../../auth/api";
import {
  attachFieldCapturePhoto,
  createFieldCapture,
  createFieldCaptureDraft,
  uploadFieldCaptureDraftPhoto,
} from "../api";
import {
  enqueueOutboxEntry,
  getOutboxEntry,
  getOutboxPhotoBlob,
  OUTBOX_DB_NAME,
  resetOutboxDbConnectionForTests,
} from "./db";
import { TAXONOMY_UNAVAILABLE_ESCALATION_MS } from "./failures";
import { flushFieldOutbox } from "./sender";
import type { CaptureOutboxEntry, DraftOutboxEntry } from "./types";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    createFieldCapture: vi.fn(),
    attachFieldCapturePhoto: vi.fn(),
    createFieldCaptureDraft: vi.fn(),
    uploadFieldCaptureDraftPhoto: vi.fn(),
  };
});

const SCOPE = { serverUrl: "https://florabase.example.test", userId: "u-1" };

function makeCapability(authorized = true): ProtectedRequestCapability {
  return {
    isAuthorized: () => authorized,
    subscribeInvalidation: () => () => undefined,
    subscribePermanentRevocation: () => () => undefined,
  } as unknown as ProtectedRequestCapability;
}

function makeCapture(
  overrides: Partial<CaptureOutboxEntry> = {},
): CaptureOutboxEntry {
  return {
    id: overrides.id ?? "cap-1",
    serverUrl: SCOPE.serverUrl,
    userId: SCOPE.userId,
    kind: "capture",
    idempotencyKey: overrides.idempotencyKey ?? "idem-cap-1",
    payload: {
      material: "seed_lot",
      identity: {
        new: {
          scientific_name: "Aloe vera",
          cultivar_name: null,
          common_name: null,
          wfo: null,
        },
      },
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      position: null,
      collector: null,
      collector_number: null,
      material_type: null,
      quantity: null,
      label: null,
      location_id: null,
      notes: null,
    },
    displaySpeciesName: "Aloe vera",
    status: "pending",
    createdAt: "2026-12-06T10:00:00.000Z",
    updatedAt: "2026-12-06T10:00:00.000Z",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

function makeDraft(
  overrides: Partial<DraftOutboxEntry> = {},
): DraftOutboxEntry {
  return {
    id: overrides.id ?? "draft-1",
    serverUrl: SCOPE.serverUrl,
    userId: SCOPE.userId,
    kind: "draft",
    idempotencyKey: overrides.idempotencyKey ?? "idem-draft-1",
    payload: {
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      position: null,
      notes: "Later",
    },
    status: "pending",
    createdAt: "2026-12-06T10:05:00.000Z",
    updatedAt: "2026-12-06T10:05:00.000Z",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

async function deleteTestDb(): Promise<void> {
  resetOutboxDbConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(OUTBOX_DB_NAME);
    req.onsuccess = () => {
      resolve();
    };
    req.onerror = () => {
      resolve();
    };
    req.onblocked = () => {
      resolve();
    };
  });
}

describe("flushFieldOutbox", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await deleteTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await deleteTestDb();
  });

  it("sends capture and draft with photos, deletes photo blobs on sent, and skips step 1 when remoteId is stored", async () => {
    const photo = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], {
      type: "image/jpeg",
    });
    await enqueueOutboxEntry(
      makeCapture({
        id: "cap-1",
        photo: {
          filename: "a.jpg",
          mediaType: "image/jpeg",
          sizeBytes: photo.size,
        },
      }),
      photo,
    );
    await enqueueOutboxEntry(
      makeDraft({
        id: "draft-1",
        status: "sending", // Simulates crash mid-step-2 with remoteId already saved!
        remoteId: "remote-draft-1",
        photo: {
          filename: "b.jpg",
          mediaType: "image/jpeg",
          sizeBytes: photo.size,
        },
      }),
      photo,
    );

    vi.mocked(createFieldCapture).mockResolvedValueOnce({
      capture_id: "remote-cap-1",
      acquisition_id: "acq-1",
      record_kind: "seed_lot",
      record_id: "sl-1",
      identity_id: "id-1",
      identity_display_label: "Aloe vera",
      identity_created: true,
      wfo_linked: false,
      accession_number: "2026-0001",
      provenance_site_id: null,
      provenance_site_name: null,
      provenance_site_created: false,
      replayed: false,
    });
    vi.mocked(attachFieldCapturePhoto).mockResolvedValueOnce({
      id: "photo-1",
    } as never);
    vi.mocked(uploadFieldCaptureDraftPhoto).mockResolvedValueOnce({
      draft_id: "remote-draft-1",
      attachment_id: "att-1",
      media_asset_id: "ma-1",
      original_filename: "b.jpg",
      media_type: "image/jpeg",
      thumbnail_url: "/thumb",
      content_url: "/content",
    });

    const result = await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
    });

    expect(result.acquiredLock).toBe(true);
    expect(result.sentCount).toBe(2);
    expect(createFieldCapture).toHaveBeenCalledTimes(1);
    expect(attachFieldCapturePhoto).toHaveBeenCalledTimes(1);
    // Draft already had remoteId, so createFieldCaptureDraft was NOT called again.
    expect(createFieldCaptureDraft).not.toHaveBeenCalled();
    expect(uploadFieldCaptureDraftPhoto).toHaveBeenCalledTimes(1);

    const sentCap = await getOutboxEntry("cap-1");
    expect(sentCap?.status).toBe("sent");
    expect(sentCap?.kind === "capture" ? sentCap.remoteRecordId : null).toBe(
      "sl-1",
    );
    expect(await getOutboxPhotoBlob("cap-1")).toBeNull();
    expect((await getOutboxEntry("draft-1"))?.status).toBe("sent");
    expect(await getOutboxPhotoBlob("draft-1")).toBeNull();
  });

  it("pauses on 401 without marking needs_attention, and resumes when re-authorized", async () => {
    await enqueueOutboxEntry(makeCapture({ id: "cap-auth" }));
    vi.mocked(createFieldCapture).mockRejectedValueOnce(new ApiError(401));
    const onUnauthorized = vi.fn();

    const first = await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized,
    });

    expect(first.pausedForAuth).toBe(true);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    const after401 = await getOutboxEntry("cap-auth");
    expect(after401?.status).toBe("pending");
    expect(after401?.lastError?.kind).toBe("auth");

    // Re-authenticated: replays and succeeds.
    vi.mocked(createFieldCapture).mockResolvedValueOnce({
      capture_id: "remote-cap-auth",
      acquisition_id: "acq-auth",
      record_kind: "seed_lot",
      record_id: "sl-auth",
      identity_id: "id-1",
      identity_display_label: "Aloe vera",
      identity_created: false,
      wfo_linked: false,
      accession_number: "2026-0002",
      provenance_site_id: null,
      provenance_site_name: null,
      provenance_site_created: false,
      replayed: true,
    });
    const second = await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-2",
      capability: makeCapability(true),
      onUnauthorized,
    });
    expect(second.sentCount).toBe(1);
    expect((await getOutboxEntry("cap-auth"))?.status).toBe("sent");
  });

  it("marks 409 idempotency conflict and 422 validation errors as needs_attention with server message", async () => {
    await enqueueOutboxEntry(makeCapture({ id: "cap-409" }));
    await enqueueOutboxEntry(makeCapture({ id: "cap-422" }));

    vi.mocked(createFieldCapture)
      .mockRejectedValueOnce(
        new ApiError(409, null, {
          detail: {
            code: "idempotency_key_conflict",
            message: "Key reused with different body",
          },
        }),
      )
      .mockRejectedValueOnce(
        new ApiError(422, null, {
          detail: {
            code: "invalid_capture",
            message: "Capture date cannot be in the future",
          },
        }),
      );

    await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
    });

    const e409 = await getOutboxEntry("cap-409");
    expect(e409?.status).toBe("needs_attention");
    expect(e409?.lastError?.kind).toBe("conflict");
    expect(e409?.lastError?.message).toBe("Key reused with different body");

    const e422 = await getOutboxEntry("cap-422");
    expect(e422?.status).toBe("needs_attention");
    expect(e422?.lastError?.kind).toBe("validation");
    expect(e422?.lastError?.message).toBe(
      "Capture date cannot be in the future",
    );
  });

  it("marks photo 404/410 (capture) and 409 draft_not_open (draft) as record_gone needs_attention", async () => {
    const photo = new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" });
    await enqueueOutboxEntry(
      makeCapture({
        id: "cap-410",
        status: "photo_pending",
        remoteId: "remote-410",
        photo: { filename: "a.jpg", mediaType: "image/jpeg", sizeBytes: 3 },
      }),
      photo,
    );
    await enqueueOutboxEntry(
      makeDraft({
        id: "draft-closed",
        status: "photo_pending",
        remoteId: "remote-draft-closed",
        photo: { filename: "b.jpg", mediaType: "image/jpeg", sizeBytes: 3 },
      }),
      photo,
    );

    vi.mocked(attachFieldCapturePhoto).mockRejectedValueOnce(
      new ApiError(410, null, {
        detail: {
          code: "capture_record_gone",
          message: "The captured record was deleted before the photo arrived.",
        },
      }),
    );
    vi.mocked(uploadFieldCaptureDraftPhoto).mockRejectedValueOnce(
      new ApiError(409, null, {
        detail: {
          code: "draft_not_open",
          message:
            "This field capture draft has already been completed or discarded.",
        },
      }),
    );

    await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
    });

    const e410 = await getOutboxEntry("cap-410");
    expect(e410?.status).toBe("needs_attention");
    expect(e410?.lastError?.kind).toBe("record_gone");

    const eDraft = await getOutboxEntry("draft-closed");
    expect(eDraft?.status).toBe("needs_attention");
    expect(eDraft?.lastError?.kind).toBe("record_gone");
  });

  it("treats 503 taxonomy_unavailable as transient with backoff and escalates to needs_attention after 24h (Ruling #6)", async () => {
    const t0 = Date.parse("2026-12-06T10:00:00.000Z");
    await enqueueOutboxEntry(makeCapture({ id: "cap-wfo" }));

    vi.mocked(createFieldCapture).mockRejectedValue(
      new ApiError(503, null, {
        detail: {
          code: "taxonomy_unavailable",
          message: "The WFO index is not available. Save without the WFO link.",
        },
      }),
    );

    // First failure: stays pending with backoff and records taxonomyUnavailableSince.
    await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      now: () => t0,
      random: () => 0.5,
    });
    const afterFirst = await getOutboxEntry("cap-wfo");
    expect(afterFirst?.status).toBe("pending");
    expect(afterFirst?.nextAttemptAt).not.toBeNull();
    expect(afterFirst?.taxonomyUnavailableSince).toBe(
      new Date(t0).toISOString(),
    );

    // 24h later: escalates to needs_attention so the user can Edit and drop the WFO link.
    await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      now: () => t0 + TAXONOMY_UNAVAILABLE_ESCALATION_MS + 1000,
      ignoreBackoff: true,
    });
    const after24h = await getOutboxEntry("cap-wfo");
    expect(after24h?.status).toBe("needs_attention");
    expect(after24h?.lastError?.kind).toBe("taxonomy_unavailable");
  });

  it("holds entries when native server capability is missing and sends once capability appears", async () => {
    await enqueueOutboxEntry(makeDraft({ id: "draft-held" }));

    await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      checkCapability: (name) => name !== "field-capture-drafts",
    });

    expect(createFieldCaptureDraft).not.toHaveBeenCalled();
    const held = await getOutboxEntry("draft-held");
    expect(held?.status).toBe("pending");
    expect(held?.lastError?.kind).toBe("capability");

    vi.mocked(createFieldCaptureDraft).mockResolvedValueOnce({
      id: "remote-d-1",
      status: "open",
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      latitude: null,
      longitude: null,
      coordinate_accuracy_m: null,
      notes: "Later",
      photo_attachment_id: null,
      thumbnail_url: null,
      content_url: null,
      completed_record_kind: null,
      completed_record_id: null,
      replayed: false,
      created_at: "2026-12-06T10:05:00.000Z",
      updated_at: "2026-12-06T10:05:00.000Z",
    });

    const released = await flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      checkCapability: () => true,
    });
    expect(released.sentCount).toBe(1);
    expect((await getOutboxEntry("draft-held"))?.status).toBe("sent");
  });

  it("prevents concurrent sends across two tabs using Web Locks (and IDB lease fallback)", async () => {
    await enqueueOutboxEntry(makeCapture({ id: "cap-lock" }));

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    vi.mocked(createFieldCapture).mockImplementation(async () => {
      await gate;
      return {
        capture_id: "remote-lock",
        acquisition_id: "acq-lock",
        record_kind: "seed_lot",
        record_id: "sl-lock",
        identity_id: "id-1",
        identity_display_label: "Aloe vera",
        identity_created: false,
        wfo_linked: false,
        accession_number: "2026-0003",
        provenance_site_id: null,
        provenance_site_name: null,
        provenance_site_created: false,
        replayed: false,
      };
    });

    // Simulate two concurrent flushes via fallback lock (same scope).
    const tab1 = flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      forceLockFallback: true,
    });
    const tab2 = flushFieldOutbox({
      scope: SCOPE,
      csrfToken: "csrf-1",
      capability: makeCapability(true),
      onUnauthorized: vi.fn(),
      forceLockFallback: true,
    });

    // Tab 2 must immediately observe lock contention and skip.
    const r2 = await tab2;
    expect(r2.acquiredLock).toBe(false);

    releaseFirst();
    const r1 = await tab1;
    expect(r1.acquiredLock).toBe(true);
    expect(r1.sentCount).toBe(1);
    expect(createFieldCapture).toHaveBeenCalledTimes(1);
  });
});
