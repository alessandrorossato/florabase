import { PageFrame } from "./PageFrame";
import { AuthContext } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { useDirectoryPagination } from "./useDirectoryPagination";
import { DirectoryResults } from "./DirectoryResults";
import { EmptyState, LifecycleStatus, StatusBadge } from "./WorkspaceUI";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import {
  DirectoryRecordActions,
  DirectoryTrigger,
  DirectoryCard,
  DirectoryInspector,
  DirectoryPage,
  DirectoryRecords,
  DirectoryRow,
  DirectoryViewSwitcher,
} from "./DirectoryPage";
import {
  useDirectoryPresentation,
  directoryPresentationHash,
  directoryPreferenceKey,
  readDirectoryPresentation,
} from "./directoryPresentation";
import { useDirectoryView } from "../saved-views/useDirectoryView";
import { readDirectoryState, savedViewHash } from "../saved-views/state";
import { BotanicalName } from "./ReferenceUI";
import { PrimaryPhotoVisual } from "../photos/PrimaryPhotoVisual";
import { navigationIcons } from "./navigationIcons";
import { Icon } from "./Icon";

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(directoryPreferenceKey("plants"));
  window.localStorage.removeItem(
    directoryPreferenceKey("botanical_identities"),
  );
  vi.restoreAllMocks();
});
function Example() {
  const presentation = useDirectoryPresentation("plants");
  const filters = useDirectoryView("plants");
  const [selected, setSelected] = useState(false);
  const [checked, setChecked] = useState(false);
  const ref = useRef<HTMLAnchorElement | null>(null);
  const fallback = useRef<HTMLButtonElement | null>(null);
  const Row = presentation.view === "list" ? DirectoryRow : DirectoryCard;
  return (
    <DirectoryPage
      titleId="title"
      header={<PageFrame title="Plants" titleId="title" />}
      toolbar={
        <>
          <DirectoryViewSwitcher
            value={presentation.view}
            onChange={presentation.select}
          />
          <button
            ref={fallback}
            onClick={() => {
              filters.update("q", "Ficus");
            }}
          >
            Filter Ficus
          </button>
          <output aria-label="Current filters">
            {JSON.stringify(filters.savedState)}
          </output>
        </>
      }
      content={
        <DirectoryRecords label="Plants" view={presentation.view}>
          <Row
            label="Aloe"
            name={
              <BotanicalName
                label="Aloe vera ‘Tricolor’"
                scientificName="Aloe vera"
              />
            }
            href="#/plants/example"
            metadata={<span>Quantity unknown</span>}
            onPreview={(trigger) => {
              ref.current = trigger;
              setSelected(true);
            }}
            previewRef={selected ? ref : undefined}
            selected={selected}
            checked={checked}
            onCheck={setChecked}
          />
        </DirectoryRecords>
      }
      inspector={
        selected ? (
          <DirectoryInspector
            mode="modal"
            title="Aloe preview"
            returnFocusTo={ref}
            fallbackFocusTo={fallback}
            onClose={() => {
              setSelected(false);
            }}
          >
            Useful context
          </DirectoryInspector>
        ) : null
      }
    />
  );
}

test("view-only URLs preserve filters, scope, selection and pagination; canonical Saved Views exclude presentation", () => {
  const original =
    "#/plants?q=Ficus&type=group&lifecycle=history&identity_id=01900000-0000-7000-8000-000000000001&offset=20&selected=one";
  const next = directoryPresentationHash(original, "list");
  const params = new URLSearchParams(next.split("?")[1]);
  expect(params.get("q")).toBe("Ficus");
  expect(params.get("type")).toBe("group");
  expect(params.get("offset")).toBe("20");
  expect(params.get("selected")).toBe("one");
  expect(readDirectoryState("plants", next)).toEqual(
    readDirectoryState("plants", original),
  );
  expect(savedViewHash("plants", 1, { q: "Ficus", type: "group" })).toBe(
    "#/plants?q=Ficus&type=group",
  );
  expect(readDirectoryPresentation("seed_lots", "#/seeds?view=garbage")).toBe(
    "list",
  );
  expect(readDirectoryPresentation("sowings", "#/sowings")).toBe("list");
  expect(readDirectoryPresentation("plants", "#/plants")).toBe("list");
  expect(
    readDirectoryPresentation("botanical_identities", "#/identities"),
  ).toBe("list");
  window.localStorage.setItem(directoryPreferenceKey("plants"), "gallery");
  window.localStorage.setItem(
    directoryPreferenceKey("botanical_identities"),
    "gallery",
  );
  expect(readDirectoryPresentation("plants", "#/plants")).toBe("gallery");
  expect(
    readDirectoryPresentation("botanical_identities", "#/identities"),
  ).toBe("gallery");
});

test("List/Gallery retains selection, checked state, filters and a correct focus-return target after remount", async () => {
  window.history.replaceState(
    { review: true },
    "",
    "#/plants?q=Aloe&type=plant&selected=one&offset=20",
  );
  const user = userEvent.setup();
  render(<Example />);
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "List" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByRole("button", { name: "Gallery" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await user.click(screen.getByRole("checkbox", { name: "Select Aloe" }));
  await user.click(screen.getByRole("link", { name: /Aloe vera/ }));
  expect(screen.getByRole("button", { name: "Close preview" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  expect(screen.getByRole("button", { name: "Gallery" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByRole("checkbox", { name: "Select Aloe" })).toBeChecked();
  expect(
    screen.getByRole("dialog", { name: "Aloe preview" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Aloe vera/ })).not.toHaveAttribute(
    "aria-pressed",
  );
  expect(window.history.state).toEqual({ review: true });
  await user.click(screen.getByRole("button", { name: "Close preview" }));
  expect(screen.getByRole("link", { name: /Aloe vera/ })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Filter Ficus" }));
  expect(
    new URLSearchParams(window.location.hash.split("?")[1]).get("view"),
  ).toBe("gallery");
  expect(screen.getByLabelText("Current filters")).not.toHaveTextContent(
    "view",
  );
  expect(window.localStorage.getItem(directoryPreferenceKey("plants"))).toBe(
    "gallery",
  );
});

test("Back/forward view restoration follows URL over the preference, while Saved View URLs retain the preference", async () => {
  window.history.replaceState(null, "", "#/plants?view=list&q=Aloe");
  render(<Example />);
  await userEvent.click(screen.getByRole("button", { name: "Gallery" }));
  expect(screen.getByRole("button", { name: "Gallery" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  window.history.replaceState(null, "", "#/plants?view=list&q=Aloe");
  fireEvent.popState(window);
  expect(await screen.findByRole("button", { name: "List" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  window.history.replaceState(null, "", "#/plants?q=Ficus");
  fireEvent(window, new HashChangeEvent("hashchange"));
  expect(
    await screen.findByRole("button", { name: "Gallery" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("browser storage denial does not prevent keyboard view switching", async () => {
  window.history.replaceState(null, "", "#/plants");
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  render(<Example />);
  const galleryButton = screen.getByRole("button", { name: "Gallery" });
  galleryButton.focus();
  await userEvent.keyboard(" ");
  expect(galleryButton).toHaveFocus();
  expect(galleryButton).toHaveAttribute("aria-pressed", "true");
  expect(window.location.hash).toContain("view=gallery");
});

test("compact preview uses the house dialog, contains focus and returns on Escape", async () => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: query.includes("75rem"),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  window.history.replaceState(null, "", "#/plants");
  render(<Example />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("link", { name: /Aloe vera/ }));
  const dialog = screen.getByRole("dialog", { name: "Aloe preview" });
  expect(
    within(dialog).getByRole("button", { name: "Close preview" }),
  ).toHaveFocus();
  await user.keyboard("{Tab}");
  expect(
    within(dialog).getByRole("button", { name: "Close preview" }),
  ).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Aloe vera/ })).toHaveFocus();
});

test("gallery has an honest missing image and preserves scientific/cultivar formatting", () => {
  window.history.replaceState(null, "", "#/plants?view=gallery");
  render(<Example />);
  expect(screen.getByText("No image for Aloe")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: /Aloe vera/ });
  expect(link).toHaveAttribute("href", "#/plants/example");
  expect(link.querySelector("i")?.textContent).toBe("Aloe vera");
  expect(link.querySelector("i")?.textContent).not.toContain("Tricolor");
});

test("domain photo fallback is retained inside the shared card", async () => {
  const { auth } = await acquireTestAuth();
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
  );
  render(
    <AuthContext.Provider value={auth}>
      <DirectoryRecords label="Photos" view="gallery">
        <DirectoryCard
          label="Aloe"
          name="Aloe"
          href="#/plants/one"
          metadata="Location unknown"
          onPreview={() => undefined}
          visual={
            <PrimaryPhotoVisual
              label="Aloe"
              photo={{
                photo_id: "one",
                kind: "local",
                thumbnail_url: "/api/v1/collection-photos/one/thumbnail",
              }}
            />
          }
        />
      </DirectoryRecords>
    </AuthContext.Provider>,
  );
  fireEvent.error(
    await screen.findByRole("img", { name: "Primary photo for Aloe" }),
  );
  expect(screen.getByText("Primary photo unavailable")).toBeInTheDocument();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
});

test("every destination has a distinct decorative pictogram and a visible accessible label", () => {
  render(
    <nav>
      {Object.entries(navigationIcons).map(([name, icon]) => (
        <a key={name} href={`#/${name}`}>
          <Icon name={icon} />
          {name}
        </a>
      ))}
    </nav>,
  );
  expect(new Set(Object.values(navigationIcons)).size).toBe(
    Object.keys(navigationIcons).length,
  );
  for (const [name, icon] of Object.entries(navigationIcons)) {
    const link = screen.getByRole("link", { name });
    expect(link.querySelector("svg")).toHaveAttribute("data-icon", icon);
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  }
});

test.each([false, true])(
  "removed preview trigger uses a connected fallback (compact=%s)",
  async (compact) => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) =>
        ({
          matches: compact,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    function RemovalExample() {
      const [visible, setVisible] = useState(true);
      const [open, setOpen] = useState(false);
      const trigger = useRef<HTMLButtonElement | null>(null);
      const fallback = useRef<HTMLButtonElement | null>(null);
      return (
        <>
          <button ref={fallback}>Results</button>
          {visible && (
            <button
              ref={trigger}
              onClick={() => {
                setOpen(true);
              }}
            >
              Preview record
            </button>
          )}
          {open && (
            <DirectoryInspector
              mode="modal"
              title="Preview"
              returnFocusTo={trigger}
              fallbackFocusTo={fallback}
              onClose={() => {
                setVisible(false);
                setOpen(false);
              }}
            >
              Selected record
            </DirectoryInspector>
          )}
        </>
      );
    }
    render(<RemovalExample />);
    await userEvent.click(
      screen.getByRole("button", { name: "Preview record" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Close preview" }),
    );
    expect(screen.getByRole("button", { name: "Results" })).toHaveFocus();
  },
);

test("filtering away the selected row never steals focus from the search field", async () => {
  function FilteringExample() {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const trigger = useRef<HTMLButtonElement | null>(null);
    const fallback = useRef<HTMLInputElement | null>(null);
    return (
      <>
        <label>
          Find record
          <input
            ref={fallback}
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value);
            }}
          />
        </label>
        {!query && (
          <button
            ref={trigger}
            onClick={() => {
              setOpen(true);
            }}
          >
            Preview record
          </button>
        )}
        {open && !query && (
          <DirectoryInspector
            mode="modal"
            title="Preview"
            returnFocusTo={trigger}
            fallbackFocusTo={fallback}
            onClose={() => {
              setOpen(false);
            }}
          >
            Selected context
          </DirectoryInspector>
        )}
      </>
    );
  }
  render(<FilteringExample />);
  await userEvent.click(screen.getByRole("button", { name: "Preview record" }));
  await userEvent.type(
    screen.getByRole("textbox", { name: "Find record" }),
    "absent",
  );
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Find record" })).toHaveFocus();
});

test("Back restores the displayed default even after persisting the opposite mode", async () => {
  window.history.replaceState({ review: true }, "", "#/plants?q=Aloe");
  render(<Example />);
  await userEvent.click(screen.getByRole("button", { name: "Gallery" }));
  await import("../test/history").then(({ browserBack }) => browserBack());
  expect(await screen.findByRole("button", { name: "List" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(window.location.hash).toBe("#/plants?q=Aloe&view=list");
  expect(window.history.state).toEqual({ review: true });
});

test("default side inspection permits directory interaction and does not trap Tab", async () => {
  function SideExample() {
    const [open, setOpen] = useState(false);
    const [count, setCount] = useState(0);
    const trigger = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button
          ref={trigger}
          onClick={() => {
            setOpen(true);
          }}
        >
          Inspect
        </button>
        <button
          onClick={() => {
            setCount(count + 1);
          }}
        >
          Other record {count}
        </button>
        {open && (
          <DirectoryInspector
            title="Side inspection"
            onClose={() => {
              setOpen(false);
            }}
            returnFocusTo={trigger}
            fallbackFocusTo={trigger}
          >
            <a href="#/details">Details</a>
          </DirectoryInspector>
        )}
      </>
    );
  }
  render(<SideExample />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Inspect" }));
  const panel = screen.getByRole("complementary", { name: "Side inspection" });
  await user.tab();
  expect(within(panel).getByRole("link", { name: "Details" })).toHaveFocus();
  await user.tab();
  expect(
    screen.getByRole("button", { name: "Close preview" }),
  ).not.toHaveFocus();
  expect(panel).not.toHaveAttribute("aria-modal");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Other record 0" }));
  expect(screen.getByRole("button", { name: "Other record 1" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Inspect" })).toHaveFocus();
});

test("directory rows expose a link to the record and render no edit or details icon buttons", async () => {
  const open = vi.fn();
  render(
    <DirectoryRecords label="Records" view="list">
      <DirectoryRow>
        <DirectoryTrigger
          href="#/records/one"
          onClick={open}
          description="Active"
        >
          <strong>Record one</strong>
          <StatusBadge compactState="active">Active</StatusBadge>
        </DirectoryTrigger>
        <DirectoryRecordActions label="Record one" />
      </DirectoryRow>
    </DirectoryRecords>,
  );
  const user = userEvent.setup();
  const link = screen.getByRole("link", { name: /Record one.*Active/ });
  expect(link).toHaveAttribute("href", "#/records/one");
  expect(link).not.toHaveAttribute("aria-pressed");
  expect(
    screen.queryByRole("button", { name: /Open details|Edit/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("group", { name: "Actions for Record one" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Create or record for Record one" }),
  ).not.toBeInTheDocument();
  await user.click(link);
  expect(open).toHaveBeenCalledOnce();
  expect(screen.getByText("Active", { exact: true })).toBeVisible();
});

test("bulk-selection rows render a button with aria-pressed when href is omitted", async () => {
  const toggle = vi.fn();
  render(
    <DirectoryRecords label="Records" view="list">
      <DirectoryRow>
        <DirectoryTrigger
          onClick={toggle}
          aria-pressed={true}
          description="Selected"
        >
          <strong>Record one</strong>
        </DirectoryTrigger>
      </DirectoryRow>
    </DirectoryRecords>,
  );
  const user = userEvent.setup();
  const button = screen.getByRole("button", { name: /Record one/ });
  expect(button).toHaveAttribute("aria-pressed", "true");
  button.focus();
  await user.keyboard("{Enter}");
  await user.keyboard(" ");
  expect(toggle).toHaveBeenCalledTimes(2);
});
test("compact status chips retain precise active, inactive and richer lifecycle labels", () => {
  render(
    <>
      <StatusBadge compactState="inactive">Inactive</StatusBadge>
      <StatusBadge>Exhausted</StatusBadge>
    </>,
  );
  expect(screen.getByText("Inactive", { exact: true })).toBeVisible();
  expect(screen.getByText("Exhausted")).toHaveClass("ui-badge");
});

test("directory pagination defaults to twenty and resets on filtering while All stays explicit", async () => {
  function Paginated() {
    const [narrow, setNarrow] = useState(false);
    const records = Array.from(
      { length: narrow ? 3 : 45 },
      (_, index) => `Packet ${String(index + 1)}`,
    );
    const pagination = useDirectoryPagination(records, String(narrow));
    return (
      <>
        <button
          onClick={() => {
            setNarrow(true);
          }}
        >
          Narrow records
        </button>
        <DirectoryResults
          count={records.length}
          total={50}
          pagination={pagination}
          actions={<button>Select records</button>}
        />
        <ul aria-label="Paged records">
          {pagination.visible.map((record) => (
            <li key={record}>{record}</li>
          ))}
        </ul>
      </>
    );
  }
  const user = userEvent.setup();
  render(<Paginated />);
  const list = screen.getByRole("list", { name: "Paged records" });
  expect(within(list).getAllByRole("listitem")).toHaveLength(20);
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "1–20 of 45 items · 50 total",
  );
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(within(list).getByText("Packet 21")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(within(list).getAllByRole("listitem")).toHaveLength(5);
  expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText("Items per page"), "all");
  expect(within(list).getAllByRole("listitem")).toHaveLength(45);
  await user.selectOptions(screen.getByLabelText("Items per page"), "20");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  await user.click(screen.getByRole("button", { name: "Narrow records" }));
  expect(within(list).getAllByRole("listitem")).toHaveLength(3);
  expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "1–3 of 3 items · 50 total",
  );
});

test.each([
  ["active", "Active", "success"],
  ["dead", "Dead", "danger"],
  ["failed", "Failed", "danger"],
  ["abandoned", "Abandoned", "muted"],
  ["transferred", "Transferred", "warning"],
  ["completed", "Completed", "success"],
  ["cancelled", "Cancelled", "warning"],
  ["exhausted", "Exhausted", "muted"],
  ["depleted", "Depleted", "muted"],
  ["retired", "Retired", "muted"],
  ["reintegrated", "Reintegrated", "muted"],
])(
  "domain state %s retains readable text and semantic tone",
  (state, label, tone) => {
    render(<LifecycleStatus state={state} />);
    expect(screen.getByText(label)).toHaveClass(`ui-status-chip--${tone}`);
    expect(screen.getByText(label)).toHaveAttribute("data-status", state);
  },
);

test("creation menu excludes direct commands and returns focus without activating the record", async () => {
  const create = vi.fn();
  render(
    <DirectoryRecordActions
      label="Record"
      extraActions={
        <button type="button" onClick={create}>
          Record germination
        </button>
      }
    />,
  );
  const user = userEvent.setup();
  const trigger = screen.getByRole("button", {
    name: "Create or record for Record",
  });
  await user.click(trigger);
  const menu = screen.getByRole("group", {
    name: "Create or record for Record menu",
  });
  expect(
    within(menu).queryByRole("button", { name: /details|edit/i }),
  ).not.toBeInTheDocument();
  await user.click(
    within(menu).getByRole("button", { name: "Record germination" }),
  );
  expect(create).toHaveBeenCalledOnce();
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
});

test("EmptyState renders create link or clear-filters action button", async () => {
  const clear = vi.fn();
  const { rerender } = render(
    <EmptyState
      action={{ label: "Add seed lot", href: "#/seeds?action=create" }}
    >
      No seed lots recorded yet.
    </EmptyState>,
  );
  expect(screen.getByRole("link", { name: "Add seed lot" })).toHaveAttribute(
    "href",
    "#/seeds?action=create",
  );
  rerender(
    <EmptyState action={{ label: "Clear search and filters", onClick: clear }}>
      No seed lots match the current search.
    </EmptyState>,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Clear search and filters" }),
  );
  expect(clear).toHaveBeenCalledOnce();
});
