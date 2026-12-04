import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rendered: ReactNode[] = [];
const native = vi.hoisted(() => ({ value: false }));

vi.mock("react-dom/client", () => ({
  createRoot: () => ({
    render: (node: ReactNode) => {
      rendered.push(node);
    },
  }),
}));
vi.mock("../mobile/runtime", () => ({ isNativeShell: () => native.value }));
vi.mock("../pwa/registerServiceWorker", () => ({
  registerServiceWorker: () => Promise.resolve(),
}));
vi.mock("../pwa/UpdateNotice", () => ({ UpdateNotice: () => null }));

function Probe({ name }: { name: string }) {
  // useIntl throws when no provider is mounted.
  const intl = useIntl();
  return <p>{`${name}:${intl.locale}`}</p>;
}

vi.mock("../App.tsx", () => ({ App: () => <Probe name="web" /> }));
vi.mock("../mobile/NativeApp", () => ({
  NativeApp: () => <Probe name="native" />,
}));

describe("production roots", () => {
  beforeEach(() => {
    rendered.length = 0;
    vi.resetModules();
    document.body.innerHTML = '<div id="root"></div>';
    document.documentElement.lang = "";
  });
  afterEach(() => {
    native.value = false;
  });

  it("mounts the i18n provider around the web app and sets the document language", async () => {
    await import("../main");
    expect(rendered).toHaveLength(1);
    render(<>{rendered[0]}</>);
    expect(screen.getByText("web:en")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
  });

  it("mounts the i18n provider around the native app", async () => {
    native.value = true;
    await import("../main");
    await waitFor(() => {
      expect(rendered).toHaveLength(1);
    });
    render(<>{rendered[0]}</>);
    expect(screen.getByText("native:en")).toBeInTheDocument();
  });
});
