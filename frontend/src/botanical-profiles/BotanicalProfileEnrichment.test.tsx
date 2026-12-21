import { cleanup, screen, waitFor } from "@testing-library/react";
import { expectInvalidField } from "../components/form/formTestHelpers";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { renderWithTestAuth } from "../test/auth";
import { BotanicalProfilePanel } from "./BotanicalProfilePanel";
import type {
  BotanicalProfileResponse,
  WcvpProfileEnrichmentResponse,
} from "./api";

const IDENTITY_ID = "019a0000-0000-7000-8000-000000000001";
const APP_ID = "019a0000-0000-7000-8000-000000000002";
const LINK_VERSION = "019a0000-0000-7000-8000-000000000003";
const CHECKSUM = "d".repeat(64);
const TEXT_HASH = "a".repeat(64);
const PROPOSED_HASH = "b".repeat(64);

function makeEnrichment(
  overrides: Partial<WcvpProfileEnrichmentResponse> = {},
): WcvpProfileEnrichmentResponse {
  return {
    available: true,
    preparing: false,
    linked: true,
    link_version: LINK_VERSION,
    link_stale: false,
    message: null,
    source: {
      provider: "wcvp",
      version: "16",
      checksum: CHECKSUM,
      retrieved_at: "2026-12-05T10:00:00Z",
      licence_label: "CC BY 3.0",
      licence_url: "https://creativecommons.org/licenses/by/3.0/",
      attribution_text:
        "Govaerts R (ed.). 2026. WCVP: World Checklist of Vascular Plants.",
      source_url:
        "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1",
    },
    resolved_taxon: {
      external_id: "2616153",
      name: "Acer palmatum",
      powo_id: "927504-1",
      resolved_via_synonym: false,
    },
    traits: {
      lifeform_description: "tree",
      climate_description: "temperate",
    },
    origin_distribution: {
      status: "available",
      current_value: null,
      current_value_hash: null,
      proposed_value: "SW. Korea, C. & S. Japan",
      proposed_value_hash: PROPOSED_HASH,
      action_required: "apply",
    },
    ...overrides,
  };
}

function makeProfile(
  overrides: Partial<BotanicalProfileResponse> = {},
): BotanicalProfileResponse {
  return {
    botanical_identity_id: IDENTITY_ID,
    description: null,
    origin_distribution: "SW. Korea, C. & S. Japan",
    cultivation: null,
    uses: null,
    warnings: null,
    attributions: {
      origin_distribution: {
        field: "origin_distribution",
        application_id: APP_ID,
        provider: "wcvp",
        source_record_id: "2616153",
        source_version: "16",
        source_checksum: CHECKSUM,
        licence_label: "CC BY 3.0",
        licence_url: "https://creativecommons.org/licenses/by/3.0/",
        attribution_text: "Govaerts R (ed.). 2026. WCVP.",
        source_url:
          "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1",
        language: null,
        applied_at: "2026-12-05T10:00:00Z",
        modified: false,
      },
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

describe("BotanicalProfilePanel WCVP enrichment & field attribution", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders attribution source line (including modified) and display-only reference traits", async () => {
    const baseAttr = makeProfile().attributions?.origin_distribution;
    expect(baseAttr).toBeDefined();
    const profile = makeProfile({
      attributions: baseAttr
        ? { origin_distribution: { ...baseAttr, modified: true } }
        : {},
    });
    const enrichment = makeEnrichment({
      origin_distribution: {
        status: "available",
        current_value: "SW. Korea, C. & S. Japan (notes)",
        current_value_hash: TEXT_HASH,
        proposed_value: "SW. Korea, C. & S. Japan",
        proposed_value_hash: PROPOSED_HASH,
        action_required: "replace",
      },
    });

    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
      />,
      {
        fetchHandler: (input) => {
          const url = urlOf(input);
          if (url.endsWith("/profile/enrichment/wcvp")) {
            return Promise.resolve(jsonResponse(enrichment));
          }
          if (url.endsWith("/profile")) {
            return Promise.resolve(jsonResponse(profile));
          }
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );

    expect(
      await screen.findByText("SW. Korea, C. & S. Japan"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Kew WCVP v16" })).toHaveLength(
      2,
    );
    expect(screen.getAllByRole("link", { name: "CC BY 3.0" })).toHaveLength(2);
    expect(screen.getByText("modified")).toBeInTheDocument();
    expect(screen.getByText("Reference traits")).toBeInTheDocument();
    expect(screen.getByText("tree")).toBeInTheDocument();
    expect(screen.getByText("temperate")).toBeInTheDocument();
  });

  it("applies empty origin_distribution via TaskDialog and updates attribution", async () => {
    const user = userEvent.setup();
    let applied = false;

    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
      />,
      {
        fetchHandler: (input, init) => {
          const url = urlOf(input);
          if (url.endsWith("/profile/enrichment/wcvp")) {
            return Promise.resolve(
              jsonResponse(
                applied
                  ? makeEnrichment({
                      origin_distribution: {
                        status: "unchanged",
                        current_value: "SW. Korea, C. & S. Japan",
                        current_value_hash: PROPOSED_HASH,
                        proposed_value: "SW. Korea, C. & S. Japan",
                        proposed_value_hash: PROPOSED_HASH,
                        action_required: null,
                      },
                    })
                  : makeEnrichment(),
              ),
            );
          }
          if (
            url.endsWith("/profile/enrichment/apply") &&
            init?.method === "POST"
          ) {
            applied = true;
            const body = JSON.parse(
              typeof init.body === "string" ? init.body : "{}",
            ) as Record<string, unknown>;
            expect(body).toMatchObject({
              field: "origin_distribution",
              provider: "wcvp",
              action: "apply",
              expected_current_hash: null,
              expected_link_version: LINK_VERSION,
              expected_source_record_id: "2616153",
              expected_source_checksum: CHECKSUM,
            });
            return Promise.resolve(
              jsonResponse({
                profile: makeProfile(),
                application: {
                  id: APP_ID,
                  botanical_identity_id: IDENTITY_ID,
                  field: "origin_distribution",
                  provider: "wcvp",
                  source_record_id: "2616153",
                  source_version: "16",
                  source_checksum: CHECKSUM,
                  retrieved_at: "2026-12-05T10:00:00Z",
                  applied_at: "2026-12-05T10:01:00Z",
                  applied_value_hash: PROPOSED_HASH,
                  previous_value_hash: null,
                  action: "apply",
                  licence_label: "CC BY 3.0",
                  licence_url: "https://creativecommons.org/licenses/by/3.0/",
                  attribution_text: "Govaerts R (ed.). 2026. WCVP.",
                  source_url:
                    "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1",
                  language: null,
                },
              }),
            );
          }
          if (url.endsWith("/profile")) {
            return Promise.resolve(
              jsonResponse(
                { detail: { code: "botanical_profile_not_found" } },
                404,
              ),
            );
          }
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );

    const trigger = await screen.findByRole("button", {
      name: "Propose origin from WCVP",
    });
    await user.click(trigger);

    expect(
      screen.getByRole("dialog", {
        name: "Origin & distribution from Kew WCVP",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("SW. Korea, C. & S. Japan")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", {
          name: "Origin & distribution from Kew WCVP",
        }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByText("Origin & distribution updated from Kew WCVP."),
    ).toBeInTheDocument();
    expect(screen.getByText("SW. Korea, C. & S. Japan")).toBeInTheDocument();
  });

  it("shows Current vs Proposed Replace dialog and handles 409 stale reload", async () => {
    const user = userEvent.setup();
    let reloadCount = 0;

    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
      />,
      {
        fetchHandler: (input, init) => {
          const url = urlOf(input);
          if (url.endsWith("/profile/enrichment/wcvp")) {
            reloadCount += 1;
            return Promise.resolve(
              jsonResponse(
                makeEnrichment({
                  origin_distribution: {
                    status: "available",
                    current_value: "My existing distribution note",
                    current_value_hash: TEXT_HASH,
                    proposed_value: "SW. Korea, C. & S. Japan",
                    proposed_value_hash: PROPOSED_HASH,
                    action_required: "replace",
                  },
                }),
              ),
            );
          }
          if (
            url.endsWith("/profile/enrichment/apply") &&
            init?.method === "POST"
          ) {
            return Promise.resolve(
              jsonResponse(
                {
                  detail: {
                    code: "profile_enrichment_stale",
                    message: "Stale",
                  },
                },
                409,
              ),
            );
          }
          if (url.endsWith("/profile")) {
            return Promise.resolve(
              jsonResponse(
                makeProfile({
                  origin_distribution: "My existing distribution note",
                  attributions: {},
                }),
              ),
            );
          }
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );

    await user.click(
      await screen.findByRole("button", { name: "Propose origin from WCVP" }),
    );
    expect(screen.getByText("Current")).toBeInTheDocument();
    expect(screen.getByText("Proposed")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(
      await screen.findByText(/changed since you opened this review/i),
    ).toBeInTheDocument();

    const beforeReload = reloadCount;
    await user.click(screen.getByRole("button", { name: "Reload proposal" }));
    await waitFor(() => {
      expect(reloadCount).toBeGreaterThan(beforeReload);
    });

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps traits visible while hiding Apply in demo read-only", async () => {
    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
      />,
      {
        session: { demo_readonly: true },
        fetchHandler: (input) => {
          const url = urlOf(input);
          if (url.endsWith("/profile/enrichment/wcvp")) {
            return Promise.resolve(jsonResponse(makeEnrichment()));
          }
          if (url.endsWith("/profile")) {
            return Promise.resolve(jsonResponse(makeProfile()));
          }
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );

    expect(await screen.findByText("Reference traits")).toBeInTheDocument();
    expect(screen.getByText("tree")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Propose origin from WCVP" }),
    ).not.toBeInTheDocument();
  });

  it("edits every text on one page and names the refused one (FORM-VALIDATION-001)", async () => {
    const user = userEvent.setup();
    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
        startEditing
      />,
      {
        fetchHandler: (input, init) => {
          const url = urlOf(input);
          if (url.endsWith("/profile") && init?.method === "PUT")
            return Promise.resolve(
              jsonResponse(
                {
                  detail: {
                    code: "profile_attribution_verbatim_clear",
                    field: "uses",
                    message: "The text is unchanged",
                  },
                },
                422,
              ),
            );
          if (url.endsWith("/profile"))
            return Promise.resolve(jsonResponse(makeProfile()));
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );
    await screen.findByLabelText("Description");
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    for (const label of ["Origin & distribution", "Cultivation", "Warnings"])
      expect(screen.getByLabelText(label)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await expectInvalidField(
      screen.getByLabelText("Uses"),
      "Edit or rewrite the text before removing its source attribution.",
    );
  });

  it("supports Replace with my own text in the profile editor", async () => {
    const user = userEvent.setup();
    let capturedBody: Record<string, unknown> | null = null;

    await renderWithTestAuth(
      <BotanicalProfilePanel
        identityId={IDENTITY_ID}
        includeNativeRange={false}
        startEditing
      />,
      {
        fetchHandler: (input, init) => {
          const url = urlOf(input);
          if (url.endsWith("/profile/enrichment/wcvp")) {
            return Promise.resolve(
              jsonResponse(
                makeEnrichment({
                  available: false,
                  linked: false,
                  traits: null,
                  origin_distribution: null,
                  source: null,
                  resolved_taxon: null,
                }),
              ),
            );
          }
          if (url.endsWith("/profile") && init?.method === "PUT") {
            capturedBody = JSON.parse(
              typeof init.body === "string" ? init.body : "{}",
            ) as Record<string, unknown>;
            return Promise.resolve(
              jsonResponse(
                makeProfile({
                  origin_distribution: "Handwritten range notes",
                  attributions: {},
                }),
              ),
            );
          }
          if (url.endsWith("/profile")) {
            return Promise.resolve(jsonResponse(makeProfile()));
          }
          return Promise.resolve(jsonResponse({}, 404));
        },
      },
    );

    const replaceBtn = await screen.findByRole("button", {
      name: "Replace with my own text",
    });
    await user.click(replaceBtn);

    const textarea = screen.getByLabelText("Origin & distribution");
    expect(textarea).toHaveValue("");
    await user.type(textarea, "Handwritten range notes");
    await user.click(screen.getByRole("button", { name: "Save profile" }));

    await waitFor(() => {
      expect(capturedBody).not.toBeNull();
    });
    expect(capturedBody).toMatchObject({
      origin_distribution: "Handwritten range notes",
      clear_attribution_fields: ["origin_distribution"],
    });
  });
});
