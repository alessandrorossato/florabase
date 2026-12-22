import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { AnnouncerProvider } from "../components/announcer/AnnouncerProvider";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

import { NativeUpdateBanner } from "./NativeUpdateBanner";

describe("NativeUpdateBanner", () => {
  afterEach(cleanup);

  const updateApp = ["Florabase app update", "Update the app from"] as const;
  const updateServer = [
    "Florabase server update",
    "need a server update",
  ] as const;
  const otherSeries = [
    "Florabase version compatibility",
    "not guaranteed to work together",
  ] as const;

  it.each([
    ["0.1.0-beta.16", "0.1.0-beta.15", ...updateApp],
    ["1.3.0", "1.2.4", ...updateApp],
    ["0.1.0-beta.14", "0.1.0-beta.15", ...updateServer],
    ["1.0.0-rc.1", "1.0.0", ...updateServer],
    ["1.0.0-rc.1", "0.1.0-beta.15", ...otherSeries],
    ["0.1.0-beta.15", "1.0.0", ...otherSeries],
    ["2.0.0", "1.9.0", ...otherSeries],
  ])(
    "server %s with app %s shows the notice: %s",
    async (serverVersion, appVersion, label, sentence) => {
      const user = userEvent.setup();
      render(
        <AnnouncerProvider>
          <NativeUpdateBanner
            serverVersion={serverVersion}
            appVersion={appVersion}
          />
        </AnnouncerProvider>,
      );
      const notice = screen.getByRole("complementary", { name: label });
      expect(notice).toHaveTextContent(sentence);
      await waitFor(() => {
        expect(document.querySelector("[data-announcer]")).toHaveTextContent(
          sentence,
        );
      });
      expect(notice).toHaveTextContent(serverVersion);
      expect(notice).toHaveTextContent(appVersion);
      await user.click(screen.getByRole("button", { name: "Later" }));
      expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    },
  );

  it.each([
    ["0.1.0-beta.15", "0.1.0-beta.15"],
    ["not-a-version", "0.1.0-beta.15"],
  ])("server %s with app %s shows nothing", (serverVersion, appVersion) => {
    render(
      <NativeUpdateBanner
        serverVersion={serverVersion}
        appVersion={appVersion}
      />,
    );
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });
});
