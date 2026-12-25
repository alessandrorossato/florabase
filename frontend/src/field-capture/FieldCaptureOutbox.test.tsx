import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { listBotanicalIdentities } from "../botanical-identities/api";
import { listLocations } from "../locations/api";
import { createFieldCapture, listFieldCaptureDrafts } from "./api";
import { FieldCaptureDraftsScreen } from "./FieldCaptureDraftsScreen";
import { FieldCaptureScreen } from "./FieldCaptureScreen";
import { FieldOutboxScreen } from "./FieldOutboxScreen";
import { requestCurrentPosition } from "./geolocation";
import {
  enqueueOutboxEntry,
  listOutboxEntries,
  OUTBOX_DB_NAME,
  resetOutboxDbConnectionForTests,
  saveCachedReferences,
} from "./outbox/db";
import { FieldOutboxProvider } from "./outbox/OutboxProvider";
import type { CaptureOutboxEntry, DraftOutboxEntry } from "./outbox/types";

vi.mock("../botanical-identities/api", () => ({
  listBotanicalIdentities: vi.fn(),
}));
vi.mock("../locations/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../locations/api")>();
  return { ...actual, listLocations: vi.fn() };
});
vi.mock("./geolocation", () => ({
  requestCurrentPosition: vi.fn(),
}));
// PHOTO-RESIZE-001: queued photos are the resized copy, not the camera original.
vi.mock("../photos/resizePhoto", () => ({
  resizePhoto: vi.fn((file: File) =>
    Promise.resolve(
      file.type === "image/jpeg"
        ? new File(["resized"], file.name, { type: file.type })
        : file,
    ),
  ),
}));
vi.mock("./exifGps", () => ({
  readPhotoExifGps: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    createFieldCapture: vi.fn(),
    attachFieldCapturePhoto: vi.fn(),
    createFieldCaptureDraft: vi.fn(),
    uploadFieldCaptureDraftPhoto: vi.fn(),
    listFieldCaptureDrafts: vi.fn(),
  };
});

const SCOPE = { serverUrl: window.location.origin, userId: "user-1" };

function makeAuth(
  status: "authenticated" | "offline" = "authenticated",
): AuthContextValue {
  const authorized = status === "authenticated";
  const capability = {
    isAuthorized: () => authorized,
    subscribeInvalidation: () => () => undefined,
    subscribePermanentRevocation: () => () => undefined,
  } as unknown as ProtectedRequestCapability;

  return {
    state:
      status === "authenticated"
        ? {
            status: "authenticated",
            session: {
              user_id: "user-1",
              login_name: "owner",
              display_name: "Owner",
              owner: true,
              demo_readonly: false,
              canonical_origin: null,
            },
            csrfToken: "csrf-token",
          }
        : {
            status: "offline",
            session: {
              user_id: "user-1",
              login_name: "owner",
              display_name: "Owner",
              owner: true,
              demo_readonly: false,
              canonical_origin: null,
            },
          },
    capability,
    logIn: vi.fn(() => Promise.resolve()),
    logOut: vi.fn(() => Promise.resolve()),
    sessionExpired: vi.fn(),
    retryRestoration: vi.fn(),
    cancelLogout: vi.fn(),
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

describe("FIELD-OUTBOX-001 UI flows", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "#/field-capture");
    Object.defineProperty(navigator, "onLine", {
      value: true,
      configurable: true,
    });
    vi.mocked(requestCurrentPosition).mockResolvedValue({
      status: "unavailable",
    });
    vi.mocked(listBotanicalIdentities).mockResolvedValue([]);
    vi.mocked(listLocations).mockResolvedValue([]);
    vi.mocked(listFieldCaptureDrafts).mockResolvedValue({
      items: [],
      total: 0,
    });
    await deleteTestDb();
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await deleteTestDb();
  });

  it("opens offline with cached references, validates photos, and queues capture & draft", async () => {
    const user = userEvent.setup({ applyAccept: false });
    await saveCachedReferences(
      SCOPE,
      [
        {
          id: "id-1",
          scientific_name: "Aloe vera",
          cultivar_name: null,
          common_name: "Aloe",
          display_label: "Aloe vera",
        },
      ],
      [
        {
          id: "loc-1",
          display_path: "Greenhouse",
          retired_at: null,
          usage_scopes: ["seed_lots", "plants"],
        },
      ],
    );

    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });

    render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <FieldCaptureScreen />
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText(/using your saved species and locations list/i),
    ).toBeInTheDocument();

    // Photo validation rejects unsupported type (Ruling #8).
    const fileInput = screen.getByLabelText(/take or choose photo/i);
    const badFile = new File(["pdf"], "doc.pdf", { type: "application/pdf" });
    await user.upload(fileInput, badFile);
    expect(
      await screen.findByText(/unsupported image format/i),
    ).toBeInTheDocument();

    // Valid JPEG photo is accepted.
    const goodPhoto = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "aloe.jpg",
      {
        type: "image/jpeg",
      },
    );
    await user.upload(fileInput, goodPhoto);

    // Free-text scientific name works offline and queues without hitting the network.
    await user.type(
      screen.getByRole("combobox", { name: /scientific name/i }),
      "Agave americana",
    );
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    expect(
      await screen.findByText(
        /saved on this device\. it will be sent when you're back online\./i,
      ),
    ).toBeInTheDocument();
    expect(createFieldCapture).not.toHaveBeenCalled();

    const stored = await listOutboxEntries(SCOPE);
    expect(stored).toHaveLength(1);
    expect(stored[0].kind).toBe("capture");
    expect(stored[0].status).toBe("pending");
    expect(stored[0].photo?.filename).toBe("aloe.jpg");
    expect(stored[0].photo?.sizeBytes).toBe("resized".length);
  });

  it("queues on live network failure with same idempotency key, but never queues on 422", async () => {
    const user = userEvent.setup();
    vi.mocked(createFieldCapture)
      .mockRejectedValueOnce(
        new ApiError(422, null, {
          detail: { code: "invalid_capture", message: "Invalid species name" },
        }),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));

    render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <FieldCaptureScreen />
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );

    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    await user.type(nameInput, "Aloe vera");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    // 422 is NEVER queued; shown inline.
    expect(
      await screen.findByText(/invalid species name/i),
    ).toBeInTheDocument();
    expect(await listOutboxEntries(SCOPE)).toHaveLength(0);

    // Next attempt hits network TypeError -> queued with the exact same idempotencyKey.
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );
    expect(
      await screen.findByText(
        /saved on this device\. it will be sent when you're back online\./i,
      ),
    ).toBeInTheDocument();

    const stored = await listOutboxEntries(SCOPE);
    expect(stored).toHaveLength(1);
    const firstKey = vi.mocked(createFieldCapture).mock.calls[0]?.[1];
    expect(stored[0].idempotencyKey).toBe(firstKey);
  });

  it("finishes sending after its screen is gone without updating it", async () => {
    let answer: (error: Error) => void = () => undefined;
    vi.mocked(createFieldCapture).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          answer = reject;
        }),
    );
    const waiting: CaptureOutboxEntry = {
      id: "e-late",
      serverUrl: SCOPE.serverUrl,
      userId: SCOPE.userId,
      kind: "capture",
      idempotencyKey: "idem-late",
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
    };
    await enqueueOutboxEntry(waiting);
    const { unmount } = render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <p>Shell</p>
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );
    await waitFor(() => {
      expect(createFieldCapture).toHaveBeenCalledTimes(1);
    });
    unmount();

    // React reads window.event for every state update, also one it then ignores. When the test page
    // had already been torn down, that read was the "window is not defined" that failed CI at random.
    const stateUpdate = vi.fn(() => undefined);
    Object.defineProperty(window, "event", {
      configurable: true,
      get: stateUpdate,
    });
    try {
      answer(new TypeError("Failed to fetch"));
      await waitFor(async () => {
        const [entry] = await listOutboxEntries(SCOPE);
        expect(entry.status).toBe("pending");
        expect(entry.attempts).toBe(1);
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(stateUpdate).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "event");
    }
  });

  it("renders FieldOutboxScreen with Edit / Discard for 422 and Discard photo only for 410", async () => {
    const user = userEvent.setup();
    const entry422: CaptureOutboxEntry = {
      id: "e-422",
      serverUrl: SCOPE.serverUrl,
      userId: SCOPE.userId,
      kind: "capture",
      idempotencyKey: "idem-422",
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
      status: "needs_attention",
      createdAt: "2026-12-06T10:00:00.000Z",
      updatedAt: "2026-12-06T10:00:00.000Z",
      attempts: 1,
      nextAttemptAt: null,
      lastError: {
        kind: "validation",
        status: 422,
        code: "invalid_capture",
        message: "Date out of range",
      },
    };
    const entry410: CaptureOutboxEntry = {
      ...entry422,
      id: "e-410",
      displaySpeciesName: "Agave parryi",
      remoteId: "remote-deleted",
      photo: { filename: "x.jpg", mediaType: "image/jpeg", sizeBytes: 10 },
      lastError: {
        kind: "record_gone",
        status: 410,
        code: "capture_record_gone",
        message: "The captured record was deleted before the photo arrived.",
      },
    };
    await enqueueOutboxEntry(entry422);
    await enqueueOutboxEntry(entry410);

    render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <FieldOutboxScreen />
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("Aloe vera")).toBeInTheDocument();
    expect(screen.getByText("Date out of range")).toBeInTheDocument();
    // 422 entry has an Edit link; 410 entry has Discard photo and no Edit.
    const editLinks = screen.getAllByRole("link", { name: /^edit$/i });
    expect(editLinks).toHaveLength(1);
    expect(editLinks[0]).toHaveAttribute(
      "href",
      "#/field-capture?outbox=e-422",
    );

    // Discard photo opens ConfirmDialog and removes the entry on confirm.
    await user.click(screen.getByRole("button", { name: /discard photo/i }));
    const dialog = await screen.findByRole("dialog");
    const confirmButtons = screen.getAllByRole("button", {
      name: /discard photo/i,
    });
    await user.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
    });
    expect(screen.queryByText("Agave parryi")).toBeNull();
  });

  it("edits an entry whose record already exists with photo controls only", async () => {
    await enqueueOutboxEntry({
      id: "e-photo",
      serverUrl: SCOPE.serverUrl,
      userId: SCOPE.userId,
      kind: "capture",
      idempotencyKey: "idem-photo",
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
      remoteId: "remote-1",
      status: "needs_attention",
      createdAt: "2026-12-06T10:00:00.000Z",
      updatedAt: "2026-12-06T10:00:00.000Z",
      attempts: 1,
      nextAttemptAt: null,
      lastError: {
        kind: "validation",
        status: 422,
        code: "invalid_image",
        message: "The photo could not be read.",
      },
    });

    render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <FieldCaptureScreen outboxId="e-photo" />
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText(
        "The item already exists; you can only replace or remove the photo.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/take or choose photo/i)).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: /scientific name/i }),
    ).toBeNull();
    expect(screen.queryByText(/what are you taking/i)).toBeNull();
    expect(screen.queryByText(/optional details/i)).toBeNull();
  });

  it("shows waiting draft banner in To complete when an offline draft is queued (Ruling #7)", async () => {
    const draft: DraftOutboxEntry = {
      id: "d-wait",
      serverUrl: SCOPE.serverUrl,
      userId: SCOPE.userId,
      kind: "draft",
      idempotencyKey: "idem-d-wait",
      payload: {
        captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
        position: null,
        notes: "Pending draft",
      },
      status: "pending",
      createdAt: "2026-12-06T10:00:00.000Z",
      updatedAt: "2026-12-06T10:00:00.000Z",
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
    };
    await enqueueOutboxEntry(draft);
    // Keep offline so provider does not immediately flush during render.
    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });

    render(
      <AuthContext.Provider value={makeAuth("authenticated")}>
        <FieldOutboxProvider>
          <FieldCaptureDraftsScreen />
        </FieldOutboxProvider>
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText(
        /1 draft is saved on this device and waiting to send/i,
      ),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /view waiting/i });
    expect(link).toHaveAttribute("href", "#/field-capture/outbox");
  });
});
