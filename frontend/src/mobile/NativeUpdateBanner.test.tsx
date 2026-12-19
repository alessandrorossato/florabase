import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { NativeUpdateBanner } from "./NativeUpdateBanner";

describe("NativeUpdateBanner", () => {
  it.each([
    ["0.1.0-beta.16", "0.1.0-beta.15", "Florabase app update"],
    ["1.3.0", "1.2.4", "Florabase app update"],
    ["0.1.0-beta.14", "0.1.0-beta.15", "Florabase server update"],
    ["1.0.0-rc.1", "1.0.0", "Florabase server update"],
    ["1.0.0-rc.1", "0.1.0-beta.15", "Florabase version compatibility"],
    ["0.1.0-beta.15", "1.0.0", "Florabase version compatibility"],
    ["2.0.0", "1.9.0", "Florabase version compatibility"],
  ])(
    "server %s with app %s shows the notice: %s",
    async (serverVersion, appVersion, label) => {
      const user = userEvent.setup();
      render(
        <NativeUpdateBanner
          serverVersion={serverVersion}
          appVersion={appVersion}
        />,
      );
      const notice = screen.getByRole("complementary", { name: label });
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
