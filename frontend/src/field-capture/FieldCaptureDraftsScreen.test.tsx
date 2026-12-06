import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { listTargets } from "../media/api";
import { acquireTestAuth } from "../test/auth";
import {
  attachFieldCaptureDraft,
  discardFieldCaptureDraft,
  listFieldCaptureDrafts,
  scannedRouteToDraftAttachTarget,
  type FieldCaptureDraftResponse,
} from "./api";
import { FieldCaptureDraftsScreen } from "./FieldCaptureDraftsScreen";

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  listFieldCaptureDrafts: vi.fn(),
  attachFieldCaptureDraft: vi.fn(),
  discardFieldCaptureDraft: vi.fn(),
}));

vi.mock("../media/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../media/api")>()),
  listTargets: vi.fn(),
}));

let auth: AuthContextValue;

const draftWithPhoto: FieldCaptureDraftResponse = {
  id: "draft-photo-1",
  status: "open",
  captured_on: { precision: "day", year: 2026, month: 12, day: 5 },
  latitude: "45.500000",
  longitude: "7.500000",
  coordinate_accuracy_m: "12.000",
  notes: "West slope specimen",
  photo_attachment_id: "att-1",
  thumbnail_url: "/api/v1/media-assets/asset-1/thumbnail",
  content_url: "/api/v1/attachments/att-1/content",
  completed_record_kind: null,
  completed_record_id: null,
  replayed: false,
  created_at: "2026-12-05T10:00:00Z",
  updated_at: "2026-12-05T10:00:00Z",
};

const draftWithoutPhoto: FieldCaptureDraftResponse = {
  id: "draft-coords-only",
  status: "open",
  captured_on: { precision: "day", year: 2026, month: 12, day: 4 },
  latitude: null,
  longitude: null,
  coordinate_accuracy_m: null,
  notes: "Coordinates only test",
  photo_attachment_id: null,
  thumbnail_url: null,
  content_url: null,
  completed_record_kind: null,
  completed_record_id: null,
  replayed: false,
  created_at: "2026-12-04T10:00:00Z",
  updated_at: "2026-12-04T10:00:00Z",
};

function renderDrafts() {
  return render(
    <AuthContext.Provider value={auth}>
      <FieldCaptureDraftsScreen />
    </AuthContext.Provider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
  vi.mocked(listFieldCaptureDrafts).mockResolvedValue({
    items: [draftWithPhoto, draftWithoutPhoto],
    total: 2,
  });
  vi.mocked(listTargets).mockResolvedValue({
    items: [{ id: "plant-42", label: "Iris pallida · Bed 3" }],
    total: 1,
    limit: 20,
    offset: 0,
  });
  vi.mocked(attachFieldCaptureDraft).mockResolvedValue({
    draft_id: draftWithPhoto.id,
    status: "completed",
    target_type: "plant",
    target_id: "plant-42",
    is_primary: true,
    photo: {
      id: "photo-1",
      kind: "local",
      attachment_id: "att-1",
      media_asset_id: "asset-1",
      display_order: 0,
      original_filename: "field.jpg",
      media_type: "image/jpeg",
      caption: null,
      attribution: null,
      deletion_pending: false,
      content_url: "/api/v1/attachments/att-1/content",
      created_at: "2026-12-05T10:00:00Z",
      updated_at: "2026-12-05T10:00:00Z",
    },
  });
  vi.mocked(discardFieldCaptureDraft).mockResolvedValue({
    ...draftWithoutPhoto,
    status: "discarded",
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("To complete lists drafts cleanly for desktop and supports Create new item, Attach, and Discard", async () => {
  const user = userEvent.setup();
  const { container } = renderDrafts();

  expect(await screen.findByText(/west slope specimen/i)).toBeInTheDocument();
  expect(container.querySelector(".field-capture-page--wide")).not.toBeNull();
  expect(screen.getByText("2026-12-05")).toBeInTheDocument();
  expect(screen.getByText("45.500000, 7.500000 (±12 m)")).toBeInTheDocument();
  expect(
    screen.getByAltText(/saved field capture draft from 2026-12-05/i),
  ).toHaveAttribute("src", "/api/v1/media-assets/asset-1/thumbnail");

  // Create new item navigates to prefilled capture screen.
  const createLinks = screen.getAllByRole("link", { name: /create new item/i });
  expect(createLinks[0]).toHaveAttribute(
    "href",
    "#/field-capture?draft=draft-photo-1",
  );

  // Attach is disabled on draft without photo and enabled on draft with photo.
  const attachButtons = screen.getAllByRole("button", {
    name: /attach to existing record/i,
  });
  expect(attachButtons[0]).toBeEnabled();
  expect(attachButtons[1]).toBeDisabled();

  // Attach workflow via record search.
  await user.click(attachButtons[0]);
  expect(await screen.findByText(/iris pallida · bed 3/i)).toBeInTheDocument();
  await user.click(screen.getByText(/iris pallida · bed 3/i));
  await user.click(screen.getByRole("button", { name: /^attach photo$/i }));

  await waitFor(() => {
    expect(attachFieldCaptureDraft).toHaveBeenCalledWith(
      "draft-photo-1",
      { target_type: "plant", target_id: "plant-42" },
      expect.any(String),
      auth.capability,
    );
  });
  expect(
    await screen.findByText(/photo attached to the selected record/i),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /open record/i })).toHaveAttribute(
    "href",
    "#/plants/plant-42",
  );
  expect(screen.queryByText(/west slope specimen/i)).toBeNull();

  // Discard with confirmation removes remaining draft.
  await user.click(screen.getByRole("button", { name: /^discard$/i }));
  expect(
    await screen.findByText(/discard this saved capture\?/i),
  ).toBeInTheDocument();
  const confirmButtons = screen.getAllByRole("button", { name: /^discard$/i });
  await user.click(confirmButtons[confirmButtons.length - 1]);

  await waitFor(() => {
    expect(discardFieldCaptureDraft).toHaveBeenCalledWith(
      "draft-coords-only",
      expect.any(String),
      auth.capability,
    );
  });
  expect(
    await screen.findByText(/no field captures waiting to be completed/i),
  ).toBeInTheDocument();
});

test("scannedRouteToDraftAttachTarget maps supported scanned routes", () => {
  const id = "0190d2a8-0000-7000-8000-000000000002";
  expect(scannedRouteToDraftAttachTarget(`#/plants/${id}`)).toEqual({
    targetType: "plant",
    targetId: id,
    label: `#/plants/${id}`,
  });
  expect(scannedRouteToDraftAttachTarget(`#/plant-groups/${id}`)).toEqual({
    targetType: "plant_group",
    targetId: id,
    label: `#/plant-groups/${id}`,
  });
  expect(scannedRouteToDraftAttachTarget(`#/seeds/${id}`)).toEqual({
    targetType: "seed_lot",
    targetId: id,
    label: `#/seeds/${id}`,
  });
  expect(
    scannedRouteToDraftAttachTarget(`#/harvests/${id}?inventory=${id}`),
  ).toEqual({
    targetType: "harvest",
    targetId: id,
    label: `#/harvests/${id}?inventory=${id}`,
  });
  expect(scannedRouteToDraftAttachTarget("#/dashboard")).toBeNull();
});

test("attach 409 draft_not_open shows already-completed notice and refreshes the list", async () => {
  const user = userEvent.setup();
  vi.mocked(listFieldCaptureDrafts)
    .mockResolvedValueOnce({ items: [draftWithPhoto], total: 1 })
    .mockResolvedValueOnce({ items: [], total: 0 });
  vi.mocked(attachFieldCaptureDraft).mockRejectedValueOnce(
    new ApiError(409, "conflict", {
      detail: { code: "draft_not_open", message: "Already completed" },
    }),
  );

  renderDrafts();
  await screen.findByText(/west slope specimen/i);
  await user.click(
    screen.getByRole("button", { name: /attach to existing record/i }),
  );
  await user.click(await screen.findByText(/iris pallida · bed 3/i));
  await user.click(screen.getByRole("button", { name: /^attach photo$/i }));

  expect(
    await screen.findByText(/this draft was already completed/i),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(listFieldCaptureDrafts).toHaveBeenCalledTimes(2);
  });
  expect(
    await screen.findByText(/no field captures waiting to be completed/i),
  ).toBeInTheDocument();
});
