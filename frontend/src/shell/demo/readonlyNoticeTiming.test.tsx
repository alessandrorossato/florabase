import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DemoExperience } from "./DemoExperience";
import { notifyDemoReadOnlyBlocked } from "./readonlyNotice";

/** Mounts the demo banner from a promise, like AuthProvider does after the session loads. */
function MountsAfterSession() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => {
      setReady(true);
    });
  }, []);
  return ready ? <DemoExperience onNavigate={vi.fn()} /> : null;
}

describe("demo read-only notice timing", () => {
  afterEach(() => {
    cleanup();
    sessionStorage.clear();
  });

  it("shows a notice published as soon as the banner is in the DOM", async () => {
    const { container } = render(<MountsAfterSession />);
    await new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        if (container.querySelector(".demo-banner")) {
          observer.disconnect();
          notifyDemoReadOnlyBlocked("This public demo is read-only.");
          resolve();
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    });

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "This public demo is read-only.",
      );
    });
  });
});
