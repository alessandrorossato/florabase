import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/api";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  listBotanicalIdentities,
  type BotanicalIdentityResponse,
} from "../botanical-identities/api";
import { listLocations } from "../locations/api";
import { searchNames } from "../taxonomy/api";
import { acquireTestAuth } from "../test/auth";
import {
  attachFieldCapturePhoto,
  completeFieldCaptureDraftAsNew,
  createFieldCapture,
  createFieldCaptureDraft,
  getFieldCaptureDraft,
  listFieldCaptureDrafts,
  uploadFieldCaptureDraftPhoto,
  type FieldCaptureDraftPhotoResponse,
  type FieldCaptureDraftResponse,
  type FieldCaptureResponse,
  type LocalPhotoResponse,
} from "./api";
import { handOffSharedPhoto, takeSharedPhoto } from "./sharedPhoto";
import { FieldCaptureScreen } from "./FieldCaptureScreen";
import { requestCurrentPosition } from "./geolocation";

vi.mock("../botanical-identities/api", () => ({
  listBotanicalIdentities: vi.fn(),
}));
vi.mock("../locations/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../locations/api")>()),
  listLocations: vi.fn(),
}));
vi.mock("../taxonomy/api", () => ({ searchNames: vi.fn() }));
// PHOTO-RESIZE-001: every chosen photo goes through the resize helper before it is used.
vi.mock("../photos/resizePhoto", () => ({
  resizePhoto: vi.fn((file: File) =>
    Promise.resolve(
      new File(["resized"], `resized-${file.name}`, { type: file.type }),
    ),
  ),
}));
const resizedFrom = (file: File) =>
  expect.objectContaining({ name: `resized-${file.name}`, size: 7 }) as File;
vi.mock("./geolocation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./geolocation")>()),
  requestCurrentPosition: vi.fn(),
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  createFieldCapture: vi.fn(),
  attachFieldCapturePhoto: vi.fn(),
  createFieldCaptureDraft: vi.fn(),
  uploadFieldCaptureDraftPhoto: vi.fn(),
  listFieldCaptureDrafts: vi.fn(),
  getFieldCaptureDraft: vi.fn(),
  completeFieldCaptureDraftAsNew: vi.fn(),
}));

const sampleIdentity = {
  id: "id-iris",
  scientific_name: "Iris pallida",
  display_label: "Iris pallida",
  common_name: "Sweet iris",
} as BotanicalIdentityResponse;

const captureResponse: FieldCaptureResponse = {
  capture_id: "cap-001",
  record_kind: "seed_lot",
  record_id: "lot-001",
  identity_id: "id-iris",
  identity_display_label: "Iris pallida",
  identity_created: true,
  wfo_linked: false,
  provenance_site_id: "site-001",
  provenance_site_name: "Field site 2026-12-05",
  provenance_site_created: true,
  acquisition_id: "acq-001",
  accession_number: "2026-0001",
  replayed: false,
};

const photoResponse = {
  id: "photo-001",
  attachment_id: "att-001",
  media_asset_id: "asset-001",
  display_order: 0,
  original_filename: "plant.jpg",
  media_type: "image/jpeg",
  caption: null,
  attribution: null,
  deletion_pending: false,
  content_url: "/api/v1/attachments/att-001/content",
  created_at: "2026-12-05T12:00:00Z",
  updated_at: "2026-12-05T12:00:00Z",
} as LocalPhotoResponse;

let auth: AuthContextValue;

function renderScreen() {
  return render(
    <AuthContext.Provider value={auth}>
      <FieldCaptureScreen />
    </AuthContext.Provider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
  vi.mocked(listBotanicalIdentities).mockResolvedValue([sampleIdentity]);
  vi.mocked(listLocations).mockResolvedValue([]);
  vi.mocked(searchNames).mockResolvedValue([]);
  vi.mocked(requestCurrentPosition).mockResolvedValue({
    status: "ready",
    fix: { latitude: "45.123456", longitude: "7.654321", accuracyM: 12 },
  });
  vi.mocked(createFieldCapture).mockResolvedValue(captureResponse);
  vi.mocked(attachFieldCapturePhoto).mockResolvedValue(photoResponse);
  vi.mocked(listFieldCaptureDrafts).mockResolvedValue({ items: [], total: 0 });
  vi.mocked(createFieldCaptureDraft).mockResolvedValue({
    id: "draft-001",
    status: "open",
    captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
    latitude: null,
    longitude: null,
    coordinate_accuracy_m: null,
    notes: null,
    photo_attachment_id: null,
    thumbnail_url: null,
    content_url: null,
    completed_record_kind: null,
    completed_record_id: null,
    replayed: false,
    created_at: "2026-12-06T09:00:00Z",
    updated_at: "2026-12-06T09:00:00Z",
  } satisfies FieldCaptureDraftResponse);
  vi.mocked(uploadFieldCaptureDraftPhoto).mockResolvedValue({
    draft_id: "draft-001",
    attachment_id: "att-draft-001",
    media_asset_id: "asset-draft-001",
    original_filename: "plant.jpg",
    media_type: "image/jpeg",
    thumbnail_url: "/api/v1/media-assets/asset-draft-001/thumbnail",
    content_url: "/api/v1/attachments/att-draft-001/content",
  } satisfies FieldCaptureDraftPhotoResponse);
  vi.mocked(completeFieldCaptureDraftAsNew).mockResolvedValue(captureResponse);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/field-capture");
});

describe("FieldCaptureScreen", () => {
  it.each(["before the screen opens", "while the screen is open"])(
    "a photo shared %s is attached to the new capture (MOBILE-UX-001 c)",
    async (when) => {
      window.sessionStorage.clear();
      const user = userEvent.setup();
      const photo = new File([new Uint8Array([0xff, 0xd8])], "shared.jpg", {
        type: "image/jpeg",
      });
      if (when === "before the screen opens") handOffSharedPhoto(photo);
      renderScreen();
      const nameInput = await screen.findByRole("combobox", {
        name: /scientific name/i,
      });
      if (when === "while the screen is open") {
        act(() => {
          handOffSharedPhoto(photo);
        });
        await waitFor(() => {
          expect(
            document.querySelector('img[src="blob:preview"]'),
          ).not.toBeNull();
        });
      }
      await user.type(nameInput, "Iris pallida");
      await user.click(
        screen.getByRole("button", { name: /save field capture/i }),
      );
      await waitFor(() => {
        expect(attachFieldCapturePhoto).toHaveBeenCalledWith(
          "cap-001",
          resizedFrom(photo),
          expect.any(String),
          auth.capability,
          undefined,
          expect.any(AbortSignal),
        );
      });
      expect(takeSharedPhoto()).toBeNull();
    },
  );

  it("submits a PWA capture with photo and GPS, then rotates Idempotency-Key on Capture another", async () => {
    const user = userEvent.setup();
    renderScreen();

    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    expect(screen.getByText(/45\.123456, 7\.654321/)).toBeInTheDocument();
    expect(screen.getByText(/accuracy ±12 m/i)).toBeInTheDocument();

    const fileInput = document.querySelector<HTMLInputElement>(
      'input[type="file"][capture="environment"]',
    );
    if (!fileInput) throw new Error("expected file input");
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "plant.jpg",
      {
        type: "image/jpeg",
      },
    );
    await user.upload(fileInput, photo);
    await user.type(nameInput, "Iris pallida");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    await waitFor(() => {
      expect(screen.getByText(/field capture saved/i)).toBeInTheDocument();
    });

    expect(createFieldCapture).toHaveBeenCalledTimes(1);
    const [payload1, key1] = vi.mocked(createFieldCapture).mock.calls[0];
    expect(payload1.material).toBe("seed_lot");
    expect(payload1.position?.latitude).toBe("45.123456");
    expect(payload1.captured_on.precision).toBe("day");
    expect(key1.length).toBeGreaterThanOrEqual(16);
    expect(attachFieldCapturePhoto).toHaveBeenCalledWith(
      "cap-001",
      resizedFrom(photo),
      expect.any(String),
      auth.capability,
      undefined,
      expect.any(AbortSignal),
    );
    expect(screen.getByRole("link", { name: /open item/i })).toHaveAttribute(
      "href",
      "#/seeds/lot-001",
    );

    // Capture another resets and mints a fresh Idempotency-Key.
    await user.click(screen.getByRole("button", { name: /capture another/i }));
    const nextInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    await user.type(nextInput, "Rosa canina");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );
    await waitFor(() => {
      expect(createFieldCapture).toHaveBeenCalledTimes(2);
    });
    const [, key2] = vi.mocked(createFieldCapture).mock.calls[1];
    expect(key2).not.toBe(key1);
  });

  it("keeps the saved record and lets the user retry photo upload when step 2 fails", async () => {
    const user = userEvent.setup();
    vi.mocked(attachFieldCapturePhoto)
      .mockRejectedValueOnce(new ApiError(503, "storage busy", undefined))
      .mockResolvedValueOnce(photoResponse);

    renderScreen();
    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!fileInput) throw new Error("expected file input");
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "plant.jpg",
      {
        type: "image/jpeg",
      },
    );
    await user.upload(fileInput, photo);
    await user.type(nameInput, "Iris pallida");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    const retryButton = await screen.findByRole("button", {
      name: /retry photo upload/i,
    });
    expect(screen.getByText(/field capture saved/i)).toBeInTheDocument();

    await user.click(retryButton);
    await waitFor(() => {
      expect(
        screen.getByText(/photo attached as the primary photo/i),
      ).toBeInTheDocument();
    });
    expect(attachFieldCapturePhoto).toHaveBeenCalledTimes(2);
  });

  it("shows denied and low-accuracy (>100 m) location notices without blocking save", async () => {
    const user = userEvent.setup();
    vi.mocked(requestCurrentPosition).mockResolvedValueOnce({
      status: "denied",
    });

    renderScreen();
    await screen.findByRole("combobox", { name: /scientific name/i });
    expect(
      screen.getByText(/location permission was denied/i),
    ).toBeInTheDocument();

    vi.mocked(requestCurrentPosition).mockResolvedValueOnce({
      status: "ready",
      fix: { latitude: "45.000000", longitude: "7.000000", accuracyM: 240 },
    });
    await user.click(screen.getByRole("button", { name: /use my position/i }));
    expect(
      await screen.findByText(/low accuracy \(±240 m\)/i),
    ).toBeInTheDocument();
  });

  it("handles 409 idempotency_key_conflict with recent-records link and explicit key rotation", async () => {
    const user = userEvent.setup();
    vi.mocked(createFieldCapture)
      .mockRejectedValueOnce(
        new ApiError(409, "conflict", {
          detail: {
            code: "idempotency_key_conflict",
            message: "Key conflict",
          },
        }),
      )
      .mockResolvedValueOnce(captureResponse);

    renderScreen();
    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    await user.type(nameInput, "Iris pallida");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    expect(
      await screen.findByText(/this capture may already be saved/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /open recent items/i }),
    ).toHaveAttribute("href", "#/seeds");

    const [, firstKey] = vi.mocked(createFieldCapture).mock.calls[0];
    await user.click(
      screen.getByRole("button", { name: /save as a new capture/i }),
    );
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );
    await waitFor(() => {
      expect(createFieldCapture).toHaveBeenCalledTimes(2);
    });
    const [, secondKey] = vi.mocked(createFieldCapture).mock.calls[1];
    expect(secondKey).not.toBe(firstKey);
  });

  it("marks what is missing or refused at its field (FORM-VALIDATION-001)", async () => {
    const user = userEvent.setup();
    vi.mocked(createFieldCapture).mockRejectedValueOnce(
      new ApiError(422, "invalid", {
        detail: [
          {
            type: "string_too_long",
            loc: ["body", "identity", "new", "cultivar_name"],
            msg: "String should have at most 255 characters",
            ctx: { max_length: 255 },
          },
          {
            type: "string_too_long",
            loc: ["body", "position", "site_name"],
            msg: "String should have at most 255 characters",
            ctx: { max_length: 100 },
          },
        ],
      }),
    );
    renderScreen();
    const save = await screen.findByRole("button", {
      name: /save field capture/i,
    });
    await user.click(screen.getByRole("button", { name: /edit coordinates/i }));
    await user.clear(screen.getByLabelText(/^Longitude/));
    await user.click(
      screen.getByRole("button", { name: /hide coordinate editor/i }),
    );
    await user.click(save);
    await expectInvalidField(
      screen.getByRole("combobox", { name: /scientific name/i }),
      "Enter a scientific name.",
    );
    // The half-entered position opens its editor again.
    await expectInvalidField(
      screen.getByLabelText(/^Longitude/),
      /Enter both latitude/,
      { focused: false },
    );
    expect(createFieldCapture).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/^Longitude/), "7.5");
    await user.type(
      screen.getByRole("combobox", { name: /scientific name/i }),
      "Iris pallida",
    );
    await user.click(save);
    await expectInvalidField(
      screen.getByLabelText("Cultivar"),
      "Use at most 255 characters.",
    );
    await expectInvalidField(
      screen.getByLabelText(/site name/i),
      "Use at most 100 characters.",
      { focused: false },
    );
  });

  it.each([
    [
      410,
      "capture_record_gone",
      /saved item was deleted before the photo arrived/i,
    ],
    [409, "capture_photo_conflict", /different photo is already attached/i],
  ])(
    "shows specific non-retryable message for photo %i %s",
    async (status, code, pattern) => {
      const user = userEvent.setup();
      vi.mocked(attachFieldCapturePhoto).mockRejectedValueOnce(
        new ApiError(status, code, {
          detail: { code, message: "error" },
        }),
      );

      renderScreen();
      const nameInput = await screen.findByRole("combobox", {
        name: /scientific name/i,
      });
      const fileInput =
        document.querySelector<HTMLInputElement>('input[type="file"]');
      if (!fileInput) throw new Error("expected file input");
      const photo = new File(
        [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
        "plant.jpg",
        { type: "image/jpeg" },
      );
      await user.upload(fileInput, photo);
      await user.type(nameInput, "Iris pallida");
      await user.click(
        screen.getByRole("button", { name: /save field capture/i }),
      );

      expect(await screen.findByText(pattern)).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /retry photo upload/i }),
      ).toBeNull();
    },
  );

  it("persists capturedOn in sessionStorage draft", async () => {
    const userId =
      auth.state.status === "authenticated" ? auth.state.session.user_id : "";
    window.sessionStorage.setItem(
      `florabase:field-capture-draft:v2:${window.location.origin}\n${userId}`,
      JSON.stringify({
        idempotencyKey: "persisted-key-0123456789",
        capturedOn: { precision: "day", year: 2025, month: 4, day: 18 },
        name: "Salvia pratensis",
      }),
    );

    const user = userEvent.setup();
    renderScreen();
    await screen.findByRole("combobox", { name: /scientific name/i });
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    await waitFor(() => {
      expect(createFieldCapture).toHaveBeenCalledTimes(1);
    });
    const [payload, key] = vi.mocked(createFieldCapture).mock.calls[0];
    expect(key).toBe("persisted-key-0123456789");
    expect(payload.captured_on).toEqual({
      precision: "day",
      year: 2025,
      month: 4,
      day: 18,
    });
  });

  it("strips camera=1 via replaceState, shows focused full-width Take photo first without auto-clicking, and opens camera on one tap", async () => {
    const user = userEvent.setup();
    const inputClickSpy = vi.spyOn(HTMLInputElement.prototype, "click");
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    window.history.replaceState(null, "", "#/field-capture?camera=1");
    replaceStateSpy.mockClear();

    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen cameraPrompt />
      </AuthContext.Provider>,
    );

    const takePhotoButton = await screen.findByRole("button", {
      name: /^take photo$/i,
    });
    expect(takePhotoButton).toHaveClass("field-capture-photo-cta");
    expect(takePhotoButton).toHaveFocus();
    expect(inputClickSpy).not.toHaveBeenCalled();
    expect(replaceStateSpy).toHaveBeenCalledWith(null, "", "#/field-capture");
    expect(window.location.hash).toBe("#/field-capture");

    await screen.findByRole("combobox", { name: /scientific name/i });
    const allButtons = screen.getAllByRole("button");
    expect(allButtons[0]).toBe(takePhotoButton);

    await user.click(takePhotoButton);
    expect(inputClickSpy).toHaveBeenCalledTimes(1);

    // Selecting a photo dismisses the shortcut CTA.
    const fileInput = document.querySelector<HTMLInputElement>(
      'input[type="file"][capture="environment"]',
    );
    if (!fileInput) throw new Error("expected file input");
    await user.upload(
      fileInput,
      new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], "plant.jpg", {
        type: "image/jpeg",
      }),
    );
    expect(screen.queryByRole("button", { name: /^take photo$/i })).toBeNull();

    // Remounting (e.g. reload or Back to the replaced hash) does not re-show the shortcut CTA.
    cleanup();
    renderScreen();
    await screen.findByRole("combobox", { name: /scientific name/i });
    expect(screen.queryByRole("button", { name: /^take photo$/i })).toBeNull();
  });

  it("strips camera=1 from the hash even when opened directly or when references fail", async () => {
    window.history.replaceState(null, "", "#/field-capture?camera=1&keep=yes");
    vi.mocked(listBotanicalIdentities).mockRejectedValueOnce(
      new Error("offline"),
    );

    renderScreen();

    expect(
      await screen.findByText(/offline — type any scientific name/i),
    ).toBeInTheDocument();
    expect(window.location.hash).toBe("#/field-capture?keep=yes");
  });

  it("Save for later is disabled with neither photo nor position, and works with photo only or position only without species", async () => {
    const user = userEvent.setup();
    vi.mocked(requestCurrentPosition).mockResolvedValueOnce({
      status: "unavailable",
    });

    renderScreen();
    await screen.findByRole("combobox", { name: /scientific name/i });

    const draftsLink = screen.getByRole("link", { name: /to complete/i });
    expect(draftsLink).toHaveAttribute("href", "#/field-capture/drafts");

    const saveLater = screen.getByRole("button", { name: /save for later/i });
    expect(saveLater).toBeDisabled();

    // Photo only (no coordinates, no species) enables Save for later.
    const fileInput = document.querySelector<HTMLInputElement>(
      'input[type="file"][capture="environment"]',
    );
    if (!fileInput) throw new Error("expected file input");
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "field.jpg",
      { type: "image/jpeg" },
    );
    await user.upload(fileInput, photo);
    expect(saveLater).toBeEnabled();

    await user.click(saveLater);
    expect(
      await screen.findByText(
        /saved\. complete it later from field capture → to complete\./i,
      ),
    ).toBeInTheDocument();
    expect(createFieldCaptureDraft).toHaveBeenCalledTimes(1);
    expect(uploadFieldCaptureDraftPhoto).toHaveBeenCalledWith(
      "draft-001",
      resizedFrom(photo),
      expect.any(String),
      auth.capability,
      expect.any(AbortSignal),
    );

    // Capture another without photo, then acquire position only -> Save for later enabled.
    vi.mocked(requestCurrentPosition).mockResolvedValueOnce({
      status: "ready",
      fix: { latitude: "46.000000", longitude: "8.000000", accuracyM: 9 },
    });
    await user.click(screen.getByRole("button", { name: /capture another/i }));
    const saveLater2 = await screen.findByRole("button", {
      name: /save for later/i,
    });
    await waitFor(() => {
      expect(saveLater2).toBeEnabled();
    });
    await user.click(saveLater2);
    await waitFor(() => {
      expect(createFieldCaptureDraft).toHaveBeenCalledTimes(2);
    });
    expect(uploadFieldCaptureDraftPhoto).toHaveBeenCalledTimes(1);
  });

  it("prefills from draftId and submits via completeFieldCaptureDraftAsNew", async () => {
    const user = userEvent.setup();
    vi.mocked(getFieldCaptureDraft).mockResolvedValueOnce({
      id: "draft-123",
      status: "open",
      captured_on: { precision: "day", year: 2026, month: 6, day: 10 },
      latitude: "45.222222",
      longitude: "7.333333",
      coordinate_accuracy_m: "15.000",
      notes: "Alpine scree",
      photo_attachment_id: "att-draft-1",
      thumbnail_url: "/api/v1/media-assets/a1/thumbnail",
      content_url: "/api/v1/attachments/att-draft-1/content",
      completed_record_kind: null,
      completed_record_id: null,
      replayed: false,
      created_at: "2026-06-10T10:00:00Z",
      updated_at: "2026-06-10T10:00:00Z",
    });

    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen draftId="draft-123" />
      </AuthContext.Provider>,
    );

    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    expect(screen.getByText(/45\.222222, 7\.333333/)).toBeInTheDocument();
    expect(screen.getByAltText(/saved draft photo/i)).toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(
      screen.queryByRole("button", { name: /save for later/i }),
    ).toBeNull();

    await user.type(nameInput, "Saxifraga oppositifolia");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    await waitFor(() => {
      expect(completeFieldCaptureDraftAsNew).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(completeFieldCaptureDraftAsNew).mock.calls[0][0]).toBe(
      "draft-123",
    );
    expect(attachFieldCapturePhoto).not.toHaveBeenCalled();
    expect(await screen.findByText(/field capture saved/i)).toBeInTheDocument();
  });

  it("uploads a newly taken photo when completing a position-only draft without a photo", async () => {
    const user = userEvent.setup();
    vi.mocked(getFieldCaptureDraft).mockResolvedValueOnce({
      id: "draft-pos-only",
      status: "open",
      captured_on: { precision: "day", year: 2026, month: 6, day: 11 },
      latitude: "45.333333",
      longitude: "7.444444",
      coordinate_accuracy_m: "10.000",
      notes: "Position only draft",
      photo_attachment_id: null,
      thumbnail_url: null,
      content_url: null,
      completed_record_kind: null,
      completed_record_id: null,
      replayed: false,
      created_at: "2026-06-11T10:00:00Z",
      updated_at: "2026-06-11T10:00:00Z",
    });

    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen draftId="draft-pos-only" />
      </AuthContext.Provider>,
    );

    const nameInput = await screen.findByRole("combobox", {
      name: /scientific name/i,
    });
    const fileInput = document.querySelector<HTMLInputElement>(
      'input[type="file"][capture="environment"]',
    );
    if (!fileInput) throw new Error("expected file input for photo-less draft");
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "new-photo.jpg",
      { type: "image/jpeg" },
    );
    await user.upload(fileInput, photo);
    await user.type(nameInput, "Gentiana verna");
    await user.click(
      screen.getByRole("button", { name: /save field capture/i }),
    );

    await waitFor(() => {
      expect(completeFieldCaptureDraftAsNew).toHaveBeenCalledTimes(1);
    });
    expect(attachFieldCapturePhoto).toHaveBeenCalledWith(
      captureResponse.capture_id,
      resizedFrom(photo),
      expect.any(String),
      auth.capability,
      undefined,
      expect.any(AbortSignal),
    );
    expect(
      await screen.findByText(/photo attached as the primary photo/i),
    ).toBeInTheDocument();
  });

  it("stays isolated from native mobile modules (web bundle isolation)", () => {
    const dir = path.resolve("src/field-capture");
    const files = readdirSync(dir).filter(
      (name) => /\.tsx?$/.test(name) && !name.includes(".test."),
    );
    for (const file of files) {
      const content = readFileSync(path.join(dir, file), "utf8");
      expect(content).not.toMatch(/from\s+["']@capacitor\//);
      expect(content).not.toMatch(/import\(\s*["']@capacitor\//);
      expect(content).not.toMatch(
        /from\s+["']\.\.\/mobile\/(?!(?:runtime|capabilities)["'])/,
      );
    }
  });
});
