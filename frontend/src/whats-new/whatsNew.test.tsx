import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import packageJson from "../../package.json";
import { NativeUpdateBanner } from "../mobile/NativeUpdateBanner";
import { SERVER_URL_PREFERENCE_KEY } from "../mobile/preferences";
import { UpdateNotice } from "../pwa/UpdateNotice";
import { AboutScreen } from "../settings/AboutScreen";
import { clearWhatsNewBlockers, setWhatsNewBlocker } from "./deferral";
import {
  validateShippedReleases,
  WHATS_NEW_RELEASES,
  type WhatsNewRelease,
} from "./releases";
import {
  evaluateWhatsNew,
  resolveWhatsNewVersion,
  selectWhatsNewReleases,
  WHATS_NEW_BASELINE_VERSION,
} from "./state";
import {
  createWhatsNewStore,
  WHATS_NEW_ENABLED_KEY,
  WHATS_NEW_LAST_SEEN_KEY,
  type WhatsNewStore,
} from "./storage";
import { WhatsNewLayer } from "./WhatsNewLayer";

const SAMPLE_RELEASES: readonly WhatsNewRelease[] = [
  {
    version: "0.1.0-beta.12",
    date: "2026-12-05",
    highlights: [{ title: "Beta 12 highlight", body: "Earlier release note." }],
  },
  {
    version: "0.1.0-beta.13",
    date: "2026-12-07",
    highlights: [
      { title: "Field capture offline queue", body: "Syncs when back online." },
    ],
  },
  {
    version: "0.1.0-beta.14",
    date: "2026-12-10",
    highlights: [
      { title: "What's new popup", body: "See highlights after updating." },
      { title: "Common names", body: "Search plants by common names." },
    ],
  },
  {
    version: "0.1.0-rc.1",
    date: "2026-12-20",
    highlights: [{ title: "RC1 milestone", body: "Release candidate ready." }],
  },
  {
    version: "0.1.0",
    date: "2027-01-05",
    highlights: [{ title: "Florabase 0.1.0", body: "First stable release." }],
  },
];

function createMemoryStore(initial?: {
  lastSeenVersion?: string | null;
  enabled?: boolean;
  priorDeviceUse?: boolean;
}): WhatsNewStore & {
  lastSeenVersion: string | null;
  enabled: boolean;
} {
  const state = {
    lastSeenVersion: initial?.lastSeenVersion ?? null,
    enabled: initial?.enabled ?? true,
    getLastSeenVersion() {
      return Promise.resolve(state.lastSeenVersion);
    },
    setLastSeenVersion(version: string) {
      state.lastSeenVersion = version;
      return Promise.resolve();
    },
    getEnabled() {
      return Promise.resolve(state.enabled);
    },
    setEnabled(enabled: boolean) {
      state.enabled = enabled;
      return Promise.resolve();
    },
    hasPriorDeviceUse() {
      return Promise.resolve(initial?.priorDeviceUse ?? false);
    },
  };
  return state;
}

describe("WHATS-NEW-001 state machine", () => {
  it("silently seeds lastSeenVersion on fresh install and never shows", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.14",
      lastSeenVersion: null,
      enabled: true,
      demoReadOnly: false,
      deferred: false,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({ action: "seed", version: "0.1.0-beta.14" });
  });

  it("shows highlights on a single-version upgrade", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.14",
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
      demoReadOnly: false,
      deferred: false,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({
      action: "show",
      releases: [SAMPLE_RELEASES[2]],
      extraCount: 0,
      targetVersion: "0.1.0-beta.14",
    });
  });

  it("groups multi-version upgrades newest-first and caps inline display at 3", () => {
    const selected = selectWhatsNewReleases(
      SAMPLE_RELEASES,
      "0.1.0-beta.11",
      "0.1.0",
    );
    expect(selected.releases.map((r) => r.version)).toEqual([
      "0.1.0",
      "0.1.0-rc.1",
      "0.1.0-beta.14",
    ]);
    expect(selected.extraCount).toBe(2);
  });

  it("advances silently when no release entry exists for the upgraded version", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.15",
      lastSeenVersion: "0.1.0-beta.14",
      enabled: true,
      demoReadOnly: false,
      deferred: false,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({
      action: "advance_silently",
      version: "0.1.0-beta.15",
    });
  });

  it("suppresses completely in demo read-only mode", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.14",
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
      demoReadOnly: true,
      deferred: false,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({ action: "suppress" });
  });

  it("defers when an update banner or blocking layer is active", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.14",
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
      demoReadOnly: false,
      deferred: true,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({ action: "defer" });
  });

  it("advances silently when the user opted out", () => {
    const decision = evaluateWhatsNew({
      runningVersion: "0.1.0-beta.14",
      lastSeenVersion: "0.1.0-beta.13",
      enabled: false,
      demoReadOnly: false,
      deferred: false,
      releases: SAMPLE_RELEASES,
    });
    expect(decision).toEqual({
      action: "advance_silently",
      version: "0.1.0-beta.14",
    });
  });

  it("uses installed APK version on Android native (never server_version) and bundle version on web", () => {
    expect(
      resolveWhatsNewVersion({
        isNative: true,
        appVersion: "0.1.0-beta.14",
        bundleVersion: "9.9.9",
      }),
    ).toBe("0.1.0-beta.14");

    expect(
      resolveWhatsNewVersion({
        isNative: false,
        appVersion: "0.1.0-beta.14",
        bundleVersion: "0.1.0-rc.1",
      }),
    ).toBe("0.1.0-rc.1");
  });
});

describe("WHATS-NEW-001 storage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("uses Capacitor Preferences when available on Android native", async () => {
    const prefs = new Map<string, string>();
    const fakeGlobal = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          Preferences: {
            get: ({ key }: { key: string }) =>
              Promise.resolve({ value: prefs.get(key) ?? null }),
            set: ({ key, value }: { key: string; value: string }) => {
              prefs.set(key, value);
              return Promise.resolve();
            },
            remove: ({ key }: { key: string }) => {
              prefs.delete(key);
              return Promise.resolve();
            },
          },
        },
      },
    } as unknown as typeof globalThis;

    const store = createWhatsNewStore(fakeGlobal);
    expect(await store.getLastSeenVersion()).toBeNull();
    expect(await store.getEnabled()).toBe(true);

    await store.setLastSeenVersion("0.1.0-beta.14");
    await store.setEnabled(false);

    expect(prefs.get(WHATS_NEW_LAST_SEEN_KEY)).toBe("0.1.0-beta.14");
    expect(prefs.get(WHATS_NEW_ENABLED_KEY)).toBe("false");
    expect(await store.getLastSeenVersion()).toBe("0.1.0-beta.14");
    expect(await store.getEnabled()).toBe(false);
    expect(window.localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBeNull();
  });

  it("falls back to localStorage on web/PWA", async () => {
    const store = createWhatsNewStore({} as typeof globalThis);
    expect(await store.getLastSeenVersion()).toBeNull();
    expect(await store.getEnabled()).toBe(true);

    await store.setLastSeenVersion("0.1.0-beta.14");
    await store.setEnabled(false);

    expect(window.localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBe(
      "0.1.0-beta.14",
    );
    expect(window.localStorage.getItem(WHATS_NEW_ENABLED_KEY)).toBe("false");
  });
});

describe("WHATS-NEW-001 UI layer, deferral, dismissal & About integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearWhatsNewBlockers();
  });

  afterEach(() => {
    cleanup();
    clearWhatsNewBlockers();
    vi.restoreAllMocks();
  });

  it("seeds silently on fresh install without opening the dialog", async () => {
    const store = createMemoryStore({ lastSeenVersion: null, enabled: true });
    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await waitFor(() => {
      expect(store.lastSeenVersion).toBe("0.1.0-beta.14");
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("renders single-upgrade highlights, keeps <h2> heading, and persists dismissal", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });
    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "What's new in Florabase",
    });
    expect(dialog.querySelector("h1")).toBeNull();
    expect(dialog.querySelector("h2")?.textContent).toBe(
      "What's new in Florabase",
    );
    expect(screen.getByText("v0.1.0-beta.14")).toBeTruthy();
    expect(screen.getByText("What's new popup")).toBeTruthy();
    expect(screen.getByText("Common names")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Got it" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(store.lastSeenVersion).toBe("0.1.0-beta.14");
  });

  it("groups skipped versions newest-first, caps at 3, and shows quiet overflow note", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.11",
      enabled: true,
    });
    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await screen.findByRole("dialog", { name: "What's new in Florabase" });
    const badges = screen.getAllByText(/^v0\./).map((node) => node.textContent);
    expect(badges).toEqual(["v0.1.0", "v0.1.0-rc.1", "v0.1.0-beta.14"]);
    expect(
      screen.getByText("Plus 2 earlier updates — see full release notes."),
    ).toBeTruthy();
  });

  it("does not show in demo read-only mode", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });
    render(
      <WhatsNewLayer
        demoReadOnly={true}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(store.lastSeenVersion).toBe("0.1.0-beta.13");
  });

  it("defers while web UpdateNotice is visible and appears once UpdateNotice is dismissed", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });
    const watch = ({
      onUpdateAvailable,
    }: {
      onUpdateAvailable: () => void;
    }) => {
      onUpdateAvailable();
      return () => undefined;
    };

    render(
      <>
        <UpdateNotice watch={watch} reload={vi.fn()} />
        <WhatsNewLayer
          demoReadOnly={false}
          runningVersion="0.1.0-beta.14"
          releases={SAMPLE_RELEASES}
          store={store}
        />
      </>,
    );

    await screen.findByRole("button", { name: "Later" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Later" }));

    await screen.findByRole("dialog", { name: "What's new in Florabase" });
  });

  it("defers while NativeUpdateBanner is visible", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });

    render(
      <>
        <NativeUpdateBanner
          serverVersion="0.1.0-rc.1"
          appVersion="0.1.0-beta.14"
        />
        <WhatsNewLayer
          demoReadOnly={false}
          runningVersion="0.1.0-beta.14"
          releases={SAMPLE_RELEASES}
          store={store}
        />
      </>,
    );

    await screen.findByRole("button", { name: "Later" });
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await screen.findByRole("dialog", { name: "What's new in Florabase" });
  });

  it("defers while share/scan blocker is active", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });
    setWhatsNewBlocker("native-share-layer", true);

    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).toBeNull();

    setWhatsNewBlocker("native-share-layer", false);
    await screen.findByRole("dialog", { name: "What's new in Florabase" });
  });

  it("persists opt-out toggle from the dialog", async () => {
    const store = createMemoryStore({
      lastSeenVersion: "0.1.0-beta.13",
      enabled: true,
    });
    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await screen.findByRole("dialog", { name: "What's new in Florabase" });
    const checkbox = screen.getByRole("checkbox", {
      name: /Don't show after future updates/,
    });
    fireEvent.click(checkbox);
    expect(store.enabled).toBe(false);
  });

  it("exposes toggle and 'View what's new' button in Settings -> About", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(null, { status: 404 }),
    );
    render(<AboutScreen />);

    const toggle = screen.getByRole("checkbox", {
      name: /Show "What's new" after updates/,
    });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(window.localStorage.getItem(WHATS_NEW_ENABLED_KEY)).toBe("false");
    });

    fireEvent.click(screen.getByRole("button", { name: "View what's new" }));
    const dialog = await screen.findByRole("dialog", {
      name: "What's new in Florabase",
    });
    expect(dialog).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("web prior-use device without lastSeenVersion seeds baseline and shows beta.14 highlights", async () => {
    window.localStorage.setItem("florabase.appearance.v1", "dark");
    const store = createWhatsNewStore({} as typeof globalThis);
    expect(await store.hasPriorDeviceUse()).toBe(true);

    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await screen.findByRole("dialog", { name: "What's new in Florabase" });
    expect(screen.getByText("v0.1.0-beta.14")).toBeTruthy();
  });

  it("web fresh device (or only workbench panel-collapsed key) stays silent", async () => {
    window.localStorage.setItem(
      "florabase.workbench.panel-collapsed.v1",
      "false",
    );
    const store = createWhatsNewStore({} as typeof globalThis);
    expect(await store.hasPriorDeviceUse()).toBe(false);

    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await waitFor(() => {
      expect(window.localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBe(
        "0.1.0-beta.14",
      );
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("native prior-use device (saved server URL in Preferences) shows beta.14 highlights", async () => {
    const prefs = new Map<string, string>([
      [SERVER_URL_PREFERENCE_KEY, "https://flora.example.org"],
    ]);
    const fakeGlobal = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          Preferences: {
            get: ({ key }: { key: string }) =>
              Promise.resolve({ value: prefs.get(key) ?? null }),
            set: ({ key, value }: { key: string; value: string }) => {
              prefs.set(key, value);
              return Promise.resolve();
            },
            remove: ({ key }: { key: string }) => {
              prefs.delete(key);
              return Promise.resolve();
            },
          },
        },
      },
    } as unknown as typeof globalThis;

    const store = createWhatsNewStore(fakeGlobal);
    expect(await store.hasPriorDeviceUse()).toBe(true);

    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await screen.findByRole("dialog", { name: "What's new in Florabase" });
    expect(screen.getByText("v0.1.0-beta.14")).toBeTruthy();
  });

  it("native fresh device (no saved server URL in Preferences) stays silent", async () => {
    const prefs = new Map<string, string>();
    const fakeGlobal = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          Preferences: {
            get: ({ key }: { key: string }) =>
              Promise.resolve({ value: prefs.get(key) ?? null }),
            set: ({ key, value }: { key: string; value: string }) => {
              prefs.set(key, value);
              return Promise.resolve();
            },
            remove: ({ key }: { key: string }) => {
              prefs.delete(key);
              return Promise.resolve();
            },
          },
        },
      },
    } as unknown as typeof globalThis;

    const store = createWhatsNewStore(fakeGlobal);
    expect(await store.hasPriorDeviceUse()).toBe(false);

    render(
      <WhatsNewLayer
        demoReadOnly={false}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await waitFor(() => {
      expect(prefs.get(WHATS_NEW_LAST_SEEN_KEY)).toBe("0.1.0-beta.14");
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("demo read-only stays suppressed even on a prior-use device", async () => {
    window.localStorage.setItem("florabase.appearance.v1", "dark");
    const store = createWhatsNewStore({} as typeof globalThis);

    render(
      <WhatsNewLayer
        demoReadOnly={true}
        runningVersion="0.1.0-beta.14"
        releases={SAMPLE_RELEASES}
        store={store}
      />,
    );

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(window.localStorage.getItem(WHATS_NEW_LAST_SEEN_KEY)).toBeNull();
  });
});

describe("WHATS-NEW-001 release manifest guard", () => {
  it("keeps baseline constant pinned to v0.1.0-beta.13", () => {
    expect(WHATS_NEW_BASELINE_VERSION).toBe("0.1.0-beta.13");
  });

  it("has no TODO placeholders and 3-6 highlights for every shipped release (<= package.json version)", () => {
    expect(
      validateShippedReleases(WHATS_NEW_RELEASES, packageJson.version),
    ).toEqual([]);
  });

  it("ships plain-language highlights for v0.1.0-beta.14", () => {
    const release = WHATS_NEW_RELEASES.find(
      (entry) => entry.version === "0.1.0-beta.14",
    );
    expect(release?.date).toBe("2026-12-19");
    expect(release?.highlights).toHaveLength(6);
    for (const highlight of release?.highlights ?? []) {
      // No internal feature IDs, migration revisions or PR numbers in user-facing copy.
      expect(`${highlight.title} ${highlight.body}`).not.toMatch(
        /\b[A-Z]+(?:-[A-Z]+)*-\d{3}\b|\b\d{8}_\d{4}\b|#\d+/,
      );
      expect(highlight.title.length).toBeLessThanOrEqual(60);
    }
  });

  it("rejects TODO placeholders and out-of-range highlight counts once version <= packageVersion", () => {
    const badManifest: readonly WhatsNewRelease[] = [
      {
        version: "0.1.0-beta.14",
        date: "2026-12-08",
        highlights: [
          { title: "TODO: fill me", body: "Ready copy." },
          { title: "Second", body: "Contains todo in body." },
        ],
      },
      {
        version: "0.1.0-beta.13",
        date: "2026-12-07",
        highlights: Array.from({ length: 7 }, (_, i) => ({
          title: `Item ${String(i + 1)}`,
          body: "Too many items.",
        })),
      },
    ];

    const problems = validateShippedReleases(badManifest, "0.1.0-beta.14");
    expect(problems).toEqual([
      "Release 0.1.0-beta.14 has 2 highlights (expected 3-6)",
      "Release 0.1.0-beta.14 highlight #1 still contains TODO placeholder",
      "Release 0.1.0-beta.14 highlight #2 still contains TODO placeholder",
      "Release 0.1.0-beta.13 has 7 highlights (expected 3-6)",
    ]);
  });
});
