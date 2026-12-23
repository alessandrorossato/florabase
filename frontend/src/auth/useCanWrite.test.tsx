import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { WriteOnly } from "../components/WriteOnly";
import { OfflineReading } from "../shell/OfflineReading";
import { acquireTestAuth } from "../test/auth";
import { AuthContext, type AuthContextValue } from "./context";
import {
  configureNativeBearerTransport,
  resetAuthTransport,
} from "./transport";

const answer = <WriteOnly>can save</WriteOnly>;

function native() {
  configureNativeBearerTransport({
    serverUrl: "https://garden.example.test",
    initialToken: "test-token",
    saveToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
    getDefaultDeviceLabel: () => Promise.resolve("Phone"),
  });
}

afterEach(() => {
  cleanup();
  resetAuthTransport();
});

describe("useCanWrite", () => {
  it.each([
    { who: "the owner in a browser", demo: false, app: false, saves: true },
    { who: "the owner in the app", demo: false, app: true, saves: true },
    {
      who: "a demo visitor in a browser",
      demo: true,
      app: false,
      saves: false,
    },
    { who: "a demo visitor in the app", demo: true, app: true, saves: false },
  ])("is $saves for $who", async ({ demo, app, saves }) => {
    const { auth } = await acquireTestAuth({
      session: { demo_readonly: demo },
    });
    if (app) native();
    render(<AuthContext value={auth}>{answer}</AuthContext>);
    expect(Boolean(screen.queryByText("can save"))).toBe(saves);
  });

  it("is false for the owner on a page read without connection", async () => {
    const { auth, session, capability } = await acquireTestAuth();
    const offline: AuthContextValue = {
      ...auth,
      state: { status: "offline", session },
      offlineReading: capability,
    };
    render(
      <AuthContext value={offline}>
        <OfflineReading active>
          <p>saved page</p>
          {answer}
        </OfflineReading>
      </AuthContext>,
    );
    expect(screen.getByText("saved page")).toBeVisible();
    expect(screen.queryByText("can save")).toBeNull();
  });
});
